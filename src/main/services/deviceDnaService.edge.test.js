import { createRequire } from 'node:module';

import { afterEach, describe, expect, it, vi } from 'vitest';

// Device DNA is CommonJS and resolves these collaborators with native require().
// Reading the same cache entries keeps spies attached to the exact objects used
// by the service, rather than to Vite's ESM interop wrappers.
const nodeRequire = createRequire(import.meta.url);
const tls = nodeRequire('node:tls');
const deepScanService = nodeRequire('./deepScanService.js');
const historyService = nodeRequire('./historyService.js');
const passiveDiscovery = nodeRequire('./passiveDiscoveryService.js');
const deviceDnaModule = nodeRequire('./deviceDnaService.js');

const {
  DeviceDnaService,
  DEMO_CASE_ID,
} = deviceDnaModule;

const ARM_TTL_MS = 30 * 60_000;

describe('Deep scan cancellation boundary', () => {
  it('does not create a TLS socket for a pre-aborted Device DNA check', async () => {
    const connect = vi.spyOn(tls, 'connect');
    const controller = new AbortController();
    controller.abort();

    await expect(deepScanService.checkTLS('192.168.50.20', 443, 4_500, controller.signal))
      .resolves.toEqual(expect.objectContaining({ success: false, error: 'Request cancelled' }));
    expect(connect).not.toHaveBeenCalled();
  });
});

class MemoryStore {
  constructor(initial = {}) {
    this.store = structuredClone(initial);
  }

  get(key, fallback) {
    const value = this.store[key];
    return value === undefined ? fallback : value;
  }

  set(key, value) {
    this.store[key] = structuredClone(value);
  }
}

function createDevice(overrides = {}) {
  return {
    ip: '192.168.50.20',
    mac: '00:11:22:33:44:55',
    hostname: 'camera-room.local',
    vendor: 'Asteria Embedded Systems',
    osHint: 'Embedded Linux',
    alive: true,
    openPorts: [80, 443, 554],
    type: 'unknown',
    typeConfidence: 0.28,
    ...overrides,
  };
}

function createAppState(profiles = {}) {
  const defaultDevice = createDevice();
  return new MemoryStore({
    activeProfileId: 'alpha',
    networks: {
      alpha: {
        id: 'alpha',
        name: 'Alpha network',
        subnet: '192.168.50.0/24',
        devices: [defaultDevice],
      },
      ...profiles,
    },
  });
}

function createService(options = {}) {
  return new DeviceDnaService({
    enabled: true,
    appStateStore: options.appStateStore || new MemoryStore(),
    store: options.store || new MemoryStore({
      version: 1,
      aliases: {},
      customRules: [],
      audit: [],
    }),
    approvalTtlMs: options.approvalTtlMs,
  });
}

function prepareAndArmLive(service, profileId = 'alpha', ip = '192.168.50.20') {
  const workspace = service.prepareLiveDevice(profileId, ip);
  const caseId = workspace.activeCase.id;
  const armed = service.armCase(caseId);
  return {
    alias: armed.alias,
    caseData: service.cases.get(caseId),
    caseId,
  };
}

