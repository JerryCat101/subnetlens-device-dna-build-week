'use strict';

const path = require('path');

const packageMetadata = require('../../package.json');

const STANDARD_EDITION = Object.freeze({
  id: 'standard',
  displayName: 'Subnetlens',
  shortName: 'Subnetlens',
  deviceDnaEnabled: false,
  judgeDemoEnabled: false,
  updaterEnabled: true,
  mcpPort: null,
  mcpUrl: null,
});

function normalizePort(value, fallback = 43117) {
  const text = String(value ?? '').trim();
  const parsed = /^\d{4,5}$/.test(text) ? Number(text) : Number.NaN;
  return Number.isInteger(parsed) && parsed >= 1024 && parsed <= 65535
    ? parsed
    : fallback;
}

function resolveEdition(rawEdition) {
  // Packaged metadata is the edition boundary. Environment overrides are
  // accepted only while Electron is running the source tree (`electron .`).
  // Passing an explicit value keeps this function pure and easy to test.
  const requested = arguments.length > 0
    ? rawEdition
    : (packageMetadata.subnetlensEdition || (process.defaultApp === true ? process.env.SUBNETLENS_EDITION : null));
  const id = String(requested || '').trim().toLowerCase();
  if (id !== 'device-dna') return STANDARD_EDITION;

  const mcpPort = normalizePort(process.env.SUBNETLENS_DEVICE_DNA_PORT);
  return Object.freeze({
    id: 'device-dna',
    displayName: 'Subnetlens Device DNA',
    shortName: 'Device DNA',
    deviceDnaEnabled: true,
    judgeDemoEnabled: true,
    updaterEnabled: false,
    mcpPort,
    mcpUrl: `http://127.0.0.1:${mcpPort}/mcp`,
  });
}

const edition = resolveEdition();

function configureAppIdentity(app) {
  process.env.SUBNETLENS_EDITION = edition.id;
  if (!edition.deviceDnaEnabled) return edition;

  app.setName(edition.displayName);

  // A dedicated data directory keeps the Build Week edition from reading or
  // mutating the installed product's profiles, licence, vault, or settings.
  // Test/dev launchers that explicitly provide --user-data-dir retain their
  // isolated directory so automated runs remain deterministic.
  const hasExplicitUserData = process.argv.some((arg) => (
    arg === '--user-data-dir' || arg.startsWith('--user-data-dir=')
  ));
  if (!hasExplicitUserData) {
    app.setPath('userData', path.join(app.getPath('appData'), 'Subnetlens Device DNA'));
  }
  return edition;
}

function publicBuildInfo() {
  return {
    edition: edition.id,
    displayName: edition.displayName,
    shortName: edition.shortName,
    deviceDnaEnabled: edition.deviceDnaEnabled,
    judgeDemoEnabled: edition.judgeDemoEnabled,
    updaterEnabled: edition.updaterEnabled,
    mcpUrl: edition.mcpUrl,
  };
}

module.exports = {
  STANDARD_EDITION,
  edition,
  resolveEdition,
  configureAppIdentity,
  publicBuildInfo,
};
