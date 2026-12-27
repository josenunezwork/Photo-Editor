// @vitest-environment jsdom
import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { keepWordsForSearch } from '@/lib/shell/searchFromMenu';
import { usePaletteHeadStart } from './usePaletteHeadStart';

afterEach(() => { cleanup(); document.body.replaceChildren(); });

describe('usePaletteHeadStart', () => {
  it('keeps letters typed before the search arrives, away from the tools, and forgets them on the next open', () => {
    const tools = vi.fn();
    window.addEventListener('keydown', tools);
    const { result, rerender } = renderHook(({ open }) => usePaletteHeadStart(open), { initialProps: { open: true } });
    for (const key of ['b', 'l', 'x', 'Backspace', 'u']) fireEvent.keyDown(document.body, { key });
    expect(result.current()).toBe('blu');
    expect(tools).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    expect(tools).toHaveBeenCalledTimes(2);

    rerender({ open: false });
    fireEvent.keyDown(document.body, { key: 'b' });
    expect(tools).toHaveBeenCalledTimes(3);
    rerender({ open: true });
    expect(result.current()).toBe('');
    window.removeEventListener('keydown', tools);
  });

  it('leaves every key alone once a dialog is up', () => {
    const { result } = renderHook(() => usePaletteHeadStart(true));
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    expect(fireEvent.keyDown(dialog, { key: 'r' })).toBe(true);
    expect(result.current()).toBe('');
  });

  it('delivers pre-filled search words immediately even before the parent layout effect runs', () => {
    const { result } = renderHook(({ open }) => usePaletteHeadStart(open), { initialProps: { open: false } });
    keepWordsForSearch('light');
    expect(result.current()).toBe('light');
  });
});
