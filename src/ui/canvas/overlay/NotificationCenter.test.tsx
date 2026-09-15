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

describe('NotificationCenter top-of-canvas band', () => {
  it('anchors the live toast column below the surfaces that already own the top band', () => {
    // Three overlays share the canvas top band. The Essentials selection HUD is
    // a persistent control (`absolute left-3 top-14` in CanvasView; Pro
    // bottom-stacks it instead) and the zoom readout sits at `top-12`. A 560px
    // toast column at `top-14` covered the HUD's Fit / Deselect / Invert / Copy
    // buttons at 1280x720 — and it takes the press as well as the pixels,
    // because each card is `pointer-events-auto`, for the 4.2-5.2s the toast is
    // up. Error toasts never auto-dismiss at all.
    //
    // The transient surface moves, not the persistent control: 96px clears the
    // HUD band (56 + ~36) and the zoom-readout band (48 + ~30) together, which
    // is why the offset is `top-24` and not a new token or a magic pixel.
    expect(source).toContain('absolute left-1/2 top-24 z-30 flex w-[min(560px,calc(100%-24px))]');
    expect(source).not.toContain('top-14');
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
  it('offsets its bottom trigger by the measured peek inset', () => {
    expect(source).toContain(
      "const NOTIFICATION_TRIGGER_INSET_STYLE = { bottom: 'calc(3.5rem + var(--agent-canvas-reply-peek-inset, 0px))' } as const;",
    );
    expect(source).toContain('style={NOTIFICATION_TRIGGER_INSET_STYLE}');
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
    expect(source).toContain('--agent-canvas-reply-peek-inset');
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
