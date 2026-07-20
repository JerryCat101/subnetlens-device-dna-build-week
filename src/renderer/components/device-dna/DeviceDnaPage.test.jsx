import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DeviceDnaPage from './index';

const DEFAULT_QUESTION = 'Identify this device and explain what it is in plain language.';

const CONNECTED_LOCAL_AI = {
  ready: true,
  state: 'ready',
  provider: 'local-codex',
  preferredProvider: 'local-codex',
  version: '1.0.0',
  model: 'gpt-5.6-terra',
};

const UNCONFIGURED_AI = {
  ready: false,
  state: 'unconfigured',
  provider: null,
  preferredProvider: 'local-codex',
  hasSavedApiKey: false,
  message: '',
};

const RECORDED_SAMPLE = {
  kind: 'recorded-synthetic-result',
  version: 1,
  recorded: true,
  live: false,
  networkTraffic: false,
  containsRealDeviceData: false,
  label: 'Recorded mystery device',
  evidence: [{ id: 'sample-ev-1', source: 'recorded-approved-check', type: 'service', title: 'Recorded HTTPS service', summary: 'A camera-like service was recorded in the synthetic fixture.' }],
  decisionLedger: [
    { event: 'question-recorded', outcome: 'sample' },
    { event: 'local-check-permission', outcome: 'approved-in-recording' },
    { event: 'passive-discovery', outcome: 'recorded-result-used' },
    { event: 'report-validation', outcome: 'passed' },
  ],
  report: {
    identity: 'IP camera',
    deviceType: 'IP camera',
    confidence: 91,
    summary: 'Recorded evidence consistently matches an IP camera.',
    evidenceIds: ['sample-ev-1'],
    contradictions: ['The manufacturer could not be confirmed'],
    changeConditions: ['A conflicting hardware signature'],
    nextSteps: ['Verify the label on the physical device'],
  },
  privacyReceipt: { statement: 'This replay does not inspect the current network or start Codex.' },
  integrity: { algorithm: 'SHA-256', digest: 'recorded-sample-digest' },
};

async function askDefaultQuestion() {
  const composer = await screen.findByRole('textbox', { name: 'Ask Device DNA' });
  await act(async () => {
    fireEvent.change(composer, { target: { value: DEFAULT_QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question to Device DNA' }));
    await Promise.resolve();
  });
  return composer;
}



function installAnimationFrameHarness() {
  let nextId = 1;
  const callbacks = new Map();
  const requestSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = nextId++;
    callbacks.set(id, callback);
    return id;
  });
  const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    callbacks.delete(id);
  });
  return {
    get size() {
      return callbacks.size;
    },
    flush(timestamp) {
      const pending = [...callbacks.values()];
      callbacks.clear();
      pending.forEach((callback) => callback(timestamp));
    },
    restore() {
      requestSpy.mockRestore();
      cancelSpy.mockRestore();
    },
  };
}

function makeWorkspace(overrides = {}) {
  const activeCase = {
    id: 'case-1',
    alias: 'device-07',
    localLabel: 'Kitchen camera',
    localAddress: '192.168.1.42',
    source: 'demo',
    status: 'ready',
    currentType: 'Unknown IoT',
    evidence: [
      { id: 'ev-1', type: 'service', title: 'TLS endpoint', summary: 'Certificate family matches an embedded camera stack', status: 'complete' },
    ],
    probes: [],
    hypotheses: [{ id: 'hyp-1', label: 'IP camera', confidence: 63, reason: 'TLS and service shape agree' }],
  };
  return {
    enabled: true,
    mode: 'demo',
    server: { state: 'connected', connected: true, url: 'http://127.0.0.1:43117/mcp', clientName: 'Codex' },
    cases: [activeCase],
    activeCase,
    privacy: {
      payloadPreview: { device_alias: 'device-07', rawIp: '192.168.1.42', observation: 'TLS endpoint' },
      sharedFields: ['Random device reference', 'Normalized evidence'],
      neverShared: ['Credentials', 'Local addresses'],
    },
    ...overrides,
  };
}

