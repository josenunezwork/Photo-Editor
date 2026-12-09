import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { automationJobsLauncherPositionClass } from '@/automationRuntime/AutomationWorkspaceHost';

import {
  AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS,
  AUTOMATION_JOBS_LAUNCHER_SEAT,
  JOBS_LAUNCHER_ROW_RESERVE_REM,
  AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS,
  CANVAS_PEEK_INSET_VARIABLE,
  CANVAS_VIEW_BAR_SELECTOR,
  CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS,
  CONTEXTUAL_ACTION_BAR_ROW_REM,
  INSTANT_EFFECT_PILL_SEAT_CLASS,
  NOTIFICATION_TRIGGER_INSET_CLASS,
  NOTIFICATION_TRIGGER_WIDTH_REM,
  SELECTION_HUD_BOTTOM_INSET_CLASS,
  VIEW_BAR_BOTTOM_INSET_STYLE,
  VIEW_BAR_HEIGHT_REM,
  VIEW_BAR_WIDTH_VARIABLE,
} from './canvasCornerSeats';

/**
 * The bottom-right corner is a four-seat stack whose values used to be prose in
 * four files. Round 7 falsified that prose at two of five viewports, and the UI
 * census recorded a fifth failure that outlived it: at 1024×768 with a coarse
 * pointer the contextual strip's wide-viewport seat sat INSIDE the view bar on
 * six surfaces.
 *
 * E2-1 (2026-12-06) folded the stack into one row from `sm` up: the view bar,
 * the bell at its left end and the bottom-centre action seat. The phone tier
 * keeps the vertical stack, and both are measured below.
 *
 * So this is not a "the constants exist" test. It reads the arithmetic back out
 * of the constants, checks that each seat actually clears the one below it in
 * BOTH pointer tiers, and then reads the four consuming surfaces to check that
 * each one takes its position from here rather than from a second copy.
 */
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

const CANVAS_VIEW_BAR = source('./CanvasViewBar.tsx');
const CANVAS_VIEW = source('../CanvasView.tsx');
const NOTIFICATION_CENTER = source('./NotificationCenter.tsx');
const CONTEXTUAL_ACTION_BAR = source('./ContextualActionBar.tsx');
const INSTANT_EFFECT_PILL = source('./InstantEffectPill.tsx');
const JOBS_LAUNCHER_HOST = source('../../../automationRuntime/AutomationWorkspaceHost.tsx');
const AGENT_WORKSPACE_SHELL = source('../../automation/agentRun/workspace/AgentWorkspaceShell.tsx');

/** The first `<number>rem` in a class token or a `calc()` body. */
function rem(text: string): number {
  const match = /(\d+(?:\.\d+)?)rem/u.exec(text);

  expect(match, 'no rem value in ' + text).not.toBeNull();

  return Number(match![1]);
}

/** The one class token carrying `prefix`, or a failure naming what was searched. */
function token(classes: string, prefix: string): string {
  const matches = classes.split(' ').filter((candidate) => candidate.startsWith(prefix));

  expect(matches, 'expected exactly one class starting with ' + prefix).toHaveLength(1);

  return matches[0]!;
}

/** Tailwind's `bottom-<n>` spacing step is n/4 rem. */
function spacingRem(classToken: string): number {
  const step = Number(classToken.slice(classToken.lastIndexOf('-') + 1));

  expect(Number.isFinite(step)).toBe(true);

  return step / 4;
}

