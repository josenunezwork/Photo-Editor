// @vitest-environment jsdom
// Real Tooltip on purpose: Toolbar.test.tsx mocks it, which would hide the open state.
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { Toolbar } from './Toolbar';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const visibleTip = () => [...document.querySelectorAll('[data-gimpshop-tooltip]')]
  .find((el) => el.getAttribute('data-state') !== 'closed' && /^Foreground\b/.test(el.textContent ?? '')) ?? null;

describe('Toolbar swatch tooltip', () => {
  it('opens on hover when the picker is closed', () => {
    vi.useFakeTimers();
    render(<TooltipProvider><Toolbar /></TooltipProvider>);
    const swatch = document.querySelector<HTMLElement>('button[data-color-swatch][aria-label^="Foreground color"]')!;
    fireEvent.pointerMove(swatch, { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(600); });
    expect(visibleTip()).not.toBeNull();
    // One tip says everything: the swatch's own hex tip gives way to the toolbar's.
    expect([...document.querySelectorAll('[data-gimpshop-tooltip]')].filter((el) => el.getAttribute('data-state') !== 'closed')).toHaveLength(1);
  });

  it('stays shut while the picker is open and does not reappear after the pointer leaves', () => {
    vi.useFakeTimers();
    render(<TooltipProvider><Toolbar /></TooltipProvider>);
    const swatch = document.querySelector<HTMLElement>('button[data-color-swatch][aria-label^="Foreground color"]')!;
    fireEvent.click(swatch);
    fireEvent.pointerMove(swatch, { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(600); });
    expect(visibleTip()).toBeNull();
    fireEvent.click(swatch);
    act(() => { vi.advanceTimersByTime(600); });
    fireEvent.pointerLeave(swatch, { pointerType: 'mouse' });
    fireEvent.focusOut(swatch);
    act(() => { vi.advanceTimersByTime(600); });
    expect(visibleTip()).toBeNull();
  });
});
