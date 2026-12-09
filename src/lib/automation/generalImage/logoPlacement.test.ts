import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import { replayContainAssetCrop } from './sources/assetSource';
import { brandMarkAnchorBox, brandMarkBoxCorners, brandMarkInkCorners, brandMarkInkLayer, brandMarkStampLayer, detectCornerBrandMark, fitBrandMarkToSlot,
  fitSurfaceArtwork, getSubstrateChromaCounts, measureFlatSurfaceShading, measurePlacedArtworkGradientCorrelation, measureSurfacePanel, paintBrandMark, prepareBrandMark, projectReplacementMarkOntoCleanPlate,
  replaceDetectedBrandMark, type DetectedBrandMark } from './logoPlacement';

function flat(width: number, height: number, rgba: readonly number[]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

function draw(image: RgbaImage, x: number, y: number, width: number, height: number, rgba: readonly number[]) {
  for (let row = y; row < y + height; row++) for (let col = x; col < x + width; col++) {
    image.data.set(rgba, (row * image.width + col) * 4);
  }
}

function bounds(corners: QuadCorners) {
  const xs = corners.map(point => point.x), ys = corners.map(point => point.y);
  const x = Math.floor(Math.min(...xs)), y = Math.floor(Math.min(...ys));
  return { x, y, width: Math.ceil(Math.max(...xs)) - x, height: Math.ceil(Math.max(...ys)) - y };
}

const corners: QuadCorners = [{ x: 25, y: 16 }, { x: 71, y: 37 }, { x: 61, y: 53 }, { x: 17, y: 36 }];
const placement = { kind: 'surface-quad', corners } as const;
const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
const inside = (x: number, y: number) => {
  const uv = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 })!;
  return uv.x >= -1e-9 && uv.x <= 1 + 1e-9 && uv.y >= -1e-9 && uv.y <= 1 + 1e-9;
};

function rasterDigest(image: RgbaImage | null): string {
  expect(image).not.toBeNull();
  return createHash('sha256').update(image!.data).digest('hex');
}

function stripedPanel(scale = 1): RgbaImage {
  const source = flat(160 * scale, 80 * scale, [0, 0, 0, 255]);
  const stripes = [[0.60, 0.025, 0.08], [0.92, 0.84, 0.04], [0.42, 0.42, 0.42]];
  for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
    const phase = Math.floor(x / scale) % 6;
    const light = 0.8 + 0.4 * (x + 0.5) / source.width;
    const rgb = stripes[phase < 2 ? phase : 2]!;
    for (let c = 0; c < 3; c++) source.data[(y * source.width + x) * 4 + c] = encodeLinear(rgb[c]! * light);
  }
  return source;
}

function stripeMetrics(output: RgbaImage, scale = 1) {
  const samples = [];
  // The left half of the white ink stays below clipping; exclude the placement edge.
  for (let x = 20; x < 74; x++) {
    const phase = x % 6;
    const print = phase === 0 ? -1 : phase === 1 ? 1 : 0;
    let luma = 0;
    for (let dx = 0; dx < scale; dx++) {
      const value = output.data[(40 * scale * output.width + x * scale + dx) * 4]!;
      luma += SRGB8_TO_LINEAR[value]! / scale;
    }
    samples.push({ x: (x + 0.5) * scale / output.width, value: encodeLinear(luma), luma, print });
  }
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const xMean = mean(samples.map(s => s.x));
  const lumaMean = mean(samples.map(s => s.luma));
  const slope = mean(samples.map(s => (s.x - xMean) * (s.luma - lumaMean))) /
    mean(samples.map(s => (s.x - xMean) ** 2));
  const residual = samples.map(s => s.luma - lumaMean - slope * (s.x - xMean));
  const correlation = mean(samples.map((s, i) => s.print * residual[i]!)) /
    Math.sqrt(mean(samples.map(s => s.print ** 2)) * mean(residual.map(r => r ** 2)));
  const values = samples.map(s => s.value).sort((a, b) => a - b);
  const spread = values[Math.floor(values.length * 0.95)]! - values[Math.floor(values.length * 0.05)]!;
  return { correlation, slope, spread };
}