const VIEW_BAR_SEAT = rem(VIEW_BAR_BOTTOM_INSET_STYLE.bottom);
const BELL_SEAT = {
  coarse: rem(token(NOTIFICATION_TRIGGER_INSET_CLASS, '[@media(pointer:coarse)]:bottom-[')),
  fine: rem(token(NOTIFICATION_TRIGGER_INSET_CLASS, 'bottom-[')),
};
const LAUNCHER_SEAT = {
  coarse: rem(AUTOMATION_JOBS_LAUNCHER_SEAT.coarse),
  fine: rem(AUTOMATION_JOBS_LAUNCHER_SEAT.fine),
};
const HUD_INSET = {
  coarse: rem(token(SELECTION_HUD_BOTTOM_INSET_CLASS, '[@media(pointer:coarse)]:bottom-[')),
  fine: rem(token(SELECTION_HUD_BOTTOM_INSET_CLASS, 'bottom-[')),
};
const STRIP_SEAT = {
  phone: rem(token(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS, 'bottom-[')),
  wide: spacingRem(token(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS, 'sm:bottom-')),
};
const WIDE_BELL_SEAT = {
  coarse: rem(token(NOTIFICATION_TRIGGER_INSET_CLASS, 'sm:[@media(pointer:coarse)]:bottom-[')),
  fine: rem(token(NOTIFICATION_TRIGGER_INSET_CLASS, 'sm:bottom-[')),
};
/** The rem terms of a `right-[calc(…)]` token, in order. */
function remTerms(classToken: string): number[] {
  return [...classToken.matchAll(/(\d+(?:\.\d+)?)rem/gu)].map((match) => Number(match[1]));
}

