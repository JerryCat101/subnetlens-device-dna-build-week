import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DeviceDnaHelpPage from './DeviceDnaHelpPage';

describe('DeviceDnaHelpPage', () => {
  const listeners = [];

  afterEach(() => {
    listeners.splice(0).forEach(([name, listener]) => window.removeEventListener(name, listener));
  });

  function watch(page) {
    const listener = vi.fn();
    const name = 'navigate-to-' + page;
    window.addEventListener(name, listener);
    listeners.push([name, listener]);
    return listener;
  }

  it('explains the Codex path, recorded fallback, and privacy boundary plainly', () => {
    render(<DeviceDnaHelpPage />);

    expect(screen.getByRole('heading', { name: /Understand an unknown device/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Connect with Codex on this PC' })).toBeInTheDocument();
    expect(screen.getByText(/Nothing connects merely because the app opened/i)).toBeInTheDocument();
    expect(screen.getByText(/recorded sample is synthetic/i)).toBeInTheDocument();
    expect(screen.getByText(/Raw device identifiers.*remain on this PC/i)).toBeInTheDocument();
    expect(screen.getByText(/Model processing still uses OpenAI through Codex/i)).toBeInTheDocument();
    expect(screen.getByText(/Prefer your own API key/i)).toBeInTheDocument();
    expect(screen.getByText(/encrypted with Windows safeStorage/i)).toBeInTheDocument();
    expect(screen.getByText(/Credentials are excluded/i)).toBeInTheDocument();
  });

  it.each([
    ['Open Device DNA', 'device-dna'],
    ['Scan the network', 'map'],
    ['Open Devices', 'devices'],
  ])('routes %s to the focused custom-edition surface', (buttonName, page) => {
    const listener = watch(page);
    render(<DeviceDnaHelpPage />);

    fireEvent.click(screen.getAllByRole('button', { name: new RegExp('^' + buttonName, 'i') })[0]);

    expect(listener).toHaveBeenCalledTimes(1);
  });
});

