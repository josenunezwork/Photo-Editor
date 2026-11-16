import { describe, expect, it } from 'vitest';
import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import { cleanProductComponents, productBackground, refineProductEdges, separatePlainProduct, type ProductRaster } from './productSeparation';

function fixture(background = 255): ProductRaster {
  const width = 160, height = 120, rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) rgba.set([background, background, background, 255], i * 4);
  for (let y = 25; y < 95; y++) for (let x = 45; x < 115; x++) rgba.set([32, 75, 120, 255], (y * width + x) * 4);
  return { width, height, rgba };
}

function paint(source: ProductRaster, x0: number, y0: number, w: number, h: number, rgb: readonly number[]): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) for (let c = 0; c < 3; c++) source.rgba[(y * source.width + x) * 4 + c] = rgb[c]!;
}

describe('local product separation', () => {
  it.each([255, 180])('cuts a product from a uniform %i backdrop with deterministic bytes and exact interiors', background => {
    const source = fixture(background), first = separatePlainProduct(source)!;
    expect(first.evidence.reasons).toEqual([]);
    expect(first.alpha[60 * 160 + 80]).toBe(255);
    expect(first.alpha[3 * 160 + 3]).toBe(0);
    expect(first.foreground.slice((60 * 160 + 80) * 4, (60 * 160 + 80) * 4 + 4)).toEqual(source.rgba.slice((60 * 160 + 80) * 4, (60 * 160 + 80) * 4 + 4));
    expect(separatePlainProduct(source)).toEqual(first);
  });

  it('admits a gentle gradient and rejects a cluttered border', () => {
    const gradient = fixture(240);
    for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) if (x < 45 || x >= 115 || y < 25 || y >= 95) paint(gradient, x, y, 1, 1, [230 + x / 16, 230 + x / 16, 230 + x / 16]);
    expect(separatePlainProduct(gradient)!.alpha[0]).toBe(0);
    const clutter = fixture();
    paint(clutter, 0, 0, 160, 12, [60, 90, 140]);
    paint(clutter, 0, 108, 160, 12, [170, 70, 50]);
    expect(productBackground(clutter).plain).toBe(false);
    expect(separatePlainProduct(clutter)).toBeNull();
  });

  it('removes compact specks but retains detached thin parts and fails their confidence', () => {
    const source = fixture();
    paint(source, 10, 10, 2, 2, [10, 20, 30]);
    paint(source, 135, 30, 1, 40, [10, 20, 30]);
    const cut = separatePlainProduct(source)!;
    expect(cut.evidence.removedPixels).toBe(4);
    expect(cut.alpha[10 * 160 + 10]).toBe(0);
    expect(cut.alpha[50 * 160 + 135]).toBeGreaterThanOrEqual(128);
    expect(cut.evidence.reasons).toContain('thin-parts');
    expect(cut.evidence.reasons).toContain('disconnected-subject-or-debris');
  });

  it('removes background-coloured handle interiors only under the declared hole policy', () => {
    const source = fixture(180);
    paint(source, 65, 45, 30, 30, [180, 180, 180]);
    const opened = separatePlainProduct(source)!;
    expect(opened.alpha[60 * 160 + 80]).toBe(0);
    expect(opened.evidence.removedHolePixels).toBe(900);
    expect(opened.evidence.reasons).toContain('interior-background-or-product-detail');
    expect(separatePlainProduct(source, 'auto', 'preserve')!.alpha[60 * 160 + 80]).toBe(255);
  });

  it('removes a small soft neutral shadow, retaining ambiguity evidence for a large pale region', () => {
    const source = fixture();
    paint(source, 46, 95, 68, 3, [228, 228, 228]);
    const cut = separatePlainProduct(source)!;
    expect(cut.alpha[97 * 160 + 70]).toBe(0);
    expect(cut.evidence.shadowPixels).toBe(204);
    paint(source, 45, 95, 70, 15, [228, 228, 228]);
    const uncertain = separatePlainProduct(source)!;
    expect(uncertain.evidence.reasons).toContain('shadow-or-reflective-subject');
    expect(uncertain.evidence.framePreserved).toBe(true);
  });

  it.each(['transparent', 'reflective', 'thin'] as const)('retains the source with explicit %s policy', policy => {
    const cut = separatePlainProduct(fixture(), policy)!;
    expect(cut.alpha.every(value => value === 255)).toBe(true);
    expect(cut.evidence.framePreserved).toBe(true);
    expect(cut.evidence.reasons.join(' ')).toContain('subject-policy-' + policy);
  });

  it('retains a frame-filling or undetectable low-contrast product without cropping', () => {
    const source = fixture();
    paint(source, 0, 10, 160, 100, [30, 75, 120]);
    // A frame dominated by product is not a plain backdrop and is refused for model review.
    expect(separatePlainProduct(source)).toBeNull();
    const white = fixture(); paint(white, 45, 25, 70, 70, [250, 250, 250]);
    expect(separatePlainProduct(white)!.evidence.framePreserved).toBe(true);
  });

  it('does not claim recognition or removal of a badge attached to the product', () => {
    const source = fixture(); paint(source, 80, 40, 45, 15, [220, 30, 40]);
    const cut = separatePlainProduct(source)!;
    expect(cut.alpha[45 * 160 + 120]).toBe(255);
    expect(cut.evidence.semanticChecks).toBe('unchecked');
  });

  it('unmixes a grey fringe at full resolution in linear light', () => {
    const source = fixture(180), mask = new Uint8Array(160 * 120);
    for (let y = 25; y < 95; y++) for (let x = 45; x < 115; x++) mask[y * 160 + x] = 255;
    const edge = (50 * 160 + 45) * 4;
    for (let c = 0; c < 3; c++) source.rgba[edge + c] = Math.round(linearToSrgbChannel(0.6 * srgbToLinearChannel([32, 75, 120][c]! / 255) + 0.4 * srgbToLinearChannel(180 / 255)) * 255);
    const cut = refineProductEdges(source, mask, [180, 180, 180]);
    expect(cut.alpha[edge / 4]).toBeGreaterThan(145);
    expect(cut.alpha[edge / 4]).toBeLessThan(160);
    const before = Math.abs(source.rgba[edge]! - 32), after = Math.abs(cut.foreground[edge]! - 32);
    expect(after).toBeLessThan(before / 4);
  });

  it('preserves an opaque coloured rim instead of treating it as a background mixture', () => {
    const source = fixture(), mask = new Uint8Array(160 * 120);
    for (let y = 25; y < 95; y++) for (let x = 45; x < 115; x++) mask[y * 160 + x] = 255;
    paint(source, 45, 30, 1, 50, [200, 30, 100]);
    const cut = refineProductEdges(source, mask, [255, 255, 255]), i = 50 * 160 + 45;
    expect(cut.alpha[i]).toBe(255);
    expect(cut.foreground.slice(i * 4, i * 4 + 3)).toEqual(new Uint8Array([200, 30, 100]));
    expect(cut.uncertain).toBeGreaterThan(0);
  });

  it.each([228, 250])('retains a pale attached stem (%i) rather than silently removing it as a shadow', grey => {
    const source = fixture(); paint(source, 115, 60, 25, 2, [grey, grey, grey]);
    const cut = separatePlainProduct(source)!;
    expect(cut.evidence.framePreserved).toBe(true);
    expect(cut.evidence.reasons).toContain('shadow-or-reflective-subject');
    expect(cut.alpha[60 * 160 + 130]).toBe(255);
  });

  it('keeps substantial disconnected pieces for QC instead of silently deleting them', () => {
    const mask = new Uint8Array(160 * 120);
    for (let y = 20; y < 60; y++) for (let x = 20; x < 60; x++) mask[y * 160 + x] = 255;
    for (let y = 80; y < 100; y++) for (let x = 100; x < 120; x++) mask[y * 160 + x] = 255;
    expect(cleanProductComponents(mask, 160, 120)).toMatchObject({ retained: 2, removed: 0 });
  });

  it('handles enclosed pale lettering through the hole policy without retaining the whole frame', () => {
    const source = fixture(); paint(source, 65, 60, 25, 2, [228, 228, 228]);
    const cut = separatePlainProduct(source, 'auto', 'preserve')!;
    expect(cut.evidence.framePreserved).toBe(false);
    expect(cut.evidence.shadowPixels).toBe(0);
    expect(cut.alpha[60 * 160 + 70]).toBe(255);
  });

  it('measures quantitative edge confidence, tolerating isolated chroma jitter while flagging broad non-mixture rims and soft shadow contours', () => {
    const clean = fixture();
    // Simulate isolated 2-pixel JPEG chroma jitter along an otherwise crisp 280-pixel contour.
    paint(clean, 45, 50, 1, 2, [200, 30, 100]);
    const tolerated = separatePlainProduct(clean, 'auto', 'preserve')!;
    expect(tolerated.evidence.edgePixels).toBeGreaterThan(200);
    expect(tolerated.evidence.edgeConfidence).toBeGreaterThanOrEqual(0.95);
    expect(tolerated.evidence.boundarySharpFraction).toBeGreaterThanOrEqual(0.9);
    expect(tolerated.evidence.reasons).not.toContain('edge-colour-not-a-background-mixture');

    // A broad non-mixture rim drops edgeConfidence below 0.95 and withholds certainty.
    const rim = fixture();
    paint(rim, 45, 30, 1, 50, [200, 30, 100]);
    const flaggedRim = separatePlainProduct(rim, 'auto', 'preserve')!;
    expect(flaggedRim.evidence.edgeConfidence).toBeLessThan(0.95);
    expect(flaggedRim.evidence.reasons).toContain('edge-colour-not-a-background-mixture');

    // A soft shadow band on a non-white sweep (< 235) lacks a sharp outer step and is flagged.
    const greySweep = fixture(230);
    paint(greySweep, 45, 95, 70, 8, [212, 212, 212]);
    const softBoundary = separatePlainProduct(greySweep, 'auto', 'preserve')!;
    expect(softBoundary.evidence.boundarySharpFraction).toBeLessThan(0.9);
    expect(softBoundary.evidence.reasons).toContain('low-contrast-subject-boundary');
  });

  it('unmixes two-colour packaging stripes meeting a gradient backdrop edge using local background samples', () => {
    const source = fixture(240);
    for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) {
      const g = Math.round(228 + (x / 160) * 14);
      paint(source, x, y, 1, 1, [g, g, g]);
    }
    paint(source, 45, 25, 70, 35, [210, 165, 30]);
    paint(source, 45, 60, 70, 35, [25, 30, 35]);
    const cut = separatePlainProduct(source, 'auto', 'preserve')!;
    expect(cut.evidence.edgeConfidence).toBeGreaterThanOrEqual(0.95);
    expect(cut.evidence.reasons).toEqual([]);
  });
});
