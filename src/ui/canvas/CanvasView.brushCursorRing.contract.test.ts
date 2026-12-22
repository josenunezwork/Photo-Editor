import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { brushCursorMetrics } from '@/lib/shell/brushCursor';
import { TOOL_IDS, toolHasFamily, toolsInFamily } from '@/model/toolRegistry';

/**
 * The on-canvas size ring is drawn inside CanvasView's overlay rAF, which no
 * jsdom render reaches: the loop needs a live 2D context, a measured canvas and
 * a pointer. So the invariant is pinned where it is decided — on the gate's
 * source text — plus a data check that the registry family and the metrics
 * helper still agree about which tools have a ring to draw.
 *
 * `brush-cursor` is the single declaration of that set (toolRegistry.ts:22).
 * Re-enumerating tool ids at the draw site is what left Dodge / Burn, Sponge,
 * Blur / Sharpen and Smudge ringless while their definitions claimed the family.
 */
const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

// The last term hides the ring while a press would be refused (`toolPressBlock`); not-allowed shows instead.
const RING_GATE = "if (toolHasFamily(activeTool, 'brush-cursor') && brushCursorRef.current && document && !pressBlockedRef.current) {";

describe('canvas brush-cursor ring gate', () => {
  it('asks the tool registry for the family instead of re-listing tool ids', () => {
    expect(CANVAS_VIEW).toContain(RING_GATE);
    expect(CANVAS_VIEW).toContain("import { toolHasFamily } from '@/model/toolRegistry';");
  });

  it('keeps no id enumeration in front of the ring', () => {
    const gateIndex = CANVAS_VIEW.indexOf(RING_GATE);
    expect(gateIndex).toBeGreaterThan(-1);
    // The superseded disjunction, in the exact shape that shipped before this gate.
    expect(CANVAS_VIEW).not.toContain(
      "if ((activeTool === 'brush' || activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'clone' || activeTool === 'heal' || activeTool === 'liquify') && brushCursorRef.current && document) {",
    );
    // The ring body must be reached by the family test, not by a nested id check.
    const body = CANVAS_VIEW.slice(gateIndex, CANVAS_VIEW.indexOf('drawBrushCursorRing(context, cursor, metrics, 1)', gateIndex));
    expect(body).toContain('const metrics = brushCursorMetrics(activeTool, toolOptions, viewport.zoom, brushCursorTip);');
  });

  it('covers the four effect brushes the registry declares, and nothing outside the family', () => {
    const family = toolsInFamily('brush-cursor');
    for (const effectBrush of ['dodgeBurn', 'sponge', 'blurSharpen', 'smudge'] as const) {
      expect(family).toContain(effectBrush);
    }

    const options = { brushHardness: 50, brushSize: 40, healHardness: 50, liquifySize: 60 };
    for (const id of TOOL_IDS) {
      const hasRing = brushCursorMetrics(id, options, 1) !== null;
      expect(hasRing, `${id} ring availability matches its brush-cursor family`).toBe(
        toolHasFamily(id, 'brush-cursor'),
      );
    }
  });

  // Heal draws its core from its own hardness, so a Heal-only change must redraw the ring.
  it('redraws the ring when either hardness changes', () => {
    expect(CANVAS_VIEW).toContain('toolOptions.brushHardness, toolOptions.brushSize,');
    expect(CANVAS_VIEW).toContain('toolOptions.healAutomatic, toolOptions.healHardness,');
    // An image tip drops the inner ring, so choosing one must redraw it too.
    expect(CANVAS_VIEW).toContain('toolOptions.brushTipId, toolOptions.eraserTipId,');
    // A non-square tip's outline turns with its angle, and an imported tip can finish decoding after it is chosen.
    expect(CANVAS_VIEW).toContain('brushCursorTip, toolOptions.brushTipAngle, toolOptions.eraserTipAngle,');
  });
});
