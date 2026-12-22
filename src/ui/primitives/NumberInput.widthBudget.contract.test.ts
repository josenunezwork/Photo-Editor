/**
 * The numeric field's width budget.
 *
 * In the round-7 tour every numeric field in the product failed to show the value it exists to
 * show. The Move tool's Position X and Y rendered as empty boxes at all five viewports (0px of
 * inner width against 8px of text) and the Color panel's R, G, B, H and V printed "242" as "2·"
 * (10px against 22-23px). Neither was a layout mistake anyone could see in the class strings: the
 * missing pixels were spent by two things that are invisible in source.
 *
 * The first is Chromium's inner spin button, which silently reserves ~14px of a number field's
 * content box whether or not anyone ever clicks it. The second is the label column, which was a
 * hard `w-8` — 32px for the single character "R" inside an 82.67px Color cell.
 *
 * This file pins both as arithmetic rather than as a screenshot, because the defect class is
 * invisible in code review: a missing CSS rule looks exactly like a CSS rule that is not needed,
 * and `w-8` looks as reasonable as `min-w-[24px]`. The model below is calibrated against the
 * measured tour: it reproduces the 10px that was actually observed before the fix.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { PANEL_DOCK_DEFAULT_WIDTH } from '@/lib/shell/panelDock';
import { TEXT_FIELD_CLASS } from './textFieldClass';

const HERE = import.meta.dirname ?? __dirname;
const CSS = readFileSync(join(HERE, '..', '..', 'index.css'), 'utf8');
const NUMBER_INPUT = readFileSync(join(HERE, 'NumberInput.tsx'), 'utf8');
const COLOR_PANEL = readFileSync(join(HERE, '..', 'panels', 'ColorPanel.tsx'), 'utf8');
const COLOR_CHANNEL_FIELD = readFileSync(join(HERE, '..', 'panels', 'color', 'ColorChannelField.tsx'), 'utf8');

/** Tailwind's spacing scale: one step is 4px. `gap-2` is 8px, `p-3` is 12px a side. */
const SPACING_STEP = 4;

/** `border` on the field is 1px a side; `px-2` is 8px a side. Both come out of the content box. */
const FIELD_BORDER = 2;
const FIELD_PADDING = 2 * 2 * SPACING_STEP;

/**
 * Widths measured with a canvas 2D context at the tour's rendered font, from
 * `/private/tmp/photo-ux7-evidence-20260915/before-report.json`.
 */
const THREE_DIGIT_TEXT_WIDTH = 23; // "244" — the widest channel value in the sample document
const SPINNER_RESERVATION = 14; // what Chromium took before this round, and what the tour subtracted
const MEASURED_LEGACY_INNER_WIDTH = 10; // what the R, G and B fields actually had left for "242"

/** The label column before this round: a hard `w-8`. */
const LEGACY_LABEL_WIDTH = 8 * SPACING_STEP;

function spacingUtilityPx(source: string, pattern: RegExp, what: string): number {
  const match = pattern.exec(source);
  expect(match, `${what} is still findable`).not.toBeNull();
  return Number.parseInt((match as RegExpExecArray)[1], 10) * SPACING_STEP;
}

/** The Color panel's channel rows, extracted from the component rather than restated here. */
function channelColumnCount(): number {
  const counts = [...COLOR_PANEL.matchAll(/grid grid-cols-(\d) gap-2/g)].map((match) =>
    Number.parseInt(match[1], 10),
  );

  expect(counts.length, 'the Color panel still renders channel rows').toBeGreaterThan(0);
  expect(new Set(counts).size, 'every channel row has the same column count').toBe(1);
  return counts[0];
}

