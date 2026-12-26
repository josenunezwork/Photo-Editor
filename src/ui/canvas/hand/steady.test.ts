import { describe, expect, it } from 'vitest';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { beginBrushStroke, extendBrushStroke, setStrokeCoverageMask, strokeCoverageSource } from '@/tools/paint/brush';
import { beginOverlayFrame, overlayPulseLevel } from '@/ui/canvas/overlay/overlayMotion';
import { computeEdgeKeepMask } from './steadyEdgeKeep';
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
  it('defaults Steady on for Lasso only, and gates edge-keep and hold-shape by tool', () => {
    expect(DEFAULT_STEADY_OPTIONS.lassoSteady).toBe(true);
    expect(DEFAULT_STEADY_OPTIONS.brushSteady).toBe(false);
    expect(DEFAULT_STEADY_OPTIONS.eraserSteady).toBe(false);
    expect(DEFAULT_STEADY_OPTIONS.dodgeBurnSteady).toBe(false);
    expect(DEFAULT_STEADY_OPTIONS.spongeSteady).toBe(false);

    const baseOpts = {
      lassoMode: 'freehand' as const,
      lassoSteady: true,
      brushSteady: true,
      eraserSteady: true,
      dodgeBurnSteady: true,
      spongeSteady: true,
      paintBlendMode: 'normal' as const,
    };
    const opts = baseOpts as never;

    expect(steadyEdgeKeepActive('dodgeBurn', opts, false, false)).toBe(true);
    expect(steadyEdgeKeepActive('sponge', opts, false, false)).toBe(true);
    expect(steadyEdgeKeepActive('brush', opts, false, false)).toBe(false);
    expect(steadyEdgeKeepActive('brush', { ...baseOpts, paintBlendMode: 'color' } as never, false, false)).toBe(true);
    expect(steadyEdgeKeepActive('brush', opts, true, false)).toBe(true);
    expect(steadyEdgeKeepActive('eraser', opts, false, true)).toBe(true);
    expect(steadyHoldShapeActive('brush', opts)).toBe(true);
    expect(steadyHoldShapeActive('eraser', opts)).toBe(true);
    expect(steadyHoldShapeActive('dodgeBurn', opts)).toBe(false);
  });
});

describe('steadyLasso', () => {
  it('pulls a shaky loop onto a clear object edge', () => {
    const cx = 100, cy = 100, r = 46;
    const photo = makePhoto(200, 200, (x, y) => (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r ? [42, 68, 110] : [232, 228, 220]));
    const shaky = circleRing(cx, cy, r, 72, (a) => 5.5 * Math.sin(5 * a) + 2.5 * Math.cos(11 * a));
    const beforeMean = shaky.reduce((s, p) => s + Math.abs(Math.hypot(p.x - cx, p.y - cy) - r), 0) / shaky.length;

    const snapped = snapClosedLasso(photo, shaky, { reach: 12 });
    expect(snapped).not.toBeNull();
    const afterMean = snapped!.points.reduce((s, p) => s + Math.abs(Math.hypot(p.x - cx, p.y - cy) - r), 0) / snapped!.points.length;
    const afterMax = Math.max(...snapped!.points.map((p) => Math.abs(Math.hypot(p.x - cx, p.y - cy) - r)));
    expect(beforeMean).toBeGreaterThan(3.5);
    expect(afterMean).toBeLessThan(1.2);
    expect(afterMax).toBeLessThan(2.5);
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
    // Every point must lock onto the plate rim (~48), never jump across the dark shadow onto ~58.
    for (const p of snapped!.points) {
      expect(Math.abs(Math.hypot(p.x - cx, p.y - cy) - rPlate)).toBeLessThan(2.5);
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

  it('ignores tiny taps so dots stay dots', () => {
    const dot = [{ x: 10, y: 10, pressure: 1 }, { x: 11, y: 10.5, pressure: 1 }, { x: 12, y: 11, pressure: 1 }, { x: 12, y: 11, pressure: 1 }];
    expect(fitSteadyShape(dot, 1)).toBeNull();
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
