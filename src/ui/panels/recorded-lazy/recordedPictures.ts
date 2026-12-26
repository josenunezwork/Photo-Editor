/**
 * The pixels of the pictures, such as a logo, that a person puts on the photo while recording. They are read when each
 * one is put there, because the photo may be closed by the time the recording stops, and saved with the automation.
 */

import type { Rgba8Pixels } from '@/lib/export/pngWriter';
import { layerContentSourceBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { layerSourceSize, type Layer } from '@/model/Layer';

import type { RecordedPictureOfV1 } from './recordedHandWork';

export type ReadLayerPixelsV1 = (layer: Layer) => Rgba8Pixels | null;

/** The longest side a picture is kept at until the recording stops. */
const LONGEST_KEPT = 1600;
/** A picture shown small is still kept this large, for photos far larger than the recorded one. */
const LEAST_KEPT = 320;
/** How much larger than it was shown a picture is saved, the best first that is small enough. */
const SHARPNESS = [2, 1.5, 1.2, 1];

interface Kept {
  /** The part of the layer that holds the picture, in its source pixels. */
  readonly box: ContentBox;
  pixels: Rgba8Pixels;
  saved?: Readonly<{ key: string; png: string | null }>;
}

const loadTools = async () => {
  const [{ resampleFramingRgba }, { encodeRgba8Png }] = await Promise.all([import('@/lib/marketplace/resample'), import('@/lib/export/pngWriter')]);
  const shrunk = (pixels: Rgba8Pixels, share: number): Rgba8Pixels => {
    const canvas = { width: Math.max(1, Math.round(pixels.width * share)), height: Math.max(1, Math.round(pixels.height * share)) };
    if (canvas.width >= pixels.width || canvas.height >= pixels.height) return pixels;
    const scale = Math.max(canvas.width / pixels.width, canvas.height / pixels.height);
    const translateX = (canvas.width - pixels.width * scale) / 2, translateY = (canvas.height - pixels.height * scale) / 2;
    return { ...canvas, data: resampleFramingRgba({ ...pixels, data: new Uint8Array(pixels.data) }, { scale, translateX, translateY, canvas, mode: 'centre',
      placedBox: { left: 0, top: 0, right: canvas.width, bottom: canvas.height } }) };
  };
  return { shrunk, encodeRgba8Png };
};

function base64Of(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

function cut({ data, width }: Rgba8Pixels, { h, w, x, y }: ContentBox): Rgba8Pixels {
  const out = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) out.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
  return { width: w, height: h, data: out };
}

/** A layer whose pixels a crop cut off, or that was given another picture, is kept beside what it was before. */
const keyOf = (layer: Layer): string => JSON.stringify([layer.id, layerSourceSize(layer), layer.vector ?? null]);

export class RecordedPicturesV1 {
  private readonly kept = new Map<string, Kept>();
  private tools: Awaited<ReturnType<typeof loadTools>> | null = null;
  private loading: Promise<void> | null = null;

  /** Reads the picture on this layer unless it is known; `again` when it may have been painted on since. */
  keep(layer: Layer, read: ReadLayerPixelsV1, again = false): void {
    const source = layerSourceSize(layer), key = keyOf(layer);
    if (!again && this.kept.has(key)) return;
    let pixels: Rgba8Pixels | null = null;
    try { pixels = read(layer); } catch { /* Not on the graphics card: what was kept before stays. */ }
    if (!pixels || pixels.width !== source.w || pixels.height !== source.h) return;
    const box = layerContentSourceBox(layer) ?? { x: 0, y: 0, ...source }, kept: Kept = { box, pixels: cut(pixels, box) };
    this.kept.set(key, kept);
    this.loading ??= loadTools().then((tools) => { this.tools = tools; });
    void this.loading.then(() => { kept.pixels = this.tools!.shrunk(kept.pixels, LONGEST_KEPT / Math.max(kept.pixels.width, kept.pixels.height)); }, () => undefined);
  }

  /** Settles once what was kept can be saved. */
  ready(): Promise<void> {
    return this.loading ?? Promise.resolve();
  }

  readonly of: RecordedPictureOfV1 = (layer) => {
    const kept = this.kept.get(keyOf(layer));
    if (!kept) return null;
    return { box: kept.box, png: (shown, maxChars) => {
      const key = [shown.width.toFixed(1), shown.height.toFixed(1), maxChars].join();
      if (kept.saved?.key !== key && this.tools) kept.saved = { key, png: this.saved(kept.pixels, shown, maxChars) };
      return kept.saved?.key === key ? kept.saved.png : null;
    } };
  };

  private saved(pixels: Rgba8Pixels, shown: Readonly<{ width: number; height: number }>, maxChars: number): string | null {
    const { encodeRgba8Png, shrunk } = this.tools!, need = Math.max(shown.width / pixels.width, shown.height / pixels.height);
    const shares = SHARPNESS.map((times, index) => Math.min(1, Math.max(times * need, index === 0 ? LEAST_KEPT / Math.max(pixels.width, pixels.height) : 0)));
    for (const share of new Set(shares)) {
      const png = encodeRgba8Png(shrunk(pixels, share), { level: 9 });
      if (Math.ceil(png.length / 3) * 4 <= maxChars) return base64Of(png);
    }
    return null;
  }
}
