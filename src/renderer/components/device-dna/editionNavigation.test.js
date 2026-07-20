import { describe, expect, it } from 'vitest';
import {
  DEVICE_DNA_PAGE_KEYS,
  STANDARD_PAGE_KEYS,
  navigationPageKeys,
  resolveDeviceDnaPageKey,
  sidebarPageIsVisible,
} from './editionNavigation';

describe('Device DNA edition navigation', () => {
  it('keeps the standard product navigation unchanged', () => {
    expect(navigationPageKeys(false)).toBe(STANDARD_PAGE_KEYS);
    expect(STANDARD_PAGE_KEYS).toEqual([
      'dashboard', 'map', 'radar', 'risk', 'toolkit', 'devices',
      'control', 'scheduler', 'vault', 'ipam', 'settings', 'help',
    ]);
  });

  it('limits the Build Week edition to the focused verification surfaces', () => {
    expect(navigationPageKeys(true)).toBe(DEVICE_DNA_PAGE_KEYS);
    expect(DEVICE_DNA_PAGE_KEYS).toEqual(['device-dna', 'map', 'devices', 'help']);
    expect(sidebarPageIsVisible(true, 'device-dna', true)).toBe(true);
    expect(sidebarPageIsVisible(true, 'map')).toBe(true);
    expect(sidebarPageIsVisible(true, 'devices')).toBe(true);
    expect(sidebarPageIsVisible(true, 'settings')).toBe(false);
    expect(sidebarPageIsVisible(true, 'radar')).toBe(false);
    expect(sidebarPageIsVisible(true, 'vault')).toBe(false);
    expect(resolveDeviceDnaPageKey('devices')).toBe('devices');
    expect(resolveDeviceDnaPageKey('settings')).toBe('device-dna');
    expect(resolveDeviceDnaPageKey('radar')).toBe('device-dna');
  });

  it('hides edition-only entries from the normal product', () => {
    expect(sidebarPageIsVisible(false, 'device-dna', true)).toBe(false);
    expect(sidebarPageIsVisible(false, 'map')).toBe(true);
  });
});
