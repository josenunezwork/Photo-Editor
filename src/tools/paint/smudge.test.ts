import { describe, expect, it } from 'vitest';

import {
  applySmudgeDab,
  beginSmudgeStroke,
  consumeSmudgePendingRegion,
  extendSmudgeStroke,
  materializeSmudgePixels,
  smudgeStrokeDirtyRect,
  smudgeStrokeTouchedTileRects,
} from './smudge';

const geometry = {
  offset: { x: 0, y: 0 },
  rotation: 0,
  size: { w: 3, h: 1 },
  sourceSize: { w: 3, h: 1 },
};

describe('Smudge paint', () => {
  it('persists the pickup buffer and compounds successive dabs', () => {
    const pixels = new Uint8Array([
      255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 255,
    ]);
    const options = { size: 1, hardness: 100, spacing: 100, rate: 100 };
    const stroke = beginSmudgeStroke(pixels, 3, 1, geometry, { x: 0.5, y: 0.5, pressure: 1 }, options, null);
    applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
    expect(stroke.pixels.slice(4, 8)).toEqual(new Uint8Array([255, 0, 0, 255]));
    applySmudgeDab(stroke, { x: 2.5, y: 0.5, pressure: 1 }, options);
    expect(stroke.pixels.slice(8, 12)).toEqual(new Uint8Array([255, 0, 0, 255]));
  });

  it('rate zero picks up current pixels and a zero selection clips the dab', () => {
    const pixels = new Uint8Array([10, 20, 30, 255, 200, 210, 220, 255, 1, 2, 3, 255]);
    const selection = { id: 'selection', width: 3, height: 1, data: new Float32Array([1, 0, 1]), bounds: { x: 0, y: 0, w: 3, h: 1 }, feather: 0 };
    const options = { size: 1, hardness: 100, spacing: 100, rate: 0 };
    const stroke = beginSmudgeStroke(pixels, 3, 1, geometry, { x: 0.5, y: 0.5, pressure: 1 }, options, selection);
    applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, { ...options, rate: 100 });
    expect(stroke.pixels.slice(4, 8)).toEqual(pixels.slice(4, 8));
  });

  it('clips a perspective-quad layer by the selection where its pixels land, not where its offset says', () => {
    const pixels = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 255]);
    // The quad lands the 3x1 layer at document x 10..13; the selection covers exactly that.
    const quadGeometry = {
      ...geometry,
      quad: { corners: [{ x: 10, y: 0 }, { x: 13, y: 0 }, { x: 13, y: 1 }, { x: 10, y: 1 }] as const },
    };
    const mask = new Float32Array(20);
    mask.fill(1, 10, 13);
    const selection = { id: 'selection', width: 20, height: 1, data: mask, bounds: { x: 10, y: 0, w: 3, h: 1 }, feather: 0 };
    const options = { size: 1, hardness: 100, spacing: 100, rate: 100 };
    const stroke = beginSmudgeStroke(pixels, 3, 1, quadGeometry, { x: 0.5, y: 0.5, pressure: 1 }, options, selection);
    applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
    expect(stroke.pixels.slice(4, 8)).toEqual(new Uint8Array([255, 0, 0, 255]));
  });

  it('produces bit-identical pixels across multi-tile strokes with demand-paged readRegion and incremental pending regions', () => {
    const width = 600;
    const height = 400;
    const base = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        base[idx] = (x * 13 + y * 7) & 255;
        base[idx + 1] = (x * 5 + y * 19 + 40) & 255;
        base[idx + 2] = (x * 11 + y * 3 + 90) & 255;
        base[idx + 3] = 255;
      }
    }
    const largeGeo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: width, h: height }, sourceSize: { w: width, h: height } };
    const options = { size: 48, hardness: 35, spacing: 25, rate: 65 };
    let regionReads = 0;
    const readRegion = (rect: { x: number; y: number; w: number; h: number }) => {
      regionReads += 1;
      const out = new Uint8Array(rect.w * rect.h * 4);
      const rowBytes = rect.w * 4;
      for (let row = 0; row < rect.h; row += 1) {
        const src = ((rect.y + row) * width + rect.x) * 4;
        out.set(base.subarray(src, src + rowBytes), row * rowBytes);
      }
      return out;
    };

    const flat = beginSmudgeStroke(base, width, height, largeGeo, { x: 220, y: 210, pressure: 0.9 }, options, null);
    const tiled = beginSmudgeStroke(new Uint8Array(0), width, height, largeGeo, { x: 220, y: 210, pressure: 0.9 }, options, null, readRegion);

    const gpuCanvas = base.slice();
    const applyPending = () => {
      const pending = consumeSmudgePendingRegion(tiled);
      if (!pending) return;
      const { rect, pixels: sub } = pending;
      const rowBytes = rect.w * 4;
      for (let row = 0; row < rect.h; row += 1) {
        const dst = ((rect.y + row) * width + rect.x) * 4;
        gpuCanvas.set(sub.subarray(row * rowBytes, (row + 1) * rowBytes), dst);
      }
    };
    applyPending();

    // Cross the (256, 256) four-tile intersection diagonally.
    extendSmudgeStroke(flat, { x: 310, y: 295, pressure: 0.8 }, options);
    extendSmudgeStroke(tiled, { x: 310, y: 295, pressure: 0.8 }, options);
    applyPending();

    expect(regionReads).toBeLessThanOrEqual(4);
    expect(gpuCanvas).toEqual(flat.pixels);
    regionReads = 0;
    expect(materializeSmudgePixels(tiled)).toEqual(flat.pixels);
  });

  it('reports only the history tiles a diagonal stroke wrote, and every changed pixel lies in one', () => {
    const width = 1024;
    const height = 768;
    const base = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      base[i * 4] = (i * 7) & 255;
      base[i * 4 + 1] = (i * 13 + 50) & 255;
      base[i * 4 + 2] = (i * 3) & 255;
      base[i * 4 + 3] = 255;
    }
    const geo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: width, h: height }, sourceSize: { w: width, h: height } };
    const options = { size: 40, hardness: 50, spacing: 25, rate: 80 };
    for (const tiled of [false, true]) {
      const readRegion = (r: { x: number; y: number; w: number; h: number }) => {
        const out = new Uint8Array(r.w * r.h * 4);
        for (let row = 0; row < r.h; row += 1) {
          const src = ((r.y + row) * width + r.x) * 4;
          out.set(base.subarray(src, src + r.w * 4), row * r.w * 4);
        }
        return out;
      };
      const stroke = tiled
        ? beginSmudgeStroke(new Uint8Array(0), width, height, geo, { x: 20, y: 20, pressure: 1 }, options, null, readRegion)
        : beginSmudgeStroke(base, width, height, geo, { x: 20, y: 20, pressure: 1 }, options, null);
      extendSmudgeStroke(stroke, { x: 1000, y: 750, pressure: 1 }, options);
      const rects = smudgeStrokeTouchedTileRects(stroke)!;
      const dirty = smudgeStrokeDirtyRect(stroke)!;
      const bboxTiles = Math.ceil((dirty.x + dirty.w) / 256) * Math.ceil((dirty.y + dirty.h) / 256);
      // Diagonal: 4x3 bbox grid, fewer tiles touched.
      expect(rects.length).toBeLessThan(bboxTiles);
      expect(rects.length).toBeGreaterThan(0);
      const out = materializeSmudgePixels(stroke);
      let changed = 0;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          if (out[i] === base[i] && out[i + 1] === base[i + 1] && out[i + 2] === base[i + 2] && out[i + 3] === base[i + 3]) continue;
          changed += 1;
          expect(rects.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)).toBe(true);
        }
      }
      expect(changed).toBeGreaterThan(0);
    }
  });

  it('reports no touched tiles for a stroke that wrote nothing', () => {
    const geo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: 8, h: 8 }, sourceSize: { w: 8, h: 8 } };
    const selection = { id: 's', width: 8, height: 8, data: new Float32Array(64), bounds: { x: 0, y: 0, w: 8, h: 8 }, feather: 0 };
    const options = { size: 4, hardness: 100, spacing: 100, rate: 100 };
    const stroke = beginSmudgeStroke(new Uint8Array(8 * 8 * 4).fill(9), 8, 8, geo, { x: 4, y: 4, pressure: 1 }, options, selection);
    expect(smudgeStrokeTouchedTileRects(stroke)).toBeNull();
  });

  it('a click without dragging, or a drag over flat colour, dirties nothing', () => {
    const geo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: 16, h: 16 }, sourceSize: { w: 16, h: 16 } };
    const options = { size: 6, hardness: 50, spacing: 25, rate: 70 };
    const varied = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < varied.length; i += 1) varied[i] = i % 4 === 3 ? (i % 8 === 3 ? 255 : 120) : (i * 37) & 255;
    const click = beginSmudgeStroke(varied.slice(), 16, 16, geo, { x: 8, y: 8, pressure: 1 }, options, null);
    expect(smudgeStrokeDirtyRect(click)).toBeNull();
    expect(smudgeStrokeTouchedTileRects(click)).toBeNull();
    expect(consumeSmudgePendingRegion(click)).toBeNull();
    expect(click.pixels).toEqual(varied);

    const flat = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < flat.length; i += 4) flat.set([90, 140, 200, 255], i);
    const drag = beginSmudgeStroke(flat.slice(), 16, 16, geo, { x: 4, y: 8, pressure: 1 }, options, null);
    extendSmudgeStroke(drag, { x: 12, y: 8, pressure: 1 }, options);
    expect(smudgeStrokeDirtyRect(drag)).toBeNull();
    expect(smudgeStrokeTouchedTileRects(drag)).toBeNull();
    expect(consumeSmudgePendingRegion(drag)).toBeNull();
  });

  it('a drag across a colour boundary still reports every changed pixel', () => {
    const geo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: 16, h: 16 }, sourceSize: { w: 16, h: 16 } };
    const options = { size: 6, hardness: 50, spacing: 25, rate: 70 };
    const base = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i += 1) base.set((i % 16) < 8 ? [250, 10, 10, 255] : [10, 10, 250, 255], i * 4);
    const stroke = beginSmudgeStroke(base.slice(), 16, 16, geo, { x: 4, y: 8, pressure: 1 }, options, null);
    extendSmudgeStroke(stroke, { x: 12, y: 8, pressure: 1 }, options);
    const dirty = smudgeStrokeDirtyRect(stroke)!;
    let changed = 0;
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        const i = (y * 16 + x) * 4;
        if (stroke.pixels.slice(i, i + 4).every((v, k) => v === base[i + k])) continue;
        changed += 1;
        expect(x >= dirty.x && x < dirty.x + dirty.w && y >= dirty.y && y < dirty.y + dirty.h).toBe(true);
      }
    }
    expect(changed).toBeGreaterThan(0);
  });

  describe('a drag at the default Spacing', () => {
    const width = 420;
    const height = 120;
    const wide = { ...geometry, size: { w: width, h: height }, sourceSize: { w: width, h: height } };
    const paint = (dark: (x: number, y: number) => boolean) => {
      const pixels = new Uint8Array(width * height * 4).fill(255);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (dark(x, y)) pixels.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
      return pixels;
    };
    const row = (pixels: Uint8Array, from: number, count: number) => Array.from({ length: count }, (_, i) => pixels[(60 * width + from + i) * 4]!);
    const press = { x: 80, y: 60, pressure: 1 };
    const drag = (pixels: Uint8Array, spacing: number, to: number) => {
      const options = { size: 100, hardness: 100, spacing, rate: 80 };
      const stroke = beginSmudgeStroke(pixels, width, height, wide, press, options, null);
      extendSmudgeStroke(stroke, { x: to, y: 60, pressure: 1 }, options);
      return stroke.pixels;
    };

    it('pulls a speck out as one streak, not a row of beads; a wide Spacing still leaves separate dabs', () => {
      const speck = paint((x, y) => Math.abs(x - 80) < 3 && Math.abs(y - 60) < 3);
      const marks = (values: readonly number[]) => values.filter((value, i) => value < 250 && !(values[i - 1]! < 250)).length;
      const ink = (values: readonly number[]) => values.reduce((sum, value) => sum + 255 - value, 0);
      const streak = row(drag(speck, 10, 200), 90, 160);
      expect(ink(streak)).toBeGreaterThan(200);
      expect(marks(streak)).toBe(1);
      expect(marks(row(drag(speck, 40, 200), 90, 160))).toBeGreaterThan(1);
    });

    it('drags a large shape as far as one dab per pitch did', () => {
      const half = paint((x) => x < 80);
      const options = { size: 100, hardness: 100, spacing: 10, rate: 80 };
      const once = beginSmudgeStroke(half, width, height, wide, press, options, null);
      for (let x = 90; x <= 280; x += 10) applySmudgeDab(once, { x, y: 60, pressure: 1 }, options);
      const ink = (pixels: Uint8Array) => row(pixels, 80, 300).reduce((sum, value) => sum + 255 - value, 0) / 255;
      expect(Math.abs(ink(drag(half, 10, 280)) / ink(once.pixels) - 1)).toBeLessThan(0.1);
    });
  });
});
