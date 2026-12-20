// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { TooltipProvider } from '@/ui/primitives';

import { ContextualActionBar } from './ContextualActionBar';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The strip's right inset used to come from a private `panelWidth + 16`
 * computed in MenuBar, which knew about the panel dock and nothing else — so
 * with Ask in column presentation the strip ran underneath the Ask column, and
 * at 1024 the notification bell was painted on its own "Hide". AppShell already
 * publishes `--editor-right-gutter`, which mirrors the stage's grid template
 * branch for branch.
 *
 * jsdom applies no stylesheet, so the resolved pixel is root's browser pass.
 * What is falsifiable here is the expression: which variable the strip reads,
 * that it reserves the bell's column, and that the collapsed and expanded
 * states place themselves identically — the strip visibly jumps when they
 * drift, and they were two separate literals before this round.
 */
afterEach(cleanup);

function command(): PaletteCommand {
  return { enabled: true, group: 'Edit', id: 'editor.edit.undo', run: vi.fn(), title: 'Undo' };
}

const SUGGESTION: ContextualCommandSuggestion = {
  command: command(),
  label: 'Undo the last step',
  rationale: 'You just painted a stroke.',
};

function placementSeat(collapsed: boolean): HTMLElement {
  const { container } = render(
    <TooltipProvider>
      <ContextualActionBar
        collapsed={collapsed}
        commandCount={12}
        onCollapsedChange={vi.fn()}
        onMoreActions={vi.fn()}
        onRun={vi.fn()}
        suggestions={[SUGGESTION]}
      />
    </TooltipProvider>,
  );
  const root = container.querySelector<HTMLElement>('[data-contextual-action-seat="true"]');

  expect(root).not.toBeNull();

  return root!;
}

