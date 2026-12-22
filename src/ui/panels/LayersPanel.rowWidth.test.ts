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

import { BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';

const SOURCE = readFileSync(
  join(import.meta.dirname ?? __dirname, 'LayersPanel.tsx'),
  'utf8',
);

/** The row template, extracted from the component rather than restated here. */
function rowGridTemplate(): string {
  const match = /grid-cols-\[([^\]]+)\]\s+items-center gap-2 px-2 py-0.5/.exec(SOURCE);
  expect(match, 'the layer row grid template is still findable').not.toBeNull();
  return (match as RegExpExecArray)[1];
}

const DOCK_DEFAULT_WIDTH = 288;
const PANEL_PADDING = 16; // `p-2` on the panel root (LayersPanel.tsx, the returned <div>)
const LIST_BORDER = 2; // the scrolling list container's `border` (LayersPanel.tsx, the drop target)
const ROW_PADDING = 16; // px-2 on both sides
const GAP = 8; // gap-2
const GAPS = 4; // five tracks

/** What a row actually gets inside a default dock: 288 - 16 - 2 = 270px, not 288. */
const ROW_WIDTH = DOCK_DEFAULT_WIDTH - PANEL_PADDING - LIST_BORDER;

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

  it('gives the name 166px on a default-width dock when mask and lock are absent', () => {
    const [gutter, thumb, name] = rowGridTemplate().split('_');
    expect(name).toBe('minmax(0,1fr)');

    const fixed = Number.parseInt(gutter, 10) + Number.parseInt(thumb, 10);
    const nameWidth = ROW_WIDTH - ROW_PADDING - fixed - GAP * GAPS;

    // 132px before (the 34px and 18px tracks were fixed): the two track widths come back, but the
    // four 8px gaps do not — a collapsed grid track still has gaps on both sides.
    //
    // This asserted 184px until round 7, which was 18px optimistic: it started from the dock's
    // 288px and never subtracted the panel root's `p-2` or the list container's `border`, so it
    // measured a row 18px wider than the one that renders. The browser tour settles it — the
    // name button measures 141px and the rename pencil's box 20px, 141 + 4 (the row gap) + 20 =
    // 165 against the 166 this computes. Take the arithmetic from ROW_WIDTH, not the dock.
    expect(nameWidth).toBe(166);
  });

  it('keeps the deepest indented name above the 132px the panel was fixed to escape', () => {
    // 132px is the shipped defect this file's header describes: the width the name had while the
    // mask and lock tracks were fixed. The tree indent spends from the same budget, so it has to
    // be counted here or the guard measures something adjacent to the rule it exists to hold.
    //
    // Corrected to the real 270px row, a 3 x 12px indent left 130px here — under the clamp. The
    // indent step went to 10px rather than the clamp going to 130: three levels still read as
    // three, and the deepest name keeps 136px.
    expect(SOURCE).not.toContain('paddingLeft: 8 + depth * 14');

    const indent = /role="gridcell"\s+style=\{\{ paddingLeft: Math\.min\(depth, (\d+)\) \* (\d+) \}\}/.exec(SOURCE);
    expect(indent, 'the name-cell indent is still findable').not.toBeNull();

    const maxDepth = Number.parseInt((indent as RegExpExecArray)[1], 10);
    const step = Number.parseInt((indent as RegExpExecArray)[2], 10);
    const [gutter, thumb] = rowGridTemplate().split('_');
    const fixed = Number.parseInt(gutter, 10) + Number.parseInt(thumb, 10);
    const worst = ROW_WIDTH - ROW_PADDING - fixed - GAP * GAPS - maxDepth * step;

    expect(worst).toBeGreaterThan(132);
  });
});

