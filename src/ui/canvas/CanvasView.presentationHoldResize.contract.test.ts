import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Pinned on source because CanvasView has no headless WebGL harness. Setting the canvas's size clears its pixels,
 * and while a Keep's presentation hold is open the canvas presents nothing, so a window resize during a Keep left
 * the photo blank until the Keep settled. Every stage resize goes through `whenCanvasPresentationFree`.
 */
const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

describe('canvas stage resize under a presentation hold', () => {
  it('routes the stage resize through the hold', () => {
    expect(CANVAS_VIEW).toMatch(/const syncCanvasStageSize = useCallback\(\(\) => whenCanvasPresentationFree\(applyCanvasStageSize\)/u);
  });

  it('sizes the canvas backing store only inside the deferred function', () => {
    const body = CANVAS_VIEW.slice(CANVAS_VIEW.indexOf('const applyCanvasStageSize = useCallback('), CANVAS_VIEW.indexOf('const syncCanvasStageSize = useCallback('));
    expect(body).toContain('canvas.width = pixelWidth;');
    expect(CANVAS_VIEW.split('canvas.width = pixelWidth;')).toHaveLength(2);
  });
});
