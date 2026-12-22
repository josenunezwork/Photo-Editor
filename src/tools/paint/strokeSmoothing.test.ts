import { describe, expect, it } from 'vitest';

import type { BrushSample } from './brush';
import {
  createSmoother,
  flushSmoother,
  smoothPath,
  smoothingAlpha,
  smoothSample,
  SMOOTHING_MIN_ALPHA,
} from './strokeSmoothing';

const sample = (x: number, y: number, pressure = 1): BrushSample => ({ x, y, pressure });

describe('smoothingAlpha', () => {
  it('is an identity weight (1) at smoothing 0', () => {
    expect(smoothingAlpha(0)).toBe(1);
  });

  it('reaches the floor weight at smoothing 100', () => {
    expect(smoothingAlpha(100)).toBeCloseTo(SMOOTHING_MIN_ALPHA, 10);
  });

  it('is monotonically decreasing between 0 and 100', () => {
    expect(smoothingAlpha(25)).toBeGreaterThan(smoothingAlpha(50));
    expect(smoothingAlpha(50)).toBeGreaterThan(smoothingAlpha(75));
  });

  it('clamps out-of-range inputs', () => {
    expect(smoothingAlpha(-40)).toBe(1);
    expect(smoothingAlpha(999)).toBeCloseTo(SMOOTHING_MIN_ALPHA, 10);
  });

  it('always stays strictly above 0 so the cursor can converge', () => {
    for (let s = 0; s <= 100; s += 5) {
      expect(smoothingAlpha(s)).toBeGreaterThan(0);
    }
  });
});

describe('smoothSample', () => {
  it('is a bit-for-bit identity filter at smoothing 0', () => {
    const state = createSmoother(sample(0, 0, 0.2));
    const out = smoothSample(state, sample(37, -11, 0.9), 0);
    expect(out).toEqual(sample(37, -11, 0.9));
    // State snaps exactly onto the raw sample too.
    expect(state).toMatchObject({ x: 37, y: -11, pressure: 0.9 });
  });

  it('lags behind the raw pointer under smoothing (partial pull)', () => {
    const state = createSmoother(sample(0, 0));
    const out = smoothSample(state, sample(100, 0), 100);
    // With the floor weight the cursor moves only a fraction of the way.
    expect(out.x).toBeCloseTo(100 * SMOOTHING_MIN_ALPHA, 10);
    expect(out.x).toBeGreaterThan(0);
    expect(out.x).toBeLessThan(100);
  });

  it('converges onto a stationary pointer over repeated samples', () => {
    const state = createSmoother(sample(0, 0));
    let last = 0;

    for (let i = 0; i < 500; i += 1) {
      last = smoothSample(state, sample(100, 50), 90).x;
    }

    expect(last).toBeCloseTo(100, 4);
    expect(state.x).toBeCloseTo(100, 4);
    expect(state.y).toBeCloseTo(50, 4);
  });

  it('monotonically approaches the target without overshooting', () => {
    const state = createSmoother(sample(0, 0));
    let prev = -Infinity;

    for (let i = 0; i < 50; i += 1) {
      const next = smoothSample(state, sample(10, 0), 70).x;
      expect(next).toBeGreaterThanOrEqual(prev);
      expect(next).toBeLessThanOrEqual(10);
      prev = next;
    }
  });
});

describe('flushSmoother', () => {
  it('emits the raw endpoint when the cursor lags behind it', () => {
    const state = createSmoother(sample(0, 0));
    smoothSample(state, sample(100, 0), 100); // cursor now trails at ~6px
    const flushed = flushSmoother(state, sample(100, 0));
    expect(flushed).not.toBeNull();
    expect(flushed).toEqual(sample(100, 0));
    // Cursor is snapped exactly onto the endpoint after flushing.
    expect(state).toMatchObject({ x: 100, y: 0, pressure: 1 });
  });

  it('returns null when the cursor has already settled on the endpoint', () => {
    const state = createSmoother(sample(42, 7));
    expect(flushSmoother(state, sample(42, 7))).toBeNull();
  });

  it('returns null for a smoothing = 0 stroke (cursor is never behind)', () => {
    const state = createSmoother(sample(0, 0));
    const raw = sample(80, 20, 0.5);
    smoothSample(state, raw, 0); // identity: state === raw
    expect(flushSmoother(state, raw)).toBeNull();
  });
});

describe('smoothPath', () => {
  const circle = (points: number) => Array.from({ length: points + 1 }, (_, i) => {
    const angle = (i / points) * Math.PI * 2;
    return sample(100 * Math.cos(angle), 100 * Math.sin(angle));
  });
  const sharpestTurn = (path: readonly BrushSample[]) => {
    let sharpest = 0;
    for (let i = 2; i < path.length; i += 1) {
      const [a, b, c] = [path[i - 2]!, path[i - 1]!, path[i]!];
      const turn = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
      sharpest = Math.max(sharpest, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))));
    }
    return sharpest * 180 / Math.PI;
  };

  it('bends a quick circle instead of joining its reports with straight lines', () => {
    const raw = circle(12);
    const oncePerEvent = createSmoother(raw[0]!);
    const spread = createSmoother(raw[0]!);
    const polygon = raw.slice(1).map((point) => smoothSample(oncePerEvent, point, 60));
    const curve = raw.slice(1).flatMap((point, i) => smoothPath(spread, raw[i]!, point, 60));
    // Past the first report, whose direction is the start of the lag itself.
    expect(sharpestTurn(polygon.slice(2))).toBeGreaterThan(25);
    expect(sharpestTurn(curve.slice(18))).toBeLessThan(10);
  });

  it('is the one raw sample at smoothing 0, and one ordinary pull while the pointer rests', () => {
    expect(smoothPath(createSmoother(sample(0, 0)), sample(0, 0), sample(300, 40, 0.4), 0)).toEqual([sample(300, 40, 0.4)]);
    const rested = createSmoother(sample(0, 0));
    const pulled = createSmoother(sample(0, 0));
    expect(smoothPath(rested, sample(90, 0), sample(90, 0), 70)).toEqual([smoothSample(pulled, sample(90, 0), 70)]);
  });

  it('never leads the pointer and bounds the work of one event', () => {
    const path = smoothPath(createSmoother(sample(0, 0)), sample(0, 0), sample(5000, 0), 30);
    expect(path.length).toBeLessThanOrEqual(24);
    path.forEach((point, i) => expect(point.x).toBeLessThanOrEqual(5000 * (i + 1) / path.length));
  });
});
