// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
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

function placementClass(collapsed: boolean): string {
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
  const root = container.firstElementChild;

  expect(root).not.toBeNull();

  return (root as HTMLElement).className;
}

describe('contextual action bar placement', () => {
  it('takes its right inset from the stage gutter, not from a private panel width', () => {
    const expanded = placementClass(false);

    expect(expanded).toContain('sm:right-[calc(var(--editor-right-gutter,0px)+3.25rem)]');
    // The bell needs its own column on a coarse pointer, where it is 44px wide.
    expect(expanded).toContain('sm:[@media(pointer:coarse)]:right-[calc(var(--editor-right-gutter,0px)+4rem)]');
    // MenuBar's private offset and the custom property it fed are both gone.
    expect(expanded).not.toContain('--contextual-action-right');
  });

  it('sits above the Jobs launcher on the phone tier of the same corner stack', () => {
    // 11.5rem = the launcher's 8.25rem plus a 44px control (2.75rem) and air,
    // lifted by the same peek inset that lifts the launcher (UX10 F1).
    expect(placementClass(false)).toContain('bottom-[calc(var(--statusbar-h)+11.5rem+var(--agent-canvas-reply-peek-inset,0px))]');
    expect(placementClass(false)).not.toContain('+96px)');
  });

  it('places the collapsed disclosure exactly where the expanded strip sits', () => {
    expect(placementClass(true)).toBe(placementClass(false));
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

  it('keeps the primary action rationale readable on the accent wash', () => {
    // The primary chip is `bg-accent-surface`, which `check-ui-contract` rule 13
    // treats as its own background — the class stack resets there and the wash
    // ratios live only in `src/theme/tokens.css`. `text-muted` measures 4.24 on
    // it, below the 4.5 AA floor for this 9px line; `text-secondary` is 5.55
    // dark and 5.94 light.
    const source = readFileSync(join(HERE, 'ContextualActionBar.tsx'), 'utf8');

    expect(source).toContain('leading-3 text-secondary');
    for (const className of source.matchAll(/className="([^"]*)"/g)) {
      const classes = className[1] ?? '';
      expect(classes.includes('bg-accent-surface') && classes.includes('text-muted')).toBe(false);
    }
  });
});