/** The footer container's class string, read from the component rather than restated. */
function footerClassName(): string {
  const match = /<div className=\{clsx\('(sticky bottom-0[^']*justify-between[^']*)', headerActions \? '(bg-panel)' : '(bg-app)'\)\}>/.exec(SOURCE);
  expect(match, 'the layers footer container is still findable').not.toBeNull();
  return (match as RegExpExecArray).slice(1).join(' ');
}

describe('the selected row wash preserves the name width', () => {
  it('paints inside the row without spending grid space on a selection border', () => {
    const styles = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
    // E2-3: the active row is the one `bg-accent-surface` wash (the graphite ::before paints it), with no marker bar.
    expect(SOURCE).toContain("active && 'layer-row-active bg-accent-surface text-primary before:pointer-events-none before:absolute before:!bg-accent-surface'");
    expect(styles).toContain('inset: 2px 4px;');
    expect(styles).toContain('border-radius: var(--radius);');
    expect(styles).toContain('background: var(--accent-surface-strong);');
  });
});

describe('the filter row\'s two largest controls have a target height', () => {
  // jsdom lays nothing out, so this is a source contract rather than a measurement.
  // Both controls live in an `h-7 items-center` row, which centres them at their
  // own content height: the tour measured the stack-status group at 118x15 and the
  // filters disclosure at 102x15 on a fine pointer, both under the 24px WCAG 2.2
  // SC 2.5.8 floor and both unspaced (round 7, G14). `h-6` is the whole fix; the
  // row stays `h-7` and nothing moves, because both already declare `items-center`.
  it('gives the stack-status group 24px', () => {
    const group = /aria-label=\{layerStackStatus\.ariaLabel\}[\s\S]{0,700}?className="([^"]+)"/.exec(SOURCE);
    expect(group, 'the stack-status group is still findable').not.toBeNull();
    expect((group as RegExpExecArray)[1]).toContain('h-6');
  });

  it('gives the label-filters disclosure 24px', () => {
    const disclosure = /aria-label=\{filterDisclosureMeta\.ariaLabel\}[\s\S]{0,700}?'(btn [^']*inline-flex[^']+)'/.exec(SOURCE);
    expect(disclosure, 'the filters disclosure is still findable').not.toBeNull();
    expect((disclosure as RegExpExecArray)[1]).toContain('h-6');
  });
});

describe('the footer stays reachable', () => {
  it('pins itself to the bottom of the group it scrolls with', () => {
    // In Pro this panel is rendered inside PanelDock's ScrollArea.Viewport, so the
    // stack group scrolls and the footer sat entirely below the fold with only a
    // hairline scrollbar to say so. Sticky keeps it in view; PRO_DOCK_STACK_CHROME_PX
    // counts this ~38px footer, which covers the list's last visible row, in the
    // dock's floor.
    expect(footerClassName()).toContain('sticky bottom-0');
  });

  it('paints on an opaque token, so the rows scroll under it and not through it', () => {
    // A translucent footer would let the row it overlays read through it, which is
    // worse than the fold it replaces. `bg-panel` (Pro) and `bg-app` (Essentials) are flat colours, not a wash.
    expect(footerClassName()).toContain('bg-panel');
    expect(footerClassName()).toContain('bg-app');
  });
});

