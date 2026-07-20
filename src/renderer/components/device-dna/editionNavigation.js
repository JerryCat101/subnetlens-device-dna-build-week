export const STANDARD_PAGE_KEYS = [
  'dashboard',
  'map',
  'radar',
  'risk',
  'toolkit',
  'devices',
  'control',
  'scheduler',
  'vault',
  'ipam',
  'settings',
  'help',
];

export const DEVICE_DNA_PAGE_KEYS = ['device-dna', 'map', 'devices', 'help'];
export const DEVICE_DNA_SIDEBAR_KEYS = new Set(['device-dna', 'map', 'devices']);

export function navigationPageKeys(deviceDnaEnabled) {
  return deviceDnaEnabled ? DEVICE_DNA_PAGE_KEYS : STANDARD_PAGE_KEYS;
}

export function sidebarPageIsVisible(deviceDnaEnabled, pageKey, editionOnly = false) {
  if (deviceDnaEnabled) return DEVICE_DNA_SIDEBAR_KEYS.has(pageKey);
  return !editionOnly;
}

export function resolveDeviceDnaPageKey(pageKey) {
  return DEVICE_DNA_PAGE_KEYS.includes(pageKey) ? pageKey : 'device-dna';
}
