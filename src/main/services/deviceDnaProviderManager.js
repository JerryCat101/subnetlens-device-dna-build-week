'use strict';

const { EventEmitter } = require('events');
const { normalizeProvider, validateApiKey } = require('./deviceDnaProviderSettings');

const PROVIDER_LABELS = Object.freeze({
  'local-codex': 'Local Codex',
  'openai-api': 'OpenAI API',
});

class DeviceDnaProviderManager extends EventEmitter {
  constructor(options = {}) {
    super();
    if (!options.settings) throw new Error('Device DNA provider settings are required');
    this.settings = options.settings;
    this.codexBridge = options.codexBridge || null;
    this.openAiBridge = options.openAiBridge || null;
    this.ensureRuntime = options.ensureRuntime || (async () => {});
    this.stopRuntime = options.stopRuntime || (async () => {});
    this.activeProvider = null;
    this.connection = null;
    this.activeRun = null;
    this.generation = 0;
    this.pendingConnection = null;
    this.pendingConnectionController = null;
    this.stopped = false;

    this._onCodexEvent = (event) => this._forwardEvent('local-codex', event);
    this._onOpenAiEvent = (event) => this._forwardEvent('openai-api', event);
    this.codexBridge?.on?.('event', this._onCodexEvent);
    this.openAiBridge?.on?.('event', this._onOpenAiEvent);
  }

  _forwardEvent(provider, event) {
    if (provider !== this.activeProvider || !event || typeof event !== 'object') return;
    const type = String(event.type || '').toLowerCase();
    let runEnded = false;
    if (event.runId && this.activeRun?.runId === event.runId && ['complete', 'error', 'cancelled'].includes(type)) {
      this.activeRun = null;
      runEnded = true;
    }
    this.emit('event', { ...event, provider });
    if (runEnded) this.emit('state', this._publicConnection());
  }

  _publicConnection(overrides = {}) {
    const saved = this.settings.publicState();
    const base = this.connection || {
      ready: false,
      state: saved.preferredProvider ? 'disconnected' : 'unconfigured',
      message: saved.preferredProvider
        ? 'Choose Connect when you want Device DNA to use your selected AI connection.'
        : 'Choose how Device DNA should connect to AI.',
    };
    const provider = overrides.provider || this.activeProvider || base.provider || saved.preferredProvider || null;
    return {
      ...base,
      ...overrides,
      provider,
      providerLabel: provider ? PROVIDER_LABELS[provider] : null,
      preferredProvider: saved.preferredProvider,
      setupComplete: Boolean(saved.preferredProvider),
      connected: overrides.ready === true || (overrides.ready === undefined && base.ready === true),
      hasSavedApiKey: saved.hasSavedApiKey,
      apiKeyHint: saved.apiKeyHint ? `••••${saved.apiKeyHint}` : '',
      canSwitch: !this.activeRun,
      activeRun: Boolean(this.activeRun),
      model: overrides.model || base.model || null,
      modelLabel: overrides.modelLabel || base.modelLabel || null,
    };
  }

  getState() {
    return this._publicConnection();
  }

  async _connectInternal(input, generation, signal = null) {
    const provider = normalizeProvider(input?.provider);
    if (!provider) throw new Error('Choose Local Codex or your OpenAI API key');
    if (this.activeRun) throw new Error('Finish or stop the current investigation before switching AI connections');

    this.connection = {
      ready: false,
      state: 'connecting',
      provider,
      message: `Connecting to ${PROVIDER_LABELS[provider]}…`,
    };
    await this.ensureRuntime();
    if (generation !== this.generation || this.stopped) throw new Error('The connection changed before setup finished');

    let result;
    if (provider === 'local-codex') {
      if (!this.codexBridge?.getStatus) throw new Error('Local Codex is unavailable in this build');
      result = await this.codexBridge.getStatus({ force: true });
    } else {
      if (!this.openAiBridge?.validateConnection) throw new Error('OpenAI API connection is unavailable in this build');
      const suppliedKey = typeof input?.apiKey === 'string' && input.apiKey.trim()
        ? validateApiKey(input.apiKey)
        : null;
      const key = suppliedKey || this.settings.getApiKey();
      result = await this.openAiBridge.validateConnection(key, { signal });
      if (result?.ready && suppliedKey) this.settings.saveApiKey(suppliedKey);
    }

    if (generation !== this.generation || this.stopped) throw new Error('The connection changed before setup finished');
    this.settings.setPreferredProvider(provider);
    if (result?.ready) {
      if (this.activeProvider && this.activeProvider !== provider) {
        const previous = this.activeProvider === 'local-codex' ? this.codexBridge : this.openAiBridge;
        previous?.clearHistory?.();
      }
      this.activeProvider = provider;
      this.connection = {
        ...result,
        ready: true,
        state: 'ready',
        provider,
        message: result.message || `${PROVIDER_LABELS[provider]} connected. Raw device identifiers remain on this PC.`,
      };
    } else {
      this.activeProvider = null;
      this.connection = {
        ...result,
        ready: false,
        provider,
        state: result?.state || 'needs_attention',
        message: result?.message || `${PROVIDER_LABELS[provider]} needs attention.`,
      };
    }
    const state = this._publicConnection();
    this.emit('state', state);
    return state;
  }

