import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimatedDisclosure } from './DeviceDnaPrimitives';

describe('AnimatedDisclosure', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.documentElement.dataset.motion = 'full';
  });

  it('makes closing content inert immediately, then unmounts it after the exit animation', () => {
    vi.useFakeTimers();
    document.documentElement.dataset.motion = 'full';
    render(
      <AnimatedDisclosure summary={<span>Inspect details</span>} defaultOpen>
        <button type="button">Focusable detail</button>
      </AnimatedDisclosure>,
    );

    const trigger = screen.getByRole('button', { name: /Inspect details/ });
    const panel = document.getElementById(trigger.getAttribute('aria-controls'));
    expect(screen.getByRole('button', { name: 'Focusable detail' })).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(panel).toHaveAttribute('aria-hidden', 'true');
    expect(panel).toHaveAttribute('inert');
    expect(screen.queryByRole('button', { name: 'Focusable detail' })).not.toBeInTheDocument();
    expect(panel.querySelector('button')).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(340));
    expect(panel.querySelector('button')).not.toBeInTheDocument();
  });
});
