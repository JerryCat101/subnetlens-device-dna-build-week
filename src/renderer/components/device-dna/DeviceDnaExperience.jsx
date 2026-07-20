import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import DeviceDnaAdvanced from './DeviceDnaAdvanced';
import SegmentedControl from '../shared/SegmentedControl';
import { AnimatedDisclosure, Icon } from './DeviceDnaPrimitives';
import { isJudgeDemoAvailable } from './edition';
import {
  answerFromEvent,
  asArray,
  confidenceLabel,
  displayText,
  firstValue,
  normalizedIdentity,
  privacyLists,
  reportFromResult,
} from './deviceDnaUtils';

const QUICK_PROMPTS = [
  { id: 'identify', label: 'Identify it', message: 'Identify this device and explain what it is in plain language.' },
  { id: 'safety', label: 'Is it safe?', message: 'Is this device likely safe on my network? Explain any concerns in plain language.' },
  { id: 'purpose', label: 'Why is it here?', message: 'Why is this device on my network, and what is it probably used for?' },
];

const CODEX_STARTUP_RETRY_MS = 1200;
const CODEX_STARTUP_RETRY_LIMIT = 2;

const PHASE_MESSAGES = {
  starting: 'Preparing a private device summary…',
  preparing: 'Preparing a private device summary…',
  connecting: 'Connecting to the AI investigator…',
  reading: 'Reviewing the evidence Subnetlens already collected…',
  inspecting: 'Reviewing the evidence Subnetlens already collected…',
  analyzing: 'Comparing the most likely device identities…',
  hypotheses: 'Comparing the most likely device identities…',
  awaiting_approval: 'Waiting for your permission…',
  approval: 'Waiting for your permission…',
  probing: 'Running the quick check you approved…',
  checking: 'Running the quick check you approved…',
  reporting: 'Turning the evidence into a clear answer…',
  completing: 'Turning the evidence into a clear answer…',
  cancelling: 'Stopping safely…',
};

function safeProgressMessage(phase, supplied) {
  const key = String(phase || 'analyzing').toLowerCase().replace(/[- ]+/g, '_');
  const fallback = PHASE_MESSAGES[key] || 'Investigating this device…';
  const message = displayText(supplied).trim();
  if (!message || /\b(?:mcp|arm(?:ed|ing)?|alias|probe|tool call)\b/i.test(message)) return fallback;
  return message;
}

function friendlyName(value, fallback = '') {
  return normalizedIdentity(value, fallback);
}

function friendlyError(cause, fallback) {
  const message = displayText(cause?.message).trim()
    .replace(/^Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?/i, '')
    .replace(/^Error:\s*/i, '');
  return message || fallback;
}

function reduceTurnEvent(turn, event) {
  const type = String(event?.type || 'status').toLowerCase();
  const phase = event?.phase || turn.phase;
  const nextMessage = safeProgressMessage(phase, event?.message);
  if (type === 'status') return { ...turn, status: 'working', phase, message: nextMessage, usage: event?.usage || turn.usage };
  if (type === 'assistant') {
    const delta = typeof event?.result?.delta === 'string' ? event.result.delta : '';
    const suppliedAnswer = answerFromEvent(event);
    return {
      ...turn,
      status: 'working',
      phase,
      message: nextMessage,
      answer: delta ? `${turn.answer || ''}${delta}` : suppliedAnswer || turn.answer,
      result: event?.result || turn.result,
      usage: event?.usage || turn.usage,
    };
  }
  if (type === 'complete') {
    const reportSnapshot = event?.reportSnapshot || reportFromResult(event?.result);
    if (!reportSnapshot || typeof reportSnapshot !== 'object') {
      return {
        ...turn,
        status: 'error',
        phase: 'error',
        error: 'The AI response was not saved as a validated evidence-linked report, so Subnetlens did not present it as a conclusion.',
      };
    }
    return {
      ...turn,
      status: 'complete',
      phase: 'complete',
      message: 'Investigation complete',
      answer: answerFromEvent(event) || turn.answer,
      result: event?.result || turn.result,
      reportSnapshot,
      caseSnapshot: event?.caseSnapshot || turn.caseSnapshot,
      privacySnapshot: event?.privacySnapshot || turn.privacySnapshot,
      usage: event?.usage || turn.usage,
    };
  }
  if (type === 'cancelled') return { ...turn, status: 'cancelled', phase: 'cancelled', message: 'Investigation stopped' };
  if (type === 'error') {
    return {
      ...turn,
      status: 'error',
      phase: 'error',
      error: displayText(event?.error || event?.message, 'The investigation could not be completed.'),
    };
  }
  return turn;
}

function DeviceOrb({ state = 'idle', compact = false }) {
  return (
    <div className={`dna-orb ${compact ? 'is-compact' : ''} is-${state}`} aria-hidden="true">
      <span className="dna-orb-halo" />
      <span className="dna-orb-ring dna-orb-ring-one" />
      <span className="dna-orb-ring dna-orb-ring-two" />
      <span className="dna-orb-core"><Icon name={state === 'complete' ? 'check' : 'dna'} className={compact ? 'h-6 w-6' : 'h-8 w-8'} /></span>
      <span className="dna-orb-particle dna-orb-particle-one" />
      <span className="dna-orb-particle dna-orb-particle-two" />
      <span className="dna-orb-particle dna-orb-particle-three" />
    </div>
  );
}

function AssistantAvatar({ state = 'idle' }) {
  return (
    <span className={'dna-chat-avatar is-' + state} aria-hidden="true">
      <Icon name={state === 'complete' ? 'check' : 'dna'} className="h-6 w-6" />
      {state === 'working' && <i />}
    </span>
  );
}

function LoadingWorkspace() {
  return (
    <div className="dna-page dna-loading" role="status" aria-label="Loading Device DNA">
      <div className="dna-loading-line is-title" />
      <div className="dna-loading-line is-subtitle" />
      <div className="dna-loading-orb" />
      <div className="dna-loading-card" />
    </div>
  );
}


function modelLabel(status) {
  const supplied = displayText(status?.modelLabel || status?.modelName || status?.model).trim();
  if (!supplied) return '';
  return supplied
    .replace(/^gpt-/i, 'GPT-')
    .replace(/-(terra|sol)$/i, (_, name) => ' ' + name.charAt(0).toUpperCase() + name.slice(1).toLowerCase());
}

export function readinessFacts(status, checking) {
  if (checking) {
    return [
      { label: 'Codex installed', detail: 'Checking…', state: 'checking' },
      { label: 'Signed in with ChatGPT', detail: 'Checking…', state: 'checking' },
      { label: 'Privacy safeguards', detail: 'Checking…', state: 'checking' },
    ];
  }

  const state = String(status?.state || '').toLowerCase();
  const explicitInstalled = typeof status?.installed === 'boolean' ? status.installed : null;
  const explicitSignedIn = typeof status?.signedIn === 'boolean' ? status.signedIn : null;
  const installed = explicitInstalled ?? (status?.ready === true || ['not_signed_in', 'update_required', 'usage_limit'].includes(state)
    ? true
    : state === 'not_found' ? false : null);
  const signedIn = explicitSignedIn ?? (status?.ready === true || state === 'usage_limit'
    ? true
    : state === 'not_signed_in' ? false : null);
  const privacyReady = status?.privacyReady === true || status?.localGuardReady === true
    || status?.ready === true || ['not_found', 'not_signed_in', 'update_required', 'usage_limit'].includes(state)
    ? true
    : status?.privacyReady === false || status?.localGuardReady === false || state === 'connection_failed' ? false : null;

  return [
    {
      label: 'Codex installed',
      detail: installed === true ? (state === 'update_required' ? 'Update needed' : status?.version || 'Ready') : installed === false ? 'Not detected' : 'Waiting for check',
      state: installed === true && state !== 'update_required' ? 'ready' : state === 'update_required' ? 'warning' : installed === false ? 'needed' : 'waiting',
    },
    {
      label: 'Signed in with ChatGPT',
      detail: signedIn === true ? 'Ready' : signedIn === false ? 'Sign in once' : 'Waiting for check',
      state: signedIn === true ? 'ready' : signedIn === false ? 'needed' : 'waiting',
    },
    {
      label: 'Privacy safeguards',
      detail: privacyReady === true ? 'Minimized local path ready' : privacyReady === false ? 'Still starting locally' : 'Waiting for check',
      state: privacyReady === true ? 'ready' : privacyReady === false ? 'needed' : 'waiting',
    },
  ];
}

function ReadinessStep({ item }) {
  const ready = item.state === 'ready';
  const waiting = ['checking', 'waiting'].includes(item.state);
  return (
    <li className={'dna-readiness-step is-' + item.state}>
      <span>{waiting ? <span className="dna-spinner" /> : <Icon name={ready ? 'check' : 'warning'} className="h-5 w-5" />}</span>
      <div><strong>{item.label}</strong><small>{item.detail}</small></div>
    </li>
  );
}

function ReadyChecklist({ status }) {
  return (
    <div className="dna-ready-summary" aria-label="Device DNA readiness">
      {readinessFacts(status, false).map((item) => (
        <span key={item.label}><Icon name="check" className="h-4 w-4" />{item.label}</span>
      ))}
      {modelLabel(status) && <span className="dna-model-label"><Icon name="spark" className="h-4 w-4" />{modelLabel(status)}</span>}
    </div>
  );
}

function ReadinessScreen({
  status,
  checking,
  actionBusy,
  onInstall,
  onOpen,
  onRetry,
  recordedSampleBusy,
  onRecordedSample,
}) {
  const facts = readinessFacts(status, checking);
  const state = String(status?.state || '').toLowerCase();
  const companionAction = state === 'not_found'
    ? { label: 'Install Codex', icon: 'arrow', action: onInstall }
    : state === 'update_required'
      ? { label: 'Update Codex', icon: 'arrow', action: onInstall }
      : state === 'not_signed_in'
        ? { label: 'Open Codex to sign in', icon: 'spark', action: onOpen }
        : null;
  return (
    <section className="dna-readiness" aria-labelledby="dna-readiness-title">
      <DeviceOrb state={checking ? 'working' : 'idle'} compact />
      <p className="dna-eyebrow">One-time setup</p>
      <h2 id="dna-readiness-title">{checking ? 'Checking your protected Codex connection' : 'Get Device DNA ready'}</h2>
      <p className="dna-readiness-copy">Device DNA uses your ChatGPT sign-in through Codex. It sends minimized evidence to OpenAI while saved addresses, names, and vault data stay on this computer.</p>
      <ol className="dna-readiness-list">{facts.map((item) => <ReadinessStep key={item.label} item={item} />)}</ol>
      {status?.message && !checking && <p className="dna-readiness-message" role="status">{status.message}</p>}
      <div className="dna-readiness-actions">
        {companionAction && (
          <button type="button" className="is-primary" disabled={checking || Boolean(actionBusy)} onClick={companionAction.action}>
            {actionBusy ? <span className="dna-spinner" /> : <Icon name={companionAction.icon} className="h-4 w-4" />}
            {actionBusy ? 'Opening...' : companionAction.label}
          </button>
        )}
        <button type="button" className={companionAction ? '' : 'is-primary'} disabled={checking || Boolean(actionBusy)} onClick={onRetry}>
          {checking ? <span className="dna-spinner" /> : <Icon name="reset" className="h-4 w-4" />}
          {checking ? 'Checking connection...' : 'Check again'}
        </button>
      </div>
      <button type="button" className="dna-readiness-sample" disabled={Boolean(recordedSampleBusy)} onClick={onRecordedSample}>
        {recordedSampleBusy ? <span className="dna-spinner" /> : <Icon name="flask" className="h-5 w-5" />}
        {recordedSampleBusy ? 'Opening recorded sample...' : 'Explore a verified sample result'}
      </button>
      <small className="dna-readiness-hint">Recorded synthetic evidence only. It does not inspect this network, send packets, or start Codex.</small>
    </section>
  );
}