describe('contextual action bar placement', () => {
  it('takes its right inset from the stage gutter, not from a private panel width', () => {
    const expanded = placementSeat(false).className;

    // E2-1: the strip is the bottom-centre seat of the view bar's own row, so
    // its right inset is the gutter, the bar's inset, the bar's MEASURED width
    // and the bell's and Jobs capsule's columns; one expression for both pointers.
    expect(expanded).toContain('sm:right-[calc(var(--editor-right-gutter,0px)+0.75rem+var(--canvas-view-bar-w,0px)+8rem)]');
    expect(expanded).toContain('sm:bottom-3');
    expect(expanded).not.toContain('+4rem)]');
    expect(expanded).not.toContain('(pointer:coarse)]:right-[');
    // MenuBar's private offset and the custom property it fed are both gone.
    expect(expanded).not.toContain('--contextual-action-right');
  });

  it('sits above the Jobs launcher on the phone tier of the same corner stack', () => {
    // 11.5rem = the launcher's 8.25rem plus a 44px control (2.75rem) and air,
    // lifted by the same peek inset that lifts the launcher (UX10 F1).
    const expanded = placementSeat(false).className;
    expect(expanded).toContain('bottom-[calc(var(--statusbar-h)+11.5rem+var(--agent-canvas-reply-peek-inset,0px))]');
    expect(expanded).not.toContain('+96px)');
  });

  it('reserves a full row at the same bottom edge in both disclosure states', () => {
    const expanded = placementSeat(false);
    const collapsed = placementSeat(true);
    expect(collapsed.className).toBe(expanded.className);
    expect(expanded.classList.contains('min-h-11')).toBe(true);
    expect(expanded.classList.contains('items-end')).toBe(true);
    expect(expanded.classList.contains('pointer-events-none')).toBe(true);
    expect(expanded.querySelector('[data-contextual-action-bar]')).not.toBeNull();
    expect(collapsed.querySelector('[data-contextual-action-bar-collapsed]')).not.toBeNull();
  });

  it('carries no inline style, so nothing can re-introduce a second source of truth', () => {
    const { container } = render(
      <TooltipProvider>
        <ContextualActionBar
          collapsed
          commandCount={12}
          onCollapsedChange={vi.fn()}
          onMoreActions={vi.fn()}
          onRun={vi.fn()}
          suggestions={[SUGGESTION]}
        />
      </TooltipProvider>,
    );

    expect((container.firstElementChild as HTMLElement).getAttribute('style')).toBeNull();
  });

  it('says the rationale once — in the tooltip and the accessible name, not as a second line on the chip', () => {
    // UX11: the second line truncated mid-sentence at every measured viewport
    // and made the strip taller than the gap below the Jobs launcher's seat.
    const { container } = render(
      <TooltipProvider>
        <ContextualActionBar
          collapsed={false}
          commandCount={12}
          onCollapsedChange={vi.fn()}
          onMoreActions={vi.fn()}
          onRun={vi.fn()}
          suggestions={[SUGGESTION]}
        />
      </TooltipProvider>,
    );
    const chip = container.querySelector('[data-contextual-action]');

    expect(chip?.textContent).toBe('Undo the last step');
    expect(chip?.getAttribute('aria-label')).toBe('Run Undo the last step. You just painted a stroke.');
  });

  it('E2-1: gives way to the instant-effect pill instead of stacking under it', () => {
    // The pill renders its seat into the same portal; while it is there the
    // strip's seat hides, so the bottom-centre seat holds one bar at a time.
    expect(placementSeat(false).classList.contains('[:has(>[data-instant-effect-pill-seat])>&]:hidden')).toBe(true);
  });

  it('E2-1: draws ghost buttons sized to their labels, one coral Ask and an icon close', () => {
    const { container } = render(
      <TooltipProvider>
        <ContextualActionBar
          ask={{ ariaLabel: 'Ask… Open Ask', label: 'Ask…', tooltip: 'Open Ask' }}
          collapsed={false}
          commandCount={12}
          onAsk={vi.fn()}
          onCollapsedChange={vi.fn()}
          onMoreActions={vi.fn()}
          onRun={vi.fn()}
          suggestions={suggestionsOf(2)}
        />
      </TooltipProvider>,
    );
    const section = container.querySelector<HTMLElement>('[data-contextual-action-bar]')!;
    const chips = [...container.querySelectorAll<HTMLElement>('[data-contextual-action]')];
    const ask = container.querySelector<HTMLElement>('[data-contextual-action-ask]')!;
    const close = container.querySelector<HTMLElement>('button[aria-expanded="true"]')!;

    // One floating bar, as wide as what it holds: no slab chips, no flex growth.
    expect(section.classList.contains('floating-material')).toBe(true);
    expect(section.classList.contains('flex-1')).toBe(false);
    for (const chip of chips) {
      expect(chip.classList.contains('h-7')).toBe(true);
      expect([...chip.classList].some((name) => name.startsWith('flex-') || name.startsWith('bg-') || name === 'border')).toBe(false);
    }
    // The first suggestion leads in primary text; the rest are secondary.
    expect(chips[0]!.classList.contains('text-primary')).toBe(true);
    expect(chips[1]!.classList.contains('text-secondary')).toBe(true);
    // Ask is the one coral item, and only its text is coral (`text-ask-hover` clears 4.5:1 on floating glass).
    expect(ask.classList.contains('text-ask-hover')).toBe(true);
    expect(container.querySelectorAll('.text-ask, .text-ask-hover')).toHaveLength(1);
    expect([...ask.classList].some((name) => name.startsWith('bg-') || name.startsWith('border'))).toBe(false);
    // The close keeps its name and state; it is an icon now, not the word.
    expect(close.getAttribute('aria-label')).toBe('Hide contextual actions');
    expect(close.textContent).toBe('');
  });

  it('keeps no muted text on the accent wash', () => {
    // The primary chip is `bg-accent-surface`, which `check-ui-contract` rule 13
    // treats as its own background; `text-muted` measures 4.24 on it, below
    // the 4.5 AA floor.
    const source = readFileSync(join(HERE, 'ContextualActionBar.tsx'), 'utf8');

    for (const className of source.matchAll(/className="([^"]*)"/g)) {
      const classes = className[1] ?? '';
      expect(classes.includes('bg-accent-surface') && classes.includes('text-muted')).toBe(false);
    }
  });
});

