/**
 * Production-renderer smoke coverage for the Device DNA custom edition.
 *
 * These checks deliberately avoid starting a model run. They verify the exact
 * Electron boundary, focused shell, compact layout, and accessibility state on
 * a fresh profile regardless of whether the machine running the suite has
 * Codex installed and signed in.
 */

const path = require('path');
const net = require('net');
const http = require('http');
const { spawn } = require('child_process');
const { test, expect } = require('@playwright/test');
const { launchApp, closeApp } = require('./fixtures');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const VITE_BIN = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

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

async function expectLiveVisNetwork(window, expectedDeviceCount) {
  const mapPage = window.getByTestId('network-map-page');
  await expect(mapPage).toBeVisible();
  await expect(mapPage.getByText(`${expectedDeviceCount} devices`, { exact: true })).toBeVisible();
  await expect(mapPage.getByText('Scan your network to draw the map', { exact: true })).toHaveCount(0);

  const canvas = mapPage.locator('.vis-network canvas').first();
  await expect(canvas).toBeVisible();

  const readCanvas = () => canvas.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const context = element.getContext('2d');
    if (!context || element.width === 0 || element.height === 0) {
      return {
        width: element.width,
        height: element.height,
        cssWidth: rect.width,
        cssHeight: rect.height,
        paintedPixels: 0,
      };
    }

    const pixels = context.getImageData(0, 0, element.width, element.height).data;
    let paintedPixels = 0;
    // A blank vis-network canvas is fully transparent. Stop after a generous
    // proof threshold so this remains cheap even on a high-DPI display.
    for (let index = 3; index < pixels.length && paintedPixels < 2_000; index += 4) {
      if (pixels[index] !== 0) paintedPixels += 1;
    }
    return {
      width: element.width,
      height: element.height,
      cssWidth: rect.width,
      cssHeight: rect.height,
      paintedPixels,
    };
  });

  await expect.poll(async () => (await readCanvas()).paintedPixels, {
    timeout: 15_000,
    message: 'expected vis-network to paint discovered device nodes',
  }).toBeGreaterThan(100);

  const metrics = await readCanvas();
  expect(metrics.width).toBeGreaterThan(0);
  expect(metrics.height).toBeGreaterThan(0);
  expect(metrics.cssWidth).toBeGreaterThan(0);
  expect(metrics.cssHeight).toBeGreaterThan(0);
  return metrics;
}

