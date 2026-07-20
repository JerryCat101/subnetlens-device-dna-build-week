'use strict';

const path = require('path');
const { fileURLToPath } = require('url');

function isTrustedRendererUrl(actualValue, expectedValue) {
  if (!actualValue || !expectedValue) return false;
  try {
    const actual = new URL(actualValue);
    const expected = new URL(expectedValue);
    if (actual.protocol !== expected.protocol) return false;
    if (actual.protocol === 'file:') {
      return path.resolve(fileURLToPath(actual)).toLowerCase()
        === path.resolve(fileURLToPath(expected)).toLowerCase();
    }
    return actual.origin === expected.origin
      && actual.pathname === expected.pathname;
  } catch (_) {
    return false;
  }
}

function isTrustedDeviceDnaEvent(event, mainWindow, expectedRendererUrl) {
  const webContents = mainWindow?.webContents;
  return !!webContents
    && !mainWindow.isDestroyed()
    && event?.sender === webContents
    && event?.senderFrame === webContents.mainFrame
    && isTrustedRendererUrl(event.senderFrame?.url || webContents.getURL(), expectedRendererUrl);
}
function registerDeviceDnaHandlers(ipcMain, mainWindow, service, codexBridge = null, options = {}) {
  const openExternal = options.openExternal;
  const requireObject = (value, label = 'request') => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`Invalid Device DNA ${label}`);
    }
    return value;
  };

  const expectedRendererUrl = options.expectedRendererUrl;
  const assertTrusted = (event) => {
    if (!isTrustedDeviceDnaEvent(event, mainWindow, expectedRendererUrl)) {
      throw new Error('Untrusted Device DNA renderer');
    }
  };
  const handle = (channel, operation) => {
    ipcMain.handle(channel, (event, ...args) => {
      assertTrusted(event);
      return operation(...args);
    });
  };
  const withConversationReset = async (operation) => {
    const result = await operation();
    codexBridge?.clearHistory?.();
    return result;
  };

  handle('deviceDna:workspace', () => service.getWorkspace());
  handle('deviceDna:verified-sample', () => service.getVerifiedSample());
  handle('deviceDna:mode', (mode) => withConversationReset(() => service.setMode(mode)));
  handle('deviceDna:select', (caseId) => withConversationReset(() => service.selectCase(caseId)));
  handle('deviceDna:prepare-live', (input) => {
    const request = requireObject(input);
    return withConversationReset(() => service.prepareLiveDevice(request.profileId, request.deviceKey));
  });
  handle('deviceDna:approval', (input) => {
    const request = requireObject(input);
    if (typeof request.requestId !== 'string' || typeof request.approved !== 'boolean') {
      throw new Error('Invalid Device DNA approval response');
    }
    return service.resolveApproval(request.requestId, request.approved);
  });
  handle('deviceDna:reset-demo', () => withConversationReset(() => service.resetDemo()));
  handle('deviceDna:forget-rule', (input) => {
    const request = requireObject(input);
    if (typeof request.ruleId !== 'string') throw new Error('Invalid Device DNA learned identity');
    return service.forgetRule(request.ruleId);
  });
  handle('deviceDna:ai-state', () => {
    if (!codexBridge?.getState) return { ready: false, state: 'disabled', message: 'AI connection setup is unavailable.' };
    return codexBridge.getState();
  });
  handle('deviceDna:ai-connect', (input) => {
    if (!codexBridge?.connect) throw new Error('AI connection setup is unavailable');
    const request = requireObject(input, 'connection request');
    if (!['local-codex', 'openai-api'].includes(request.provider)) throw new Error('Invalid Device DNA AI provider');
    if (request.apiKey !== undefined && typeof request.apiKey !== 'string') throw new Error('Invalid OpenAI API key');
    return codexBridge.connect({ provider: request.provider, apiKey: request.apiKey });
  });
  handle('deviceDna:ai-refresh', () => {
    if (!codexBridge?.refresh) throw new Error('AI connection setup is unavailable');
    return codexBridge.refresh();
  });
  handle('deviceDna:ai-disconnect', () => {
    if (!codexBridge?.disconnect) throw new Error('AI connection setup is unavailable');
    return codexBridge.disconnect();
  });
  handle('deviceDna:ai-clear-key', () => {
    if (!codexBridge?.clearSavedApiKey) throw new Error('API-key controls are unavailable');
    return codexBridge.clearSavedApiKey();
  });
  handle('deviceDna:ai-send', (input) => {
    if (!codexBridge?.queueInvestigation) throw new Error('AI investigation is unavailable');
    const request = requireObject(input);
    if (typeof request.caseId !== 'string' || typeof request.message !== 'string') {
      throw new Error('Invalid Device DNA question');
    }
    return codexBridge.queueInvestigation({ caseId: request.caseId, message: request.message });
  });
  handle('deviceDna:ai-cancel', (input) => {
    if (!codexBridge?.cancel) return { cancelled: false };
    const request = requireObject(input);
    if (typeof request.runId !== 'string') throw new Error('Invalid Device DNA run');
    return codexBridge.cancel(request.runId);
  });

  handle('deviceDna:codex-status', (input = {}) => {
    if (!codexBridge) return { ready: false, state: 'disabled', message: 'Codex integration is unavailable.' };
    const request = requireObject(input, 'status request');
    if (request.force !== undefined && typeof request.force !== 'boolean') {
      throw new Error('Invalid Device DNA status request');
    }
    if (codexBridge.getStatus) return codexBridge.getStatus({ force: request.force === true });
    return request.force === true ? codexBridge.refresh() : codexBridge.getState();
  });
  handle('deviceDna:codex-send', (input) => {
    if (!codexBridge) throw new Error('Codex integration is unavailable');
    const request = requireObject(input);
    if (typeof request.caseId !== 'string' || typeof request.message !== 'string') {
      throw new Error('Invalid Device DNA question');
    }
    return codexBridge.queueInvestigation({ caseId: request.caseId, message: request.message });
  });
  handle('deviceDna:codex-cancel', (input) => {
    if (!codexBridge) return { cancelled: false };
    const request = requireObject(input);
    if (typeof request.runId !== 'string') throw new Error('Invalid Device DNA run');
    return codexBridge.cancel(request.runId);
  });
  handle('deviceDna:install-codex', async () => {
    if (typeof openExternal !== 'function') throw new Error('Codex installer link is unavailable');
    await openExternal('https://chatgpt.com/download/');
    return { opened: true };
  });
  handle('deviceDna:open-codex', async () => {
    if (typeof openExternal !== 'function') throw new Error('Codex launcher is unavailable');
    await openExternal('codex://threads/new');
    return { opened: true };
  });

  const canPush = () => !!mainWindow
    && !mainWindow.isDestroyed()
    && isTrustedRendererUrl(mainWindow.webContents.getURL(), expectedRendererUrl);
  const pushWorkspace = ({ reason, workspace }) => {
    if (!canPush()) return;
    mainWindow.webContents.send('deviceDna:event', { reason, workspace });
  };
  service.on('workspace-changed', pushWorkspace);
  const pushCodexEvent = (payload) => {
    if (!canPush()) return;
    mainWindow.webContents.send('deviceDna:codex-event', payload);
    mainWindow.webContents.send('deviceDna:ai-event', payload);
  };
  codexBridge?.on('event', pushCodexEvent);
  const pushConnectionState = (payload) => {
    if (!canPush()) return;
    mainWindow.webContents.send('deviceDna:ai-state', payload);
  };
  codexBridge?.on('state', pushConnectionState);
  mainWindow.once('closed', () => {
    service.off('workspace-changed', pushWorkspace);
    codexBridge?.off('event', pushCodexEvent);
    Promise.resolve(codexBridge?.stop?.()).catch(() => {});
    codexBridge?.off('state', pushConnectionState);
  });
}

module.exports = {
  isTrustedDeviceDnaEvent,
  isTrustedRendererUrl,
  registerDeviceDnaHandlers,
};
