/**
 * How consistent a whole-set draft is: each draft thumbnail is measured on this
 * device (where its product sits on a plain backdrop, and how light it is), and
 * drafts far from the rest of the set are reported. The result is information
 * only; nothing here changes a draft.
 *
 * Size outliers come from the same robust spread the command-line set check
 * uses (`summarizeSet`), so the screen and the catalogue pipeline agree on what
 * "too small for this set" means.
 */
import { median } from '@/lib/marketplace/color';
import { SET_MAD_K, summarizeSet, type SetSummaryItem } from '@/lib/marketplace/setSummary';

export interface DraftProductMeasure {
  /** Longer side of the product box as a share of the frame along that side (as the set checker measures it). */
  readonly fillLongest: number;
  readonly centreX: number;
  readonly centreY: number;
  /** Bottom of the product as a share of the frame height. */
  readonly groundline: number;
}

export interface DraftMeasure {
  readonly plainBackdrop: boolean;
  /** Null when no product stands apart from a plain backdrop, or the backdrop is a scene. */
  readonly product: DraftProductMeasure | null;
  /** CIE L* (0–100): of the product when there is one, otherwise of the whole frame. */
  readonly lightness: number;
  readonly lightnessOf: 'product' | 'frame';
}

export type DraftBadgeKind = 'smaller' | 'larger' | 'darker' | 'brighter';

export interface DraftBadge {
  readonly kind: DraftBadgeKind;
  readonly value: number;
  /** The set's median for the same measure. */
  readonly setValue: number;
}

export interface DraftSetComparison {
  readonly badges: ReadonlyMap<string, readonly DraftBadge[]>;
  /** Drafts whose product size entered the comparison. */
  readonly sizeCompared: number;
  /** Measured drafts left out of the size comparison (no plain backdrop or no clear product). */
  readonly sizeSkipped: number;
  readonly lightnessCompared: number;
}

/** At most this many pixels are read from one thumbnail. */
const SAMPLE_BUDGET = 160_000;
const OPAQUE_ALPHA = 128;
/** Border pixels this close (largest channel difference) to the backdrop colour count as backdrop. */
const BACKDROP_TOLERANCE = 16;
/** Share of the border that must match for the backdrop to be plain. */
const PLAIN_BORDER_SHARE = 0.9;
/** A product pixel differs from the backdrop by more than this on some channel; soft shadows mostly stay below it. */
const PRODUCT_DELTA = 28;
const MIN_PRODUCT_SHARE = 0.002;
/** A box covering nearly the whole frame is a scene or a crop, not a product placed on a backdrop. */
const MAX_PRODUCT_BOX_SHARE = 0.98;
const MIN_COMPARED = 3;
/**
 * Smallest spread the comparison assumes, so a near-identical set does not flag
 * differences nobody would see: with three spreads to cross, a product must be
 * about 9% of the frame off the set, or a draft about 9 L* off.
 */
const SIZE_MAD_FLOOR = 0.03;
const LIGHTNESS_MAD_FLOOR = 3;