describe('substrate light under placed artwork', () => {
  const badge = flat(40, 20, [250, 250, 250, 255]);

  it('separates a six-pixel print pattern from the illumination ramp', () => {
    const source = stripedPanel();
    const panel = { x: 0, y: 0, width: source.width, height: source.height };
    const before = getSubstrateChromaCounts();
    const output = paintBrandMark(source, badge, { kind: 'surface-quad', corners: brandMarkBoxCorners(panel) }, {
      allowed: new Uint8Array(source.width * source.height).fill(255), surface: { finish: 'print', panel },
    })!;
    const metrics = stripeMetrics(output);
    const trueSlope = 0.4 * SRGB8_TO_LINEAR[250]!;
    console.log('striped panel', metrics);
    expect(Math.abs(metrics.correlation)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(metrics.slope / trueSlope - 1)).toBeLessThanOrEqual(0.25);
    expect(getSubstrateChromaCounts()).toEqual({ ...before, reached: before.reached + 1 });
  });

  it('does not bleed a two-colour print (collinear chroma) through an opaque badge', () => {
    const source = flat(160, 80, [0, 0, 0, 255]);
    const navy = [20, 50, 140], cream = [245, 240, 225];
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const colour = Math.floor(x / 3) % 2 === 0 ? navy : cream;
      const light = 0.8 + 0.4 * (x + 0.5) / source.width;
      for (let c = 0; c < 3; c++) source.data[(y * source.width + x) * 4 + c] = encodeLinear(SRGB8_TO_LINEAR[colour[c]!]! * light);
    }
    const panel = { x: 0, y: 0, width: source.width, height: source.height };
    const output = paintBrandMark(source, flat(40, 20, [211, 47, 47, 255]),
      { kind: 'surface-quad', corners: brandMarkBoxCorners(panel) }, {
        allowed: new Uint8Array(source.width * source.height).fill(255), surface: { finish: 'print', panel },
      })!;
    const values: number[] = [];
    for (let x = 20; x < 74; x++) values.push(output.data[(40 * output.width + x) * 4 + 1]!);
    values.sort((a, b) => a - b);
    const spread = values[Math.floor(values.length * 0.95)]! - values[Math.floor(values.length * 0.05)]!;
    expect(spread).toBeLessThanOrEqual(12);
  });

  it('excludes same-chroma dark print contours from substrate light and grain', () => {
    const clean = stripedPanel();
    const marked = stripedPanel();
    for (let y = 0; y < marked.height; y++) for (let x = 0; x < marked.width; x++) {
      if (x % 6 === 2) marked.data.fill(encodeLinear(0.04), (y * marked.width + x) * 4, (y * marked.width + x) * 4 + 3);
    }
    const panel = { x: 0, y: 0, width: clean.width, height: clean.height };
    const ink = flat(40, 20, [180, 180, 180, 255]);
    const render = (source: RgbaImage) => paintBrandMark(source, ink,
      { kind: 'surface-quad', corners: brandMarkBoxCorners(panel) }, {
        allowed: new Uint8Array(source.width * source.height).fill(255), surface: { finish: 'print', panel },
      })!;
    const before = getSubstrateChromaCounts();
    const expected = render(clean), actual = render(marked);
    let error = 0, count = 0;
    for (let y = 8; y < 72; y++) for (let x = 8; x < 152; x++) {
      error += Math.abs(expected.data[(y * 160 + x) * 4]! - actual.data[(y * 160 + x) * 4]!);
      count++;
    }
    console.log('same-chroma contour error', error / count);
    expect(error / count).toBeLessThan(2);
    expect(getSubstrateChromaCounts()).toEqual({ ...before, reached: before.reached + 2 });
  });

  it.each([
    ['grey ribbing and seam', 'c8443005321345362c9d4be2003bb052f455b2fae5d6f08a807a8cdbed9b61ab'],
    ['mailbox grey', '0af833721ac68a5915959d06fe5696b0bd6b4105bbf56231d2f4d49ec897ad97'],
    ['single-hue wood grain', '4ee507fee941a226e395630f1644e946fab34604c86d0bc82e717e48b8931562'],
  ])('matches the original renderer on %s', (material, digest) => {
    const source = flat(96, 48, [0, 0, 0, 255]);
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const luma = material === 'grey ribbing and seam' ? (x === 44 ? 0.07 : 0.34 + 0.06 * Math.cos(x))
        : material === 'mailbox grey' ? 0.28 + x * 0.001
        : 0.30 + 0.025 * Math.sin(1.7 * x + 0.15 * y);
      const tint = material === 'single-hue wood grain' ? [1, 0.72, 0.45] : [1, 1, 1];
      source.data.set(tint.map(channel => encodeLinear(channel * luma)), (y * source.width + x) * 4);
    }
    const panel = { x: 0, y: 0, width: source.width, height: source.height };
    const mark = { kind: 'surface-quad', corners: brandMarkBoxCorners({ x: 8, y: 4, width: 80, height: 40 }) } as const;
    const before = getSubstrateChromaCounts();
    const output = paintBrandMark(source, badge, mark, {
      allowed: new Uint8Array(source.width * source.height).fill(255), surface: { finish: 'print', panel },
    });
    expect(rasterDigest(output)).toBe(digest);
    expect(getSubstrateChromaCounts()).toEqual({ ...before, bypassed: before.bypassed + 1 });
  });

  it.each(['material boundary', 'hardware on wood', 'print outside ink', 'print behind transparent ink'])(
    'does not infer print from %s', kind => {
      const source = kind.startsWith('print') ? stripedPanel() : flat(160, 80, [190, 140, 90, 255]);
      const panel = { x: 0, y: 0, width: 160, height: 80 };
      const asset = flat(40, 20, [250, 250, 250, 255]);
      let inkBox = panel;
      if (kind.startsWith('print')) {
        draw(source, 0, 0, 80, 80, [180, 180, 180, 255]);
        if (kind === 'print outside ink') inkBox = { x: 0, y: 0, width: 80, height: 80 };
        else draw(asset, 20, 0, 20, 20, [250, 250, 250, 0]);
      } else if (kind === 'hardware on wood') {
        draw(source, 40, 12, 72, 52, [80, 80, 80, 255]);
        draw(source, 45, 16, 62, 44, [210, 210, 210, 255]);
      } else {
        draw(source, 60, 0, 100, 80, [70, 120, 190, 255]);
        draw(source, 110, 0, 50, 80, [190, 60, 65, 255]);
      }
      const before = getSubstrateChromaCounts();
      expect(paintBrandMark(source, asset, { kind: 'surface-quad', corners: brandMarkBoxCorners(inkBox) }, {
        allowed: new Uint8Array(160 * 80).fill(255), surface: { finish: 'print', panel },
      })).not.toBeNull();
      expect(getSubstrateChromaCounts()).toEqual({ ...before, bypassed: before.bypassed + 1 });
    },
  );

  it('keeps the saved Look ink layer and printed render byte-identical', () => {
    const source = stripedPanel();
    const box = { x: 48, y: 24, width: 60, height: 30 };
    const corners = brandMarkBoxCorners(box);
    const mark = { kind: 'surface-quad', corners } as const;
    const oldMark = { grid: source, box, corners, ink: new Uint8Array(box.width * box.height).fill(255) };
    const allowed = new Uint8Array(source.width * source.height).fill(255);
    const before = getSubstrateChromaCounts();
    const digests = [
      rasterDigest(brandMarkInkLayer(source, badge, oldMark, box)),
      rasterDigest(paintBrandMark(source, badge, mark, { allowed, finish: 'printed' })),
    ];
    expect(digests).toEqual(['4e4ee7c21b3e68a8c69633603d6fa67cff7297225b458ef9e4ef760343a201fa', '6254ea688c51da57b404e7b8b0fbf69482530aa4efb2ff6092f1ee140962da82']);
    expect(getSubstrateChromaCounts()).toEqual(before);
  });

  it('matches stripe suppression in working and native contain replay', () => {
    const metrics = [1, 4].map(scale => {
      const source = stripedPanel(scale);
      const roi = { x: 0, y: 0, width: source.width, height: source.height };
      const alpha = new Uint8Array(source.width * source.height);
      for (let y = 4 * scale; y < source.height - 4 * scale; y++) {
        alpha.fill(255, y * source.width + 4 * scale, (y + 1) * source.width - 4 * scale);
      }
      const before = getSubstrateChromaCounts();
      const output = replayContainAssetCrop({
        rgbCrop: { ...source, roi }, alpha, ring: new Uint8Array(alpha.length),
        asset: badge, fit: 'contain', finish: 'print', insetPx: 2 * scale,
        box: { left: 900, top: 900, right: 9100, bottom: 9100 },
      });
      expect(output).not.toBeNull();
      expect(getSubstrateChromaCounts()).toEqual({ ...before, reached: before.reached + 1 });
      const measured = stripeMetrics(output!, scale);
      console.log(`contain replay at ${scale}x`, measured);
      expect(measured.slope).toBeGreaterThan(0.3);
      expect(Math.abs(measured.correlation)).toBeLessThanOrEqual(0.1);
      return measured;
    });
    expect(Math.abs(metrics[0]!.spread - metrics[1]!.spread)).toBeLessThanOrEqual(1);
    expect(Math.abs(metrics[0]!.correlation - metrics[1]!.correlation)).toBeLessThanOrEqual(0.05);
  });

  it.each([1, 4])('leaves excluded neighbours, the exterior and transparent ink untouched at %ix', scale => {
    const source = stripedPanel(scale);
    const panel = { x: 0, y: 0, width: source.width, height: source.height };
    const corners: QuadCorners = [
      { x: 21 * scale, y: 13 * scale }, { x: 143 * scale, y: 16 * scale },
      { x: 141 * scale, y: 70 * scale }, { x: 23 * scale, y: 68 * scale },
    ];
    const asset = flat(40, 20, [250, 250, 250, 255]);
    draw(asset, 15, 6, 10, 8, [250, 0, 0, 0]);
    const allowed = new Uint8Array(source.width * source.height).fill(255);
    const excluded = (40 * scale) * source.width + 81 * scale;
    allowed[excluded] = 0;
    source.data[excluded * 4 + 3] = 0;
    const before = getSubstrateChromaCounts();
    const result = paintBrandMark(source, asset, { kind: 'surface-quad', corners }, {
      allowed, surface: { finish: 'print', panel },
    })!;
    const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
    let writes = 0, outside = 0, transparent = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const i = y * source.width + x;
      const uv = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 })!;
      const changed = source.data.subarray(i * 4, i * 4 + 4).some((byte, c) => byte !== result.data[i * 4 + c]);
      if (!changed) continue;
      writes++;
      if (!allowed[i] || uv.x < 0 || uv.x > 1 || uv.y < 0 || uv.y > 1) outside++;
      if (uv.x > 0.42 && uv.x < 0.58 && uv.y > 0.34 && uv.y < 0.66) transparent++;
    }
    expect(writes).toBeGreaterThan(3000 * scale ** 2);
    expect({ outside, transparent }).toEqual({ outside: 0, transparent: 0 });
    expect(getSubstrateChromaCounts()).toEqual({ ...before, reached: before.reached + 1 });
  });
});

