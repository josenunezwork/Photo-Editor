import { describe, expect, it } from 'vitest';

import { judgeProfile, type MarketplaceImageMetrics } from './checker';
import { MARKETPLACE_PROFILES, MarketplaceProfileError, parseCustomProfile, resolveProfile } from './profiles';
import type { SubjectContrast } from './subject';

const CLEAR_OUTLINE: SubjectContrast = { measured: true, edgeRatio: 40, boundaryGradient: 40, ringGradient: 0, colourOverlap: 0.1 };

function metrics(overrides: Partial<MarketplaceImageMetrics> = {}): MarketplaceImageMetrics {
  return {
    width: 2000, height: 2000, aspect: 1, longestSide: 2000,
    bgCheckedPixels: 1_000_000, bgExact255Fraction: 1, bgMinChannel: 255, bgNon255Count: 0,
    bbox: { x: 125, y: 125, width: 1750, height: 1750 },
    fillLongest: 0.875, fillArea: 0.6, centreOffset: { x: 0, y: 0 }, groundline: 0.9375,
    haloOuter: { ringPixels: 1000, residualMean: 0.5, residualP95: 1, darkeningMean: 3, darkeningP95: 8 },
    fringeInner: { bandPixels: 500, mean: 2, p95: 4 },
    enclosedBackgroundComponents: { count: 0, area: 0 },
    suspectedFilledHoles: { count: 0, area: 0, backdropVisible: false, sourceBackground: [250, 250, 250] },
    backdropLeaks: { count: 0, area: 0, maxEnclosure: 0, widestPx: 0 },
    specks: { count: 0, area: 0 },
    drift: { corePixels: 1_000_000, changedPixels: 0, p99: 0, max: 0, productPixels: 1_200_000, coreCoverage: 1_000_000 / 1_200_000 },
    subject: { opaquePixels: 1_200_000, opaqueShare: 0.3, visibleFraction: 0.9 },
    source: { borderContact: 0, coverage: 0.3, subjectLongestPx: 1750, enlargement: 1, segmentation: { status: 'ok', reason: null }, contrast: CLEAR_OUTLINE },
    components: 1,
    shadow: { footprintPixels: 0, footprintFraction: 0, maxDarkening: 0 },
    ...overrides,
  };
}

const IDS = ['amazon-main', 'shopify', 'ebay', 'walmart'] as const;

function table(m: MarketplaceImageMetrics, shadowPresetId?: 'contact-soft' | 'drop-soft'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of IDS) {
    const verdict = judgeProfile(m, resolveProfile(id, { walmartMin: 1500 }), shadowPresetId ? { shadowPresetId } : {});
    const failing = verdict.rules.filter((entry) => entry.verdict !== 'pass').map((entry) => `${entry.rule}:${entry.verdict}`);
    out[id] = [verdict.overall, ...failing].join(' ');
  }
  return out;
}

