import net from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import deviceDnaModule from './deviceDnaService';
import deviceDnaMcpModule from './deviceDnaMcpServer';

const { DeviceDnaService, DEMO_CASE_ID } = deviceDnaModule;
const {
  DeviceDnaMcpHttpServer,
  LOOPBACK_HOST,
  constantTimeTokenEqual,
  isAuthorizedBearer,
  publicToolErrorMessage,
} = deviceDnaMcpModule;

const TEST_AUTH_TOKEN = 'fixture-mcp-auth-token-not-a-secret-000000';

const EXPECTED_TOOLS = [
  'device_dna_get_status',
  'device_dna_get_active_case',
  'device_dna_inspect_device',
  'device_dna_update_hypotheses',
  'device_dna_request_probe',
  'device_dna_test_rule',
  'device_dna_install_rule',
  'device_dna_complete_investigation',
];

const RAW_TARGET_FIELDS = new Set([
  'ip',
  'ipAddress',
  'mac',
  'macAddress',
  'hostname',
  'host',
  'target',
  'url',
  'port',
  'username',
  'password',
  'credential',
  'credentials',
]);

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

function createService() {
  return new DeviceDnaService({
    enabled: true,
    appStateStore: new MemoryStore(),
    store: new MemoryStore({ version: 1, aliases: {}, customRules: [], audit: [] }),
  });
}

async function reserveFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const reservation = net.createServer();
    reservation.unref();
    reservation.once('error', reject);
    reservation.listen(0, LOOPBACK_HOST, () => {
      const address = reservation.address();
      reservation.close((error) => {
        if (error) reject(error);
        else resolve(address.port);
      });
    });
  });
}

function topLevelInputFields(tool) {
  return Object.keys(tool.inputSchema?.properties || {});
}

