'use strict';

const crypto = require('crypto');

const PROVIDERS = new Set(['local-codex', 'openai-api']);
const CIPHER_PREFIX = 'safe-storage:v1:';

function normalizeProvider(value) {
  const provider = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return PROVIDERS.has(provider) ? provider : null;
}

function validateApiKey(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  if (key.length < 20 || key.length > 512 || /[\s\u0000-\u001f\u007f]/.test(key)) {
    throw new Error('Enter a valid OpenAI API key');
  }
  return key;
}

class DeviceDnaProviderSettings {
  constructor(options = {}) {
    if (!options.store) throw new Error('A dedicated provider store is required');
    this.store = options.store;
    this.safeStorage = options.safeStorage;
  }

  getPreferredProvider() {
    return normalizeProvider(this.store.get('preferredProvider'));
  }

  setPreferredProvider(value) {
    const provider = normalizeProvider(value);
    if (!provider) throw new Error('Choose Local Codex or your OpenAI API key');
    this.store.set('preferredProvider', provider);
    return provider;
  }

  hasApiKey() {
    const value = this.store.get('apiKeyCiphertext');
    return typeof value === 'string' && value.startsWith(CIPHER_PREFIX);
  }

  getApiKeyHint() {
    const hint = this.store.get('apiKeyHint');
    return typeof hint === 'string' && /^.{0,4}$/.test(hint) ? hint : '';
  }

  _assertEncryptionReady() {
    if (!this.safeStorage?.isEncryptionAvailable?.()) {
      throw new Error('Windows secure storage is unavailable, so Device DNA will not save an API key');
    }
  }

  saveApiKey(value) {
    const key = validateApiKey(value);
    this._assertEncryptionReady();
    let encrypted;
    try {
      encrypted = this.safeStorage.encryptString(key);
    } catch (_) {
      throw new Error('The API key could not be encrypted on this computer');
    }
    if (!Buffer.isBuffer(encrypted) || encrypted.length === 0) {
      throw new Error('The API key could not be encrypted on this computer');
    }
    const ciphertext = `${CIPHER_PREFIX}${encrypted.toString('base64')}`;
    this.store.set({
      apiKeyCiphertext: ciphertext,
      apiKeyHint: key.slice(-4),
    });
    return { hasSavedApiKey: true, apiKeyHint: key.slice(-4) };
  }

  getApiKey() {
    const stored = this.store.get('apiKeyCiphertext');
    if (typeof stored !== 'string' || !stored.startsWith(CIPHER_PREFIX)) {
      throw new Error('Enter your OpenAI API key to connect');
    }
    this._assertEncryptionReady();
    let decrypted;
    try {
      const bytes = Buffer.from(stored.slice(CIPHER_PREFIX.length), 'base64');
      if (bytes.length === 0) throw new Error('empty');
      decrypted = this.safeStorage.decryptString(bytes);
    } catch (_) {
      throw new Error('The saved API key could not be unlocked on this computer');
    }
    return validateApiKey(decrypted);
  }

  clearApiKey() {
    this.store.delete('apiKeyCiphertext');
    this.store.delete('apiKeyHint');
    return true;
  }

  getInstallIdentifier() {
    const existing = this.store.get('installIdentifier');
    if (typeof existing === 'string' && /^[a-f0-9-]{36}$/i.test(existing)) return existing;
    const value = crypto.randomUUID();
    this.store.set('installIdentifier', value);
    return value;
  }

  publicState() {
    return {
      preferredProvider: this.getPreferredProvider(),
      hasSavedApiKey: this.hasApiKey(),
      apiKeyHint: this.getApiKeyHint(),
    };
  }
}

module.exports = {
  CIPHER_PREFIX,
  PROVIDERS,
  DeviceDnaProviderSettings,
  normalizeProvider,
  validateApiKey,
};
