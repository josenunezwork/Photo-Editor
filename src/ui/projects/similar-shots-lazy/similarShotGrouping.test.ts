import { describe, expect, it } from 'vitest';
import { extractSimilarShotFeature, type ShotPixels } from './similarShotFeatures';
import {
  groupSimilarShots,
  planKeepBestOfEachFlags,
  planKeepOneInStackFlags,
  rankStackShots,
  type SimilarShotInput,
} from './similarShotGrouping';

interface SyntheticSceneOpts {
  readonly width?: number;
  readonly height?: number;
  readonly bg: readonly [number, number, number];
  readonly fg: readonly [number, number, number];
  readonly accent: readonly [number, number, number];
  readonly shape: 'circle-bars' | 'diamond-grid';
  readonly shiftX?: number;
  readonly shiftY?: number;
  readonly zoom?: number;
  readonly brightness?: number;
  readonly blurPasses?: number;
  readonly noiseAmp?: number;
}

function makeScene(opts: SyntheticSceneOpts): ShotPixels {
  const width = opts.width ?? 96;
  const height = opts.height ?? 72;
  const shiftX = opts.shiftX ?? 0;
  const shiftY = opts.shiftY ?? 0;
  const zoom = opts.zoom ?? 1;
  const brightness = opts.brightness ?? 1;
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = ((x / width - 0.5) / zoom) - shiftX;
      const ny = ((y / height - 0.5) / zoom) - shiftY;
      let r = opts.bg[0];
      let g = opts.bg[1];
      let b = opts.bg[2];

      if (opts.shape === 'circle-bars') {
        const dist = Math.hypot(nx * 1.15, ny * 1.15);
        if (dist < 0.28) {
          const stripe = Math.floor((nx + 0.5) * 14) % 2 === 0;
          const col = stripe ? opts.fg : opts.accent;
          r = col[0];
          g = col[1];
          b = col[2];
        } else if (dist < 0.31) {
          r = opts.accent[0] * 0.6;
          g = opts.accent[1] * 0.6;
          b = opts.accent[2] * 0.6;
        }
      } else {
        const manhattan = Math.abs(nx) * 1.1 + Math.abs(ny) * 1.4;
        if (manhattan < 0.32) {
          const checker = (Math.floor((nx + 0.5) * 20) + Math.floor((ny + 0.5) * 20)) % 2 === 0;
          const col = checker ? opts.fg : opts.accent;
          r = col[0];
          g = col[1];
          b = col[2];
        }
      }

      const off = (y * width + x) * 4;
      data[off] = Math.min(255, Math.max(0, Math.round(r * brightness)));
      data[off + 1] = Math.min(255, Math.max(0, Math.round(g * brightness)));
      data[off + 2] = Math.min(255, Math.max(0, Math.round(b * brightness)));
      data[off + 3] = 255;
    }
  }

  // Optional box-blur passes to simulate defocus/motion blur.
  let cur = data;
  for (let pass = 0; pass < (opts.blurPasses ?? 0); pass++) {
    const next = new Uint8ClampedArray(cur.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = Math.min(height - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(width - 1, Math.max(0, x + dx));
            const o = (yy * width + xx) * 4;
            sr += cur[o]!;
            sg += cur[o + 1]!;
            sb += cur[o + 2]!;
            n += 1;
          }
        }
        const o = (y * width + x) * 4;
        next[o] = Math.round(sr / n);
        next[o + 1] = Math.round(sg / n);
        next[o + 2] = Math.round(sb / n);
        next[o + 3] = 255;
      }
    }
    cur = next;
  }

  // Deterministic pseudo-random noise.
  if (opts.noiseAmp && opts.noiseAmp > 0) {
    let seed = 1337;
    for (let i = 0; i < cur.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const n = (((seed & 0xff) / 255) - 0.5) * 2 * opts.noiseAmp;
      cur[i] = Math.min(255, Math.max(0, Math.round(cur[i]! + n)));
      cur[i + 1] = Math.min(255, Math.max(0, Math.round(cur[i + 1]! + n)));
      cur[i + 2] = Math.min(255, Math.max(0, Math.round(cur[i + 2]! + n)));
    }
  }

  return { width, height, data: cur };
}

