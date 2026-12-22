/**
 * The Color panel's three crowded rows, measured as arithmetic.
 *
 * The dock is 288px and the panel column spends `space-y-3 p-3`, so every row in this file has 264px
 * to work in. Three of them were shipped over that number, and each failure was invisible in review
 * because the class strings look reasonable one at a time:
 *
 * - The HEX row's `1fr` track is `minmax(auto,1fr)` — it will not shrink below an `<input>`'s
 *   intrinsic width, so the row measured ~340px and drew Copy hex and Copy CSS token past the
 *   viewport. The dock cannot scroll sideways to reach them (`src/index.css:94-103`), so those two
 *   actions did not exist for the user.
 * - The Palette header (then headed Saved) had seven `shrink-0` icon buttons plus an eyebrow and a capacity badge; they could not fit
 *   246px on one line, so the word SAVED was drawn on the extract-palette icon. Two stay in view now.
 * - The Contrast row's four actions were drawn on the two 12px chips that say which pair the ratio
 *   refers to.
 *
 * Every number below is counted out of `ColorPanel.tsx` — button counts, gap sizes, the icon
 * button's own height — rather than restated, so adding a fifth action to any of these rows turns
 * this file red instead of quietly taking the width back from the value.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

const HERE = import.meta.dirname ?? __dirname;
const SOURCE = readFileSync(join(HERE, 'ColorPanel.tsx'), 'utf8');
const ICON_BUTTON_SOURCE = readFileSync(join(HERE, '..', 'primitives', 'IconButton.tsx'), 'utf8');

/** `gap-1.5` → 6, `h-7` → 28. Tailwind's spacing scale is 4px per unit. */
function tailwindPx(token: string): number {
  const match = /-(\d+(?:\.\d+)?)$/.exec(token);
  expect(match, 'a spacing token: ' + token).not.toBeNull();
  return Number.parseFloat((match as RegExpExecArray)[1]) * 4;
}

/** The `size="sm"` icon button's edge, read from the primitive rather than pinned at 28 here. */
function smallIconButtonPx(): number {
  const match = /size === 'sm' \? '(h-\d+) (w-\d+)'/.exec(ICON_BUTTON_SOURCE);
  expect(match, "IconButton's sm branch is still findable").not.toBeNull();
  const [, height, width] = match as RegExpExecArray;
  expect(tailwindPx(height)).toBe(tailwindPx(width));
  return tailwindPx(width);
}

function capture(pattern: RegExp, what: string): string {
  const match = pattern.exec(SOURCE);
  expect(match, what + ' is still findable').not.toBeNull();
  return (match as RegExpExecArray)[1];
}

/** Source between two anchors, so a count is scoped to one row rather than the whole file. */
function region(startAnchor: string | RegExp, endAnchor: string): string {
  const start = typeof startAnchor === 'string'
    ? SOURCE.indexOf(startAnchor)
    : (startAnchor.exec(SOURCE)?.index ?? -1);
  expect(start, 'the region start anchor is still findable').toBeGreaterThan(-1);
  const end = SOURCE.indexOf(endAnchor, start);
  expect(end, 'the region end anchor is still findable').toBeGreaterThan(start);
  return SOURCE.slice(start, end);
}

function countButtons(scope: string, tag: 'IconButton' | 'TooltipIconButton'): number {
  return [...scope.matchAll(new RegExp('<' + tag + '[\\s>]', 'g'))].length;
}

const DOCK_WIDTH = 288;
const PANEL_PADDING = 24; // p-3, both sides
const PANEL_CONTENT = DOCK_WIDTH - PANEL_PADDING; // 264
const CARD_INSET = 18; // a card's 1px border pair plus its p-2
const HEX_VALUE_INK = 50; // "#F2F2F4" at 12px tabular-nums

describe('the HEX row fits the dock it is drawn in', () => {
  const template = capture(
    /\?\s*'grid-cols-\[([^\]]+)\]'\s*\n\s*:\s*'grid-cols-\[/,
    "the HEX row's eyedropper grid template",
  );
  const tracks = template.split('_');
  const row = region("'grid items-center gap-2 text-[11px] text-secondary'", '{hexInputMeta.error}');
  const actions = countButtons(row, 'IconButton');

  it('lets the value track shrink instead of the actions', () => {
    // `1fr` here is `minmax(auto,1fr)`: it floors at the input's intrinsic width and pushes the
    // overflow onto the last children in the row, which are the two actions nobody could reach.
    expect(tracks[1]).toBe('minmax(0,1fr)');
    capture(/(className=\{TEXT_FIELD_CLASS\.panel \+ FIELD_FIGURE_CLASS \+ ' uppercase'\})\s+id="color-panel-active-hex"/, "the HEX field's class");
    expect(TEXT_FIELD_CLASS.panel.split(' ')).toContain('min-w-0');
  });

  it('keeps one track per action, so a new action cannot hide behind the old template', () => {
    expect(actions).toBeGreaterThan(0);
    // label + value + one auto track per action.
    expect(tracks).toHaveLength(actions + 2);
    expect(tracks.slice(2).every((track) => track === 'auto')).toBe(true);
  });

  it('still has room for the value once every action is drawn', () => {
    const label = Number.parseInt(tracks[0], 10);
    const gap = tailwindPx('gap-2');
    const spent = label + gap * (tracks.length - 1) + actions * smallIconButtonPx();

    // 244 of 264 at four actions. A fifth costs 36px of track and gap and takes the value's ink
    // with it, which is the regression this arithmetic exists to catch.
    expect(spent + HEX_VALUE_INK).toBeLessThanOrEqual(PANEL_CONTENT);
  });
});

