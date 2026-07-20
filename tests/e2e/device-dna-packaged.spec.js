/**
 * Smoke the exact unpacked Device DNA artifact produced by electron-builder.
 *
 * The release package intentionally disables Electron's debugger fuse, so it
 * cannot be attached to with Playwright's Electron driver. Instead, this suite
 * validates the immutable package contract and launches the hardened binary as
 * a normal Windows process, then observes its real top-level window.
 */

const { test, expect, chromium } = require('@playwright/test');
const { getCurrentFuseWire, FuseState, FuseV1Options } = require('@electron/fuses');
const asar = require('@electron/asar');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, execFile } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PACKAGED_EXE = process.env.DEVICE_DNA_PACKAGED_EXE
  || path.join(REPO_ROOT, 'dist-electron-device-dna', 'win-unpacked', 'Subnetlens-Device-DNA.exe');
const RESOURCES_DIR = path.join(path.dirname(PACKAGED_EXE), 'resources');
const APP_ASAR = path.join(RESOURCES_DIR, 'app.asar');
const JUDGE_GUIDE = path.join(RESOURCES_DIR, 'JUDGE_GUIDE.md');
const SOURCE_JUDGE_GUIDE = path.join(REPO_ROOT, 'build-week', 'JUDGE_GUIDE.md');
const APP_UPDATE_CONFIG = path.join(RESOURCES_DIR, 'app-update.yml');


function listFiles(rootDir) {
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) files.push(fullPath);
    }
  };
  visit(rootDir);
  return files.sort();
}
function requirePackagedArtifact() {
  if (!fs.existsSync(PACKAGED_EXE)) {
    throw new Error(`Packaged executable not found: ${PACKAGED_EXE}`);
  }
}


function getLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function connectToPackagedRenderer(port, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw lastError || new Error('Timed out connecting to the packaged renderer.');
}
function psLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function runPowerShell(script) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, encoding: 'utf8', timeout: 15_000 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || error.message));
          return;
        }
        resolve(stdout.trim());
      },
    );
  });
}