test.describe('Subnetlens Device DNA custom edition', () => {
  let ctx;
  let preview;
  let previewUrl;

  test.beforeAll(async () => {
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
    if (!preview || preview.exitCode !== null) return;
    preview.kill();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 2_000);
      preview.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  });

  test.beforeEach(async () => {
    ctx = undefined;
    ctx = await launchApp({
      env: {
        SUBNETLENS_EDITION: 'device-dna',
        VITE_DEV_SERVER_URL: previewUrl,
        CLAUDE_TEST: '1',
        SUBNETLENS_DEV_LICENSE: 'free',
      },
    });
  });

  test.afterEach(async () => {
    await closeApp(ctx);
  });

  test('launches directly into the focused Device DNA workspace', async () => {
    const { window } = ctx;
    await expect(window).toHaveTitle(/Subnetlens Device DNA/i);
    await expect(window.getByTestId('device-dna-page')).toBeVisible();

    const visibleNavigation = await window.locator('nav button[data-tour^="sidebar-"]:visible')
      .evaluateAll((items) => items.map((item) => item.getAttribute('data-tour')));
    expect(visibleNavigation).toEqual([
      'sidebar-device-dna',
      'sidebar-map',
      'sidebar-devices',
    ]);
    await expect(window.getByText('Build Week Edition', { exact: true })).toBeVisible();
    const visibleVersionLabels = await window.getByText(/Subnetlens v1\.0\.0-beta/i)
      .evaluateAll((nodes) => nodes.filter((node) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && rect.width > 0
          && rect.height > 0;
      }).length);
    expect(visibleVersionLabels).toBe(0);
  });

  test('has no onboarding or unrelated product overlays in the judge path', async () => {
    const { window } = ctx;
    await expect(window.locator('[aria-modal="true"]')).toHaveCount(0);
    await expect(window.locator('[data-testid="feedback-button"]')).toHaveCount(0);
    await expect(window.locator('button[aria-label^="License tier:"]')).toHaveCount(0);
    await expect(window.locator('nav button[data-tour="sidebar-settings"]')).toHaveCount(0);
  });
  test('uses the Free Build Week shell paths instead of hidden product settings', async () => {
    const { window } = ctx;
    const liveToggle = window.getByRole('switch', {
      name: /Live Mode is not included in this Build Week edition/i,
    });

    await expect(liveToggle).toBeVisible();
    await expect(liveToggle).toHaveAttribute('data-locked', 'true');
    await liveToggle.click();
    await expect(window.getByText("Live Mode isn't included in this Build Week edition.", { exact: true }))
      .toBeVisible();

    await window.evaluate(() => window.electronAPI.__test_seedDevices({
      profileId: '192.0.2',
      count: 3,
      enableAllFeatures: false,
    }));
    await window.reload();
    await window.waitForLoadState('domcontentloaded');

    await expect(window.getByTestId('profile-switcher-trigger')).toBeVisible();
    await window.getByTestId('profile-switcher-trigger').click();
    await window.getByRole('button', { name: /New profile/i }).click();

    await expect(window.getByText('One network in the Build Week edition', { exact: true })).toBeVisible();
    await expect(window.getByRole('button', { name: 'Open Network Map' })).toBeVisible();
    await expect(window.getByRole('button', { name: /Plans from/i })).toHaveCount(0);
    await expect(window.getByRole('button', { name: /Already have a key/i })).toHaveCount(0);
  });


  test('fits the supported minimum viewport without horizontal page overflow', async () => {
    const { window } = ctx;
    await window.setViewportSize({ width: 900, height: 600 });
    await window.waitForTimeout(250);

    const dimensions = await window.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport + 1);
    expect(dimensions.body).toBeLessThanOrEqual(dimensions.viewport + 1);
    await expect(window.getByTestId('device-dna-page')).toBeVisible();
  });

  test('keeps closed technical content out of the keyboard order when available', async () => {
    const { window } = ctx;
    const trigger = window.getByRole('button', { name: /Technical details/i });
    if (await trigger.count() === 0) {
      await expect(window.getByTestId('device-dna-page')).toBeVisible();
      return;
    }

    const panelId = await trigger.getAttribute('aria-controls');
    const panel = window.locator(`#${panelId}`);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toHaveAttribute('aria-hidden', 'true');
    await expect(panel).toHaveAttribute('inert', '');
    const focusable = await panel.locator('button, input, textarea, select, a[href], [tabindex]')
      .evaluateAll((items) => items.filter((item) => item.tabIndex >= 0).length);
    expect(focusable).toBe(0);
  });

  test('renders discovered devices on the Network Map after navigating away and back', async () => {
    const { window } = ctx;
    const deviceCount = 12;

    await window.evaluate(async (count) => {
      await window.electronAPI.__test_seedDevices({
        profileId: '10.99.0',
        count,
      });
    }, deviceCount);
    await window.reload();
    await window.waitForLoadState('domcontentloaded');
    await expect(window.getByTestId('device-dna-page')).toBeVisible();

    await window.locator('nav button[data-tour="sidebar-map"]').click();
    const firstMapMetrics = await expectLiveVisNetwork(window, deviceCount);
    expect(firstMapMetrics.paintedPixels).toBeGreaterThan(100);

    // The custom edition unmounts inactive pages. This is the lifecycle path
    // that previously destroyed the vis-network instance and left a blank map.
    await window.locator('nav button[data-tour="sidebar-devices"]').click();
    await expect(window.getByRole('heading', { name: 'Devices', exact: true })).toBeVisible();
    await expect(window.getByText(`${deviceCount} devices`, { exact: true })).toBeVisible();
    await expect(window.getByTestId('network-map-page')).toHaveCount(0);

    await window.locator('nav button[data-tour="sidebar-map"]').click();
    const secondMapMetrics = await expectLiveVisNetwork(window, deviceCount);
    expect(secondMapMetrics.paintedPixels).toBeGreaterThan(100);
  });
});
