import { describe, expect, it } from 'vitest';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { beginBrushStroke, extendBrushStroke, isTiledStrokeCoverageReader, readStrokeCoverageRegion, setStrokeCoverageMask, strokeCoverageSource, strokeDirtyRect } from '@/tools/paint/brush';
import { convolveKernel, convolveRegion, convolveSourceRect, convolveStroke } from '@/tools/paint/convolve';
import { beginOverlayFrame, overlayPulseLevel } from '@/ui/canvas/overlay/overlayMotion';
import { computeEdgeKeepMask, createSteadyEdgeKeepSession } from './steadyEdgeKeep';
import { snapClosedLasso } from './steadyLasso';
import { DEFAULT_STEADY_OPTIONS, steadyEdgeKeepActive, steadyHoldShapeActive } from './steadyOptions';
import { STEADY_LASSO_MORPH_MS, startSteadyLassoMorph } from './steadyOverlay';
import { evaluateSteadyShape, fitSteadyShape } from './steadyShape';

function makePhoto(width: number, height: number, paint: (x: number, y: number) => readonly [number, number, number]): HandPhoto {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      const o = (y * width + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function circleRing(cx: number, cy: number, r: number, count: number, wobble: (a: number, i: number) => number = () => 0): HandPoint[] {
  const pts: HandPoint[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * Math.PI * 2;
    const rad = r + wobble(a, i);
    pts.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad });
  }
  return pts;
}

describe('steadyOptions', () => {
  it('starts with Steady off everywhere, and gates edge-keep and hold-shape by tool', () => {
    expect(DEFAULT_STEADY_OPTIONS.lassoSteady).toBe(false);
    expect(DEFAULT_STEADY_OPTIONS.brushSteady).toBe(false);
    expect(DEFAULT_STEADY_OPTIONS.eraserSteady).toBe(false);
    expect(DEFAULT_STEADY_OPTIONS.dodgeBurnSteady).toBe(false);
    expect(DEFAULT_STEADY_OPTIONS.spongeSteady).toBe(false);
    expect(DEFAULT_STEADY_OPTIONS.blurSharpenSteady).toBe(false);

    const baseOpts = {
      lassoMode: 'freehand' as const,
      lassoSteady: true,
      brushSteady: true,
      eraserSteady: true,
      dodgeBurnSteady: true,
      spongeSteady: true,
      blurSharpenSteady: true,
      paintBlendMode: 'normal' as const,
    };
    const opts = baseOpts as never;

    expect(steadyEdgeKeepActive('dodgeBurn', opts, false, false)).toBe(true);
    expect(steadyEdgeKeepActive('sponge', opts, false, false)).toBe(true);
    expect(steadyEdgeKeepActive('blurSharpen', opts, false, false)).toBe(true);
    expect(steadyEdgeKeepActive('blurSharpen', { ...baseOpts, blurSharpenSteady: false } as never, false, false)).toBe(false);
    expect(steadyEdgeKeepActive('brush', opts, false, false)).toBe(false);
    expect(steadyEdgeKeepActive('brush', { ...baseOpts, paintBlendMode: 'color' } as never, false, false)).toBe(true);
    expect(steadyEdgeKeepActive('brush', opts, true, false)).toBe(true);
    expect(steadyEdgeKeepActive('eraser', opts, false, true)).toBe(true);
    expect(steadyHoldShapeActive('brush', opts)).toBe(true);
    expect(steadyHoldShapeActive('eraser', opts)).toBe(true);
    expect(steadyHoldShapeActive('dodgeBurn', opts)).toBe(false);
    expect(steadyHoldShapeActive('blurSharpen', opts)).toBe(false);
  });
});

