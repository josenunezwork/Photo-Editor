import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { measureSceneCompressionArtefacts } from './compressionRepair';
import type { PixelRect, Raster } from './layerProgramTypes';

// `scene`, `jpegRoundTrip` and `shrink` restate compressionRepair.native.test.ts:16-48 (a 5 MP photo, 1024x768 preview).
const NW = 2600, NH = 1950;

function scene(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x % 400) / 2, v = (y % 320) / 2;
    let r = 60 + u * 0.7 + v * 0.25, g = 70 + u * 0.6 + v * 0.3, b = 90 + u * 0.5 + v * 0.2;
    if (u >= 37 && u < 61) { r = 25; g = 25; b = 30; }
    if (u >= 117 && u < 171 && v >= 43 && v < 115) { r = 205; g = 32; b = 38; }
    if (u >= 80 && v >= 124 && v < 152) { r += 30; g += 30; b += 30; }
    const o = (y * width + x) * 4;
    data[o] = Math.round(r); data[o + 1] = Math.round(g); data[o + 2] = Math.round(b); data[o + 3] = 255;
  }
  return { width, height, data };
}

function jpegRoundTrip(image: Raster, quality: number): Raster {
  const encoded = jpeg.encode({ width: image.width, height: image.height, data: Buffer.from(image.data) }, quality);
  const decoded = jpeg.decode(encoded.data, { useTArray: true, formatAsRGBA: true });
  return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
}

function shrink(image: Raster, width = 1024, height = 768): Raster {
  const sums = new Float64Array(width * height * 4), counts = new Uint32Array(width * height);
  for (let sy = 0; sy < image.height; sy++) {
    const y = Math.floor((sy + 0.5) * height / image.height);
    for (let sx = 0; sx < image.width; sx++) {
      const cell = y * width + Math.floor((sx + 0.5) * width / image.width);
      counts[cell]!++;
      for (let c = 0; c < 4; c++) sums[cell * 4 + c]! += image.data[(sy * image.width + sx) * 4 + c]!;
    }
  }
  return { width, height, data: Uint8Array.from(sums, (v, i) => Math.round(v / counts[i >> 2]!)) };
}

/** The clean sensor-like noise of compressionRepair.test.ts:139-147, on any raster. */
function noisy(image: Raster): Raster {
  const data = image.data.slice();
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  for (let i = 0; i < data.length; i++) {
    if ((i & 3) !== 3) data[i] = Math.max(0, Math.min(255, Math.round(data[i]! + rand() * 12 + ((i >> 2) % 3) * 4)));
  }
  return { ...image, data };
}

function reader(native: Raster, answer: 'pixels' | 'null' = 'pixels') {
  const reads: PixelRect[] = [];
  const read = async (roi: PixelRect, _signal: AbortSignal): Promise<Uint8Array | null> => {
    reads.push(roi);
    if (answer === 'null') return null;
    const out = new Uint8Array(roi.width * roi.height * 4);
    for (let y = 0; y < roi.height; y++) {
      const from = ((roi.y + y) * native.width + roi.x) * 4;
      out.set(native.data.subarray(from, from + roi.width * 4), y * roi.width * 4);
    }
    return out;
  };
  return { reads, read };
}

const live = () => new AbortController().signal;
const size = (r: Raster) => ({ width: r.width, height: r.height });

describe('measureSceneCompressionArtefacts: one measured flag for the plan scene', () => {
  const clean = scene(NW, NH);
  const q30 = jpegRoundTrip(clean, 30);

  it('reads one native centre window of at most 1024x1024 and finds the q30 grid the preview lost', async () => {
    const r = reader(q30);
    expect(await measureSceneCompressionArtefacts(shrink(q30), size(q30), r.read, live())).toBe(true);
    expect(r.reads).toHaveLength(1);
    const [roi] = r.reads;
    console.log(`[scene-compression] q30 window ${JSON.stringify(roi)}`);
    expect(roi!.width).toBeLessThanOrEqual(1024);
    expect(roi!.height).toBeLessThanOrEqual(1024);
    expect(roi).toEqual({ x: (NW - 1024) >> 1, y: (NH - 1024) >> 1, width: 1024, height: 1024 });
  });

  it('answers false at quality 95, on a lossless photo and on clean sensor-like noise', async () => {
    for (const [name, native] of [['q95', jpegRoundTrip(clean, 95)], ['lossless', clean], ['noisy', noisy(clean)]] as const) {
      const r = reader(native);
      const detected = await measureSceneCompressionArtefacts(shrink(native), size(native), r.read, live());
      console.log(`[scene-compression] ${name} detected=${detected} reads=${r.reads.length}`);
      expect(detected, name).toBe(false);
      expect(r.reads, name).toHaveLength(1);
    }
  });

  it('measures the working raster itself, with no read, when working equals native', async () => {
    const small = jpegRoundTrip(scene(800, 600), 30);
    const r = reader(small);
    expect(await measureSceneCompressionArtefacts(small, size(small), r.read, live())).toBe(true);
    expect(r.reads).toHaveLength(0);
  });

  it('answers false without a reader, on an aborted signal, or when the read returns null', async () => {
    const preview = shrink(q30);
    expect(await measureSceneCompressionArtefacts(preview, size(q30), undefined, live())).toBe(false);
    const aborted = new AbortController();
    aborted.abort();
    const a = reader(q30);
    expect(await measureSceneCompressionArtefacts(preview, size(q30), a.read, aborted.signal)).toBe(false);
    expect(a.reads).toHaveLength(0);
    const n = reader(q30, 'null');
    expect(await measureSceneCompressionArtefacts(preview, size(q30), n.read, live())).toBe(false);
    expect(n.reads).toHaveLength(1);
  });

  it('records the quality sweep (not asserted)', async () => {
    const rows: string[] = [];
    for (const quality of [50, 70, 80, 85, 90]) {
      const native = jpegRoundTrip(clean, quality);
      const r = reader(native);
      const detected = await measureSceneCompressionArtefacts(shrink(native), size(native), r.read, live());
      rows.push(`q${quality}=${detected}`);
    }
    console.log(`[scene-compression] sweep 2600x1950 centre window: ${rows.join(' ')}`);
    expect(rows).toHaveLength(5);
  });

  it('records the helper time with and without the reader (alternating arms, fastest of each)', async () => {
    const preview = shrink(q30);
    const best = { reader: Infinity, none: Infinity };
    for (let round = 0; round < 6; round++) {
      for (const arm of round % 2 === 0 ? (['reader', 'none'] as const) : (['none', 'reader'] as const)) {
        const r = reader(q30);
        const t0 = performance.now();
        await measureSceneCompressionArtefacts(preview, size(q30), arm === 'reader' ? r.read : undefined, live());
        best[arm] = Math.min(best[arm], performance.now() - t0);
      }
    }
    console.log(`[scene-compression] helper ms: reader=${best.reader.toFixed(1)} none=${best.none.toFixed(2)}`);
    expect(best.none).toBeLessThan(best.reader);
  });
});
