import { describe, expect, it } from 'vitest';

import crypto from 'node:crypto';

import deviceDnaModule from './deviceDnaService';

const {
  DeviceDnaService,
  DEMO_CASE_ID,
} = deviceDnaModule;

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

function armDemo(service) {
  return service.armCase(DEMO_CASE_ID);
}

function pendingApproval(service) {
  const request = service.getWorkspace().pendingApproval;
  expect(request).toEqual(expect.objectContaining({
    id: expect.stringMatching(/^approval-/),
    alias: 'device-07',
  }));
  return request;
}

function publishDemoHypotheses(service) {
  return service.updateHypotheses('device-07', [
    {
      name: 'Network security camera',
      confidencePercent: 76,
      reason: 'The observed ports and vendor signal fit a network camera.',
      evidenceIds: ['obs-ports', 'obs-vendor'],
      nextProbe: null,
    },
    {
      name: 'Embedded media appliance',
      confidencePercent: 24,
      reason: 'The embedded service shape also permits a media appliance.',
      evidenceIds: ['obs-ports'],
      nextProbe: null,
    },
  ]);
}

const safeCameraRule = {
  name: 'Nebula camera fingerprint',
  identity: 'NebulaCam',
  deviceType: 'iot',
  requiredPorts: [554],
  requiredSignals: [{ source: 'vendor', value: 'asteria-embedded-systems' }],
  forbiddenPorts: [9100],
};