function currentApproval(service) {
  const approval = service.pendingApproval?.public;
  expect(approval).toEqual(expect.objectContaining({
    id: expect.stringMatching(/^approval-/),
    alias: expect.stringMatching(/^device-/),
  }));
  return approval;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('DeviceDnaService authorization invalidation', () => {
  it.each([
    {
      boundary: 'the selected IP is reassigned to a different MAC',
      mutate(device) {
        device.mac = '00:11:22:33:44:99';
      },
    },
    {
      boundary: 'the selected MAC moves to a different IP',
      mutate(device) {
        device.ip = '192.168.50.21';
      },
    },
  ])('invalidates approval when $boundary', async ({ mutate }) => {
    const appStateStore = createAppState();
    const service = createService({ appStateStore });
    const { alias, caseData } = prepareAndArmLive(service);
    const checkHeaders = vi.spyOn(deepScanService, 'checkHeaders')
      .mockResolvedValue({ success: true, statusCode: 200, headers: {}, missing: [] });

    const outcome = service.requestProbe(alias, 'http_metadata');
    const approval = currentApproval(service);
    mutate(appStateStore.store.networks.alpha.devices[0]);

    await expect(service.resolveApproval(approval.id, true)).resolves.toEqual({
      resolved: true,
      approved: false,
      reason: 'authorization-expired',
    });
    await expect(outcome).resolves.toEqual({
      approved: false,
      reason: 'authorization-expired',
      alias,
    });
    expect(checkHeaders).not.toHaveBeenCalled();
    expect(caseData.armed).toBe(false);
    expect(caseData.probes).toHaveLength(0);
  });

  it('cancels a pending approval and disarms the case when mode changes', async () => {
    const service = createService();
    service.armCase(DEMO_CASE_ID);
    const outcome = service.requestProbe('device-07', 'http_metadata');
    currentApproval(service);

    const workspace = service.setMode('live');

    await expect(outcome).resolves.toEqual({
      approved: false,
      reason: 'mode-changed',
      alias: 'device-07',
    });
    expect(workspace.pendingApproval).toBeNull();
    expect(service.cases.get(DEMO_CASE_ID)).toEqual(expect.objectContaining({
      armed: false,
      armedUntil: null,
    }));
  });

  it('invalidates an approval granted after the arm lease expires', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
    const service = createService({ approvalTtlMs: ARM_TTL_MS + 60_000 });
    const armed = service.armCase(DEMO_CASE_ID);
    const outcome = service.requestProbe('device-07', 'passive_discovery');
    const approval = currentApproval(service);

    vi.setSystemTime(armed.expiresAt + 1);

    await expect(service.resolveApproval(approval.id, true)).resolves.toEqual({
      resolved: true,
      approved: false,
      reason: 'authorization-expired',
    });
    await expect(outcome).resolves.toEqual({
      approved: false,
      reason: 'authorization-expired',
      alias: 'device-07',
    });
    expect(service.cases.get(DEMO_CASE_ID)).toEqual(expect.objectContaining({
      armed: false,
      armedUntil: null,
      probes: [],
    }));
  });
});

