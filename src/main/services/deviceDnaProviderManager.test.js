import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

import managerModule from './deviceDnaProviderManager';

const { DeviceDnaProviderManager } = managerModule;
const TEST_KEY = 'fixture-abcdefghijklmnop';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createSettings(initial = {}) {
  const state = {
    preferredProvider: initial.preferredProvider || null,
    hasSavedApiKey: Boolean(initial.apiKey),
    apiKeyHint: initial.apiKey ? initial.apiKey.slice(-4) : '',
    apiKey: initial.apiKey || null,
  };
  return {
    state,
    publicState: vi.fn(() => ({
      preferredProvider: state.preferredProvider,
      hasSavedApiKey: state.hasSavedApiKey,
      apiKeyHint: state.apiKeyHint,
    })),
    getPreferredProvider: vi.fn(() => state.preferredProvider),
    setPreferredProvider: vi.fn((provider) => {
      state.preferredProvider = provider;
      return provider;
    }),
    getApiKey: vi.fn(() => {
      if (!state.apiKey) throw new Error('Enter your OpenAI API key to connect');
      return state.apiKey;
    }),
    saveApiKey: vi.fn((key) => {
      state.apiKey = key;
      state.hasSavedApiKey = true;
      state.apiKeyHint = key.slice(-4);
      return { hasSavedApiKey: true, apiKeyHint: state.apiKeyHint };
    }),
    clearApiKey: vi.fn(() => {
      state.apiKey = null;
      state.hasSavedApiKey = false;
      state.apiKeyHint = '';
      return true;
    }),
  };
}

function createBridge(overrides = {}) {
  const bridge = new EventEmitter();
  Object.assign(bridge, {
    getStatus: vi.fn(async () => ({
      ready: true,
      state: 'ready',
      model: 'gpt-5.2-codex',
      modelLabel: 'GPT-5.2 Codex',
    })),
    validateConnection: vi.fn(async () => ({
      ready: true,
      state: 'ready',
      model: 'gpt-5.2',
      modelLabel: 'GPT-5.2',
    })),
    queueInvestigation: vi.fn(() => ({ runId: 'run-1', started: true })),
    cancel: vi.fn(() => ({ cancelled: true })),
    clearHistory: vi.fn(),
    stop: vi.fn(),
    ...overrides,
  });
  return bridge;
}

function createManager(options = {}) {
  const settings = options.settings || createSettings();
  const codexBridge = options.codexBridge || createBridge();
  const openAiBridge = options.openAiBridge || createBridge();
  const ensureRuntime = options.ensureRuntime || vi.fn(async () => undefined);
  const stopRuntime = options.stopRuntime || vi.fn(async () => undefined);
  const manager = new DeviceDnaProviderManager({
    settings,
    codexBridge,
    openAiBridge,
    ensureRuntime,
    stopRuntime,
  });
  return { manager, settings, codexBridge, openAiBridge, ensureRuntime, stopRuntime };
}

