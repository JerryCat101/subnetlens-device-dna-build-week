/**
 * Lightweight structured logger for the Electron main process.
 *
 * Levels:
 *   debug — suppressed in packaged builds (dev tooling only)
 *   info  — normal operational events
 *   warn  — recoverable problems
 *   error — unhandled errors / failures
 *
 * Output:
 *   - Always mirrored to console (Electron main-process stdout/stderr)
 *   - When `app.isPackaged` and a logs directory is available, also appended
 *     to `<app.getPath('logs')>/main.log` as one JSON object per line.
 *
 * Usage:
 *   const log = require('./logger').createLogger('vault');
 *   log.info('vault_unlocked', { userId: hash });
 *   log.warn('webhook_failed', { url, status: 500 });
 *   log.error('scan_crashed', { subnet, err: err.message });
 *
 * Intentionally dependency-free and ~120 LOC — heavier options (pino etc)
 * can replace this later without callsite changes since the API is tiny.
 */

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const MIN_LEVEL = app && app.isPackaged ? LEVELS.info : LEVELS.debug;

let logFilePath = null;
let logFileInitAttempted = false;

// Electron can outlive the terminal (or development launcher) that owns its
// stdout/stderr pipes. Node reports that in two different ways depending on
// timing: write() may throw synchronously, or the stream may emit an `error`
// later. Neither path is allowed to take down the main process just because a
// console mirror disappeared.
const guardedConsoleStreams = new WeakSet();
const unavailableConsoleStreams = new WeakSet();
const CLOSED_STREAM_CODES = new Set(['EPIPE', 'ERR_STREAM_DESTROYED']);

function isClosedStreamError(error) {
  return Boolean(error && CLOSED_STREAM_CODES.has(error.code));
}

function guardConsoleStream(stream) {
  if (!stream || (typeof stream !== 'object' && typeof stream !== 'function')) return;
  if (typeof stream.on !== 'function' || guardedConsoleStreams.has(stream)) return;

  guardedConsoleStreams.add(stream);
  stream.on('error', (error) => {
    // Once a destination closes, skip future console calls for that stream.
    // The listener also prevents Node's special unhandled `error` behaviour
    // from crashing Electron after console.log/console.error has returned.
    if (isClosedStreamError(error)) unavailableConsoleStreams.add(stream);
  });
}

function safeStreamWrite(stream, message) {
  if (!stream || typeof stream.write !== 'function') return;
  guardConsoleStream(stream);
  if (unavailableConsoleStreams.has(stream)) return;

  try {
    stream.write(message);
  } catch (error) {
    if (isClosedStreamError(error)) unavailableConsoleStreams.add(stream);
    // Logging is best-effort. Even an unexpected stream implementation must
    // never turn a recoverable application event into a process crash.
  }
}

function safeConsoleMirror(level, tag, event, meta, overrides = {}) {
  const consoleObject = overrides.consoleObject || console;
  const stdout = overrides.stdout || process.stdout;
  const stderr = overrides.stderr || process.stderr;
  const stream = level === 'error' || level === 'warn' ? stderr : stdout;
  const consoleMethod = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log';

  guardConsoleStream(stream);
  if (unavailableConsoleStreams.has(stream)) return;

  try {
    if (consoleObject && typeof consoleObject[consoleMethod] === 'function') {
      consoleObject[consoleMethod](`[${tag}] ${event}`, meta || '');
    }
  } catch (error) {
    if (isClosedStreamError(error)) unavailableConsoleStreams.add(stream);
    // Console mirroring must remain optional; file logging below still runs.
  }
}

guardConsoleStream(process.stdout);
guardConsoleStream(process.stderr);

// When CLAUDE_TEST=1 we ALSO write JSONL to a tail-friendly path so the
// agent can `Monitor` it in real time without packaging the app. Path is
// fixed at <userData>/main.jsonl so it co-locates with electron-store data.
const CLAUDE_TEST_MODE = process.env.CLAUDE_TEST === '1';

function ensureLogFile() {
  if (logFileInitAttempted) return logFilePath;
  logFileInitAttempted = true;
  try {
    if (!app) return null;
    // Packaged builds always log to <logs>/main.log.
    // Test mode (CLAUDE_TEST=1) also logs to <userData>/main.jsonl.
    // Dev mode (no env var) skips file logging — console only.
    if (!app.isPackaged && !CLAUDE_TEST_MODE) return null;

    let dir, filename;
    if (CLAUDE_TEST_MODE) {
      dir = app.getPath('userData');
      filename = 'main.jsonl';
    } else {
      dir = app.getPath('logs');
      filename = 'main.log';
    }
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    logFilePath = path.join(dir, filename);
    // Touch the file so a missing file doesn't blow up the first append.
    if (!fs.existsSync(logFilePath)) fs.writeFileSync(logFilePath, '', 'utf8');
    return logFilePath;
  } catch (err) {
    // Direct stderr write — bypasses our own logger so we can never recurse
    // into ourselves if the logger is failing. Never throw — logging must
    // never crash the app.
    safeStreamWrite(process.stderr, `[logger] Could not initialise log file: ${err.message}\n`);
    return null;
  }
}

function serialise(err) {
  if (err instanceof Error) {
    return { message: err.message, stack: err.stack, code: err.code };
  }
  return err;
}

function write(level, tag, event, meta) {
  if (LEVELS[level] < MIN_LEVEL) return;
  const record = {
    t: new Date().toISOString(),
    level,
    tag,
    event,
    ...(meta && typeof meta === 'object' ? { meta: serialisable(meta) } : {}),
  };

  // Console mirror — colours would be nice but we keep it dependency-free.
  safeConsoleMirror(level, tag, event, meta);

  // File mirror (packaged only)
  const file = ensureLogFile();
  if (file) {
    try {
      fs.appendFileSync(file, JSON.stringify(record) + '\n', 'utf8');
    } catch (err) {
      // Degrade gracefully — don't spam stderr on repeated failures.
      if (!write._fileErrorLogged) {
        write._fileErrorLogged = true;
        safeStreamWrite(process.stderr, `[logger] File append failed (will continue silently): ${err.message}\n`);
      }
    }
  }
}

function serialisable(obj) {
  // Shallow normalisation — turn Errors into { message, stack, code }.
  if (obj == null) return obj;
  if (obj instanceof Error) return serialise(obj);
  if (Array.isArray(obj)) return obj.map((x) => (x instanceof Error ? serialise(x) : x));
  if (typeof obj === 'object') {
    const out = {};
    for (const k of Object.keys(obj)) {
      out[k] = obj[k] instanceof Error ? serialise(obj[k]) : obj[k];
    }
    return out;
  }
  return obj;
}

function createLogger(tag) {
  return {
    debug: (event, meta) => write('debug', tag, event, meta),
    info: (event, meta) => write('info', tag, event, meta),
    warn: (event, meta) => write('warn', tag, event, meta),
    error: (event, meta) => write('error', tag, event, meta),
  };
}

module.exports = {
  createLogger,
  LEVELS,
  // Test hooks avoid emitting artificial errors on the runner's real pipes.
  __testing: { guardConsoleStream, isClosedStreamError, safeConsoleMirror },
};