describe('DeviceDnaService in-flight approval invalidation', () => {
  it('aborts and discards a probe result when the case is disarmed during the approved action', async () => {
    const appStateStore = createAppState({
      alpha: {
        id: 'alpha',
        name: 'Alpha network',
        subnet: '192.168.50.0/24',
        devices: [createDevice({ openPorts: [80] })],
      },
    });
    const service = createService({ appStateStore });
    const { alias, caseData, caseId } = prepareAndArmLive(service);
    const initialEvidence = structuredClone(caseData.evidence);
    const initialRevision = caseData.evidenceRevision;
    let finishProbe;
    const checkHeaders = vi.spyOn(deepScanService, 'checkHeaders').mockImplementation(() => new Promise((resolve) => {
      finishProbe = resolve;
    }));

    const outcome = service.requestProbe(alias, 'http_metadata');
    const approval = currentApproval(service);
    const resolution = service.resolveApproval(approval.id, true);
    await vi.waitFor(() => expect(checkHeaders).toHaveBeenCalledOnce());
    const signal = service.inFlightApproval.controller.signal;
    expect(checkHeaders.mock.calls[0][4]).toBe(signal);

    service.disarmCase(caseId, 'test-cancel');
    expect(signal.aborted).toBe(true);
    finishProbe({ success: true, statusCode: 200, headers: { server: 'nginx' }, missing: [] });

    await expect(resolution).resolves.toEqual({
      resolved: true,
      approved: false,
      reason: 'case-disarmed',
    });
    await expect(outcome).resolves.toEqual({
      approved: false,
      reason: 'case-disarmed',
      alias,
    });
    expect(caseData.evidence).toEqual(initialEvidence);
    expect(caseData.evidenceRevision).toBe(initialRevision);
    expect(caseData.status).toBe('ready');
    expect(caseData.probes).toEqual([
      expect.objectContaining({ type: 'http_metadata', status: 'cancelled' }),
    ]);
    expect(caseData.probes[0]).not.toHaveProperty('evidenceId');
  });

  it('discards a completed probe when the selected device revision changes in flight', async () => {
    const appStateStore = createAppState({
      alpha: {
        id: 'alpha',
        name: 'Alpha network',
        subnet: '192.168.50.0/24',
        devices: [createDevice({ openPorts: [80] })],
      },
    });
    const service = createService({ appStateStore });
    const { alias, caseData } = prepareAndArmLive(service);
    const initialRevision = caseData.evidenceRevision;
    let finishProbe;
    vi.spyOn(deepScanService, 'checkHeaders').mockImplementation(() => new Promise((resolve) => {
      finishProbe = resolve;
    }));

    const outcome = service.requestProbe(alias, 'http_metadata');
    const approval = currentApproval(service);
    const resolution = service.resolveApproval(approval.id, true);
    await vi.waitFor(() => expect(finishProbe).toBeTypeOf('function'));

    appStateStore.store.networks.alpha.devices[0].openPorts = [80, 443];
    finishProbe({ success: true, statusCode: 200, headers: { server: 'nginx' }, missing: [] });

    await expect(resolution).resolves.toEqual({
      resolved: true,
      approved: false,
      reason: 'case-disarmed',
    });
    await expect(outcome).resolves.toEqual({
      approved: false,
      reason: 'case-disarmed',
      alias,
    });
    expect(caseData.evidence.some((item) => item.source === 'http_metadata')).toBe(false);
    expect(caseData.evidence.find((item) => item.source === 'observed_ports')?.facts.ports)
      .toEqual([80, 443]);
    expect(caseData.evidenceRevision).not.toBe(initialRevision);
    expect(caseData.status).toBe('ready');
    expect(caseData.armed).toBe(false);
  });
});
describe('DeviceDnaService passive-discovery ownership', () => {
  it('starts and stops a listener that it owns', async () => {
    vi.useFakeTimers();
    const start = vi.spyOn(passiveDiscovery, 'start').mockReturnValue({ started: true });
    const stop = vi.spyOn(passiveDiscovery, 'stop').mockReturnValue({ stopped: true });
    vi.spyOn(passiveDiscovery, 'getSeenDeviceByIp').mockReturnValue({
      services: ['_ipp._tcp.local', 'urn:schemas-upnp-org:device:DigitalSecurityCamera:1'],
    });
    const service = createService();

    const probe = service._probePassive({ ip: '192.168.50.20' });
    await vi.advanceTimersByTimeAsync(3_000);
    const evidence = await probe;

    expect(start).toHaveBeenCalledWith('device-dna-probe');
    expect(stop).toHaveBeenCalledWith('device-dna-probe');
    expect(evidence.facts).toEqual(expect.objectContaining({
      mdnsServices: ['_ipp._tcp'],
      ssdpClasses: ['digital-security-camera'],
      observationWindowSeconds: 3,
    }));
  });

  it('does not stop a listener owned by another feature', async () => {
    vi.useFakeTimers();
    const start = vi.spyOn(passiveDiscovery, 'start').mockReturnValue({ started: false, reason: 'already_running' });
    const stop = vi.spyOn(passiveDiscovery, 'stop').mockReturnValue({ stopped: false, reason: 'still_in_use' });
    vi.spyOn(passiveDiscovery, 'getSeenDeviceByIp').mockReturnValue(null);
    const service = createService();

    const probe = service._probePassive({
      ip: '192.168.50.20',
      mdnsServices: ['_http._tcp'],
    });
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(probe).resolves.toEqual(expect.objectContaining({
      source: 'passive_discovery',
      facts: expect.objectContaining({ mdnsServices: ['_http._tcp'] }),
    }));

    expect(start).toHaveBeenCalledWith('device-dna-probe');
    expect(stop).toHaveBeenCalledWith('device-dna-probe');
  });

  it('cleans up its listener when evidence collection throws', async () => {
    vi.useFakeTimers();
    vi.spyOn(passiveDiscovery, 'start').mockReturnValue({ started: true });
    const stop = vi.spyOn(passiveDiscovery, 'stop').mockReturnValue({ stopped: true });
    vi.spyOn(passiveDiscovery, 'getSeenDeviceByIp').mockImplementation(() => {
      throw new Error('synthetic discovery read failure');
    });
    const service = createService();

    const probe = service._probePassive({ ip: '192.168.50.20' });
    const settled = probe.then(
      (value) => ({ status: 'fulfilled', value }),
      (error) => ({ status: 'rejected', error }),
    );
    await vi.advanceTimersByTimeAsync(3_000);

    const result = await settled;
    expect(result.status).toBe('rejected');
    expect(result.error.message).toMatch(/synthetic discovery read failure/i);
    expect(stop).toHaveBeenCalledWith('device-dna-probe');
  });
});

