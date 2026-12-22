import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { TOOL_IDS } from '@/model/toolRegistry';
import { toolCursorClass } from '@/ui/canvas/hooks/toolCursor';
import { canvasCursor, cursorGlyph, cursorSvg } from './canvasCursors';
import { resizeCursorClass, rotateCursorClass } from './cursorDirection';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
/** Every cursor class the canvas code can hand over, read from the code itself. */
const CLASSES = [...new Set(['../hooks/toolCursor.ts', '../hooks/useCanvasInteraction.ts', '../geometry/rectTransform.tsx', './cursorDirection.ts', '../../../lib/selection/selectionInteraction.ts']
  .flatMap((file) => read(file).match(/'cursor-[a-z-]*[a-z]'/gu) ?? []).map((quoted) => quoted.slice(1, -1)))];
const DIRECTIONS = Array.from({ length: 24 }, (_, step) => (step * Math.PI) / 12);

describe('canvas cursors', () => {
  it('draws every class the canvas uses, except the two the system says best', () => {
    expect(CLASSES.length).toBeGreaterThan(18);
    const undrawn = CLASSES.filter((name) => !cursorGlyph(name, { tool: 'move' }));
    expect(undrawn.sort()).toEqual(['cursor-default', 'cursor-not-allowed']);
    for (const angle of DIRECTIONS) {
      expect(cursorGlyph(resizeCursorClass(angle), { tool: 'transform' })).not.toBeNull();
      expect(cursorGlyph(rotateCursorClass(angle), { tool: 'transform' })).not.toBeNull();
    }
  });

  it('cases every line in white and lands its hotspot inside the box', () => {
    for (const tool of TOOL_IDS) {
      for (const name of [...CLASSES, toolCursorClass({ activeTool: tool, altKey: false, pressBlocked: false, settingSource: false })]) {
        const glyph = cursorGlyph(name, { tool });
        if (!glyph) continue;
        for (const at of glyph.hotspot) { expect(at).toBeGreaterThanOrEqual(0); expect(at).toBeLessThan(32); }
        const svg = cursorSvg(glyph);
        expect(svg).toContain('width="32" height="32"');
        const [casing, ink] = svg.split('stroke="#111113"').map((layer) => [...layer.matchAll(/stroke-width="([\d.]+)"/gu)].map((match) => Number(match[1])));
        expect(casing!.length).toBeGreaterThan(0);
        expect(casing).toEqual(ink!.map((width) => width + 2.5));
      }
    }
  });

  it('tells the tools and the held keys apart', () => {
    const drawn = (['marquee', 'lasso', 'magneticLasso', 'wand', 'crop', 'pen', 'bucket', 'brush'] as const)
      .map((tool) => canvasCursor('cursor-crosshair', { tool }));
    expect(new Set(drawn).size).toBe(drawn.length);
    const keys = ['crosshair', 'select-add', 'select-subtract', 'select-intersect', 'select-constrain', 'select-center']
      .map((name) => canvasCursor('cursor-' + name, { tool: 'lasso' }));
    expect(new Set(keys).size).toBe(keys.length);
    expect(canvasCursor('cursor-crosshair', { tool: 'pen', pen: 'closing' })).not.toBe(canvasCursor('cursor-crosshair', { tool: 'pen' }));
  });

  it('names a system cursor behind every drawing, and nothing for a refused press', () => {
    expect(canvasCursor('cursor-crop-ns', { tool: 'crop' })).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\) 16 16, ns-resize$/u);
    expect(canvasCursor('cursor-not-allowed', { tool: 'brush' })).toBeUndefined();
  });
});