const SRGB_TO_LINEAR = (() => {
  const table = new Float64Array(256);
  for (let code = 0; code < 256; code += 1) {
    const v = code / 255;
    table[code] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
  return table;
})();

function lightnessOfLinear(y: number): number {
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y;
}

function medianLightness(values: number[]): number {
  return values.length === 0 ? 0 : lightnessOfLinear(median(values));
}

export function measureDraftPixels(rgba: ArrayLike<number>, width: number, height: number): DraftMeasure {
  const n = width * height;
  const step = Math.max(1, Math.ceil(Math.sqrt(n / SAMPLE_BUDGET)));
  const ring = Math.max(1, Math.round(Math.min(width, height) * 0.02));

  // Backdrop: the border's median colour, or transparency when most of the border is clear.
  const border: number[][] = [[], [], []];
  let borderTotal = 0, borderClear = 0;
  for (let y = 0; y < height; y += 1) {
    const edgeRow = y < ring || y >= height - ring;
    for (let x = 0; x < width; x += 1) {
      // Inside rows only their left and right bands belong to the border.
      if (!edgeRow && x === ring) x = Math.max(ring, width - ring);
      const p = (y * width + x) * 4;
      borderTotal += 1;
      if (rgba[p + 3]! < OPAQUE_ALPHA) { borderClear += 1; continue; }
      border[0]!.push(rgba[p]!); border[1]!.push(rgba[p + 1]!); border[2]!.push(rgba[p + 2]!);
    }
  }
  const clearBackdrop = borderTotal > 0 && borderClear / borderTotal >= PLAIN_BORDER_SHARE;
  const backdrop = [median(border[0]!), median(border[1]!), median(border[2]!)] as const;
  let borderMatches = borderClear;
  for (let i = 0; i < border[0]!.length; i += 1) {
    const d = Math.max(Math.abs(border[0]![i]! - backdrop[0]), Math.abs(border[1]![i]! - backdrop[1]), Math.abs(border[2]![i]! - backdrop[2]));
    if (d <= BACKDROP_TOLERANCE) borderMatches += 1;
  }
  const plainBackdrop = borderTotal > 0 && borderMatches / borderTotal >= PLAIN_BORDER_SHARE;

  const frameLumas: number[] = [];
  const productLumas: number[] = [];
  let minX = width, minY = height, maxX = -1, maxY = -1, productSamples = 0, samples = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const p = (y * width + x) * 4;
      const alpha = rgba[p + 3]!;
      if (alpha < OPAQUE_ALPHA) continue;
      samples += 1;
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      const luma = 0.2126 * SRGB_TO_LINEAR[r]! + 0.7152 * SRGB_TO_LINEAR[g]! + 0.0722 * SRGB_TO_LINEAR[b]!;
      frameLumas.push(luma);
      if (!plainBackdrop) continue;
      const isProduct = clearBackdrop
        || Math.max(Math.abs(r - backdrop[0]), Math.abs(g - backdrop[1]), Math.abs(b - backdrop[2])) > PRODUCT_DELTA;
      if (!isProduct) continue;
      productSamples += 1;
      productLumas.push(luma);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const sampledWidth = Math.ceil(width / step), sampledHeight = Math.ceil(height / step);
  const boxWidth = maxX >= minX ? Math.min(width, maxX - minX + step) : 0;
  const boxHeight = maxY >= minY ? Math.min(height, maxY - minY + step) : 0;
  const hasProduct = plainBackdrop
    && productSamples >= Math.max(1, MIN_PRODUCT_SHARE * sampledWidth * sampledHeight)
    && boxWidth * boxHeight < MAX_PRODUCT_BOX_SHARE * n;
  if (!hasProduct || samples === 0) {
    return { plainBackdrop, product: null, lightness: medianLightness(frameLumas), lightnessOf: 'frame' };
  }
  return {
    plainBackdrop,
    product: {
      fillLongest: Math.max(boxWidth / width, boxHeight / height),
      centreX: (minX + boxWidth / 2) / width - 0.5,
      centreY: (minY + boxHeight / 2) / height - 0.5,
      groundline: (minY + boxHeight) / height,
    },
    lightness: medianLightness(productLumas),
    lightnessOf: 'product',
  };
}

function lightnessOutliers(entries: readonly { tileId: string; lightness: number }[], add: (tileId: string, badge: DraftBadge) => void): void {
  if (entries.length < MIN_COMPARED) return;
  const values = entries.map(entry => entry.lightness);
  const middle = median(values);
  const scale = Math.max(median(values.map(value => Math.abs(value - middle))), LIGHTNESS_MAD_FLOOR);
  for (const entry of entries) {
    if (Math.abs(entry.lightness - middle) / scale <= SET_MAD_K) continue;
    add(entry.tileId, { kind: entry.lightness < middle ? 'darker' : 'brighter', value: entry.lightness, setValue: middle });
  }
}

export function compareDraftSet(entries: readonly { readonly tileId: string; readonly measure: DraftMeasure }[]): DraftSetComparison {
  const badges = new Map<string, DraftBadge[]>();
  const add = (tileId: string, badge: DraftBadge) => {
    const list = badges.get(tileId);
    if (list) list.push(badge); else badges.set(tileId, [badge]);
  };

  const sized = entries.filter(entry => entry.measure.product !== null);
  const sizeCompared = sized.length >= MIN_COMPARED ? sized.length : 0;
  if (sizeCompared > 0) {
    const items: SetSummaryItem[] = sized.map(entry => ({
      stem: entry.tileId,
      presetHash: '',
      metrics: {
        fillLongest: entry.measure.product!.fillLongest,
        centreOffset: { x: entry.measure.product!.centreX, y: entry.measure.product!.centreY },
        groundline: entry.measure.product!.groundline,
        bgExact255Fraction: 1,
      },
    }));
    const summary = summarizeSet(items, { madFloor: SIZE_MAD_FLOOR });
    for (const outlier of summary.outliers) {
      if (outlier.metric !== 'fillLongest') continue;
      add(outlier.stem, {
        kind: outlier.value < summary.fillLongest.median ? 'smaller' : 'larger',
        value: outlier.value,
        setValue: summary.fillLongest.median,
      });
    }
  }

  // Product lightness and whole-scene lightness are different measures, so each is compared only with its own kind.
  const productLight = entries.filter(entry => entry.measure.lightnessOf === 'product');
  const frameLight = entries.filter(entry => entry.measure.lightnessOf === 'frame');
  lightnessOutliers(productLight.map(entry => ({ tileId: entry.tileId, lightness: entry.measure.lightness })), add);
  lightnessOutliers(frameLight.map(entry => ({ tileId: entry.tileId, lightness: entry.measure.lightness })), add);

  return {
    badges,
    sizeCompared,
    sizeSkipped: sizeCompared > 0 ? entries.length - sizeCompared : 0,
    lightnessCompared: (productLight.length >= MIN_COMPARED ? productLight.length : 0) + (frameLight.length >= MIN_COMPARED ? frameLight.length : 0),
  };
}

/** Reads a draft thumbnail's pixels on this device; null where the browser cannot decode or read them back. */
export async function measureDraftUrl(url: string): Promise<DraftMeasure | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    const width = image.naturalWidth, height = image.naturalHeight;
    if (width <= 0 || height <= 0) return null;
    const bitmap = await createImageBitmap(image);
    try {
      const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
      const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0);
      return measureDraftPixels(ctx.getImageData(0, 0, width, height).data, width, height);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}
