import { createHash } from 'node:crypto';
import encodeJpeg from 'jpeg-js/lib/encoder.js';
import { describe, expect, it } from 'vitest';
import {
  annotateRecordedRasterV1,
  downscaleRecordedRasterV1,
  recordedAnnotationCropV1,
  renderRecordedAnnotatedImageV1,
  type RecordedRasterV1,
  type RecordedTraceV1,
} from './recordedAnnotatedImage';
import { syntheticRecordingSteps } from './recordedCompileTestRecording';

/** A generated 8-bit RGBA raster: gradient backdrop, a "product" rectangle, a disc, and seeded grain. No photos. */
function syntheticRaster(width: number, height: number, seed: number, grain = 10): RecordedRasterV1 {
  const data = new Uint8ClampedArray(width * height * 4);
  let state = seed >>> 0;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const u = x / width, v = y / height;
      let r = 200 + 40 * v, g = 205 + 30 * u, b = 215 - 20 * v;
      if (u > 0.3 && u < 0.7 && v > 0.2 && v < 0.75) { r = 160 + 60 * u * (seed % 3); g = 60 + 80 * v; b = 50 + 30 * seed; }
      if (Math.hypot(u - 0.5, v - 0.3) < 0.06) { r = 30; g = 90; b = 200; }
      const n = (random() - 0.5) * grain;
      data[at] = r + n; data[at + 1] = g + n; data[at + 2] = b + n; data[at + 3] = 255;
    }
  }
  return { width, height, data };
}

const sha = (bytes: ArrayLike<number>) => createHash('sha256').update(Uint8Array.from(bytes)).digest('hex');
const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });

const TRACES: RecordedTraceV1[] = [
  { stepId: 'brighten', kind: 'selection', box: box(0.3, 0.2, 0.7, 0.75) },
  { stepId: 'sale-text', kind: 'text', box: box(0.38, 0.79, 0.62, 0.86) },
  { stepId: 'paint', kind: 'stroke', box: box(0.4, 0.4, 0.6, 0.5), points: [[0.4, 0.45], [0.45, 0.4], [0.5, 0.5], [0.6, 0.42]] },
  { stepId: 'mark', kind: 'move', from: box(0.05, 0.05, 0.15, 0.1), to: box(0.85, 0.9, 0.96, 0.96) },
];

describe('the one annotated image (decision 13)', () => {
  const raster = syntheticRaster(800, 600, 1);

  it('draws on a copy: the source raster is unchanged', async () => {
    const before = sha(raster.data);
    const image = await renderRecordedAnnotatedImageV1(raster, syntheticRecordingSteps(), TRACES, { encoder: encodeJpeg });
    expect(image).not.toBeNull();
    expect(sha(raster.data)).toBe(before);
  });

  it('is exactly one JPEG at q70 under 60 KB, long edge ≤ 512, with a text legend and a stable pixel digest', async () => {
    const a = (await renderRecordedAnnotatedImageV1(raster, syntheticRecordingSteps(), TRACES, { encoder: encodeJpeg }))!;
    const b = (await renderRecordedAnnotatedImageV1(raster, syntheticRecordingSteps(), TRACES, { encoder: encodeJpeg }))!;
    expect([a.jpeg[0], a.jpeg[1]]).toEqual([0xff, 0xd8]);
    expect(a.quality).toBe(70);
    expect(a.jpeg.length).toBeLessThanOrEqual(60 * 1024);
    expect(Math.max(a.width, a.height)).toBeLessThanOrEqual(512);
    expect(a.pixelDigest).toMatch(/^[0-9a-f]{64}$/u);
    expect(b.pixelDigest).toBe(a.pixelDigest);
    expect(a.legendText).toContain('1=s1 selection');
    expect(a.legendText).toContain('3=s3 text');
    expect(a.legendText).toContain('8=s8 move');
    expect(a.legend.map((entry) => entry.marker)).toEqual([1, 3, 6, 8]);
  });

  it('draws the overlay colours and markers on the pixels', () => {
    const annotated = annotateRecordedRasterV1(raster, syntheticRecordingSteps(), TRACES)!;
    const colours = new Set<string>();
    for (let at = 0; at < annotated.pixels.length; at += 4) colours.add(`${annotated.pixels[at]},${annotated.pixels[at + 1]},${annotated.pixels[at + 2]}`);
    for (const colour of ['0,229,255', '255,0,200', '0,230,64', '255,255,255', '16,16,16', '0,0,0']) expect(colours.has(colour)).toBe(true);
  });

  it('crops to the worked union + 10%, never under 35% of the short edge', () => {
    const tiny = recordedAnnotationCropV1(4000, 3000, box(0.5, 0.5, 0.51, 0.51));
    expect(tiny.x1 - tiny.x0).toBeGreaterThanOrEqual(1050);
    expect(tiny.y1 - tiny.y0).toBeGreaterThanOrEqual(1050);
    const wide = recordedAnnotationCropV1(4000, 3000, box(0.2, 0.2, 0.8, 0.8));
    expect(wide).toEqual({ x0: 560, y0: 420, x1: 3440, y1: 2580 });
    const edge = recordedAnnotationCropV1(4000, 3000, box(0.95, 0.95, 1, 1));
    expect(edge.x1).toBeLessThanOrEqual(4000);
    expect(edge.y1).toBeLessThanOrEqual(3000);
  });

  it('uses 768 px only when the worked area is small and its marks would fall under 24 px at 512', () => {
    const big = syntheticRaster(4000, 3000, 2, 0);
    const small = annotateRecordedRasterV1(big, syntheticRecordingSteps(), [{ stepId: 'brighten', kind: 'region', box: box(0.1, 0.1, 0.105, 0.106) }])!;
    expect(Math.max(small.width, small.height)).toBe(768);
    const normal = annotateRecordedRasterV1(big, syntheticRecordingSteps(), [{ stepId: 'brighten', kind: 'selection', box: box(0.3, 0.2, 0.7, 0.75) }])!;
    expect(Math.max(normal.width, normal.height)).toBe(512);
  });

  it('falls back to text only (null) when nothing is marked or even q50 is over the cap', async () => {
    expect(await renderRecordedAnnotatedImageV1(raster, syntheticRecordingSteps(), [], { encoder: encodeJpeg })).toBeNull();
    expect(await renderRecordedAnnotatedImageV1(raster, syntheticRecordingSteps(), [{ ...TRACES[0]!, stepId: 'not-a-step' }], { encoder: encodeJpeg })).toBeNull();
    const qualities: number[] = [];
    const tight = await renderRecordedAnnotatedImageV1(raster, syntheticRecordingSteps(), TRACES, {
      encoder: (image, quality) => { qualities.push(quality); return encodeJpeg(image, quality); },
      maxBytes: 500,
    });
    expect(tight).toBeNull();
    expect(qualities).toEqual([70, 60, 50]);
  });
});