describe('DeviceDnaService failed active probes', () => {
  it.each([
    {
      probeType: 'http_metadata',
      method: 'checkHeaders',
      ports: [80],
      failure: { success: false, statusCode: 503, headers: { server: 'nginx' } },
      evidenceSource: 'http_metadata',
    },
    {
      probeType: 'tls_posture',
      method: 'checkTLS',
      ports: [443],
      failure: { success: false, protocol: 'TLSv1.3', certificate: null },
      evidenceSource: 'tls_posture',
    },
  ])('does not add positive evidence after a failed $probeType probe', async ({
    probeType,
    method,
    ports,
    failure,
    evidenceSource,
  }) => {
    const appStateStore = createAppState({
      alpha: {
        id: 'alpha',
        name: 'Alpha network',
        subnet: '192.168.50.0/24',
        devices: [createDevice({ openPorts: ports })],
      },
    });
    const service = createService({ appStateStore });
    const { alias, caseData } = prepareAndArmLive(service);
    const initialEvidenceCount = caseData.evidence.length;
    vi.spyOn(deepScanService, method).mockResolvedValue(failure);

    const outcome = service.requestProbe(alias, probeType);
    const settled = outcome.then(
      (value) => ({ status: 'fulfilled', value }),
      (error) => ({ status: 'rejected', error }),
    );
    const approval = currentApproval(service);
    const resolution = await service.resolveApproval(approval.id, true);
    const result = await settled;

    expect(resolution).toEqual(expect.objectContaining({
      resolved: true,
      approved: true,
      error: expect.stringMatching(/approved local action failed/i),
    }));
    expect(result.status).toBe('rejected');
    expect(result.error.message).toMatch(/approved local action failed/i);
    expect(caseData.evidence).toHaveLength(initialEvidenceCount);
    expect(caseData.evidence.some((item) => item.source === evidenceSource)).toBe(false);
    expect(caseData.probes).toEqual([
      expect.objectContaining({
        type: probeType,
        status: 'failed',
      }),
    ]);
    expect(caseData.probes[0]).not.toHaveProperty('evidenceId');
  });
});

