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

import { TooltipProvider } from '@/ui/primitives';

import { ShortcutsDialog } from './ShortcutsDialog';

// Radix's focus scope measures its surface; jsdom ships no ResizeObserver.
class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

afterEach(cleanup);

function renderShortcuts(): HTMLElement {
  render(
    <TooltipProvider>
      <ShortcutsDialog onOpenChange={vi.fn()} open />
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
 * The search row, which is still hand-rolled.
 *
 * dialogs-and-forms-6 would replace it with the `SearchInput` primitive, but
 * that primitive exposes no ref at this base and R7-A owns the file, so a swap
 * here would silently drop the initial-focus fix above and adopt a 20px input
 * inside a 28px frame — the defect the swap exists to escape. The item's own
 * fallback therefore ships only the tablet floor, on the row as it stands.
 *
 * The behaviour case below is deliberately markup-agnostic: it finds the field
 * by its accessible name and the clear button by its, so it survives the swap
 * unchanged and is the receipt root can re-run after merging R7-A.
 */
describe('ShortcutsDialog search row', () => {
  it('gives the field and its frame a coarse-pointer height', () => {
    renderShortcuts();

    const field = screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' });

    expect(field.className).toContain('[@media(pointer:coarse)]:h-9');
    expect(field.closest('div')?.className).toContain('[@media(pointer:coarse)]:h-11');
  });

  it('filters the sheet and puts every row back when the search is cleared', async () => {
    const user = userEvent.setup();
    const dialog = renderShortcuts();
    const published = actionSpans(dialog).length;

    await user.type(screen.getByRole('searchbox', { name: 'Search keyboard shortcuts' }), 'pinch');

    expect(actionSpans(dialog).length).toBeLessThan(published);

    await user.click(screen.getByRole('button', { name: 'Clear shortcut search' }));

    expect(actionSpans(dialog).length).toBe(published);
  });
});
