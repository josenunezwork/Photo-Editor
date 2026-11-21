import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { automationJobsLauncherPositionClass } from '@/automationRuntime/AutomationWorkspaceHost';

import {
  AUTOMATION_JOBS_LAUNCHER_SEAT,
  AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS,
  CANVAS_PEEK_INSET_VARIABLE,
  CANVAS_VIEW_BAR_SELECTOR,
  CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS,
  CONTEXTUAL_ACTION_BAR_ROW_REM,
  INSTANT_EFFECT_PILL_SEAT_CLASS,
  NOTIFICATION_TRIGGER_INSET_CLASS,
  SELECTION_HUD_BOTTOM_INSET_CLASS,
  VIEW_BAR_BOTTOM_INSET_STYLE,
  VIEW_BAR_HEIGHT_REM,
} from './canvasCornerSeats';

/**
 * The bottom-right corner is a four-seat stack whose values used to be prose in
 * four files. Round 7 falsified that prose at two of five viewports, and the UI
 * census recorded a fifth failure that outlived it: at 1024×768 with a coarse
 * pointer the contextual strip's wide-viewport seat sat INSIDE the view bar on
 * six surfaces.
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
  wideCoarse: rem(token(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS, 'sm:[@media(pointer:coarse)]:bottom-[')),
  wideFine: spacingRem(token(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS, 'sm:bottom-')),
};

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

  it('clears the view bar on BOTH pointer tiers at sm and wider', () => {
    /*
      The fine tier was `sm:bottom-12`, 3 rem, against a fine bar whose top is
      0.75 + 2.375 = 3.125 rem — a 2 px overlap, measured at 1440x900 on
      2026-09-16 (strip bottom 825, bar top 823). The module used to guess that
      the 2 px came from a different containing block; it does not. The portal
      and the bar bottom out on the same edge (both 873 in that measurement),
      so the two insets are directly comparable and the arithmetic below is the
      whole story. `bottom-14` is the smallest quarter-rem step that clears the
      fine bar, and it clears it by the same 0.375 rem of air the bell takes.
    */
    const viewBarFineTop = VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.fine;

    expect(STRIP_SEAT.wideFine).toBeGreaterThanOrEqual(viewBarFineTop + 0.25);
    expect(STRIP_SEAT.wideFine - viewBarFineTop).toBeCloseTo(0.375, 5);
  });

  it('lifts the strip clear of the view bar at sm and wider on a coarse pointer', () => {
    // The standing census debt this closes: `sm:bottom-12` is 3rem, and the view
    // bar on a coarse pointer occupies 0.75rem to 4.125rem, so the strip sat
    // inside it — `bar×viewBar` on six surfaces at 1024×768 touch. The coarse
    // tier puts the strip on the bell's own row instead, which is the row the
    // strip's right inset has always reserved a column in.
    const viewBarCoarseTop = VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.coarse;

    expect(STRIP_SEAT.wideFine).toBeLessThan(viewBarCoarseTop);
    expect(STRIP_SEAT.wideCoarse).toBeGreaterThan(viewBarCoarseTop);
    expect(STRIP_SEAT.wideCoarse).toBe(BELL_SEAT.coarse);
    // Both wide tiers stay below the phone tier they replace at sm.
    expect(STRIP_SEAT.wideCoarse).toBeLessThan(STRIP_SEAT.phone);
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
    // Same air above the bar in both tiers, and the same air the bell takes.
    expect(HUD_INSET.fine - (VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.fine)).toBeCloseTo(0.375, 5);
    expect(HUD_INSET.coarse - (VIEW_BAR_SEAT + VIEW_BAR_HEIGHT_REM.coarse)).toBeCloseTo(0.375, 5);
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
    expect(CANVAS_VIEW_BAR).toContain("import { VIEW_BAR_BOTTOM_INSET_STYLE } from './canvasCornerSeats';");
    expect(CANVAS_VIEW_BAR).toContain('style={VIEW_BAR_BOTTOM_INSET_STYLE}');

    expect(NOTIFICATION_CENTER).toContain("import { NOTIFICATION_TRIGGER_INSET_CLASS } from './canvasCornerSeats';");
    expect(NOTIFICATION_CENTER).toContain("className={'absolute right-3 z-30 ' + NOTIFICATION_TRIGGER_INSET_CLASS}");
    expect(NOTIFICATION_CENTER).not.toContain('bottom-[calc(3.5rem');

    expect(CONTEXTUAL_ACTION_BAR).toContain("import { CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS } from './canvasCornerSeats';");
    expect(CONTEXTUAL_ACTION_BAR).not.toContain('sm:bottom-12');
    expect(CONTEXTUAL_ACTION_BAR).not.toContain('sm:bottom-14');

    // The Jobs launcher renders in `automationRuntime`, outside `.app-chrome`,
    // and now reads its seat from here like the other three: this module is
    // boot-resident through `CanvasView`, so the import adds an edge and no
    // bytes. It concatenates the two class strings whole — Tailwind cannot see
    // a class built by interpolating a `calc()` body — so no copy of the
    // arithmetic survives in the host.
    expect(JOBS_LAUNCHER_HOST).toContain("import { AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS } from '@/ui/canvas/overlay/canvasCornerSeats';");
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

  it('MAGIC2 I3: seats the instant-effect pill above the strip in every tier, in the strip\'s own span', () => {
    const pill = {
      phone: rem(token(INSTANT_EFFECT_PILL_SEAT_CLASS, 'bottom-[')),
      wideCoarse: rem(token(INSTANT_EFFECT_PILL_SEAT_CLASS, 'sm:[@media(pointer:coarse)]:bottom-[')),
      wideFine: rem(token(INSTANT_EFFECT_PILL_SEAT_CLASS, 'sm:bottom-[')),
    };
    const AIR = 0.25;

    expect(pill.wideFine).toBeGreaterThanOrEqual(STRIP_SEAT.wideFine + CONTEXTUAL_ACTION_BAR_ROW_REM + AIR);
    expect(pill.wideCoarse).toBeGreaterThanOrEqual(STRIP_SEAT.wideCoarse + CONTEXTUAL_ACTION_BAR_ROW_REM + AIR);
    expect(pill.phone).toBeGreaterThanOrEqual(STRIP_SEAT.phone + CONTEXTUAL_ACTION_BAR_ROW_REM + AIR);
    // The strip's span already keeps the bell's and the launcher's column free.
    for (const prefix of ['sm:left-[', 'sm:right-[']) {
      expect(token(INSTANT_EFFECT_PILL_SEAT_CLASS, prefix)).toBe(token(CONTEXTUAL_ACTION_BAR_PLACEMENT_CLASS, prefix));
    }
    expect(token(INSTANT_EFFECT_PILL_SEAT_CLASS, 'bottom-[')).toContain('var(' + CANVAS_PEEK_INSET_VARIABLE + ',0px)');
    expect(INSTANT_EFFECT_PILL).toContain("import { INSTANT_EFFECT_PILL_SEAT_CLASS } from './canvasCornerSeats';");
    expect(INSTANT_EFFECT_PILL).toContain('className={INSTANT_EFFECT_PILL_SEAT_CLASS}');
  });
});
