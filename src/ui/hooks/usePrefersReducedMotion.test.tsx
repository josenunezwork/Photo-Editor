// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { REDUCED_MOTION_QUERY, usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';

interface FakeQuery {
  matches: boolean;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
  fire: () => void;
  listenerCount: () => number;
}

function fakeQuery(matches: boolean): FakeQuery {
  const listeners = new Set<() => void>();
  return {
    matches,
    addEventListener: (_type, listener) => { listeners.add(listener); },
    removeEventListener: (_type, listener) => { listeners.delete(listener); },
    fire: () => listeners.forEach((listener) => listener()),
    listenerCount: () => listeners.size,
  };
}

function Probe() {
  return <span data-testid="reduced">{usePrefersReducedMotion() ? 'yes' : 'no'}</span>;
}

function reducedText(): string {
  return screen.getByTestId('reduced').textContent ?? '';
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('usePrefersReducedMotion', () => {
  it('reads the preference on mount', () => {
    const query = fakeQuery(true);
    vi.stubGlobal('matchMedia', vi.fn(() => query));

    render(<Probe />);
    expect(reducedText()).toBe('yes');
    expect(window.matchMedia).toHaveBeenCalledWith(REDUCED_MOTION_QUERY);
  });

  it('tracks a preference change and unsubscribes on unmount', () => {
    const query = fakeQuery(false);
    vi.stubGlobal('matchMedia', vi.fn(() => query));

    const view = render(<Probe />);
    expect(reducedText()).toBe('no');

    act(() => {
      query.matches = true;
      query.fire();
    });
    expect(reducedText()).toBe('yes');

    view.unmount();
    expect(query.listenerCount()).toBe(0);
  });

  it('defaults to motion-allowed where matchMedia is unavailable', () => {
    vi.stubGlobal('matchMedia', undefined);
    render(<Probe />);
    expect(reducedText()).toBe('no');
  });

  it('still reads the initial value when the query cannot be subscribed to', () => {
    // Some embedders expose a MediaQueryList without the EventTarget methods.
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    render(<Probe />);
    expect(reducedText()).toBe('yes');
  });
});