/**
 * Options A–F of the plan's token table on three generated 4000×3000 rasters. Run by hand:
 * REC_COMPILE_MEASURE=1 npx vitest run src/lib/automation/recorded/recordedAnnotatedImage.test.ts
 */
describe.skipIf(process.env.REC_COMPILE_MEASURE !== '1')('measure options A–F', () => {
  it('prints bytes and estimated tokens', async () => {
    const claude = (w: number, h: number) => Math.round((w * h) / 750);
    const gemini = (w: number, h: number) => 258 * Math.ceil(w / 384) * Math.ceil(h / 384);
    const full = { x0: 0, y0: 0, x1: 4000, y1: 3000 };
    const rows: string[] = [];
    for (const seed of [1, 2, 3]) {
      const raster = syntheticRaster(4000, 3000, seed);
      const jpeg = (pixels: { width: number; height: number; pixels: Uint8Array }) => encodeJpeg({ width: pixels.width, height: pixels.height, data: pixels.pixels }, 70).data.length;
      const frame = downscaleRecordedRasterV1(raster, full, 1024);
      const frameBytes = jpeg(frame);
      const crop = recordedAnnotationCropV1(4000, 3000, box(0.3, 0.2, 0.7, 0.86));
      const plain = downscaleRecordedRasterV1(raster, crop, 384);
      const d = (await renderRecordedAnnotatedImageV1(raster, syntheticRecordingSteps(), TRACES, { encoder: encodeJpeg }))!;
      const e = (await renderRecordedAnnotatedImageV1(raster, syntheticRecordingSteps(), [{ stepId: 'brighten', kind: 'selection', box: box(0.45, 0.25, 0.455, 0.256) }], { encoder: encodeJpeg }))!;
      rows.push(`seed ${seed}: A 8x${frame.width}x${frame.height} ${8 * frameBytes} B ${2 * frameBytes} (claude ${2 * claude(frame.width, frame.height)} gemini ${2 * gemini(frame.width, frame.height)}) A-tokens ${8 * claude(frame.width, frame.height)}/${8 * gemini(frame.width, frame.height)}`
        + ` C 2x${plain.width}x${plain.height} ${2 * jpeg(plain)} (${2 * claude(plain.width, plain.height)}/${2 * gemini(plain.width, plain.height)})`
        + ` D ${d.width}x${d.height} q${d.quality} ${d.jpeg.length} (${claude(d.width, d.height)}/${gemini(d.width, d.height)})`
        + ` E ${e.width}x${e.height} q${e.quality} ${e.jpeg.length} (${claude(e.width, e.height)}/${gemini(e.width, e.height)})`);
    }
    console.info('[rec-compile measure]\n' + rows.join('\n'));
    expect(rows).toHaveLength(3);
  }, 120_000);
});
