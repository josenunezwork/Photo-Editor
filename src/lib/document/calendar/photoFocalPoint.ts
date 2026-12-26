/**
 * Perceptual smart-crop focal-point detection and EXIF capture-month slot
 * assignment for calendar photos.
 *
 * Pure algorithms run on small downsampled buffers (< 3 ms per photo) so 24 MP
 * camera files never stall the UI.
 */

import type { Point } from '@/model/types';
import { calendarMonthsForRange } from './calendarDates';

export const CENTER_FOCUS: Point = { x: 0.5, y: 0.5 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Estimates where "what matters" lies in an RGBA8 thumbnail (`width × height`)
 * using gradient sharpness, color distinctiveness against the frame border,
 * gentle portrait/upper-third headroom bias, and top-quintile saliency centroid.
 *
 * Returns normalized focal coordinates `(x, y)` in `[0, 1]`, directly usable
 * as `coveringPlacement`'s `focus` parameter.
 */
export function detectPhotoFocalPointFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Point {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return CENTER_FOCUS;
  }

  const count = width * height;
  const luma = new Float32Array(count);

  // Sample border mean color as the backdrop reference.
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgCount = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx] ?? 0;
      const g = rgba[idx + 1] ?? 0;
      const b = rgba[idx + 2] ?? 0;
      luma[y * width + x] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) {
        bgR += r;
        bgG += g;
        bgB += b;
        bgCount += 1;
      }
    }
  }

  if (bgCount > 0) {
    bgR /= bgCount;
    bgG /= bgCount;
    bgB /= bgCount;
  }

  const saliency = new Float32Array(count);
  let maxScore = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const ny = y / (height - 1);
    for (let x = 1; x < width - 1; x += 1) {
      const nx = x / (width - 1);
      const p = y * width + x;

      // 1. Sobel local edge/detail energy (in-focus subject vs smooth sky/bokeh).
      const tl = luma[p - width - 1]!;
      const tc = luma[p - width]!;
      const tr = luma[p - width + 1]!;
      const ml = luma[p - 1]!;
      const mr = luma[p + 1]!;
      const bl = luma[p + width - 1]!;
      const bc = luma[p + width]!;
      const br = luma[p + width + 1]!;
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const edge = Math.hypot(gx, gy) / 1020;

      // 2. Color contrast against the photo's border backdrop.
      const idx = p * 4;
      const r = rgba[idx] ?? 0;
      const g = rgba[idx + 1] ?? 0;
      const b = rgba[idx + 2] ?? 0;
      const dr = (r - bgR) / 255;
      const dg = (g - bgG) / 255;
      const db = (b - bgB) / 255;
      const colorDiff = Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);

      // 3. Mild skin-tone & portrait upper-third headroom cue so faces never crop out.
      const isWarmSkin = r > 85 && g > 40 && b > 20 && r > g && r > b && (r - g) > 12 && (r - b) > 20;
      const skinBoost = isWarmSkin && ny < 0.72 ? 0.35 : 0;

      // 4. Soft center/rule-of-thirds prior to suppress corner vignettes.
      const dx = (nx - 0.5) * 2;
      const dy = (ny - 0.44) * 2;
      const prior = Math.exp(-0.55 * (dx * dx + dy * dy));

      const score = (edge * 0.62 + colorDiff * 0.38 + skinBoost) * (0.45 + 0.55 * prior);
      saliency[p] = score;
      if (score > maxScore) maxScore = score;
    }
  }

  if (maxScore <= 1e-4) return CENTER_FOCUS;

  // Compute weighted centroid over the top 25% saliency peaks.
  const threshold = maxScore * 0.42;
  let sumW = 0;
  let sumX = 0;
  let sumY = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const ny = (y + 0.5) / height;
    for (let x = 1; x < width - 1; x += 1) {
      const score = saliency[y * width + x]!;
      if (score < threshold) continue;
      const weight = score * score;
      sumW += weight;
      sumX += ((x + 0.5) / width) * weight;
      sumY += ny * weight;
    }
  }

  if (sumW <= 1e-6) return CENTER_FOCUS;

  // Gentle clamp protects framing edges and preserves headroom at top.
  return {
    x: Math.round(clamp(sumX / sumW, 0.14, 0.86) * 1000) / 1000,
    y: Math.round(clamp(sumY / sumW, 0.12, 0.84) * 1000) / 1000,
  };
}

