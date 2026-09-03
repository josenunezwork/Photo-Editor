import { describe, expect, it } from 'vitest';
import { STUDIO_PREPARATION_LIMITS_V1 } from '@/lib/automation/studio/preparationLimits';
import { DESIGN_LAYOUT_UNITS_V2 } from '@/lib/automation/studio/grammar/designSpecV2';
import {
  DELIVERABLE_CLASSES_V1,
  DELIVERABLE_CLASS_IDS_V1,
  DELIVERY_MICROMETRES_PER_INCH,
  DELIVERY_POINTS_PER_INCH,
  deliverableAspectBpV1,
  deliverableBodySizeTargetPermilleV1,
  deliverableClassV1,
  deliverableGeometryV1,
  deliverableProducibilityV1,
  deliverableSafeAreaPermilleV1,
  deliveryPixelsFromMicrometresV1,
} from './deliverableCatalogue';

function classOrThrow(id: string) {
  const entry = deliverableClassV1(id);
  if (!entry) throw new Error(`missing catalogue class ${id}`);
  return entry;
}

describe('deliverable catalogue', () => {
  it('is closed: an id outside it resolves to null rather than a synthesised class', () => {
    expect(deliverableClassV1('poster-a1-300')).toBeNull();
    expect(deliverableClassV1('')).toBeNull();
    expect(deliverableClassV1('social-square')).not.toBeNull();
  });

  it('has unique ids and no duplicate labels', () => {
    expect(new Set(DELIVERABLE_CLASS_IDS_V1).size).toBe(DELIVERABLE_CLASS_IDS_V1.length);
    const labels = DELIVERABLE_CLASSES_V1.map((entry) => entry.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('derives A3 at 300 dpi from its millimetres rather than from a typed pixel count', () => {
    const entry = classOrThrow('poster-a3-300');
    // 297 x 420 mm, 3 mm bleed. 297 mm = 11.6929 in; x 300 dpi = 3507.87 px.
    expect(entry.trimWidthUm).toBe(297_000);
    expect(entry.trimHeightUm).toBe(420_000);
    const geometry = deliverableGeometryV1(entry);
    expect(geometry.trimWidthPx).toBe(3_508);
    expect(geometry.trimHeightPx).toBe(4_961);
    expect(geometry.bleedPx).toBe(35);
    // The media canvas is trim + two bleeds EXACTLY, never an independent round.
    expect(geometry.mediaWidthPx).toBe(3_508 + 70);
    expect(geometry.mediaHeightPx).toBe(4_961 + 70);
  });

  it('keeps media = trim + 2 x bleed for every class', () => {
    for (const entry of DELIVERABLE_CLASSES_V1) {
      const geometry = deliverableGeometryV1(entry);
      expect(geometry.mediaWidthPx).toBe(geometry.trimWidthPx + geometry.bleedPx * 2);
      expect(geometry.mediaHeightPx).toBe(geometry.trimHeightPx + geometry.bleedPx * 2);
    }
  });

  it('round-trips every screen class between its declared pixels and its derived micrometres', () => {
    // A screen class is authored in pixels and its physical size is derived; the
    // derivation has to come back to the pixels it started from, or the manifest
    // would report a size the render is not.
    const screens: Array<readonly [string, number, number]> = [
      ['social-square', 1_080, 1_080],
      ['social-story', 1_080, 1_920],
      ['social-landscape', 1_920, 1_080],
      ['web-banner-leaderboard', 1_456, 180],
      ['web-hero', 1_920, 960],
    ];
    for (const [id, width, height] of screens) {
      const entry = classOrThrow(id);
      const geometry = deliverableGeometryV1(entry);
      expect([geometry.mediaWidthPx, geometry.mediaHeightPx]).toEqual([width, height]);
      expect(geometry.bleedPx).toBe(0);
    }
  });

  it('carries the story format asymmetric safe area, not a symmetric average', () => {
    const geometry = deliverableGeometryV1(classOrThrow('social-story'));
    expect(geometry.safeTopPx).toBe(250);
    expect(geometry.safeBottomPx).toBe(320);
    expect(geometry.safeLeftPx).toBe(64);
    expect(geometry.safeTopPx).not.toBe(geometry.safeBottomPx);
  });

  it('measures producibility against the shipped preparation limits, with the overage', () => {
    const production = deliverableProducibilityV1(classOrThrow('poster-a2-300'));
    expect(production.code).toBe('over-edge-limit');
    expect(production.maxEdgePx).toBeGreaterThan(STUDIO_PREPARATION_LIMITS_V1.maxCanvasEdge);
    expect(production.limitEdgePx).toBe(STUDIO_PREPARATION_LIMITS_V1.maxCanvasEdge);
    expect(production.mediaPixels).toBe(production.mediaWidthPx * production.mediaHeightPx);

    const proof = deliverableProducibilityV1(classOrThrow('poster-a2-proof'));
    expect(proof.code).toBe('producible');
    expect(proof.maxEdgePx).toBeLessThanOrEqual(STUDIO_PREPARATION_LIMITS_V1.maxCanvasEdge);
    expect(proof.mediaPixels).toBeLessThanOrEqual(STUDIO_PREPARATION_LIMITS_V1.maxCanvasPixels);
  });

  it('reports every 300 dpi production class as over the limit and every proof class as producible', () => {
    for (const entry of DELIVERABLE_CLASSES_V1) {
      const verdict = deliverableProducibilityV1(entry).code;
      if (entry.intent === 'print-production') expect([entry.id, verdict]).not.toEqual([entry.id, 'producible']);
      else expect([entry.id, verdict]).toEqual([entry.id, 'producible']);
    }
  });

  it('includes the bleed in the safe-area inset, so a frame on the trim is not reported as safe', () => {
    const entry = classOrThrow('poster-a3-proof');
    const geometry = deliverableGeometryV1(entry);
    const safe = deliverableSafeAreaPermilleV1(entry);
    const bleedPermille = Math.round((geometry.bleedPx * DESIGN_LAYOUT_UNITS_V2) / geometry.mediaWidthPx);
    expect(safe.left).toBeGreaterThan(bleedPermille);
    // 10 mm safe + 3 mm bleed = 13 mm of the 303 mm media width.
    expect(safe.left).toBe(Math.round(((geometry.safeLeftPx + geometry.bleedPx) * 10_000) / geometry.mediaWidthPx));
  });

  it('turns a physical point size into a permille-of-min-edge target', () => {
    const entry = classOrThrow('poster-a3-proof');
    const geometry = deliverableGeometryV1(entry);
    // 10 pt at 120 dpi is 16.67 px, rounded to 17.
    expect(geometry.minBodySizePx).toBe(Math.round((10 * 120) / DELIVERY_POINTS_PER_INCH));
    const minEdge = Math.min(geometry.mediaWidthPx, geometry.mediaHeightPx);
    expect(deliverableBodySizeTargetPermilleV1(entry))
      .toBe(Math.round((geometry.minBodySizePx * 10_000) / minEdge));
  });

  it('derives each screen class minimum body size from its own declared pixels', () => {
    // Every screen class is authored at 72 dpi, where one point is one pixel, so
    // these ARE the declared minimums. A single shared constant would satisfy a
    // "banner target is bigger than poster target" check and still be wrong for
    // four of the five classes.
    const points = Object.fromEntries(DELIVERABLE_CLASSES_V1
      .filter((entry) => entry.medium === 'screen')
      .map((entry) => [entry.id, entry.minBodyPointSize]));
    expect(points).toEqual({
      'social-square': 24,
      'social-story': 26,
      'social-landscape': 24,
      'web-banner-leaderboard': 14,
      'web-hero': 18,
    });
    // ...and they are genuinely not all the same number.
    expect(new Set(Object.values(points)).size).toBeGreaterThan(1);
  });

  it('gives a leaderboard a much larger body-size target than a poster, because its min edge is tiny', () => {
    const banner = deliverableBodySizeTargetPermilleV1(classOrThrow('web-banner-leaderboard'));
    const poster = deliverableBodySizeTargetPermilleV1(classOrThrow('poster-a3-proof'));
    expect(banner).toBeGreaterThan(poster * 5);
  });

  it('converts micrometres to pixels from the exact inch, not a rounded ppi', () => {
    expect(deliveryPixelsFromMicrometresV1(DELIVERY_MICROMETRES_PER_INCH, 300)).toBe(300);
    expect(deliveryPixelsFromMicrometresV1(DELIVERY_MICROMETRES_PER_INCH * 11, 118)).toBe(1_298);
  });

  it('reports aspect in bp against the media canvas', () => {
    expect(deliverableAspectBpV1(classOrThrow('social-square'))).toBe(10_000);
    expect(deliverableAspectBpV1(classOrThrow('social-story'))).toBe(5_625);
    expect(deliverableAspectBpV1(classOrThrow('web-banner-leaderboard'))).toBeGreaterThan(70_000);
  });
});