describe('steadyLasso', () => {
  it('pulls a shaky loop onto a clear object edge without pushing any point worse', () => {
    const cx = 120, cy = 120, r = 70;
    const photo = makePhoto(240, 240, (x, y) => (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r ? [42, 68, 110] : [232, 228, 220]));
    const shaky = circleRing(cx, cy, r, 72, (a) => 4.5 * Math.sin(3 * a) + 2.0 * Math.cos(5 * a));
    const beforeErrs = shaky.map((p) => Math.abs(Math.hypot(p.x - cx, p.y - cy) - r));
    const beforeMean = beforeErrs.reduce((s, v) => s + v, 0) / beforeErrs.length;
    const beforeMax = Math.max(...beforeErrs);

    const snapped = snapClosedLasso(photo, shaky, { reach: 12 });
    expect(snapped).not.toBeNull();
    const afterErrs = snapped!.points.map((p) => Math.abs(Math.hypot(p.x - cx, p.y - cy) - r));
    const afterMean = afterErrs.reduce((s, v) => s + v, 0) / afterErrs.length;
    const afterMax = Math.max(...afterErrs);
    expect(beforeMean).toBeGreaterThan(2.5);
    expect(afterMean).toBeLessThan(1.0);
    expect(afterMax).toBeLessThan(beforeMax - 1.5);
  });

  it('leaves a low-contrast uniform area untouched', () => {
    const photo = makePhoto(160, 160, (x, y) => [140 + ((x + y) % 3), 140, 140]);
    const rough = circleRing(80, 80, 35, 48, (a) => 4 * Math.sin(3 * a));
    expect(snapClosedLasso(photo, rough, { reach: 12 })).toBeNull();
  });

  it('does not jump past the true edge onto a stronger interior stripe', () => {
    const cx = 100, cy = 100, rOuter = 50, rStripe = 40;
    const photo = makePhoto(200, 200, (x, y) => {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d <= rStripe) return [250, 250, 250];
      if (d <= rOuter) return [80, 84, 92];
      return [178, 174, 166];
    });
    const shaky = circleRing(cx, cy, rOuter, 72, (a) => 2.5 * Math.sin(4 * a));
    const snapped = snapClosedLasso(photo, shaky, { reach: 12 });
    expect(snapped).not.toBeNull();
    // Every snapped point must stay on the outer boundary (~50), never pulled to the bright inner stripe (40).
    for (const p of snapped!.points) {
      expect(Math.abs(Math.hypot(p.x - cx, p.y - cy) - rOuter)).toBeLessThan(3);
    }
  });

  it('does not jump outward across a cast shadow onto the outer shadow edge', () => {
    const cx = 100, cy = 100, rPlate = 48, rShadow = 58;
    const photo = makePhoto(200, 200, (x, y) => {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d <= rPlate) return [225, 222, 215]; // bright plate
      if (d <= rShadow) return [45, 38, 32];   // dark cast shadow band
      return [195, 165, 128];                  // bright wood table
    });
    const shaky = circleRing(cx, cy, rPlate, 72, (a) => 3.0 * Math.sin(3 * a));
    const snapped = snapClosedLasso(photo, shaky, { reach: 12 });
    expect(snapped).not.toBeNull();
    const beforeMean = shaky.reduce((s, p) => s + Math.abs(Math.hypot(p.x - cx, p.y - cy) - rPlate), 0) / shaky.length;
    const afterMean = snapped!.points.reduce((s, p) => s + Math.abs(Math.hypot(p.x - cx, p.y - cy) - rPlate), 0) / snapped!.points.length;
    expect(afterMean).toBeLessThan(beforeMean);
    // Every point must stay near the plate rim (~48) and never move outward past the drawn line onto the shadow (~58).
    for (const p of snapped!.points) {
      expect(Math.abs(Math.hypot(p.x - cx, p.y - cy) - rPlate)).toBeLessThan(3.0);
    }
  });

  it('snaps onto a thin drawn border line on uniform paper via snapToLine', () => {
    const photo = makePhoto(200, 200, (x, y) => {
      const onBorder = (Math.abs(x - 50) <= 1 || Math.abs(x - 150) <= 1) && y >= 50 && y <= 150
        || (Math.abs(y - 50) <= 1 || Math.abs(y - 150) <= 1) && x >= 50 && x <= 150;
      return onBorder ? [25, 25, 25] : [240, 238, 232];
    });
    // Slightly shifted rectangle (4 px off the thin border line)
    const rough: HandPoint[] = [
      { x: 54, y: 54 }, { x: 146, y: 54 }, { x: 146, y: 146 }, { x: 54, y: 146 },
    ];
    const snapped = snapClosedLasso(photo, rough, { reach: 12 });
    expect(snapped).not.toBeNull();
    // Midpoints of each side should move close to 50 / 150.
    const distToFrame = (p: HandPoint) => Math.min(Math.abs(p.x - 50), Math.abs(p.x - 150), Math.abs(p.y - 50), Math.abs(p.y - 150));
    const meanAfter = snapped!.points.reduce((s, p) => s + distToFrame(p), 0) / snapped!.points.length;
    expect(meanAfter).toBeLessThan(2.2);
  });
});