describe('DeviceDnaService privacy boundary', () => {
  it('returns an integrity-stamped recorded sample that cannot mutate service state or expose real identifiers', () => {
    const service = createService();
    const sample = service.getVerifiedSample();
    const payload = structuredClone(sample);
    delete payload.integrity;

    expect(sample).toEqual(expect.objectContaining({
      kind: 'recorded-synthetic-result',
      recorded: true,
      live: false,
      networkTraffic: false,
      containsRealDeviceData: false,
      report: expect.objectContaining({
        evidenceIds: expect.arrayContaining(['sample-ports', 'sample-platform', 'sample-passive']),
        contradictions: expect.any(Array),
        changeConditions: expect.any(Array),
        nextSteps: expect.any(Array),
      }),
      privacyReceipt: expect.objectContaining({ rawIdentifiersShared: 0, livePacketsSent: 0 }),
      integrity: expect.objectContaining({ algorithm: 'SHA-256', digest: expect.stringMatching(/^[a-f0-9]{64}$/) }),
    }));
    expect(crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex')).toBe(sample.integrity.digest);
    expect(JSON.stringify(sample)).not.toMatch(/10\.77\.0\.42|02:7A:11:00:00:42|mystery-node\.local/i);

    sample.report.identity = 'mutated';
    expect(service.getVerifiedSample().report.identity).toBe('Network security camera');
    expect(service.getWorkspace().activeCase.report).toBeNull();
  });

  it('keeps every raw demo identifier and injected credential string out of model-facing JSON', () => {
    const service = createService();
    const demo = service.cases.get(DEMO_CASE_ID);
    const secrets = {
      ip: '10.77.0.42',
      mac: '02:7A:11:00:00:42',
      hostname: 'mystery-node.local',
      password: 'fixture-password-must-not-escape',
      apiKey: 'fixture-provider-key-must-not-escape',
      note: 'PRIVATE-CUSTOMER-NOTE-9f18',
    };

    Object.assign(demo.target, {
      hostname: secrets.hostname,
      credentials: { username: 'root', password: secrets.password },
      apiKey: secrets.apiKey,
      notes: secrets.note,
      httpBanner: `login=${secrets.password} ${secrets.note}`,
    });

    armDemo(service);
    const modelJson = JSON.stringify({
      status: service.getStatusForModel(),
      activeCase: service.getActiveCaseForModel(),
      inspection: service.inspectDevice('device-07'),
    });

    for (const rawValue of Object.values(secrets)) {
      expect(modelJson).not.toContain(rawValue);
    }
    expect(modelJson).not.toMatch(/\broot\b/i);
    expect(modelJson).toContain('device-07');
    expect(modelJson).toContain('rawIdentifiersAvailableToModel');
    expect(modelJson).toContain('untrusted-network-evidence');
  });

  it('requires explicit arming and accepts only the active opaque alias', () => {
    const service = createService();

    expect(() => service.getActiveCaseForModel()).toThrow(/No case is armed/i);
    expect(() => service.inspectDevice('device-07')).toThrow(/No case is armed/i);

    armDemo(service);

    expect(service.inspectDevice('device-07')).toEqual(expect.objectContaining({ alias: 'device-07' }));
    expect(() => service.inspectDevice('10.77.0.42')).toThrow(/opaque device alias/i);
    expect(() => service.inspectDevice('02:7A:11:00:00:42')).toThrow(/opaque device alias/i);
    expect(() => service.inspectDevice('mystery-node.local')).toThrow(/opaque device alias/i);
    expect(() => service.inspectDevice('device-not-active')).toThrow(/opaque device alias/i);
  });
});

describe('DeviceDnaService local approval gate', () => {
  it('runs a probe only after an allow decision', async () => {
    const service = createService();
    armDemo(service);

    const outcomePromise = service.requestProbe('device-07', 'passive_discovery');
    const approval = pendingApproval(service);

    expect(service.cases.get(DEMO_CASE_ID).probes).toHaveLength(0);
    await expect(service.resolveApproval(approval.id, true)).resolves.toEqual({
      resolved: true,
      approved: true,
    });
    await expect(outcomePromise).resolves.toEqual(expect.objectContaining({
      approved: true,
      alias: 'device-07',
      remainingProbeBudget: 2,
      evidence: expect.objectContaining({ dataTrust: 'untrusted-network-evidence' }),
    }));
    expect(service.cases.get(DEMO_CASE_ID).probes).toEqual([
      expect.objectContaining({ type: 'passive_discovery', status: 'completed' }),
    ]);
  });

  it('requires exactly one visible check request in the synthetic judge flow', async () => {
    const service = createService();
    armDemo(service);
    const report = {
      identity: 'Network security camera',
      deviceType: 'iot',
      confidence: 70,
      summary: 'The evidence is consistent with a network camera.',
      evidenceIds: ['obs-ports', 'obs-vendor'],
      contradictions: [],
    };

    expect(() => service.completeInvestigation('device-07', report))
      .toThrow(/synthetic judge fixture requires one allowlisted check request/i);

    const outcome = service.requestProbe('device-07', 'http_metadata');
    const approval = pendingApproval(service);
    await service.resolveApproval(approval.id, false);
    await expect(outcome).resolves.toEqual(expect.objectContaining({
      approved: false,
      reason: 'denied-by-user',
    }));
    await expect(service.requestProbe('device-07', 'tls_posture'))
      .rejects.toThrow(/already received its one check request/i);
    expect(() => service.completeInvestigation('device-07', report))
      .toThrow(/Publish two or three evidence-linked hypotheses/i);
    publishDemoHypotheses(service);

    expect(service.completeInvestigation('device-07', report)).toEqual(expect.objectContaining({
      report: expect.objectContaining({
        identity: 'Network security camera',
        confidence: 70,
      }),
    }));
  });
  it('requires evidence-linked hypotheses with whole-number confidence percentages', () => {
    const service = createService();
    armDemo(service);
    const base = [
      { name: 'Camera', confidencePercent: 76, reason: 'Port evidence fits.', evidenceIds: ['obs-ports'], nextProbe: null },
      { name: 'Media device', confidencePercent: 24, reason: 'A secondary possibility.', evidenceIds: ['obs-vendor'], nextProbe: null },
    ];
    expect(() => service.updateHypotheses('device-07', [{ ...base[0], confidencePercent: 0.76 }, base[1]]))
      .toThrow(/whole-number confidencePercent/i);
    expect(() => service.updateHypotheses('device-07', [{ ...base[0], evidenceIds: ['missing-evidence'] }, base[1]]))
      .toThrow(/at least one valid evidence ID/i);
  });

  it("turns Codex's highest-ranked next check into one visible demo approval", async () => {
    const service = createService();
    armDemo(service);

    const update = service.updateHypotheses('device-07', [
      {
        name: 'Network security camera',
        confidencePercent: 76,
        reason: 'The observed ports and vendor signal fit a camera.',
        evidenceIds: ['obs-ports', 'obs-vendor'],
        nextProbe: 'http_metadata',
      },
      {
        name: 'Embedded media appliance',
        confidencePercent: 24,
        reason: 'An embedded web interface is also possible.',
        evidenceIds: ['obs-ports'],
        nextProbe: 'passive_discovery',
      },
    ]);

    const approval = pendingApproval(service);
    expect(approval).toEqual(expect.objectContaining({
      kind: 'probe',
      detail: expect.stringMatching(/HEAD request/i),
    }));

    await service.resolveApproval(approval.id, false);
    await expect(update).resolves.toEqual(expect.objectContaining({
      hypotheses: expect.arrayContaining([
        expect.objectContaining({ name: 'Network security camera', nextProbe: 'http_metadata' }),
      ]),
      check: expect.objectContaining({ approved: false, reason: 'denied-by-user' }),
    }));
    expect(service.cases.get(DEMO_CASE_ID).probeRequestCount).toBe(1);
  });

  it('does not complete while its one check is pending or running', async () => {
    const service = createService();
    armDemo(service);
    const report = {
      identity: 'Network security camera',
      deviceType: 'iot',
      confidence: 70,
      summary: 'The evidence is consistent with a network camera.',
      evidenceIds: ['obs-ports', 'obs-vendor'],
      contradictions: [],
    };

    const outcome = service.requestProbe('device-07', 'http_metadata');
    const approval = pendingApproval(service);
    expect(() => service.completeInvestigation('device-07', report))
      .toThrow(/current Device DNA check to finish/i);

    const resolution = service.resolveApproval(approval.id, true);
    expect(service.inFlightApproval).toEqual(expect.objectContaining({ caseId: DEMO_CASE_ID }));
    expect(() => service.completeInvestigation('device-07', report))
      .toThrow(/current Device DNA check to finish/i);

    await expect(resolution).resolves.toEqual({ resolved: true, approved: true });
    await expect(outcome).resolves.toEqual(expect.objectContaining({ approved: true }));
    publishDemoHypotheses(service);
    expect(service.completeInvestigation('device-07', report)).toEqual(expect.objectContaining({
      report: expect.objectContaining({ identity: 'Network security camera' }),
    }));
  });

  it('does not run a denied probe', async () => {
    const service = createService();
    armDemo(service);

    const outcomePromise = service.requestProbe('device-07', 'http_metadata');
    const approval = pendingApproval(service);
    await expect(service.resolveApproval(approval.id, false)).resolves.toEqual({
      resolved: true,
      approved: false,
    });
    await expect(outcomePromise).resolves.toEqual({
      approved: false,
      reason: 'denied-by-user',
      alias: 'device-07',
    });
    expect(service.cases.get(DEMO_CASE_ID).probes).toHaveLength(0);
  });

  it('expires an unanswered approval without performing it', async () => {
    const service = createService({ approvalTtlMs: 20 });
    armDemo(service);

    const outcomePromise = service.requestProbe('device-07', 'tls_posture');
    pendingApproval(service);

    await expect(outcomePromise).rejects.toThrow(/approval request expired/i);
    expect(service.getWorkspace().pendingApproval).toBeNull();
    expect(service.cases.get(DEMO_CASE_ID).probes).toHaveLength(0);
  });

  it('requires a fresh approval after the synthetic demo check request expires', async () => {
    const service = createService({ approvalTtlMs: 20 });
    armDemo(service);
    const report = {
      identity: 'Network security camera',
      deviceType: 'iot',
      confidence: 70,
      summary: 'The evidence is consistent with a network camera.',
      evidenceIds: ['obs-ports', 'obs-vendor'],
      contradictions: [],
    };

    const expiredOutcome = service.requestProbe('device-07', 'passive_discovery');
    const expiredApproval = pendingApproval(service);
    await expect(expiredOutcome).rejects.toThrow(/approval request expired/i);

    expect(service.cases.get(DEMO_CASE_ID)).toEqual(expect.objectContaining({
      probeRequestCount: 0,
      probes: [],
    }));
    expect(service.getActiveCaseForModel()).toEqual(expect.objectContaining({
      syntheticCheckRequired: true,
    }));

    const retryOutcome = service.requestProbe('device-07', 'passive_discovery');
    const retryApproval = pendingApproval(service);
    expect(retryApproval.id).not.toBe(expiredApproval.id);
    expect(service.cases.get(DEMO_CASE_ID).probes).toHaveLength(0);
    expect(() => service.completeInvestigation('device-07', report))
      .toThrow(/current Device DNA check to finish/i);

    await expect(service.resolveApproval(retryApproval.id, false)).resolves.toEqual({
      resolved: true,
      approved: false,
    });
    await expect(retryOutcome).resolves.toEqual(expect.objectContaining({
      approved: false,
      reason: 'denied-by-user',
    }));
    expect(service.cases.get(DEMO_CASE_ID).probeRequestCount).toBe(1);
    publishDemoHypotheses(service);
    expect(service.completeInvestigation('device-07', report)).toEqual(expect.objectContaining({
      report: expect.objectContaining({ identity: 'Network security camera' }),
    }));
  });

  it('enforces a single in-flight approval across all actions', async () => {
    const service = createService();
    armDemo(service);

    const first = service.requestProbe('device-07', 'passive_discovery');
    const approval = pendingApproval(service);
    await expect(service.requestProbe('device-07', 'http_metadata')).rejects.toThrow(/already (?:pending|active)/i);

    await service.resolveApproval(approval.id, false);
    await expect(first).resolves.toEqual(expect.objectContaining({ approved: false }));
  });
});

describe('DeviceDnaService public evidence budgets', () => {
  it('keeps oversized local observations bounded in model-facing evidence', () => {
    const service = createService();
    const source = {
      id: 'oversized-evidence',
      source: 'passive_discovery',
      title: 'Noisy device',
      summary: 'Synthetic oversized evidence.',
      facts: {
        ports: Array.from({ length: 100 }, (_, index) => index + 1),
        mdnsServices: Array.from({ length: 30 }, (_, index) => ['_service-', index, '._tcp'].join('')),
        ssdpClasses: Array.from({ length: 30 }, (_, index) => ['device-class-', index].join('')),
      },
      signals: [
        ...Array.from({ length: 30 }, (_, index) => ({ source: 'mdns', value: ['_service-', index, '._tcp'].join('') })),
        ...Array.from({ length: 30 }, (_, index) => ({ source: 'ssdp', value: ['device-class-', index].join('') })),
      ],
    };

    const [publicEvidence] = service._publicEvidence([source]);

    expect(source.facts.ports).toHaveLength(100);
    expect(source.facts.mdnsServices).toHaveLength(30);
    expect(publicEvidence.facts.ports).toHaveLength(16);
    expect(publicEvidence.facts).toEqual(expect.objectContaining({
      portCount: 100,
      omittedPortCount: 84,
      discoveryTokenCount: 30,
      omittedDiscoveryTokenCount: 14,
    }));
    expect(
      publicEvidence.facts.mdnsServices.length + publicEvidence.facts.ssdpClasses.length,
    ).toBe(16);
    expect(publicEvidence.signals.length).toBeLessThanOrEqual(16);
  });
});
describe('DeviceDnaService conclusion change conditions', () => {
  async function allowDemoCompletion(service) {
    armDemo(service);
    const outcome = service.requestProbe('device-07', 'http_metadata');
    const approval = pendingApproval(service);
    await service.resolveApproval(approval.id, false);
    await outcome;
    publishDemoHypotheses(service);
  }

  function report(changeConditions) {
    return {
      identity: 'Network security camera',
      deviceType: 'iot',
      confidence: 76,
      summary: 'The available evidence is most consistent with a network camera.',
      evidenceIds: ['obs-ports', 'obs-vendor'],
      contradictions: [],
      changeConditions,
    };
  }

  it('accepts and retains concise conditions in both the result and renderer workspace', async () => {
    const service = createService();
    await allowDemoCompletion(service);
    const changeConditions = [
      'A verified product-family signal points to a different device class.',
      'Fresh discovery evidence shows no camera or streaming services.',
    ];

    const result = service.completeInvestigation('device-07', report(changeConditions));

    expect(result.report.changeConditions).toEqual(changeConditions);
    expect(service.cases.get(DEMO_CASE_ID).report.changeConditions).toEqual(changeConditions);
    expect(service.getWorkspace().activeCase.report.changeConditions).toEqual(changeConditions);
  });

  it('sanitizes, truncates, and caps direct-service values', async () => {
    const service = createService();
    await allowDemoCompletion(service);

    const result = service.completeInvestigation('device-07', report([
      'A ' + 'very '.repeat(60) + 'long condition',
      'A result from https://private.example/device would contradict this answer.',
      'A validated printer protocol would point elsewhere.',
      'This fourth condition must be discarded.',
    ]));

    expect(result.report.changeConditions).toHaveLength(3);
    expect(result.report.changeConditions[0]).toHaveLength(180);
    expect(result.report.changeConditions[1]).toContain('[redacted-url]');
    expect(result.report.changeConditions.join(' ')).not.toContain('private.example');
    expect(result.report.changeConditions.join(' ')).not.toContain('fourth condition');
  });

  it('handles malformed values without persisting unsafe shapes', async () => {
    const service = createService();
    await allowDemoCompletion(service);

    const malformed = service.completeInvestigation('device-07', report('not-an-array'));
    expect(malformed.report.changeConditions).toEqual([]);

    const mixed = service.completeInvestigation('device-07', report([
      null,
      42,
      { text: 'object values are not report text' },
      'A valid later condition is retained.',
    ]));
    expect(mixed.report.changeConditions).toEqual(['A valid later condition is retained.']);
    expect(service.getWorkspace().activeCase.report.changeConditions)
      .toEqual(['A valid later condition is retained.']);
  });
});
describe('DeviceDnaService typed fingerprint workflow', () => {
  it('rejects unsafe or structurally weak rule candidates', () => {
    const service = createService();
    armDemo(service);

    expect(() => service.testRule('device-07', {
      ...safeCameraRule,
      requiredSignals: [],
    })).toThrow(/at least one required port and one independent structured signal/i);

    expect(() => service.testRule('device-07', {
      ...safeCameraRule,
      requiredPorts: [554],
      forbiddenPorts: [554],
    })).toThrow(/both required and forbidden/i);

    expect(() => service.testRule('device-07', {
      ...safeCameraRule,
      deviceType: 'arbitrary-script',
    })).toThrow(/canonical device type/i);
  });

  it('backtests before install and persists only after a second local approval', async () => {
    const store = new MemoryStore({ version: 1, aliases: {}, customRules: [], audit: [] });
    const service = createService({ store });
    armDemo(service);

    await expect(service.installRule('device-07', 'test-never-ran')).rejects.toThrow(/fresh rule test/i);

    const result = service.testRule('device-07', safeCameraRule);
    expect(result).toEqual(expect.objectContaining({
      testId: expect.stringMatching(/^test-/),
      targetMatched: true,
      sampleCount: 6,
      quality: 'pass',
      candidate: expect.objectContaining({
        schemaVersion: 1,
        requiredPorts: [554],
        requiredSignals: [{ source: 'vendor', value: 'asteria-embedded-systems' }],
      }),
    }));
    expect(store.get('customRules')).toEqual([]);

    const installPromise = service.installRule('device-07', result.testId);
    const approval = pendingApproval(service);
    expect(approval).toEqual(expect.objectContaining({ kind: 'rule-install', networkEffect: 'none' }));
    expect(store.get('customRules')).toEqual([]);

    await service.resolveApproval(approval.id, true);
    const installed = await installPromise;
    expect(installed).toEqual(expect.objectContaining({
      approved: true,
      installed: true,
      rule: expect.objectContaining({
        enabled: true,
        provisional: true,
        reviewAfter: expect.any(String),
        candidate: expect.objectContaining({ identity: 'NebulaCam', deviceType: 'iot' }),
      }),
      undo: expect.objectContaining({ available: true, ruleId: expect.stringMatching(/^custom-/) }),
    }));
    expect(installed.rule).not.toHaveProperty('originSource');
    expect(installed.rule).not.toHaveProperty('originAlias');
    expect(installed.rule).not.toHaveProperty('originProfileId');
    expect(store.get('customRules')).toHaveLength(1);
    expect(store.get('customRules')[0]).toEqual(expect.objectContaining({
      originSource: 'demo',
      originAlias: 'device-07',
    }));
    expect(service.getWorkspace().activeCase).toEqual(expect.objectContaining({
      status: 'learned',
      currentType: 'iot',
    }));

    const forgotten = service.forgetRule(installed.rule.id);
    expect(forgotten).toEqual(expect.objectContaining({
      forgotten: true,
      ruleId: installed.rule.id,
      workspace: expect.objectContaining({ activeCase: expect.objectContaining({ installedRule: null }) }),
    }));
    expect(store.get('customRules')).toEqual([]);
    expect(service.forgetRule(installed.rule.id)).toEqual(expect.objectContaining({ forgotten: false, reason: 'not-found' }));
  });
});
