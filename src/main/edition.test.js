import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const ORIGINAL_ARGV = [...process.argv];
const ORIGINAL_DEFAULT_APP = process.defaultApp;
const ORIGINAL_EDITION = process.env.SUBNETLENS_EDITION;
const ORIGINAL_MCP_PORT = process.env.SUBNETLENS_DEVICE_DNA_PORT;

function restoreEnvironment(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

async function loadEdition({
  defaultApp = true,
  requestedEdition = 'device-dna',
  mcpPort,
} = {}) {
  vi.resetModules();
  process.defaultApp = defaultApp;
  if (requestedEdition === undefined) delete process.env.SUBNETLENS_EDITION;
  else process.env.SUBNETLENS_EDITION = requestedEdition;
  if (mcpPort === undefined) delete process.env.SUBNETLENS_DEVICE_DNA_PORT;
  else process.env.SUBNETLENS_DEVICE_DNA_PORT = String(mcpPort);

  const loaded = await import('./edition.js');
  return loaded.default || loaded;
}

function fakeApp(appData = 'C:\\Users\\judge\\AppData\\Roaming') {
  return {
    setName: vi.fn(),
    setPath: vi.fn(),
    getPath: vi.fn((name) => {
      if (name !== 'appData') throw new Error(`Unexpected app path request: ${name}`);
      return appData;
    }),
  };
}

afterEach(() => {
  process.argv = [...ORIGINAL_ARGV];
  process.defaultApp = ORIGINAL_DEFAULT_APP;
  restoreEnvironment('SUBNETLENS_EDITION', ORIGINAL_EDITION);
  restoreEnvironment('SUBNETLENS_DEVICE_DNA_PORT', ORIGINAL_MCP_PORT);
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('Device DNA edition parsing', () => {
  it('normalizes the explicit edition id and constrains the loopback MCP port', async () => {
    const editionModule = await loadEdition({ mcpPort: 65535 });

    expect(editionModule.resolveEdition('  DEVICE-DNA  ')).toEqual(expect.objectContaining({
      id: 'device-dna',
      deviceDnaEnabled: true,
      updaterEnabled: false,
      mcpPort: 65535,
      mcpUrl: 'http://127.0.0.1:65535/mcp',
    }));

    for (const invalidPort of ['1023', '65536', '43117junk', '']) {
      process.env.SUBNETLENS_DEVICE_DNA_PORT = invalidPort;
      expect(editionModule.resolveEdition('device-dna')).toEqual(expect.objectContaining({
        mcpPort: 43117,
        mcpUrl: 'http://127.0.0.1:43117/mcp',
      }));
    }
  });

  it('falls back to the immutable standard edition for unknown input', async () => {
    const editionModule = await loadEdition();

    for (const value of [undefined, null, '', 'standard', 'device_dna', 'device-dna-preview']) {
      expect(editionModule.resolveEdition(value)).toBe(editionModule.STANDARD_EDITION);
    }
    expect(Object.isFrozen(editionModule.STANDARD_EDITION)).toBe(true);
  });

  it('ignores a development environment override outside an Electron source-tree launch', async () => {
    const editionModule = await loadEdition({
      defaultApp: false,
      requestedEdition: 'device-dna',
    });

    expect(editionModule.edition).toBe(editionModule.STANDARD_EDITION);
    expect(editionModule.publicBuildInfo()).toEqual(expect.objectContaining({
      edition: 'standard',
      deviceDnaEnabled: false,
      updaterEnabled: true,
      mcpUrl: null,
    }));
  });
});

describe('Device DNA user-data directory isolation', () => {
  it('uses a dedicated user-data directory when none was supplied', async () => {
    process.argv = ['electron', '.'];
    const editionModule = await loadEdition();
    const appData = 'C:\\Users\\judge\\AppData\\Roaming';
    const app = fakeApp(appData);

    const configured = editionModule.configureAppIdentity(app);

    expect(configured.id).toBe('device-dna');
    expect(process.env.SUBNETLENS_EDITION).toBe('device-dna');
    expect(app.setName).toHaveBeenCalledWith('Subnetlens Device DNA');
    expect(app.setPath).toHaveBeenCalledWith(
      'userData',
      path.join(appData, 'Subnetlens Device DNA'),
    );
  });

  it.each([
    ['equals form', ['--user-data-dir=C:\\tmp\\subnetlens-device-dna-test']],
    ['split form', ['--user-data-dir', 'C:\\tmp\\subnetlens-device-dna-test']],
  ])('preserves an explicit --user-data-dir in $0', async (_label, userDataArgs) => {
    process.argv = ['electron', '.', ...userDataArgs];
    const editionModule = await loadEdition();
    const app = fakeApp();

    editionModule.configureAppIdentity(app);

    expect(app.setName).toHaveBeenCalledWith('Subnetlens Device DNA');
    expect(app.getPath).not.toHaveBeenCalled();
    expect(app.setPath).not.toHaveBeenCalled();
  });

  it('does not rename or relocate the standard app', async () => {
    process.argv = ['electron', '.'];
    const editionModule = await loadEdition({
      defaultApp: false,
      requestedEdition: 'device-dna',
    });
    const app = fakeApp();

    const configured = editionModule.configureAppIdentity(app);

    expect(configured).toBe(editionModule.STANDARD_EDITION);
    expect(app.setName).not.toHaveBeenCalled();
    expect(app.getPath).not.toHaveBeenCalled();
    expect(app.setPath).not.toHaveBeenCalled();
  });
});