describe('DeviceDnaService live rule backtest samples', () => {
  const liveCameraRule = {
    name: 'Local camera fingerprint',
    identity: 'NebulaCam',
    deviceType: 'iot',
    requiredPorts: [554],
    requiredSignals: [{ source: 'vendor', value: 'asteria-embedded-systems' }],
    forbiddenPorts: [9100],
  };

  it('does not count historical observations of the target as collisions', () => {
    const appStateStore = createAppState();
    const target = structuredClone(appStateStore.store.networks.alpha.devices[0]);
    vi.spyOn(historyService, 'listSnapshots').mockReturnValue([
      { id: 'snapshot-1', scanType: 'full' },
      { id: 'snapshot-2', scanType: 'full' },
    ]);
    vi.spyOn(historyService, 'getSnapshot').mockReturnValue({
      devices: [target],
    });
    const service = createService({ appStateStore });
    const { alias } = prepareAndArmLive(service);

    const result = service.testRule(alias, liveCameraRule);

    expect(result).toEqual(expect.objectContaining({
      quality: 'pass',
      collisionCount: 0,
      sampleCount: 6,
    }));
  });

  it('deduplicates the same comparison device across historical snapshots', () => {
    const appStateStore = createAppState();
    const comparison = createDevice({
      ip: '192.168.50.21',
      mac: '00:11:22:33:44:66',
    });
    vi.spyOn(historyService, 'listSnapshots').mockReturnValue([
      { id: 'snapshot-1', scanType: 'full' },
      { id: 'snapshot-2', scanType: 'full' },
    ]);
    vi.spyOn(historyService, 'getSnapshot').mockReturnValue({
      devices: [comparison],
    });
    const service = createService({ appStateStore });
    const { alias } = prepareAndArmLive(service);

    const result = service.testRule(alias, liveCameraRule);

    expect(result).toEqual(expect.objectContaining({
      quality: 'review',
      collisionCount: 1,
      sampleCount: 7,
    }));
  });
});
describe('DeviceDnaService scanner subnet membership', () => {
  function prepareMembershipCase(subnet, address) {
    const device = createDevice({ ip: address });
    const appStateStore = createAppState({
      alpha: {
        id: 'alpha',
        name: 'Alpha network',
        subnet,
        devices: [device],
      },
    });
    return createService({ appStateStore });
  }

  it.each([
    { label: '/16 first usable host', subnet: '10.20.120.40/16', address: '10.20.0.1' },
    { label: '/16 last usable host', subnet: '10.20.120.40/16', address: '10.20.255.254' },
    { label: '/30 first usable host', subnet: '192.168.50.9/30', address: '192.168.50.9' },
    { label: '/30 last usable host', subnet: '192.168.50.9/30', address: '192.168.50.10' },
    { label: '/31 lower endpoint', subnet: '192.168.50.10/31', address: '192.168.50.10' },
    { label: '/31 upper endpoint', subnet: '192.168.50.10/31', address: '192.168.50.11' },
    { label: '/32 address ending in zero', subnet: '192.168.50.0/32', address: '192.168.50.0' },
    { label: '/32 address ending in 255', subnet: '192.168.50.255/32', address: '192.168.50.255' },
    { label: 'range lower endpoint', subnet: '192.168.50.250-192.168.51.5', address: '192.168.50.250' },
    { label: 'range upper endpoint', subnet: '192.168.50.250-192.168.51.5', address: '192.168.51.5' },
    { label: 'legacy three-octet /24', subnet: '192.168.50', address: '192.168.50.20' },
    { label: 'legacy plain-IP /24', subnet: '192.168.50.99', address: '192.168.50.20' },
    { label: 'scanner-capped range endpoint', subnet: '10.0.0.0-10.1.0.0', address: '10.0.255.255' },
  ])('accepts $label', ({ subnet, address }) => {
    const service = prepareMembershipCase(subnet, address);

    const workspace = service.prepareLiveDevice('alpha', address);

    expect(workspace.activeCase).toEqual(expect.objectContaining({ localAddress: address }));
  });

  it.each([
    { label: '/16 network address', subnet: '10.20.120.40/16', address: '10.20.0.0' },
    { label: '/16 broadcast address', subnet: '10.20.120.40/16', address: '10.20.255.255' },
    { label: 'address before /16', subnet: '10.20.120.40/16', address: '10.19.255.254' },
    { label: 'address after /16', subnet: '10.20.120.40/16', address: '10.21.0.1' },
    { label: '/30 network address', subnet: '192.168.50.9/30', address: '192.168.50.8' },
    { label: '/30 broadcast address', subnet: '192.168.50.9/30', address: '192.168.50.11' },
    { label: 'address before /31', subnet: '192.168.50.10/31', address: '192.168.50.9' },
    { label: 'address after /31', subnet: '192.168.50.10/31', address: '192.168.50.12' },
    { label: 'neighbor outside /32', subnet: '192.168.50.20/32', address: '192.168.50.21' },
    { label: 'address before range', subnet: '192.168.50.250-192.168.51.5', address: '192.168.50.249' },
    { label: 'address after range', subnet: '192.168.50.250-192.168.51.5', address: '192.168.51.6' },
    { label: 'address beyond scanner range cap', subnet: '10.0.0.0-10.1.0.0', address: '10.1.0.0' },
    { label: 'unsupported /15', subnet: '10.20.0.0/15', address: '10.20.0.1' },
    { label: 'invalid /33', subnet: '192.168.50.20/33', address: '192.168.50.20' },
    { label: 'inverted range', subnet: '192.168.50.30-192.168.50.20', address: '192.168.50.25' },
    { label: 'public target', subnet: '8.8.8.0/24', address: '8.8.8.8' },
  ])('rejects $label', ({ subnet, address }) => {
    const service = prepareMembershipCase(subnet, address);

    expect(() => service.prepareLiveDevice('alpha', address))
      .toThrow(/active scanned subnet/i);
  });
});