/**
 * UX11 D2. jsdom lays nothing out, so the strip's overflow is stubbed: each
 * chip asks for `CHIP_PX` and the section offers `sectionPx`. What is
 * falsifiable is the rule — drop whole chips from the end until they fit, keep
 * More and Hide, and drop even the last chip if its full label will not fit.
 */
const CHIP_PX = 120;

function suggestionsOf(count: number): ContextualCommandSuggestion[] {
  return Array.from({ length: count }, (_, index) => ({
    command: { enabled: true, group: 'Edit', id: 'editor.test.' + index.toString(), run: vi.fn(), title: 'Step ' + index.toString() },
    rationale: 'Because.',
  }));
}

function renderSqueezed(sectionPx: number) {
  const chipsIn = (element: HTMLElement) => element.querySelectorAll('[data-contextual-action]').length;
  const scrollWidth = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset['contextualActionBar'] === 'true' ? chipsIn(this) * CHIP_PX : 0;
  });
  const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset['contextualActionBar'] === 'true' ? sectionPx : 0;
  });
  const { container } = render(
    <TooltipProvider>
      <ContextualActionBar
        collapsed={false}
        commandCount={12}
        onCollapsedChange={vi.fn()}
        onMoreActions={vi.fn()}
        onRun={vi.fn()}
        suggestions={suggestionsOf(3)}
      />
    </TooltipProvider>,
  );
  scrollWidth.mockRestore();
  clientWidth.mockRestore();

  return [...container.querySelectorAll<HTMLElement>('[data-contextual-action]')];
}

describe('contextual action bar on a narrow canvas', () => {
  it('shows all three suggestions, none allowed to truncate, when they fit', () => {
    const chips = renderSqueezed(3 * CHIP_PX);

    expect(chips.map((chip) => chip.dataset['contextualAction'])).toEqual(['editor.test.0', 'editor.test.1', 'editor.test.2']);
    expect(chips.some((chip) => chip.className.includes('min-w-0'))).toBe(false);
  });

  it('drops whole suggestions from the end, keeping More and Hide', () => {
    const chips = renderSqueezed(2 * CHIP_PX + 10);

    expect(chips.map((chip) => chip.dataset['contextualAction'])).toEqual(['editor.test.0', 'editor.test.1']);
    expect(chips.some((chip) => chip.className.includes('min-w-0'))).toBe(false);
    expect(document.querySelector('[aria-label^="Open command palette"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Hide contextual actions"]')).not.toBeNull();
  });

  it('clears an audition when resizing removes its suggestion', () => {
    let width = 3 * CHIP_PX;
    let resize: (() => void) | undefined;
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    });
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.querySelectorAll('[data-contextual-action]').length * CHIP_PX;
    });
    const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    const onPreview = vi.fn();
    const suggestions = suggestionsOf(3).map((suggestion) => ({ ...suggestion, preview: { kind: 'auto-contrast' as const } }));
    try {
      const { container } = render(
        <TooltipProvider>
          <ContextualActionBar collapsed={false} commandCount={12} onCollapsedChange={vi.fn()}
            onMoreActions={vi.fn()} onPreview={onPreview} onRun={vi.fn()} suggestions={suggestions} />
        </TooltipProvider>,
      );
      fireEvent.pointerEnter(container.querySelector('[data-contextual-action]')!, { pointerType: 'mouse' });
      act(() => { vi.advanceTimersByTime(120); });
      expect(onPreview).toHaveBeenLastCalledWith(suggestions[0]);
      width = CHIP_PX / 2;
      act(() => resize?.());
      expect(container.querySelectorAll('[data-contextual-action]')).toHaveLength(0);
      expect(onPreview).toHaveBeenLastCalledWith(null);
    } finally {
      cleanup();
      scroll.mockRestore();
      client.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('drops the last suggestion when even its full label does not fit', () => {
    const chips = renderSqueezed(CHIP_PX / 2);

    expect(chips).toHaveLength(0);
    expect(document.querySelector('[aria-label^="Open command palette"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Hide contextual actions"]')).not.toBeNull();
  });
});
