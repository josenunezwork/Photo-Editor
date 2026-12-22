// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { FontBrowser } from './FontBrowser';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FontBrowser opening position', () => {
  it('opens with the font in use centred in the list', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.getAttribute('role') === 'listbox') return new DOMRect(0, 100, 300, 380);
      if (this.getAttribute('aria-selected') === 'true') return new DOMRect(0, 900, 300, 42);
      return new DOMRect(0, 0, 0, 0);
    });
    render(<TooltipProvider><FontBrowser onChange={vi.fn()} value="Verdana, Geneva, sans-serif" /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Font: Verdana/ }));
    expect(screen.getByRole('option', { selected: true })).toBeTruthy();
    expect(screen.getByRole('listbox', { name: 'Font families' }).scrollTop).toBe(631);
  });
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
