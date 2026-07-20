import { describe, expect, it, vi } from 'vitest';

import settingsModule from './deviceDnaProviderSettings';

const {
  CIPHER_PREFIX,
  DeviceDnaProviderSettings,
  normalizeProvider,
  validateApiKey,
} = settingsModule;

class MemoryStore {
  constructor(initial = {}) {
    this.values = { ...initial };
  }

  get(key) {
    return this.values[key];
  }

  set(key, value) {
    if (key && typeof key === 'object') {
      Object.assign(this.values, key);
      return;
    }
    this.values[key] = value;
  }

  delete(key) {
    delete this.values[key];
  }
}

function createSafeStorage(overrides = {}) {
  return {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: vi.fn((value) => Buffer.from(`encrypted:${value}`, 'utf8')),
    decryptString: vi.fn((value) => value.toString('utf8').replace(/^encrypted:/, '')),
    ...overrides,
  };
}

describe('Device DNA provider settings validation', () => {
  it('normalizes only the two supported provider identifiers', () => {
    expect(normalizeProvider('  LOCAL-CODEX ')).toBe('local-codex');
    expect(normalizeProvider('OpenAI-API')).toBe('openai-api');
    expect(normalizeProvider('azure-openai')).toBeNull();
    expect(normalizeProvider(null)).toBeNull();
  });

  it('accepts a bounded non-whitespace API key and rejects malformed values', () => {
    const key = 'fixture-abcdefghijklmnop';
    expect(validateApiKey(`  ${key}  `)).toBe(key);

    for (const invalid of [
      null,
      'too-short',
      'fixture-abcdefgh\nijklmnop',
      `fixture-${'x'.repeat(505)}`,
    ]) {
      expect(() => validateApiKey(invalid)).toThrow('Enter a valid OpenAI API key');
    }
  });

  it('requires a dedicated store and persists only supported provider choices', () => {
    expect(() => new DeviceDnaProviderSettings()).toThrow(/dedicated provider store/i);

    const store = new MemoryStore({ preferredProvider: '  OPENAI-API ' });
    const settings = new DeviceDnaProviderSettings({ store });
    expect(settings.getPreferredProvider()).toBe('openai-api');
    expect(settings.setPreferredProvider(' LOCAL-CODEX ')).toBe('local-codex');
    expect(store.get('preferredProvider')).toBe('local-codex');
    expect(() => settings.setPreferredProvider('other')).toThrow(/Choose Local Codex/i);
    expect(store.get('preferredProvider')).toBe('local-codex');
  });
});

describe('Device DNA encrypted API key storage', () => {
  it('encrypts a trimmed key, stores only ciphertext and a four-character hint, and decrypts it', () => {
    const store = new MemoryStore();
    const safeStorage = createSafeStorage();
    const settings = new DeviceDnaProviderSettings({ store, safeStorage });
    const key = 'fixture-abcdefghijklmnop';

    expect(settings.saveApiKey(`  ${key}  `)).toEqual({
      hasSavedApiKey: true,
      apiKeyHint: 'mnop',
    });
    expect(safeStorage.encryptString).toHaveBeenCalledWith(key);
    expect(store.get('apiKeyCiphertext')).toBe(
      `${CIPHER_PREFIX}${Buffer.from(`encrypted:${key}`).toString('base64')}`,
    );
    expect(JSON.stringify(store.values)).not.toContain(key);
    expect(settings.hasApiKey()).toBe(true);
    expect(settings.getApiKeyHint()).toBe('mnop');
    expect(settings.getApiKey()).toBe(key);
    expect(safeStorage.decryptString).toHaveBeenCalledWith(Buffer.from(`encrypted:${key}`));
  });

  it('fails closed when secure storage is unavailable or encryption does not return bytes', () => {
    const unavailableStore = new MemoryStore();
    const unavailable = new DeviceDnaProviderSettings({
      store: unavailableStore,
      safeStorage: createSafeStorage({ isEncryptionAvailable: vi.fn(() => false) }),
    });
    expect(() => unavailable.saveApiKey('fixture-abcdefghijklmnop')).toThrow(/secure storage is unavailable/i);
    expect(unavailableStore.values).toEqual({});

    for (const encryptString of [
      vi.fn(() => null),
      vi.fn(() => Buffer.alloc(0)),
      vi.fn(() => { throw new Error('private platform failure'); }),
    ]) {
      const store = new MemoryStore();
      const settings = new DeviceDnaProviderSettings({
        store,
        safeStorage: createSafeStorage({ encryptString }),
      });
      expect(() => settings.saveApiKey('fixture-abcdefghijklmnop'))
        .toThrow(/could not be encrypted on this computer/i);
      expect(store.values).toEqual({});
    }
  });

  it('does not unlock absent, corrupt, or undecryptable ciphertext', () => {
    const missing = new DeviceDnaProviderSettings({ store: new MemoryStore(), safeStorage: createSafeStorage() });
    expect(() => missing.getApiKey()).toThrow(/Enter your OpenAI API key/i);

    const corrupt = new DeviceDnaProviderSettings({
      store: new MemoryStore({ apiKeyCiphertext: CIPHER_PREFIX }),
      safeStorage: createSafeStorage(),
    });
    expect(() => corrupt.getApiKey()).toThrow(/could not be unlocked/i);

    const decryptFailure = new DeviceDnaProviderSettings({
      store: new MemoryStore({
        apiKeyCiphertext: `${CIPHER_PREFIX}${Buffer.from('ciphertext').toString('base64')}`,
      }),
      safeStorage: createSafeStorage({ decryptString: vi.fn(() => { throw new Error('private failure'); }) }),
    });
    expect(() => decryptFailure.getApiKey()).toThrow(/could not be unlocked/i);
  });

  it('clears both saved key fields and exposes only sanitized public state', () => {
    const store = new MemoryStore({
      preferredProvider: 'openai-api',
      apiKeyCiphertext: `${CIPHER_PREFIX}${Buffer.from('ciphertext').toString('base64')}`,
      apiKeyHint: '1234',
    });
    const settings = new DeviceDnaProviderSettings({ store, safeStorage: createSafeStorage() });

    expect(settings.publicState()).toEqual({
      preferredProvider: 'openai-api',
      hasSavedApiKey: true,
      apiKeyHint: '1234',
    });
    expect(settings.clearApiKey()).toBe(true);
    expect(settings.publicState()).toEqual({
      preferredProvider: 'openai-api',
      hasSavedApiKey: false,
      apiKeyHint: '',
    });

    store.set('apiKeyHint', 'too-long');
    expect(settings.getApiKeyHint()).toBe('');
  });
});

describe('Device DNA install identifier', () => {
  it('reuses a valid stored identifier and replaces malformed data once', () => {
    const existing = '12345678-1234-1234-1234-123456789abc';
    const existingSettings = new DeviceDnaProviderSettings({
      store: new MemoryStore({ installIdentifier: existing }),
    });
    expect(existingSettings.getInstallIdentifier()).toBe(existing);

    const store = new MemoryStore({ installIdentifier: 'not-valid' });
    const settings = new DeviceDnaProviderSettings({ store });
    const generated = settings.getInstallIdentifier();
    expect(generated).toMatch(/^[a-f0-9-]{36}$/i);
    expect(store.get('installIdentifier')).toBe(generated);
    expect(settings.getInstallIdentifier()).toBe(generated);
  });
});