describe('steadyShape', () => {
  it('recognizes a shaky line and lets the end turn and stretch', () => {
    const raw = Array.from({ length: 24 }, (_, i) => ({
      x: 20 + i * 5,
      y: 60 + Math.sin(i * 1.1) * 2.5,
      pressure: 1,
    }));
    const shape = fitSteadyShape(raw, 1);
    expect(shape?.kind).toBe('line');
    const stretched = evaluateSteadyShape(shape!, { x: 220, y: 120 });
    expect(stretched.closed).toBe(false);
    expect(stretched.samples[0]!.x).toBeCloseTo(20, 1);
    expect(stretched.samples.at(-1)!.x).toBeCloseTo(220, 1);
    expect(stretched.samples.at(-1)!.y).toBeCloseTo(120, 1);
  });

  it('recognizes a shaky circle and scales radius cleanly on drag', () => {
    const raw = circleRing(100, 100, 40, 36, (a) => Math.sin(3 * a) * 2.5).map((p) => ({ ...p, pressure: 1 }));
    raw.push({ ...raw[0]! });
    const shape = fitSteadyShape(raw, 1);
    expect(shape?.kind).toBe('circle');
    const resized = evaluateSteadyShape(shape!, { x: 165, y: 100 });
    expect(resized.closed).toBe(true);
    const c = shape!.kind === 'circle' ? shape!.center : { x: 100, y: 100 };
    const radii = resized.samples.map((p) => Math.hypot(p.x - c.x, p.y - c.y));
    expect(Math.min(...radii)).toBeGreaterThan(60);
    expect(Math.max(...radii)).toBeLessThan(70);
  });

  it('recognizes a circular arc and rotates/stretches around the start anchor', () => {
    const raw = Array.from({ length: 24 }, (_, i) => {
      const a = -Math.PI * 0.75 + (i / 23) * (Math.PI * 0.6);
      return { x: 100 + Math.cos(a) * 60 + Math.sin(i) * 1.5, y: 120 + Math.sin(a) * 60, pressure: 1 };
    });
    const shape = fitSteadyShape(raw, 1);
    expect(shape?.kind).toBe('arc');
    const turned = evaluateSteadyShape(shape!, { x: 200, y: 150 });
    expect(turned.samples[0]!.x).toBeCloseTo(raw[0]!.x, 1);
    expect(turned.samples.at(-1)!.x).toBeCloseTo(200, 1);
    expect(turned.samples.at(-1)!.y).toBeCloseTo(150, 1);
  });

  it('preserves brush spacing and flow along a held smooth line', () => {
    const raw = Array.from({ length: 24 }, (_, i) => ({ x: 20 + i * 10, y: 60 + Math.sin(i) * 2, pressure: 1 }));
    const shape = fitSteadyShape(raw, 1)!;
    const evaluated = evaluateSteadyShape(shape, { x: 260, y: 60 });
    const opts = { size: 20, hardness: 100, opacity: 100, flow: 25, spacing: 200, kind: 'brush' as const };
    const stroke = beginBrushStroke(300, 120, { x: 0, y: 0 }, evaluated.samples[0]!, opts, null);
    const lastIdx = evaluated.samples.length - 1;
    for (let i = 1; i <= lastIdx; i += 1) {
      extendBrushStroke(stroke, evaluated.samples[i]!, opts, null, !evaluated.closed && i === lastIdx);
    }
    const reader = strokeCoverageSource(stroke);
    const covAt = (x: number) => (reader instanceof Float32Array ? reader[60 * 300 + x] ?? 0 : reader.coverageAt(x, 60));
    // With spacing=200% (40 px pitch) on a 20 px brush, midpoints between dabs stay 0 and dab centers stay near flow 0.25.
    expect(covAt(20)).toBeCloseTo(0.25, 2);
    expect(covAt(40)).toBe(0);
    expect(covAt(60)).toBeCloseTo(0.25, 2);
  });

  it('ignores tiny taps so dots stay dots', () => {
    const dot = [{ x: 10, y: 10, pressure: 1 }, { x: 11, y: 10.5, pressure: 1 }, { x: 12, y: 11, pressure: 1 }, { x: 12, y: 11, pressure: 1 }];
    expect(fitSteadyShape(dot, 1)).toBeNull();
  });

  it('leaves non-shape scribbles alone instead of collapsing them into a tiny line', () => {
    const figureEight = Array.from({ length: 48 }, (_, i) => {
      const t = (i / 47) * Math.PI * 2;
      return { x: 100 + Math.sin(t) * 60, y: 100 + Math.sin(2 * t) * 40, pressure: 1 };
    });
    expect(fitSteadyShape(figureEight, 1)).toBeNull();
  });
});