describe('Device DNA Streamable HTTP MCP boundary', () => {
  let httpServer;
  let client;

  afterEach(async () => {
    if (client) {
      await client.close().catch(() => {});
      client = null;
    }
    if (httpServer) {
      await httpServer.stop().catch(() => {});
      httpServer = null;
    }
  });

  async function connect(service, options = {}) {
    const port = await reserveFreeLoopbackPort();
    httpServer = new DeviceDnaMcpHttpServer(service, {
      port,
      authToken: TEST_AUTH_TOKEN,
      // A caller cannot widen the bind address: production owns this boundary.
      host: '0.0.0.0',
    });
    const address = await httpServer.start();
    client = new Client({ name: 'device-dna-vitest-client', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(address.url), {
      requestInit: { headers: { Authorization: `Bearer ${options.token || TEST_AUTH_TOKEN}` } },
    });
    await client.connect(transport);
    return address;
  }

  it('binds to loopback, lists exactly eight constrained tools, and completes an official SDK round trip', async () => {
    const service = createService();
    const address = await connect(service);

    expect(address).toEqual({
      host: '127.0.0.1',
      port: expect.any(Number),
      url: `http://127.0.0.1:${address.port}/mcp`,
    });

    const listing = await client.listTools();
    expect(listing.tools.map((tool) => tool.name).sort()).toEqual([...EXPECTED_TOOLS].sort());
    expect(listing.tools).toHaveLength(8);

    for (const tool of listing.tools) {
      const fields = topLevelInputFields(tool);
      for (const field of fields) expect(RAW_TARGET_FIELDS).not.toContain(field);
    }
    expect(topLevelInputFields(listing.tools.find((tool) => tool.name === 'device_dna_inspect_device')))
      .toEqual(['alias']);
    expect(topLevelInputFields(listing.tools.find((tool) => tool.name === 'device_dna_request_probe')).sort())
      .toEqual(['alias', 'probeType']);
    const hypothesisSchema = listing.tools.find((tool) => tool.name === 'device_dna_update_hypotheses')
      .inputSchema.properties.hypotheses.items;
    expect(hypothesisSchema.properties).not.toHaveProperty('confidence');
    expect(hypothesisSchema.properties.confidencePercent).toEqual(expect.objectContaining({
      type: 'integer', minimum: 0, maximum: 100,
    }));
    expect(hypothesisSchema.properties.evidenceIds.minItems).toBe(1);
    const reportSchema = listing.tools.find((tool) => tool.name === 'device_dna_complete_investigation')
      .inputSchema.properties.report;
    expect(reportSchema.properties.changeConditions).toEqual(expect.objectContaining({
      type: 'array',
      maxItems: 3,
    }));
    expect(reportSchema.properties.changeConditions.items).toEqual(expect.objectContaining({
      type: 'string',
      minLength: 1,
      maxLength: 180,
    }));
    expect(reportSchema.properties.nextSteps).toEqual(expect.objectContaining({
      type: 'array',
      maxItems: 3,
    }));
    expect(reportSchema.properties).not.toHaveProperty('confidence');
    expect(reportSchema.properties.confidencePercent).toEqual(expect.objectContaining({
      type: 'integer',
      minimum: 0,
      maximum: 100,
      description: expect.stringMatching(/86 means 86%.*never use a 0-1 fraction/i),
    }));

    const status = await client.callTool({ name: 'device_dna_get_status', arguments: {} });
    expect(status.isError).not.toBe(true);
    expect(status.structuredContent).toEqual(expect.objectContaining({
      product: 'Subnetlens Device DNA',
      caseArmed: false,
      activeAlias: null,
      constraints: expect.objectContaining({
        rawIdentifiersAvailableToModel: false,
        credentialsAvailableToModel: false,
        arbitraryTargetsAllowed: false,
      }),
    }));
    expect(service.getWorkspace().server).toEqual(expect.objectContaining({
      state: 'listening',
      activity: 'listening',
      connected: false,
      activeConnections: 0,
      clientName: 'device-dna-vitest-client',
      lastConnectedAt: expect.any(String),
      lastDisconnectedAt: expect.any(String),
    }));
  });

  it('requires an integer confidence percentage and maps it to the stored report confidence', async () => {
    const service = createService();
    await connect(service);
    service.armCase(DEMO_CASE_ID);
    const probe = service.requestProbe('device-07', 'http_metadata');
    const approval = service.getWorkspace().pendingApproval;
    await service.resolveApproval(approval.id, false);
    await probe;
    service.updateHypotheses('device-07', [
      { name: 'Network security camera', confidencePercent: 80, reason: 'Ports and vendor fit.', evidenceIds: ['obs-ports', 'obs-vendor'], nextProbe: null },
      { name: 'Embedded media appliance', confidencePercent: 20, reason: 'The service shape allows it.', evidenceIds: ['obs-ports'], nextProbe: null },
    ]);

    const baseReport = {
      identity: 'Network security camera',
      deviceType: 'iot',
      summary: 'The evidence is most consistent with a network security camera.',
      evidenceIds: ['obs-ports', 'obs-vendor'],
      contradictions: [],
      changeConditions: ['A verified non-camera product signal would change this answer.'],
    };

    const fractional = await client.callTool({
      name: 'device_dna_complete_investigation',
      arguments: { alias: 'device-07', report: { ...baseReport, confidencePercent: 0.86 } },
    });
    expect(fractional.isError).toBe(true);
    expect(service.getWorkspace().activeCase.report).toBeNull();

    const legacy = await client.callTool({
      name: 'device_dna_complete_investigation',
      arguments: { alias: 'device-07', report: { ...baseReport, confidence: 86 } },
    });
    expect(legacy.isError).toBe(true);
    expect(service.getWorkspace().activeCase.report).toBeNull();

    const accepted = await client.callTool({
      name: 'device_dna_complete_investigation',
      arguments: { alias: 'device-07', report: { ...baseReport, confidencePercent: 86 } },
    });
    expect(accepted.isError).not.toBe(true);
    expect(accepted.structuredContent.report).toEqual(expect.objectContaining({ confidence: 86 }));
    expect(accepted.structuredContent.report).not.toHaveProperty('confidencePercent');
    expect(service.getWorkspace().activeCase.report).toEqual(expect.objectContaining({ confidence: 86 }));
  });

  it('requires an armed opaque alias and never echoes attempted raw target fields', async () => {
    const service = createService();
    await connect(service);

    const beforeArm = await client.callTool({
      name: 'device_dna_inspect_device',
      arguments: { alias: 'device-07' },
    });
    expect(beforeArm.isError).toBe(true);
    expect(beforeArm.content[0].text).toMatch(/No case is armed/i);

    service.armCase(DEMO_CASE_ID);
    const rawInputs = {
      alias: 'device-07',
      ip: '203.0.113.93',
      target: 'smb://raw-hostname.local/private',
      password: 'fixture-password-must-not-escape',
    };
    const ignoredExtras = await client.callTool({
      name: 'device_dna_inspect_device',
      arguments: rawInputs,
    });
    const extrasJson = JSON.stringify(ignoredExtras);
    expect(ignoredExtras.isError).not.toBe(true);
    expect(ignoredExtras.structuredContent).toEqual(expect.objectContaining({ alias: 'device-07' }));
    expect(extrasJson).not.toContain(rawInputs.ip);
    expect(extrasJson).not.toContain(rawInputs.target);
    expect(extrasJson).not.toContain(rawInputs.password);

    const rawAlias = '10.77.0.42';
    const rejectedTarget = await client.callTool({
      name: 'device_dna_inspect_device',
      arguments: { alias: rawAlias },
    });
    expect(rejectedTarget.isError).toBe(true);
    expect(JSON.stringify(rejectedTarget)).not.toContain(rawAlias);
    expect(rejectedTarget.content[0].text).toMatch(/opaque device alias/i);
  });

  it('returns only allowlisted public tool errors and never raw exception details', () => {
    expect(publicToolErrorMessage(new Error('No case is armed at C:\\Users\\private\\profile.json')))
      .toBe('No case is armed. Select one device in Subnetlens first.');

    expect(publicToolErrorMessage(new Error('The synthetic judge fixture requires one allowlisted check request before completion')))
      .toBe('The synthetic judge fixture requires one allowlisted check request before completion.');

    const privateMessage = 'Failed for Fixture-Office at C:\\Users\\fixture-user\\private.json; email fixture-user@example.invalid';
    const publicMessage = publicToolErrorMessage(new Error(privateMessage));
    expect(publicMessage).toBe('Device DNA could not complete that request safely.');
    expect(publicMessage).not.toContain('Fixture-Office');
    expect(publicMessage).not.toContain('fixture-user@example.invalid');
    expect(publicMessage).not.toContain('C:\\Users');
  });
  it('authenticates every MCP method with a constant-time bearer-token check', async () => {
    expect(constantTimeTokenEqual(TEST_AUTH_TOKEN, TEST_AUTH_TOKEN)).toBe(true);
    expect(constantTimeTokenEqual('short', TEST_AUTH_TOKEN)).toBe(false);
    expect(isAuthorizedBearer(`Bearer ${TEST_AUTH_TOKEN}`, TEST_AUTH_TOKEN)).toBe(true);
    expect(isAuthorizedBearer(`Basic ${TEST_AUTH_TOKEN}`, TEST_AUTH_TOKEN)).toBe(false);
    expect(isAuthorizedBearer('Bearer wrong-token-value-0123456789abcdef', TEST_AUTH_TOKEN)).toBe(false);

    const service = createService();
    httpServer = new DeviceDnaMcpHttpServer(service, { port: 0, authToken: TEST_AUTH_TOKEN });
    const address = await httpServer.start();
    expect(address.port).toBeGreaterThan(0);
    expect(JSON.stringify(address)).not.toContain(TEST_AUTH_TOKEN);
    expect(httpServer.getAuthToken()).toBe(TEST_AUTH_TOKEN);
    expect(httpServer.isReady()).toBe(true);

    const unauthenticated = await fetch(address.url, { method: 'GET' });
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get('www-authenticate')).toMatch(/^Bearer /);
    expect(JSON.stringify(await unauthenticated.json())).not.toContain(TEST_AUTH_TOKEN);

    const wrong = await fetch(address.url, {
      method: 'GET',
      headers: { Authorization: 'Bearer wrong-token-value-0123456789abcdef' },
    });
    expect(wrong.status).toBe(401);

    const basic = await fetch(address.url, {
      method: 'GET',
      headers: { Authorization: `Basic ${TEST_AUTH_TOKEN}` },
    });
    expect(basic.status).toBe(401);

    const authenticated = await fetch(address.url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${TEST_AUTH_TOKEN}` },
    });
    expect(authenticated.status).toBe(405);
  });

  it('falls back to a free loopback port and publishes the actual authenticated endpoint when the preferred port is occupied', async () => {
    const blocker = net.createServer();
    await new Promise((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen(0, LOOPBACK_HOST, resolve);
    });
    const preferredPort = blocker.address().port;
    try {
      const service = createService();
      httpServer = new DeviceDnaMcpHttpServer(service, {
        port: preferredPort,
        authToken: TEST_AUTH_TOKEN,
      });
      const address = await httpServer.start();

      expect(address.host).toBe(LOOPBACK_HOST);
      expect(address.port).toBeGreaterThan(0);
      expect(address.port).not.toBe(preferredPort);
      expect(service.getWorkspace().server).toEqual(expect.objectContaining({
        state: 'listening',
        activity: 'listening',
        url: address.url,
      }));
      expect(httpServer.isReady()).toBe(true);
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });

  it('rejects hostile browser origins before health or MCP handling', async () => {
    const service = createService();
    const port = await reserveFreeLoopbackPort();
    httpServer = new DeviceDnaMcpHttpServer(service, { port });
    const address = await httpServer.start();

    const blocked = await fetch(`http://${address.host}:${address.port}/health`, {
      headers: { Origin: 'https://attacker.example' },
    });
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toEqual({ error: 'Origin not allowed' });

    const local = await fetch(`http://${address.host}:${address.port}/health`, {
      headers: { Origin: 'http://127.0.0.1:43117' },
    });
    expect(local.status).toBe(200);
    expect(await local.json()).toEqual(expect.objectContaining({
      ready: true,
      transport: 'streamable-http',
    }));
  });
});