describe('DeviceDna human-first experience', () => {
  let workspace;
  let codexListener;
  let workspaceListener;

  beforeEach(() => {
    workspace = makeWorkspace();
    codexListener = null;
    workspaceListener = null;
    Object.assign(window.electronAPI, {
      buildInfo: {
        edition: 'device-dna',
        displayName: 'Subnetlens Device DNA',
        deviceDnaEnabled: true,
        judgeDemoEnabled: true,
        mcpUrl: 'http://127.0.0.1:43117/mcp',
      },
      deviceDnaGetWorkspace: vi.fn(async () => workspace),
      deviceDnaSelectCase: vi.fn(async () => workspace),
      deviceDnaSetMode: vi.fn(async () => workspace),
      deviceDnaResolveApproval: vi.fn(async () => workspace),
      deviceDnaResetDemo: vi.fn(async () => workspace),
      deviceDnaAiGetState: vi.fn(async () => CONNECTED_LOCAL_AI),
      deviceDnaAiConnect: vi.fn(async (provider) => ({
        ...CONNECTED_LOCAL_AI,
        provider,
        preferredProvider: provider,
      })),
      deviceDnaAiRefresh: vi.fn(async () => CONNECTED_LOCAL_AI),
      deviceDnaAiDisconnect: vi.fn(async () => UNCONFIGURED_AI),
      deviceDnaAiClearSavedKey: vi.fn(async () => UNCONFIGURED_AI),
      deviceDnaCodexStatus: vi.fn(async () => ({ ready: true, state: 'ready', version: '1.0.0', model: 'gpt-5.6-terra' })),
      deviceDnaCodexSend: vi.fn(async () => ({ runId: 'run-1' })),
      deviceDnaCodexCancel: vi.fn(async () => ({ cancelled: true })),
      deviceDnaGetVerifiedSample: vi.fn(async () => RECORDED_SAMPLE),
      deviceDnaForgetRule: vi.fn(async () => workspace),
      deviceDnaInstallCodex: vi.fn(async () => ({ success: true })),
      deviceDnaOpenCodex: vi.fn(async () => ({ success: true })),
      onDeviceDnaEvent: vi.fn((listener) => {
        workspaceListener = listener;
        return () => {};
      }),
      onDeviceDnaCodexEvent: vi.fn((listener) => {
        codexListener = listener;
        return () => {};
      }),
    });
  });

  it('opens with one plain-language composer and collapsed technical details', async () => {
    render(<DeviceDnaPage />);

    expect(await screen.findByTestId('device-dna-page')).toBeInTheDocument();
    const chat = await screen.findByRole('region', { name: 'Device DNA chat' });
    const conversation = within(chat).getByRole('log', { name: 'Investigation conversation' });
    expect(within(conversation).getByRole('heading', { name: 'What would you like to know?' })).toBeInTheDocument();
    expect(screen.getAllByText('Kitchen camera').length).toBeGreaterThan(0);
    expect(screen.getByText('Synthetic sample · no network traffic')).toBeInTheDocument();
    expect(screen.getByText('Minimized before AI')).toBeInTheDocument();
    expect(within(chat).getByRole('heading', { name: 'Chat with Device DNA' })).toBeInTheDocument();
    expect(within(chat).getByText(/Codex connected - raw device identifiers remain on this PC - GPT-5.6 Terra/)).toBeInTheDocument();
    const composer = within(chat).getByRole('textbox', { name: 'Ask Device DNA' });
    expect(composer).toHaveValue('');
    expect(within(chat).getByRole('button', { name: 'Send question to Device DNA' })).toBeDisabled();
    expect(screen.getAllByRole('textbox', { name: 'Ask Device DNA' })).toHaveLength(1);

    const detailsTrigger = screen.getByRole('button', { name: /Technical details/ });
    expect(detailsTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(detailsTrigger.getAttribute('aria-controls'))).toHaveAttribute('aria-hidden', 'true');
  });

  it('waits for an explicit provider choice without connecting automatically', async () => {
    window.electronAPI.deviceDnaAiGetState.mockResolvedValue(UNCONFIGURED_AI);

    render(<DeviceDnaPage />);

    expect(await screen.findByRole('heading', { name: 'Connect Device DNA to AI' })).toBeInTheDocument();
    expect(screen.getByText(/Nothing contacts Codex or OpenAI until you press Connect/)).toBeInTheDocument();
    const providers = screen.getByRole('radiogroup', { name: 'AI connection' });
    expect(within(providers).getByRole('radio', { name: /Codex on this PC/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(providers).getByRole('radio', { name: /My OpenAI API key/ })).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('textbox', { name: 'Ask Device DNA' })).not.toBeInTheDocument();

    await waitFor(() => expect(window.electronAPI.deviceDnaAiGetState).toHaveBeenCalledTimes(1));
    expect(window.electronAPI.deviceDnaAiConnect).not.toHaveBeenCalled();
    expect(window.electronAPI.deviceDnaCodexStatus).not.toHaveBeenCalled();
  });

  it('connects through local Codex only after the user presses Connect', async () => {
    window.electronAPI.deviceDnaAiGetState.mockResolvedValue(UNCONFIGURED_AI);

    render(<DeviceDnaPage />);

    const connect = await screen.findByRole('button', { name: 'Connect with Codex' });
    await waitFor(() => expect(connect).toBeEnabled());
    expect(window.electronAPI.deviceDnaAiConnect).not.toHaveBeenCalled();

    fireEvent.click(connect);

    await waitFor(() => expect(window.electronAPI.deviceDnaAiConnect).toHaveBeenCalledWith('local-codex', ''));
    expect(await screen.findByRole('textbox', { name: 'Ask Device DNA' })).toBeEnabled();
  });

  it('lets the user choose and connect with their own OpenAI API key', async () => {
    const apiKey = 'fixture-123456789012345678901234';
    window.electronAPI.deviceDnaAiGetState.mockResolvedValue(UNCONFIGURED_AI);

    render(<DeviceDnaPage />);

    const providers = await screen.findByRole('radiogroup', { name: 'AI connection' });
    const localCodex = within(providers).getByRole('radio', { name: /Codex on this PC/ });
    const ownApiKey = within(providers).getByRole('radio', { name: /My OpenAI API key/ });
    fireEvent.click(ownApiKey);

    expect(localCodex).toHaveAttribute('aria-checked', 'false');
    expect(ownApiKey).toHaveAttribute('aria-checked', 'true');
    const keyInput = screen.getByLabelText('OpenAI API key');
    const connect = screen.getByRole('button', { name: 'Connect with my API key' });
    expect(connect).toBeDisabled();

    fireEvent.change(keyInput, { target: { value: apiKey } });
    expect(connect).toBeEnabled();
    expect(window.electronAPI.deviceDnaAiConnect).not.toHaveBeenCalled();
    fireEvent.click(connect);

    await waitFor(() => expect(window.electronAPI.deviceDnaAiConnect).toHaveBeenCalledWith('openai-api', apiKey));
    expect(await screen.findByText(/OpenAI API connected - raw device identifiers remain on this PC/)).toBeInTheDocument();
  });
  it('starts the safe sample with one prominent action', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');

    fireEvent.click(screen.getByRole('button', { name: 'Try the safe sample' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaResetDemo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalledWith(
      'case-1',
      'Identify this device and explain what it is in plain language.',
    ));
    expect(window.electronAPI.deviceDnaResetDemo.mock.invocationCallOrder[0]).toBeLessThan(
      window.electronAPI.deviceDnaCodexSend.mock.invocationCallOrder[0],
    );
    expect(await screen.findByRole('heading', { name: 'What Device DNA is comparing' })).toBeInTheDocument();
    expect(screen.getByText('1 possible match recorded')).toBeInTheDocument();

  });
  it('locks competing controls while the safe sample is being prepared', async () => {
    let resolveReset;
    const pendingReset = new Promise((resolve) => {
      resolveReset = resolve;
    });
    const secondCase = {
      ...workspace.activeCase,
      id: 'case-2',
      alias: 'device-08',
      localLabel: 'Office device',
    };
    workspace = { ...workspace, cases: [workspace.activeCase, secondCase] };
    window.electronAPI.deviceDnaResetDemo.mockReturnValueOnce(pendingReset);

    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');

    fireEvent.click(screen.getByRole('button', { name: 'Try the safe sample' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaResetDemo).toHaveBeenCalledTimes(1));

    expect(screen.getByRole('button', { name: 'Safe demo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'My network' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart demo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Device to investigate' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Ask Device DNA' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send question to Device DNA' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Starting the sample...' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'My network' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restart demo' }));
    expect(window.electronAPI.deviceDnaSetMode).not.toHaveBeenCalled();
    expect(window.electronAPI.deviceDnaSelectCase).not.toHaveBeenCalled();
    expect(window.electronAPI.deviceDnaCodexSend).not.toHaveBeenCalled();
    expect(window.electronAPI.deviceDnaResetDemo).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveReset(workspace);
      await pendingReset;
    });

    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalledTimes(1));
    expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalledWith(
      'case-1',
      'Identify this device and explain what it is in plain language.',
    );
  });



  it('supports accessible keyboard navigation and selection in the custom device picker', async () => {
    const officeCase = {
      ...workspace.activeCase,
      id: 'case-2',
      alias: 'device-08',
      localLabel: 'Office device',
    };
    workspace = { ...workspace, cases: [workspace.activeCase, officeCase] };

    render(<DeviceDnaPage />);
    const picker = await screen.findByRole('button', { name: 'Device to investigate' });

    expect(picker).toHaveAttribute('aria-haspopup', 'listbox');
    expect(picker).toHaveAttribute('aria-expanded', 'false');

    fireEvent.keyDown(picker, { key: 'Enter' });
    expect(picker).toHaveAttribute('aria-expanded', 'true');
    const search = await screen.findByRole('combobox', { name: 'Search devices' });
    expect(search).toHaveFocus();
    expect(search).toHaveAttribute('aria-autocomplete', 'list');
    expect(search).toHaveAttribute('aria-controls', 'dna-device-options');
    expect(search).toHaveAttribute('aria-activedescendant', 'dna-device-option-0');
    const listbox = screen.getByRole('listbox', { name: 'Devices' });
    expect(within(listbox).getByRole('option', { name: /Kitchen camera/ })).toHaveAttribute('aria-selected', 'true');
    const officeOption = within(listbox).getByRole('option', { name: /Office device/ });
    expect(officeOption).toHaveAttribute('aria-selected', 'false');

    const scrollIntoView = vi.fn();
    Object.defineProperty(officeOption, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    fireEvent.keyDown(search, { key: 'End' });
    expect(search).toHaveAttribute('aria-activedescendant', 'dna-device-option-1');
    expect(officeOption).toHaveClass('is-highlighted');
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' }));

    const exitingMenu = listbox.closest('.dna-device-menu');
    fireEvent.keyDown(search, { key: 'Tab' });
    expect(picker).toHaveAttribute('aria-expanded', 'false');
    expect(exitingMenu).toBeInTheDocument();
    expect(exitingMenu).toHaveAttribute('data-presence', 'exiting');
    expect(exitingMenu).toHaveAttribute('aria-hidden', 'true');
    expect(exitingMenu).toHaveAttribute('inert');
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Devices' })).not.toBeInTheDocument());

    fireEvent.keyDown(picker, { key: 'Enter' });
    const reopenedSearch = await screen.findByRole('combobox', { name: 'Search devices' });
    fireEvent.keyDown(reopenedSearch, { key: 'End' });
    fireEvent.keyDown(reopenedSearch, { key: 'Enter' });

    await waitFor(() => expect(window.electronAPI.deviceDnaSelectCase).toHaveBeenCalledWith('case-2'));
    expect(picker).toHaveAttribute('aria-expanded', 'false');
    expect(picker).toHaveFocus();
  });

  it('filters the device picker without leaking the local-only context into Codex', async () => {
    const officeCase = {
      ...workspace.activeCase,
      id: 'case-2',
      localLabel: 'Office printer',
      localAddress: '192.168.1.88',
      currentType: 'printer',
    };
    workspace = { ...workspace, cases: [workspace.activeCase, officeCase] };

    render(<DeviceDnaPage />);
    const picker = await screen.findByRole('button', { name: 'Device to investigate' });
    fireEvent.click(picker);
    const search = await screen.findByRole('combobox', { name: 'Search devices' });
    fireEvent.change(search, { target: { value: 'printer' } });

    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    const listbox = screen.getByRole('listbox', { name: 'Devices' });
    expect(within(listbox).getByRole('option', { name: /Office printer/ })).toHaveTextContent('Local only');
    expect(within(listbox).queryByRole('option', { name: /Kitchen camera/ })).not.toBeInTheDocument();
  });

  it('opens Devices from an empty live workspace', async () => {
    workspace = makeWorkspace({ mode: 'live', cases: [], activeCase: null });
    const navigate = vi.fn();
    window.addEventListener('navigate-to-devices', navigate);
    try {
      render(<DeviceDnaPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Open Devices' }));
      expect(navigate).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('navigate-to-devices', navigate);
    }
  });

  it('offers the same fresh sample again after a previous result', async () => {
    const reportedCase = {
      ...workspace.activeCase,
      report: { identity: 'IP camera', confidence: 91, summary: 'A previous sample result.' },
    };
    workspace = { ...workspace, activeCase: reportedCase, cases: [reportedCase] };
    const cleanWorkspace = makeWorkspace();
    window.electronAPI.deviceDnaResetDemo.mockImplementationOnce(async () => {
      workspace = cleanWorkspace;
      return cleanWorkspace;
    });

    render(<DeviceDnaPage />);
    const repeat = await screen.findByRole('button', { name: 'Try the safe sample again' });
    fireEvent.click(repeat);

    await waitFor(() => expect(window.electronAPI.deviceDnaResetDemo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalledWith(
      'case-1',
      'Identify this device and explain what it is in plain language.',
    ));
    expect(window.electronAPI.deviceDnaResetDemo.mock.invocationCallOrder[0]).toBeLessThan(
      window.electronAPI.deviceDnaCodexSend.mock.invocationCallOrder[0],
    );
  });
  it('shows a clean start error without Electron IPC wording', async () => {
    window.electronAPI.deviceDnaCodexSend.mockRejectedValueOnce(new Error(
      "Error invoking remote method 'deviceDna:codex-send': Error: The local permission check could not be completed. Please try again.",
    ));

    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');
    await askDefaultQuestion();

    expect(await screen.findByText('The local permission check could not be completed. Please try again.')).toBeInTheDocument();
    expect(screen.queryByText(/Error invoking remote method/i)).not.toBeInTheDocument();
  });

  it('uses quick prompts without forcing the user to understand the machinery', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');

    const frames = installAnimationFrameHarness();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Is it safe?' }));
      const composer = screen.getByRole('textbox', { name: 'Ask Device DNA' });
      expect(composer).toHaveAttribute('data-typefilling', 'true');
      expect(frames.size).toBe(1);

      act(() => frames.flush(performance.now() + 1000));

      expect(composer).toHaveValue(
        'Is this device likely safe on my network? Explain any concerns in plain language.',
      );
      expect(composer).toHaveAttribute('data-typefilling', 'false');
      expect(frames.size).toBe(0);
    } finally {
      frames.restore();
    }
  });



  it('shows the user message before revealing the assistant investigation stage', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');

    const welcomeHeading = screen.getByRole('heading', { name: 'What would you like to know?' });
    const welcomePresence = welcomeHeading.closest('.dna-hero-presence');
    const composer = screen.getByRole('textbox', { name: 'Ask Device DNA' });
    fireEvent.change(composer, { target: { value: DEFAULT_QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question to Device DNA' }));

    expect(screen.getByText(DEFAULT_QUESTION)).toBeInTheDocument();
    expect(welcomePresence).toBeInTheDocument();
    expect(welcomePresence).toHaveAttribute('data-presence', 'exiting');
    expect(welcomePresence).toHaveAttribute('aria-hidden', 'true');
    expect(welcomePresence).toHaveAttribute('inert');
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();

    expect(await screen.findByRole('button', { name: 'Cancel' }, { timeout: 1200 })).toBeInTheDocument();
  });

  it('stops an animated suggested-question fill when the user edits the composer', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');

    const frames = installAnimationFrameHarness();
    try {
      const composer = screen.getByRole('textbox', { name: 'Ask Device DNA' });
      const suggested = 'Why is this device on my network, and what is it probably used for?';
      fireEvent.click(screen.getByRole('button', { name: 'Why is it here?' }));

      expect(composer).toHaveAttribute('data-typefilling', 'true');
      act(() => frames.flush(performance.now() + 24));
      expect(composer.value.length).toBeGreaterThan(0);
      expect(composer.value.length).toBeLessThan(suggested.length);
      expect(frames.size).toBe(1);

      fireEvent.change(composer, { target: { value: 'My own question about this device.' } });
      expect(composer).toHaveAttribute('data-typefilling', 'false');
      expect(composer).toHaveValue('My own question about this device.');
      expect(frames.size).toBe(0);

      act(() => frames.flush(performance.now() + 2000));
      expect(composer).toHaveValue('My own question about this device.');
    } finally {
      frames.restore();
    }
  });

  it('sends the question, streams honest progress, and presents a plain-English result', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');

    await askDefaultQuestion();
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalledWith(
      'case-1',
      'Identify this device and explain what it is in plain language.',
    ));
    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toBeEnabled());

    act(() => codexListener({ runId: 'run-1', type: 'status', phase: 'analyzing', message: 'MCP tool call in progress' }));
    expect(await screen.findByRole('heading', { name: /Comparing the most likely device identities/ })).toBeInTheDocument();
    expect(screen.queryByText(/MCP tool call/i)).not.toBeInTheDocument();

    act(() => codexListener({ runId: 'run-1', type: 'assistant', phase: 'reporting', result: { delta: 'I found a strong camera match.' } }));
    expect(await screen.findByText('I found a strong camera match.')).toBeInTheDocument();

    act(() => codexListener({
      runId: 'run-1',
      type: 'complete',
      result: {
        answer: 'This behaves like an indoor security camera.',
        report: {
          identity: 'IP camera',
          confidence: 92,
          summary: 'The available evidence consistently matches an indoor security camera.',
          evidenceIds: ['ev-1'],
          reasons: ['Camera-like encrypted web service', 'Matching discovery announcement'],
          recommendations: ['Keep its firmware current'],
          changeConditions: ['A conflicting hardware signature is observed'],
        },
      },
    }));

    expect(await screen.findByRole('heading', { name: 'Most likely: IP camera' })).toBeInTheDocument();
    expect(screen.getByText('High confidence')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Why this answer fits' })).toBeInTheDocument();
    const validatedSummary = screen.getByText('The available evidence consistently matches an indoor security camera.');
    expect(validatedSummary).toBeInTheDocument();
    expect(screen.queryByText('This behaves like an indoor security camera.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /More from the AI/ }));
    const rawAnswer = screen.getByText('This behaves like an indoor security camera.');
    expect(rawAnswer).toBeInTheDocument();
    expect(validatedSummary.compareDocumentPosition(rawAnswer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'What would change this answer?' })).toBeInTheDocument();
    expect(screen.getAllByText('A conflicting hardware signature is observed').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Certificate family matches an embedded camera stack').length).toBeGreaterThan(0);
    expect(screen.queryByText('Keep its firmware current')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Evidence receipt' })).toHaveTextContent('1 cited signal');
  });

  it('treats report confidence as a zero-to-one-hundred score', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');
    await askDefaultQuestion();
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalled());

    act(() => codexListener({
      runId: 'run-1',
      type: 'complete',
      result: {
        answer: 'The evidence is still too weak for a confident identity.',
        report: {
          identity: 'Unknown device',
          confidence: 1,
          summary: 'Still uncertain.',
        },
      },
    }));

    expect(await screen.findByText('1%')).toBeInTheDocument();
    expect(screen.getByText('Still uncertain')).toBeInTheDocument();
  });

  it('does not invent a zero-confidence score when only a prose answer is available', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');
    await askDefaultQuestion();
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalled());

    act(() => codexListener({
      runId: 'run-1',
      type: 'complete',
      result: 'The device is probably an embedded camera, but the evidence is incomplete.',
    }));

    expect(await screen.findByText(/not saved as a validated evidence-linked report/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: "Here's what Device DNA found" })).not.toBeInTheDocument();
    expect(screen.queryByText('The device is probably an embedded camera, but the evidence is incomplete.')).not.toBeInTheDocument();
  });

  it('keeps a completed answer tied to the report that produced it', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');
    await askDefaultQuestion();
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalled());

    const firstCase = {
      ...workspace.activeCase,
      report: {
        identity: 'First camera',
        confidence: 65,
        summary: 'The first report.',
      },
    };
    workspace = { ...workspace, activeCase: firstCase, cases: [firstCase] };
    act(() => workspaceListener({ workspace }));
    act(() => codexListener({
      runId: 'run-1',
      type: 'complete',
      result: 'This is the first answer.',
    }));

    expect(await screen.findByRole('heading', { name: 'Most likely: First camera' })).toBeInTheDocument();

    const secondCase = {
      ...firstCase,
      report: {
        identity: 'Different device',
        confidence: 90,
        summary: 'A later report.',
      },
    };
    workspace = { ...workspace, activeCase: secondCase, cases: [secondCase] };
    act(() => workspaceListener({ workspace }));

    expect(screen.getByRole('heading', { name: 'Most likely: First camera' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Most likely: Different device' })).not.toBeInTheDocument();
  });
  it('cancels an active investigation', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');
    await askDefaultQuestion();

    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    fireEvent.click(cancel);
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexCancel).toHaveBeenCalledWith('run-1'));
    expect(await screen.findByText('Finishing secure cleanup...')).toBeInTheDocument();
    act(() => codexListener({
      runId: 'run-1',
      type: 'cancelled',
    }));
    expect(await screen.findByText('Investigation stopped')).toBeInTheDocument();
  });

  it('keeps working when cancellation arrives after the run already finished', async () => {
    window.electronAPI.deviceDnaCodexCancel.mockResolvedValue({ cancelled: false });
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');
    await askDefaultQuestion();

    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    fireEvent.click(cancel);
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexCancel).toHaveBeenCalledWith('run-1'));
    expect(await screen.findByRole('heading', { name: 'Finishing the current answer?' })).toBeInTheDocument();
    expect(screen.queryByText('Investigation stopped')).not.toBeInTheDocument();
  });

  it.each([
    ['not_found', 'Install or update Codex', 'deviceDnaInstallCodex'],
    ['not_signed_in', 'Open Codex', 'deviceDnaOpenCodex'],
  ])('offers explicit local Codex recovery for %s without connecting', async (state, actionName, method) => {
    window.electronAPI.deviceDnaAiGetState.mockResolvedValue({
      ...UNCONFIGURED_AI,
      state,
      provider: 'local-codex',
      message: 'Codex needs attention.',
    });

    render(<DeviceDnaPage />);
    await screen.findByRole('heading', { name: 'Connect Device DNA to AI' });
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
    expect(screen.getByRole('button', { name: actionName })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Connect with Codex' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: actionName }));
    await waitFor(() => expect(window.electronAPI[method]).toHaveBeenCalledTimes(1));
    expect(window.electronAPI.deviceDnaAiConnect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaAiRefresh).toHaveBeenCalledTimes(1));
  });

  it('opens a clearly labelled recorded result without starting Codex or touching the network', async () => {
    window.electronAPI.deviceDnaAiGetState.mockResolvedValue({
      ...UNCONFIGURED_AI,
      state: 'not_found',
      provider: 'local-codex',
      message: 'Codex is not installed.',
    });
    render(<DeviceDnaPage />);

    await screen.findByRole('heading', { name: 'Connect Device DNA to AI' });
    fireEvent.click(screen.getByText('Cannot connect right now?'));
    fireEvent.click(screen.getByRole('button', { name: 'View recorded sample' }));
    expect(await screen.findByText('Recorded · offline replay')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Most likely: IP camera' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Evidence receipt' })).toHaveTextContent('Recorded synthetic replay · no live run');
    expect(screen.getByText(/recorded-sample-digest/)).toBeInTheDocument();

    const receipt = screen.getByRole('region', { name: 'Evidence receipt' });
    const approvalCard = within(receipt).getByText('User approved').closest('article');
    expect(approvalCard).toHaveTextContent('1 decision');
    expect(approvalCard).toHaveTextContent('1 completed local check result');
    expect(within(receipt).getAllByText(/system outcome/)).toHaveLength(3);
    expect(within(receipt).getByText('Recorded activity')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Technical details/ }));
    expect(screen.getByText('Recorded reference')).toBeInTheDocument();
    expect(screen.getByText('Synthetic replay only - not sent to AI')).toBeInTheDocument();
    expect(screen.queryByText('Used by the AI')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Ask Device DNA' })).toBeDisabled();
    expect(window.electronAPI.deviceDnaAiConnect).not.toHaveBeenCalled();
    expect(window.electronAPI.deviceDnaCodexSend).not.toHaveBeenCalled();
    expect(window.electronAPI.deviceDnaResetDemo).not.toHaveBeenCalled();
    expect(window.electronAPI.deviceDnaSetMode).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Back to setup' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaAiGetState).toHaveBeenCalledTimes(2));
  });
  it('keeps every local check behind explicit natural-language approval', async () => {
    workspace = makeWorkspace({
      pendingApproval: {
        requestId: 'request-9',
        kind: 'probe',
        title: 'Read mDNS metadata?',
        description: 'Collect one local service announcement.',
        scope: 'One mDNS query for the selected device',
      },
    });
    render(<DeviceDnaPage />);

    expect(await screen.findByRole('region', { name: 'Allow one quick local check?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaResolveApproval).toHaveBeenCalledWith('request-9', true));
  });

  it('keeps the permission ledger attached to its completed answer during a follow-up', async () => {
    window.electronAPI.deviceDnaResolveApproval.mockImplementation(async () => {
      workspace = { ...workspace, pendingApproval: null };
      return workspace;
    });
    render(<DeviceDnaPage />);
    await askDefaultQuestion();
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalledTimes(1));

    workspace = {
      ...workspace,
      pendingApproval: {
        requestId: 'request-ledger',
        kind: 'probe',
        title: 'Read recorded mDNS metadata',
        description: 'Collect one local service announcement.',
      },
    };
    act(() => workspaceListener({ workspace }));
    fireEvent.click(await screen.findByRole('button', { name: 'Allow once' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaResolveApproval).toHaveBeenCalledWith('request-ledger', true));

    act(() => codexListener({
      runId: 'run-1',
      type: 'complete',
      result: {
        report: {
          identity: 'IP camera',
          confidence: 89,
          summary: 'The evidence supports an IP camera.',
          evidenceIds: ['ev-1'],
        },
      },
    }));

    const receipt = await screen.findByRole('region', { name: 'Evidence receipt' });
    expect(receipt).toHaveTextContent('1 decision');
    expect(receipt).toHaveTextContent('Read recorded mDNS metadata');
    expect(receipt).toHaveTextContent('Approved · user decision');

    const composer = screen.getByRole('textbox', { name: 'Ask Device DNA' });
    await waitFor(() => expect(composer).toBeEnabled());
    fireEvent.change(composer, { target: { value: 'What should I verify next?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question to Device DNA' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('region', { name: 'Evidence receipt' })).toHaveTextContent('Approved · user decision');
  });

  it('reports only data and actions that actually occurred in a completed investigation', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');
    await askDefaultQuestion();
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalled());

    act(() => codexListener({
      runId: 'run-1',
      type: 'complete',
      result: {
        answer: 'The available evidence points to a camera.',
        report: {
          identity: 'IP camera',
          confidence: 82,
          summary: 'The evidence supports a camera identity.',
          evidenceIds: ['ev-1'],
        },
      },
    }));

    const receipt = await screen.findByRole('region', { name: 'Evidence receipt' });
    expect(receipt).toHaveTextContent('1 cited signal');
    expect(receipt).toHaveTextContent('IP camera · 82%');
    expect(receipt).toHaveTextContent('0 decisions');
    expect(receipt).toHaveTextContent('Raw identity stayed local');
  });

  it('does not describe failed or cancelled local checks as shared results', async () => {
    const base = makeWorkspace();
    const activeCase = {
      ...base.activeCase,
      probes: [{ id: 'probe-failed', title: 'mDNS metadata', status: 'failed' }],
      report: {
        identity: 'Unresolved device',
        confidence: 40,
        summary: 'The original evidence was insufficient.',
        evidenceIds: ['ev-1'],
        changeConditions: ['A completed local check'],
      },
    };
    workspace = { ...base, activeCase, cases: [activeCase] };
    render(<DeviceDnaPage />);

    const receipt = await screen.findByRole('region', { name: 'Evidence receipt' });
    expect(receipt).toHaveTextContent('0 decisions');
    expect(receipt).toHaveTextContent('0 completed local check results');
  });

  it('records approved check results and a separately approved local rule', async () => {
    const base = makeWorkspace();
    const activeCase = {
      ...base.activeCase,
      probes: [{ id: 'probe-1', title: 'mDNS metadata', status: 'completed', evidenceId: 'ev-1' }],
      installedRule: { id: 'rule-1', label: 'Camera family match' },
      report: {
        identity: 'Embedded camera',
        confidence: 86,
        summary: 'The evidence supports an embedded camera.',
        evidenceIds: ['ev-1'],
        changeConditions: ['A different service signature'],
      },
    };
    workspace = { ...base, activeCase, cases: [activeCase] };
    render(<DeviceDnaPage />);

    const receipt = await screen.findByRole('region', { name: 'Evidence receipt' });
    expect(receipt).toHaveTextContent('0 decisions');
    expect(receipt).toHaveTextContent('1 completed local check result recorded separately');
    expect(screen.getByText('Provisional identity remembered locally')).toBeInTheDocument();
  });

  it('lets the user forget a provisional identity from the answer that installed it', async () => {
    const base = makeWorkspace();
    const activeCase = {
      ...base.activeCase,
      installedRule: { id: 'rule-1', label: 'Camera family', reviewAfter: '2026-08-01T00:00:00.000Z' },
      report: { identity: 'IP camera', confidence: 88, summary: 'The evidence supports a camera.', evidenceIds: ['ev-1'] },
    };
    workspace = { ...base, activeCase, cases: [activeCase] };
    window.electronAPI.deviceDnaForgetRule.mockImplementation(async () => {
      const clearedCase = { ...activeCase, installedRule: null };
      workspace = { ...workspace, activeCase: clearedCase, cases: [clearedCase] };
      return workspace;
    });

    render(<DeviceDnaPage />);
    expect(await screen.findByText('Provisional identity remembered locally')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Forget identity' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaForgetRule).toHaveBeenCalledWith('rule-1'));
    await waitFor(() => expect(screen.queryByText('Provisional identity remembered locally')).not.toBeInTheDocument());
  });



  it('opens and closes animated disclosures with accessible button state', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');

    const trigger = screen.getByRole('button', { name: /Technical details/ });
    const panelId = trigger.getAttribute('aria-controls');
    const panel = document.getElementById(panelId);

    expect(panelId).toBeTruthy();
    expect(panel).toHaveClass('dna-disclosure-region');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(panel).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(panel).toHaveAttribute('aria-hidden', 'false');

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(panel).toHaveAttribute('aria-hidden', 'true');
    expect(document.getElementById(panelId)).toBe(panel);
  });

  it('reveals technical details only on request and retains privacy diagnostics', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');

    const trigger = screen.getByRole('button', { name: /Technical details/ });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Identity boundary')).toBeInTheDocument();
    expect(screen.getByText('Privacy details')).toBeInTheDocument();
    expect(screen.getByText('Possible matches')).toBeInTheDocument();
    expect(screen.getByText('AI connection details')).toBeInTheDocument();
  });

  it('keeps demo/live switching and demo reset discoverable but secondary', async () => {
    render(<DeviceDnaPage />);
    await screen.findByTestId('device-dna-page');

    const sourceTabs = screen.getByRole('group', { name: 'Investigation source' });
    const safeDemo = within(sourceTabs).getByRole('button', { name: 'Safe demo' });
    const myNetwork = within(sourceTabs).getByRole('button', { name: 'My network' });
    expect(safeDemo).toHaveAttribute('aria-pressed', 'true');
    expect(myNetwork).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Restart demo' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaResetDemo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'My network' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'My network' }));
    await waitFor(() => expect(window.electronAPI.deviceDnaSetMode).toHaveBeenCalledWith('live'));
  });

  it('keeps the same composer mounted while the conversation moves from ready to working to complete', async () => {
    render(<DeviceDnaPage />);
    await screen.findByRole('region', { name: 'Device DNA chat' });

    const composer = await askDefaultQuestion();
    await waitFor(() => expect(window.electronAPI.deviceDnaCodexSend).toHaveBeenCalled());
    expect(screen.getByRole('textbox', { name: 'Ask Device DNA' })).toBe(composer);
    expect(composer).toHaveValue('');
    expect(composer).toBeDisabled();
    expect(screen.getAllByRole('textbox', { name: 'Ask Device DNA' })).toHaveLength(1);

    act(() => codexListener({
      runId: 'run-1',
      type: 'complete',
      result: {
        answer: 'This behaves like a network camera.',
        report: {
          identity: 'IP camera',
          confidence: 88,
          summary: 'The available evidence matches a network camera.',
          evidenceIds: ['ev-1'],
        },
      },
    }));

    expect(await screen.findByRole('heading', { name: 'Most likely: IP camera' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Ask Device DNA' })).toBe(composer);
    expect(composer).toBeEnabled();
    expect(screen.getAllByRole('textbox', { name: 'Ask Device DNA' })).toHaveLength(1);
  });
});
