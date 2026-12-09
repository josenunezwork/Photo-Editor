import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import type { Raster } from './layerProgramTypes';
import { measureCompressionArtefacts, repairCompressionArtefacts } from './compressionRepair';

const W = 200, H = 160;

/** Smooth two-axis gradient with a hard dark bar and a saturated red panel, edges off the 8 px grid. */
function scene(): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    let r = 60 + x * 0.7 + y * 0.25, g = 70 + x * 0.6 + y * 0.3, b = 90 + x * 0.5 + y * 0.2;
    if (x >= 37 && x < 61) { r = 25; g = 25; b = 30; }
    if (x >= 117 && x < 171 && y >= 43 && y < 115) { r = 205; g = 32; b = 38; }
    // A real 30-level step that sits exactly on a block seam (x = 80) must survive deblocking.
    if (x >= 80 && y >= 124 && y < 152) { r += 30; g += 30; b += 30; }
    data[o] = Math.round(r); data[o + 1] = Math.round(g); data[o + 2] = Math.round(b); data[o + 3] = 255;
  }
  return { width: W, height: H, data };
}

/** 4:2:0 chroma: average Cb/Cr over 2×2 blocks before the baseline (4:4:4) jpeg-js encode. */
function subsampleChroma(image: Raster): Raster {
  const { width, height, data } = image;
  const out = new Uint8Array(data);
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    let cb = 0, cr = 0, n = 0;
    const ys: number[] = [];
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const o = ((y + dy) * width + x + dx) * 4;
      const l = 0.299 * data[o]! + 0.587 * data[o + 1]! + 0.114 * data[o + 2]!;
      ys.push(l);
      cb += -0.168736 * data[o]! - 0.331264 * data[o + 1]! + 0.5 * data[o + 2]!;
      cr += 0.5 * data[o]! - 0.418688 * data[o + 1]! - 0.081312 * data[o + 2]!;
      n++;
    }
    cb /= n; cr /= n;
    let k = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const o = ((y + dy) * width + x + dx) * 4, l = ys[k++]!;
      out[o] = Math.max(0, Math.min(255, Math.round(l + 1.402 * cr)));
      out[o + 1] = Math.max(0, Math.min(255, Math.round(l - 0.344136 * cb - 0.714136 * cr)));
      out[o + 2] = Math.max(0, Math.min(255, Math.round(l + 1.772 * cb)));
    }
  }
  return { width, height, data: out };
}

function jpegRoundTrip(image: Raster, quality: number): Raster {
  const encoded = jpeg.encode({ width: image.width, height: image.height, data: Buffer.from(image.data) }, quality);
  const decoded = jpeg.decode(encoded.data, { useTArray: true, formatAsRGBA: true });
  return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
}

function crop(image: Raster, x0: number, y0: number, width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    data.set(image.data.subarray(((y + y0) * image.width + x0) * 4, ((y + y0) * image.width + x0 + width) * 4), y * width * 4);
  }
  return { width, height, data };
}

function luma(image: Raster, x: number, y: number): number {
  const o = (y * image.width + x) * 4;
  return 0.299 * image.data[o]! + 0.587 * image.data[o + 1]! + 0.114 * image.data[o + 2]!;
}

/** Sum of the largest horizontal luma step across the bar's left edge on every row: hard-edge energy. */
function edgeEnergy(image: Raster, edgeX: number): number {
  let sum = 0;
  for (let y = 4; y < image.height - 4; y++) {
    let best = 0;
    for (let x = edgeX - 2; x <= edgeX + 2; x++) best = Math.max(best, Math.abs(luma(image, x, y) - luma(image, x - 1, y)));
    sum += best;
  }
  return sum;
}

function mse(a: Raster, b: Raster): number {
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) if ((i & 3) !== 3) sum += (a.data[i]! - b.data[i]!) ** 2;
  return sum / (a.width * a.height * 3);
}

// Crop the encoded frame at (3, 2): block starts land on x ≡ 5 and y ≡ 6 (mod 8) in crop coordinates.
const CX = 3, CY = 2, CW = W - 8, CH = H - 8;
const clean = crop(scene(), CX, CY, CW, CH);
const compressed = crop(jpegRoundTrip(subsampleChroma(scene()), 30), CX, CY, CW, CH);
const BAR_LEFT = 37 - CX;

