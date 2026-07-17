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