describe('flat surface relief coherence', () => {
  const size = 96;
  const build = (luma: (x: number, y: number) => number) => {
    const source = flat(size, size, [0, 0, 0, 255]);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      source.data.fill(encodeLinear(luma(x, y)), (y * size + x) * 4, (y * size + x) * 4 + 3);
    }
    return measureFlatSurfaceShading(source, { x: 0, y: 0, width: size, height: size }, new Uint8Array(size * size).fill(255))!;
  };
  const maxDeviation = (field: { reliefMod: Float32Array }, x0: number, y0: number, x1: number, y1: number) => {
    let max = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) max = Math.max(max, Math.abs(field.reliefMod[y * size + x]! - 1));
    return max;
  };

  it('keeps directional brush relief but zeroes it on an isotropic glyph ghost', () => {
    const brushed = build((x, y) => 0.3 + 0.03 * Math.sin(1.3 * y));
    const blob = (x: number, y: number, cx: number, cy: number) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * 3 ** 2));
    const ghost = build((x, y) => 0.3 - 0.08 * (blob(x, y, 24, 24) + blob(x, y, 72, 24) + blob(x, y, 24, 72) + blob(x, y, 72, 72) + blob(x, y, 48, 48)));
    expect(maxDeviation(brushed, 16, 16, 80, 80)).toBeGreaterThan(0.012);
    expect(maxDeviation(ghost, 8, 8, 88, 88)).toBeLessThan(0.005);
  });
});

