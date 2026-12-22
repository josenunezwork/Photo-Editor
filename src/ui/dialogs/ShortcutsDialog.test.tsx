// @vitest-environment jsdom
//
// The sheet a lost user opens to learn the product could not print its own
// sentences. Fifty-nine rows rendered `sm:grid-cols-2` inside the shared 420px
// dialog surface with every action `truncate`, and `sm:` is a VIEWPORT
// breakpoint — true on every desktop however narrow the surface it lives in —
// so the first hour actually read "Hold to pan…", "Set the clone…" and
// "Ju… Cmd+Home / Cmd+End".
//
// The repair is three decisions by one owner: a 720px surface, the container
// query the stylesheet already ships for exactly this defect class, and a label
// that wraps instead of being cut. The assertions below are the three halves
// together, because any one alone leaves the sheet unreadable: a wider surface
// still truncates, an unclamped label still gets ~180px of two-up column, and
// the container query is inert without `cq-inline` on the body root.
//
// `grid-cols-1` is deliberately ABSENT from the grid. Tailwind emits
// `@layer components` (where `.cq-grid-pair` lives) before `@layer utilities`,
// and both selectors are one class deep, so a `grid-cols-1` utility would win
// the cascade at every container width and pin the sheet to one column —
// silently reverting the item while looking like it implemented it. The three
// shipped `.cq-grid-pair` sites in Agent Run spell it the same way.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SHORTCUTS, TOOL_SHORTCUTS, shortcutGlyphLabel } from '@/lib/shell/keymap';
import { shortcutSectionsForContext } from '@/lib/shell/shortcutHelp';
import { TooltipProvider } from '@/ui/primitives';

import { ShortcutsDialog, formatShortcutChip, isGestureShortcut, shortcutKeyParts } from './ShortcutsDialog';
import { TRANSFORM_SHORTCUT_HELP } from './ShortcutsDialog.copy';

// Radix's focus scope measures its surface; jsdom ships no ResizeObserver.

afterEach(cleanup);

function renderShortcuts(): HTMLElement {
  render(
    <TooltipProvider>
      <ShortcutsDialog context="editor" onOpenChange={vi.fn()} open />
    </TooltipProvider>,
  );

  return screen.getByRole('dialog');
}

/** Every row's action span: the cell that used to be clipped mid-word. */
function actionSpans(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll('kbd')]
    .map((chord) => chord.previousElementSibling)
    .filter((span): span is HTMLElement => span instanceof HTMLElement);
}

describe('ShortcutsDialog shows its own sentences', () => {
  it('gives the sheet a surface wide enough for two readable columns', () => {
    const dialog = renderShortcuts();

    expect(dialog.className).toContain('w-[min(720px,calc(100vw-24px))]');
    // The 420px default is what the seven cut labels were measured inside.
    expect(dialog.className).not.toContain('w-[min(420px,calc(100vw-24px))]');
    // Unchanged, so a short viewport still scrolls the sheet internally.
    expect(dialog.className).toContain('max-h-[calc(100vh-24px)]');
  });

  it('branches the section grid on its own width, not on the viewport', () => {
    const dialog = renderShortcuts();
    const grid = actionSpans(dialog)[0]?.closest('.cq-grid-pair');

    expect(grid).not.toBeNull();
    expect(grid?.className).not.toContain('sm:grid-cols-2');
    // Any `grid-cols-*` utility outranks the container rule; see the header.
    expect(grid?.className ?? '').not.toMatch(/(?:^|[\s:])grid-cols-/u);
    // `.cq-grid-pair` measures its nearest `container-type` ancestor, so the
    // body root has to declare one or the query never fires.
    expect(grid?.closest('.cq-inline')).not.toBeNull();
  });

  it('lets a long action wrap instead of cutting it mid-word', () => {
    const dialog = renderShortcuts();
    const spans = actionSpans(dialog);

    expect(spans.length).toBeGreaterThan(50);
    for (const span of spans) {
      expect(span.className).not.toContain('truncate');
      // A wrapped second line needs its own line box to stay legible.
      expect(span.className).toContain('leading-4');
    }
  });
});

