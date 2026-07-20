import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

import { describe, expect, it, vi } from 'vitest';

const nodeRequire = createRequire(import.meta.url);
const {
  isTrustedDeviceDnaEvent,
  isTrustedRendererUrl,
  registerDeviceDnaHandlers,
} = nodeRequire('./deviceDna.ipc.js');

function createWindow(url = 'http://127.0.0.1:5174/') {
  const mainFrame = { url };
  const webContents = {
    getURL: vi.fn(() => url),
    mainFrame,
    send: vi.fn(),
  };
  return {
    isDestroyed: vi.fn(() => false),
    once: vi.fn(),
    webContents,
  };
}

describe('Device DNA renderer trust boundary', () => {
  it('accepts only the configured renderer entry point', () => {
    expect(isTrustedRendererUrl(
      'http://127.0.0.1:5174/#/device-dna',
      'http://127.0.0.1:5174/',
    )).toBe(true);
    expect(isTrustedRendererUrl(
      'http://127.0.0.1:5174/other',
      'http://127.0.0.1:5174/',
    )).toBe(false);
    expect(isTrustedRendererUrl(
      'http://localhost:5174/',
      'http://127.0.0.1:5174/',
    )).toBe(false);
    expect(isTrustedRendererUrl(
      'https://attacker.invalid/',
      'http://127.0.0.1:5174/',
    )).toBe(false);
    expect(isTrustedRendererUrl('', 'http://127.0.0.1:5174/')).toBe(false);
  });

  it('requires the main window sender and its main frame', () => {
    const mainWindow = createWindow();
    const trustedEvent = {
      sender: mainWindow.webContents,
      senderFrame: mainWindow.webContents.mainFrame,
    };

    expect(isTrustedDeviceDnaEvent(
      trustedEvent,
      mainWindow,
      'http://127.0.0.1:5174/',
    )).toBe(true);
    expect(isTrustedDeviceDnaEvent(
      { ...trustedEvent, sender: {} },
      mainWindow,
      'http://127.0.0.1:5174/',
    )).toBe(false);
    expect(isTrustedDeviceDnaEvent(
      { ...trustedEvent, senderFrame: { url: 'http://127.0.0.1:5174/' } },
      mainWindow,
      'http://127.0.0.1:5174/',
    )).toBe(false);
  });

  it('does not expose a direct arm channel and rejects calls from untrusted frames', async () => {
    const handlers = new Map();
    const ipcMain = {
      handle: vi.fn((channel, handler) => handlers.set(channel, handler)),
    };
    const mainWindow = createWindow();
    const service = Object.assign(new EventEmitter(), {
      getWorkspace: vi.fn(() => ({ mode: 'demo' })),
      getVerifiedSample: vi.fn(() => ({ kind: 'recorded-synthetic-result' })),
      setMode: vi.fn(),
      selectCase: vi.fn(),
      prepareLiveDevice: vi.fn(),
      resolveApproval: vi.fn(),
      resetDemo: vi.fn(),
      forgetRule: vi.fn(() => ({ forgotten: true })),
    });
    const bridge = Object.assign(new EventEmitter(), {
      cancel: vi.fn(),
      clearHistory: vi.fn(),
      getStatus: vi.fn(() => ({ ready: true })),
      startInvestigation: vi.fn(),
      queueInvestigation: vi.fn(() => ({ runId: 'reservation-1', started: true, preparing: true })),
      stop: vi.fn(),
    });
    const openExternal = vi.fn(async () => undefined);

    registerDeviceDnaHandlers(ipcMain, mainWindow, service, bridge, {
      expectedRendererUrl: 'http://127.0.0.1:5174/',
      openExternal,
    });

    expect(handlers.has('deviceDna:arm')).toBe(false);
    expect(handlers.has('deviceDna:workspace')).toBe(true);

    const untrusted = {
      sender: mainWindow.webContents,
      senderFrame: { url: 'https://attacker.invalid/' },
    };
    expect(() => handlers.get('deviceDna:workspace')(untrusted))
      .toThrow('Untrusted Device DNA renderer');
    expect(service.getWorkspace).not.toHaveBeenCalled();

    const trusted = {
      sender: mainWindow.webContents,
      senderFrame: mainWindow.webContents.mainFrame,
    };
    expect(handlers.get('deviceDna:workspace')(trusted)).toEqual({ mode: 'demo' });
    expect(service.getWorkspace).toHaveBeenCalledOnce();
    expect(handlers.get('deviceDna:verified-sample')(trusted)).toEqual({ kind: 'recorded-synthetic-result' });
    expect(handlers.get('deviceDna:forget-rule')(trusted, { ruleId: 'custom-123' })).toEqual({ forgotten: true });
    expect(service.forgetRule).toHaveBeenCalledWith('custom-123');
    expect(handlers.get('deviceDna:codex-status')(trusted, { force: true })).toEqual({ ready: true });
    expect(bridge.getStatus).toHaveBeenCalledWith({ force: true });
    expect(() => handlers.get('deviceDna:codex-status')(trusted, { force: 'yes' }))
      .toThrow('Invalid Device DNA status request');
    expect(handlers.get('deviceDna:codex-send')(trusted, { caseId: 'case-1', message: 'Identify it.' }))
      .toEqual({ runId: 'reservation-1', started: true, preparing: true });
    expect(bridge.queueInvestigation).toHaveBeenCalledWith({ caseId: 'case-1', message: 'Identify it.' });
    await handlers.get('deviceDna:mode')(trusted, 'live');
    await handlers.get('deviceDna:select')(trusted, 'case-2');
    await handlers.get('deviceDna:reset-demo')(trusted);
    await expect(handlers.get('deviceDna:install-codex')(trusted)).resolves.toEqual({ opened: true });
    await expect(handlers.get('deviceDna:open-codex')(trusted)).resolves.toEqual({ opened: true });
    expect(openExternal).toHaveBeenNthCalledWith(1, 'https://chatgpt.com/download/');
    expect(openExternal).toHaveBeenNthCalledWith(2, 'codex://threads/new');
    expect(bridge.clearHistory).toHaveBeenCalledTimes(3);
  });

  it('rejects a destroyed main window', () => {
    const mainWindow = createWindow();
    mainWindow.isDestroyed.mockReturnValue(true);
    expect(isTrustedDeviceDnaEvent({
      sender: mainWindow.webContents,
      senderFrame: mainWindow.webContents.mainFrame,
    }, mainWindow, 'http://127.0.0.1:5174/')).toBe(false);
  });
});
