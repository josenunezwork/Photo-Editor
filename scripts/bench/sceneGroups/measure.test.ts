import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { SCENE_NAMES } from '../../laneCheck/photoScenes.mjs';
import {
  buildCases,
  collectCaseSeeds,
  formatSummaryLine,
  hashCaseListParams,
  parseCliArgs,
  renderOverBackdrop,
  runCli,
  SOFT_LIGHT_FALLOFF,
  SOFT_LIGHT_VIGNETTE,
  type BackdropParams,
  type SceneTruth,
} from './measure';

/**
 * Independent reconstruction of the pre-change 240 E5 case parameters and seeds so any silent drift in the original
 * 240 score cases fails immediately.
 */
function original240BaselinePayload() {
  const sceneAt = (i: number) => SCENE_NAMES[i % SCENE_NAMES.length]!;
  const items: Array<{
    id: string;
    trueClass: string;
    substyle: string;
    sceneName: string;
    seed: number;
    params: BackdropParams;
  }> = [];
  const push = (id: string, trueClass: string, substyle: string, sceneName: string, params: BackdropParams) => {
    items.push({ id, trueClass, substyle, sceneName, seed: 7001 + items.length * 97, params });
  };

  for (let i = 0; i < 20; i += 1) {
    const v = 244 + (i % 6) * 2;
    push(`plain-light/near-white/${i}`, 'plain-light', 'near-white', sceneAt(i),
      { kind: 'plain', base: [v, v, v], falloff: 0.03 + (i % 4) * 0.01 });
  }
  for (let i = 0; i < 20; i += 1) {
    const d = (i % 5) * 3;
    push(`plain-light/cream/${i}`, 'plain-light', 'cream', sceneAt(i + 5),
      { kind: 'plain', base: [236 - d, 228 - d, 214 - d], falloff: 0.04 + (i % 3) * 0.015 });
  }
  for (let i = 0; i < 20; i += 1) {
    const v = 180 + (i % 6) * 6;
    push(`plain-light/light-grey/${i}`, 'plain-light', 'light-grey', sceneAt(i + 10),
      { kind: 'plain', base: [v, v + 1, v + 3], falloff: 0.04 + (i % 4) * 0.01 });
  }
  for (let i = 0; i < 30; i += 1) {
    const v = 42 + (i % 6) * 6;
    push(`plain-dark/charcoal/${i}`, 'plain-dark', 'charcoal', sceneAt(i),
      { kind: 'plain', base: [v, v + 1, v + 3], falloff: 0.05 + (i % 4) * 0.015 });
  }
  for (let i = 0; i < 30; i += 1) {
    const v = 10 + (i % 6) * 3;
    push(`plain-dark/near-black/${i}`, 'plain-dark', 'near-black', sceneAt(i + 7),
      { kind: 'plain', base: [v, v, v + 2], falloff: 0.04 + (i % 3) * 0.01 });
  }
  for (let i = 0; i < 20; i += 1) {
    const shift = (i % 5) * 6;
    push(`plain-colour/red/${i}`, 'plain-colour', 'saturated-red', sceneAt(i),
      { kind: 'plain', base: [206 - shift, 68 + (shift >> 1), 60 + (shift >> 1)], falloff: 0.04 + (i % 3) * 0.015 });
  }
  for (let i = 0; i < 20; i += 1) {
    const shift = (i % 5) * 6;
    push(`plain-colour/blue/${i}`, 'plain-colour', 'saturated-blue', sceneAt(i + 5),
      { kind: 'plain', base: [52 + (shift >> 1), 108 + (shift >> 1), 202 - shift], falloff: 0.04 + (i % 3) * 0.015 });
  }
  for (let i = 0; i < 20; i += 1) {
    const shift = (i % 5) * 6;
    push(`plain-colour/green/${i}`, 'plain-colour', 'saturated-green', sceneAt(i + 10),
      { kind: 'plain', base: [50 + (shift >> 1), 156 - shift, 84 + (shift >> 1)], falloff: 0.04 + (i % 3) * 0.015 });
  }
  const angles = [0, Math.PI / 2, Math.PI / 6, Math.PI / 3, 0, Math.PI / 2];
  for (let i = 0; i < 20; i += 1) {
    push(`textured/wood-stripes/${i}`, 'textured', 'wood-stripes', sceneAt(i), {
      kind: 'wood-stripes',
      variant: i,
      angle: angles[i % angles.length]!,
      period: 24 + (i % 5) * 10,
      contrast: 32 + (i % 4) * 10,
      base: [148 + (i % 3) * 16, 104 + (i % 3) * 12, 68 + (i % 3) * 8],
      seed: 101 + i * 17,
    });
  }
  const palette = [[136, 128, 118], [110, 116, 122], [164, 146, 126], [94, 102, 92]] as const;
  for (let i = 0; i < 20; i += 1) {
    push(`textured/coarse-noise/${i}`, 'textured', 'coarse-noise', sceneAt(i + 5), {
      kind: 'coarse-noise',
      variant: i,
      cell: 6 + (i % 5) * 3,
      amp: 55 + (i % 4) * 14,
      base: palette[i % palette.length]!,
      seedA: 503 + i * 31,
      seedB: 907 + i * 29,
    });
  }
  for (let i = 0; i < 20; i += 1) {
    push(`textured/wall-floor-split/${i}`, 'textured', 'wall-floor-split', sceneAt(i + 10), {
      kind: 'wall-floor-split',
      variant: i,
      horizonFrac: 0.60 + (i % 5) * 0.04,
      tilt: ((i % 5) - 2) * 0.025,
      wallTop: [212 + (i % 3) * 10, 214 + (i % 3) * 8, 218 + (i % 3) * 6],
      wallBot: [170 + (i % 3) * 8, 174 + (i % 3) * 8, 180 + (i % 3) * 6],
      floorTop: [132 + (i % 4) * 8, 106 + (i % 4) * 6, 82 + (i % 4) * 5],
      floorBot: [94 + (i % 4) * 6, 74 + (i % 4) * 5, 56 + (i % 4) * 4],
      sideGrad: ((i % 3) - 1) * 18,
    });
  }
  return items;
}