describe('DeviceDnaService profile scoping', () => {
  it('rejects inactive profiles and assigns distinct opaque identities per profile', () => {
    const sharedDevice = createDevice();
    const appStateStore = createAppState({
      beta: {
        id: 'beta',
        name: 'Beta network',
        subnet: '192.168.50.0/24',
        devices: [sharedDevice],
      },
    });
    const service = createService({ appStateStore });

    expect(() => service.prepareLiveDevice('beta', sharedDevice.ip))
      .toThrow(/active network profile/i);

    const alpha = service.prepareLiveDevice('alpha', sharedDevice.ip);
    const alphaAlias = alpha.activeCase.alias;
    appStateStore.store.activeProfileId = 'beta';
    const beta = service.prepareLiveDevice('beta', sharedDevice.ip);
    const betaAlias = beta.activeCase.alias;

    expect(betaAlias).not.toBe(alphaAlias);
    const liveCases = Array.from(service.cases.values()).filter((caseData) => caseData.source === 'live');
    expect(liveCases).toHaveLength(1);
    expect(liveCases[0]).toEqual(expect.objectContaining({
      profileId: 'beta',
      alias: betaAlias,
    }));
  });

  it('does not apply a learned fingerprint outside its origin profile', () => {
    const sharedDevice = createDevice({ openPorts: [80, 443, 554] });
    const appStateStore = createAppState({
      beta: {
        id: 'beta',
        name: 'Beta network',
        subnet: '192.168.50.0/24',
        devices: [sharedDevice],
      },
    });
    const store = new MemoryStore({
      version: 1,
      aliases: {},
      audit: [],
      customRules: [{
        id: 'rule-alpha-camera',
        enabled: true,
        originSource: 'live',
        originProfileId: 'alpha',
        candidate: {
          schemaVersion: 1,
          name: 'Alpha camera fingerprint',
          identity: 'NebulaCam',
          deviceType: 'iot',
          requiredPorts: [554],
          requiredSignals: [{ source: 'vendor', value: 'asteria-embedded-systems' }],
          forbiddenPorts: [9100],
        },
      }],
    });
    const service = createService({ appStateStore, store });

    const alpha = service.prepareLiveDevice('alpha', sharedDevice.ip);
    expect(alpha.activeCase).toEqual(expect.objectContaining({
      status: 'learned',
      currentType: 'iot',
      installedRule: expect.objectContaining({ id: 'rule-alpha-camera' }),
    }));

    appStateStore.store.activeProfileId = 'beta';
    const beta = service.prepareLiveDevice('beta', sharedDevice.ip);
    expect(beta.activeCase).toEqual(expect.objectContaining({
      status: 'ready',
      currentType: 'unknown',
      installedRule: null,
    }));
  });
});
describe('PassiveDiscovery owner leases', () => {
  it('keeps shared listeners alive until the final owner releases them', () => {
    vi.useFakeTimers();
    const discovery = new passiveDiscovery.PassiveDiscovery();
    vi.spyOn(discovery, '_startMdnsListener').mockReturnValue(true);
    vi.spyOn(discovery, '_startSsdpListener').mockReturnValue(true);
    vi.spyOn(discovery, '_startWatchdog').mockImplementation(() => {});
    vi.spyOn(discovery, '_stopWatchdog').mockImplementation(() => {});

    expect(discovery.start('device-dna-probe')).toEqual(expect.objectContaining({
      started: true,
      ownerCount: 1,
    }));
    expect(discovery.start('user-configured')).toEqual({
      started: false,
      reason: 'already_running',
      ownerCount: 2,
    });
    expect(discovery.stop('device-dna-probe')).toEqual({
      stopped: false,
      reason: 'still_in_use',
      ownerCount: 1,
    });
    expect(discovery.isRunning()).toBe(true);
    expect(discovery.stop('user-configured')).toEqual(expect.objectContaining({
      stopped: true,
      ownerCount: 0,
    }));
    expect(discovery.isRunning()).toBe(false);
  });

  it('supports force shutdown regardless of active owners', () => {
    vi.useFakeTimers();
    const discovery = new passiveDiscovery.PassiveDiscovery();
    vi.spyOn(discovery, '_startMdnsListener').mockReturnValue(true);
    vi.spyOn(discovery, '_startWatchdog').mockImplementation(() => {});
    vi.spyOn(discovery, '_stopWatchdog').mockImplementation(() => {});

    discovery.start('device-dna-probe');
    discovery.start('user-configured');

    expect(discovery.stop({ force: true })).toEqual(expect.objectContaining({
      stopped: true,
      ownerCount: 0,
    }));
    expect(discovery.getStats()).toEqual(expect.objectContaining({
      running: false,
      ownerCount: 0,
    }));
  });
});