describe('Device DNA provider manager connection state', () => {
  it('requires settings and describes configured and unconfigured startup safely', () => {
    expect(() => new DeviceDnaProviderManager()).toThrow(/provider settings are required/i);

    const unconfigured = createManager().manager.getState();
    expect(unconfigured).toEqual(expect.objectContaining({
      provider: null,
      providerLabel: null,
      preferredProvider: null,
      state: 'unconfigured',
      connected: false,
      setupComplete: false,
      canSwitch: true,
      activeRun: false,
    }));

    const settings = createSettings({ preferredProvider: 'openai-api', apiKey: TEST_KEY });
    const configured = createManager({ settings }).manager.getState();
    expect(configured).toEqual(expect.objectContaining({
      provider: 'openai-api',
      providerLabel: 'OpenAI API',
      state: 'disconnected',
      connected: false,
      setupComplete: true,
      hasSavedApiKey: true,
    }));
    expect(configured.apiKeyHint).toMatch(/mnop$/);
    expect(configured.apiKeyHint).not.toContain(TEST_KEY);
  });

  it('connects Local Codex after starting the guarded runtime and emits public state', async () => {
    const { manager, settings, codexBridge, openAiBridge, ensureRuntime } = createManager();
    const states = [];
    manager.on('state', (state) => states.push(state));

    const result = await manager.connect({ provider: ' LOCAL-CODEX ' });

    expect(ensureRuntime).toHaveBeenCalledOnce();
    expect(codexBridge.getStatus).toHaveBeenCalledWith({ force: true });
    expect(openAiBridge.validateConnection).not.toHaveBeenCalled();
    expect(settings.setPreferredProvider).toHaveBeenCalledWith('local-codex');
    expect(result).toEqual(expect.objectContaining({
      provider: 'local-codex',
      providerLabel: 'Local Codex',
      preferredProvider: 'local-codex',
      state: 'ready',
      connected: true,
    }));
    expect(states).toEqual([result]);
  });

  it('validates and saves a supplied API key only after a ready OpenAI connection', async () => {
    const { manager, settings, openAiBridge } = createManager();
    const result = await manager.connect({ provider: 'openai-api', apiKey: `  ${TEST_KEY}  ` });

    expect(openAiBridge.validateConnection).toHaveBeenCalledWith(TEST_KEY, {
      signal: expect.any(AbortSignal),
    });
    expect(settings.getApiKey).not.toHaveBeenCalled();
    expect(settings.saveApiKey).toHaveBeenCalledWith(TEST_KEY);
    expect(settings.setPreferredProvider).toHaveBeenCalledWith('openai-api');
    expect(result).toEqual(expect.objectContaining({
      provider: 'openai-api',
      connected: true,
      hasSavedApiKey: true,
      apiKeyHint: expect.stringMatching(/mnop$/),
    }));
  });

  it('uses an existing encrypted key and keeps a non-ready result disconnected', async () => {
    const settings = createSettings({ apiKey: TEST_KEY });
    const openAiBridge = createBridge({
      validateConnection: vi.fn(async () => ({
        ready: false,
        state: 'usage_limit',
        message: 'The OpenAI account has no available API credit.',
      })),
    });
    const { manager } = createManager({ settings, openAiBridge });

    const result = await manager.connect({ provider: 'openai-api' });

    expect(settings.getApiKey).toHaveBeenCalledOnce();
    expect(openAiBridge.validateConnection).toHaveBeenCalledWith(TEST_KEY, {
      signal: expect.any(AbortSignal),
    });
    expect(settings.saveApiKey).not.toHaveBeenCalled();
    expect(settings.setPreferredProvider).toHaveBeenCalledWith('openai-api');
    expect(result).toEqual(expect.objectContaining({
      provider: 'openai-api',
      preferredProvider: 'openai-api',
      connected: false,
      state: 'usage_limit',
    }));
  });

  it('rejects concurrent connection changes and clears the pending reservation afterward', async () => {
    const gate = deferred();
    const ensureRuntime = vi.fn(() => gate.promise);
    const { manager, codexBridge, openAiBridge } = createManager({ ensureRuntime });

    const first = manager.connect({ provider: 'local-codex' });
    const second = manager.connect({ provider: 'openai-api', apiKey: TEST_KEY });
    await expect(second).rejects.toThrow(/connection change is already in progress/i);
    expect(ensureRuntime).toHaveBeenCalledOnce();

    gate.resolve();
    await expect(first).resolves.toEqual(expect.objectContaining({ provider: 'local-codex', connected: true }));
    expect(codexBridge.getStatus).toHaveBeenCalledOnce();
    expect(openAiBridge.validateConnection).not.toHaveBeenCalled();

    await manager.connect({ provider: 'local-codex' });
    expect(ensureRuntime).toHaveBeenCalledTimes(2);
  });

  it('invalidates an in-flight OpenAI check on disconnect and permits a fresh connection', async () => {
    const validationStarted = deferred();
    const openAiBridge = createBridge({
      validateConnection: vi.fn((_key, { signal }) => {
        validationStarted.resolve(signal);
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const error = new Error('Connection check cancelled');
            error.cancelled = true;
            reject(error);
          }, { once: true });
        });
      }),
    });
    const settings = createSettings({ apiKey: TEST_KEY });
    const { manager } = createManager({ settings, openAiBridge });

    const pending = manager.connect({ provider: 'openai-api' });
    const signal = await validationStarted.promise;
    expect(signal.aborted).toBe(false);

    await manager.disconnect({ stopRuntime: false });
    expect(signal.aborted).toBe(true);
    await expect(pending).rejects.toThrow(/cancelled/i);
    expect(manager.getState()).toEqual(expect.objectContaining({ state: 'disconnected', connected: false }));

    openAiBridge.validateConnection.mockResolvedValue({ ready: true, state: 'ready' });
    await expect(manager.connect({ provider: 'openai-api' }))
      .resolves.toEqual(expect.objectContaining({ provider: 'openai-api', connected: true }));
  });

  it('publishes a safe attention state after connection failures and permits retry', async () => {
    const codexBridge = createBridge({
      getStatus: vi.fn()
        .mockRejectedValueOnce(new Error('Codex sign-in is unavailable'))
        .mockResolvedValueOnce({ ready: true, state: 'ready' }),
    });
    const { manager } = createManager({ codexBridge });
    const states = [];
    manager.on('state', (state) => states.push(state));

    await expect(manager.connect({ provider: 'local-codex' })).rejects.toThrow(/sign-in is unavailable/i);
    expect(manager.getState()).toEqual(expect.objectContaining({
      provider: 'local-codex',
      connected: false,
      state: 'needs_attention',
      message: 'Codex sign-in is unavailable',
    }));
    expect(states.at(-1)).toEqual(manager.getState());

    await expect(manager.connect({ provider: 'local-codex' }))
      .resolves.toEqual(expect.objectContaining({ connected: true }));
  });

  it('clears the previous provider history after a successful switch', async () => {
    const { manager, codexBridge, openAiBridge } = createManager();
    await manager.connect({ provider: 'local-codex' });
    await manager.connect({ provider: 'openai-api', apiKey: TEST_KEY });

    expect(codexBridge.clearHistory).toHaveBeenCalledOnce();
    expect(openAiBridge.clearHistory).not.toHaveBeenCalled();
    expect(manager.getState()).toEqual(expect.objectContaining({
      provider: 'openai-api',
      connected: true,
    }));
  });
});