function ConnectionSetup({
  status,
  checking,
  actionBusy,
  onConnect,
  onInstall,
  onOpen,
  onRefresh,
  onCancel,
  onDisconnect,
  onClearKey,
  recordedSampleBusy,
  onRecordedSample,
}) {
  const [provider, setProvider] = useState(status?.preferredProvider || status?.provider || 'local-codex');
  const [apiKey, setApiKey] = useState('');
  const connected = status?.ready === true;
  const working = checking || Boolean(actionBusy);
  const hasSavedKey = status?.hasSavedApiKey === true;
  const selectedApi = provider === 'openai-api';
  const canConnect = !working && (!selectedApi || hasSavedKey || apiKey.trim().length >= 20);
  const state = String(status?.state || '').toLowerCase();

  useEffect(() => {
    const preferred = status?.preferredProvider || status?.provider;
    if (['local-codex', 'openai-api'].includes(preferred)) setProvider(preferred);
  }, [status?.preferredProvider, status?.provider]);

  const connect = async () => {
    const result = await onConnect(provider, selectedApi ? apiKey : '');
    if (result?.ready) setApiKey('');
  };

  return (
    <section className="dna-connection-setup" aria-labelledby="dna-connection-title">
      <div className="dna-connection-heading">
        <DeviceOrb state={working ? 'working' : connected ? 'complete' : 'idle'} compact />
        <div>
          <p className="dna-eyebrow">Your connection, your choice</p>
          <h2 id="dna-connection-title">Connect Device DNA to AI</h2>
          <p>Choose one private connection. Nothing contacts Codex or OpenAI until you press Connect.</p>
        </div>
      </div>
      <div className="dna-provider-choices" role="radiogroup" aria-label="AI connection">
        <button type="button" role="radio" aria-checked={provider === 'local-codex'} className={provider === 'local-codex' ? 'is-selected' : ''} disabled={working} onClick={() => { setApiKey(''); setProvider('local-codex'); }}>
          <span className="dna-provider-icon"><Icon name="device" className="h-6 w-6" /></span>
          <span><strong>Codex on this PC</strong><small>Use the Codex app and its existing OpenAI sign-in.</small></span>
          <i>{provider === 'local-codex' && <Icon name="check" className="h-4 w-4" />}</i>
        </button>
        <button type="button" role="radio" aria-checked={provider === 'openai-api'} className={provider === 'openai-api' ? 'is-selected' : ''} disabled={working} onClick={() => setProvider('openai-api')}>
          <span className="dna-provider-icon"><Icon name="key" className="h-6 w-6" /></span>
          <span><strong>My OpenAI API key</strong><small>Use your own key directly from this computer.</small></span>
          <i>{provider === 'openai-api' && <Icon name="check" className="h-4 w-4" />}</i>
        </button>
      </div>
      {selectedApi && (
        <div className="dna-api-key-panel">
          <label htmlFor="dna-openai-key">OpenAI API key</label>
          <div className="dna-api-key-input">
            <Icon name="lock" className="h-5 w-5" />
            <input id="dna-openai-key" type="password" autoComplete="off" spellCheck="false" value={apiKey} disabled={working} placeholder={hasSavedKey ? `Saved key ${status.apiKeyHint || ''} - leave blank to reuse it` : 'Paste your OpenAI API key'} onChange={(event) => setApiKey(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && canConnect) connect(); }} />
          </div>
          <p><Icon name="shield" className="h-4 w-4" />Encrypted with Windows secure storage. Sent directly to OpenAI for your requests; never sent to Subnetlens servers.</p>
          {hasSavedKey && <button type="button" className="dna-key-remove" disabled={working} onClick={onClearKey}>Remove saved key</button>}
        </div>
      )}
      {status?.message && state !== 'unconfigured' && (
        <p className={`dna-connection-message is-${status?.ready ? 'ready' : 'attention'}`} role="status"><Icon name={status?.ready ? 'check' : 'warning'} className="h-5 w-5" />{status.message}</p>
      )}
      {provider === 'local-codex' && !status?.ready && ['not_found', 'not_signed_in', 'update_required'].includes(state) && (
        <div className="dna-codex-recovery">
          {(state === 'not_found' || state === 'update_required') && <button type="button" disabled={working} onClick={onInstall}>Install or update Codex</button>}
          {state === 'not_signed_in' && <button type="button" disabled={working} onClick={onOpen}>Open Codex</button>}
          <button type="button" disabled={working} onClick={onRefresh}>Check again</button>
        </div>
      )}
      <div className="dna-connection-actions">
        {onCancel && <button type="button" className="is-secondary" disabled={working} onClick={onCancel}>Cancel</button>}
        {connected && <button type="button" className="is-secondary" disabled={working} onClick={onDisconnect}>Disconnect</button>}
        <button type="button" className="is-primary" disabled={!canConnect} onClick={connect}>
          {working ? <span className="dna-spinner" /> : <Icon name="spark" className="h-5 w-5" />}
          {working ? 'Connecting...' : `Connect with ${provider === 'local-codex' ? 'Codex' : 'my API key'}`}
        </button>
      </div>
      <details className="dna-sample-fallback">
        <summary>Cannot connect right now?</summary>
        <p>You can view one recorded, synthetic result without contacting AI or scanning this network.</p>
        <button type="button" disabled={recordedSampleBusy} onClick={onRecordedSample}>
          {recordedSampleBusy ? <span className="dna-spinner" /> : <Icon name="flask" className="h-4 w-4" />}
          {recordedSampleBusy ? 'Opening sample...' : 'View recorded sample'}
        </button>
      </details>
    </section>
  );
}

function motionIsReduced() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true;
  const preference = document.documentElement.dataset.motion;
  if (preference === 'full') return false;
  if (preference === 'reduced') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function useAnimatedPresence(visible, exitMs = 180) {
  const [mounted, setMounted] = useState(visible);
  const [phase, setPhase] = useState(visible ? 'entered' : 'exited');
  useEffect(() => {
    let frame = null;
    let timer = null;
    const schedule = window.requestAnimationFrame || ((callback) => window.setTimeout(callback, 0));
    const cancel = window.cancelAnimationFrame || window.clearTimeout;
    if (visible) {
      setMounted(true);
      if (motionIsReduced()) {
        setPhase('entered');
      } else {
        setPhase('entering');
        frame = schedule(() => setPhase('entered'));
      }
    } else if (mounted) {
      if (motionIsReduced()) {
        setPhase('exited');
        setMounted(false);
      } else {
        setPhase('exiting');
        timer = window.setTimeout(() => {
          setMounted(false);
          setPhase('exited');
        }, exitMs);
      }
    }
    return () => {
      if (frame != null) cancel(frame);
      if (timer != null) window.clearTimeout(timer);
    };
  }, [exitMs, mounted, visible]);
  return { mounted, phase };
}

function AnimatedCopy({ as: Tag = 'span', value, className = '' }) {
  const [current, setCurrent] = useState(value);
  const [phase, setPhase] = useState('entered');
  const latestRef = useRef(value);
  useEffect(() => {
    latestRef.current = value;
    if (value === current) return undefined;
    if (motionIsReduced()) {
      setCurrent(value);
      setPhase('entered');
      return undefined;
    }
    setPhase('exiting');
    const timer = window.setTimeout(() => {
      setCurrent(latestRef.current);
      setPhase('entering');
    }, 90);
    return () => window.clearTimeout(timer);
  }, [current, value]);

  useEffect(() => {
    if (phase !== 'entering') return undefined;
    const schedule = window.requestAnimationFrame || ((callback) => window.setTimeout(callback, 0));
    const cancel = window.cancelAnimationFrame || window.clearTimeout;
    const frame = schedule(() => setPhase('entered'));
    return () => cancel(frame);
  }, [current, phase]);

  return <Tag className={className} data-phase={phase}>{current}</Tag>;
}