describe('sceneGroups bench', () => {
  it('keeps the 240 original score cases byte-for-byte identical in parameters and rendered pixels', () => {
    const scoreCases = buildCases('score');
    expect(scoreCases).toHaveLength(300);
    const original240 = scoreCases.slice(0, 240);
    const baseline = original240BaselinePayload();
    const expectedHash = createHash('sha256').update(JSON.stringify(baseline)).digest('hex');

    expect(hashCaseListParams(original240)).toBe(expectedHash);

    // Deterministic pixel output on repeated render for representative cases across all four original classes.
    const w = 32;
    const h = 32;
    const flatTruth: SceneTruth = {
      w,
      h,
      cover: new Float32Array(w * h),
      fg: new Float32Array(w * h * 3),
      light: new Float32Array(w * h).fill(1),
    };
    for (const idx of [0, 60, 120, 181, 200, 220]) {
      const spec = original240[idx]!;
      const a = renderOverBackdrop(flatTruth, spec.backdrop, spec.seed);
      const b = renderOverBackdrop(flatTruth, spec.backdrop, 7001 + idx * 97);
      expect(a).toEqual(b);
    }
  });

  it('adds 60 plain-with-soft-light cases (20 per plain class) with 10% fall-off and 8% corner vignette', () => {
    const softCases = buildCases('score').slice(240);
    expect(softCases).toHaveLength(60);
    expect(softCases.every(c => c.row === 'soft-light')).toBe(true);
    expect(softCases.filter(c => c.trueClass === 'plain-light')).toHaveLength(20);
    expect(softCases.filter(c => c.trueClass === 'plain-dark')).toHaveLength(20);
    expect(softCases.filter(c => c.trueClass === 'plain-colour')).toHaveLength(20);

    const sample = softCases[0]!;
    expect(sample.params).toMatchObject({ kind: 'soft-light', falloff: SOFT_LIGHT_FALLOFF, vignette: SOFT_LIGHT_VIGNETTE });
    const baseR = (sample.params as Extract<BackdropParams, { kind: 'soft-light' }>).base[0];
    // At top-centre (x=w/2, y=0): falloff=0, cornerShare=0.5 -> ~96% of base; at bottom corner (x=0, y=h): 0.90 * 0.92.
    const topMid = sample.backdrop(50, 0, 100, 100)[0];
    const bottomCorner = sample.backdrop(0, 100, 100, 100)[0];
    expect(topMid).toBe(Math.round(baseR * (1 - SOFT_LIGHT_VIGNETTE * 0.5)));
    expect(bottomCorner).toBe(Math.round(baseR * (1 - SOFT_LIGHT_FALLOFF) * (1 - SOFT_LIGHT_VIGNETTE)));
  });

  it('uses completely disjoint seeds between --seeds tune and --seeds score', () => {
    const tuneCases = buildCases('tune');
    const scoreCases = buildCases('score');
    expect(tuneCases).toHaveLength(300);
    expect(scoreCases).toHaveLength(300);

    const tuneSeeds = collectCaseSeeds(tuneCases);
    const scoreSeeds = collectCaseSeeds(scoreCases);
    expect(tuneSeeds.size).toBeGreaterThanOrEqual(300);
    expect(scoreSeeds.size).toBeGreaterThanOrEqual(300);

    const overlap = [...tuneSeeds].filter(seed => scoreSeeds.has(seed));
    expect(overlap).toEqual([]);
  });

  it('prints the 4x4 table and ends with the exact sceneGroups summary line format', () => {
    const lines: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    try {
      runCli(['--seeds', 'tune', '--label', 'test-tune'], { writeReceipt: false, scale: 0.25 });
    } finally {
      logSpy.mockRestore();
    }

    expect(lines.some(line => line.startsWith('true \\ answered | plain-light'))).toBe(true);
    expect(lines.some(line => line.startsWith('soft-light'))).toBe(true);
    const lastLine = lines.at(-1);
    expect(lastLine).toMatch(
      /^sceneGroups plainLight \d+\/60 plainDark \d+\/60 plainColour \d+\/60 textured \d+\/60 softLight \d+\/60 woodStripes \d+\/20 coarseNoise \d+\/20 wallFloor \d+\/20$/,
    );

    expect(formatSummaryLine({
      plainLight: 60, plainDark: 59, plainColour: 58, textured: 57, softLight: 60,
      woodStripes: 19, coarseNoise: 20, wallFloor: 18,
    })).toBe(
      'sceneGroups plainLight 60/60 plainDark 59/60 plainColour 58/60 textured 57/60 softLight 60/60 woodStripes 19/20 coarseNoise 20/20 wallFloor 18/20',
    );
  });

  it('parses --seeds flags and refuses invalid splits or held-out labels', () => {
    expect(parseCliArgs(['--seeds', 'tune', '--label', 't1'])).toEqual({ label: 't1', seedSplit: 'tune' });
    expect(parseCliArgs(['--seeds', 'score'])).toEqual({ label: 'run-score', seedSplit: 'score' });
    expect(() => parseCliArgs(['--seeds', 'other'])).toThrow(/invalid --seeds/i);
    expect(() => parseCliArgs(['--label', 'holdout-check'])).toThrow(/invalid label/i);
    expect(() => parseCliArgs(['--label', 'held_out'])).toThrow(/invalid label/i);
  });
});