describe('canvas bottom-right corner seats', () => {
  it('stacks the four seats strictly upward on a fine pointer', () => {
    const stack = [VIEW_BAR_SEAT, BELL_SEAT.fine, LAUNCHER_SEAT.fine, STRIP_SEAT.phone];

    expect(stack).toEqual([0.75, 3.5, 6.5, 11.5]);
    for (let index = 1; index < stack.length; index += 1) {
      expect(stack[index]!, 'seat ' + (index + 1).toString() + ' must sit above seat ' + index.toString()).toBeGreaterThan(stack[index - 1]!);
    }
    // Strictly increasing is not enough on its own: each seat has to clear the
    // whole control below it, not merely its inset.
    expect(BELL_SEAT.fine).toBeGreaterThan(VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.fine);
  });

  it('stacks the four seats strictly upward on a coarse pointer, where every control is taller', () => {
    const stack = [VIEW_BAR_SEAT, BELL_SEAT.coarse, LAUNCHER_SEAT.coarse, STRIP_SEAT.phone];

    expect(stack).toEqual([0.75, 4.5, 8.25, 11.5]);
    for (let index = 1; index < stack.length; index += 1) {
      expect(stack[index]!, 'coarse seat ' + (index + 1).toString() + ' must sit above coarse seat ' + index.toString()).toBeGreaterThan(stack[index - 1]!);
    }
    expect(BELL_SEAT.coarse).toBeGreaterThan(VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.coarse);
    // The coarse tiers exist because the bar and the bell take the 44px floor.
    expect(VIEW_BAR_HEIGHT_REM.coarse).toBeGreaterThan(VIEW_BAR_HEIGHT_REM.fine);
  });

  it('E2-1: puts the view bar, the bell and the action bar on ONE row at sm and wider', () => {
    // The action seat sits on the canvas edge exactly where the view bar does,
    // and is the bar's own 36 px tall, so the two share a top edge too.
    expect(STRIP_SEAT.wide).toBe(VIEW_BAR_SEAT);
    expect(CONTEXTUAL_ACTION_BAR_ROW_REM).toBe(VIEW_BAR_HEIGHT_REM.fine);
    expect(VIEW_BAR_HEIGHT_REM.fine).toBe(2.25);
    // The bell is the bar's height on a fine pointer, so it takes the bar's
    // inset; on a coarse one it is a 44px chip centred on the 52px bar.
    expect(NOTIFICATION_TRIGGER_WIDTH_REM).toBe(VIEW_BAR_HEIGHT_REM.fine);
    expect(WIDE_BELL_SEAT.fine).toBe(VIEW_BAR_SEAT);
    expect(WIDE_BELL_SEAT.coarse).toBeCloseTo(VIEW_BAR_SEAT + (VIEW_BAR_HEIGHT_REM.coarse - 2.75) / 2, 5);
    // Nothing on the row is stacked above the bar any more.
    expect(STRIP_SEAT.wide + CONTEXTUAL_ACTION_BAR_ROW_REM).toBe(VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.fine);
  });

  it('E2-1: lines the row up from the view bar\'s measured left end, right to left', () => {
    // Bar → 0.375rem air → bell → air → action bar. Every term is read back
    // out of the classes; the bar's width is the variable it publishes.
    const bellRight = token(NOTIFICATION_TRIGGER_INSET_CLASS, 'sm:right-[');
    const stripRight = token(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS, 'sm:right-[');

    expect(bellRight).toContain('var(' + VIEW_BAR_WIDTH_VARIABLE + ',0px)');
    expect(stripRight).toContain('var(' + VIEW_BAR_WIDTH_VARIABLE + ',0px)');
    expect(stripRight).toContain('var(--editor-right-gutter,0px)');
    const [barInset, bellAir] = remTerms(bellRight);
    expect(barInset).toBe(0.75);
    expect(bellAir).toBe(0.375);
    const [stripBarInset, stripReserve] = remTerms(stripRight);
    expect(stripBarInset).toBe(0.75);
    // The strip's reserve covers the bell and air on both of its sides.
    expect(stripReserve).toBeGreaterThanOrEqual(bellAir! + NOTIFICATION_TRIGGER_WIDTH_REM + 0.375);
    // ...and the Jobs launcher capsule that now stands left of the bell on the row.
    expect(stripReserve).toBeGreaterThanOrEqual(bellAir! + NOTIFICATION_TRIGGER_WIDTH_REM + JOBS_LAUNCHER_ROW_RESERVE_REM);
    expect(AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS).toContain('var(' + VIEW_BAR_WIDTH_VARIABLE + ',0px)+0.375rem+2.25rem+0.375rem');
    // The bar publishes that width, and removes it when it goes.
    expect(VIEW_BAR_WIDTH_VARIABLE).toBe('--canvas-view-bar-w');
    expect(CANVAS_VIEW_BAR).toContain('root.style.setProperty(VIEW_BAR_WIDTH_VARIABLE, text)');
    expect(CANVAS_VIEW_BAR).toContain('root.style.removeProperty(VIEW_BAR_WIDTH_VARIABLE)');
  });

  it('seats the bottom-LEFT selection HUD above the same bar in both tiers', () => {
    /*
      The HUD is not a seat in the right-hand stack — nothing sits on top of it
      — but it renders in the SAME containing block as the view bar and so has
      to clear the same two heights. It carried one tier as an inline style,
      3.5 rem, which is right on a fine pointer and 10 px INSIDE the bar on a
      coarse one (measured 2026-09-16 at 1024x768 touch: HUD bottom 685, bar
      top 675). An inline style cannot carry a media query, hence the class.
    */
    expect(HUD_INSET.fine).toBeGreaterThan(VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.fine);
    expect(HUD_INSET.coarse).toBeGreaterThan(VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.coarse);
    // Strictly increasing between the tiers, because every control is taller.
    expect(HUD_INSET.coarse).toBeGreaterThan(HUD_INSET.fine);
    // Same air above the bar in both tiers, and the same air the phone bell takes.
    expect(HUD_INSET.fine - (VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.fine)).toBeCloseTo(0.5, 5);
    expect(HUD_INSET.coarse - (VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.coarse)).toBeCloseTo(0.5, 5);
    expect(BELL_SEAT.fine - (VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.fine)).toBeCloseTo(0.5, 5);
    // CanvasView takes the inset from here, and stays one row while it does.
    expect(CANVAS_VIEW).toMatch(/import \{[^}]*\bSELECTION_HUD_BOTTOM_INSET_CLASS\b[^}]*\} from '\.\/overlay\/canvasCornerSeats';/u);
    expect(CANVAS_VIEW).toContain('const CANVAS_BOTTOM_STACKED_INSET_CLASS = SELECTION_HUD_BOTTOM_INSET_CLASS;');
    expect(CANVAS_VIEW).not.toContain('calc(3.5rem + var(');
    expect(HUD_INSET.fine).toBe(3.5);
  });

  it('uses the bottom seat for the Essentials selection HUD while an Ask draft occupies the top', () => {
    const hud = CANVAS_VIEW.slice(CANVAS_VIEW.indexOf('{document && (selectionBounds || selectionIsEmpty)'));
    const placement = hud.slice(0, hud.indexOf('data-selection-hud='));
    expect(placement).toContain('CANVAS_BOTTOM_STACKED_INSET_CLASS');
    expect(placement).toContain('[:not(:has(>[data-ask-draft-bar]))>&]:top-14');
    expect(placement).toContain('[:not(:has(>[data-ask-draft-bar]))>&]:bottom-auto');
  });

  it('UX10 F1: the strip keeps its own seat; Ask\'s manual card takes its place instead of pushing it', () => {
    /*
      Measured 1024x768 with the dock open: a strip pushed right by the card's
      420 px ran off the canvas over the Layers panel. The strip's wide-tier
      left edge is the toolbar edge again, with no term for the card — AppShell
      hides the strip while the card is up (AppShell.test pins both directions).
    */
    expect(token(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS, 'sm:left-[')).toBe('sm:left-[calc(var(--toolbar-w)+12px)]');
    expect(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS).not.toContain('--agent-manual-strip-clearance');
    expect(AGENT_WORKSPACE_SHELL).not.toContain('--agent-manual-strip-clearance');

    // The card finds the view bar by the bar's own marker to decide whether it owes the peek inset.
    expect(CANVAS_VIEW_BAR).toContain('data-canvas-bottom-controls="true"');
    expect(CANVAS_VIEW_BAR_SELECTOR).toBe('[data-canvas-bottom-controls="true"]');
    expect(AGENT_WORKSPACE_SHELL).toContain('CANVAS_VIEW_BAR_SELECTOR');

    // The phone tier: there the peek strip spans the width and publishes its
    // height as the peek inset; seats 1–3 lift by it, so seat 4 must too, or
    // the lifted Jobs launcher rises into the strip.
    const phone = token(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS, 'bottom-[');
    expect(phone).toBe('bottom-[calc(var(--statusbar-h)+11.5rem+var(' + CANVAS_PEEK_INSET_VARIABLE + ',0px))]');
    expect(AUTOMATION_JOBS_LAUNCHER_SEAT.fine).toContain('var(' + CANVAS_PEEK_INSET_VARIABLE + ',0px)');
  });

  it('is the only declaration of each seat: all four surfaces read it from here', () => {
    expect(CANVAS_VIEW_BAR).toContain("import { VIEW_BAR_BOTTOM_INSET_STYLE, VIEW_BAR_WIDTH_VARIABLE } from './canvasCornerSeats';");
    expect(CANVAS_VIEW_BAR).toContain('style={VIEW_BAR_BOTTOM_INSET_STYLE}');

    expect(NOTIFICATION_CENTER).toContain("import { NOTIFICATION_TRIGGER_INSET_CLASS } from './canvasCornerSeats';");
    expect(NOTIFICATION_CENTER).toContain("className={'absolute right-3 z-30 ' + NOTIFICATION_TRIGGER_INSET_CLASS}");
    expect(NOTIFICATION_CENTER).not.toContain('bottom-[calc(3.5rem');

    expect(CONTEXTUAL_ACTION_BAR).toContain("import { CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS } from './canvasCornerSeats';");
    expect(CONTEXTUAL_ACTION_BAR).not.toContain('sm:bottom-');

    // The Jobs launcher renders in `automationRuntime`, outside `.app-chrome`,
    // and now reads its seat from here like the other three: this module is
    // boot-resident through `CanvasView`, so the import adds an edge and no
    // bytes. It concatenates the two class strings whole — Tailwind cannot see
    // a class built by interpolating a `calc()` body — so no copy of the
    // arithmetic survives in the host.
    expect(JOBS_LAUNCHER_HOST).toContain("import { AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS, AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS } from '@/ui/canvas/overlay/canvasCornerSeats';");
    expect(JOBS_LAUNCHER_HOST).not.toContain('bottom-[calc(var(--editor-bottom-gutter');
  });

  // LANE H (UX9 item H1) — added block; merge by hand with lane A's edits.
  it('hands the launcher whole class strings, which is the only form Tailwind can emit', () => {
    // The host builds its position class by concatenation, so what it renders
    // has to BE these strings — an interpolated `bottom-[${body}]` would type
    // check, pass a value pin, and emit no CSS at all.
    const position = automationJobsLauncherPositionClass(false);

    expect(position.split(' ')).toContain(AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS.fine);
    expect(position.split(' ')).toContain(AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS.coarse);
    // And the arithmetic the stack test measures is read back out of exactly
    // those classes, so the two views of seat 3 cannot drift apart.
    expect(AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS.fine).toBe('bottom-[calc(' + AUTOMATION_JOBS_LAUNCHER_SEAT.fine + ')]');
    expect(AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS.coarse).toBe('[@media(pointer:coarse)]:bottom-[calc(' + AUTOMATION_JOBS_LAUNCHER_SEAT.coarse + ')]');
  });

  it('keeps every seat riding the measured phone-peek inset it has always ridden', () => {
    expect(CANVAS_PEEK_INSET_VARIABLE).toBe('--agent-canvas-reply-peek-inset');
    expect(VIEW_BAR_BOTTOM_INSET_STYLE.bottom).toContain('var(' + CANVAS_PEEK_INSET_VARIABLE + ', 0px)');
    expect(NOTIFICATION_TRIGGER_INSET_CLASS).toContain('var(' + CANVAS_PEEK_INSET_VARIABLE + ',0px)');
    expect(SELECTION_HUD_BOTTOM_INSET_CLASS).toContain('var(' + CANVAS_PEEK_INSET_VARIABLE + ',0px)');
    expect(AUTOMATION_JOBS_LAUNCHER_SEAT.fine).toContain('var(' + CANVAS_PEEK_INSET_VARIABLE + ',0px)');
    // `CanvasView` still exports the name its own scanner pins, from here.
    expect(CANVAS_VIEW).toContain("export { CANVAS_PEEK_INSET_VARIABLE } from './overlay/canvasCornerSeats';");
  });

  it('E2-1: seats the instant-effect pill IN the action seat, which the strip gives up while it shows', () => {
    // One bar at bottom-centre: the pill takes the strip's own row, span and
    // phone tier, and the strip hides while the pill's seat is in the portal.
    for (const prefix of ['bottom-[', 'sm:bottom-', 'sm:left-[', 'sm:right-[']) {
      expect(token(INSTANT_EFFECT_PILL_SEAT_CLASS, prefix)).toBe(token(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS, prefix));
    }
    expect(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS.split(' ')).toContain('[:has(>[data-instant-effect-pill-seat])>&]:hidden');
    expect(INSTANT_EFFECT_PILL).toContain('data-instant-effect-pill-seat="true"');
    expect(token(INSTANT_EFFECT_PILL_SEAT_CLASS, 'bottom-[')).toContain('var(' + CANVAS_PEEK_INSET_VARIABLE + ',0px)');
    expect(INSTANT_EFFECT_PILL).toContain("import { INSTANT_EFFECT_PILL_SEAT_CLASS } from './canvasCornerSeats';");
    expect(INSTANT_EFFECT_PILL).toContain('className={INSTANT_EFFECT_PILL_SEAT_CLASS}');
  });
});

describe('Ask stage Jobs launcher seat', () => {
  it('re-seats the launcher at the corner, right of the bell, so the row capsule offset cannot cover the zoom field', () => {
    const css = readFileSync(new URL('../../../index.css', import.meta.url), 'utf8');
    const rule = /\[data-ask-stage='true'\] \[data-automation-jobs-launcher\] \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('right: calc(var(--editor-right-gutter, 0px) + 0.75rem);');
  });
});