describe('marketplace profiles', () => {
  it('marks every built-in profile as an unverified third-party guide and freezes it', () => {
    for (const id of IDS) {
      expect(MARKETPLACE_PROFILES[id].sourceStatus).toBe('third-party-guide-unverified');
      expect(Object.isFrozen(MARKETPLACE_PROFILES[id])).toBe(true);
      expect(Object.isFrozen(MARKETPLACE_PROFILES[id].fill)).toBe(true);
    }
  });

  it('requires --walmart-min and sizes the Walmart canvas from it', () => {
    expect(() => resolveProfile('walmart')).toThrow(MarketplaceProfileError);
    expect(() => judgeProfile(metrics(), MARKETPLACE_PROFILES.walmart)).toThrow(/unresolved/);
    expect(resolveProfile('walmart', { walmartMin: 1500 }).exportCanvas).toEqual({ width: 2200, height: 2200 });
    expect(resolveProfile('walmart', { walmartMin: 2500 })).toMatchObject({ exportCanvas: { width: 2500, height: 2500 }, size: { minLongest: 2500 } });
    expect(resolveProfile('walmart', { walmartMin: 1500 }).unresolvedOption).toBeUndefined();
  });

  it('applies the format override and the Shopify background option', () => {
    expect(resolveProfile('amazon-main', { format: 'jpeg', jpegQuality: 92 }).exportFormat).toEqual({ kind: 'jpeg', quality: 92, subsampling: '4:4:4' });
    expect(resolveProfile('shopify', { shopifyBackground: 'any' }).background.severity).toBe('warn');
    expect(() => resolveProfile('etsy')).toThrow(/Unknown/);
  });

  it('pins the verdict table across profiles', () => {
    const at = (overrides: Partial<MarketplaceImageMetrics>) => table(metrics(overrides));
    expect(at({})).toEqual({ 'amazon-main': 'pass', shopify: 'fail size:fail', ebay: 'pass', walmart: 'pass' });
    expect(table(metrics({ width: 2048, height: 2048, longestSide: 2048 }))).toEqual({ 'amazon-main': 'pass', shopify: 'pass', ebay: 'pass', walmart: 'pass' });
    expect(at({ width: 1600, height: 1600, longestSide: 1600 })).toEqual({
      'amazon-main': 'warn size:warn', shopify: 'fail size:fail', ebay: 'pass', walmart: 'pass',
    });
    expect(at({ width: 900, height: 900, longestSide: 900 })).toEqual({
      'amazon-main': 'fail size:fail', shopify: 'fail size:fail', ebay: 'warn size:warn', walmart: 'fail size:fail',
    });
    expect(at({ width: 2000, height: 1500, aspect: 2000 / 1500 })).toEqual({
      'amazon-main': 'warn aspect:warn', shopify: 'fail size:fail aspect:fail', ebay: 'pass', walmart: 'fail aspect:fail',
    });
    expect(at({ bgExact255Fraction: 0.99 })).toEqual({
      'amazon-main': 'fail background:fail', shopify: 'fail background:fail size:fail', ebay: 'warn background:warn', walmart: 'fail background:fail',
    });
    expect(at({ fillLongest: 0.82 })).toEqual({
      'amazon-main': 'fail fill:fail', shopify: 'fail size:fail', ebay: 'pass', walmart: 'warn fill:warn',
    });
    expect(at({ fillLongest: 0.95 })).toEqual({
      'amazon-main': 'warn fill:warn', shopify: 'fail fill:warn size:fail', ebay: 'warn fill:warn', walmart: 'warn fill:warn',
    });
    expect(at({ haloOuter: { ringPixels: 1000, residualMean: 4, residualP95: 17, darkeningMean: 9, darkeningP95: 20 } })).toEqual({
      'amazon-main': 'fail halo:fail', shopify: 'fail size:fail halo:fail', ebay: 'warn halo:warn', walmart: 'fail halo:fail',
    });
    // Between the clean pack-shot body (p95 <= 9.46) and the fail limit, halo warns everywhere.
    expect(at({ haloOuter: { ringPixels: 1000, residualMean: 4, residualP95: 12, darkeningMean: 9, darkeningP95: 20 } })).toEqual({
      'amazon-main': 'warn halo:warn', shopify: 'fail size:fail halo:warn', ebay: 'warn halo:warn', walmart: 'warn halo:warn',
    });
    expect(at({ haloOuter: { ringPixels: 1000, residualMean: 4, residualP95: 9.46, darkeningMean: 9, darkeningP95: 20 } })['amazon-main']).toBe('pass');
    // Subject presence and segmentation fail every profile; no layout can pass them by construction.
    expect(at({ subject: { opaquePixels: 1_200_000, opaqueShare: 0.3, visibleFraction: 0.02 } })).toEqual({
      'amazon-main': 'fail subjectVisible:fail', shopify: 'fail size:fail subjectVisible:fail', ebay: 'fail subjectVisible:fail', walmart: 'fail subjectVisible:fail',
    });
    expect(at({ source: { borderContact: 0.5, coverage: 0.6, subjectLongestPx: 1750, enlargement: 1, segmentation: { status: 'uncertain', reason: 'r' }, contrast: CLEAR_OUTLINE } })).toEqual({
      'amazon-main': 'fail sourceFrame:fail segmentation:fail',
      shopify: 'fail size:fail sourceFrame:fail segmentation:fail',
      ebay: 'fail sourceFrame:fail segmentation:fail',
      walmart: 'fail sourceFrame:fail segmentation:fail',
    });
    expect(at({
      centreOffset: { x: 0.03, y: 0 }, components: 2, suspectedFilledHoles: { count: 1, area: 900, backdropVisible: true, sourceBackground: [128, 128, 128] },
      backdropLeaks: { count: 1, area: 300, maxEnclosure: 0.9, widestPx: 3 }, specks: { count: 2, area: 200 },
    })).toEqual({
      'amazon-main': 'warn centre:warn holes:warn backdropLeak:warn specks:warn components:warn',
      shopify: 'fail size:fail centre:warn holes:warn backdropLeak:warn specks:warn components:warn',
      ebay: 'warn centre:warn holes:warn backdropLeak:warn specks:warn components:warn',
      walmart: 'warn centre:warn holes:warn backdropLeak:warn specks:warn components:warn',
    });
    // A filled hole on a near-white backdrop renders white (it reads as a white product panel): a metric, not a warning.
    expect(at({ suspectedFilledHoles: { count: 3, area: 900, backdropVisible: false, sourceBackground: [255, 255, 255] } })['amazon-main']).toBe('pass');
  });

  it('judges shadows by policy and the preset kind', () => {
    const shadowed = metrics({ shadow: { footprintPixels: 5000, footprintFraction: 0.00125, maxDarkening: 0.3 } });
    expect(table(shadowed, 'contact-soft')).toEqual({ 'amazon-main': 'pass', shopify: 'fail size:fail', ebay: 'pass', walmart: 'pass' });
    expect(table(shadowed, 'drop-soft')).toEqual({
      'amazon-main': 'fail shadow:fail', shopify: 'fail size:fail', ebay: 'pass', walmart: 'fail shadow:fail',
    });
  });

  it('lets drift override every profile, even one that otherwise passes', () => {
    const drifted = metrics({ width: 2048, height: 2048, longestSide: 2048, drift: { corePixels: 100, changedPixels: 2, p99: 0.6, max: 1, productPixels: 100, coreCoverage: 1 } });
    for (const id of IDS) {
      const verdict = judgeProfile(drifted, resolveProfile(id, { walmartMin: 1500 }));
      expect(verdict).toMatchObject({ overall: 'fail', driftOverride: true });
    }
    expect(judgeProfile(metrics({ drift: { corePixels: 100, changedPixels: 1, p99: 0.5, max: 2, productPixels: 100, coreCoverage: 1 } }), MARKETPLACE_PROFILES['amazon-main']).driftOverride).toBe(false);
  });

  it('parses a complete custom profile and rejects incomplete or colliding ones', () => {
    const custom = { ...MARKETPLACE_PROFILES['amazon-main'], id: 'my-shop', label: 'My shop', sourceStatus: undefined };
    const parsed = parseCustomProfile(JSON.parse(JSON.stringify(custom)));
    expect(parsed).toMatchObject({ id: 'my-shop', sourceStatus: 'owner-supplied', fill: { layoutTarget: 0.875 } });
    expect(resolveProfile('custom', { customJson: JSON.parse(JSON.stringify(custom)) }).id).toBe('my-shop');
    expect(() => parseCustomProfile({ ...custom, id: 'shopify' })).toThrow(/collides/);
    expect(() => parseCustomProfile({ ...custom, drift: undefined })).toThrow(/drift/);
    expect(() => parseCustomProfile({ ...custom, subject: undefined })).toThrow(/subject/);
    expect(() => parseCustomProfile({ ...custom, drift: { p99Max: 0.5, maxMax: 2 } })).toThrow(/minCoreCoverage/);
    expect(() => parseCustomProfile({ ...custom, subject: { ...custom.subject, enlargementWarn: 5, enlargementFail: 4 } })).toThrow(/enlargementWarn/);
    expect(() => parseCustomProfile({ ...custom, edge: { ...custom.edge, haloWarnP95: 20 } })).toThrow(/haloWarnP95/);
    expect(parseCustomProfile(JSON.parse(JSON.stringify({ ...custom, subject: { ...custom.subject, enlargementWarn: 3, enlargementFail: 6 } }))).subject).toMatchObject({ enlargementWarn: 3, enlargementFail: 6 });
    expect(() => parseCustomProfile({ ...custom, fill: { ...custom.fill, targetMin: 0.95 } })).toThrow(/targetMin/);
  });
});