/*
 * The search row uses the `SearchInput` primitive so initial focus reaches the
 * field directly. The behaviour cases below are deliberately markup-agnostic:
 * they find the field and clear button by their accessible names.
 */
describe('ShortcutsDialog search row', () => {
  it('finds the release-to-apply gesture and describes keyboard actions during an active drag', async () => {
    const user = userEvent.setup();
    renderShortcuts();

    await user.type(screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' }), 'transform');

    const action = screen.getByText(TRANSFORM_SHORTCUT_HELP.finishDrag.action);
    expect(action.nextElementSibling?.textContent).toBe(TRANSFORM_SHORTCUT_HELP.finishDrag.shortcut);
    expect(screen.getByText(TRANSFORM_SHORTCUT_HELP.enter).nextElementSibling?.textContent).toBe('Enter');
    expect(screen.getByText(TRANSFORM_SHORTCUT_HELP.escape).nextElementSibling?.textContent).toBe('Esc');
  });

  it('filters the sheet and puts every row back when the search is cleared', async () => {
    const user = userEvent.setup();
    const dialog = renderShortcuts();
    const published = actionSpans(dialog).length;
    const search = screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' });

    await user.type(search, 'pinch');

    expect(actionSpans(dialog).length).toBeLessThan(published);

    await user.click(screen.getByRole('button', { name: 'Clear shortcut search' }));

    expect(actionSpans(dialog).length).toBe(published);
    expect(document.activeElement).toBe(search);
  });

  it('returns focus to search after clearing an empty result', async () => {
    const user = userEvent.setup();
    renderShortcuts();
    const search = screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' });

    await user.type(search, 'no shortcut matches this');
    await user.click(screen.getByRole('button', { name: 'Clear Search' }));

    expect((search as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(search);
  });
});

describe('ShortcutsDialog stays synced with the keymap table', () => {
  it('renders every SHORTCUTS and TOOL_SHORTCUTS entry from KEYBOARD_SHORTCUT_SECTIONS without drift', () => {
    const dialog = renderShortcuts();
    const renderedKbds = [...dialog.querySelectorAll('kbd')].map((node) => node.textContent);
    const sectionShortcuts = shortcutSectionsForContext('editor')
      .flatMap((section) => section.rows)
      .filter((row) => !isGestureShortcut(row.shortcut))
      .map((row) => formatShortcutChip(row.shortcut));

    expect(renderedKbds).toEqual(sectionShortcuts);

    const caps = [...dialog.querySelectorAll('[data-key-cap]')].map((node) => node.textContent);
    for (const shortcut of [...Object.values(SHORTCUTS), ...Object.values(TOOL_SHORTCUTS)]) {
      expect(caps, shortcut).toContain(shortcutGlyphLabel(shortcut));
    }
  });
});

describe('ShortcutsDialog key caps', () => {
  const keys = (chip: string) => shortcutKeyParts(chip).filter((part) => part.kind === 'key').map((part) => part.text);

  it('gives each key its own cap and leaves the words around it plain', () => {
    expect(keys('Home / End')).toEqual(['Home', 'End']);
    expect(keys('Arrow keys / J / K')).toEqual(['Arrow keys', 'J', 'K']);
    expect(keys('] [')).toEqual([']', '[']);
    expect(keys('1–9, 0')).toEqual(['1–9, 0']);
    expect(keys('K · Enter in the empty request box')).toEqual(['K', 'Enter']);
    expect(keys('⌘-click / ⇧⌘-click mask')).toEqual(['⌘-click', '⇧⌘-click']);
    expect(keys('Ctrl+/')).toEqual(['Ctrl+/']);
    expect(keys('⌘/ / /')).toEqual(['⌘/', '/']);
  });

  it('loses nothing: the parts of every printed chip join back into it', () => {
    for (const row of shortcutSectionsForContext('ask').flatMap((section) => section.rows)) {
      const chip = formatShortcutChip(row.shortcut);
      expect(shortcutKeyParts(chip).map((part) => part.text).join('')).toBe(chip);
    }
  });

  it('draws the caps apart in the sheet', () => {
    const dialog = renderShortcuts();
    const row = [...dialog.querySelectorAll('kbd')].find((node) => node.textContent === 'Home / End');
    expect([...(row?.querySelectorAll('[data-key-cap]') ?? [])].map((cap) => cap.textContent)).toEqual(['Home', 'End']);
  });
});

describe('ShortcutsDialog plain wording', () => {
  it('reads the search count as "N of M"', () => {
    const dialog = renderShortcuts();
    const total = shortcutSectionsForContext('editor').flatMap((section) => section.rows).length + 1;

    expect(dialog.textContent).toMatch(/\d+ of \d+/);
    expect(dialog.textContent).not.toMatch(/\d+\/\d+ /);
    expect(total).toBeGreaterThan(0);
  });

  it('shows pointer and touch gestures as plain text, not key chips', () => {
    const dialog = renderShortcuts();
    const kbds = [...dialog.querySelectorAll('kbd')].map((node) => node.textContent);

    for (const gesture of [TRANSFORM_SHORTCUT_HELP.finishDrag.shortcut, 'Pinch or drag with two fingers']) {
      expect(kbds).not.toContain(gesture);
      expect(dialog.textContent).toContain(gesture);
    }
  });

  it('uses the short empty-state body without a recessed bg-input well', async () => {
    const user = userEvent.setup();
    const dialog = renderShortcuts();

    await user.type(screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' }), 'zzzzqq');

    expect(dialog.textContent).toContain('No shortcuts match “zzzzqq”.');
    expect(dialog.textContent).not.toContain('Clear Search to show');
    expect(dialog.querySelector('.bg-input')).toBeNull();
    expect(screen.getByRole('button', { name: 'Clear Search' })).toBeTruthy();
  });
});

describe('ShortcutsDialog dialogParts visual language', () => {
  it('renders a DialogIconTile header, uppercase flat section eyebrows, no bg-input wells, no sub-11px text, and a Close footer', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <TooltipProvider>
        <ShortcutsDialog context="editor" onOpenChange={onOpenChange} open />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(dialog.querySelector('.bg-input')).toBeNull();
    expect(dialog.innerHTML).not.toContain('text-[10px]');

    const headings = [...dialog.querySelectorAll('h3')];
    expect(headings.length).toBeGreaterThan(0);
    for (const heading of headings) {
      expect(heading.className).toContain('uppercase');
      expect(heading.className).toContain('text-[11px]');
    }

    const closeButton = screen.getByRole('button', { name: 'Close' });
    expect(closeButton.className).not.toContain('bg-action');
    await user.click(closeButton);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('uses a single dialog-body scroller with a sticky search row instead of a nested scrollbox', () => {
    const dialog = renderShortcuts();
    const scrollers = [...dialog.querySelectorAll<HTMLElement>('*')].filter((element) =>
      /(?:^|\s)(?:overflow-auto|overflow-y-auto|max-h-\[min\(60vh)/u.test(element.className),
    );
    expect(scrollers).toHaveLength(1);
    const grid = actionSpans(dialog)[0]?.closest('.cq-grid-pair');
    expect(grid?.className ?? '').not.toContain('overflow-y-auto');
    const searchRow = screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' }).closest('.sticky');
    expect(searchRow?.className ?? '').toContain('-top-4');
    expect(searchRow?.className ?? '').toContain('bg-elevated');
  });
});

describe('ShortcutsDialog F1', () => {
  it('closes on F1, the key that opened it, and keeps it from the browser Help', async () => {
    const onOpenChange = vi.fn();
    render(
      <TooltipProvider>
        <ShortcutsDialog context="editor" onOpenChange={onOpenChange} open />
      </TooltipProvider>,
    );
    const search = screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' });
    await userEvent.type(search, '?');
    expect(onOpenChange).not.toHaveBeenCalled();

    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'F1' });
    search.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'F1', shiftKey: true }));
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
