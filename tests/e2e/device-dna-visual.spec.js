/**
 * Repeatable visual QA and Devpost gallery capture for Device DNA.
 *
 * This uses an empty Windows home so Codex readiness intentionally stops at
 * setup, then opens the immutable recorded synthetic result. No real network
 * scan, model run, or private device data is involved.
 */

const { test, expect } = require('@playwright/test');
const path = require('path');
const os = require('os');
const fs = require('fs');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');
const { launchApp, closeApp } = require('./fixtures');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const VITE_BIN = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const GALLERY_DIR = path.join(REPO_ROOT, 'build-week', 'gallery');
const QA_DIR = path.join(REPO_ROOT, 'build-week', 'qa-screenshots');

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function waitForPreview(url, processState) {
  const deadline = Date.now() + 15_000;
  return new Promise((resolve, reject) => {
    const probe = () => {
      if (processState.exited) {
        reject(new Error(`Vite preview exited before becoming ready.\n${processState.output}`));
        return;
      }
      const request = http.get(url, (response) => {
        response.resume();
        if (response.statusCode >= 200 && response.statusCode < 500) {
          resolve();
          return;
        }
        retry();
      });
      request.on('error', retry);
    };
    const retry = () => {
      if (Date.now() >= deadline) {
        reject(new Error(`Timed out waiting for Vite preview at ${url}.\n${processState.output}`));
        return;
      }
      setTimeout(probe, 100);
    };
    probe();
  });
}

async function capture(window, filePath) {
  await window.waitForTimeout(300);
  await window.screenshot({
    path: filePath,
    animations: 'disabled',
    caret: 'hide',
  });
}

