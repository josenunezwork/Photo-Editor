import { describe, expect, it } from 'vitest';
import {
  BLEND_F,
  BLEND_MODES,
  BLEND_MODE_GROUPS,
  BLEND_MODE_GROUP_LABELS,
  LEGACY_BLEND_MODE_GROUPS,
  getBlendModeDefinition,
} from './blendModes';

const VALID_GROUPS = new Set<string>(Object.keys(BLEND_MODE_GROUP_LABELS));
const VALID_F_INDICES = new Set<number>(Object.values(BLEND_F));
const COLOR_ERASE_EPSILON = 1e-6;

type Rgba = readonly [number, number, number, number];

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** CPU reference for GIMP_ALGORITHMS.md §1.5.1 (linear, straight-alpha Color erase). */
function colorEraseReference(base: Rgba, erase: Rgba, opacity = 1): Rgba {
  const eraseCoverage = clamp01(erase[3] * opacity);

  if (base[3] === 0 || eraseCoverage === 0) {
    return [...base];
  }

  let retainedAlpha = 0;

  for (let channel = 0; channel < 3; channel += 1) {
    const color = clamp01(base[channel]!);
    const background = clamp01(erase[channel]!);
    const delta = color - background;
    let candidate = 0;

    if (Math.abs(delta) > COLOR_ERASE_EPSILON) {
      candidate = delta > 0
        ? delta / (1 - background)
        : (-delta) / background;
    }

    retainedAlpha = Math.max(retainedAlpha, candidate);
  }

  const unmixed: [number, number, number] = retainedAlpha > COLOR_ERASE_EPSILON
    ? [
        (base[0] - erase[0]) / retainedAlpha + erase[0],
        (base[1] - erase[1]) / retainedAlpha + erase[1],
        (base[2] - erase[2]) / retainedAlpha + erase[2],
      ]
    : [0, 0, 0];
  const retainedCoverage = retainedAlpha * eraseCoverage;
  const alphaScale = 1 - eraseCoverage + retainedCoverage;
  const ratio = retainedCoverage === 0 ? 0 : retainedCoverage / alphaScale;

  return [
    base[0] + (unmixed[0] - base[0]) * ratio,
    base[1] + (unmixed[1] - base[1]) * ratio,
    base[2] + (unmixed[2] - base[2]) * ratio,
    base[3] * alphaScale,
  ];
}

describe('BLEND_MODES table integrity', () => {
  it('has unique ids', () => {
    const ids = BLEND_MODES.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every definition is internally well-formed', () => {
    for (const mode of BLEND_MODES) {
      expect(mode.label, `${mode.id} label`).toBeTruthy();
      expect(['default', 'legacy']).toContain(mode.family);
      expect(VALID_GROUPS.has(mode.group), `${mode.id} group ${mode.group}`).toBe(true);
      expect([0, 1, 2]).toContain(mode.blendSpace);
      expect(typeof mode.compositeAtop).toBe('boolean');
      expect(typeof mode.clampBlend).toBe('boolean');
      expect(VALID_F_INDICES.has(mode.fIndex), `${mode.id} fIndex ${mode.fIndex}`).toBe(true);
    }
  });

  it('includes both a default and a legacy normal mode', () => {
    expect(BLEND_MODES.some((m) => m.id === 'normal' && m.family === 'default')).toBe(true);
    expect(BLEND_MODES.some((m) => m.id === 'legacy-normal' && m.family === 'legacy')).toBe(true);
  });
});

describe('getBlendModeDefinition', () => {
  it('resolves every defined mode to itself', () => {
    for (const mode of BLEND_MODES) {
      expect(getBlendModeDefinition(mode.id).id).toBe(mode.id);
    }
  });

  it('falls back to normal for an unknown id', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(getBlendModeDefinition('does-not-exist' as any).id).toBe('normal');
  });
});

describe('Erase structural blend mode', () => {
  it('is registered once as a family-independent default mode (no legacy twin)', () => {
    const erasers = BLEND_MODES.filter((m) => m.id === 'erase');
    expect(erasers).toHaveLength(1);
    expect(erasers[0]!.family).toBe('default');
    expect(BLEND_MODES.some((m) => (m.id as string) === 'legacy-erase')).toBe(false);
  });

  it('carries the ERASE f-index and sits in the Normal (structural) group', () => {
    const erase = getBlendModeDefinition('erase');
    expect(erase.id).toBe('erase');
    expect(erase.fIndex).toBe(BLEND_F.ERASE);
    expect(erase.group).toBe('normal');
  });

  it('surfaces in the default Normal dropdown group', () => {
    const normalGroup = BLEND_MODE_GROUPS.find((g) => g.group === 'normal');
    expect(normalGroup?.modes.some((m) => m.id === 'erase')).toBe(true);
  });
});