describe('the Palette header fits its card', () => {
  const CONTENT = PANEL_CONTENT - CARD_INSET; // 246
  const EYEBROW_AND_BADGE = 96; // "PALETTE" at 11px plus the borderless 0/24 capacity badge
  const header = capture(
    /<div className="([^"]*)">\s*<div className="flex min-w-0 items-center gap-1\.5">\s*<div className=\{DIALOG_SECTION_LABEL_CLASS\}>Palette<\/div>/,
    "the Palette header's row",
  );
  const group = capture(
    /<div className="([^"]*)">\s*<TooltipIconButton\s+disabled=\{activeSaved\}/,
    "the Palette header's action group",
  );
  const scope = region('>Palette</div>', '{colors.length > 0 ?');
  // Add swatch, plus the one "More palette actions" menu trigger that holds the rest.
  const actions = countButtons(scope, 'TooltipIconButton') + [...scope.matchAll(/<Dropdown[\s>]/g)].length;
  const width = actions * smallIconButtonPx() + (actions - 1) * tailwindPx('gap-1');

  it('keeps two actions in view: Add swatch and the More palette actions menu', () => {
    expect(actions).toBe(2);
    expect(scope).toContain('trigger={moreTrigger}');
    // Seven buttons (220px) did not fit beside the eyebrow and badge and wrapped under them.
    expect(SOURCE).toContain('label="More palette actions"');
  });

  it('fits on the eyebrow and badge line without wrapping', () => {
    // 60 against the 150 left on a single line.
    expect(width).toBeLessThanOrEqual(CONTENT - EYEBROW_AND_BADGE);
    // The wrap stays as a safety net, right-aligned by `ml-auto`.
    expect(header).toContain('flex-wrap');
    expect(group).toContain('ml-auto');
  });

  it('keeps the six folded actions as menu items under their old names', () => {
    for (const label of ['EXTRACTED_PALETTE_WORKFLOW_COPY.launch', 'pasteMeta.label', 'copyMeta.label', 'copyCssTokensMeta.label', 'sortMeta.label', 'clearMeta.label']) {
      // Extract and Clear open dialogs, so their visible labels may carry a trailing ellipsis
      // (and Clear only while it can run); the six names themselves must still be the menu labels.
      const escaped = label.replace(/\./g, '\\.');
      expect(SOURCE, label).toMatch(new RegExp('label: (?:canClear \\? )?' + escaped));
    }
  });
});

describe('the Contrast row fits its own readout', () => {
  const CONTENT = PANEL_CONTENT - tailwindPx('px-2') * 2; // 248
  const READOUT_INK = 154; // "Contrast" + chip pair + ratio + rating badge, with three 8px gaps
  const row = capture(
    /<div aria-label=\{meta\.ariaLabel\} className="([^"]*)" role="group">/,
    "the Contrast row's frame",
  );
  const chips = capture(
    /<span aria-hidden="true" className="([^"]*)">\s*<span className="h-3 w-3" style=\{\{ backgroundColor: foregroundColor \}\}/,
    "the Contrast row's chip pair",
  );
  const group = capture(
    /<div className="([^"]*)">\s*<TooltipIconButton\s+label=\{readableForegroundSuggestion\.ariaLabel\}/,
    "the Contrast row's action group",
  );
  const scope = region(/<div aria-label=\{meta\.ariaLabel\}/, '// ── 6.');
  // The readable-color fix, plus the one menu that holds the copies and the save.
  const actions = countButtons(scope, 'TooltipIconButton') + [...scope.matchAll(/<ColorSetMenu[\s>]/g)].length;
  const width = actions * smallIconButtonPx() + (actions - 1) * tailwindPx('gap-1');

  it('fits the readout and its two actions on one line, and can still wrap', () => {
    expect(actions).toBe(2);
    // Four buttons (130) used to push the row onto a second line, or onto the chips themselves.
    expect(width + READOUT_INK).toBeLessThanOrEqual(CONTENT);
    expect(row).toContain('flex-wrap');
    // A fixed height on a wrapping row clips the second line instead of growing for it.
    expect(row.split(' ')).not.toContain('h-8');
    expect(group).toContain('ml-auto');
  });

  it('keeps the chips at their ink, so the wrap is what pays and not the swatches', () => {
    // Two fixed 12px children with a shrinkable parent would squeeze to nothing before the row
    // ever wrapped, and the chips are the half of the readout that says WHICH pair is measured.
    expect(chips).toContain('shrink-0');
  });
});
