// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { shortcutGlyphLabel, useGlobalKeymap } from '@/lib/shell/keymap';
import { shortcutSectionsForContext } from '@/lib/shell/shortcutHelp';
import { detectShortcutContext, type ShortcutContext } from '@/lib/shell/shortcutContexts';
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

  it('names the screen and searches only its keys', () => {
    render(<TooltipProvider><ShortcutsDialog context="quicklook" onOpenChange={vi.fn()} open /></TooltipProvider>);
    expect(screen.getByText('Keys for Quick Look')).toBeTruthy();
    // The count is said once, by the search field ("11 of 11"), not again in the subtitle.
    expect(screen.getByText('11 of 11')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).not.toMatch(/\d+ shortcuts/);
    expect(screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Shortcut context' })).toBeNull();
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

  it('points an empty search at the screen that has the key, keeping the words and the caret', async () => {
    const user = userEvent.setup();
    render(<TooltipProvider><ShortcutsDialog onOpenChange={vi.fn()} open /></TooltipProvider>);
    await user.click(screen.getByRole('radio', { name: 'Editor' }));
    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search keyboard shortcuts' });
    await user.type(search, 'rate the');
    expect(screen.getByText('No Editor shortcuts match “rate the”.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show 1 in Project photos' }));
    expect(screen.getByText('Rate the photo')).toBeTruthy();
    expect(search.value).toBe('rate the');
    expect(document.activeElement).toBe(search);
  });

  it('offers the other screens’ keys beside matches here, counting a shared key once', async () => {
    const user = userEvent.setup();
    render(<TooltipProvider><ShortcutsDialog onOpenChange={vi.fn()} open /></TooltipProvider>);
    await user.click(screen.getByRole('radio', { name: 'Editor' }));
    expect(screen.queryByRole('button', { name: /more in/ })).toBeNull();
    await user.type(screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' }), 'rate');
    expect(screen.getByText('Desaturate')).toBeTruthy();
    // Ask lists every editor key too, so it has nothing more to show.
    expect(screen.queryByRole('button', { name: /more in Ask/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Show \d+ more in Project photos$/ }));
    expect(screen.getByText('Rate the photo')).toBeTruthy();
  });

  it('keeps one height for an unpinned sheet, and its own for Quick Look', () => {
    const view = render(<TooltipProvider><ShortcutsDialog onOpenChange={vi.fn()} open /></TooltipProvider>);
    expect(screen.getByRole('dialog').className).toContain('h-[min(720px,calc(100vh-24px))]');
    view.unmount();
    render(<TooltipProvider><ShortcutsDialog context="quicklook" onOpenChange={vi.fn()} open /></TooltipProvider>);
    expect(screen.getByRole('dialog').className).not.toContain('h-[min(720px');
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
    await user.type(screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' }), 'rename the');
    expect(screen.getByText('No shortcuts match “rename the”.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show \d+ in/ })).toBeNull();
  });

  it('reads the screen from the markers the screens carry', () => {
    document.body.innerHTML = '';
    expect(detectShortcutContext(document, false)).toBe('editor');
    expect(detectShortcutContext(document, true)).toBe('hub');
    document.body.innerHTML = '<div data-project-detail="p1"></div>';
    expect(detectShortcutContext(document, true)).toBe('project');
    document.body.innerHTML = '<div data-ask-stage="true"></div>';
    expect(detectShortcutContext(document, false)).toBe('ask');
    document.body.innerHTML = '<section data-project-method-review="ready"></section>';
    expect(detectShortcutContext(document, true)).toBe('review');
    document.body.innerHTML = '<div data-project-detail="p1"><section data-catalogue-check-strip="job" tabindex="0"></section></div>';
    expect(detectShortcutContext(document, true)).toBe('project');
    document.querySelector<HTMLElement>('[data-catalogue-check-strip]')!.focus();
    expect(detectShortcutContext(document, true)).toBe('checking');
    document.body.innerHTML = '<section data-project-method-review="ready"></section><div data-project-quick-look="true"></div>';
    expect(detectShortcutContext(document, true)).toBe('quicklook');
    document.body.innerHTML = '';
  });
});

describe('key caps', () => {
  it('uses glyphs on a Mac and words elsewhere', () => {
    expect(shortcutGlyphLabel('Alt+Shift+Cmd+E', 'MacIntel')).toBe('⌥⇧⌘E');
    expect(shortcutGlyphLabel('Alt+Shift+Cmd+E', 'Win32')).toBe('Ctrl+Alt+Shift+E');
    expect(shortcutGlyphLabel('Cmd+Home / Cmd+End', 'MacIntel')).toBe('⌘Home / ⌘End');
    expect(shortcutGlyphLabel('Alt+click mask', 'MacIntel')).toBe('Alt+click mask');
  });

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

  it('renders a Shift+Arrows row with a Mac glyph chip and non-Mac words', () => {
    const platformSpy = vi.spyOn(window.navigator, 'platform', 'get');
    try {
      platformSpy.mockReturnValue('MacIntel');
      render(<TooltipProvider><ShortcutsDialog context="editor" onOpenChange={vi.fn()} open /></TooltipProvider>);
      const macEditorRow = screen.getByText('Nudge by 10 px');
      expect(macEditorRow.nextElementSibling?.tagName).toBe('KBD');
      expect(macEditorRow.nextElementSibling?.textContent).toBe('⇧Arrows');
      cleanup();

      render(<TooltipProvider><ShortcutsDialog context="project" onOpenChange={vi.fn()} open /></TooltipProvider>);
      const macProjectRow = screen.getByText('Add photos to the selection while moving');
      expect(macProjectRow.nextElementSibling?.tagName).toBe('KBD');
      expect(macProjectRow.nextElementSibling?.textContent).toBe('⇧Arrows');
      cleanup();

      platformSpy.mockReturnValue('Win32');
      render(<TooltipProvider><ShortcutsDialog context="editor" onOpenChange={vi.fn()} open /></TooltipProvider>);
      const winEditorRow = screen.getByText('Nudge by 10 px');
      expect(winEditorRow.nextElementSibling?.tagName).toBe('KBD');
      expect(winEditorRow.nextElementSibling?.textContent).toBe('Shift+Arrows');
      cleanup();

      render(<TooltipProvider><ShortcutsDialog context="project" onOpenChange={vi.fn()} open /></TooltipProvider>);
      const winProjectRow = screen.getByText('Add photos to the selection while moving');
      expect(winProjectRow.nextElementSibling?.tagName).toBe('KBD');
      expect(winProjectRow.nextElementSibling?.textContent).toBe('Shift+Arrows');

      const allContexts: readonly ShortcutContext[] = ['editor', 'hub', 'project', 'quicklook', 'checking', 'review', 'ask'];
      for (const context of allContexts) {
        for (const section of shortcutSectionsForContext(context)) {
          for (const row of section.rows) {
            expect(formatShortcutChip(row.shortcut, 'MacIntel'), `${context}: ${row.shortcut}`)
              .not.toMatch(/\b(?:Ctrl|Alt|Option|Shift|Cmd)\+/);
          }
        }
      }
    } finally {
      platformSpy.mockRestore();
    }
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

describe('mouse gestures on a Mac', () => {
  it('shows glyph chips, not "Alt+" words, in Canvas and Pointer', async () => {
    vi.resetModules();
    vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const { ShortcutsDialog: MacDialog } = await import('./ShortcutsDialog');
    const { TooltipProvider: Tips } = await import('@/ui/primitives');
    render(<Tips><MacDialog context="editor" onOpenChange={vi.fn()} open /></Tips>);
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text).not.toMatch(/Alt\+(click|drag)/);
    expect(text).not.toMatch(/Cmd\+(Shift\+|Alt\+)*click/);
    expect(text).not.toContain('Shift+Arrows');
    expect(text).not.toContain('Space+drag');
    expect(text).toContain('⇧Arrows');
    expect(text).toContain('Space-drag');
    expect(text).toContain('⌥-click');
    expect(text).toContain('⌥-drag mask');
    vi.restoreAllMocks();
  });
});