  connect(input = {}) {
    if (this.stopped) return Promise.reject(new Error('Device DNA is shutting down'));
    if (this.activeRun) return Promise.reject(new Error('Finish or stop the current investigation before switching AI connections'));
    if (this.pendingConnection) return Promise.reject(new Error('An AI connection change is already in progress'));
    const generation = ++this.generation;
    const controller = new AbortController();
    let pending;
    pending = this._connectInternal(input, generation, controller.signal)
      .catch((error) => {
        if (generation === this.generation && !this.stopped) {
          this.activeProvider = null;
          this.connection = {
            ready: false,
            state: 'needs_attention',
            provider: normalizeProvider(input?.provider),
            message: error?.message || 'The AI connection could not be completed.',
          };
          this.emit('state', this._publicConnection());
        }
        throw error;
      })
      .finally(() => {
        if (this.pendingConnection === pending) this.pendingConnection = null;
        if (this.pendingConnectionController === controller) this.pendingConnectionController = null;
      });
    this.pendingConnection = pending;
    this.pendingConnectionController = controller;
    return pending;
  }

  refresh() {
    const provider = this.activeProvider || this.settings.getPreferredProvider();
    if (!provider) return Promise.resolve(this._publicConnection({ state: 'unconfigured', ready: false }));
    return this.connect({ provider });
  }

  async disconnect({ stopRuntime = true } = {}) {
    ++this.generation;
    this.pendingConnectionController?.abort();
    this.pendingConnectionController = null;
    this.pendingConnection = null;
    const run = this.activeRun;
    if (run) this.cancel(run.runId);
    this.activeRun = null;
    this.codexBridge?.clearHistory?.();
    this.openAiBridge?.clearHistory?.();
    this.activeProvider = null;
    this.connection = {
      ready: false,
      state: 'disconnected',
      message: 'AI is disconnected. Connect again whenever you want to investigate a device.',
    };
    if (stopRuntime) await this.stopRuntime();
    const state = this._publicConnection();
    this.emit('state', state);
    return state;
  }

  async clearSavedApiKey() {
    this.settings.clearApiKey();
    if (this.activeProvider === 'openai-api') {
      try {
        await this.disconnect();
      } catch (_) {
        this.activeProvider = null;
      }
    }
    const state = this._publicConnection({
      ready: false,
      state: this.settings.getPreferredProvider() ? 'disconnected' : 'unconfigured',
      message: 'The saved OpenAI API key was removed from this computer.',
    });
    this.emit('state', state);
    return state;
  }

  queueInvestigation(input = {}) {
    if (!this.activeProvider || !this.connection?.ready) throw new Error('Connect Device DNA to AI before asking a question');
    if (this.activeRun) throw new Error('An investigation is already running');
    const bridge = this.activeProvider === 'local-codex' ? this.codexBridge : this.openAiBridge;
    const result = bridge?.queueInvestigation?.(input);
    if (!result?.runId) throw new Error('The AI investigator did not start');
    this.activeRun = { runId: result.runId, provider: this.activeProvider };
    this.emit('state', this._publicConnection());
    return result;
  }

  cancel(runId) {
    const run = this.activeRun;
    if (!run || (runId && run.runId !== runId)) return { cancelled: false };
    const bridge = run.provider === 'local-codex' ? this.codexBridge : this.openAiBridge;
    const result = bridge?.cancel?.(runId) || { cancelled: false };
    return result;
  }

  clearHistory(caseId = null) {
    this.codexBridge?.clearHistory?.(caseId);
    this.openAiBridge?.clearHistory?.(caseId);
    return true;
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    ++this.generation;
    this.pendingConnectionController?.abort();
    this.pendingConnectionController = null;
    this.pendingConnection = null;
    if (this.activeRun) this.cancel(this.activeRun.runId);
    this.codexBridge?.off?.('event', this._onCodexEvent);
    this.openAiBridge?.off?.('event', this._onOpenAiEvent);
    this.codexBridge?.stop?.();
    this.openAiBridge?.stop?.();
    await this.stopRuntime();
  }
}

module.exports = {
  PROVIDER_LABELS,
  DeviceDnaProviderManager,
};
