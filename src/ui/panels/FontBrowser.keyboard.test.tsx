// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { FontBrowser } from './FontBrowser';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FontBrowser search-to-results keyboard handoff', () => {
  it('focuses the filtered result with ArrowDown without choosing a font', () => {
    const onChange = vi.fn();
    render(<TooltipProvider><FontBrowser onChange={onChange} value="Inter, system-ui, sans-serif" /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Font: Sans \(Inter\)/ }));
    expect(screen.getByRole('dialog', { name: 'Font browser' })).toBeTruthy();

    const search = screen.getByRole('searchbox', { name: 'Search font families' });
    fireEvent.change(search, { target: { value: 'verdana' } });
    search.focus();
    fireEvent.keyDown(search, { key: 'ArrowDown' });

    const option = screen.getByRole('option', { name: /Use Verdana/ });
    expect(globalThis.document.activeElement).toBe(option);
    expect(option.getAttribute('tabindex')).toBe('0');
    expect(onChange).not.toHaveBeenCalled();
  });
});