describe('Color erase subtractive blend mode', () => {
  it('is registered once as a Default-only mode with no legacy twin', () => {
    const colorErasers = BLEND_MODES.filter((mode) => mode.id === 'color-erase');
    expect(colorErasers).toHaveLength(1);
    expect(colorErasers[0]!.family).toBe('default');
    expect(BLEND_MODES.some((mode) => (mode.id as string) === 'legacy-color-erase')).toBe(false);
    expect(BLEND_MODES).toHaveLength(61);
    expect(BLEND_MODES.filter((mode) => mode.family === 'default')).toHaveLength(40);
    expect(BLEND_MODES.filter((mode) => mode.family === 'legacy')).toHaveLength(21);
  });

  it('carries the Color erase structural index and surfaces in the Normal dropdown group', () => {
    const colorErase = getBlendModeDefinition('color-erase');
    expect(colorErase).toMatchObject({
      blendSpace: 0,
      clampBlend: false,
      compositeAtop: false,
      fIndex: BLEND_F.COLOR_ERASE,
      group: 'normal',
      id: 'color-erase',
    });
    const normalGroup = BLEND_MODE_GROUPS.find((group) => group.group === 'normal');
    expect(normalGroup?.modes.some((mode) => mode.id === 'color-erase')).toBe(true);
  });

  it('unmixes known linear RGB triples and scales the result through partial coverage', () => {
    expect(colorEraseReference([0.5, 0, 0.5, 1], [1, 0, 0, 1])).toEqual([0, 0, 1, 0.5]);
    expect(colorEraseReference([0, 1, 0, 1], [1, 0, 0, 1])).toEqual([0, 1, 0, 1]);

    const partial = colorEraseReference([0.5, 0, 0.5, 0.8], [1, 0, 0, 0.5], 0.5);
    expect(partial[0]).toBeCloseTo(3 / 7, 12);
    expect(partial[1]).toBeCloseTo(0, 12);
    expect(partial[2]).toBeCloseTo(4 / 7, 12);
    expect(partial[3]).toBeCloseTo(0.7, 12);
  });

  it('handles zero eraser alpha and a transparent base without changing the straight RGBA payload', () => {
    expect(colorEraseReference([0.2, 0.4, 0.8, 0.75], [0.9, 0.1, 0.3, 0])).toEqual([0.2, 0.4, 0.8, 0.75]);
    expect(colorEraseReference([0.2, 0.4, 0.8, 0], [0.9, 0.1, 0.3, 1])).toEqual([0.2, 0.4, 0.8, 0]);
    expect(colorEraseReference([0.2, 0.4, 0.8, 0.75], [0.9, 0.1, 0.3, 1], 0)).toEqual([0.2, 0.4, 0.8, 0.75]);
  });

  it('fully erases exact and epsilon-equal colors without dividing zero or producing NaN', () => {
    expect(colorEraseReference([0.2, 0.4, 0.8, 1], [0.2, 0.4, 0.8, 1])).toEqual([0.2, 0.4, 0.8, 0]);
    const exactPartial = colorEraseReference([0.2, 0.4, 0.8, 0.6], [0.2, 0.4, 0.8, 1], 0.25);
    expect(exactPartial.slice(0, 3)).toEqual([0.2, 0.4, 0.8]);
    expect(exactPartial[3]).toBeCloseTo(0.45, 12);
    const epsilonEqual = colorEraseReference([0, 1, 0.4, 1], [5e-7, 1 - 5e-7, 0.4, 1]);
    expect(epsilonEqual).toEqual([0, 1, 0.4, 0]);
    expect(epsilonEqual.every(Number.isFinite)).toBe(true);
  });

  it('keeps near-black and near-white division branches finite through GIMP\'s clamp and epsilon geometry', () => {
    const nearEndpoints = colorEraseReference(
      [1, 0, 0.5, 1],
      [1 - 2e-6, 2e-6, 0.5, 1],
    );
    expect(nearEndpoints[0]).toBeCloseTo(1, 12);
    expect(nearEndpoints[1]).toBeCloseTo(0, 12);
    expect(nearEndpoints[2]).toBeCloseTo(0.5, 12);
    expect(nearEndpoints[3]).toBeCloseTo(1, 12);
    expect(nearEndpoints.every(Number.isFinite)).toBe(true);
  });

  it('derives retained alpha from clamped channels while preserving original float RGB payloads', () => {
    expect(colorEraseReference([-0.2, 1.2, 0.5, 0.6], [0, 1, 0.5, 1])).toEqual([-0.2, 1.2, 0.5, 0]);
  });
});

