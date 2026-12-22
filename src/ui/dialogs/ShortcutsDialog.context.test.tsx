// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { shortcutGlyphLabel, useGlobalKeymap } from '@/lib/shell/keymap';
import { type ShortcutContext } from '@/lib/shell/shortcutContexts';
import { TooltipProvider } from '@/ui/primitives';

import { ShortcutsDialog, formatShortcutChip } from './ShortcutsDialog';

afterEach(cleanup);

function chords(context: ShortcutContext): string[] {
  render(<TooltipProvider><ShortcutsDialog context={context} onOpenChange={vi.fn()} open /></TooltipProvider>);
  return [...screen.getByRole('dialog').querySelectorAll('kbd')].map((node) => node.textContent ?? '');
}

describe('the shortcut sheet lists the keys of the screen it opened on', () => {
  it('lists a known key for each screen and leaves the others out', () => {
    expect(chords('editor')).toContain(shortcutGlyphLabel('Cmd+K'));
    expect(chords('editor')).not.toContain('1–5');
    cleanup();
    const project = chords('project');
    expect(project).toContain('F2');
    expect(project).toContain('1–5');
    expect(project).not.toContain(shortcutGlyphLabel('Cmd+N'));
    cleanup();
    const hub = chords('hub');
    expect(hub).toContain(shortcutGlyphLabel('Cmd+O'));
    expect(hub).toContain(shortcutGlyphLabel('Cmd+N'));
    expect(hub).toContain(shortcutGlyphLabel('Cmd+K'));
    expect(hub).not.toContain('F2');
    expect(hub).not.toContain('1–5');
    cleanup();
    expect(chords('quicklook')).toContain('B');
    cleanup();
    expect(chords('review')).toContain('J / K');
    cleanup();
    const checking = chords('checking');
    expect(checking).toEqual(expect.arrayContaining(['O', 'L', 'A', 'U', 'Esc']));
    expect(checking).not.toContain('J / K');
    cleanup();
    const ask = chords('ask');
    expect(ask).toContain(shortcutGlyphLabel('Cmd+Enter'));
    expect(ask).toContain(shortcutGlyphLabel('Cmd+K'));
  });

  it('lets unpinned opens switch between Project Hub, Editor, Ask and Projects contexts', async () => {
    const user = userEvent.setup();
    render(<TooltipProvider><ShortcutsDialog onOpenChange={vi.fn()} open /></TooltipProvider>);
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-shortcuts-context]')?.getAttribute('data-shortcuts-context')).toBe('hub');
    expect(screen.getByText('Keys for Project Hub')).toBeTruthy();
    expect(dialog.textContent).toContain('Open file');
    expect(dialog.textContent).toContain('New canvas');

    await user.click(screen.getByRole('radio', { name: 'Project photos' }));
    expect(dialog.querySelector('[data-shortcuts-context]')?.getAttribute('data-shortcuts-context')).toBe('project');
    expect(screen.getByText('Keys for Project photos')).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: 'Ask' }));
    expect(dialog.querySelector('[data-shortcuts-context]')?.getAttribute('data-shortcuts-context')).toBe('ask');
    expect(screen.getByText('Keys for Ask')).toBeTruthy();
    expect(dialog.textContent).toContain('Open Ask');
    expect(dialog.textContent).toContain('Send the request');
    expect(screen.getAllByText('Open Ask')).toHaveLength(1);

    await user.click(screen.getByRole('radio', { name: 'Editor' }));
    expect(dialog.querySelector('[data-shortcuts-context]')?.getAttribute('data-shortcuts-context')).toBe('editor');
    expect(screen.getByText('Keys for Editor')).toBeTruthy();
    expect(dialog.textContent).toContain('New canvas');
  });

  it('goes back to the top when the screen or the search changes', async () => {
    const user = userEvent.setup();
    render(<TooltipProvider><ShortcutsDialog onOpenChange={vi.fn()} open /></TooltipProvider>);
    const scroller = screen.getByRole('dialog').querySelector<HTMLElement>('.overflow-y-auto, .overflow-auto')!;
    expect(scroller.querySelector('[data-shortcuts-context]')).not.toBeNull();
    scroller.scrollTop = 400;
    await user.click(screen.getByRole('radio', { name: 'Editor' }));
    expect(scroller.scrollTop).toBe(0);
    scroller.scrollTop = 400;
    await user.type(screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' }), 'l');
    expect(scroller.scrollTop).toBe(0);
  });

  it('offers no other screen while Quick Look pins the sheet', async () => {
    const user = userEvent.setup();
    render(<TooltipProvider><ShortcutsDialog context="quicklook" onOpenChange={vi.fn()} open /></TooltipProvider>);
    await user.type(screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' }), 'rate the');
    expect(screen.getByText('No shortcuts match “rate the”.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show \d+ in/ })).toBeNull();
  });
});

describe('key caps', () => {

  it('keeps one convention across arrow and pointer chords on Mac and non-Mac', () => {
    expect(formatShortcutChip('Shift+Arrows', 'MacIntel')).toBe('⇧Arrows');
    expect(formatShortcutChip('Shift+Arrows', 'Win32')).toBe('Shift+Arrows');
    expect(formatShortcutChip('Space+drag', 'MacIntel')).toBe('Space-drag');
    expect(formatShortcutChip('Space+drag', 'Win32')).toBe('Space+drag');
    expect(formatShortcutChip('Cmd++', 'MacIntel')).toBe('⌘+');
    expect(formatShortcutChip('Cmd++', 'Win32')).toBe('Ctrl++');
    expect(formatShortcutChip('Cmd+click', 'MacIntel')).toBe('⌘-click');
    expect(formatShortcutChip('Cmd+click', 'Win32')).toBe('Ctrl+click');
  });
});

describe('the "?" key', () => {
  const press = (target: EventTarget) => {
    const event = new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  const mount = () => {
    const toggleShortcuts = vi.fn();
    renderHook(() => useGlobalKeymap(null, { toggleShortcuts } as never));
    return toggleShortcuts;
  };

  it('opens the sheet from the page and not while typing in a field', () => {
    const toggleShortcuts = mount();
    const field = document.createElement('input');
    document.body.append(field);
    press(field);
    expect(toggleShortcuts).not.toHaveBeenCalled();
    press(document.body);
    expect(toggleShortcuts).toHaveBeenCalledTimes(1);
    field.remove();
  });
});