test.describe('Device DNA visual QA', () => {
  let ctx;
  let preview;
  let previewUrl;
  let emptyHome;

  test.beforeAll(async () => {
    fs.mkdirSync(GALLERY_DIR, { recursive: true });
    fs.mkdirSync(QA_DIR, { recursive: true });
    emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'device-dna-visual-home-'));

    const port = await reservePort();
    previewUrl = `http://127.0.0.1:${port}`;
    const processState = { exited: false, output: '' };
    preview = spawn(process.execPath, [
      VITE_BIN,
      'preview',
      '--host', '127.0.0.1',
      '--port', String(port),
      '--strictPort',
    ], {
      cwd: REPO_ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const record = (chunk) => {
      processState.output = `${processState.output}${chunk}`.slice(-8_000);
    };
    preview.stdout.on('data', record);
    preview.stderr.on('data', record);
    preview.once('exit', (code, signal) => {
      processState.exited = true;
      record(`\nExited with code ${code}, signal ${signal}`);
    });
    await waitForPreview(previewUrl, processState);
  });

  test.afterAll(async () => {
    await closeApp(ctx);
    if (preview && preview.exitCode === null) preview.kill();
    if (emptyHome) {
      fs.rmSync(emptyHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  test('captures setup, recorded result, evidence receipt, and compact layouts', async () => {
    test.setTimeout(60_000);
    ctx = await launchApp({
      env: {
        SUBNETLENS_EDITION: 'device-dna',
        SUBNETLENS_DEV_LICENSE: 'free',
        VITE_DEV_SERVER_URL: previewUrl,
        USERPROFILE: emptyHome,
        HOME: emptyHome,
      },
    });
    const { window } = ctx;

    await window.setViewportSize({ width: 1800, height: 1200 });
    await expect(window.getByRole('heading', { name: 'Connect Device DNA to AI' })).toBeVisible({ timeout: 20_000 });
    const sampleFallback = window.getByText('Cannot connect right now?', { exact: true });
    await sampleFallback.click({ force: false });
    const setupSampleButton = window.getByRole('button', { name: 'View recorded sample' });
    await expect(setupSampleButton).toBeVisible();
    await capture(window, path.join(GALLERY_DIR, 'device-dna-01-private-setup.png'));

    await window.setViewportSize({ width: 900, height: 600 });
    await expect(window.getByTestId('device-dna-page')).toBeVisible();
    const compactMetrics = await window.evaluate(() => ({
      viewportWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(compactMetrics.scrollWidth).toBeLessThanOrEqual(compactMetrics.viewportWidth + 1);
    const setupMetrics = await window.evaluate(() => {
      const setup = document.querySelector('.dna-connection-setup');
      const connect = setup?.querySelector('.dna-connection-actions .is-primary');
      if (!setup || !connect) return null;
      const setupRect = setup.getBoundingClientRect();
      const connectRect = connect.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      return {
        fitsHorizontally: setupRect.left >= 0 && setupRect.right <= viewportWidth + 1,
        connectVisible: connectRect.top >= 0 && connectRect.bottom <= viewportHeight + 1,
      };
    });
    expect(setupMetrics).not.toBeNull();
    expect(setupMetrics.fitsHorizontally).toBe(true);
    expect(setupMetrics.connectVisible).toBe(true);
    await capture(window, path.join(QA_DIR, 'device-dna-setup-900x600.png'));

    await window.setViewportSize({ width: 1800, height: 1200 });
    const sampleButton = window.getByRole('button', { name: 'View recorded sample' });
    await expect(sampleButton).toBeVisible();
    await sampleButton.click();
    await expect(window.getByText(/Recorded · offline replay/i)).toBeVisible({ timeout: 10_000 });
    await expect(window.getByText(/Synthetic sample · no network traffic/i).first()).toBeVisible();
    await capture(window, path.join(GALLERY_DIR, 'device-dna-02-recorded-result.png'));

    const wideMetrics = await window.evaluate(() => {
      const content = document.querySelector('.dna-content');
      const chat = document.querySelector('.dna-chat-shell');
      const result = document.querySelector('.dna-complete-message .dna-message-column');
      const page = document.querySelector('.dna-page');
      if (!content || !chat || !page || !result) return null;
      const contentRect = content.getBoundingClientRect();
      const pageRect = page.getBoundingClientRect();
      const chatRect = chat.getBoundingClientRect();
      const resultRect = result.getBoundingClientRect();
      return {
        contentWidth: contentRect.width,
        chatWidth: chatRect.width,
        resultWidth: resultRect.width,
        leftGap: chatRect.left - pageRect.left,
        rightGap: pageRect.right - chatRect.right,
      };
    });
    expect(wideMetrics).not.toBeNull();
    expect(wideMetrics.contentWidth).toBeGreaterThanOrEqual(1490);
    expect(wideMetrics.chatWidth).toBeGreaterThan(1400);
    expect(wideMetrics.resultWidth).toBeGreaterThan(1200);
    expect(Math.abs(wideMetrics.leftGap - wideMetrics.rightGap)).toBeLessThanOrEqual(8);
    await capture(window, path.join(QA_DIR, 'device-dna-recorded-result-1800x1200.png'));
    await window.setViewportSize({ width: 1920, height: 1080 });
    const fullHdMetrics = await window.evaluate(() => ({
      viewportWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      chatWidth: document.querySelector('.dna-chat-shell')?.getBoundingClientRect().width || 0,
    }));
    expect(fullHdMetrics.scrollWidth).toBeLessThanOrEqual(fullHdMetrics.viewportWidth + 1);
    expect(fullHdMetrics.chatWidth).toBeGreaterThan(1400);
    await capture(window, path.join(QA_DIR, 'device-dna-recorded-result-1920x1080.png'));


    await window.setViewportSize({ width: 1366, height: 768 });
    await capture(window, path.join(QA_DIR, 'device-dna-recorded-result-1366x768.png'));

    await window.setViewportSize({ width: 1800, height: 1200 });
    const receipt = window.getByRole('heading', { name: 'Evidence receipt' });
    await receipt.scrollIntoViewIfNeeded();
    await expect(receipt).toBeVisible();
    await capture(window, path.join(GALLERY_DIR, 'device-dna-03-evidence-receipt.png'));

    const details = window.getByRole('button', { name: /Technical details/i });
    await details.scrollIntoViewIfNeeded();
    await details.click();
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    const identityBoundary = window.getByText('Identity boundary', { exact: true });
    await identityBoundary.evaluate((node) => node.scrollIntoView({ block: 'start', behavior: 'auto' }));
    await expect(identityBoundary).toBeVisible();
    await window.waitForTimeout(300);
    await capture(window, path.join(GALLERY_DIR, 'device-dna-04-technical-details.png'));
  });
});