function PageHeader({ mode, busy, onMode, onReset, judgeDemoAvailable }) {
  const options = [
    ...(judgeDemoAvailable ? [{
      value: 'demo',
      label: <span className="dna-source-tab-label"><Icon name="flask" className="h-5 w-5" /><span>Safe demo</span></span>,
      activeClass: 'text-white',
      thumbClass: 'dna-source-thumb',
      title: 'Use the synthetic judge-safe sample',
    }] : []),
    {
      value: 'live',
      label: <span className="dna-source-tab-label"><Icon name="radar" className="h-5 w-5" /><span>My network</span></span>,
      activeClass: 'text-white',
      thumbClass: 'dna-source-thumb',
      title: 'Investigate a device from this computer',
    },
  ];
  return (
    <div className="dna-page-header">
      <div className="dna-page-header-inner">
        <div className="dna-brand">
          <span className="dna-brand-icon"><Icon name="dna" className="h-6 w-6" /></span>
          <div>
            <div className="dna-brand-title"><h1>Device DNA</h1><span>Build Week</span></div>
            <p>Understand an unknown device in plain language</p>
          </div>
        </div>
        <div className="dna-header-actions">
          <div className="dna-source-tabs-wrap" role="group" aria-label="Investigation source">
            <SegmentedControl
              options={options}
              value={mode}
              onChange={onMode}
              disabled={busy}
              size="md"
              motionDuration={280}
              className="dna-source-tabs"
            />
          </div>
          <div className="dna-reset-slot" data-visible={mode === 'demo' ? 'true' : 'false'} aria-hidden={mode !== 'demo'}>
            <button
              type="button"
              className="dna-reset-button"
              disabled={busy || mode !== 'demo'}
              tabIndex={mode === 'demo' ? 0 : -1}
              onClick={onReset}
              title="Restart the demo"
            >
              <Icon name="reset" className="h-5 w-5" /><span>Restart demo</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function LegacyDeviceContext({ cases, activeCase, busy, onSelect }) {
  const activeId = activeCase?.id || '';
  const localName = activeCase?.localLabel || activeCase?.name || activeCase?.alias || 'Unknown device';
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(Math.max(0, cases.findIndex((item) => item?.id === activeId)));
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const typeaheadRef = useRef('');
  const typeaheadTimerRef = useRef(null);
  const menuPresence = useAnimatedPresence(open, 150);

  useEffect(() => {
    const index = Math.max(0, cases.findIndex((item) => item?.id === activeId));
    setHighlighted(index);
  }, [activeId, cases]);

  useEffect(() => {
    if (busy) setOpen(false);
  }, [busy]);

  useEffect(() => {
    if (!open || !menuPresence.mounted) return;
    const option = rootRef.current?.querySelector('#dna-device-option-' + highlighted);
    option?.scrollIntoView?.({ block: 'nearest' });
  }, [highlighted, menuPresence.mounted, open]);

  useEffect(() => {
    if (!menuPresence.mounted) return undefined;
    const closeOutside = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [menuPresence.mounted]);

  useEffect(() => () => {
    if (typeaheadTimerRef.current) window.clearTimeout(typeaheadTimerRef.current);
  }, []);

  const labelFor = useCallback((item, index) => (
    item?.localLabel || item?.name || item?.alias || ('Unknown device ' + (index + 1))
  ), []);

  const choose = useCallback((index) => {
    const item = cases[index];
    if (!item?.id || busy) return;
    setHighlighted(index);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
    if (item.id !== activeId) onSelect(item.id);
  }, [activeId, busy, cases, onSelect]);

  const move = useCallback((delta) => {
    if (cases.length === 0) return;
    setOpen(true);
    setHighlighted((current) => (current + delta + cases.length) % cases.length);
  }, [cases.length]);

  const handleKeyDown = (event) => {
    if (busy) return;
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setOpen(true);
      setHighlighted(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      setOpen(true);
      setHighlighted(Math.max(0, cases.length - 1));
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault();
      choose(highlighted);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (event.key.length === 1 && /\S/.test(event.key)) {
      typeaheadRef.current += event.key.toLowerCase();
      if (typeaheadTimerRef.current) window.clearTimeout(typeaheadTimerRef.current);
      typeaheadTimerRef.current = window.setTimeout(() => { typeaheadRef.current = ''; }, 650);
      const match = cases.findIndex((item, index) => labelFor(item, index).toLowerCase().startsWith(typeaheadRef.current));
      if (match >= 0) {
        setOpen(true);
        setHighlighted(match);
      }
    }
  };

  return (
    <section ref={rootRef} className="dna-device-context" aria-label="Selected device">
      <span className="dna-device-icon"><Icon name="device" className="h-6 w-6" /></span>
      <div className="dna-device-picker">
        <span>Looking at</span>
        {cases.length > 1 ? (
          <div className="dna-device-combobox">
            <button
              ref={triggerRef}
              type="button"
              role="combobox"
              aria-label="Device to investigate"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-controls="dna-device-options"
              aria-activedescendant={open ? ('dna-device-option-' + highlighted) : undefined}
              disabled={busy}
              className="dna-device-combobox-trigger"
              onClick={() => setOpen((current) => !current)}
              onKeyDown={handleKeyDown}
            >
              <strong>{localName}</strong>
              <Icon name="chevron" className="dna-device-chevron h-5 w-5" />
            </button>
            {menuPresence.mounted && (
              <div
                className="dna-device-menu"
                data-presence={menuPresence.phase}
                aria-hidden={!open}
                inert={!open ? '' : undefined}
              >
                <div id="dna-device-options" className="dna-device-listbox" role="listbox" aria-label="Devices">
                  {cases.map((item, index) => {
                    const selected = item?.id === activeId;
                    const focused = index === highlighted;
                    return (
                      <button
                        id={'dna-device-option-' + index}
                        key={item?.id || index}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        tabIndex={-1}
                        className={focused ? 'is-highlighted' : ''}
                        onMouseEnter={() => setHighlighted(index)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => choose(index)}
                      >
                        <span className="dna-device-option-icon"><Icon name="device" className="h-5 w-5" /></span>
                        <span><strong>{labelFor(item, index)}</strong><small>{selected ? 'Currently selected' : 'Choose this device'}</small></span>
                        {selected && <Icon name="check" className="dna-device-option-check h-5 w-5" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : <strong>{localName}</strong>}
      </div>
      <div className="dna-private-badge" title="Subnetlens withholds saved addresses, names and vault data from Codex">
        <Icon name="shield" className="h-4 w-4" /><span>Private by design</span>
      </div>
    </section>
  );
}

function DeviceContext({ cases, activeCase, busy, mode, onSelect }) {
  const activeId = activeCase?.id || '';
  const localName = activeCase?.localLabel || activeCase?.name || activeCase?.alias || 'Unknown device';
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlighted, setHighlighted] = useState(0);
  const [menuMetrics, setMenuMetrics] = useState({ placement: 'bottom', shiftX: 0, maxHeight: 320 });
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const searchRef = useRef(null);
  const menuPresence = useAnimatedPresence(open, 170);

  const indexedCases = useMemo(() => cases.map((item, originalIndex) => ({
    item,
    originalIndex,
    label: item?.localLabel || item?.name || item?.alias || (`Unknown device ${originalIndex + 1}`),
  })), [cases]);
  const normalizedQuery = query.trim().toLowerCase();
  const filteredCases = useMemo(() => indexedCases.filter(({ item, label }) => {
    if (!normalizedQuery) return true;
    return [
      label,
      item?.currentType,
      item?.localAddress,
    ].some((value) => displayText(value).toLowerCase().includes(normalizedQuery));
  }), [indexedCases, normalizedQuery]);

  useEffect(() => {
    if (busy) setOpen(false);
  }, [busy]);

  useEffect(() => {
    if (!open) return;
    const selectedIndex = filteredCases.findIndex(({ item }) => item?.id === activeId);
    setHighlighted(Math.max(0, selectedIndex));
    const frame = (window.requestAnimationFrame || window.setTimeout)(() => searchRef.current?.focus({ preventScroll: true }));
    return () => (window.cancelAnimationFrame || window.clearTimeout)(frame);
  }, [activeId, filteredCases, open]);

  useEffect(() => {
    if (!open || !menuPresence.mounted) return;
    const selected = filteredCases[highlighted];
    if (!selected) return;
    rootRef.current?.querySelector(`#dna-device-option-${selected.originalIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [filteredCases, highlighted, menuPresence.mounted, open]);

  useLayoutEffect(() => {
    if (!open || !menuPresence.mounted) return undefined;
    let frame = null;
    const update = () => {
      const trigger = triggerRef.current;
      const menu = menuRef.current;
      if (!trigger || !menu) return;
      const triggerRect = trigger.getBoundingClientRect();
      const menuRect = menu.getBoundingClientRect();
      const below = Math.max(0, window.innerHeight - triggerRect.bottom - 16);
      const above = Math.max(0, triggerRect.top - 16);
      const placement = below >= Math.min(360, menu.scrollHeight) || below >= above ? 'bottom' : 'top';
      const available = placement === 'bottom' ? below : above;
      let shiftX = 0;
      if (menuRect.right > window.innerWidth - 16) shiftX -= menuRect.right - (window.innerWidth - 16);
      if (menuRect.left + shiftX < 16) shiftX += 16 - (menuRect.left + shiftX);
      setMenuMetrics({
        placement,
        shiftX: Math.round(shiftX),
        maxHeight: Math.max(150, Math.min(390, available - 86)),
      });
    };
    const schedule = window.requestAnimationFrame || ((callback) => window.setTimeout(callback, 0));
    frame = schedule(update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      (window.cancelAnimationFrame || window.clearTimeout)(frame);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [menuPresence.mounted, open]);

  useEffect(() => {
    if (!menuPresence.mounted) return undefined;
    const closeOutside = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [menuPresence.mounted]);

  const choose = useCallback((filteredIndex) => {
    const selected = filteredCases[filteredIndex]?.item;
    if (!selected?.id || busy) return;
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus({ preventScroll: true });
    if (selected.id !== activeId) onSelect(selected.id);
  }, [activeId, busy, filteredCases, onSelect]);

  const move = useCallback((delta) => {
    if (!filteredCases.length) return;
    setHighlighted((current) => (current + delta + filteredCases.length) % filteredCases.length);
  }, [filteredCases.length]);

  const handlePickerKeyDown = (event) => {
    if (busy) return;
    if (!open && event.currentTarget === triggerRef.current && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      setQuery('');
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      setQuery('');
      triggerRef.current?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) setOpen(true);
      else move(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) setOpen(true);
      else move(-1);
      return;
    }
    if (event.key === 'Home' && open) {
      event.preventDefault();
      setHighlighted(0);
      return;
    }
    if (event.key === 'End' && open) {
      event.preventDefault();
      setHighlighted(Math.max(0, filteredCases.length - 1));
      return;
    }
    if (event.key === 'Enter' && open && filteredCases.length) {
      event.preventDefault();
      choose(highlighted);
    }
  };

  return (
    <section ref={rootRef} className="dna-device-context" aria-label="Selected device">
      <span className="dna-device-icon"><Icon name="device" className="h-6 w-6" /></span>
      <div className="dna-device-picker">
        <span>Looking at</span>
        {cases.length > 1 ? (
          <div className="dna-device-combobox">
            <button
              ref={triggerRef}
              type="button"
              aria-label="Device to investigate"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-controls="dna-device-options"
              disabled={busy}
              className="dna-device-combobox-trigger"
              onClick={() => {
                setOpen((current) => !current);
                if (open) setQuery('');
              }}
              onKeyDown={handlePickerKeyDown}
            >
              <strong>{localName}</strong>
              <Icon name="chevron" className="dna-device-chevron h-5 w-5" />
            </button>
            {menuPresence.mounted && (
              <div
                ref={menuRef}
                className="dna-device-menu"
                data-placement={menuMetrics.placement}
                data-presence={menuPresence.phase}
                aria-hidden={!open}
                inert={!open ? '' : undefined}
                style={{
                  '--dna-menu-shift-x': `${menuMetrics.shiftX}px`,
                  '--dna-menu-max-height': `${menuMetrics.maxHeight}px`,
                }}
              >
                <div className="dna-device-search-row">
                  <Icon name="radar" className="h-5 w-5" />
                  <input
                    ref={searchRef}
                    type="search"
                    role="combobox"
                    value={query}
                    aria-label="Search devices"
                    aria-autocomplete="list"
                    aria-expanded={open}
                    aria-controls="dna-device-options"
                    aria-activedescendant={open && filteredCases[highlighted] ? `dna-device-option-${filteredCases[highlighted].originalIndex}` : undefined}
                    placeholder="Search name, type, or local address"
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setHighlighted(0);
                    }}
                    onKeyDown={handlePickerKeyDown}
                  />
                  <span aria-live="polite">{filteredCases.length} of {cases.length}</span>
                </div>
                <div id="dna-device-options" className="dna-device-listbox" role="listbox" aria-label="Devices">
                  {filteredCases.map(({ item, originalIndex, label }, filteredIndex) => {
                    const selected = item?.id === activeId;
                    const focused = filteredIndex === highlighted;
                    const type = normalizedIdentity(item?.currentType, 'Unknown type');
                    const localAddress = displayText(item?.localAddress).trim();
                    return (
                      <button
                        id={`dna-device-option-${originalIndex}`}
                        key={item?.id || originalIndex}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        tabIndex={-1}
                        className={focused ? 'is-highlighted' : ''}
                        onMouseEnter={() => setHighlighted(filteredIndex)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => choose(filteredIndex)}
                      >
                        <span className="dna-device-option-icon"><Icon name="device" className="h-5 w-5" /></span>
                        <span>
                          <strong>{label}</strong>
                          <small><span>{type}{localAddress ? ` · ${localAddress}` : ''}</span><em>Local only</em></small>
                        </span>
                        {selected && <Icon name="check" className="dna-device-option-check h-5 w-5" />}
                      </button>
                    );
                  })}
                  {filteredCases.length === 0 && (
                    <div className="dna-device-no-results" role="status">
                      <strong>No devices match</strong>
                      <span>Try a different name, type, or address.</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : <strong>{localName}</strong>}
      </div>
      <div className="dna-context-badges">
        {mode === 'demo' && (
          <div className="dna-synthetic-badge" title="This fixture is synthetic and never sends packets to your network">
            <Icon name="flask" className="h-4 w-4" /><span>Synthetic sample · no network traffic</span>
          </div>
        )}
        <div className="dna-private-badge" title="Subnetlens minimizes evidence before it reaches your chosen AI connection">
          <Icon name="shield" className="h-4 w-4" /><span>Minimized before AI</span>
        </div>
      </div>
    </section>
  );
}

function EmptyLiveState({ onOpenDevices }) {
  return (
    <section className="dna-empty-state">
      <span><Icon name="device" className="h-7 w-7" /></span>
      <h2>Choose a device from your network</h2>
      <p>Open Devices, select the unknown device, then choose <strong>Identify this device</strong>.</p>
      <button type="button" className="dna-empty-primary" onClick={onOpenDevices}>
        <Icon name="device" className="h-5 w-5" />Open Devices
      </button>
    </section>
  );
}


function HeroIntro({ status, busy, onSafeSample }) {
  return (
    <article className="dna-message-row is-assistant dna-welcome-turn">
      <AssistantAvatar />
      <div className="dna-message-column">
        <div className="dna-message-meta"><strong>Device DNA</strong><span>Ready to help</span></div>
        <div className="dna-assistant-bubble dna-welcome-bubble">
          <p className="dna-eyebrow">AI-assisted device identification</p>
          <h2>What would you like to know?</h2>
          <p className="dna-hero-copy">Ask naturally about this device. I will use the evidence already on this computer and ask before running any additional check.</p>
          <div className="dna-welcome-actions">
            <button type="button" className="dna-safe-sample-button" disabled={busy} onClick={onSafeSample}>
              {busy ? <span className="dna-spinner" /> : <Icon name="flask" className="h-5 w-5" />}
              {busy ? 'Starting the sample...' : 'Try the safe sample'}
            </button>
            <span>No real network traffic in the sample</span>
          </div>
        </div>
      </div>
    </article>
  );
}

function ProgressSteps({ phase }) {
  const normalized = String(phase || 'starting').toLowerCase();
  const activeIndex = /report|complet/.test(normalized) ? 3 : /approval|prob|check/.test(normalized) ? 2 : /read|inspect|analy|hypoth/.test(normalized) ? 1 : 0;
  const labels = ['Connect', 'Review evidence', 'Compare', 'Answer'];
  return (
    <ol className="dna-progress-steps" aria-label="Investigation progress">
      {labels.map((label, step) => (
        <li
          key={label}
          className={step < activeIndex ? 'is-complete' : step === activeIndex ? 'is-current' : ''}
          aria-current={step === activeIndex ? 'step' : undefined}
        >
          <span aria-hidden="true" /><em>{label}</em>
        </li>
      ))}
    </ol>
  );
}

function WorkingTurn({ turn, onCancel, cancelling, approvalWaiting = false, activity = null }) {
  const phase = approvalWaiting ? 'approval' : turn.phase;
  const message = approvalWaiting ? 'Waiting for your permission...' : (turn.message || 'Investigating this device...');
  return (
    <article className="dna-message-row is-assistant dna-live-message" aria-busy="true">
      <AssistantAvatar state="working" />
      <div className="dna-message-column">
        <div className="dna-message-meta"><strong>Device DNA</strong><span>Investigating</span></div>
        <div className="dna-assistant-turn is-working">
          <div className="dna-working-top">
            <div className="dna-working-copy">
              <p className="dna-eyebrow">Working on your question</p>
              <div className="dna-working-headline">
                <AnimatedCopy as="h3" value={message} className="dna-phase-copy" />
                <span className="dna-thinking-dots" aria-hidden="true"><i /><i /><i /></span>
              </div>
            </div>
            <button type="button" className="dna-cancel-button" onClick={() => onCancel(turn)} disabled={cancelling || !turn.runId}>
              <Icon name="stop" className="h-5 w-5" />{cancelling ? 'Stopping...' : 'Cancel'}
            </button>
          </div>
          <ProgressSteps phase={phase} />
          <p className="dna-working-footnote" aria-hidden="true"><span />Evidence-led and permission-gated</p>
          {turn.answer && <p className="dna-streaming-answer" aria-live="off">{turn.answer}</p>}
          {activity}
        </div>
      </div>
    </article>
  );
}

function evidenceReasons(activeCase, report) {
  const evidenceById = new Map(asArray(activeCase?.evidence).map((item) => [item?.id, item]));
  return asArray(report?.evidenceIds)
    .map((id) => evidenceById.get(id))
    .filter(Boolean)
    .map((item) => displayText(firstValue(item, ['summary', 'description', 'title', 'label'], '')).trim())
    .filter(Boolean)
    .slice(0, 3);
}

function reportChangeConditions(report) {
  return asArray(firstValue(report, ['changeConditions', 'wouldChange', 'whatWouldChange', 'uncertaintyFactors'], []))
    .map((item) => displayText(
      typeof item === 'object'
        ? firstValue(item, ['condition', 'summary', 'description', 'label', 'title'], '')
        : item,
    ).trim())
    .filter(Boolean)
    .slice(0, 3);
}

function reportContradictions(report) {
  return asArray(firstValue(report, ['contradictions', 'conflicts', 'limitations'], []))
    .map((item) => displayText(
      typeof item === 'object'
        ? firstValue(item, ['summary', 'description', 'condition', 'label', 'title'], '')
        : item,
    ).trim())
    .filter(Boolean)
    .slice(0, 6);
}

function evidenceGeneKind(item) {
  const text = [
    item?.type,
    item?.source,
    item?.title,
    item?.label,
    item?.name,
  ].map((value) => displayText(value).toLowerCase()).join(' ');
  if (/vendor|manufacturer|oui/.test(text)) return { label: 'Manufacturer', icon: 'server' };
  if (/platform|operating|\bos\b/.test(text)) return { label: 'Platform', icon: 'brain' };
  if (/probe|approved|check/.test(text)) return { label: 'Approved check', icon: 'shield' };
  if (/service|port|tls|http|ssh|snmp|mdns|ssdp/.test(text)) return { label: 'Service surface', icon: 'radar' };
  if (/type|class|category|device/.test(text)) return { label: 'Device signal', icon: 'device' };
  return { label: 'Recorded signal', icon: 'spark' };
}

function evidenceGenes(activeCase, report) {
  const citedIds = new Set(asArray(report?.evidenceIds).map((id) => displayText(id)));
  return asArray(activeCase?.evidence)
    .filter((item) => item && typeof item === 'object')
    .map((item, index) => {
      const kind = evidenceGeneKind(item);
      const id = displayText(item?.id, `evidence-${index + 1}`);
      return {
        id,
        title: displayText(firstValue(item, ['title', 'label', 'name', 'type'], `Recorded signal ${index + 1}`)),
        detail: displayText(firstValue(item, ['summary', 'description', 'result', 'value', 'detail'], 'Recorded by Subnetlens on this computer.')),
        source: displayText(firstValue(item, ['source', 'provenance'], kind.label)),
        kind: kind.label,
        icon: kind.icon,
        cited: citedIds.has(id),
      };
    })
    .sort((left, right) => Number(right.cited) - Number(left.cited))
    .slice(0, 6);
}

function EvidenceFingerprint({ activeCase, report, working = false }) {
  const titleId = useId();
  const provenanceId = useId();
  const genes = useMemo(() => evidenceGenes(activeCase, report), [activeCase, report]);
  const [selectedId, setSelectedId] = useState(genes[0]?.id || '');
  const selected = genes.find((gene) => gene.id === selectedId) || genes[0] || null;
  const identity = normalizedIdentity(firstValue(report, ['identity', 'deviceType', 'classification', 'title'], ''), '');
  const resolved = Boolean(report && identity);

  useEffect(() => {
    if (!genes.some((gene) => gene.id === selectedId)) setSelectedId(genes[0]?.id || '');
  }, [genes, selectedId]);

  if (!genes.length) return null;
  return (
    <section className="dna-fingerprint" data-resolved={resolved ? 'true' : 'false'} data-working={working ? 'true' : 'false'} aria-labelledby={titleId}>
      <div className="dna-fingerprint-head">
        <div>
          <p className="dna-eyebrow">Evidence fingerprint</p>
          <h4 id={titleId}>{resolved ? 'Why this answer fits' : 'Recorded signals coming into focus'}</h4>
        </div>
        <span className="dna-fingerprint-status"><i />{resolved ? 'Resolved from recorded evidence' : 'Comparing recorded evidence'}</span>
      </div>
      <div className="dna-fingerprint-stage">
        <div className="dna-fingerprint-core" aria-hidden="true">
          <span className="dna-fingerprint-ring is-one" />
          <span className="dna-fingerprint-ring is-two" />
          <span className="dna-fingerprint-mark"><Icon name={resolved ? 'check' : 'dna'} className="h-7 w-7" /></span>
          <strong>{resolved ? identity : 'Device DNA'}</strong>
          <small>{resolved ? `${genes.filter((gene) => gene.cited).length} cited signal${genes.filter((gene) => gene.cited).length === 1 ? '' : 's'}` : `${genes.length} signal${genes.length === 1 ? '' : 's'} recorded`}</small>
        </div>
        <div className="dna-fingerprint-genes" aria-label="Recorded evidence genes">
          {genes.map((gene, index) => (
            <button
              key={gene.id}
              type="button"
              className={selected?.id === gene.id ? 'is-selected' : ''}
              data-cited={gene.cited ? 'true' : 'false'}
              aria-pressed={selected?.id === gene.id}
              aria-controls={provenanceId}
              onClick={() => setSelectedId(gene.id)}
              style={{ '--dna-gene-index': index }}
            >
              <span><Icon name={gene.icon} className="h-4 w-4" /></span>
              <span><small>{gene.kind}</small><strong>{gene.title}</strong></span>
              {gene.cited && <Icon name="check" className="dna-gene-check h-4 w-4" />}
            </button>
          ))}
        </div>
      </div>
      {selected && (
        <div id={provenanceId} className="dna-fingerprint-provenance" role="region" aria-live="polite">
          <span><Icon name="info" className="h-5 w-5" /></span>
          <div>
            <strong>{selected.title}</strong>
            <p>{selected.detail}</p>
            <small>Source: {selected.source} · {selected.cited ? 'Cited by the validated report' : 'Recorded but not cited by the final report'}</small>
          </div>
        </div>
      )}
    </section>
  );
}

function EvidenceReceipt({ workspace, activeCase, report, decisions = [], recordedArtifact = null }) {
  const titleId = useId();
  const genes = evidenceGenes(activeCase, report);
  const cited = genes.filter((gene) => gene.cited);
  const hypotheses = asArray(activeCase?.hypotheses);
  const probes = asArray(activeCase?.probes);
  const contradictions = reportContradictions(report);
  const changeConditions = reportChangeConditions(report);
  const { blocked } = privacyLists(workspace?.privacy || {});
  const identity = normalizedIdentity(firstValue(report, ['identity', 'deviceType'], ''), 'Unresolved');
  const confidence = Number(firstValue(report, ['confidence'], Number.NaN));
  const uniqueDecisions = decisions.filter((decision, index, entries) => (
    entries.findIndex((candidate) => candidate.id === decision.id) === index
  ));
  const approvedDecisions = uniqueDecisions.filter((item) => item.status === 'approved' && item.kind !== 'system');

  return (
    <section className="dna-evidence-receipt" aria-labelledby={titleId}>
      <div className="dna-evidence-receipt-head">
        <span><Icon name="report" className="h-5 w-5" /></span>
        <div><p className="dna-eyebrow">Verifiable answer</p><h4 id={titleId}>Evidence receipt</h4></div>
        <span className="dna-receipt-seal"><Icon name="check" className="h-4 w-4" />Locally validated</span>
      </div>
      <div className="dna-evidence-receipt-grid">
        <article>
          <span><Icon name="radar" className="h-5 w-5" /></span>
          <div><small>Observed</small><strong>{cited.length} cited signal{cited.length === 1 ? '' : 's'}</strong><p>{cited.map((gene) => gene.title).join(' · ') || 'No evidence IDs were cited.'}</p></div>
        </article>
        <article>
          <span><Icon name="brain" className="h-5 w-5" /></span>
          <div><small>Inferred</small><strong>{identity}{Number.isFinite(confidence) ? ` · ${Math.round(confidence)}%` : ''}</strong><p>{hypotheses.length} recorded alternative{hypotheses.length === 1 ? '' : 's'} compared.</p></div>
        </article>
        <article>
          <span><Icon name="shield" className="h-5 w-5" /></span>
          <div><small>User approved</small><strong>{approvedDecisions.length} decision{approvedDecisions.length === 1 ? '' : 's'}</strong><p>{probes.filter((probe) => probe?.status === 'completed').length} completed local check result{probes.filter((probe) => probe?.status === 'completed').length === 1 ? '' : 's'} recorded separately.</p></div>
        </article>
        <article>
          <span><Icon name="lock" className="h-5 w-5" /></span>
          <div><small>Not shared</small><strong>Raw identity stayed local</strong><p>{blocked.slice(0, 3).join(' · ') || 'Addresses, names, and credentials'}</p></div>
        </article>
      </div>
      {uniqueDecisions.length > 0 && (
        <div className="dna-decision-ledger">
          <h5>{uniqueDecisions.some((decision) => decision.kind === 'system') ? 'Recorded activity' : 'Permission ledger'}</h5>
          <ol>{uniqueDecisions.map((decision) => (
            <li key={decision.id} data-status={decision.status}>
              <Icon name={decision.status === 'approved' ? 'check' : decision.status === 'denied' ? 'x' : 'shield'} className="h-4 w-4" />
              <span>
                <strong>{decision.title}</strong>
                <small>{decision.kind === 'system'
                  ? `${decision.detail || friendlyName(decision.status, 'Recorded')} · system outcome`
                  : `${friendlyName(decision.status, 'Requested')} · user decision`}</small>
              </span>
            </li>
          ))}</ol>
        </div>
      )}
      <div className="dna-evidence-receipt-notes">
        <div>
          <h5><Icon name="warning" className="h-4 w-4" />What does not fit</h5>
          {contradictions.length ? <ul>{contradictions.map((item, index) => <li key={item + index}>{item}</li>)}</ul> : <p>No contradictions were recorded in the validated report.</p>}
        </div>
        <div>
          <h5><Icon name="brain" className="h-4 w-4" />What could change the answer</h5>
          {changeConditions.length ? <ul>{changeConditions.map((item, index) => <li key={item + index}>{item}</li>)}</ul> : <p>No change conditions were recorded.</p>}
        </div>
      </div>
      {recordedArtifact?.recorded && (
        <div className="dna-recorded-integrity">
          <Icon name="flask" className="h-5 w-5" />
          <div>
            <strong>Recorded synthetic replay · no live run</strong>
            <p>{displayText(recordedArtifact?.privacyReceipt?.statement, 'This replay does not inspect the current network or start Codex.')}</p>
            {recordedArtifact?.integrity?.digest && <code>{recordedArtifact.integrity.algorithm || 'SHA-256'} · {recordedArtifact.integrity.digest}</code>}
          </div>
        </div>
      )}
    </section>
  );
}

function ResultTurn({ turn, activeCase, activity = null, receipt = null, onForgetRule = null, forgettingRule = false }) {
  const caseSnapshot = turn.caseSnapshot || activeCase || {};
  const report = turn.reportSnapshot || reportFromResult(turn.result) || caseSnapshot?.report || {};
  const identity = friendlyName(firstValue(report, ['identity', 'deviceType', 'classification', 'title'], ''));
  const confidenceValue = firstValue(report, ['confidence', 'score', 'probability'], null);
  const rawConfidence = confidenceValue == null ? Number.NaN : Number(confidenceValue);
  const confidence = Number.isFinite(rawConfidence) ? Math.max(0, Math.min(100, Math.round(rawConfidence))) : null;
  const rawAnswer = displayText(turn.answer).trim();
  const summary = displayText(firstValue(report, ['summary', 'conclusion', 'analysis', 'description'], 'The validated report did not include a summary.'));
  const reasons = evidenceReasons(caseSnapshot, report);
  const contradictions = reportContradictions(report);
  const changeConditions = reportChangeConditions(report);
  const recordedNextSteps = turn.recordedSample
    ? asArray(report?.nextSteps).map((item) => displayText(item).trim()).filter(Boolean).slice(0, 3)
    : [];
  const hasSeparateAnswer = rawAnswer && rawAnswer !== summary;
  return (
    <article className="dna-message-row is-assistant dna-complete-message">
      <AssistantAvatar state="complete" />
      <div className="dna-message-column">
        <div className="dna-message-meta"><strong>Device DNA</strong><span>Answer ready</span></div>
        <div className="dna-result-card" role="group" aria-label="Device DNA result">
          <div className="dna-result-top">
            <span className="dna-result-icon"><Icon name="check" className="h-6 w-6" /></span>
            <div className="min-w-0"><p className="dna-eyebrow">Investigation complete</p><h3>{identity ? 'Most likely: ' + identity : "Here's what Device DNA found"}</h3></div>
            {confidence != null && <div className="dna-confidence-label"><strong>{confidenceLabel(confidence / 100)}</strong><span>{confidence}%</span></div>}
          </div>
          <EvidenceFingerprint activeCase={caseSnapshot} report={report} />
          <p className="dna-result-summary">{summary}</p>
          {hasSeparateAnswer && (
            <AnimatedDisclosure className="dna-result-explanation" summary={<span>More from the AI</span>}>
              <p>{rawAnswer}</p>
            </AnimatedDisclosure>
          )}
          {reasons.length > 0 && <div className="dna-result-section"><h4>What supports this</h4><ul>{reasons.map((reason, index) => <li key={reason + '-' + index}><Icon name="check" className="h-5 w-5" />{reason}</li>)}</ul></div>}
          {contradictions.length > 0 && <div className="dna-result-section is-contradictions"><h4>What does not fit</h4><ul>{contradictions.map((item, index) => <li key={item + '-' + index}><Icon name="warning" className="h-5 w-5" />{item}</li>)}</ul></div>}
          {changeConditions.length > 0 && <div className="dna-result-section is-change-conditions"><h4>What would change this answer?</h4><ul>{changeConditions.map((condition, index) => <li key={condition + '-' + index}><Icon name="brain" className="h-5 w-5" />{condition}</li>)}</ul></div>}
          {recordedNextSteps.length > 0 && <div className="dna-result-section is-recorded-next-steps"><h4>Recorded sample next steps</h4><ul>{recordedNextSteps.map((item, index) => <li key={item + '-' + index}><Icon name="arrow" className="h-5 w-5" />{item}</li>)}</ul></div>}
          {caseSnapshot?.installedRule && (
            <div className="dna-remembered-note">
              <Icon name="shield" className="h-5 w-5" />
              <div>
                <strong>Provisional identity remembered locally</strong>
                <span>
                  Future local matches do not need AI
                  {caseSnapshot.installedRule.reviewAfter ? ` · review after ${new Date(caseSnapshot.installedRule.reviewAfter).toLocaleDateString()}` : ''}.
                </span>
              </div>
              {onForgetRule && caseSnapshot.installedRule.id && (
                <button type="button" disabled={forgettingRule} onClick={() => onForgetRule(caseSnapshot.installedRule.id)}>
                  {forgettingRule ? <span className="dna-spinner" /> : <Icon name="reset" className="h-4 w-4" />}
                  {forgettingRule ? 'Forgetting...' : 'Forget identity'}
                </button>
              )}
            </div>
          )}
          {activity}
          {receipt}
        </div>
      </div>
    </article>
  );
}

function currentReport(turns, activeCase) {
  const completed = [...turns].reverse().find((turn) => turn.status === 'complete');
  return reportFromResult(completed?.result) || completed?.reportSnapshot || activeCase?.report || null;
}

function InvestigationJourney({ turns, activeCase, pendingApproval, collapsed = false }) {
  const working = [...turns].reverse().find((turn) => ['starting', 'working', 'cancelling'].includes(turn.status));
  const report = currentReport(turns, activeCase);
  if (!working && !report) return null;

  const evidenceCount = asArray(activeCase?.evidence).length;
  const hypotheses = asArray(activeCase?.hypotheses).slice(0, 3);
  const conclusion = friendlyName(firstValue(report, ['identity', 'deviceType', 'classification', 'title'], ''));
  const content = (
    <>
      <div className="dna-journey-head">
        <div><p className="dna-eyebrow">Investigation activity</p><h3 id="dna-journey-title">{working ? 'What Device DNA is comparing' : 'How the evidence fits together'}</h3></div>
        {working && <span className="dna-journey-live"><i />Live</span>}
      </div>
      <ol className="dna-journey-steps">
        <li className={evidenceCount > 0 ? 'is-complete' : 'is-waiting'} aria-current={working && evidenceCount === 0 ? 'step' : undefined}>
          <span><Icon name="radar" className="h-5 w-5" /></span>
          <div><small>1. Evidence</small><strong>{evidenceCount} recorded observation{evidenceCount === 1 ? '' : 's'}</strong></div>
        </li>
        <li className={hypotheses.length > 0 ? (working ? 'is-current' : 'is-complete') : 'is-waiting'} aria-current={working && hypotheses.length > 0 ? 'step' : undefined}>
          <span><Icon name="brain" className="h-5 w-5" /></span>
          <div>
            <small>2. Possibilities</small>
            <strong>{hypotheses.length > 0 ? hypotheses.length + ' possible match' + (hypotheses.length === 1 ? '' : 'es') + ' recorded' : 'Waiting for recorded matches'}</strong>
          </div>
        </li>
        <li className={conclusion ? 'is-complete' : pendingApproval ? 'is-current' : 'is-waiting'} aria-current={pendingApproval ? 'step' : undefined}>
          <span><Icon name={pendingApproval ? 'shield' : 'report'} className="h-5 w-5" /></span>
          <div><small>3. Result</small><strong>{conclusion || (pendingApproval ? 'Waiting for your permission' : 'No conclusion recorded yet')}</strong></div>
        </li>
      </ol>
      {working && <EvidenceFingerprint activeCase={activeCase} report={report} working />}
    </>
  );
  if (collapsed && !working) {
    return (
      <AnimatedDisclosure
        className="dna-inline-disclosure dna-investigation-disclosure"
        summary={<span><Icon name="radar" className="h-5 w-5" />See the investigation path</span>}
      >
        <div className="dna-inline-disclosure-body">{content}</div>
      </AnimatedDisclosure>
    );
  }
  return <section className="dna-journey" aria-labelledby="dna-journey-title">{content}</section>;
}

function PrivacyReceipt({ workspace, activeCase, pendingApproval, hasInvestigation }) {
  const { blocked } = privacyLists(workspace?.privacy || {});
  const probes = asArray(activeCase?.probes);
  const completedChecks = probes.filter((probe) => probe?.status === 'completed').length;
  const unsuccessfulChecks = probes.filter((probe) => ['failed', 'cancelled', 'denied'].includes(String(probe?.status || '').toLowerCase())).length;
  const sharedCheckResults = probes.filter((probe) => probe?.status === 'completed' && probe?.evidenceId).length;
  const installedRule = Boolean(activeCase?.installedRule);
  const pendingKind = String(pendingApproval?.kind || pendingApproval?.type || '').toLowerCase();
  const sharedItems = hasInvestigation
    ? [
      'Your question and recent conversation',
      'Opaque alias and minimized observations',
      ...(sharedCheckResults > 0
        ? [sharedCheckResults + ' approved check result' + (sharedCheckResults === 1 ? '' : 's')]
        : []),
    ]
    : [];
  const sharedText = sharedItems.length > 0 ? sharedItems.join(' - ') : 'Nothing until you start';
  const localText = blocked.slice(0, 2).join(' - ') || 'Addresses, names, and credentials';
  const actionItems = [];
  if (completedChecks > 0) {
    actionItems.push(completedChecks + ' completed approved local check' + (completedChecks === 1 ? '' : 's'));
  }
  if (unsuccessfulChecks > 0) actionItems.push(unsuccessfulChecks + ' unsuccessful local check' + (unsuccessfulChecks === 1 ? '' : 's'));
  if (installedRule) actionItems.push('A locally approved rule is installed');
  if (pendingApproval) {
    actionItems.push(pendingKind === 'rule-install'
      ? 'Waiting for your rule install choice'
      : 'Waiting for your local check choice');
  }
  const actionText = actionItems.join(' - ') || 'No extra local action approved';
  return (
    <AnimatedDisclosure
      className="dna-privacy-receipt"
      role="region"
      ariaLabel="Privacy receipt"
      summary={<span className="dna-privacy-receipt-head"><Icon name="shield" className="h-5 w-5" /><span><strong>Privacy receipt</strong><small>Addresses, names, and credentials stayed on this PC</small></span></span>}
    >
      <div className="dna-privacy-receipt-body">
        <dl>
          <div><dt>Shared with AI</dt><dd>{sharedText}</dd></div>
          <div><dt>Kept on this PC</dt><dd>{localText}</dd></div>
          <div><dt>Approved local action</dt><dd>{actionText}</dd></div>
        </dl>
      </div>
    </AnimatedDisclosure>
  );
}

function StoppedTurn({ turn, onReuse }) {
  const isError = turn.status === 'error';
  return (
    <article className="dna-message-row is-assistant">
      <AssistantAvatar state={isError ? 'error' : 'idle'} />
      <div className="dna-message-column">
        <div className="dna-message-meta"><strong>Device DNA</strong><span>{isError ? 'Needs attention' : 'Stopped'}</span></div>
        <div className={'dna-turn-notice ' + (isError ? 'is-error' : '')} role="group" aria-label={isError ? 'Investigation error' : 'Investigation stopped'}>
          <span><Icon name={isError ? 'warning' : 'stop'} className="h-5 w-5" /></span>
          <div><strong>{isError ? 'The investigation did not finish' : 'Investigation stopped'}</strong><p>{isError ? turn.error : 'Nothing else will run unless you start again.'}</p></div>
          <button type="button" onClick={() => onReuse(turn.user)}>Use this question again</button>
        </div>
      </div>
    </article>
  );
}

function ApprovalCard({ approval, busy, onResolve, receipt = null, onCancel = null }) {
  const titleId = useId();
  const descriptionId = useId();
  const denyRef = useRef(null);
  const returnFocusRef = useRef(null);
  const requestId = approval?.requestId || approval?.id;
  const type = String(approval?.kind || approval?.type || approval?.action || 'check').toLowerCase();
  const isRule = type.includes('rule') || type.includes('install');
  const rawDescription = displayText(firstValue(approval, ['description', 'detail', 'reason', 'summary', 'purpose'], ''));
  const description = rawDescription
    ? rawDescription.replace(/\bCodex\b/gi, 'Device DNA').replace(/\bprobes?\b/gi, 'quick check').replace(/\barmed\b/gi, 'selected')
    : isRule ? 'Device DNA found a reliable pattern and would like to remember this identity on this computer.' : 'Device DNA needs one more read-only check to give you a more reliable answer.';
  const scope = displayText(firstValue(approval, ['scope', 'target', 'command', 'details'], 'This action applies only to the selected device.'));
  const resolving = busy === 'approval:' + requestId;

  useEffect(() => {
    returnFocusRef.current = document.activeElement;
    denyRef.current?.focus({ preventScroll: true });
    return () => {
      const previous = returnFocusRef.current;
      if (previous && previous !== document.body && document.contains(previous) && !previous.disabled) previous.focus({ preventScroll: true });
    };
  }, [requestId]);
  if (!approval) return null;
  return (
    <article className="dna-message-row is-assistant dna-permission-message">
      <AssistantAvatar state="permission" />
      <div className="dna-message-column">
        <div className="dna-message-meta"><strong>Device DNA</strong><span>Permission needed</span></div>
        <section className="dna-approval-card" role="region" aria-labelledby={titleId} aria-describedby={descriptionId}>
          <div className="dna-approval-heading">
            <span className="dna-approval-icon"><Icon name={isRule ? 'dna' : 'shield'} className="h-6 w-6" /></span>
            <div className="dna-approval-copy">
              <p className="dna-eyebrow">Your permission is needed</p>
              <h3 id={titleId}>{isRule ? 'Remember this as a provisional identity?' : 'Allow one quick local check?'}</h3>
            </div>
          </div>
          <p id={descriptionId} className="dna-approval-description">{description}</p>
          <div className="dna-approval-privacy"><Icon name="lock" className="h-5 w-5" />No credentials are used or shared with the AI.</div>
          <AnimatedDisclosure className="dna-approval-details" summary={<span>What exactly will happen?</span>}><p>{scope}</p></AnimatedDisclosure>
          <div className="dna-approval-actions">
            <button ref={denyRef} type="button" className="dna-deny-button" disabled={resolving || !requestId} onClick={() => onResolve(requestId, false)}>Not now</button>
            <button type="button" className="dna-allow-button" disabled={resolving || !requestId} onClick={() => onResolve(requestId, true)}>
              {resolving ? <span className="dna-spinner" /> : <Icon name="check" className="h-5 w-5" />}{isRule ? 'Remember provisionally' : 'Allow once'}
            </button>
            {onCancel && (
              <button type="button" className="dna-stop-investigation" disabled={resolving} onClick={onCancel}>
                <Icon name="stop" className="h-5 w-5" />Stop investigation
              </button>
            )}
          </div>
          {receipt}
        </section>
      </div>
    </article>
  );
}

function ChatHeader({ activeCase, codexStatus, recordedSample, onExitRecordedSample, onRefresh, onSwitch, refreshing }) {
  const deviceName = activeCase?.localLabel || activeCase?.name || activeCase?.alias || 'selected device';
  return (
    <div className="dna-chat-shell-header">
      <AssistantAvatar />
      <div>
        <h2>Chat with Device DNA</h2>
        <p>Ask a question about {deviceName}</p>
      </div>
      {recordedSample ? (
        <div className="dna-recorded-header">
          <span className="dna-recorded-chip"><Icon name="flask" className="h-4 w-4" />Recorded · offline replay</span>
          <button type="button" onClick={onExitRecordedSample}><Icon name="reset" className="h-4 w-4" />Back to setup</button>
        </div>
      ) : (
        <div className="dna-chat-connection">
          <span className="dna-chat-online"><i />{codexStatus?.provider === 'openai-api' ? 'OpenAI API' : 'Codex'} connected - raw device identifiers remain on this PC{modelLabel(codexStatus) ? ' - ' + modelLabel(codexStatus) : ''}</span>
          <button type="button" disabled={refreshing || codexStatus?.canSwitch === false} onClick={onRefresh}><Icon name="reset" className="h-4 w-4" />{refreshing ? 'Refreshing...' : 'Refresh'}</button>
          <button type="button" disabled={refreshing || codexStatus?.canSwitch === false} onClick={onSwitch}>Switch</button>
        </div>
      )}
    </div>
  );
}


function assistantStageFor(turn, pendingApproval, latest) {
  if (latest && pendingApproval) return 'permission';
  if (turn.status === 'complete') return 'result';
  if (turn.status === 'error' || turn.status === 'cancelled') return 'stopped';
  return 'working';
}

function AssistantStageTransition({
  turn,
  activeCase,
  pendingApproval,
  latest,
  busy,
  onCancel,
  onReuse,
  onApproval,
  activity,
  receipt,
  onStageEntered,
  onForgetRule,
  forgettingRule,
}) {
  const derivedStage = assistantStageFor(turn, pendingApproval, latest);
  const latestStageRef = useRef(derivedStage);
  const approvalSnapshotRef = useRef(pendingApproval);
  const hostRef = useRef(null);
  const previousHeightRef = useRef(null);
  const animationRef = useRef(null);
  const [displayStage, setDisplayStage] = useState(derivedStage);
  const [phase, setPhase] = useState(motionIsReduced() ? 'entered' : 'entering');

  latestStageRef.current = derivedStage;
  if (pendingApproval) approvalSnapshotRef.current = pendingApproval;

  useEffect(() => {
    if (derivedStage === displayStage) return undefined;
    if (motionIsReduced()) {
      setDisplayStage(derivedStage);
      setPhase('entered');
      return undefined;
    }
    previousHeightRef.current = hostRef.current?.getBoundingClientRect().height || null;
    setPhase('exiting');
    const timer = window.setTimeout(() => {
      setDisplayStage(latestStageRef.current);
      setPhase('entering');
    }, 170);
    return () => window.clearTimeout(timer);
  }, [derivedStage, displayStage]);

  useEffect(() => {
    if (phase !== 'entering') return undefined;
    const schedule = window.requestAnimationFrame || ((callback) => window.setTimeout(callback, 0));
    const cancel = window.cancelAnimationFrame || window.clearTimeout;
    const frame = schedule(() => setPhase('entered'));
    return () => cancel(frame);
  }, [displayStage, phase]);

  useLayoutEffect(() => {
    const node = hostRef.current;
    const from = previousHeightRef.current;
    previousHeightRef.current = null;
    if (!node || !from || motionIsReduced() || typeof node.animate !== 'function') return undefined;
    const to = node.scrollHeight;
    if (!to || Math.abs(to - from) < 4) return undefined;
    animationRef.current?.cancel?.();
    node.style.overflow = 'clip';
    const animation = node.animate(
      [{ height: from + 'px' }, { height: to + 'px' }],
      { duration: 310, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    );
    animationRef.current = animation;
    const finish = () => {
      if (animationRef.current === animation) animationRef.current = null;
      node.style.overflow = '';
    };
    animation.addEventListener?.('finish', finish, { once: true });
    animation.addEventListener?.('cancel', finish, { once: true });
    return () => {
      animation.cancel?.();
      finish();
    };
  }, [displayStage]);

  useEffect(() => {
    if (phase === 'entered') onStageEntered?.(turn.key, displayStage, hostRef.current);
  }, [displayStage, onStageEntered, phase, turn.key]);

  let content = null;
  if (displayStage === 'permission') {
    content = (
      <ApprovalCard
        approval={approvalSnapshotRef.current}
        busy={busy}
        onResolve={onApproval}
        onCancel={() => onCancel(turn)}
      />
    );
  } else if (displayStage === 'result') {
    content = <ResultTurn turn={turn} activeCase={activeCase} activity={activity} receipt={receipt} onForgetRule={onForgetRule} forgettingRule={forgettingRule} />;
  } else if (displayStage === 'stopped') {
    content = <StoppedTurn turn={turn} onReuse={onReuse} />;
  } else {
    content = (
      <WorkingTurn
        turn={turn}
        onCancel={onCancel}
        cancelling={turn.status === 'cancelling'}
        activity={activity}
      />
    );
  }

  return (
    <div
      ref={hostRef}
      className="dna-assistant-stage"
      data-stage={displayStage}
      data-phase={phase}
      aria-busy={displayStage === 'working' ? 'true' : undefined}
    >
      {content}
    </div>
  );
}

function ConversationTurn({
  turn,
  turns,
  index,
  activeCase,
  pendingApproval,
  busy,
  onCancel,
  onReuse,
  onApproval,
  workspace,
  onStageEntered,
  onForgetRule,
  forgettingRule,
}) {
  const latest = index === turns.length - 1;
  const [assistantReady, setAssistantReady] = useState(false);

  useEffect(() => {
    const delay = motionIsReduced() ? 0 : 260;
    const timer = window.setTimeout(() => setAssistantReady(true), delay);
    return () => window.clearTimeout(timer);
  }, [turn.key]);

  const activity = latest
    ? <InvestigationJourney turns={turns} activeCase={activeCase} pendingApproval={pendingApproval} collapsed={turn.status === 'complete'} />
    : null;
  const caseSnapshot = turn.caseSnapshot || activeCase;
  const report = turn.reportSnapshot || reportFromResult(turn.result) || caseSnapshot?.report || null;
  const receipt = turn.status === 'complete' && report
    ? (
      <EvidenceReceipt
        workspace={{ ...(workspace || {}), privacy: turn.privacySnapshot || workspace?.privacy || {} }}
        activeCase={caseSnapshot}
        report={report}
        decisions={asArray(turn.decisions)}
        recordedArtifact={turn.recordedArtifact || null}
      />
    )
    : (
      <PrivacyReceipt
        workspace={workspace || {}}
        activeCase={activeCase}
        pendingApproval={latest ? pendingApproval : null}
        hasInvestigation={Boolean(turn.runId)}
      />
    );

  return (
    <div className="dna-conversation-turn" data-turn-key={turn.key}>
      <article className="dna-message-row is-user">
        <div className="dna-message-column">
          <div className="dna-message-meta"><strong>You</strong><span>Your question</span></div>
          <div className="dna-user-turn"><p>{turn.user}</p></div>
        </div>
        <span className="dna-user-avatar" aria-hidden="true">You</span>
      </article>
      {assistantReady && (
        <AssistantStageTransition
          turn={turn}
          activeCase={activeCase}
          pendingApproval={pendingApproval}
          latest={latest}
          busy={busy}
          onCancel={onCancel}
          onReuse={onReuse}
          onApproval={onApproval}
          activity={activity}
          receipt={receipt}
          onStageEntered={onStageEntered}
          onForgetRule={onForgetRule}
          forgettingRule={forgettingRule}
        />
      )}
    </div>
  );
}

function Conversation({ turns, activeCase, pendingApproval, busy, onCancel, onReuse, onApproval, onForgetRule, codexStatus, onSafeSample, workspace }) {
  const feedRef = useRef(null);
  const lastTurn = turns[turns.length - 1];
  const previousTurnKeyRef = useRef('');
  const showHero = turns.length === 0 && !activeCase?.report && !pendingApproval;
  const heroPresence = useAnimatedPresence(showHero, 240);

  const scrollToPosition = useCallback((node, top) => {
    const reduced = motionIsReduced();
    if (typeof node.scrollTo === 'function') {
      node.scrollTo({ top: Math.max(0, top), behavior: reduced ? 'auto' : 'smooth' });
    } else {
      node.scrollTop = Math.max(0, top);
    }
  }, []);

  useEffect(() => {
    const node = feedRef.current;
    if (!node || !lastTurn?.key || previousTurnKeyRef.current === lastTurn.key) return undefined;
    previousTurnKeyRef.current = lastTurn.key;
    const schedule = window.requestAnimationFrame || ((callback) => window.setTimeout(callback, 0));
    const cancel = window.cancelAnimationFrame || window.clearTimeout;
    const frame = schedule(() => {
      const wrapper = Array.from(node.querySelectorAll('.dna-conversation-turn'))
        .find((item) => item.dataset.turnKey === lastTurn.key);
      const userMessage = wrapper?.querySelector('.dna-message-row.is-user');
      if (!userMessage) return;
      const feedRect = node.getBoundingClientRect();
      const userRect = userMessage.getBoundingClientRect();
      const top = node.scrollTop + userRect.top - feedRect.top - 12;
      scrollToPosition(node, top);
    });
    return () => cancel(frame);
  }, [lastTurn?.key, scrollToPosition]);

  const handleStageEntered = useCallback((turnKey, stage, target) => {
    const node = feedRef.current;
    if (!node || !target) return;
    const wrapper = Array.from(node.querySelectorAll('.dna-conversation-turn'))
      .find((item) => item.dataset.turnKey === turnKey);
    const userMessage = wrapper?.querySelector('.dna-message-row.is-user');
    const feedRect = node.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const userRect = userMessage?.getBoundingClientRect();
    let delta = 0;

    if (stage === 'working') {
      const previewBottom = Math.min(targetRect.bottom, targetRect.top + 220);
      if (previewBottom > feedRect.bottom - 14) delta = previewBottom - feedRect.bottom + 14;
      if (userRect) {
        const keepUserVisible = Math.max(0, userRect.top - feedRect.top - 12);
        delta = Math.min(delta, keepUserVisible);
      }
    } else if (targetRect.top < feedRect.top + 8 || targetRect.top > feedRect.bottom - 110) {
      delta = targetRect.top - feedRect.top - 10;
    }

    if (Math.abs(delta) > 3) scrollToPosition(node, node.scrollTop + delta);
  }, [scrollToPosition]);

  const hasActiveTurn = turns.some((turn) => ['starting', 'working', 'cancelling'].includes(turn.status));
  const canRestartSample = !hasActiveTurn && !pendingApproval && (turns.length > 0 || Boolean(activeCase?.report));
  const hasInvestigation = turns.some((turn) => Boolean(turn.runId)) || Boolean(activeCase?.report);
  const privacyReceipt = <PrivacyReceipt workspace={workspace || {}} activeCase={activeCase} pendingApproval={pendingApproval} hasInvestigation={hasInvestigation} />;
  const announcement = pendingApproval
    ? 'Device DNA needs your permission for one local check.'
    : lastTurn?.status === 'complete'
      ? 'Device DNA answer ready.'
      : lastTurn?.status === 'error'
        ? 'The Device DNA investigation needs attention.'
        : lastTurn?.status === 'cancelled'
          ? 'Device DNA investigation stopped.'
          : hasActiveTurn
            ? (lastTurn?.message || 'Device DNA is investigating.')
            : '';

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
      <section ref={feedRef} className="dna-conversation" role="log" aria-label="Investigation conversation" aria-live="off">
        {heroPresence.mounted && (
          <div
            className="dna-hero-presence"
            data-presence={heroPresence.phase}
            aria-hidden={!showHero}
            inert={!showHero ? '' : undefined}
          >
            <div className="dna-hero-presence-inner">
              <HeroIntro status={codexStatus} busy={busy === 'safe-sample'} onSafeSample={onSafeSample} />
            </div>
          </div>
        )}
        {turns.map((turn, index) => (
          <ConversationTurn
            key={turn.key}
            turn={turn}
            turns={turns}
            index={index}
            activeCase={activeCase}
            pendingApproval={pendingApproval}
            busy={busy}
            onCancel={onCancel}
            onReuse={onReuse}
            onApproval={onApproval}
            workspace={workspace || {}}
            onStageEntered={handleStageEntered}
            onForgetRule={onForgetRule}
            forgettingRule={busy === 'forget-rule'}
          />
        ))}
        {turns.length === 0 && activeCase?.report && (
          <ResultTurn
            turn={{ key: 'existing-result', status: 'complete', user: '', answer: '', result: activeCase.report, caseSnapshot: activeCase }}
            activeCase={activeCase}
            activity={<InvestigationJourney turns={turns} activeCase={activeCase} pendingApproval={pendingApproval} collapsed />}
            receipt={<EvidenceReceipt workspace={workspace || {}} activeCase={activeCase} report={activeCase.report} decisions={[]} />}
            onForgetRule={onForgetRule}
            forgettingRule={busy === 'forget-rule'}
          />
        )}
        {turns.length === 0 && pendingApproval && (
          <div className="dna-standalone-stage" data-phase="entered">
            <ApprovalCard approval={pendingApproval} busy={busy} onResolve={onApproval} receipt={privacyReceipt} />
          </div>
        )}
        {canRestartSample && (
          <div className="dna-repeat-sample">
            <button type="button" className="dna-safe-sample-button" disabled={busy === 'safe-sample'} onClick={onSafeSample}>
              {busy === 'safe-sample' ? <span className="dna-spinner" /> : <Icon name="flask" className="h-5 w-5" />}
              {busy === 'safe-sample' ? 'Resetting the sample...' : 'Try the safe sample again'}
            </button>
            <small>Restarts only the synthetic demo.</small>
          </div>
        )}
        <div className="dna-chat-end" aria-hidden="true" />
      </section>
    </>
  );
}

function PromptComposer({ value, onChange, onSend, onQuickPrompt, disabled, working, checking }) {
  const textareaRef = useRef(null);
  const frameRef = useRef(null);
  const [typeFilling, setTypeFilling] = useState(false);
  const canSend = !disabled && !working && !typeFilling && value.trim().length > 0;

  const cancelTypeFill = useCallback(() => {
    if (frameRef.current != null) {
      const cancel = window.cancelAnimationFrame || window.clearTimeout;
      cancel(frameRef.current);
      frameRef.current = null;
    }
    setTypeFilling(false);
  }, []);

  const resize = useCallback(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = Math.min(160, Math.max(64, node.scrollHeight)) + 'px';
  }, []);

  useEffect(() => resize(), [resize, value]);
  useEffect(() => () => cancelTypeFill(), [cancelTypeFill]);
  useEffect(() => {
    if (disabled || working) cancelTypeFill();
  }, [cancelTypeFill, disabled, working]);

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing) {
      event.preventDefault();
      if (canSend) onSend();
    }
  };

  const handleChange = (event) => {
    cancelTypeFill();
    onChange(event.target.value);
  };

  const handleQuickPrompt = (message) => {
    cancelTypeFill();
    textareaRef.current?.focus({ preventScroll: true });
    if (motionIsReduced()) {
      onQuickPrompt(message);
      return;
    }

    onQuickPrompt('');
    setTypeFilling(true);
    const schedule = window.requestAnimationFrame || ((callback) => window.setTimeout(() => callback(Date.now()), 16));
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const duration = Math.min(520, Math.max(280, message.length * 8));

    const reveal = (timestamp) => {
      const elapsed = Math.max(0, timestamp - startedAt);
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 2);
      const count = Math.max(1, Math.min(message.length, Math.round(message.length * eased)));
      onQuickPrompt(message.slice(0, count));
      if (progress < 1) {
        frameRef.current = schedule(reveal);
      } else {
        frameRef.current = null;
        setTypeFilling(false);
      }
    };

    frameRef.current = schedule(reveal);
  };

  return (
    <form className="dna-composer" aria-labelledby="dna-composer-label" onSubmit={(event) => { event.preventDefault(); if (canSend) onSend(); }}>
      <label id="dna-composer-label" className="sr-only" htmlFor="dna-question">Ask Device DNA</label>
      <span id="dna-composer-help" className="sr-only">Press Enter to send or Shift+Enter for a new line.</span>
      <div className={'dna-compose-box ' + (typeFilling ? 'is-typefilling' : '')}>
        <textarea
          ref={textareaRef}
          id="dna-question"
          value={value}
          maxLength={1200}
          disabled={disabled || working}
          data-typefilling={typeFilling ? 'true' : 'false'}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          aria-describedby="dna-composer-help"
          placeholder="Ask what this device is, whether it looks safe, or why it is on your network..."
        />
        <button type="submit" className="dna-send-button" disabled={!canSend} aria-label="Send question to Device DNA">
          {checking ? <span className="dna-spinner" /> : <Icon name="send" className="h-5 w-5" />}<span>{checking ? 'Starting...' : typeFilling ? 'Writing...' : 'Send'}</span>
        </button>
      </div>
      <div className="dna-composer-footer">
        <div className="dna-quick-prompts" aria-label="Suggested questions">{QUICK_PROMPTS.map((prompt) => <button key={prompt.id} type="button" disabled={disabled || working} onClick={() => handleQuickPrompt(prompt.message)}>{prompt.label}</button>)}</div>
        <p><Icon name="lock" className="h-4 w-4" />Saved addresses and vault data stay on this PC. Do not paste secrets here.</p>
      </div>
    </form>
  );
}

export default function DeviceDnaExperience() {
  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [question, setQuestion] = useState('');
  const [codexStatus, setCodexStatus] = useState({ ready: false, state: 'checking', message: '' });
  const [statusChecking, setStatusChecking] = useState(true);
  const [turns, setTurns] = useState([]);
  const [recordedSample, setRecordedSample] = useState(null);
  const [workspacePhase, setWorkspacePhase] = useState('entered');
  const mountedRef = useRef(true);
  const [connectionSetupOpen, setConnectionSetupOpen] = useState(false);
  const refreshTimerRef = useRef(null);
  const pendingEventsRef = useRef(new Map());
  const knownRunsRef = useRef(new Set());
  const workspaceRef = useRef(null);
  const codexStartupRetriesRef = useRef(0);

  const applyWorkspace = useCallback((result) => {
    const candidate = result?.workspace || result;
    if (candidate && typeof candidate === 'object' && ('cases' in candidate || 'activeCase' in candidate || 'mode' in candidate || 'enabled' in candidate)) {
      workspaceRef.current = candidate;
      setWorkspace(candidate);
      return true;
    }
    return false;
  }, []);

  const refresh = useCallback(async ({ quiet = false } = {}) => {
    const api = window.electronAPI;
    if (!api?.deviceDnaGetWorkspace) {
      setError('The local Device DNA service is unavailable in this build.');
      setLoading(false);
      return null;
    }
    if (!quiet) setLoading(true);
    try {
      const result = await api.deviceDnaGetWorkspace();
      if (!mountedRef.current) return null;
      if (!applyWorkspace(result)) {
        workspaceRef.current = result || {};
        setWorkspace(result || {});
      }
      setError('');
      return result;
    } catch (cause) {
      if (mountedRef.current) setError(friendlyError(cause, 'Could not load Device DNA.'));
      return null;
    } finally {
      if (mountedRef.current && !quiet) setLoading(false);
    }
  }, [applyWorkspace]);

  const applyConnectionState = useCallback((result) => {
    const state = result && typeof result === 'object' ? result : {};
    setCodexStatus({
      ...state,
      ready: state.ready === true,
      state: state.state || (state.ready ? 'ready' : 'unavailable'),
      message: state.message || '',
    });
    return state;
  }, []);

  const checkCodex = useCallback(async () => {
    setStatusChecking(true);
    try {
      const fn = window.electronAPI?.deviceDnaAiGetState || (() => window.electronAPI?.deviceDnaCodexStatus?.(false));
      if (typeof fn !== 'function') throw new Error('This build does not include the AI investigator.');
      const result = await fn();
      if (mountedRef.current) applyConnectionState(result);
    } catch (cause) {
      if (mountedRef.current) applyConnectionState({ ready: false, state: 'unavailable', message: friendlyError(cause, 'Could not load AI connection settings.') });
    } finally {
      if (mountedRef.current) setStatusChecking(false);
    }
  }, [applyConnectionState]);

  useEffect(() => {
    if (codexStatus.ready || codexStatus.state !== 'connection_failed') {
      codexStartupRetriesRef.current = 0;
      return undefined;
    }
    if (statusChecking || codexStartupRetriesRef.current >= CODEX_STARTUP_RETRY_LIMIT) return undefined;
    codexStartupRetriesRef.current += 1;
    const timer = setTimeout(() => {
      if (mountedRef.current) checkCodex();
    }, CODEX_STARTUP_RETRY_MS);
    return () => clearTimeout(timer);
  }, [checkCodex, codexStatus.ready, codexStatus.state, statusChecking]);

  useEffect(() => {
    const recheckAfterCompanion = () => {
      if (!codexStatus.ready && !statusChecking) checkCodex(true);
    };
    window.addEventListener('focus', recheckAfterCompanion);
    return () => window.removeEventListener('focus', recheckAfterCompanion);
  }, [checkCodex, codexStatus.ready, statusChecking]);

  const runConnectionAction = useCallback(async (busyKey, method, args = []) => {
    const fn = window.electronAPI?.[method];
    if (typeof fn !== 'function') {
      setError('That AI connection action is unavailable.');
      return null;
    }
    setBusy(busyKey);
    setStatusChecking(true);
    setError('');
    try {
      const result = await fn(...args);
      if (!mountedRef.current) return result;
      const state = applyConnectionState(result);
      setConnectionSetupOpen(state.ready !== true);
      return state;
    } catch (cause) {
      if (mountedRef.current) setError(friendlyError(cause, 'The AI connection could not be changed.'));
      return null;
    } finally {
      if (mountedRef.current) {
        setBusy('');
        setStatusChecking(false);
      }
    }
  }, [applyConnectionState]);

  const handleProviderConnect = useCallback((provider, apiKey) => (
    runConnectionAction('ai:connect', 'deviceDnaAiConnect', [provider, apiKey])
  ), [runConnectionAction]);
  const handleProviderRefresh = useCallback(() => (
    runConnectionAction('ai:refresh', 'deviceDnaAiRefresh')
  ), [runConnectionAction]);
  const handleProviderDisconnect = useCallback(() => (
    runConnectionAction('ai:disconnect', 'deviceDnaAiDisconnect')
  ), [runConnectionAction]);
  const handleClearSavedKey = useCallback(() => (
    runConnectionAction('ai:clear-key', 'deviceDnaAiClearSavedKey')
  ), [runConnectionAction]);

  const applyCodexEvent = useCallback((event) => {
    const runId = event?.runId;
    if (!runId) return;
    const enrichedEvent = String(event?.type || '').toLowerCase() === 'complete'
      ? {
        ...event,
        reportSnapshot: event?.reportSnapshot || workspaceRef.current?.activeCase?.report || null,
        caseSnapshot: event?.caseSnapshot || (workspaceRef.current?.activeCase
          ? JSON.parse(JSON.stringify(workspaceRef.current.activeCase))
          : null),
        privacySnapshot: event?.privacySnapshot || (workspaceRef.current?.privacy
          ? JSON.parse(JSON.stringify(workspaceRef.current.privacy))
          : null),
      }
      : event;
    if (!knownRunsRef.current.has(runId)) {
      const queued = pendingEventsRef.current.get(runId) || [];
      queued.push(enrichedEvent);
      pendingEventsRef.current.set(runId, queued.slice(-30));
      return;
    }
    setTurns((current) => current.map((turn) => (turn.runId === runId ? reduceTurnEvent(turn, enrichedEvent) : turn)));
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    refresh();
    checkCodex();
    const api = window.electronAPI;
    const workspaceCleanup = api?.onDeviceDnaEvent?.((event) => {
      if (event?.workspace && applyWorkspace(event.workspace)) return;
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => refresh({ quiet: true }), 40);
    });
    const codexCleanup = (api?.onDeviceDnaAiEvent || api?.onDeviceDnaCodexEvent)?.(applyCodexEvent);
    const connectionCleanup = api?.onDeviceDnaAiState?.((state) => {
      if (mountedRef.current) applyConnectionState(state);
    });
    return () => {
      mountedRef.current = false;
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      if (typeof workspaceCleanup === 'function') workspaceCleanup();
      if (typeof codexCleanup === 'function') codexCleanup();
      if (typeof connectionCleanup === 'function') connectionCleanup();
    };
  }, [applyCodexEvent, applyConnectionState, applyWorkspace, checkCodex, refresh]);

  const runWorkspaceAction = useCallback(async (busyKey, method, args = []) => {
    const fn = window.electronAPI?.[method];
    if (typeof fn !== 'function') {
      setError('That Device DNA action is unavailable.');
      return null;
    }
    setBusy(busyKey);
    setError('');
    try {
      const result = await fn(...args);
      if (!applyWorkspace(result)) await refresh({ quiet: true });
      return result;
    } catch (cause) {
      setError(friendlyError(cause, 'The Device DNA action failed.'));
      return null;
    } finally {
      if (mountedRef.current) setBusy('');
    }
  }, [applyWorkspace, refresh]);


  const revealWorkspace = useCallback(() => {
    if (motionIsReduced()) {
      setWorkspacePhase('entered');
      return;
    }
    setWorkspacePhase('entering');
    const schedule = window.requestAnimationFrame || ((callback) => window.setTimeout(callback, 0));
    schedule(() => schedule(() => {
      if (mountedRef.current) setWorkspacePhase('entered');
    }));
  }, []);

  const runWorkspaceTransitionAction = useCallback(async (busyKey, method, args = []) => {
    const fn = window.electronAPI?.[method];
    if (typeof fn !== 'function') {
      setError('That Device DNA action is unavailable.');
      return null;
    }
    setBusy(busyKey);
    setError('');
    setWorkspacePhase('exiting');
    const transitionDelay = new Promise((resolve) => window.setTimeout(resolve, motionIsReduced() ? 0 : 170));
    try {
      const [result] = await Promise.all([fn(...args), transitionDelay]);
      if (!mountedRef.current) return null;
      if (!applyWorkspace(result)) await refresh({ quiet: true });
      setTurns([]);
      setRecordedSample(null);
      setQuestion('');
      return result;
    } catch (cause) {
      setError(friendlyError(cause, 'The Device DNA action failed.'));
      return null;
    } finally {
      if (mountedRef.current) {
        setBusy('');
        revealWorkspace();
      }
    }
  }, [applyWorkspace, refresh, revealWorkspace]);

  const cases = asArray(workspace?.cases);
  const activeCase = workspace?.activeCase || cases.find((item) => item?.active) || cases[0] || null;
  const recordedCase = recordedSample ? turns.find((turn) => turn.recordedSample)?.caseSnapshot || null : null;
  const displayCase = recordedCase || activeCase;
  const pendingApproval = workspace?.pendingApproval || activeCase?.pendingApproval || null;
  const mode = workspace?.mode === 'live' ? 'live' : 'demo';
  const activeRun = [...turns].reverse().find((turn) => ['starting', 'working', 'cancelling'].includes(turn.status));
  const investigationBusy = Boolean(activeRun) || busy === 'send';
  const interactionBusy = investigationBusy || Boolean(pendingApproval) || Boolean(busy);

  useEffect(() => {
    const requestId = pendingApproval?.requestId || pendingApproval?.id;
    if (!requestId) return;
    setTurns((current) => {
      const index = current.findLastIndex
        ? current.findLastIndex((turn) => ['starting', 'working', 'cancelling'].includes(turn.status))
        : [...current].map((turn, turnIndex) => ({ turn, turnIndex })).reverse().find(({ turn }) => ['starting', 'working', 'cancelling'].includes(turn.status))?.turnIndex ?? -1;
      if (index < 0) return current;
      const turn = current[index];
      if (asArray(turn.decisions).some((decision) => decision.id === requestId)) return current;
      const decision = {
        id: requestId,
        kind: displayText(pendingApproval?.kind || pendingApproval?.type || 'local-check'),
        title: displayText(firstValue(pendingApproval, ['title', 'description', 'detail'], 'Local permission request')),
        status: 'requested',
      };
      const next = [...current];
      next[index] = { ...turn, decisions: [...asArray(turn.decisions), decision] };
      return next;
    });
  }, [pendingApproval]);


  const handleMode = useCallback((nextMode) => {
    if (nextMode === mode || interactionBusy) return;
    runWorkspaceTransitionAction('mode:' + nextMode, 'deviceDnaSetMode', [nextMode]);
  }, [interactionBusy, mode, runWorkspaceTransitionAction]);

  const handleReset = useCallback(() => {
    if (interactionBusy) return;
    runWorkspaceTransitionAction('reset', 'deviceDnaResetDemo');
  }, [interactionBusy, runWorkspaceTransitionAction]);

  const handleSelect = useCallback((caseId) => {
    if (!caseId || interactionBusy) return;
    runWorkspaceTransitionAction('select:' + caseId, 'deviceDnaSelectCase', [caseId]);
  }, [interactionBusy, runWorkspaceTransitionAction]);

  const sendQuestion = useCallback(async (message, selectedCaseId = activeCase?.id) => {
    const cleanMessage = String(message || '').trim();
    if (!cleanMessage || !selectedCaseId || investigationBusy || pendingApproval) return;
    if (!codexStatus.ready) {
      setError(codexStatus.message || 'The AI investigator is not ready.');
      return;
    }
    const fn = window.electronAPI?.deviceDnaAiSend || window.electronAPI?.deviceDnaCodexSend;
    if (typeof fn !== 'function') {
      setCodexStatus({ ready: false, state: 'unavailable', message: 'This build does not include the AI investigator.' });
      return;
    }
    const key = `turn-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setBusy('send');
    setError('');
    setTurns((current) => [...current, {
      key,
      runId: null,
      user: cleanMessage,
      status: 'starting',
      phase: 'starting',
      message: PHASE_MESSAGES.starting,
      answer: '',
      result: null,
      error: '',
      decisions: [],
      sourceMode: workspaceRef.current?.mode || mode,
      privacySnapshot: workspaceRef.current?.privacy ? JSON.parse(JSON.stringify(workspaceRef.current.privacy)) : null,
    }]);
    setQuestion('');
    try {
      const result = await fn(selectedCaseId, cleanMessage);
      const runId = result?.runId;
      if (!runId) throw new Error('The AI investigator did not return a run identifier.');
      knownRunsRef.current.add(runId);
      const queued = pendingEventsRef.current.get(runId) || [];
      pendingEventsRef.current.delete(runId);
      setTurns((current) => current.map((turn) => turn.key !== key ? turn : queued.reduce((next, event) => reduceTurnEvent(next, event), { ...turn, runId, status: 'working' })));
    } catch (cause) {
      setTurns((current) => current.map((turn) => turn.key === key ? { ...turn, status: 'error', error: friendlyError(cause, 'The investigation could not be started.') } : turn));
    } finally {
      if (mountedRef.current) setBusy('');
    }
  }, [activeCase?.id, codexStatus.message, codexStatus.ready, investigationBusy, mode, pendingApproval]);


  const handleSend = useCallback(() => sendQuestion(question), [question, sendQuestion]);
  const handleQuickPrompt = useCallback((message) => setQuestion(message), []);

  const handleCompanionAction = useCallback(async (method, busyKey, fallback) => {
    const fn = window.electronAPI?.[method];
    if (typeof fn !== 'function') {
      setError(fallback);
      return;
    }
    setBusy(busyKey);
    setError('');
    try {
      const result = await fn();
      if (result?.success === false || result?.ok === false) {
        throw new Error(result?.error || result?.message || fallback);
      }
    } catch (cause) {
      setError(friendlyError(cause, fallback));
    } finally {
      if (mountedRef.current) setBusy('');
    }
  }, []);


  const handleSafeSample = useCallback(async () => {
    if (!codexStatus.ready || interactionBusy) return;
    setTurns([]);
    setRecordedSample(null);

    if (mode !== 'demo') {
      const modeResult = await runWorkspaceAction('safe-sample', 'deviceDnaSetMode', ['demo']);
      if (!modeResult) return;
    }

    const resetResult = await runWorkspaceAction('safe-sample', 'deviceDnaResetDemo');
    if (!resetResult) return;
    const candidate = resetResult?.workspace || resetResult;
    const candidateCases = asArray(candidate?.cases);
    const sampleCaseId = candidate?.activeCase?.id || candidateCases.find((item) => item?.active)?.id || candidateCases[0]?.id;
    if (!sampleCaseId) {
      setError('The safe sample could not be loaded. Restart the demo and try again.');
      return;
    }
    await sendQuestion(QUICK_PROMPTS[0].message, sampleCaseId);
  }, [codexStatus.ready, interactionBusy, mode, runWorkspaceAction, sendQuestion]);

  const handleRecordedSample = useCallback(async () => {
    const fn = window.electronAPI?.deviceDnaGetVerifiedSample;
    if (typeof fn !== 'function' || busy) {
      setError('This build does not include the verified sample result.');
      return;
    }
    setBusy('recorded-sample');
    setError('');
    try {
      const sample = await fn();
      if (!sample?.recorded || sample?.live !== false || sample?.networkTraffic !== false || !sample?.report) {
        throw new Error('The recorded sample could not be verified.');
      }
      const caseSnapshot = {
        id: `recorded:${sample.version || 'sample'}`,
        alias: 'recorded-synthetic-device',
        source: 'recorded',
        localLabel: displayText(sample.label, 'Recorded synthetic device'),
        currentType: sample.report.deviceType || 'unknown',
        evidence: asArray(sample.evidence),
        hypotheses: [],
        probes: asArray(sample.evidence)
          .filter((item) => item?.source === 'recorded-approved-check')
          .map((item, index) => ({
            id: item.id || 'recorded-check-' + (index + 1),
            title: displayText(item.title, 'Recorded local check ' + (index + 1)),
            status: 'completed',
            recorded: true,
          })),
        report: sample.report,
      };
      const decisions = asArray(sample.decisionLedger).map((entry, index) => {
        const event = displayText(entry?.event);
        const outcome = displayText(entry?.outcome);
        const userApproved = /permission|approval|consent/i.test(event) && /approved/i.test(outcome);
        return {
          id: `recorded-decision-${index + 1}`,
          title: friendlyName(event, `Recorded event ${index + 1}`),
          status: userApproved ? 'approved' : 'recorded',
          kind: userApproved ? 'permission' : 'system',
          detail: friendlyName(outcome, 'Recorded'),
          recorded: true,
        };
      });
      setRecordedSample(sample);
      setTurns([{
        key: `recorded-${sample.version || Date.now()}`,
        runId: null,
        user: 'Show me the verified sample result.',
        status: 'complete',
        phase: 'complete',
        message: 'Recorded sample ready',
        answer: '',
        result: { report: sample.report },
        reportSnapshot: sample.report,
        caseSnapshot,
        privacySnapshot: workspaceRef.current?.privacy || null,
        decisions,
        recordedSample: true,
        recordedArtifact: sample,
      }]);
    } catch (cause) {
      setError(friendlyError(cause, 'The recorded sample could not be opened.'));
    } finally {
      if (mountedRef.current) setBusy('');
    }
  }, [busy]);

  const handleExitRecordedSample = useCallback(() => {
    setRecordedSample(null);
    setTurns([]);
    checkCodex(true);
  }, [checkCodex]);


  const handleCancel = useCallback(async (turn) => {
    if (!turn?.runId || turn.status === 'cancelling') return;
    const fn = window.electronAPI?.deviceDnaAiCancel || window.electronAPI?.deviceDnaCodexCancel;
    if (typeof fn !== 'function') {
      setTurns((current) => current.map((item) => item.key === turn.key ? { ...item, status: 'error', error: 'Cancel is unavailable in this build.' } : item));
      return;
    }
    setTurns((current) => current.map((item) => item.key === turn.key ? { ...item, status: 'cancelling', phase: 'cancelling', message: PHASE_MESSAGES.cancelling } : item));
    try {
      const result = await fn(turn.runId);
      if (result?.cancelled === false) {
        setTurns((current) => current.map((item) => item.key === turn.key && item.status === 'cancelling' ? { ...item, status: 'working', phase: 'finalizing', message: 'Finishing the current answer?' } : item));
        return;
      }
      setTurns((current) => current.map((item) => item.key === turn.key && item.status === 'cancelling' ? { ...item, message: 'Finishing secure cleanup...' } : item));
    } catch (cause) {
      setTurns((current) => current.map((item) => item.key === turn.key ? { ...item, status: 'error', error: friendlyError(cause, 'Could not stop the investigation.') } : item));
    }
  }, []);

  const handleReuse = useCallback((message) => setQuestion(message || QUICK_PROMPTS[0].message), []);
  const handleApproval = useCallback((requestId, approved) => {
    setTurns((current) => current.map((turn) => {
      if (!asArray(turn.decisions).some((decision) => decision.id === requestId)) return turn;
      return {
        ...turn,
        decisions: asArray(turn.decisions).map((decision) => (
          decision.id === requestId
            ? { ...decision, status: approved ? 'approved' : 'denied' }
            : decision
        )),
      };
    }));
    return runWorkspaceAction(`approval:${requestId}`, 'deviceDnaResolveApproval', [requestId, approved]);
  }, [runWorkspaceAction]);
  const handleForgetRule = useCallback(async (ruleId) => {
    if (!ruleId) return;
    const result = await runWorkspaceAction('forget-rule', 'deviceDnaForgetRule', [ruleId]);
    if (!result) return;
    setTurns((current) => current.map((turn) => {
      if (turn.caseSnapshot?.installedRule?.id !== ruleId) return turn;
      return {
        ...turn,
        caseSnapshot: { ...turn.caseSnapshot, installedRule: null },
      };
    }));
  }, [runWorkspaceAction]);
  const handleOpenDevices = useCallback(() => {
    window.dispatchEvent(new CustomEvent('navigate-to-devices'));
  }, []);

  if (loading && !workspace) return <LoadingWorkspace />;
  const showConnectionSetup = (!codexStatus.ready || statusChecking || connectionSetupOpen) && !recordedSample;
  return (
    <div className="dna-page" data-testid="device-dna-page">
      <div className="dna-background dna-background-one" aria-hidden="true" />
      <div className="dna-background dna-background-two" aria-hidden="true" />
      <PageHeader mode={mode} busy={interactionBusy} onMode={handleMode} onReset={handleReset} judgeDemoAvailable={isJudgeDemoAvailable()} />
      <main className="dna-page-scroll">
        <div className="dna-content">
          {error && <div className="dna-page-error" role="alert"><Icon name="warning" className="h-5 w-5" /><span>{error}</span><button type="button" onClick={() => { setError(''); refresh(); }}>Retry</button></div>}
          <div className="dna-workspace-stage" data-phase={workspacePhase}>
          {workspace?.enabled === false ? (
            <section className="dna-empty-state"><span><Icon name="warning" className="h-7 w-7" /></span><h2>Device DNA is unavailable</h2><p>Launch the custom Build Week edition to use its private AI investigator.</p></section>
          ) : mode === 'live' && !displayCase ? <EmptyLiveState onOpenDevices={handleOpenDevices} /> : displayCase ? (
            <>

              {!showConnectionSetup && <DeviceContext cases={recordedCase ? [recordedCase] : cases} activeCase={displayCase} busy={interactionBusy} mode={recordedCase ? 'demo' : mode} onSelect={handleSelect} />}
              {showConnectionSetup ? (
                <ConnectionSetup
                  status={codexStatus}
                  checking={statusChecking}
                  actionBusy={busy.startsWith('ai:') || busy.startsWith('codex:') ? busy : ''}
                  onConnect={handleProviderConnect}
                  onInstall={() => handleCompanionAction('deviceDnaInstallCodex', 'codex:install', 'Could not open the official Codex download page.')}
                  onOpen={() => handleCompanionAction('deviceDnaOpenCodex', 'codex:open', 'Could not open Codex on this computer.')}
                  onRefresh={handleProviderRefresh}
                  onCancel={codexStatus.ready ? () => setConnectionSetupOpen(false) : null}
                  onDisconnect={handleProviderDisconnect}
                  onClearKey={handleClearSavedKey}
                  recordedSampleBusy={busy === 'recorded-sample'}
                  onRecordedSample={handleRecordedSample}
                />
              ) : (
                <>
                  <section className="dna-chat-shell" aria-label="Device DNA chat">
                    <ChatHeader activeCase={displayCase} codexStatus={codexStatus} recordedSample={recordedSample} onExitRecordedSample={handleExitRecordedSample} onRefresh={handleProviderRefresh} onSwitch={() => setConnectionSetupOpen(true)} refreshing={busy === 'ai:refresh'} />
                    <Conversation turns={turns} activeCase={displayCase} pendingApproval={recordedSample ? null : pendingApproval} busy={busy} onCancel={handleCancel} onReuse={handleReuse} onApproval={handleApproval} onForgetRule={handleForgetRule} codexStatus={codexStatus} onSafeSample={handleSafeSample} workspace={workspace || {}} />
                    <PromptComposer value={question} onChange={setQuestion} onSend={handleSend} onQuickPrompt={handleQuickPrompt} disabled={interactionBusy || Boolean(recordedSample) || !codexStatus.ready} working={investigationBusy} checking={busy === 'send' && turns.length === 0} />
                  </section>
                  <DeviceDnaAdvanced workspace={workspace || {}} activeCase={displayCase} codexStatus={codexStatus} />
                </>
              )}

            </>
          ) : <EmptyLiveState onOpenDevices={handleOpenDevices} />}
          </div>
        </div>
      </main>
    </div>
  );
}
