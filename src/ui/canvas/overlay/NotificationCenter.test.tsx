import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * The notification bell owns the bottom-right corner separately from
 * CanvasView's zoom bar, so the phone-peek strip would cover it unless it reads
 * the same measured inset variable. Outside peek the variable is `0px`, which
 * is why the offset is expressed as a `calc()` over the existing `3.5rem`
 * rather than as a second, conditional position.
 */
const source = readFileSync(new URL('./NotificationCenter.tsx', import.meta.url), 'utf8');
/**
 * The seat itself moved to `canvasCornerSeats.ts` on 2026-09-15, where the four
 * seats of this corner are one arithmetic with a test. This file keeps the half
 * of the contract that is the bell's own: that it takes its position from that
 * module by name, and declares no second copy of it.
 */
const seats = readFileSync(new URL('./canvasCornerSeats.ts', import.meta.url), 'utf8');

describe('NotificationCenter top-of-canvas band', () => {
  it('keeps the live toast column out of the picture and off the controls below it', () => {
    // Three overlays share the canvas top band. The Essentials selection HUD is
    // a persistent control (`absolute left-3 top-14` in CanvasView; Pro
    // bottom-stacks it instead) and the zoom readout sits at `top-12`. A 560px
    // toast column at `top-14` covered the HUD's Fit / Deselect / Invert / Copy
    // buttons at 1280x720 — and it takes the press as well as the pixels,
    // because each card is `pointer-events-auto`, for the 4.2-5.2s the toast is
    // up. Error toasts never auto-dismiss at all.
    //
    // Round 3 moved the column down to `top-24` to clear them. That traded one
    // collision for another: a fixed-width column with no `items-*` stretched a
    // 29-character confirmation into a 556x45 slab and parked it 96px below the
    // canvas top, across the optical centre of the first picture a user opens.
    //
    // The transient surface still moves rather than the persistent control, but
    // it moves the other way: `items-center` lets every card size to its own
    // sentence, and a card that is only as wide as its words clears the HUD's
    // left column at `top-3` without covering the photograph at all.
    expect(source).toContain('absolute left-1/2 z-30 flex w-[min(560px,calc(100%-24px))] -translate-x-1/2 flex-col items-center gap-2');
    expect(source).toContain("style={{ top: 'var(--canvas-toast-top, 12px)' }}");
    expect(source).not.toContain('top-14');
    expect(source).not.toContain('top-24');
  });
});

describe('NotificationCenter toast card', () => {
  it('arrives with the shared 220ms motion rather than appearing instantly', () => {
    // `animate-slide-up-fade` is the same utility the Zen hint, the panel sheet,
    // the Continue strip and the Hub sections use. The global reduced-motion cap
    // in `index.css` flattens every animation, so no per-component guard is
    // needed and none should be added here.
    expect(source).toContain("const TOAST_CARD_CLASS = 'pointer-events-auto flex animate-slide-up-fade items-start");
    expect(source).toContain("const TOAST_OVERFLOW_CLASS = 'flex animate-slide-up-fade items-center");
  });
});

describe('NotificationCenter bell', () => {
  it('takes the product\'s 44px floor on a coarse pointer', () => {
    // On a tablet the bell is the only route back to a message that has
    // already auto-dismissed, and it shipped at 32x32. The pair of classes is
    // byte for byte the one the crop strip and the canvas view bar use, and
    // the bell's own 4.5rem coarse seat is measured against this height.
    const trigger = source.slice(
      source.indexOf('focus-ring relative grid h-8 w-8'),
      source.indexOf('<Bell aria-hidden="true" className="h-3.5 w-3.5" />'),
    );

    expect(trigger).toContain('[@media(pointer:coarse)]:h-11');
    expect(trigger).toContain('[@media(pointer:coarse)]:w-11');
  });
});

describe('NotificationCenter history row', () => {
  it('keeps the age line readable on the surfaces the panel actually paints', () => {
    // The panel is `bg-panel-raised` and each row washes to `bg-hover`, where
    // `src/theme/proseAdmission.ts` measures dark `--text-muted` at 4.27 and
    // 3.91 — both under the 4.5 AA floor. 9px was also the smallest type in the
    // product, on the one line that says how old a message is.
    const ageLine = source.slice(source.indexOf('{notificationAgeLabel(notification.createdAt)}') - 120, source.indexOf('{notificationAgeLabel(notification.createdAt)}'));

    expect(ageLine).toContain('text-secondary');
    expect(ageLine).not.toContain('text-muted');
    expect(ageLine).not.toContain('text-[9px]');
  });
});

describe('NotificationCenter phone-peek inset', () => {
  it('offsets its bottom trigger by the measured peek inset, in both pointer tiers', () => {
    // The bell is the second seat of the canvas's bottom-right stack. The fine
    // tier is byte-for-byte the offset it has always had; the coarse tier is
    // one 44px control taller, because that is what the view bar below it
    // becomes on a touch pointer. A media query cannot live in an inline
    // style, which is why this stopped being one.
    expect(seats).toContain(
      "export const NOTIFICATION_TRIGGER_INSET_CLASS = 'bottom-[calc(3.5rem+var(--agent-canvas-reply-peek-inset,0px))] [@media(pointer:coarse)]:bottom-[calc(4.5rem+var(--agent-canvas-reply-peek-inset,0px))]';",
    );
    expect(source).toContain("import { NOTIFICATION_TRIGGER_INSET_CLASS } from './canvasCornerSeats';");
    expect(source).toContain("className={'absolute right-3 z-30 ' + NOTIFICATION_TRIGGER_INSET_CLASS}");
    expect(source).not.toContain('NOTIFICATION_TRIGGER_INSET_STYLE');
    // One declaration, not two: the bell must not grow a private copy back.
    expect(source).not.toContain('bottom-[calc(3.5rem');
  });

  it('keeps the panel anchored to its own trigger, not to the viewport', () => {
    // The panel is positioned relative to the offset trigger, so it inherits
    // the inset instead of needing a second copy of it.
    expect(source).toContain('className="absolute bottom-10 right-0 flex max-h-[min(360px,55vh)]');
    expect(source).not.toContain('bottom-14');
  });

  it('uses a measured variable, never a hard-coded strip height', () => {
    // The two files are tied together by
    // `transientDocumentPreviewWiring.contract.test.ts`, which is the one
    // deliberate new exact reader of CanvasView this lane adds.
    expect(seats).toContain('--agent-canvas-reply-peek-inset');
    expect(source).not.toContain('72px');
  });

  it('stays free of every agent and automation-runtime import', () => {
    const importSpecifiers = [
      ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu),
      ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
    ].map((match) => match[1]!);

    for (const specifier of importSpecifiers) {
      expect(specifier).not.toMatch(/^@\/(lib\/automation|automationRuntime|ui\/automation)\//u);
    }
  });
});