describe('Device DNA provider manager run lifecycle', () => {
  it('starts only one investigation and forwards events only from the active provider', async () => {
    const { manager, codexBridge, openAiBridge } = createManager();
    const events = [];
    manager.on('event', (event) => events.push(event));
    await manager.connect({ provider: 'local-codex' });

    expect(manager.queueInvestigation({ caseId: 'case-1', message: 'Identify it.' }))
      .toEqual({ runId: 'run-1', started: true });
    expect(manager.getState()).toEqual(expect.objectContaining({ activeRun: true, canSwitch: false }));
    expect(() => manager.queueInvestigation({ caseId: 'case-1', message: 'Again.' }))
      .toThrow(/already running/i);
    await expect(manager.connect({ provider: 'openai-api', apiKey: TEST_KEY }))
      .rejects.toThrow(/Finish or stop the current investigation/i);

    openAiBridge.emit('event', { runId: 'run-1', type: 'complete', result: 'wrong bridge' });
    codexBridge.emit('event', { runId: 'other-run', type: 'complete', result: 'other run' });
    expect(manager.getState().activeRun).toBe(true);

    codexBridge.emit('event', { runId: 'run-1', type: 'status', phase: 'reviewing' });
    codexBridge.emit('event', { runId: 'run-1', type: 'complete', result: 'Camera' });
    expect(events).toEqual([
      expect.objectContaining({ provider: 'local-codex', type: 'complete', runId: 'other-run' }),
      expect.objectContaining({ provider: 'local-codex', type: 'status', runId: 'run-1' }),
      expect.objectContaining({ provider: 'local-codex', type: 'complete', runId: 'run-1', result: 'Camera' }),
    ]);
    expect(manager.getState()).toEqual(expect.objectContaining({ activeRun: false, canSwitch: true }));
  });

  it('cancels only the matching run and stays busy until its terminal event', async () => {
    const codexBridge = createBridge({ cancel: vi.fn(() => ({ cancelled: false })) });
    const { manager } = createManager({ codexBridge });
    await manager.connect({ provider: 'local-codex' });
    manager.queueInvestigation({ caseId: 'case-1', message: 'Identify it.' });

    expect(manager.cancel('another-run')).toEqual({ cancelled: false });
    expect(codexBridge.cancel).not.toHaveBeenCalled();
    expect(manager.cancel('run-1')).toEqual({ cancelled: false });
    expect(manager.getState().activeRun).toBe(true);

    codexBridge.cancel.mockReturnValue({ cancelled: true });
    expect(manager.cancel('run-1')).toEqual({ cancelled: true });
    expect(manager.getState()).toEqual(expect.objectContaining({ activeRun: true, canSwitch: false }));

    codexBridge.emit('event', { runId: 'run-1', type: 'cancelled' });
    expect(manager.getState().activeRun).toBe(false);
  });

  it('disconnects cleanly, cancels active work, clears both histories, and stops the runtime', async () => {
    const { manager, codexBridge, openAiBridge, stopRuntime } = createManager();
    const states = [];
    manager.on('state', (state) => states.push(state));
    await manager.connect({ provider: 'local-codex' });
    manager.queueInvestigation({ caseId: 'case-1', message: 'Identify it.' });

    const state = await manager.disconnect();

    expect(codexBridge.cancel).toHaveBeenCalledWith('run-1');
    expect(codexBridge.clearHistory).toHaveBeenCalledOnce();
    expect(openAiBridge.clearHistory).toHaveBeenCalledOnce();
    expect(stopRuntime).toHaveBeenCalledOnce();
    expect(state).toEqual(expect.objectContaining({
      state: 'disconnected',
      connected: false,
      activeRun: false,
      canSwitch: true,
    }));
    expect(states.at(-1)).toEqual(state);
  });

  it('removes a saved key, disconnecting first only when OpenAI is active', async () => {
    const settings = createSettings({ apiKey: TEST_KEY });
    const { manager, stopRuntime } = createManager({ settings });
    await manager.connect({ provider: 'openai-api' });

    const state = await manager.clearSavedApiKey();

    expect(stopRuntime).toHaveBeenCalledOnce();
    expect(settings.clearApiKey).toHaveBeenCalledOnce();
    expect(state).toEqual(expect.objectContaining({
      connected: false,
      hasSavedApiKey: false,
      state: 'disconnected',
    }));
  });

  it('stops idempotently, detaches provider events, and rejects future connections', async () => {
    const { manager, codexBridge, openAiBridge, stopRuntime } = createManager();
    const events = [];
    manager.on('event', (event) => events.push(event));
    await manager.connect({ provider: 'local-codex' });

    await manager.stop();
    await manager.stop();
    codexBridge.emit('event', { type: 'status', runId: 'late-run' });

    expect(codexBridge.stop).toHaveBeenCalledOnce();
    expect(openAiBridge.stop).toHaveBeenCalledOnce();
    expect(stopRuntime).toHaveBeenCalledOnce();
    expect(events).toEqual([]);
    await expect(manager.connect({ provider: 'local-codex' })).rejects.toThrow(/shutting down/i);
  });
});