/** `min-w-[24px]` on NumberInput's visible label span — the floor a one-character label sits on. */
function labelFloorPx(): number {
  // The span's classes sit in `clsx`, which adds the scrub cursor when the field opts in.
  const match = /className=\{clsx\('min-w-\[(\d+)px\] shrink-0 whitespace-nowrap text-secondary'/.exec(
    NUMBER_INPUT,
  );
  expect(match, "NumberInput's visible label span is still findable").not.toBeNull();
  return Number.parseInt((match as RegExpExecArray)[1], 10);
}

/** Inner width left for the value, given the cell the field sits in and the label beside it. */
function innerWidth(cellWidth: number, labelWidth: number, gap: number, spinner: number): number {
  return cellWidth - labelWidth - gap - FIELD_BORDER - FIELD_PADDING - spinner;
}

/**
 * The Color panel's root padding per experience mode. Essentials keeps the `p-3` the round-7 tour
 * measured; Pro was compacted to `p-1`, which makes each channel cell wider, never narrower.
 */
type ColorPanelMode = 'essentials' | 'pro';
function colorPanelPaddingPx(mode: ColorPanelMode): number {
  const match = /<div className=\{essentials \? 'space-y-\d p-(\d)' : 'space-y-\d p-(\d)'\}>/.exec(COLOR_PANEL);
  expect(match, "the Color panel's root padding is still findable").not.toBeNull();
  return Number.parseInt((match as RegExpExecArray)[mode === 'essentials' ? 1 : 2], 10) * SPACING_STEP;
}

/**
 * The channel field is its own text field now (`ColorChannelField`), built to NumberInput's
 * geometry: the same label floor, the same `gap-2`, the same 1px border and `px-2`. Read its
 * numbers from that component, so this file describes the field the panel actually renders.
 */
function colorChannelLabelFloorPx(): number {
  const match = /<span className="min-w-\[(\d+)px\] shrink-0 whitespace-nowrap text-secondary">/.exec(COLOR_CHANNEL_FIELD);
  expect(match, "the Color channel field's label span is still findable").not.toBeNull();
  return Number.parseInt((match as RegExpExecArray)[1], 10);
}
function colorChannelLabelGapPx(): number {
  return spacingUtilityPx(COLOR_CHANNEL_FIELD, /<label className="flex min-w-0 items-center gap-(\d) /, "the Color channel field's label gap");
}

/** One Color channel cell on a default-width dock. */
function colorCellWidth(mode: ColorPanelMode): number {
  const panelPadding = 2 * colorPanelPaddingPx(mode);
  const columns = channelColumnCount();
  const gap = spacingUtilityPx(COLOR_PANEL, /grid grid-cols-\d gap-(\d)/, "the channel row's gap");

  return (PANEL_DOCK_DEFAULT_WIDTH - panelPadding - gap * (columns - 1)) / columns;
}

describe('the native spin button is suppressed', () => {
  it('hides both webkit spin buttons on numeric inputs', () => {
    expect(CSS).toContain("input.numeric[type='number']::-webkit-inner-spin-button");
    expect(CSS).toContain("input.numeric[type='number']::-webkit-outer-spin-button");
  });

  it('asks the field itself for textfield appearance', () => {
    expect(CSS).toMatch(/input\.numeric\[type='number'\]\s*\{[^}]*appearance:\s*textfield/);
  });

  it('scopes the rule to inputs, leaving the tabular-nums chord readouts alone', () => {
    // `.numeric` is also on ~20 <span>/<kbd> chord readouts (CommandPalette, StatusBar, MenuBar,
    // PanelDock) that want its tabular-nums and nothing else. A bare `.numeric` selector here
    // would reach all of them.
    expect(CSS).not.toMatch(/^\s*\.numeric::-webkit-(inner|outer)-spin-button/m);
    expect(CSS).toContain('font-variant-numeric: tabular-nums;');
  });
});

describe('a Color channel field can show a three-digit value', () => {
  it('reproduces the 10px that was measured before this round', () => {
    // Calibration: this is the model's proof. The tour measured innerW 10 for "242" in the R, G
    // and B fields at the 288px dock. If this stops matching, the arithmetic below is describing
    // some other layout and the numbers it produces mean nothing.
    //
    // The tolerance is one pixel and it is not slack: the model works in exact CSS pixels, while
    // the browser reported an integer `clientWidth` off a cell the grid divides three ways
    // (82.67px), inside a dock whose own 1px chrome the model does not carry. Both roundings push
    // the same way, so the model lands at 10.67 where the browser read 10.
    // The measured layout is the one Essentials still has: `p-3` around three columns.
    const modelled = innerWidth(colorCellWidth('essentials'), LEGACY_LABEL_WIDTH, 8, SPINNER_RESERVATION);

    expect(Math.abs(modelled - MEASURED_LEGACY_INNER_WIDTH)).toBeLessThanOrEqual(1);
    expect(modelled).toBeLessThan(THREE_DIGIT_TEXT_WIDTH);
  });

  it('leaves more inner width than "244" needs once the spinner and the 32px label are gone', () => {
    // The field is `type="text"` on a `px-2` filled well: no spinner, the same padding. The well has no border, so
    // the real content box is 2px wider than this model, which still subtracts one: the bound below stays a floor.
    expect(COLOR_CHANNEL_FIELD).toContain('type="text"');
    expect(COLOR_CHANNEL_FIELD).toContain('className={TEXT_FIELD_CLASS.panel + FIELD_FIGURE_CLASS}');
    expect(TEXT_FIELD_CLASS.panel.split(' ')).toEqual(expect.arrayContaining(['w-full', 'min-w-0', 'h-7', 'px-2', 'border-0']));
    expect(colorChannelLabelFloorPx()).toBe(labelFloorPx());
    const essentials = innerWidth(colorCellWidth('essentials'), colorChannelLabelFloorPx(), colorChannelLabelGapPx(), 0);
    const pro = innerWidth(colorCellWidth('pro'), colorChannelLabelFloorPx(), colorChannelLabelGapPx(), 0);

    // Essentials: 32.67px against 23px of text. Pro: 38px. The value fits, with room for the caret.
    // Measured in Chromium on 2026-11-16 (Pro, 288px dock, 1440x900): 34px of content box against
    // 22.5px for "244", scrollWidth equal to clientWidth. The 4px the model does not carry is the
    // dock's own chrome, the same direction as the calibration note above.
    expect(essentials).toBeCloseTo(32.67, 1);
    expect(pro).toBe(38);
    expect(Math.min(essentials, pro)).toBeGreaterThan(THREE_DIGIT_TEXT_WIDTH);
    // Compacting Pro may only ever widen the cell.
    expect(pro).toBeGreaterThanOrEqual(essentials);
  });
});

describe("the Inspector's longer labels fit on one line", () => {
  it('lets "Width %" size past the floor without crowding out its own field', () => {
    // PropertiesPanel.tsx:2519 renders "Width %" in a `grid grid-cols-2 gap-2` two-up row
    // (:2429 is the "Box W" / "Box H" pair). At 11px Inter the label is ~44px wide; against the
    // old `w-8` it wrapped onto a second line and made the row 16px taller than its neighbours.
    const gap = 8;
    const cell = (PANEL_DOCK_DEFAULT_WIDTH - 2 * 12 - gap) / 2;
    const widthPercentLabel = 44;

    expect(widthPercentLabel).toBeGreaterThan(labelFloorPx());
    expect(innerWidth(cell, widthPercentLabel, gap, 0)).toBeGreaterThan(THREE_DIGIT_TEXT_WIDTH);
  });

  it('keeps the label from shrinking or wrapping', () => {
    expect(NUMBER_INPUT).toContain('shrink-0 whitespace-nowrap');
  });

  it('keeps the unit label readable on the raised bar', () => {
    // The caller supplies the surface, so `check-ui-contract` rule 13 — which
    // walks the class stack within one file — cannot see that this span lands on
    // `bg-panel-raised`, where `src/theme/proseAdmission.ts` records `text-muted`
    // at 4.27, below the 4.5 AA floor. The wrapping <label> is already
    // `text-secondary`; the unit now agrees with it.
    expect(NUMBER_INPUT).toContain('whitespace-nowrap text-secondary');
    expect(NUMBER_INPUT).not.toContain('whitespace-nowrap text-muted');
  });
});