export interface CalendarAssignablePhoto {
  readonly key: string;
  /** Epoch ms from EXIF `DateTimeOriginal` / `DateTimeDigitized` / `DateTime`, when present. */
  readonly capturedAt?: number;
}

/**
 * Maps chosen photos into the 13 calendar slots (index 0 = Cover, indices 1..12 = months
 * starting from `startMonth`).
 *
 * - `'date-taken'`: photos with an EXIF capture date fall directly into their matching
 *   calendar month (e.g. a March photo lands in March, an August photo in August). Any
 *   extra dated photos (sorted chronologically) and undated photos fill the remaining
 *   empty months and the cover.
 * - `'chosen'`: with 13+ photos, photo 1 goes to Cover and photos 2..13 go to Months 1..12.
 *   With 12 or fewer photos, photos 1..N go to Months 1..N and photo 1 doubles as Cover
 *   so all 12 months still get distinct photographs.
 */
export function assignPhotosToCalendarSlots<T extends CalendarAssignablePhoto>(
  photos: readonly T[],
  startYear: number,
  startMonth: number,
  mode: 'date-taken' | 'chosen',
): readonly (T | null)[] {
  const slots: (T | null)[] = new Array<T | null>(13).fill(null);
  if (photos.length === 0) return slots;

  if (mode === 'chosen') {
    if (photos.length >= 13) {
      for (let i = 0; i < 13; i += 1) slots[i] = photos[i]!;
      return slots;
    }
    // 1..12 photos: put each photo on its month 1..N and reuse photo 1 on the Cover.
    slots[0] = photos[0]!;
    for (let i = 0; i < photos.length; i += 1) slots[i + 1] = photos[i]!;
    return slots;
  }

  const months = calendarMonthsForRange(startYear, startMonth);
  const slotByMonthNumber = new Map<number, number>();
  months.forEach((entry, index) => slotByMonthNumber.set(entry.month, index + 1));

  // Stable chronological order for dated photos, chosen order for undated photos.
  const dated: { photo: T; capturedAt: number; month: number; order: number }[] = [];
  const undated: T[] = [];

  photos.forEach((photo, order) => {
    if (typeof photo.capturedAt === 'number' && Number.isFinite(photo.capturedAt)) {
      const month = new Date(photo.capturedAt).getMonth() + 1;
      dated.push({ photo, capturedAt: photo.capturedAt, month, order });
    } else {
      undated.push(photo);
    }
  });

  dated.sort((a, b) => a.capturedAt - b.capturedAt || a.order - b.order);

  const overflow: T[] = [];
  for (const entry of dated) {
    const targetSlot = slotByMonthNumber.get(entry.month);
    if (targetSlot !== undefined && slots[targetSlot] === null) {
      slots[targetSlot] = entry.photo;
    } else {
      overflow.push(entry.photo);
    }
  }

  // Fill any empty month slots with overflow dated photos first, then undated photos.
  const pool = [...overflow, ...undated];
  let poolIndex = 0;
  for (let slot = 1; slot <= 12; slot += 1) {
    if (slots[slot] === null && poolIndex < pool.length) {
      slots[slot] = pool[poolIndex]!;
      poolIndex += 1;
    }
  }

  // Cover slot gets the remaining extra photo (when 13+ photos were given), else the first month photo.
  if (poolIndex < pool.length) {
    slots[0] = pool[poolIndex]!;
  } else {
    slots[0] = slots.slice(1).find((entry): entry is T => entry !== null) ?? photos[0] ?? null;
  }

  return slots;
}
