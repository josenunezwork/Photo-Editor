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
