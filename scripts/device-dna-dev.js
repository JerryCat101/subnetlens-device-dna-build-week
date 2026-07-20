'use strict';

const http = require('http');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const vitePort = Number(process.env.SUBNETLENS_DEVICE_DNA_VITE_PORT) || 5174;
const mcpPort = Number(process.env.SUBNETLENS_DEVICE_DNA_PORT) || 43117;
const devUrl = `http://127.0.0.1:${vitePort}`;
function createDeviceDnaDevEnv(baseEnv = process.env) {
  return {
    ...baseEnv,
    SUBNETLENS_EDITION: 'device-dna',
    SUBNETLENS_DEVICE_DNA_PORT: String(mcpPort),
    SUBNETLENS_DEV_LICENSE: 'free',
    VITE_DEV_SERVER_URL: devUrl,
    E2E_MODE: '1',
  };
}

const env = createDeviceDnaDevEnv();

const children = new Set();
let stopping = false;

function launch(command, args) {
  const child = spawn(command, args, { cwd: root, env, stdio: 'inherit', windowsHide: false });
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}

function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try { child.kill(); } catch (_) { /* already stopped */ }
  }
  setTimeout(() => process.exit(exitCode), 100).unref();
}

function isChildRunning(child) {
  return Boolean(child && child.exitCode == null && child.signalCode == null && !child.killed);
}

function assertPortAvailable(port = vitePort, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    let settled = false;

    const finish = (error) => {
      if (settled) return;
      settled = true;
      server.removeAllListeners();
      if (error) reject(error);
      else resolve();
    };

    server.once('error', (error) => {
      const detail = error && error.code === 'EADDRINUSE' ? 'is already in use' : 'could not be reserved';
      finish(new Error(`Vite port ${port} ${detail}. Close the existing development server and try again.`));
    });
    server.listen({ port, host, exclusive: true }, () => {
      server.close((error) => finish(error || null));
    });
  });
}

function waitForVite(vite, deadline = Date.now() + 30_000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let retryTimer = null;

    const cleanup = () => {
      if (retryTimer) clearTimeout(retryTimer);
      vite.removeListener('exit', onExit);
      vite.removeListener('error', onError);
    };

    const finish = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };

    const onExit = (code, signal) => {
      finish(new Error(`Vite exited before becoming ready (code ${code ?? 'none'}, signal ${signal || 'none'}).`));
    };
    const onError = (error) => finish(new Error(`Vite could not start: ${error.message}`));

    vite.once('exit', onExit);
    vite.once('error', onError);

    const retry = () => {
      if (settled) return;
      if (!isChildRunning(vite)) {
        finish(new Error('Vite stopped before becoming ready.'));
        return;
      }
      if (Date.now() >= deadline) {
        finish(new Error(`Vite did not become ready at ${devUrl}`));
        return;
      }
      retryTimer = setTimeout(attempt, 150);
    };

    const attempt = () => {
      if (settled) return;
      if (!isChildRunning(vite)) {
        finish(new Error('Vite stopped before becoming ready.'));
        return;
      }
      let retryQueued = false;
      const retryOnce = () => {
        if (retryQueued) return;
        retryQueued = true;
        retry();
      };
      const request = http.get(devUrl, (response) => {
        response.resume();
        if (response.statusCode && response.statusCode < 500 && isChildRunning(vite)) finish();
        else retryOnce();
      });
      request.setTimeout(800, () => request.destroy());
      request.on('error', retryOnce);
    };

    attempt();
  });
}

async function main(options = {}) {
  const assertPortAvailableFn = options.assertPortAvailableFn || assertPortAvailable;
  const launchFn = options.launchFn || launch;
  const waitForViteFn = options.waitForViteFn || waitForVite;
  const stopFn = options.stopFn || stop;

  await assertPortAvailableFn(vitePort);
  const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  const vite = launchFn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort']);
  vite.once('exit', (code) => { if (!stopping) stopFn(code || 1); });
  await waitForViteFn(vite);
  if (!isChildRunning(vite) || stopping) {
    throw new Error('Vite stopped before Electron could start.');
  }

  const resolvedElectronPath = options.electronPath || require('electron');
  const electron = launchFn(resolvedElectronPath, [root]);
  electron.once('exit', (code) => stopFn(code || 0));
  return { vite, electron };
}

function runCli() {
  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));
  process.on('uncaughtException', (error) => {
    try { console.error(`[Device DNA] ${error.message}`); } catch (_) { /* closed terminal */ }
    stop(1);
  });

  main().catch((error) => {
    try { console.error(`[Device DNA] ${error.message}`); } catch (_) { /* closed terminal */ }
    stop(1);
  });
}

if (require.main === module) runCli();

module.exports = {
  assertPortAvailable,
  createDeviceDnaDevEnv,
  isChildRunning,
  main,
  waitForVite,
};