describe('compression artefact detector', () => {
  it('reports the 8×8 grid phase and blockiness of a q30 4:2:0 JPEG', () => {
    const report = measureCompressionArtefacts(compressed);
    expect(report.detected).toBe(true);
    expect(report.gridPhase).toEqual({ x: 5, y: 6 });
    expect(report.blockiness).toBeGreaterThanOrEqual(1.4);
    expect(report.chromaBleed).toBeGreaterThan(measureCompressionArtefacts(clean).chromaBleed + 0.1);
  });

  it('calls the uncompressed original clean', () => {
    const report = measureCompressionArtefacts(clean);
    expect(report.detected).toBe(false);
    expect(report.gridPhase).toEqual({ x: null, y: null });
    expect(report.blockiness).toBeLessThan(1.15);
  });
});

describe('compression artefact repair', () => {
  it('cuts blockiness and chroma bleed, keeps the hard edge, and moves toward the clean original', () => {
    const before = measureCompressionArtefacts(compressed);
    const repaired = repairCompressionArtefacts(compressed);
    const after = measureCompressionArtefacts(repaired);
    // Excess blockiness (peak-phase ratio above 1) drops by at least 75%; chroma bleed by at least 80%.
    expect(after.blockiness - 1).toBeLessThanOrEqual((before.blockiness - 1) * 0.25);
    expect(after.chromaBleed).toBeLessThan(before.chromaBleed * 0.2);
    // The off-grid hard bar edge keeps at least 98% of its step energy.
    expect(edgeEnergy(repaired, BAR_LEFT)).toBeGreaterThanOrEqual(edgeEnergy(compressed, BAR_LEFT) * 0.98);
    // At least +2 dB PSNR against the uncompressed original.
    expect(10 * Math.log10(mse(compressed, clean) / mse(repaired, clean))).toBeGreaterThanOrEqual(2);
  });

  it('keeps a real step that lies exactly on a block seam', () => {
    const repaired = repairCompressionArtefacts(compressed);
    const seam = 80 - CX;
    let before = 0, after = 0;
    for (let y = 124 - CY + 3; y < 152 - CY - 3; y++) {
      before += luma(compressed, seam, y) - luma(compressed, seam - 1, y);
      after += luma(repaired, seam, y) - luma(repaired, seam - 1, y);
    }
    expect(after).toBeGreaterThanOrEqual(before * 0.9);
  });

  it('is byte-identical on an uncompressed image', () => {
    const repaired = repairCompressionArtefacts(clean);
    expect(Buffer.from(repaired.data).equals(Buffer.from(clean.data))).toBe(true);
  });

  it('is byte-identical on clean sensor-like noise and fine texture', () => {
    const noisy = scene();
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
    for (let i = 0; i < noisy.data.length; i++) {
      if ((i & 3) !== 3) noisy.data[i] = Math.max(0, Math.min(255, Math.round(noisy.data[i]! + rand() * 12 + ((i >> 2) % 3) * 4)));
    }
    expect(measureCompressionArtefacts(noisy).detected).toBe(false);
    expect(Buffer.from(repairCompressionArtefacts(noisy).data).equals(Buffer.from(noisy.data))).toBe(true);
  });

  it('never writes pixels outside the opaque area', () => {
    const translucent = { ...compressed, data: new Uint8Array(compressed.data) };
    for (let i = 3; i < translucent.data.length; i += 4) if (((i >> 2) % CW) < 40) translucent.data[i] = 128;
    const repaired = repairCompressionArtefacts(translucent);
    for (let i = 0; i < translucent.data.length; i += 4) {
      if (translucent.data[i + 3] !== 255) {
        expect([repaired.data[i], repaired.data[i + 1], repaired.data[i + 2], repaired.data[i + 3]])
          .toEqual([translucent.data[i], translucent.data[i + 1], translucent.data[i + 2], translucent.data[i + 3]]);
      }
    }
  });
});

describe('repair-compression op source', () => {
  it('runs the repair on an offset crop through the op plug-in and leaves a clean crop exact', async () => {
    const { opSourcePlugin } = await import('./sources/opSource');
    const ring = new Uint8Array(CW * CH), alpha = new Uint8Array(CW * CH).fill(255);
    const run = (image: Raster) => opSourcePlugin.execute({ op: 'repair-compression', params: {} },
      { ...image, roi: { x: 40, y: 24, width: CW, height: CH } }, alpha, ring, {} as never);
    const repaired = await run(compressed);
    expect(repaired.roi).toEqual({ x: 40, y: 24, width: CW, height: CH });
    expect(Buffer.from(repaired.data).equals(Buffer.from(repairCompressionArtefacts(compressed).data))).toBe(true);
    expect(Buffer.from((await run(clean)).data).equals(Buffer.from(clean.data))).toBe(true);
  });
});
