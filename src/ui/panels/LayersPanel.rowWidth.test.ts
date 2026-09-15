/**
 * The layer row's width budget.
 *
 * In the shipped documentation screenshots, EVERY layer name in a seven-layer document was truncated
 * to roughly ten characters — `Cinematic ...`, `Annotat...`, `Hero gla...` — and so was every
 * metadata line beneath them. A panel whose entire job is telling layers apart could not.
 *
 * The cause was the row's grid template. The mask and lock cells are always rendered, because the
 * row is a treegrid row and its cell count has to stay constant, but their tracks were FIXED at 34px
 * and 18px. Most layers have neither a mask nor a lock, so a quarter of a 288px dock was reserved
 * for two indicators that were usually absent, while the name — the row's actual content — got what
 * was left.
 *
 * This file pins the fix as arithmetic rather than as a screenshot, because the defect is invisible
 * in code review: `34px` and `auto` look equally reasonable in a class string.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
  join(import.meta.dirname ?? __dirname, 'LayersPanel.tsx'),
  'utf8',
);

/** The row template, extracted from the component rather than restated here. */
function rowGridTemplate(): string {
  const match = /grid-cols-\[([^\]]+)\]\s+items-center gap-2 border-b border-border px-2/.exec(SOURCE);
  expect(match, 'the layer row grid template is still findable').not.toBeNull();
  return (match as RegExpExecArray)[1];
}

const DOCK_DEFAULT_WIDTH = 288;
const ROW_PADDING = 16; // px-2 on both sides
const GAP = 8; // gap-2
const GAPS = 4; // five tracks

describe('layer row grid template', () => {
  it('has five tracks, one per treegrid cell', () => {
    // The count is load-bearing: dropping a cell to reclaim width would desynchronise the row from
    // its header and break the treegrid semantics documented in docs/manual/accessibility.md.
    expect(rowGridTemplate().split('_')).toHaveLength(5);
  });

  it('does not reserve fixed width for the mask and lock cells', () => {
    const [, , , mask, lock] = rowGridTemplate().split('_');

    // `auto` collapses to zero when the cell is empty, which is the common case. A fixed px value
    // here is the regression — it silently takes the width back from every layer name.
    expect(mask, 'mask track').toBe('auto');
    expect(lock, 'lock track').toBe('auto');
  });

  it('gives the name 184px on a default-width dock when mask and lock are absent', () => {
    const [gutter, thumb, name] = rowGridTemplate().split('_');
    expect(name).toBe('minmax(0,1fr)');

    const fixed = Number.parseInt(gutter, 10) + Number.parseInt(thumb, 10);
    const nameWidth = DOCK_DEFAULT_WIDTH - ROW_PADDING - fixed - GAP * GAPS;

    // 132px before (the 34px and 18px tracks were fixed), 184px now: the two track widths come
    // back, but the four 8px gaps do not — a collapsed grid track still has gaps on both sides.
    // So the real gain is +52px / +39%, not the +68px a naive reading of the template suggests.
    expect(nameWidth).toBe(184);
  });

  it('keeps the deepest indented name above the 132px the panel was fixed to escape', () => {
    // 132px is the shipped defect this file's header describes: the width the name had while the
    // mask and lock tracks were fixed. The tree indent spends from the same budget, so it has to
    // be counted here or the guard measures something adjacent to the rule it exists to hold.
    expect(SOURCE).not.toContain('paddingLeft: 8 + depth * 14');

    const indent = /role="gridcell"\s+style=\{\{ paddingLeft: Math\.min\(depth, (\d+)\) \* (\d+) \}\}/.exec(SOURCE);
    expect(indent, 'the name-cell indent is still findable').not.toBeNull();

    const maxDepth = Number.parseInt((indent as RegExpExecArray)[1], 10);
    const step = Number.parseInt((indent as RegExpExecArray)[2], 10);
    const [gutter, thumb] = rowGridTemplate().split('_');
    const fixed = Number.parseInt(gutter, 10) + Number.parseInt(thumb, 10);
    const worst = DOCK_DEFAULT_WIDTH - ROW_PADDING - fixed - GAP * GAPS - maxDepth * step;

    expect(worst).toBeGreaterThan(132);
  });
});

/** The footer container's class string, read from the component rather than restated. */
function footerClassName(): string {
  const match = /<div className="([^"]*justify-between[^"]*p-1)">/.exec(SOURCE);
  expect(match, 'the layers footer container is still findable').not.toBeNull();
  return (match as RegExpExecArray)[1];
}

describe('the footer stays reachable', () => {
  it('pins itself to the bottom of the group it scrolls with', () => {
    // In Pro this panel is rendered inside PanelDock's ScrollArea.Viewport, so the
    // stack group scrolls and the footer sat entirely below the fold with only a
    // hairline scrollbar to say so. PRO_DOCK_STACK_CHROME_PX enumerates the chrome
    // above the list and counts this ~38px footer not at all; sticky is the fix
    // that does not reach into the dock's constant.
    expect(footerClassName()).toContain('sticky bottom-0');
  });

  it('paints on an opaque token, so the rows scroll under it and not through it', () => {
    // A translucent footer would let the row it overlays read through it, which is
    // worse than the fold it replaces. `bg-input` is a flat colour, not a wash.
    expect(footerClassName()).toContain('bg-input');
  });
});

describe('the rename affordance does not spend name width', () => {
  it('reveals the rename button on hover and keyboard focus rather than always', () => {
    const button = /aria-label=\{'Rename ' \+ layer\.name\}[\s\S]{0,700}?className="([^"]+)"/.exec(SOURCE);
    expect(button, 'the rename button is still findable').not.toBeNull();
    const className = (button as RegExpExecArray)[1];

    expect(className).toContain('opacity-0');
    expect(className).toContain('group-hover:opacity-100');
    // Keyboard users never hover. Without this the button would be invisible while focused.
    expect(className).toContain('focus-visible:opacity-100');
    // A coarse pointer has no hover at all, so on touch it stays visible or it is simply gone.
    expect(className).toContain('[@media(pointer:coarse)]:opacity-100');
  });

  it('takes the invisible pencil out of the name row\'s flow', () => {
    const button = /aria-label=\{'Rename ' \+ layer\.name\}[\s\S]{0,700}?className="([^"]+)"/.exec(SOURCE);
    expect(button, 'the rename button is still findable').not.toBeNull();
    const className = (button as RegExpExecArray)[1];

    // `opacity-0` hides pixels, not layout: as an in-flow `shrink-0` box the
    // pencil held 20px plus the row's 4px gap open inside every name cell, on
    // every row, for a control nobody could see. Out of flow it costs nothing.
    expect(className).toContain('absolute');
    expect(className).not.toContain('shrink-0');
  });

  it('keeps the row a hover group, which the reveal depends on', () => {
    expect(SOURCE).toContain("'group focus-ring relative grid min-h-[48px]");
  });

  it('leaves the group expand/collapse chevron always visible', () => {
    // The chevron shares the rename button's base class string but is structural navigation, not a
    // redundant affordance — hiding it would make nested groups undiscoverable.
    const chevron = /aria-label=\{groupVisuallyExpanded \? 'Collapse group' : 'Expand group'\}[\s\S]{0,400}?className="([^"]+)"/.exec(SOURCE);
    expect(chevron, 'the group chevron is still findable').not.toBeNull();
    expect((chevron as RegExpExecArray)[1]).not.toContain('opacity-0');
  });
});