async function packagedProcesses() {
  const output = await runPowerShell([
    `$target = ${psLiteral(path.resolve(PACKAGED_EXE))};`,
    '@(Get-Process -ErrorAction SilentlyContinue',
    "  | Where-Object { $_.Path -and $_.Path -eq $target }",
    '  | Select-Object Id, MainWindowTitle, Responding)',
    '| ConvertTo-Json -Compress',
  ].join(' '));
  if (!output) return [];
  const parsed = JSON.parse(output);
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function waitForPackagedWindow(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const processes = await packagedProcesses();
    const windowProcess = processes.find((item) => item.MainWindowTitle === 'Subnetlens Device DNA');
    if (windowProcess) return { processes, windowProcess };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Timed out waiting for the packaged Device DNA window.');
}

async function stopPackagedProcesses() {
  await runPowerShell([
    `$target = ${psLiteral(path.resolve(PACKAGED_EXE))};`,
    'Get-Process -ErrorAction SilentlyContinue',
    "  | Where-Object { $_.Path -and $_.Path -eq $target }",
    '  | Stop-Process -Force -ErrorAction SilentlyContinue',
  ].join(' '));
}

test.describe('packaged Device DNA artifact', () => {
  test('contains the dedicated edition metadata, judge guide, and hardened fuses', async () => {
    requirePackagedArtifact();

    expect(fs.existsSync(APP_ASAR)).toBe(true);
    expect(fs.existsSync(JUDGE_GUIDE)).toBe(true);
    expect(fs.existsSync(APP_UPDATE_CONFIG)).toBe(false);
    expect(fs.readFileSync(JUDGE_GUIDE)).toEqual(fs.readFileSync(SOURCE_JUDGE_GUIDE));

    const rendererFiles = listFiles(path.join(REPO_ROOT, 'dist'));
    expect(rendererFiles.length).toBeGreaterThan(0);
    for (const rendererFile of rendererFiles) {
      const relative = path.relative(REPO_ROOT, rendererFile).split(path.sep).join('\\');
      expect(asar.extractFile(APP_ASAR, relative)).toEqual(fs.readFileSync(rendererFile));
    }

    const packagedSourceFiles = [
      ...listFiles(path.join(REPO_ROOT, 'src', 'main')).filter((file) => !file.endsWith('.test.js')),
      ...listFiles(path.join(REPO_ROOT, 'src', 'shared')),
    ];
    for (const sourceFile of packagedSourceFiles) {
      const relative = path.relative(REPO_ROOT, sourceFile).split(path.sep).join('\\');
      expect(asar.extractFile(APP_ASAR, relative)).toEqual(fs.readFileSync(sourceFile));
    }
    const packagedEntries = asar.listPackage(APP_ASAR).map((entry) => entry.replace(/^[/\\]/, ''));
    expect(packagedEntries.filter((entry) => /^src\\main\\.*\.test\.js$/i.test(entry))).toEqual([]);

    const metadata = JSON.parse(asar.extractFile(APP_ASAR, 'package.json').toString('utf8'));
    expect(metadata).toEqual(expect.objectContaining({
      name: 'subnetlens-device-dna',
      subnetlensEdition: 'device-dna',
    }));

    const editionSource = asar.extractFile(APP_ASAR, 'src\\main\\edition.js').toString('utf8');
    expect(editionSource).toContain("id: 'device-dna'");
    expect(editionSource).toContain('updaterEnabled: false');

    const fuses = await getCurrentFuseWire(PACKAGED_EXE);
    expect(fuses[FuseV1Options.RunAsNode]).toBe(FuseState.DISABLE);
    expect(fuses[FuseV1Options.EnableNodeOptionsEnvironmentVariable]).toBe(FuseState.DISABLE);
    expect(fuses[FuseV1Options.EnableNodeCliInspectArguments]).toBe(FuseState.DISABLE);
    expect(fuses[FuseV1Options.EnableEmbeddedAsarIntegrityValidation]).toBe(FuseState.ENABLE);
    expect(fuses[FuseV1Options.OnlyLoadAppFromAsar]).toBe(FuseState.ENABLE);
  });

  test('launches the hardened custom edition with a responsive Windows window', async () => {
    requirePackagedArtifact();
    test.setTimeout(60_000);

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'device-dna-packaged-e2e-'));
    const debuggingPort = await getLoopbackPort();
    let child;
    let browser;
    try {
      child = spawn(PACKAGED_EXE, [
        `--user-data-dir=${userDataDir}`,
        `--remote-debugging-port=${debuggingPort}`,
        '--remote-debugging-address=127.0.0.1',
        '--remote-allow-origins=*',
      ], {
        env: { ...process.env, E2E_MODE: '1' },
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();

      const { processes, windowProcess } = await waitForPackagedWindow();
      expect(processes.length).toBeGreaterThanOrEqual(1);
      expect(windowProcess.MainWindowTitle).toBe('Subnetlens Device DNA');
      expect(windowProcess.Responding).toBe(true);

      browser = await connectToPackagedRenderer(debuggingPort);
      const pages = browser.contexts().flatMap((context) => context.pages());
      const appPage = pages.find((page) => page.url().includes('/dist/index.html'));
      expect(appPage, 'Packaged renderer page was not exposed over the temporary test port.').toBeTruthy();
      await expect(appPage.locator('body')).toContainText('Subnetlens Device DNA');
      await expect(appPage.getByRole('heading', { name: 'Connect Device DNA to AI' })).toBeVisible();
      await expect(appPage.getByRole('radio', { name: /Codex on this PC/i })).toBeChecked();
      await expect(appPage.getByRole('radio', { name: /My OpenAI API key/i })).toBeVisible();
      await expect(appPage.getByRole('button', { name: 'Connect with Codex' })).toBeEnabled();
      await expect(appPage.getByText(/Nothing contacts Codex or OpenAI until you press Connect/i)).toBeVisible();
      const fallback = appPage.getByText('Cannot connect right now?', { exact: true });
      await expect(fallback).toBeVisible();
      await fallback.click();
      await expect(appPage.getByRole('button', { name: 'View recorded sample' })).toBeVisible();
    } finally {
      if (browser) await browser.close().catch(() => {});
      await stopPackagedProcesses().catch(() => {});
      if (child && child.exitCode === null) child.kill();
      await new Promise((resolve) => setTimeout(resolve, 500));
      fs.rmSync(userDataDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200,
      });
    }
  });
  test('completes a live Local Codex safe-sample investigation when explicitly enabled', async () => {
    test.skip(process.env.DEVICE_DNA_LIVE_CODEX !== '1', 'Set DEVICE_DNA_LIVE_CODEX=1 for the owner-supervised live model smoke.');
    requirePackagedArtifact();
    test.setTimeout(240_000);

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'device-dna-live-codex-'));
    const debuggingPort = await getLoopbackPort();
    let child;
    let browser;
    try {
      child = spawn(PACKAGED_EXE, [
        '--user-data-dir=' + userDataDir,
        '--remote-debugging-port=' + debuggingPort,
        '--remote-debugging-address=127.0.0.1',
        '--remote-allow-origins=*',
      ], {
        env: { ...process.env, E2E_MODE: '1' },
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();

      await waitForPackagedWindow();
      browser = await connectToPackagedRenderer(debuggingPort);
      const pages = browser.contexts().flatMap((context) => context.pages());
      const appPage = pages.find((page) => page.url().includes('/dist/index.html'));
      expect(appPage, 'Packaged renderer page was not exposed over the temporary test port.').toBeTruthy();

      await expect(appPage.getByRole('heading', { name: 'Connect Device DNA to AI' })).toBeVisible();
      await appPage.getByRole('button', { name: 'Connect with Codex' }).click();
      await expect(appPage.getByRole('heading', { name: 'Chat with Device DNA' }))
        .toBeVisible({ timeout: 45_000 });

      await appPage.getByRole('button', { name: 'Try the safe sample' }).click();
      await expect(appPage.getByText('Identify this device and explain what it is in plain language.', { exact: true }))
        .toBeVisible({ timeout: 20_000 });

      const resultHeading = appPage.getByRole('heading', { name: /Most likely:/i });
      const allowOnce = appPage.getByRole('button', { name: 'Allow once' });
      for (let approvalCount = 0; approvalCount < 4; approvalCount += 1) {
        const nextState = async () => {
          if (await resultHeading.isVisible().catch(() => false)) return 'result';
          const approvalVisible = await allowOnce.isVisible().catch(() => false);
          const approvalEnabled = approvalVisible
            ? await allowOnce.isEnabled().catch(() => false) : false;
          if (approvalVisible && approvalEnabled) return 'approval';
          const alert = appPage.locator('[role="alert"]:visible').last();
          if (await alert.count()) {
            const message = (await alert.textContent().catch(() => 'Unknown live-run error')).trim();
            throw new Error('Live Local Codex run failed: ' + message);
          }
          return 'working';
        };
        let state = 'working';
        await expect.poll(async () => {
          state = await nextState();
          return state;
        }, { timeout: 90_000, message: 'Waiting for a validated result or an explicit local-check approval' })
          .toMatch(/^(result|approval)$/);
        if (state === 'result') break;
        await allowOnce.click();
      }

      await expect(resultHeading).toBeVisible({ timeout: 120_000 });
      await expect(appPage.getByRole('region', { name: 'Evidence receipt' })).toBeVisible();
      await expect(appPage.getByText(/cited signal/i).first()).toBeVisible();
    } finally {
      if (browser) await browser.close().catch(() => {});
      await stopPackagedProcesses().catch(() => {});
      if (child && child.exitCode === null) child.kill();
      await new Promise((resolve) => setTimeout(resolve, 500));
      fs.rmSync(userDataDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200,
      });
    }
  });
});