describe('Merge / Split / Anti-erase structural blend modes', () => {
  it('registers each once as a family-independent default mode (no legacy twin)', () => {
    for (const id of ['merge', 'split', 'anti-erase'] as const) {
      const matches = BLEND_MODES.filter((m) => m.id === id);
      expect(matches, id).toHaveLength(1);
      expect(matches[0]!.family, id).toBe('default');
      expect(BLEND_MODES.some((m) => (m.id as string) === `legacy-${id}`), id).toBe(false);
    }
  });

  it('carries the matching f-index and sits in the Normal (structural) group next to Erase', () => {
    const merge = getBlendModeDefinition('merge');
    expect(merge.fIndex).toBe(BLEND_F.MERGE);
    expect(merge.group).toBe('normal');

    const split = getBlendModeDefinition('split');
    expect(split.fIndex).toBe(BLEND_F.SPLIT);
    expect(split.group).toBe('normal');

    const antiErase = getBlendModeDefinition('anti-erase');
    expect(antiErase.fIndex).toBe(BLEND_F.ANTI_ERASE);
    expect(antiErase.group).toBe('normal');
  });

  it('surfaces all three in the default Normal dropdown group', () => {
    const normalGroup = BLEND_MODE_GROUPS.find((g) => g.group === 'normal');
    for (const id of ['merge', 'split', 'anti-erase'] as const) {
      expect(normalGroup?.modes.some((m) => m.id === id), id).toBe(true);
    }
  });

  // CPU reference for the structural alpha the shader's early-return branches compute
  // (fIndex 35/36/37). These mirror GIMP's gimp:merge (UNION), gimp:split (CLIP_TO_BACKDROP,
  // alpha-difference) and gimp:anti-erase (UNION) ops exactly; opacity folds layer opacity * mask * clip.
  it('computes GIMP-faithful structural alpha (Merge union / Split difference / Anti-erase union)', () => {
    const baseA = 0.6;
    const layerA = 0.5;
    const opacity = 0.8;
    const compA = layerA * opacity; // 0.40

    // Merge: inAlpha = min(base.a, 1 - compA); out.a = inAlpha + compA.
    const mergeInAlpha = Math.min(baseA, 1 - compA);
    const mergeA = mergeInAlpha + compA;
    expect(mergeA).toBeCloseTo(0.6 + 0.4, 10); // min(0.6, 0.6) + 0.4 = 1.0

    // Split: out.a = max(base.a - compA, 0) — the alpha-difference inverse of Merge.
    expect(Math.max(baseA - compA, 0)).toBeCloseTo(0.2, 10);
    // Split saturates to 0 when the layer covers at least the backdrop.
    expect(Math.max(0.3 - compA, 0)).toBeCloseTo(0, 10);

    // Anti-erase: out.a = base.a + (1 - base.a) * compA — unions coverage back in.
    expect(baseA + (1 - baseA) * compA).toBeCloseTo(0.6 + 0.4 * 0.4, 10); // 0.76
  });

  it('Merge over an opaque backdrop keeps full opacity and lerps color by coverage', () => {
    // gimp:merge is a clamped additive union (not Porter-Duff src-over): inAlpha = min(base.a,
    // 1 - compA) caps the backdrop, out.a = inAlpha + compA, out.rgb = base + (layer-base)*compA/out.a.
    const baseRgb = 0.2;
    const layerRgb = 0.9;
    const baseA = 1.0; // fully opaque backdrop
    const compA = 0.4;
    const inAlpha = Math.min(baseA, 1 - compA); // 0.6
    const mergeA = inAlpha + compA;
    expect(mergeA).toBeCloseTo(1, 10); // opaque stays opaque
    const mergeColor = baseRgb + (layerRgb - baseRgb) * (compA / mergeA);
    expect(mergeColor).toBeCloseTo(0.2 + 0.7 * 0.4, 10); // 0.48
  });
});

