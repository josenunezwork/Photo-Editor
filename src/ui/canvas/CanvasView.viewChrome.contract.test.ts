import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { canvasHudZoomActionLabel } from '@/lib/shell/canvasHud';

/**
 * Invariants about the canvas's own chrome, pinned on source: the controls live
 * inside CanvasView's render, which needs a live GL context, a measured canvas
 * and a pointer, so no jsdom render reaches them.
 *
 * One glyph, one meaning. `Scan` means "fit the selection in view" in the
 * selection HUD and in the Navigator's Selection button; wearing it on Actual
 * size made the same picture mean two opposite things a few pixels apart in one
 * viewport.
 */
const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

function bottomControlsBar(): string {
  // The querySelector at the resize observer names the same attribute, so anchor
  // on the JSX attribute's own indentation rather than the first occurrence.
  const start = CANVAS_VIEW.indexOf('\n        data-canvas-bottom-controls="true"');
  expect(start).toBeGreaterThan(-1);
  const end = CANVAS_VIEW.indexOf('{circleItRegion ? (', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW.slice(start, end);
}

describe('canvas bottom-right view bar', () => {
  it('renders Actual size as the literal 100%, keeping the shared accessible name', () => {
    const bar = bottomControlsBar();
    const control = bar.slice(
      bar.indexOf('<Tooltip content={actualSizeMeta.tooltip} side="top">'),
      bar.indexOf('</Tooltip>', bar.indexOf('<Tooltip content={actualSizeMeta.tooltip} side="top">')),
    );

    expect(control).toContain('aria-label={actualSizeMeta.label}');
    expect(control).toContain('100%');
    expect(control).toContain('disabled={!document}');
    // The click still does both halves of the shipped action.
    expect(control).toContain('actualSize();');
    expect(control).toContain('showZoomReadout(1);');
    // The label itself is still the one the Navigator and the menu share.
    expect(canvasHudZoomActionLabel('actual-size', true)).toBe('Actual size');
  });

  it('gives no two controls in the bar the same lucide glyph', () => {
    const bar = bottomControlsBar();
    const glyphs = [...bar.matchAll(/<([A-Z][A-Za-z0-9]*) aria-hidden="true" className=/g)].map((match) => match[1]);

    expect(glyphs.length).toBeGreaterThan(4);
    expect(new Set(glyphs).size).toBe(glyphs.length);
    // Scan is the selection-fit glyph. It must not reappear on a zoom action.
    expect(glyphs).not.toContain('Scan');
  });
});
