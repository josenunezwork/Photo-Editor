// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { FontBrowser } from './FontBrowser';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const VALUE = 'Inter, system-ui, sans-serif';

function openBrowser(onChange: (family: string) => void, onSubmit?: () => void, onFormKeyDown?: () => void) {
  const browser = <FontBrowser onChange={onChange} value={VALUE} />;
  render(
    <TooltipProvider>
      {onSubmit
        ? <form onKeyDown={onFormKeyDown} onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>{browser}</form>
        : browser}
    </TooltipProvider>,
  );
  const trigger = screen.getByRole('button', { name: /Font: Sans \(Inter\)/ });
  fireEvent.click(trigger);
  const search = screen.getByRole('searchbox', { name: 'Search font families' });
  return { search, trigger };
}

function typeQuery(search: HTMLElement, query: string) {
  fireEvent.change(search, { target: { value: query } });
  search.focus();
}

describe('FontBrowser Enter in search picks the first match', () => {
  it('picks the first visible family, closes, and returns focus to the trigger', async () => {
    const onChange = vi.fn();
    const { search, trigger } = openBrowser(onChange);
    typeQuery(search, 'mono');

    const firstOption = screen.getAllByRole('option')[0];
    expect(firstOption).toBeDefined();
    const firstLabel = firstOption?.getAttribute('aria-label') ?? '';

    fireEvent.keyDown(search, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledTimes(1);
    const picked = onChange.mock.calls[0]?.[0] as string;
    expect(picked.toLowerCase()).toContain('mono');
    expect(firstLabel.startsWith('Use ')).toBe(true);
    expect(screen.queryByRole('searchbox', { name: 'Search font families' })).toBeNull();
    // Radix restores focus to the trigger on a zero-delay timer after unmount.
    await waitFor(() => expect(globalThis.document.activeElement).toBe(trigger));
  });

  it('does nothing on Enter with an empty query', () => {
    const onChange = vi.fn();
    const { search } = openBrowser(onChange);
    search.focus();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('searchbox', { name: 'Search font families' })).toBeTruthy();
  });

  it('does nothing on Enter while an IME is composing', () => {
    const onChange = vi.fn();
    const { search } = openBrowser(onChange);
    typeQuery(search, 'mono');
    fireEvent.keyDown(search, { key: 'Enter', keyCode: 229 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not submit a surrounding form', () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    const onFormKeyDown = vi.fn();
    const { search } = openBrowser(onChange, onSubmit, onFormKeyDown);
    typeQuery(search, 'mono');
    fireEvent.keyDown(search, { key: 'Enter' });
    // The key must not reach the form's handlers through the portal.
    expect(onFormKeyDown).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('FontBrowser "Clear Search" keeps focus', () => {
  it('moves focus to the search field when the empty state clears', () => {
    const onChange = vi.fn();
    const { search } = openBrowser(onChange);
    typeQuery(search, 'zzzz');
    const clear = screen.getByRole('button', { name: 'Clear Search' });
    clear.focus();
    fireEvent.click(clear);
    expect(screen.queryByRole('button', { name: 'Clear Search' })).toBeNull();
    expect(globalThis.document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search font families' }));
  });
});
