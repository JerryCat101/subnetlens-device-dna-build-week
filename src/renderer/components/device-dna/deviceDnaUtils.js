export function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  if (typeof value === 'object') {
    return Object.entries(value).map(([name, entry]) => (
      entry && typeof entry === 'object' ? { name, ...entry } : { name, value: entry }
    ));
  }
  return [value];
}

export function displayText(value, fallback = '') {
  if (value == null || value === '') return fallback;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) return value.map((item) => displayText(item)).filter(Boolean).join(', ');
  try {
    return JSON.stringify(value);
  } catch {
    return fallback;
  }
}

export function firstValue(object, keys, fallback = '') {
  if (!object || typeof object !== 'object') return fallback;
  for (const key of keys) {
    const value = object[key];
    if (value != null && value !== '') return value;
  }
  return fallback;
}

export function percent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(100, number <= 1 ? Math.round(number * 100) : Math.round(number)));
}

export function confidenceLabel(value) {
  const score = percent(value);
  if (score == null) return '';
  if (score >= 80) return 'High confidence';
  if (score >= 55) return 'Medium confidence';
  return 'Still uncertain';
}

export function friendlyStatus(value, fallback = 'Ready') {
  const text = displayText(value, fallback).replace(/[_-]+/g, ' ').trim();
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : fallback;
}

const DISPLAY_ACRONYMS = new Map([
  ['ai', 'AI'],
  ['cve', 'CVE'],
  ['dns', 'DNS'],
  ['http', 'HTTP'],
  ['https', 'HTTPS'],
  ['ip', 'IP'],
  ['iot', 'IoT'],
  ['mac', 'MAC'],
  ['mdns', 'mDNS'],
  ['nas', 'NAS'],
  ['os', 'OS'],
  ['smb', 'SMB'],
  ['snmp', 'SNMP'],
  ['ssh', 'SSH'],
  ['ssdp', 'SSDP'],
  ['tcp', 'TCP'],
  ['tls', 'TLS'],
  ['udp', 'UDP'],
  ['ups', 'UPS'],
  ['wifi', 'Wi-Fi'],
]);

export function normalizedIdentity(value, fallback = '') {
  const text = displayText(value, fallback)
    .replace(/[_-]+/g, ' ')
    .replace(/^most\s+likely\s*:\s*/i, '')
    .replace(/^(?:likely|probably|possible)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return fallback;
  const withAcronyms = text.replace(/\b[A-Za-z][A-Za-z0-9]*\b/g, (token) => (
    DISPLAY_ACRONYMS.get(token.toLowerCase()) || token
  ));
  return `${withAcronyms.charAt(0).toUpperCase()}${withAcronyms.slice(1)}`;
}

export function redactForAi(value, key = '') {
  const normalizedKey = String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase();
  const blockedKey = /(^|_)(ip|address|mac|hostname|local|credential|password|secret|token|email|license|licence|profile)(_|$)/.test(normalizedKey);
  if (blockedKey) return '[kept on this computer]';
  if (typeof value === 'string') {
    return value
      .replace(/\b(?:10|127)\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '[local address]')
      .replace(/\b192\.168\.\d{1,3}\.\d{1,3}\b/g, '[local address]')
      .replace(/\b172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b/g, '[local address]')
      .replace(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, '[hardware address]')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]');
  }
  if (Array.isArray(value)) return value.map((item) => redactForAi(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [entryKey, redactForAi(entryValue, entryKey)]));
  }
  return value;
}

export function privacyLists(privacy = {}) {
  const sharedDefaults = [
    'A random device reference',
    'Normalized service observations',
    'Sanitized results from approved checks',
  ];
  const privateDefaults = [
    'IP and MAC addresses',
    'Hostnames and device names',
    'Credentials, secrets and vault data',
  ];
  const shared = asArray(firstValue(privacy, ['sharedFields', 'allowedFields', 'shared', 'sent'], sharedDefaults))
    .map((item) => displayText(item)).filter(Boolean);
  const blocked = asArray(firstValue(privacy, ['neverShared', 'blockedFields', 'excludedFields', 'localOnly'], privateDefaults))
    .map((item) => displayText(item)).filter(Boolean);
  return { shared, blocked };
}

export function answerFromEvent(event) {
  const result = event?.result;
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') {
    return event?.type === 'assistant' ? displayText(event?.message) : '';
  }
  return displayText(firstValue(result, ['answer', 'text', 'message', 'response', 'summary'], ''));
}

export function reportFromResult(result) {
  if (!result || typeof result !== 'object') return null;
  return result.report && typeof result.report === 'object' ? result.report : result;
}
