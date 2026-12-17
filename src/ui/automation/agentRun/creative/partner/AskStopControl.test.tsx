// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { AskStopControl } from './AskStopControl';

const reduce = (matches: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('AskStopControl', () => {
  it('calls onStop once per press and locks with the stopping label', () => {
    reduce(false);
    const onStop = vi.fn();
    render(<AskStopControl onStop={onStop} label="Stop" stoppingLabel="Stopping…" />);
    const button = screen.getByRole('button', { name: 'Stop' });
    expect(button.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.textContent).toBe('Stopping…');
    expect(button.querySelector('rect')?.getAttribute('style')).toContain('scale(0.6)');
    expect(document.activeElement === button || document.activeElement === document.body).toBe(true);
  });

  it('keeps the glyph still under reduced motion and only changes the label', () => {
    reduce(true);
    render(<AskStopControl onStop={vi.fn()} label="Stop" stoppingLabel="Stopping…" />);
    const button = screen.getByRole('button', { name: 'Stop' });
    fireEvent.click(button);
    expect(button.textContent).toBe('Stopping…');
    expect(button.querySelector('rect')?.getAttribute('style')).toContain('scale(1)');
    expect(button.querySelector('circle')?.getAttribute('stroke-dashoffset')).toBe('0');
  });

  it('adds the Escape hint only when asked', () => {
    reduce(false);
    const { rerender } = render(<AskStopControl onStop={vi.fn()} label="Stop" stoppingLabel="Stopping…" />);
    expect(screen.getByRole('button').getAttribute('aria-keyshortcuts')).toBeNull();
    rerender(<AskStopControl onStop={vi.fn()} label="Stop" stoppingLabel="Stopping…" keyHint />);
    expect(screen.getByRole('button').getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(screen.getByRole('button').getAttribute('title')).toBe('Stop (Esc)');
  });
});