describe('Luma darken / Luma lighten blend modes', () => {
  it('registers each once as a Default-only mode (no legacy twin, GIMP-specific)', () => {
    for (const id of ['luma-darken', 'luma-lighten'] as const) {
      const matches = BLEND_MODES.filter((m) => m.id === id);
      expect(matches, id).toHaveLength(1);
      expect(matches[0]!.family, id).toBe('default');
      expect(BLEND_MODES.some((m) => (m.id as string) === `legacy-${id}`), id).toBe(false);
    }
  });

  it('carries the correct f-index, linear blend space, and CLIP_TO_BACKDROP composite (§1.4)', () => {
    const darken = getBlendModeDefinition('luma-darken');
    expect(darken.fIndex).toBe(BLEND_F.LUMA_DARKEN);
    expect(darken.blendSpace).toBe(0); // RGB linear per GIMP_ALGORITHMS §1.4
    expect(darken.compositeAtop).toBe(true); // CLIP_TO_BACKDROP
    expect(darken.clampBlend).toBe(false);
    expect(darken.group).toBe('darken');

    const lighten = getBlendModeDefinition('luma-lighten');
    expect(lighten.fIndex).toBe(BLEND_F.LUMA_LIGHTEN);
    expect(lighten.blendSpace).toBe(0);
    expect(lighten.compositeAtop).toBe(true);
    expect(lighten.clampBlend).toBe(false);
    expect(lighten.group).toBe('lighten');
  });

  it('surfaces in the default Darken / Lighten dropdown groups', () => {
    const darkenGroup = BLEND_MODE_GROUPS.find((g) => g.group === 'darken');
    expect(darkenGroup?.modes.some((m) => m.id === 'luma-darken')).toBe(true);
    const lightenGroup = BLEND_MODE_GROUPS.find((g) => g.group === 'lighten');
    expect(lightenGroup?.modes.some((m) => m.id === 'luma-lighten')).toBe(true);
  });

  // CPU reference for the whole-pixel luma selection the shader's apply_f branches perform
  // (fIndex 33/34): compute base/layer luma with the same linear weights as lumY() and pick the
  // darker / lighter *full triple*. This documents the crossover so a channel-wise regression is caught.
  it('selects the darker / lighter whole triple at a known luma crossover', () => {
    const lumY = (rgb: readonly [number, number, number]): number =>
      0.2225 * rgb[0] + 0.7169 * rgb[1] + 0.0606 * rgb[2];
    // Base is a bright red (high R, low G) but LOWER luma; layer is a dim green with HIGHER luma.
    const base = [0.9, 0.1, 0.1] as const; // luma ≈ 0.2867
    const layer = [0.1, 0.6, 0.1] as const; // luma ≈ 0.4526
    expect(lumY(base)).toBeLessThan(lumY(layer));

    const lumaDarken = lumY(base) <= lumY(layer) ? base : layer;
    const lumaLighten = lumY(base) >= lumY(layer) ? base : layer;
    // Darken keeps the lower-luma pixel (base) whole — not a per-channel min, which would be [0.1,0.1,0.1].
    expect(lumaDarken).toEqual(base);
    // Lighten keeps the higher-luma pixel (layer) whole.
    expect(lumaLighten).toEqual(layer);
  });
});

describe('blend-mode UI groups are complete (no mode hidden from the dropdown)', () => {
  it('default + legacy groups reference every BLEND_MODES id exactly once', () => {
    const grouped = [
      ...BLEND_MODE_GROUPS.flatMap((g) => g.modes),
      ...LEGACY_BLEND_MODE_GROUPS.flatMap((g) => g.modes),
    ].map((m) => m.id);

    expect(new Set(grouped).size).toBe(grouped.length); // no duplicates across groups
    expect(grouped.slice().sort()).toEqual(BLEND_MODES.map((m) => m.id).sort());
  });

  it('default groups contain only default-family modes and legacy groups only legacy', () => {
    for (const group of BLEND_MODE_GROUPS) {
      expect(group.modes.every((m) => m.family === 'default')).toBe(true);
    }
    for (const group of LEGACY_BLEND_MODE_GROUPS) {
      expect(group.modes.every((m) => m.family === 'legacy')).toBe(true);
    }
  });
});
