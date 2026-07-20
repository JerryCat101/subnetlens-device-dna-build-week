import { describe, expect, it, vi } from 'vitest';

import openAiModule from './deviceDnaOpenAiBridge';

const {
  DeviceDnaOpenAiBridge,
  assertUsableResponse,
  functionCalls,
  reportForCase,
  responseText,
  safeApiFailure,
} = openAiModule;

const TEST_KEY = 'fixture-abcdefghijklmnop';

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: vi.fn(async () => JSON.stringify(body)),
  };
}

describe('Device DNA OpenAI bridge public helpers', () => {
  it.each([
    [401, 'invalid_api_key', 'invalid_key'],
    [429, 'insufficient_quota', 'usage_limit'],
    [404, 'model_not_found', 'model_unavailable'],
    [503, '', 'service_unavailable'],
    [400, 'unclassified_failure', 'connection_failed'],
  ])('maps status %s without exposing provider internals', (status, code, state) => {
    const failure = safeApiFailure(status, code);
    expect(failure.state).toBe(state);
    expect(failure.message).toEqual(expect.any(String));
    if (code) expect(failure.message).not.toContain(code);
  });

  it('extracts bounded response text from either supported response shape', () => {
    expect(responseText({ output_text: '  Direct answer\u0000  ' })).toBe('Direct answer');
    expect(responseText({
      output: [
        { type: 'message', content: [{ type: 'output_text', text: 'First' }] },
        { type: 'function_call', content: [{ type: 'output_text', text: 'ignored' }] },
        { type: 'message', content: [{ type: 'output_text', text: 'Second' }] },
      ],
    })).toBe('First\n\nSecond');
    expect(responseText({ output: [] })).toBe('');
    expect(responseText({ output_text: 'x'.repeat(7000) })).toHaveLength(6000);
  });

  it('accepts only structurally complete function calls', () => {
    const valid = { type: 'function_call', name: 'device_dna_get_status', call_id: 'call-1' };
    expect(functionCalls({ output: [
      valid,
      { ...valid, type: 'message' },
      { ...valid, name: null },
      { ...valid, call_id: null },
      null,
    ] })).toEqual([valid]);
    expect(functionCalls(null)).toEqual([]);
  });

  it.each([
    ['incomplete', { reason: 'max_output_tokens' }, 'response_incomplete', false],
    ['incomplete', { reason: 'content_filter' }, 'response_filtered', false],
    ['cancelled', null, undefined, true],
    ['failed', null, 'response_failed', false],
  ])('rejects a non-completed %s response before processing output', (status, incompleteDetails, publicState, cancelled) => {
    let failure;
    try {
      assertUsableResponse({ status, incomplete_details: incompleteDetails });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect(failure.publicState).toBe(publicState);
    expect(Boolean(failure.cancelled)).toBe(cancelled);
    expect(failure.safeMessage).toEqual(expect.any(String));
  });

  it('returns only completed evidence-linked reports and clones the result', () => {
    const report = {
      identity: 'Network camera',
      evidenceIds: ['obs-ports'],
      completedAt: '2026-07-20T10:00:00.000Z',
    };
    const service = {
      getWorkspace: vi.fn(() => ({
        activeCase: { id: 'case-other', report: null },
        cases: [{ id: 'case-1', report }],
      })),
    };

    const snapshot = reportForCase(service, 'case-1');
    expect(snapshot).toEqual(report);
    expect(snapshot).not.toBe(report);
    snapshot.evidenceIds.push('mutated');
    expect(report.evidenceIds).toEqual(['obs-ports']);

    expect(reportForCase({ getWorkspace: () => ({ activeCase: { id: 'case-2', report: {} } }) }, 'case-2'))
      .toBeNull();
    expect(reportForCase({ getWorkspace: () => { throw new Error('private store failure'); } }, 'case-1'))
      .toBeNull();
  });
});

describe('Device DNA OpenAI connection validation', () => {
  it('checks the selected model with a bearer key and returns public ready metadata', async () => {
    const fetch = vi.fn(async () => jsonResponse(200, { id: 'gpt-test/model' }));
    const bridge = new DeviceDnaOpenAiBridge({
      fetch,
      service: {},
      model: 'gpt-test/model',
      modelLabel: 'GPT Test',
      apiBase: 'https://api.example.test/v1/',
      getSafetyIdentifier: () => 'install-identifier',
    });

    await expect(bridge.validateConnection(`  ${TEST_KEY}  `)).resolves.toEqual({
      ready: true,
      state: 'ready',
      provider: 'openai-api',
      model: 'gpt-test/model',
      modelLabel: 'GPT Test',
      message: 'OpenAI API connected. Raw device identifiers remain on this PC.',
    });
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.example.test/v1/responses');
    expect(init).toEqual(expect.objectContaining({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TEST_KEY}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      signal: expect.any(AbortSignal),
    }));
    expect(JSON.parse(init.body)).toEqual({
      model: 'gpt-test/model',
      instructions: 'This is a connection check. Reply only with OK.',
      input: 'OK',
      max_output_tokens: 64,
      store: false,
      safety_identifier: 'install-identifier',
    });
  });

  it('returns an actionable state for rejected keys and ordinary network failures', async () => {
    const rejected = new DeviceDnaOpenAiBridge({
      service: {},
      fetch: vi.fn(async () => jsonResponse(401, { error: { code: 'invalid_api_key' } })),
      model: 'gpt-test',
      modelLabel: 'GPT Test',
    });
    await expect(rejected.validateConnection(TEST_KEY)).resolves.toEqual(expect.objectContaining({
      ready: false,
      state: 'invalid_key',
      provider: 'openai-api',
      model: 'gpt-test',
    }));

    const offline = new DeviceDnaOpenAiBridge({
      service: {},
      fetch: vi.fn(async () => { throw new Error('connect ECONNREFUSED private-host'); }),
      model: 'gpt-test',
    });
    const result = await offline.validateConnection(TEST_KEY);
    expect(result).toEqual(expect.objectContaining({ ready: false, state: 'connection_failed' }));
    expect(result.message).not.toContain('private-host');
  });

  it('rejects a malformed key before making a request', async () => {
    const fetch = vi.fn();
    const bridge = new DeviceDnaOpenAiBridge({ service: {}, fetch });

    await expect(bridge.validateConnection('short')).rejects.toThrow(/valid OpenAI API key/i);
    expect(fetch).not.toHaveBeenCalled();
  });
});