describe('similarShotGrouping', () => {
  it('stacks shifted, zoomed, darkened, blurred, and noisy shots of the same scene while rejecting lookalikes and puts the sharpest first', () => {
    const t0 = Date.UTC(2026, 6, 1, 12, 0, 0);
    const baseScene: SyntheticSceneOpts = {
      bg: [220, 224, 228],
      fg: [175, 78, 52],
      accent: [52, 42, 38],
      shape: 'circle-bars',
    };
    const lookalikeGreen: SyntheticSceneOpts = {
      bg: [220, 224, 228],
      fg: [58, 152, 82],
      accent: [34, 72, 48],
      shape: 'circle-bars',
    };
    const otherSubject: SyntheticSceneOpts = {
      bg: [220, 224, 228],
      fg: [62, 88, 168],
      accent: [28, 36, 62],
      shape: 'diamond-grid',
    };

    const inputs: SimilarShotInput[] = [
      { id: 's-blur', width: 96, height: 72, capture: { capturedAt: t0, make: 'Sony', model: 'A7' }, feature: extractSimilarShotFeature(makeScene({ ...baseScene, blurPasses: 3 })) },
      { id: 's-sharp', width: 96, height: 72, capture: { capturedAt: t0 + 1500, make: 'Sony', model: 'A7' }, feature: extractSimilarShotFeature(makeScene(baseScene)) },
      { id: 's-shift', width: 96, height: 72, capture: { capturedAt: t0 + 3000, make: 'Sony', model: 'A7' }, feature: extractSimilarShotFeature(makeScene({ ...baseScene, shiftX: 0.04, blurPasses: 2 })) },
      { id: 's-noisy', width: 96, height: 72, capture: { capturedAt: t0 + 4500, make: 'Sony', model: 'A7' }, feature: extractSimilarShotFeature(makeScene({ ...baseScene, blurPasses: 2, noiseAmp: 26 })) },
      { id: 's-bright', width: 96, height: 72, capture: { capturedAt: t0 + 6000, make: 'Sony', model: 'A7' }, feature: extractSimilarShotFeature(makeScene({ ...baseScene, brightness: 1.15, blurPasses: 2 })) },
      { id: 'lookalike-green', width: 96, height: 72, capture: { capturedAt: t0 + 8000, make: 'Sony', model: 'A7' }, feature: extractSimilarShotFeature(makeScene(lookalikeGreen)) },
      { id: 'other-shape', width: 96, height: 72, capture: { capturedAt: t0 + 9000, make: 'Sony', model: 'A7' }, feature: extractSimilarShotFeature(makeScene(otherSubject)) },
      // Same visual scene but taken 2 hours later on a different camera -> must stay separate.
      { id: 'different-cam', width: 96, height: 72, capture: { capturedAt: t0 + 2000, make: 'Canon', model: 'R5' }, feature: extractSimilarShotFeature(makeScene(baseScene)) },
      { id: 'hours-later', width: 96, height: 72, capture: { capturedAt: t0 + 2 * 3600_000, make: 'Sony', model: 'A7' }, feature: extractSimilarShotFeature(makeScene(baseScene)) },
    ];

    const grouped = groupSimilarShots(inputs);
    expect(grouped.stacks).toHaveLength(1);
    const stack = grouped.stacks[0]!;
    expect(stack.shots.map(s => s.id).sort()).toEqual(['s-blur', 's-bright', 's-noisy', 's-sharp', 's-shift']);
    expect(stack.bestId).toBe('s-sharp');
    expect(stack.bestReason).toBe('sharpest');
    expect([...grouped.singles].sort()).toEqual(['different-cam', 'hours-later', 'lookalike-green', 'other-shape']);
  });

  it('prefers intact framing with "nobody-cut-off" and balanced exposure with "best-light"', () => {
    const baseScene: SyntheticSceneOpts = {
      bg: [224, 224, 224],
      fg: [158, 74, 52],
      accent: [52, 42, 38],
      shape: 'circle-bars',
    };

    const clean = extractSimilarShotFeature(makeScene(baseScene));
    const cutLeft = extractSimilarShotFeature(makeScene({ ...baseScene, shiftX: -0.36 }));
    const cutTop = extractSimilarShotFeature(makeScene({ ...baseScene, shiftY: -0.34 }));
    const cutRank = rankStackShots([
      { id: 'cut-left', width: 96, height: 72, feature: cutLeft },
      { id: 'clean', width: 96, height: 72, feature: clean },
      { id: 'cut-top', width: 96, height: 72, feature: cutTop },
    ], new Map());
    expect(cutRank.shots[0]!.id).toBe('clean');
    expect(cutRank.bestReason).toBe('nobody-cut-off');

    const balanced = extractSimilarShotFeature(makeScene({ ...baseScene, bg: [130, 134, 140] }));
    const burnt = extractSimilarShotFeature(makeScene({ ...baseScene, bg: [130, 134, 140], brightness: 2.3 }));
    const crushed = extractSimilarShotFeature(makeScene({ ...baseScene, bg: [130, 134, 140], brightness: 0.12 }));
    const lightRank = rankStackShots([
      { id: 'burnt', width: 96, height: 72, feature: burnt },
      { id: 'balanced', width: 96, height: 72, feature: balanced },
      { id: 'crushed', width: 96, height: 72, feature: crushed },
    ], new Map());
    expect(lightRank.shots[0]!.id).toBe('balanced');
    expect(lightRank.bestReason).toBe('best-light');
  });

  it('never alters hand-picked or hand-rated photos when planning Keep the best of each or Keep this one', () => {
    const stacks = [
      {
        id: 'stack:1',
        bestId: 'a1',
        bestReason: 'sharpest' as const,
        shots: [
          { id: 'a1', score: 0.95, isBest: true, bestReason: 'sharpest' as const, runnerUpNote: null, shiftX: 0, shiftY: 0, subjectX: 0.5, subjectY: 0.5 },
          { id: 'a2', score: 0.72, isBest: false, bestReason: null, runnerUpNote: 'softer' as const, shiftX: 0, shiftY: 0, subjectX: 0.5, subjectY: 0.5 },
        ],
      },
      {
        id: 'stack:2',
        bestId: 'b1',
        bestReason: 'best-light' as const,
        shots: [
          { id: 'b1', score: 0.92, isBest: true, bestReason: 'best-light' as const, runnerUpNote: null, shiftX: 0, shiftY: 0, subjectX: 0.5, subjectY: 0.5 },
          { id: 'b2', score: 0.80, isBest: false, bestReason: null, runnerUpNote: null, shiftX: 0, shiftY: 0, subjectX: 0.5, subjectY: 0.5 },
          { id: 'b3', score: 0.75, isBest: false, bestReason: null, runnerUpNote: null, shiftX: 0, shiftY: 0, subjectX: 0.5, subjectY: 0.5 },
        ],
      },
      {
        id: 'stack:3',
        bestId: 'c1',
        bestReason: 'sharpest' as const,
        shots: [
          { id: 'c1', score: 0.96, isBest: true, bestReason: 'sharpest' as const, runnerUpNote: null, shiftX: 0, shiftY: 0, subjectX: 0.5, subjectY: 0.5 },
          { id: 'c2', score: 0.70, isBest: false, bestReason: null, runnerUpNote: 'softer' as const, shiftX: 0, shiftY: 0, subjectX: 0.5, subjectY: 0.5 },
        ],
      },
    ];

    const docs = new Map<string, { id: string; flag?: 'pick' | 'reject'; rating?: number }>([
      ['a1', { id: 'a1' }],
      ['a2', { id: 'a2' }],
      ['b1', { id: 'b1' }],
      ['b2', { id: 'b2', rating: 4 }],
      ['b3', { id: 'b3' }],
      ['c1', { id: 'c1' }],
      ['c2', { id: 'c2', flag: 'pick' }],
    ]);

    const bestPlan = planKeepBestOfEachFlags(stacks, docs);
    expect(bestPlan.stacksAffected).toBe(1);
    expect(bestPlan.skippedManualStacks).toBe(2);
    expect(bestPlan.decisions).toEqual([
      { id: 'a1', flag: 'pick' },
      { id: 'a2', flag: 'reject' },
    ]);

    // Inside stack 2, keeping b1 explicitly sets b3 aside while sparing hand-rated b2.
    const onePlan = planKeepOneInStackFlags(stacks[1]!, 'b1', docs);
    expect(onePlan.sparedManualCount).toBe(1);
    expect(onePlan.decisions).toEqual([
      { id: 'b1', flag: 'pick' },
      { id: 'b3', flag: 'reject' },
    ]);

    // When a filter hides a hand-picked shot from stack 3, fullStacksById still protects stack 3.
    const filteredStack3 = {
      ...stacks[2]!,
      shots: [stacks[2]!.shots[0]!],
    };
    const filteredPlan = planKeepBestOfEachFlags(
      [filteredStack3],
      docs,
      new Map([[stacks[2]!.id, stacks[2]!]]),
    );
    expect(filteredPlan.stacksAffected).toBe(0);
    expect(filteredPlan.skippedManualStacks).toBe(1);
    expect(filteredPlan.decisions).toEqual([]);

    // Changing your mind with K inside a stack sets an earlier unrated session pick aside while still protecting hand-rated/hand-picked shots.
    const changeMindDocs = new Map<string, { id: string; flag?: 'pick' | 'reject'; rating?: number }>([
      ['b1', { id: 'b1', flag: 'pick' }],
      ['b2', { id: 'b2', rating: 4 }],
      ['b3', { id: 'b3', flag: 'reject' }],
    ]);
    const switchPlan = planKeepOneInStackFlags(stacks[1]!, 'b3', changeMindDocs, new Set(['b1']));
    expect(switchPlan.sparedManualCount).toBe(1);
    expect(switchPlan.decisions).toEqual([
      { id: 'b3', flag: 'pick' },
      { id: 'b1', flag: 'reject' },
    ]);
  });

  it('keeps a real modest sharpness lead over sub-degree tilt jitter on narrow frames', () => {
    const base = extractSimilarShotFeature(makeScene({ bg: [180, 180, 180], fg: [60, 70, 90], accent: [230, 190, 90], shape: 'circle-bars' }));
    const sharper = { ...base, subjectSharpness: 0.922, tiltDegrees: -1.66, tiltConfidence: 0.55 };
    const softer = { ...base, subjectSharpness: 0.912, tiltDegrees: -1.37, tiltConfidence: 0.48 };
    const ranked = rankStackShots([
      { id: 'soft', width: 450, height: 1800, feature: softer },
      { id: 'sharp', width: 450, height: 1800, feature: sharper },
    ], new Map());
    expect(ranked.shots[0]!.id).toBe('sharp');
    expect(ranked.bestReason).toBe('sharpest');

    // Identical shots stay honest: no false "Sharpest" claim when every metric ties.
    const tied = rankStackShots([
      { id: 'copy-a', width: 96, height: 72, feature: base },
      { id: 'copy-b', width: 96, height: 72, feature: base },
    ], new Map());
    expect(tied.bestReason).toBeNull();
    expect(tied.shots[0]!.bestReason).toBeNull();
  });
});
