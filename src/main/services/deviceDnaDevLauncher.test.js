import net from 'node:net';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

import { describe, expect, it, vi } from 'vitest';

const cjsRequire = createRequire(import.meta.url);
const launcher = cjsRequire('../../../scripts/device-dna-dev');

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.exitCode = null;
    this.signalCode = null;
    this.killed = false;
  }

  exit(code = 1, signal = null) {
    this.exitCode = code;
    this.signalCode = signal;
    this.emit('exit', code, signal);
  }
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
}

describe('Device DNA development launcher', () => {
  it('pins the custom edition to the clean judge Free entitlement', () => {
    const env = launcher.createDeviceDnaDevEnv({
      PATH: 'test-path',
      SUBNETLENS_DEV_LICENSE: 'pro',
    });

    expect(env).toEqual(expect.objectContaining({
      PATH: 'test-path',
      SUBNETLENS_EDITION: 'device-dna',
      SUBNETLENS_DEV_LICENSE: 'free',
      E2E_MODE: '1',
    }));
  });

  it('rejects an occupied Vite port before launching another process', async () => {
    const server = net.createServer();
    await listen(server);
    const port = server.address().port;

    try {
      await expect(launcher.assertPortAvailable(port)).rejects.toThrow(`Vite port ${port} is already in use`);
    } finally {
      await close(server);
    }
  });

  it('stops waiting immediately when its Vite child exits', async () => {
    const vite = new FakeChild();
    const ready = launcher.waitForVite(vite);

    vite.exit(1);

    await expect(ready).rejects.toThrow('Vite exited before becoming ready');
  });

  it('does not launch Electron when Vite exits at the readiness boundary', async () => {
    const vite = new FakeChild();
    const launchFn = vi.fn(() => vite);
    const stopFn = vi.fn();

    await expect(launcher.main({
      assertPortAvailableFn: vi.fn(async () => {}),
      launchFn,
      stopFn,
      waitForViteFn: vi.fn(async (child) => child.exit(1)),
      electronPath: 'electron-test.exe',
    })).rejects.toThrow('Vite stopped before Electron could start');

    expect(launchFn).toHaveBeenCalledOnce();
    expect(stopFn).toHaveBeenCalledWith(1);
  });
});