describe('steadyEdgeKeep', () => {
  it('keeps coverage inside the starting thing without spilling over the edge', () => {
    const photo = makePhoto(100, 100, (x) => (x < 50 ? [45 + Math.round(x * 0.5), 55, 70] : [230, 225, 218]));
    const { alpha } = computeEdgeKeepMask(photo, { x: 35, y: 50 });
    expect(alpha[50 * 100 + 35]).toBeGreaterThan(0.95);
    expect(alpha[50 * 100 + 44]).toBeGreaterThan(0.85);
    expect(alpha[50 * 100 + 54]).toBe(0);
    expect(alpha[50 * 100 + 70]).toBe(0);

    // Verify brush coverage masking leaves background pixels at 0 even when brush crosses x=50.
    const opts = { size: 40, hardness: 80, opacity: 100, flow: 100, spacing: 10, kind: 'brush' as const };
    const stroke = beginBrushStroke(100, 100, { x: 0, y: 0 }, { x: 45, y: 50, pressure: 1 }, opts, null);
    extendBrushStroke(stroke, { x: 55, y: 50, pressure: 1 }, opts, null);
    setStrokeCoverageMask(stroke, (x, y) => alpha[y * 100 + x] ?? 0);
    const reader = strokeCoverageSource(stroke);
    expect(reader instanceof Float32Array).toBe(false);
    if (!(reader instanceof Float32Array)) {
      expect(reader.coverageAt(42, 50)).toBeGreaterThan(0.8);
      expect(reader.coverageAt(56, 50)).toBe(0);
    }
  });

  it('keeps the tiled reader fast path when an edge-keep mask is attached on a large canvas', () => {
    const opts = { size: 40, hardness: 80, opacity: 100, flow: 100, spacing: 10, kind: 'brush' as const };
    const stroke = beginBrushStroke(2048, 2048, { x: 0, y: 0 }, { x: 200, y: 200, pressure: 1 }, opts, null);
    extendBrushStroke(stroke, { x: 260, y: 200, pressure: 1 }, opts, null);
    setStrokeCoverageMask(stroke, (x) => (x < 230 ? 1 : 0));
    const reader = strokeCoverageSource(stroke);
    expect(isTiledStrokeCoverageReader(reader)).toBe(true);
    let insideMax = 0;
    let outsideMax = 0;
    if (isTiledStrokeCoverageReader(reader)) {
      reader.forEachAllocatedTile({ x: 180, y: 180, w: 120, h: 40 }, (x0, y0, x1, y1, tile, stride, tileX, tileY) => {
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const v = tile[(y - tileY) * stride + (x - tileX)] ?? 0;
            if (x < 230) insideMax = Math.max(insideMax, v);
            else outsideMax = Math.max(outsideMax, v);
          }
        }
      });
    }
    expect(insideMax).toBeGreaterThan(0.8);
    expect(outsideMax).toBe(0);
  });

  it('keeps a sharp horizontal step pixel-exact without leaving an untouched rim inside the edge', () => {
    const photo = makePhoto(160, 160, (_, y) => (y < 80 ? [50, 75, 110] : [232, 228, 222]));
    const { alpha } = computeEdgeKeepMask(photo, { x: 80, y: 40 });
    expect(alpha[79 * 160 + 80]).toBeGreaterThan(0.95);
    expect(alpha[78 * 160 + 80]).toBeGreaterThan(0.95);
    expect(alpha[81 * 160 + 80]).toBe(0);
  });

  it('does not leak across a defocused 4 px boundary on a textured object', () => {
    // Textured coral knit on left (x < 78), 4 px optical ramp (78..82), pale mint on right (x >= 82).
    const photo = makePhoto(160, 160, (x, y) => {
      const knit = ((x * 3 + y * 5) % 4 === 0 ? -24 : 10);
      const coral: [number, number, number] = [232 + knit, 96 + Math.round(knit * 0.5), 88 + Math.round(knit * 0.5)];
      const mint: [number, number, number] = [212, 226, 218];
      if (x < 78) return coral;
      if (x >= 82) return mint;
      const t = (x - 77) / 5;
      return [
        Math.round(coral[0] * (1 - t) + mint[0] * t),
        Math.round(coral[1] * (1 - t) + mint[1] * t),
        Math.round(coral[2] * (1 - t) + mint[2] * t),
      ];
    });
    const { alpha } = computeEdgeKeepMask(photo, { x: 45, y: 80 });
    expect(alpha[80 * 160 + 70]).toBeGreaterThan(0.9);
    expect(alpha[80 * 160 + 84]).toBe(0);
    expect(alpha[80 * 160 + 92]).toBe(0);
  });

  it('expands edge-keep cleanly past initial bounds on a pixel layer via withCleanComposite', () => {
    const photo = makePhoto(1000, 120, (x) => (x < 900 ? [50, 70, 95] : [235, 232, 226]));
    let cleanReads = 0;
    const readRect = (rx: number, ry: number, rw: number, rh: number) => {
      const data = new Uint8ClampedArray(rw * rh * 4);
      for (let y = 0; y < rh; y += 1) {
        const src = ((ry + y) * photo.width + rx) * 4;
        data.set(photo.data.subarray(src, src + rw * 4), y * rw * 4);
      }
      return { width: rw, height: rh, data };
    };
    const compositor = {
      isContextLost: () => false,
      readCompositeRegionPixelsSrgb: (_doc: unknown, r: { x: number; y: number; w: number; h: number }) => readRect(r.x, r.y, r.w, r.h),
      captureCompositeRectSample: (_doc: unknown, r: { x: number; y: number; width: number; height: number }) => readRect(r.x, r.y, r.width, r.height),
    };
    const layer = { id: 'l1', offset: { x: 0, y: 0 }, size: { w: 1000, h: 120 }, sourceSize: { w: 1000, h: 120 }, rotation: 0 };
    const session = createSteadyEdgeKeepSession({
      compositor: compositor as never,
      document: { width: 1000, height: 120 } as never,
      target: { kind: 'layer', layer: layer as never, width: 1000, height: 120 },
      startDocPoints: [{ x: 100, y: 60 }],
      brushSize: 40,
      zoom: 1,
      withCleanComposite: (refresh) => { cleanReads += 1; refresh(); },
    });
    expect(session).not.toBeNull();
    // Dragging past initial 360 px pad (x=100+360=460) must expand instead of cutting off live preview.
    session!.ensureCovered({ x: 80, y: 40, w: 720, h: 40 });
    expect(cleanReads).toBe(1);
    expect(session!.alphaAt(760, 60)).toBeGreaterThan(0.9);
    expect(session!.alphaAt(930, 60)).toBe(0);
    session!.dispose();
  });

  it('keeps a blur stroke across an edge from changing pixels beyond the edge in both region and whole-stroke paths', () => {
    const w = 120, h = 80;
    // Left half (x < 60): textured light label; right half (x >= 60): dark mug with fine stripe so any blur changes pixels.
    const photo = makePhoto(w, h, (x, y) => {
      if (x < 60) {
        const grain = ((x + y) & 1) ? 14 : -14;
        return [224 + grain, 218 + grain, 206 + grain];
      }
      const stripe = (x % 4 < 2) ? 20 : 65;
      return [stripe, Math.round(stripe * 0.7), Math.round(stripe * 0.5)];
    });
    const source = new Uint8Array(photo.data);
    const { alpha } = computeEdgeKeepMask(photo, { x: 35, y: 40 });
    const opts = { size: 48, hardness: 80, opacity: 100, flow: 100, spacing: 10, kind: 'brush' as const };
    const stroke = beginBrushStroke(w, h, { x: 0, y: 0 }, { x: 35, y: 40, pressure: 1 }, opts, null);
    extendBrushStroke(stroke, { x: 90, y: 40, pressure: 1 }, opts, null);
    const mask = (x: number, y: number) => alpha[y * w + x] ?? 0;
    setStrokeCoverageMask(stroke, mask);

    const kernel = convolveKernel('blur', 100, w, h);
    const dirty = strokeDirtyRect(stroke)!;
    const wholeOut = convolveStroke(source, w, h, strokeCoverageSource(stroke), dirty, kernel, 1, mask);

    // Region frame path (`readStrokeCoverageRegion` + `convolveRegion`) must match whole-stroke byte-for-byte.
    const srcRect = convolveSourceRect(dirty, w, h, kernel.radius);
    const winData = new Uint8Array(srcRect.w * srcRect.h * 4);
    for (let row = 0; row < srcRect.h; row += 1) {
      const start = ((srcRect.y + row) * w + srcRect.x) * 4;
      winData.set(source.subarray(start, start + srcRect.w * 4), row * srcRect.w * 4);
    }
    const regionCov = readStrokeCoverageRegion(stroke, dirty);
    const regionOut = convolveRegion({ x: srcRect.x, y: srcRect.y, width: srcRect.w, height: srcRect.h, data: winData }, w, h, regionCov, dirty, kernel, undefined, 1, mask);

    let insideChanged = 0;
    let outsideMaxDiff = 0;
    for (let row = 0; row < dirty.h; row += 1) {
      const y = dirty.y + row;
      for (let col = 0; col < dirty.w; col += 1) {
        const x = dirty.x + col;
        const wi = (y * w + x) * 4;
        const ri = (row * dirty.w + col) * 4;
        expect(regionOut[ri]).toBe(wholeOut[wi]);
        expect(regionOut[ri + 1]).toBe(wholeOut[wi + 1]);
        expect(regionOut[ri + 2]).toBe(wholeOut[wi + 2]);
        const diff = Math.abs(wholeOut[wi]! - source[wi]!) + Math.abs(wholeOut[wi + 1]! - source[wi + 1]!) + Math.abs(wholeOut[wi + 2]! - source[wi + 2]!);
        if (x <= 58 && y >= 30 && y <= 50 && diff > 0) insideChanged += 1;
        if (x >= 62) outsideMaxDiff = Math.max(outsideMaxDiff, diff);
      }
    }
    expect(insideChanged).toBeGreaterThan(100);
    expect(outsideMaxDiff).toBe(0);
    // Label pixel 2 px inside the edge (x=58, y=40) stays bright (~224) instead of darkened by the dark side across x=60.
    expect(wholeOut[(40 * w + 58) * 4]!).toBeGreaterThan(210);
  });

  it('does not rebuild edge-keep near any document border during drag', () => {
    const w = 1000, h = 400;
    const photo = makePhoto(w, h, (x) => (x < 300 ? [60, 80, 105] : [230, 225, 218]));
    let cleanReads = 0;
    const readRect = (rx: number, ry: number, rw: number, rh: number) => {
      const data = new Uint8ClampedArray(rw * rh * 4);
      for (let y = 0; y < rh; y += 1) {
        const src = ((ry + y) * w + rx) * 4;
        data.set(photo.data.subarray(src, src + rw * 4), y * rw * 4);
      }
      return { width: rw, height: rh, data };
    };
    const compositor = {
      isContextLost: () => false,
      readCompositeRegionPixelsSrgb: (_doc: unknown, r: { x: number; y: number; w: number; h: number }) => readRect(r.x, r.y, r.w, r.h),
      captureCompositeRectSample: (_doc: unknown, r: { x: number; y: number; width: number; height: number }) => readRect(r.x, r.y, r.width, r.height),
    };
    const layer = { id: 'l1', offset: { x: 0, y: 0 }, size: { w, h }, sourceSize: { w, h }, rotation: 0 };
    const session = createSteadyEdgeKeepSession({
      compositor: compositor as never,
      document: { width: w, height: h } as never,
      target: { kind: 'layer', layer: layer as never, width: w, height: h },
      startDocPoints: [{ x: 30, y: 30 }],
      brushSize: 120,
      zoom: 1,
      withCleanComposite: (refresh) => { cleanReads += 1; refresh(); },
    });
    expect(session).not.toBeNull();
    // 10 consecutive drag frames within m=90 px of the left and top borders must trigger 0 rebuilds.
    for (let i = 0; i < 10; i += 1) {
      session!.ensureCovered({ x: 0, y: 0, w: 120, h: 120 + i * 10 });
    }
    expect(cleanReads).toBe(0);
    // Same check near the right and bottom borders.
    const bottomRight = createSteadyEdgeKeepSession({
      compositor: compositor as never,
      document: { width: w, height: h } as never,
      target: { kind: 'layer', layer: layer as never, width: w, height: h },
      startDocPoints: [{ x: w - 30, y: h - 30 }],
      brushSize: 120,
      zoom: 1,
      withCleanComposite: (refresh) => { cleanReads += 1; refresh(); },
    });
    expect(bottomRight).not.toBeNull();
    for (let i = 0; i < 10; i += 1) {
      bottomRight!.ensureCovered({ x: w - 120, y: h - 120 - i * 10, w: 120, h: 120 });
    }
    expect(cleanReads).toBe(0);
    session!.dispose();
    bottomRight!.dispose();
  });

  it('skips uncovered blocks in sparse convolveRegion while matching whole-stroke output byte-for-byte', () => {
    const w = 512, h = 384;
    const photo = makePhoto(w, h, (x, y) => [((x * 17 + y * 9) & 127) + 80, ((x * 5 + y * 13) & 127) + 60, 140]);
    const source = new Uint8Array(photo.data);
    const opts = { size: 32, hardness: 80, opacity: 100, flow: 100, spacing: 15, kind: 'brush' as const };
    const stroke = beginBrushStroke(w, h, { x: 0, y: 0 }, { x: 40, y: 40, pressure: 1 }, opts, null);
    extendBrushStroke(stroke, { x: 470, y: 340, pressure: 1 }, opts, null);
    const dirty = strokeDirtyRect(stroke)!;
    const kernel = convolveKernel('blur', 80, w, h);

    let maskCalls = 0;
    const mask = (x: number, _y: number) => { maskCalls += 1; return x < 300 ? 1 : 0; };
    setStrokeCoverageMask(stroke, (x) => (x < 300 ? 1 : 0));
    const cov = readStrokeCoverageRegion(stroke, dirty);
    const srcRect = convolveSourceRect(dirty, w, h, kernel.radius);
    const winData = new Uint8Array(srcRect.w * srcRect.h * 4);
    for (let row = 0; row < srcRect.h; row += 1) {
      const start = ((srcRect.y + row) * w + srcRect.x) * 4;
      winData.set(source.subarray(start, start + srcRect.w * 4), row * srcRect.w * 4);
    }
    const regionOut = convolveRegion({ x: srcRect.x, y: srcRect.y, width: srcRect.w, height: srcRect.h, data: winData }, w, h, cov, dirty, kernel, undefined, 1, mask);
    // Uncovered diagonal corners are skipped: maskCalls must be less than half of needed.w * needed.h.
    expect(maskCalls).toBeLessThan(Math.floor((srcRect.w * srcRect.h) / 2));

    const wholeOut = convolveStroke(source, w, h, strokeCoverageSource(stroke), dirty, kernel, 1, (x) => (x < 300 ? 1 : 0));
    let mismatches = 0;
    for (let row = 0; row < dirty.h; row += 1) {
      const y = dirty.y + row;
      for (let col = 0; col < dirty.w; col += 1) {
        const x = dirty.x + col;
        const wi = (y * w + x) * 4;
        const ri = (row * dirty.w + col) * 4;
        if (regionOut[ri] !== wholeOut[wi] || regionOut[ri + 1] !== wholeOut[wi + 1] || regionOut[ri + 2] !== wholeOut[wi + 2]) {
          mismatches += 1;
        }
      }
    }
    expect(mismatches).toBe(0);
  });
});

describe('steadyOverlay reduced motion', () => {
  it('stays within 160 ms and stands still under reduced motion', () => {
    expect(STEADY_LASSO_MORPH_MS).toBeLessThanOrEqual(160);
    beginOverlayFrame(100, true);
    startSteadyLassoMorph('doc-1', [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], [{ x: 1, y: 1 }, { x: 11, y: 1 }, { x: 11, y: 11 }]);
    expect(overlayPulseLevel('steady-lasso-snap')).toBe(0);

    beginOverlayFrame(200, false);
    startSteadyLassoMorph('doc-1', [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], [{ x: 1, y: 1 }, { x: 11, y: 1 }, { x: 11, y: 11 }]);
    beginOverlayFrame(200, false);
    expect(overlayPulseLevel('steady-lasso-snap')).toBe(1);
    beginOverlayFrame(200 + STEADY_LASSO_MORPH_MS + 10, false);
    expect(overlayPulseLevel('steady-lasso-snap')).toBe(0);
  });
});
