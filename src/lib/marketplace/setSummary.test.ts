import { describe, expect, it } from 'vitest';

import type { MarketplaceImageMetrics } from './checker';
import { summarizeSet, type SetSummaryItem } from './setSummary';
import { canonicalPresetHash, canonicalPresetJson, resolveShadowArgs, SHADOW_PRESETS } from './shadowPresets';

function item(stem: string, fillLongest: number, presetHash = 'a'.repeat(64), extra: Partial<MarketplaceImageMetrics> = {}): SetSummaryItem {
  return {
    stem,
    presetHash,
    metrics: {
      fillLongest,
      centreOffset: { x: 0, y: 0 },
      groundline: 0.93,
      bgExact255Fraction: 1,
      ...extra,
    } as MarketplaceImageMetrics,
  };
}

describe('marketplace set summary', () => {
  it('passes a consistent set', () => {
    const summary = summarizeSet([item('a', 0.875), item('b', 0.874), item('c', 0.876)]);
    expect(summary).toMatchObject({ count: 3, verdict: 'pass', presetHashIdentical: true, backgroundIdentical: true, outliers: [] });
    expect(summary.fillLongest).toEqual({ median: 0.875, mad: 0.0010000000000000009 });
  });

  it('flags a 3-MAD fill outlier as a warning', () => {
    const summary = summarizeSet([item('a', 0.875), item('b', 0.874), item('c', 0.876), item('d', 0.875), item('odd', 0.8)]);
    expect(summary.outliers.map((o) => [o.stem, o.metric])).toEqual([['odd', 'fillLongest']]);
    expect(summary.verdict).toBe('warn');
  });

  it('does not flag sub-floor wobble in a uniform set', () => {
    const summary = summarizeSet([item('a', 0.875), item('b', 0.875), item('c', 0.875), item('d', 0.8755)]);
    expect(summary.outliers).toEqual([]);
  });

  it('fails a set whose preset hash differs, or whose background is not exact white everywhere', () => {
    const mismatch = summarizeSet([item('a', 0.875), item('b', 0.875, 'b'.repeat(64))]);
    expect(mismatch).toMatchObject({ verdict: 'fail', presetHashIdentical: false });
    expect(mismatch.presetHashes).toHaveLength(2);
    const grey = summarizeSet([item('a', 0.875), item('b', 0.875, undefined, { bgExact255Fraction: 0.9 })]);
    expect(grey).toMatchObject({ verdict: 'fail', backgroundIdentical: false, backgroundDeviants: ['b'] });
  });
});

describe('marketplace shadow presets', () => {
  it('scales geometry by canvas size, never by subject, with a fixed light direction', () => {
    expect(resolveShadowArgs(SHADOW_PRESETS.none, { width: 2000, height: 2000 })).toBeNull();
    expect(resolveShadowArgs(SHADOW_PRESETS['contact-soft'], { width: 2000, height: 2000 })).toEqual({
      light_dir_deg: 270, contact_strength: 0.35, cast_strength: 0, cast_length_px: 0, softness_px: 24, components: 'all',
    });
    expect(resolveShadowArgs(SHADOW_PRESETS['drop-soft'], { width: 1600, height: 1600 })).toEqual({
      light_dir_deg: 225, contact_strength: 0.3, cast_strength: 0.25, cast_length_px: 128, softness_px: 32, components: 'all',
    });
  });

  it('resolves a canvas above the helper bound in canvas pixels (the child solves it on a reduced grid)', () => {
    expect(resolveShadowArgs(SHADOW_PRESETS['contact-soft'], { width: 2200, height: 2200 })).toEqual({
      light_dir_deg: 270, contact_strength: 0.35, cast_strength: 0, cast_length_px: 0, softness_px: 26.4, components: 'all',
    });
  });

  it('hashes the canonical preset JSON stably and distinguishes presets and canvases', async () => {
    const soft = await canonicalPresetHash(SHADOW_PRESETS['contact-soft']);
    expect(soft).toMatch(/^[0-9a-f]{64}$/);
    expect(await canonicalPresetHash({ ...SHADOW_PRESETS['contact-soft'] })).toBe(soft);
    expect(await canonicalPresetHash(SHADOW_PRESETS['contact-firm'])).not.toBe(soft);
    expect(await canonicalPresetHash(SHADOW_PRESETS['contact-soft'], { width: 2000, height: 2000 }))
      .not.toBe(await canonicalPresetHash(SHADOW_PRESETS['contact-soft'], { width: 1600, height: 1600 }));
    expect(canonicalPresetJson(SHADOW_PRESETS['contact-soft'])).toBe(
      '{"preset":{"castLengthFraction":0,"castStrength":0,"contactStrength":0.35,"id":"contact-soft","kind":"contact","lightDirDeg":270,"softnessFraction":0.012}}',
    );
  });
});