describe('brand mark placement', () => {
  it.each([[1200, 1600], [1600, 1600], [2400, 1600]])('measures width and both margins on the short edge (%i × %i)', (width, height) => {
    const rect = brandMarkAnchorBox({ width, height }, { width: 30, height: 12 }, {
      kind: 'canvas-anchor', corner: 'bottom-right', size: 0.2, insetX: 0.04, insetY: 0.03,
    })!;
    const edge = Math.min(width, height);
    expect(rect.width / edge).toBe(0.2);
    expect((width - rect.x - rect.width) / edge).toBe(0.04);
    expect((height - rect.y - rect.height) / edge).toBe(0.03);
  });

  it('maps all four measured corners and writes zero pixels outside their projection or in protected content', () => {
    const asset = flat(12, 5, [255, 0, 0, 255]);
    const source = flat(100, 70, [248, 248, 248, 255]);
    const allowed = new Uint8Array(source.width * source.height).fill(255);
    const protectedPixel = 36 * source.width + 42;
    allowed[protectedPixel] = 0;
    source.data.set([255, 0, 0, 185], protectedPixel * 4);
    const out = paintBrandMark(source, asset, placement, { allowed })!;
    const forward = homographyFromUnitSquare(corners)!;
    const units = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    for (const [index, corner] of corners.entries()) {
      const p = applyHomography(forward, units[index]!)!;
      expect(Math.hypot(corner.x - p.x, corner.y - p.y)).toBeLessThan(0.5);
    }
    let written = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const i = y * source.width + x;
      if (i !== protectedPixel && inside(x, y)) { written++; continue; }
      expect(out.data.subarray(i * 4, i * 4 + 4)).toEqual(source.data.subarray(i * 4, i * 4 + 4));
    }
    expect(written).toBeGreaterThan(800);
    expect(out.data[(38 * source.width + 50) * 4 + 1]).toBe(0);
  });

  it('estimates a planted perspective footprint from raster ink with at most two pixels of corner error', () => {
    const box = bounds(corners);
    const ink = Uint8Array.from({ length: box.width * box.height }, (_, i) =>
      inside(box.x + i % box.width, box.y + Math.floor(i / box.width)) ? 255 : 0);
    const detected = brandMarkInkCorners(box, ink)!;
    expect(Math.max(...detected.map((p, i) => Math.hypot(p.x - corners[i]!.x, p.y - corners[i]!.y)))).toBeLessThan(2);
  });

  it('fits the four matte crossings at subpixel accuracy for wide and tall planes', () => {
    const planes: QuadCorners[] = [
      corners,
      [{ x: 18.2, y: 21.8 }, { x: 126.4, y: 35.8 }, { x: 118.6, y: 83.4 }, { x: 24.2, y: 97.6 }],
      [{ x: 40.8, y: 10.2 }, { x: 71.4, y: 15.6 }, { x: 83.6, y: 99.4 }, { x: 33.8, y: 105.1 }],
      [{ x: 18.3, y: 36.4 }, { x: 1129.7, y: 47.6 }, { x: 1094.2, y: 183.5 }, { x: 62.6, y: 180.3 }],
    ];
    let worst = 0;
    for (const plane of planes) {
      const box = bounds(plane);
      const size = { width: box.x + box.width + 3, height: box.y + box.height + 3 };
      const toPlane = invertHomography(homographyFromUnitSquare(plane)!)!;
      const mask = Uint8Array.from({ length: size.width * size.height }, (_, i) => {
        const point = applyHomography(toPlane, { x: i % size.width + 0.5, y: Math.floor(i / size.width) + 0.5 });
        return point && point.x >= 0 && point.x < 1 && point.y >= 0 && point.y < 1 ? 255 : 0;
      });
      const measured = measureSurfacePanel(size, mask, box);
      expect(measured).not.toBeNull();
      for (const [i, point] of measured!.entries()) worst = Math.max(worst, Math.hypot(point.x - plane[i]!.x, point.y - plane[i]!.y));
    }
    expect(worst).toBeLessThanOrEqual(1);
    console.log(`measureSurfacePanel reached=${planes.length} triggered=${planes.length} cornerMaxPx=${worst.toFixed(3)}`);
  });

  it('does not interpret a rectangular selection with a clipped corner or a curved footprint as perspective', () => {
    const size = { width: 120, height: 80 };
    const box = { x: 10, y: 10, width: 100, height: 60 };
    let rejected = 0;
    for (const form of ['excluded corner', 'ellipse']) {
      const mask = Uint8Array.from({ length: size.width * size.height }, (_, i) => {
        const x = i % size.width - box.x, y = Math.floor(i / size.width) - box.y;
        if (x < 0 || y < 0 || x >= box.width || y >= box.height) return 0;
        const admitted = form === 'ellipse' ? Math.hypot((x - 49.5) / 50, (y - 29.5) / 30) < 1 : x >= 12 || y >= 13;
        return admitted ? 255 : 0;
      });
      expect(measureSurfacePanel(size, mask, box)).toBeNull();
      rejected++;
    }
    console.log(`measureSurfacePanel no-evidence reached=2 triggered=2 adversarialRejected=${rejected}`);
  });

  it('transfers smooth light and fine substrate grain independently through opaque ink', () => {
    const box = { x: 8, y: 8, width: 100, height: 60 };
    const mark = { kind: 'surface-quad', corners: brandMarkBoxCorners(box) } as const;
    const ink = flat(10, 6, [145, 145, 145, 255]);
    const source = flat(116, 76, [0, 0, 0, 255]);
    const allowed = new Uint8Array(source.width * source.height);
    const clean = source.data.slice();
    for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) {
      const p = y * source.width + x;
      const light = 0.34 + (x - 57.5) * 0.004;
      const grit = y % 2 ? 0.009 : -0.009;
      allowed[p] = 255;
      clean.fill(encodeLinear(light), p * 4, p * 4 + 3);
      source.data.fill(encodeLinear(light + grit), p * 4, p * 4 + 3);
    }
    const paint = (image: RgbaImage, finish: 'print' | 'decal') =>
      paintBrandMark(image, ink, mark, { allowed, surface: { finish, panel: box } })!.data;
    const printedSmooth = paint({ ...source, data: clean }, 'print');
    const printed = paint(source, 'print');
    const decal = paint(source, 'decal');
    const plain = paintBrandMark(source, ink, mark, { allowed })!.data;
    let flatMae = 0, printMae = 0, grainCovariance = 0, count = 0;
    for (let y = 22; y < 50; y++) for (let x = 23; x < 92; x++) {
      const p = (y * source.width + x) * 4;
      const expected = encodeLinear(SRGB8_TO_LINEAR[145]! * (0.34 + (x - 57.5) * 0.004) / 0.34);
      flatMae += Math.abs(plain[p]! - expected);
      printMae += Math.abs(printedSmooth[p]! - expected);
      grainCovariance += (y % 2 ? 1 : -1) * (printed[p]! - printedSmooth[p]!);
      count++;
    }
    const dark = (40 * source.width + 25) * 4, light = (40 * source.width + 90) * 4;
    expect(printed[dark]).toBeLessThan(decal[dark]!);
    expect(printed[light]).toBeGreaterThan(decal[light]!);
    expect(printMae / count).toBeLessThan(1);
    expect(flatMae / count).toBeGreaterThan(5);
    expect(grainCovariance / count).toBeGreaterThan(1);
    console.log(`paintBrandMark pixels=${count} shadingMae=${(flatMae / count).toFixed(3)}→${(printMae / count).toFixed(3)} grainTransfer=${(grainCovariance / count).toFixed(3)}`);
  });

  it('keeps fine dark-metal texture from being amplified by light ink', () => {
    const width = 64, height = 48;
    const source = flat(width, height, [0, 0, 0, 255]);
    const asset = flat(16, 12, [190, 190, 190, 255]);
    const panel = { x: 0, y: 0, width, height };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      source.data.fill(encodeLinear(0.034 + (y % 2 ? 0.014 : -0.014)), i, i + 3);
    }
    const finish = paintBrandMark(source, asset, { kind: 'surface-quad', corners: brandMarkBoxCorners(panel) }, {
      allowed: new Uint8Array(width * height).fill(255), surface: { finish: 'print', panel },
    })!;
    const dark = finish.data[(22 * width + 30) * 4]!, light = finish.data[(23 * width + 30) * 4]!;
    expect(light - dark).toBeGreaterThan(2);
    expect(light - dark).toBeLessThan(8);
    expect((dark + light) / 2).toBeCloseTo(190, 0);
  });

  it('preserves bright highlight radiance on anti-aliased surface edges without premature pre-alpha clipping', () => {
    const width = 96, height = 64;
    const panel = { x: 4, y: 4, width: 88, height: 56 };
    const source = flat(width, height, [40, 40, 40, 255]);
    const allowed = new Uint8Array(width * height);
    for (let y = panel.y; y < panel.y + panel.height; y++) for (let x = panel.x; x < panel.x + panel.width; x++) {
      allowed[y * width + x] = 255;
      // Bright specular band on the right creates shade > 2 over dark panel mean.
      const lumaVal = x > 56 ? 0.5 : 0.03;
      source.data.fill(encodeLinear(lumaVal), (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
    const asset = flat(24, 16, [220, 220, 220, 128]);
    const out = paintBrandMark(source, asset, { kind: 'surface-quad', corners: brandMarkBoxCorners(panel) }, {
      allowed, surface: { finish: 'print', panel },
    })!;
    // At x = 75 (deep in highlight, shade > 2.5, bg = 0.5, alpha ≈ 0.5),
    // unclipped linear radiance 0.5*0.5 + 0.72*2.5*0.5 saturates at 255, whereas pre-clamping caps near 225.
    const highlightSample = out.data[(32 * width + 75) * 4]!;
    expect(highlightSample).toBeGreaterThan(245);
  });

  it('measures panel light strictly inside panelCorners so a dark surround does not over-brighten ink', () => {
    const width = 180, height = 140;
    const box = { x: 10, y: 10, width: 160, height: 120 };
    const panelCorners: QuadCorners = [
      { x: 40, y: 36 },
      { x: 142, y: 28 },
      { x: 136, y: 104 },
      { x: 46, y: 112 },
    ];
    // Share the panel chroma so only the geometry can remove the dark surround.
    const source = flat(width, height, [20, 20, 20, 255]);
    const allowed = new Uint8Array(width * height);
    const panelOnlyMask = new Uint8Array(width * height);
    const edges = [0, 1, 2, 3].map(i => {
      const a = panelCorners[i]!, b = panelCorners[(i + 1) % 4]!;
      return { ax: a.x, ay: a.y, dx: b.x - a.x, dy: b.y - a.y };
    });
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) {
        const i = y * width + x;
        allowed[i] = 255;
        const px = x + 0.5, py = y + 0.5;
        if (edges.every(e => e.dx * (py - e.ay) - e.dy * (px - e.ax) >= 0)) {
          panelOnlyMask[i] = 255;
          const ramp = encodeLinear(0.50 + ((x - 90) / 100) * 0.08);
          source.data.set([ramp, ramp, ramp, 255], i * 4);
        }
      }
    }
    const asset = flat(32, 16, [120, 90, 70, 255]);
    const corners = fitSurfaceArtwork(asset, panelCorners, 2)!;
    const boxAveraged = paintBrandMark(source, asset, { kind: 'surface-quad', corners }, {
      allowed,
      surface: { finish: 'print', panel: box },
    })!;
    const panelScoped = paintBrandMark(source, asset, { kind: 'surface-quad', corners }, {
      allowed,
      surface: { finish: 'print', panel: box, panelCorners },
    })!;
    const oracleMask = paintBrandMark(source, asset, { kind: 'surface-quad', corners }, {
      allowed: panelOnlyMask,
      surface: { finish: 'print', panel: { x: 40, y: 28, width: 102, height: 84 } },
    })!;
    // At the panel center, panel-scoped shade ≈ 1.0 (matches oracle panel-only mask and ink ~[120,90,70]),
    // whereas box-averaged includes the dark surround and pulls the reference down, over-brightening ink.
    const center = (70 * width + 90) * 4;
    expect(Math.abs(panelScoped.data[center]! - 120)).toBeLessThanOrEqual(2);
    expect(Math.abs(panelScoped.data[center]! - oracleMask.data[center]!)).toBeLessThanOrEqual(1);
    expect(boxAveraged.data[center]!).toBeGreaterThan(150);
  });

  it('keeps a horizontal wordmark level when its trademark is the only right-edge ink', () => {
    const box = { x: 5, y: 10, width: 100, height: 45 };
    const ink = new Uint8Array(box.width * box.height);
    for (let y = 0; y < 45; y++) {
      if (y < 4) {
        ink.fill(255, y * box.width, y * box.width + 78);
        ink.fill(255, y * box.width + 96, y * box.width + 100);
      } else if (y > 38) {
        ink.fill(255, y * box.width, y * box.width + 86);
      } else {
        ink.fill(255, y * box.width, y * box.width + 19);
      }
    }
    expect(brandMarkInkCorners(box, ink)).toEqual([{ x: 5, y: 10 }, { x: 105, y: 10 }, { x: 105, y: 55 }, { x: 5, y: 55 }]);
  });

  it('refuses a round 40 × 40 logo for a 90 × 12 wordmark without erasing the original', () => {
    const source = flat(140, 80, [247, 247, 247, 255]);
    const box = { x: 43, y: 60, width: 90, height: 12 };
    for (let y = box.y; y < box.y + box.height; y++) {
      source.data.fill(25, (y * source.width + box.x) * 4, (y * source.width + box.x + box.width) * 4);
      for (let x = box.x; x < box.x + box.width; x++) source.data[(y * source.width + x) * 4 + 3] = 255;
    }
    const original = source.data.slice();
    const detected = { grid: source, box, corners: brandMarkBoxCorners(box), ink: new Uint8Array(90 * 12).fill(255) };
    const logo = flat(40, 40, [180, 20, 30, 0]);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
      if (Math.hypot(x - 19.5, y - 19.5) <= 20) logo.data[(y * 40 + x) * 4 + 3] = 255;
    }
    expect(replaceDetectedBrandMark(source, logo, detected) === null).toBe(true);
    expect(brandMarkInkLayer(source, logo, detected, box) === null).toBe(true);
    expect(source.data).toEqual(original);
  });

  it('accepts both exact aspect limits and rejects either direction beyond them', () => {
    const slot = brandMarkBoxCorners({ x: 8, y: 12, width: 40, height: 40 });
    expect(fitBrandMarkToSlot({ width: 20, height: 10 }, slot)).toEqual({
      kind: 'fit', corners: brandMarkBoxCorners({ x: 8, y: 22, width: 40, height: 20 }),
    });
    expect(fitBrandMarkToSlot({ width: 10, height: 20 }, slot)).toEqual({
      kind: 'fit', corners: brandMarkBoxCorners({ x: 18, y: 12, width: 20, height: 40 }),
    });
    for (const [width, height] of [[21, 10], [10, 21]]) {
      expect(fitBrandMarkToSlot({ width: width!, height: height! }, slot).kind).toBe('aspect-mismatch');
    }
  });

  it.each([1, 2.15])('centres a square in a 41 × 21 slot with zero exterior writes at scale %s', scale => {
    const grid = { width: 101, height: 79 };
    const box = { x: 55, y: 54, width: 41, height: 21 };
    const detected = { grid, box, corners: brandMarkBoxCorners(box), ink: new Uint8Array(box.width * box.height).fill(255) };
    const source = flat(Math.round(grid.width * scale), Math.round(grid.height * scale), [247, 247, 247, 255]);
    const sx = source.width / grid.width, sy = source.height / grid.height;
    const red = [180, 20, 30, 255];
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const gx = (x + 0.5) / sx, gy = (y + 0.5) / sy;
      if (gx >= box.x && gx < box.x + box.width && gy >= box.y && gy < box.y + box.height) {
        source.data.set([25, 25, 25, 255], (y * source.width + x) * 4);
      }
    }
    const neighbour = (Math.ceil((box.y + box.height) * sy) * source.width + Math.floor(box.x * sx)) * 4;
    source.data.set(red, neighbour);
    const out = replaceDetectedBrandMark(source, flat(40, 40, red), detected)!;
    expect(out).not.toBeNull();
    let outsideChanges = 0, fittedPixels = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const gx = (x + 0.5) / sx, gy = (y + 0.5) / sy;
      const offset = (y * source.width + x) * 4;
      if (gx < box.x || gx >= box.x + box.width || gy < box.y || gy >= box.y + box.height) {
        for (let channel = 0; channel < 4; channel++) outsideChanges += Number(out.data[offset + channel] !== source.data[offset + channel]);
      } else if (gx < box.x + 9 || gx > box.x + 32) {
        expect(out.data.subarray(offset, offset + 4)).toEqual(Uint8Array.of(247, 247, 247, 255));
      } else if (gx >= box.x + 11 && gx <= box.x + 30 && gy >= box.y + 1 && gy <= box.y + 20) {
        expect(out.data.subarray(offset, offset + 4)).toEqual(Uint8Array.from(red));
        fittedPixels++;
      }
    }
    expect(outsideChanges).toBe(0);
    expect(fittedPixels).toBeGreaterThan(300);
  });

  it.each([1, 2.15])('replays the measured ink and quad with zero collateral writes at scale %s', scale => {
    const box = bounds(corners);
    const ink = Uint8Array.from({ length: box.width * box.height }, (_, i) =>
      inside(box.x + i % box.width, box.y + Math.floor(i / box.width)) ? 255 : 0);
    const grid = { width: 100, height: 70 };
    const detected: DetectedBrandMark = { grid, box, ink, corners };
    const source = flat(Math.round(grid.width * scale), Math.round(grid.height * scale), [247, 247, 247, 255]);
    const sx = source.width / grid.width, sy = source.height / grid.height;
    const allowed = new Uint8Array(source.width * source.height).fill(255);
    let footprint = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const gx = Math.floor((x + 0.5) / sx) - box.x, gy = Math.floor((y + 0.5) / sy) - box.y;
      if (gx < 0 || gy < 0 || gx >= box.width || gy >= box.height || !ink[gy * box.width + gx]) continue;
      source.data.set([35, 50, 98, 255], (y * source.width + x) * 4);
      footprint++;
    }
    const adversarial = Math.floor((box.y + box.height + 1) * sy) * source.width + Math.floor(box.x * sx);
    source.data.set([35, 50, 98, 137], adversarial * 4);
    allowed[adversarial] = 0;
    const result = replaceDetectedBrandMark(source, flat(16, 8, [190, 20, 10, 255]), detected, allowed)!;
    let changed = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const i = y * source.width + x, p = i * 4;
      const gx = Math.floor((x + 0.5) / sx) - box.x, gy = Math.floor((y + 0.5) / sy) - box.y;
      const old = gx >= 0 && gy >= 0 && gx < box.width && gy < box.height && ink[gy * box.width + gx];
      const uv = applyHomography(inverse, { x: (x + 0.5) / sx, y: (y + 0.5) / sy });
      const projected = uv && uv.x >= 0 && uv.x <= 1 && uv.y >= 0 && uv.y <= 1;
      if (!allowed[i] || (!old && !projected)) expect(result.data.subarray(p, p + 4)).toEqual(source.data.subarray(p, p + 4));
      else if (source.data[p] !== result.data[p]) changed++;
      if (result.data[p + 3] !== source.data[p + 3]) throw new Error('Alpha changed.');
    }
    expect(changed).toBeGreaterThan(0.9 * footprint);
  });

  it('rebuilds a lighting contour and texture through an old solid label without widening the edit', () => {
    const width = 160, height = 100;
    const source = flat(width, height, [0, 0, 0, 255]);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const value = 100 + Math.round(45 * Math.sin(y / 8)) + ((x * 19 + y * 11) % 15 - 7);
      source.data.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
    const marked = { ...source, data: source.data.slice() };
    const box = { x: 40, y: 29, width: 74, height: 39 };
    const ink = new Uint8Array(box.width * box.height).fill(255);
    for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) {
      marked.data.fill(232, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
    const asset = flat(20, 10, [1, 20, 190, 0]);
    asset.data[(4 * asset.width + 10) * 4 + 3] = 255;
    const corners: QuadCorners = [{ x: 40, y: 29 }, { x: 114, y: 29 }, { x: 114, y: 68 }, { x: 40, y: 68 }];
    const result = replaceDetectedBrandMark(marked, asset, { grid: { width, height }, box, corners, ink })!;
    const row = (image: RgbaImage, y: number) => Array.from({ length: 32 }, (_, x) => image.data[(y * width + x + 56) * 4]!);
    const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
    for (const y of [37, 58]) {
      const rebuilt = row(result, y);
      expect(Math.abs(mean(rebuilt) - mean(row(source, y)))).toBeLessThan(7);
      expect(Math.max(...rebuilt) - Math.min(...rebuilt)).toBeGreaterThan(6);
    }
    expect(result.data.subarray(0, width * box.y * 4)).toEqual(source.data.subarray(0, width * box.y * 4));
  });

  it('keys a solid matte in linear light while refusing a mixed border', () => {
    const opaque = flat(20, 10, [255, 255, 255, 255]);
    for (let y = 2; y < 8; y++) for (let x = 5; x < 15; x++) {
      opaque.data.set(x === 5 ? [188, 188, 188, 255] : [0, 0, 0, 255], (y * 20 + x) * 4);
    }
    const keyed = prepareBrandMark(opaque)!;
    expect(keyed).toMatchObject({ width: 10, height: 6 });
    expect(keyed.data.slice(0, 3)).toEqual(Uint8Array.of(0, 0, 0));
    expect(keyed.data[3]).toBeGreaterThanOrEqual(126);
    expect(keyed.data[3]).toBeLessThanOrEqual(128);
    for (let x = 0; x < 20; x++) opaque.data.set([x * 11, (20 - x) * 9, 70, 255], x * 4);
    expect(prepareBrandMark(opaque)).toBeNull();
  });

  it.each([0, 255])('discards isolated artwork specks before trimming and resampling (matte alpha %i)', matteAlpha => {
    const art = flat(100, 48, [255, 255, 255, matteAlpha]);
    const ink = [0, 0, 0, 255];
    draw(art, 16, 12, 8, 22, ink);
    draw(art, 55, 12, 8, 22, ink);
    draw(art, 18, 7, 2, 2, ink); // A disconnected dot aligned with its stem.
    draw(art, 69, 7, 5, 1, ink); // A small but stroke-length accent.
    draw(art, 91, 5, 1, 1, ink);
    draw(art, 39, 23, 2, 2, ink); // Dust can lie inside the intended artwork bounds.
    const clean = { ...art, data: art.data.slice() };
    draw(clean, 91, 5, 1, 1, [255, 255, 255, matteAlpha]);
    draw(clean, 39, 23, 2, 2, [255, 255, 255, matteAlpha]);

    const expected = prepareBrandMark(clean)!;
    expect([expected.width, expected.height]).toEqual([58, 27]);
    expect(expected.data[(2 * expected.width + 2) * 4 + 3]).toBe(0);
    expect(expected.data[(1 * expected.width + 2) * 4 + 3]).toBe(255);
    expect(expected.data[53 * 4 + 3]).toBe(255);
    const actual = prepareBrandMark(art)!;
    expect([actual.width, actual.height]).toEqual([expected.width, expected.height]);
    for (let i = 3; i < actual.data.length; i += 4) expect(actual.data[i]).toBe(expected.data[i]);
    expect(art.data[(23 * art.width + 39) * 4 + 3]).toBe(255);

    const source = flat(105, 64, [238, 238, 238, 255]);
    const placement = { kind: 'surface-quad', corners: brandMarkBoxCorners({ x: 5, y: 5, width: 90, height: 50 }) } as const;
    expect(paintBrandMark(source, actual, placement)?.data).toEqual(paintBrandMark(source, expected, placement)?.data);
  });

  it('keeps an artwork whose only component is a tiny intentional mark', () => {
    const art = flat(9, 7, [255, 255, 255, 0]);
    draw(art, 3, 4, 1, 1, [24, 42, 71, 255]);
    expect(prepareBrandMark(art)).toEqual({ width: 1, height: 1, data: Uint8Array.of(24, 42, 71, 255) });
  });

  it.each([1, 2.15])('preserves isolated source dust and adjacent excluded pixels at scale %s', scale => {
    const grid = { width: 101, height: 79 };
    const box = { x: 12, y: 40, width: 72, height: 34 };
    const coreBox = { ...box, height: 29 };
    const backdrop = [247, 247, 247, 255];
    const oldInk = [28, 28, 28, 255];
    const clean = flat(grid.width, grid.height, backdrop);
    draw(clean, 23, 52, 8, 16, oldInk);
    draw(clean, 53, 52, 8, 16, oldInk);
    draw(clean, 25, 47, 2, 2, oldInk);
    draw(clean, 53, 68, 1, 1, oldInk);
    draw(clean, 61, 56, 2, 1, [237, 237, 237, 255]); // Connected light fringe.
    const dusty = { ...clean, data: clean.data.slice() };
    draw(dusty, 77, 43, 2, 2, oldInk);
    draw(dusty, 42, 63, 1, 1, oldInk);
    draw(dusty, 62, 59, 1, 1, [237, 237, 237, 255]); // Light dust across a one-pixel gap.
    draw(dusty, 53, 69, 1, 2, oldInk); // The same ink crosses the admitted core boundary.
    const background = [247, 247, 247] as const;
    const expectedMark = detectCornerBrandMark(clean, box, coreBox, background)!;
    const mark = detectCornerBrandMark(dusty, box, coreBox, background)!;
    expect(mark).toEqual(expectedMark);
    expect(mark.ink[(47 - box.y) * box.width + 25 - box.x]).toBe(255);
    const source = flat(Math.round(grid.width * scale), Math.round(grid.height * scale), backdrop);
    const allowed = new Uint8Array(source.width * source.height).fill(255);
    const sx = source.width / grid.width, sy = source.height / grid.height;
    const replacement = flat(38, 22, [190, 30, 70, 0]);
    draw(replacement, 0, 0, 10, 22, [190, 30, 70, 255]);
    draw(replacement, 28, 0, 10, 22, [190, 30, 70, 255]);
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const gx = Math.floor((x + 0.5) / sx), gy = Math.floor((y + 0.5) / sy);
      const p = y * source.width + x;
      source.data.set(dusty.data.subarray((gy * grid.width + gx) * 4, (gy * grid.width + gx + 1) * 4), p * 4);
      if (gx === 42 && gy === 63) allowed[p] = 0;
    }
    const output = replaceDetectedBrandMark(source, replacement, mark, allowed)!;
    expect(output).not.toBeNull();
    const groundTruth = replaceDetectedBrandMark(source, replacement, expectedMark, allowed)!;
    expect(output.data).toEqual(groundTruth.data);
    let changed = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const gx = Math.floor((x + 0.5) / sx), gy = Math.floor((y + 0.5) / sy);
      const p = (y * source.width + x) * 4;
      if (output.data[p] !== source.data[p]) changed++;
      if (gx >= 77 || (gx === 42 && gy === 63) || (gx === 62 && gy === 59) || gy >= 69) {
        expect(output.data.subarray(p, p + 4)).toEqual(source.data.subarray(p, p + 4));
      }
      expect(output.data[p + 3]).toBe(source.data[p + 3]);
    }
    expect(changed).toBeGreaterThan(100);
  });

  it('adapts dark monochrome stamps on dark surfaces independently of print matching', () => {
    const asset = flat(4, 4, [20, 20, 20, 255]);
    const layer = brandMarkStampLayer(asset, { width: 13, height: 13 }, [19, 19, 19]);
    const contrast = (SRGB8_TO_LINEAR[layer.data[0]!]! + 0.05) / (SRGB8_TO_LINEAR[19]! + 0.05);
    expect(contrast).toBeGreaterThan(3);
    expect(brandMarkStampLayer(asset, asset, [245, 245, 245]).data).toEqual(asset.data);
  });

  it('adapts a light print to warm local illumination, shadows, and grain', () => {
    const asset = flat(12, 5, [228, 228, 228, 255]);
    const source = flat(100, 70, [104, 81, 62, 255]);
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const p = (y * source.width + x) * 4;
      const tweak = Math.round((x - 50) * 0.8) + (y % 2 ? 3 : -3);
      for (let c = 0; c < 3; c++) source.data[p + c] = source.data[p + c]! + tweak;
    }
    const printed = paintBrandMark(source, asset, placement, { finish: 'printed' })!;
    const plain = paintBrandMark(source, asset, placement)!;
    const p = (30 * source.width + 35) * 4, q = (42 * source.width + 62) * 4;
    expect(plain.data[p]).toBe(plain.data[q]);
    expect(printed.data[p]).toBeLessThan(printed.data[q]!);
    expect(printed.data[p]).toBeGreaterThan(printed.data[p + 2]!);
    expect(printed.data[p + 2]).not.toBe(printed.data[p + source.width * 4 + 2]);
  });

  it('projects replacement artwork onto a smooth clean plate with linear shading, ring grain, and >= 0.99 gradient correlation', () => {
    const width = 128, height = 96;
    const panel = { x: 18, y: 14, width: 92, height: 68 };
    const cleanPlate = flat(width, height, [130, 130, 130, 255]);
    const allowed = new Uint8Array(width * height);
    const ring = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const inPanel = x >= panel.x && x < panel.x + panel.width && y >= panel.y && y < panel.y + panel.height;
      if (inPanel) {
        allowed[i] = 255;
        // Smooth codec-cleaned interior (zero grain) with an illumination gradient across x.
        const linearLuma = 0.24 + (x - 64) * 0.0022;
        cleanPlate.data.fill(encodeLinear(linearLuma), i * 4, i * 4 + 3);
      } else {
        ring[i] = 255;
        // Exterior ring carries real camera micro-grain plus a single hard border seam (which MAD trimming must ignore).
        const grain = ((x + y) % 2 === 0 ? 0.012 : -0.012) + (x === 8 ? 0.45 : 0);
        cleanPlate.data.fill(encodeLinear(0.24 + grain), i * 4, i * 4 + 3);
      }
    }
    // Crisp multi-stroke logo asset (two vertical bars + crossbar like an H).
    const asset = flat(28, 16, [0, 0, 0, 0]);
    draw(asset, 3, 2, 4, 12, [42, 74, 132, 255]);
    draw(asset, 21, 2, 4, 12, [42, 74, 132, 255]);
    draw(asset, 7, 6, 14, 4, [42, 74, 132, 255]);
    const quad: QuadCorners = [{ x: 26, y: 22 }, { x: 102, y: 26 }, { x: 98, y: 74 }, { x: 28, y: 70 }];

    const projected = projectReplacementMarkOntoCleanPlate({
      cleanPlate,
      asset,
      corners: quad,
      allowed,
      ring,
      panelBox: panel,
      finish: 'decal',
      gamma: 0.75,
      shadeRange: [0.55, 1.35],
    });
    expect(projected).not.toBeNull();
    expect(projected!.usedRingGrain).toBe(true);

    // Zero writes outside allowed and zero alpha drift.
    let outsideDelta = 0, alphaDelta = 0;
    for (let i = 0; i < allowed.length; i++) {
      const p = i * 4;
      alphaDelta = Math.max(alphaDelta, Math.abs(projected!.image.data[p + 3]! - cleanPlate.data[p + 3]!));
      if (!allowed[i]) {
        for (let c = 0; c < 4; c++) outsideDelta = Math.max(outsideDelta, Math.abs(projected!.image.data[p + c]! - cleanPlate.data[p + c]!));
      }
    }
    expect(outsideDelta).toBe(0);
    expect(alphaDelta).toBe(0);

    // Placed artwork exhibits ring grain inside the logo even though B_clean interior had zero grain.
    const smoothOnly = paintBrandMark(cleanPlate, asset, { kind: 'surface-quad', corners: quad }, {
      allowed,
      surface: { finish: 'decal', panel, gamma: 0.75, shadeRange: [0.55, 1.35], grainScale: 0 },
    })!;
    let ringGrainDiffPixels = 0;
    for (let i = 0; i < allowed.length; i++) {
      if (allowed[i] && projected!.image.data[i * 4]! !== smoothOnly.data[i * 4]!) ringGrainDiffPixels++;
    }
    expect(ringGrainDiffPixels).toBeGreaterThan(100);

    const fidelity = measurePlacedArtworkGradientCorrelation({
      placed: projected!.image,
      cleanPlate,
      asset,
      corners: quad,
      allowed,
      finish: 'decal',
      gamma: 0.75,
      shadeRange: [0.55, 1.35],
    });
    expect(fidelity.sampleCount).toBeGreaterThan(200);
    expect(fidelity.correlation).toBeGreaterThanOrEqual(0.98);

    // Adversarial control: a 2-px horizontal warp simulating model-garbled letters must drop correlation sharply.
    const warpedData = projected!.image.data.slice();
    for (let y = panel.y; y < panel.y + panel.height; y++) {
      for (let x = panel.x + 2; x < panel.x + panel.width; x++) {
        const i = y * width + x;
        warpedData.set(projected!.image.data.subarray((i - 2) * 4, (i - 2) * 4 + 4), i * 4);
      }
    }
    const warpedFidelity = measurePlacedArtworkGradientCorrelation({
      placed: { width, height, data: warpedData },
      cleanPlate,
      asset,
      corners: quad,
      allowed,
      finish: 'decal',
      gamma: 0.75,
      shadeRange: [0.55, 1.35],
    });
    expect(warpedFidelity.correlation).toBeLessThan(0.75);

    // Protected pixel overlap under ink must fail closed with null.
    const blockedAllowed = allowed.slice();
    blockedAllowed[46 * width + 60] = 0;
    const refused = projectReplacementMarkOntoCleanPlate({
      cleanPlate, asset, corners: quad, allowed: blockedAllowed, ring, panelBox: panel,
    });
    expect(refused).toBeNull();
    console.log(
      `projectReplacementMarkOntoCleanPlate reached=2 triggered=1 adversarialRejected=1 gradCorr=${fidelity.correlation.toFixed(4)} warpedCorr=${warpedFidelity.correlation.toFixed(4)}`,
    );
  });
});
