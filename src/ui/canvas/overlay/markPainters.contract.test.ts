import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_CANVAS_INK, HANDLE_FILL, type CanvasInk } from './canvasInk';
import { drawHandle, handleSize, readoutTextWidth, strokeCased, type HandleShape } from './markPainters';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const LIGHT_INK: CanvasInk = { ink: '#1d4ed8', light: true };

function strokesOf(draw: (context: CanvasRenderingContext2D) => void) {
  const strokes: { style: string; width: number }[] = [];
  const fills: string[] = [];
  const context = {
    strokeStyle: '', fillStyle: '', lineWidth: 0,
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), setLineDash: vi.fn(), beginPath: vi.fn(), arc: vi.fn(),
    stroke() { strokes.push({ style: this.strokeStyle, width: this.lineWidth }); },
    strokeRect() { strokes.push({ style: this.strokeStyle, width: this.lineWidth }); },
    fill() { fills.push(this.fillStyle); },
    fillRect() { fills.push(this.fillStyle); },
    measureText: (text: string) => ({ width: [...text].reduce((sum, char) => sum + (char === '1' ? 4 : 7), 0) }),
  };
  draw(context as unknown as CanvasRenderingContext2D);
  return { strokes, fills };
}

describe('marks over the photo', () => {
  it('puts a casing 1 px wider on each side under every line', () => {
    for (const ink of [DEFAULT_CANVAS_INK, LIGHT_INK]) {
      const [casing, line] = strokesOf((context) => strokeCased(context, ink)).strokes;
      expect(casing!.width).toBe(line!.width + 2);
      expect(casing!.style).toMatch(ink.light ? /^rgba\(255,255,255/u : /^rgba\(14,14,16/u);
      expect(line!.style).toBe(ink.ink + 'ff');
    }
  });

  it('shows a handle at rest, under the pointer and held by size and fill, in one hue', () => {
    for (const shape of ['corner', 'side', 'anchor', 'round'] as const satisfies readonly HandleShape[]) {
      expect(handleSize(shape, 'hover')).toBe(handleSize(shape, 'rest') + 2);
      const [rest, held] = (['rest', 'active'] as const).map((state) => strokesOf((context) => drawHandle(context, shape, { x: 5, y: 5 }, DEFAULT_CANVAS_INK, state)));
      expect([rest!.fills, rest!.strokes.at(-1)!.style]).toEqual([[HANDLE_FILL], DEFAULT_CANVAS_INK.ink]);
      expect([held!.fills, held!.strokes.at(-1)!.style]).toEqual([[DEFAULT_CANVAS_INK.ink], HANDLE_FILL]);
      expect(rest!.strokes[0]).toEqual({ style: 'rgba(14,14,16,0.6)', width: 3 });
    }
  });

  it('keeps a readout the same width while its digits run', () => {
    strokesOf((context) => { expect(readoutTextWidth(context, '111 px')).toBe(readoutTextWidth(context, '888 px')); });
  });

  // A mark that picks its own colours is right on the photo it was judged on. Painters take ink, casing and plates from here.
  it('leaves no painter with its own handle fill, plate or yellow', () => {
    for (const file of ['./overlayPainters.tsx', './selectionDragOverlay.ts', './geometryFramePainters.ts', './hoveredHandle.ts']) {
      const source = read(file);
      expect(source, file).not.toMatch(/#1f1f22|#ffd60a|rgba\((?:24, ?24, ?28|31, ?31, ?34|58, ?58, ?66|82, ?86, ?98)/iu);
    }
  });

  it('draws canvas cursors in one place, not in the stylesheet', () => {
    const drawn = [...read('../../../index.css').matchAll(/(\.cursor-[\w-]+)[^{}]*\{\s*cursor:\s*url\(/gu)].map((match) => match[1]);
    expect(drawn.filter((name) => name !== '.cursor-brush-precise')).toEqual([]);
    expect(read('../CanvasView.tsx')).toContain('canvasCursor(cursorClass, { tool: activeTool');
  });
});