describe('the rename affordance does not spend name width', () => {
  /*
   * The inline rename field carries the same `'Rename ' + layer.name` name, so
   * the pattern is anchored on the opening `<button`: without it the first hit
   * is the <input> and these pins would read the wrong className.
   */
  const RENAME_BUTTON = /<button[\s\S]{0,900}?aria-label=\{'Rename ' \+ layer\.name\}[\s\S]{0,700}?className="([^"]+)"/;

  it('reveals the rename button on hover and keyboard focus rather than always', () => {
    const button = RENAME_BUTTON.exec(SOURCE);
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
    const button = RENAME_BUTTON.exec(SOURCE);
    expect(button, 'the rename button is still findable').not.toBeNull();
    const className = (button as RegExpExecArray)[1];

    // `opacity-0` hides pixels, not layout: as an in-flow `shrink-0` box the
    // pencil held 20px plus the row's 4px gap open inside every name cell, on
    // every row, for a control nobody could see. Out of flow it costs nothing.
    expect(className).toContain('absolute');
    expect(className).not.toContain('shrink-0');
  });

  it('keeps the row a hover group, which the reveal depends on', () => {
    expect(SOURCE).toContain("'group focus-ring relative isolate grid min-h-10");
  });

  it('leaves the group expand/collapse chevron always visible', () => {
    // The chevron shares the rename button's base class string but is structural navigation, not a
    // redundant affordance — hiding it would make nested groups undiscoverable.
    const chevron = /aria-label=\{groupVisuallyExpanded \? 'Collapse group' : 'Expand group'\}[\s\S]{0,400}?className=\{(\w+)\}/.exec(SOURCE);
    expect(chevron, 'the group chevron is still findable').not.toBeNull();
    expect((chevron as RegExpExecArray)[1]).toBe('BUTTON_ICON_SMALL');
    expect(BUTTON_ICON_SMALL).not.toContain('opacity-0');
  });
});


describe('layer list overlay scrollbar', () => {
  it('uses a Radix viewport so overflow does not subtract a native gutter', () => {
    expect(SOURCE).toContain('data-layer-list-scroll="true"');
    expect(SOURCE).toContain('<ScrollArea.Scrollbar className="flex w-2.5 touch-none select-none p-0.5"');
    expect(SOURCE).not.toContain('flex-1 overflow-y-auto overscroll-contain');
  });

  it('shows a scrollbar only while the list overflows', () => {
    const root = SOURCE.slice(SOURCE.indexOf('<ScrollArea.Root'), SOURCE.indexOf('<ScrollArea.Viewport'));
    expect(root).toContain('type="auto"');
    expect(root).not.toContain('type="always"');
    expect(SOURCE).toContain("box.style.flex = '0 0 auto'");
  });
});


it('lets row metadata use the trailing grid gap while preserving its left inset', () => {
  const metadata = /className=\{clsx\('([^']+)'[^\n]+>[\s\S]{0,320}?\{rowMeta\}/.exec(SOURCE);
  expect(metadata).not.toBeNull();
  expect(metadata![1]).toContain('-mr-2');
  expect(metadata![1]).toContain('pl-1');
  expect(metadata![1]).not.toContain('px-1');
});

describe('the row gives the name its full width (layers-row-name-fit)', () => {
  const NAME_BUTTON = /aria-label=\{layer\.name\}\s+aria-current=\{active \? 'true' : undefined\}\s+className=\{clsx\(\s+'([^']+)'/;

  it('no longer reserves a pencil gutter on the name', () => {
    const name = NAME_BUTTON.exec(SOURCE);
    expect(name, 'the name button is still findable').not.toBeNull();
    expect((name as RegExpExecArray)[1]).not.toContain('pr-7');
  });

  it('fades the pencil over the end of the name', () => {
    const button = /<button[\s\S]{0,900}?aria-label=\{'Rename ' \+ layer\.name\}[\s\S]{0,700}?className="([^"]+)"/.exec(SOURCE);
    expect((button as RegExpExecArray)[1]).toContain('bg-gradient-to-l');
  });

  it('draws the clip glyph 14px wide with no box', () => {
    const clip = /role="img"\s*>\s*<CornerDownRight/.exec(SOURCE);
    expect(clip, 'the clip glyph is still findable').not.toBeNull();
    expect(SOURCE).toContain('className="grid h-5 w-3.5 shrink-0 place-items-center text-accent-hover"');
  });

  it('renders the row lock only for a locked layer', () => {
    expect(SOURCE).toMatch(/\{layer\.locked \? \(\s+<Tooltip content=\{lockMeta\.tooltip\}/);
    expect(SOURCE).not.toContain('group-focus-within:grid group-hover:grid');
  });
});
