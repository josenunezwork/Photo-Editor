import { rgbaToHex, srgbLuma709 } from '@/lib/color/color';

export interface PixelBuf { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface SoftenedTone { readonly id: string; readonly name: string; readonly from: string; readonly to: string; readonly angleDeg: number }
export interface ScreenshotAnalysis {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly trimRect: Rect;
  readonly hasEmptyRim: boolean;
  readonly chromeTone: 'light' | 'dark';
  readonly softenedOptions: readonly SoftenedTone[];
  /** Whether a pixel belongs to the empty rim. */
  readonly isRim: RimTest | null;
}
type RimTest = (data: ArrayLike<number>, at: number) => boolean;

const SCREEN_WIDTHS = new Set([
  360, 375, 390, 393, 412, 414, 428, 430, 640, 720, 768, 800, 820, 834, 900, 960, 1024, 1080, 1170, 1179,
  1200, 1280, 1290, 1366, 1440, 1512, 1536, 1600, 1680, 1728, 1920, 2048, 2224, 2360, 2560, 2880, 3024, 3456, 3840, 5120,
]);
const SCREEN_RATIOS = [16 / 9, 16 / 10, 3 / 2, 4 / 3, 5 / 4, 21 / 9, 9 / 16, 9 / 19.5, 9 / 20, 3 / 4, 2 / 3];

const diff3 = (d: Uint8Array, a: number, b: number) =>
  Math.max(Math.abs(d[a]! - d[b]!), Math.abs(d[a + 1]! - d[b + 1]!), Math.abs(d[a + 2]! - d[b + 2]!));
const rgbHex = (c: readonly [number, number, number]) => rgbaToHex({ r: c[0] / 255, g: c[1] / 255, b: c[2] / 255, a: 1 });
const soften = (c: readonly [number, number, number], to: readonly [number, number, number], mix: number): [number, number, number] => {
  const g = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  return [
    (g + (c[0] - g) * 0.55) * (1 - mix) + to[0] * mix,
    (g + (c[1] - g) * 0.55) * (1 - mix) + to[1] * mix,
    (g + (c[2] - g) * 0.55) * (1 - mix) + to[2] * mix,
  ];
};

function countStraightRuns(data: Uint8Array, outerEnd: number, innerEnd: number, minLen: number, atOf: (o: number, i: number) => number, stepBack: number, alongBack: number): number {
  let segs = 0;
  for (let o = 4; o < outerEnd - 4; o += 1) {
    let run = 0;
    for (let i = 4; i < innerEnd - 4; i += 1) {
      const at = atOf(o, i), prev = at - stepBack;
      if (diff3(data, at, prev) >= 10 && (i === 4 || Math.min(diff3(data, at, at - alongBack), diff3(data, prev, prev - alongBack)) <= 3)) {
        run += 1;
      } else { if (run >= minLen) segs += 1; run = 0; }
    }
    if (run >= minLen) segs += 1;
  }
  return segs;
}

/** Conservative screenshot detector ("be sure or say nothing"): natural and product photos stay false. */
export function looksLikeScreenshot(sample: PixelBuf, src: { readonly width: number; readonly height: number }): boolean {
  const { width: sw, height: sh } = src, { data, height: h, width: w } = sample;
  if (Math.min(sw, sh) < 240 || Math.max(sw, sh) < 360 || Math.max(sw / sh, sh / sw) > 4.5 || w < 48 || h < 48 || data.length < w * h * 4) return false;
  const matchesScreen = SCREEN_WIDTHS.has(sw) || SCREEN_WIDTHS.has(sh) || SCREEN_RATIOS.some((r) => Math.abs(sw / sh - r) <= 0.045);

  let flat = 0, exact = 0, pairs = 0, strong = 0, axis = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = (y * w + x) * 4;
      if (x + 1 < w) { const d = diff3(data, at, at + 4); pairs += 1; if (d <= 2) flat += 1; if (d === 0) exact += 1; }
      if (y + 1 < h) { const d = diff3(data, at, at + w * 4); pairs += 1; if (d <= 2) flat += 1; if (d === 0) exact += 1; }
      if (x > 2 && x < w - 3 && y > 2 && y < h - 3) {
        const gx = diff3(data, at - 4, at + 4), gy = diff3(data, at - w * 4, at + w * 4);
        if (gx >= 16 || gy >= 16) { strong += 1; if ((gx >= 16 && gy <= 4) || (gy >= 16 && gx <= 4)) axis += 1; }
      }
    }
  }
  let flatBlocks = 0, totalBlocks = 0;
  for (let by = 0; by + 8 <= h; by += 8) for (let bx = 0; bx + 8 <= w; bx += 8) {
    let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
    for (let dy = 0; dy < 8; dy += 2) for (let dx = 0; dx < 8; dx += 2) {
      const at = ((by + dy) * w + bx + dx) * 4, r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
      if (r < minR) minR = r; if (r > maxR) maxR = r; if (g < minG) minG = g; if (g > maxG) maxG = g; if (b < minB) minB = b; if (b > maxB) maxB = b;
    }
    totalBlocks += 1;
    if (maxR - minR <= 4 && maxG - minG <= 4 && maxB - minB <= 4) flatBlocks += 1;
  }
  const flatRatio = pairs ? flat / pairs : 0, exactRatio = pairs ? exact / pairs : 0;
  const blockRatio = totalBlocks ? flatBlocks / totalBlocks : 0, axisRatio = strong ? axis / strong : 0;
  if (flatRatio < 0.32 || blockRatio < 0.16) return false;
  const hSegs = countStraightRuns(data, h, w, Math.max(20, Math.round(w * 0.065)), (y, x) => (y * w + x) * 4, w * 4, 4);
  const vSegs = countStraightRuns(data, w, h, Math.max(18, Math.round(h * 0.065)), (x, y) => (y * w + x) * 4, 4, w * 4);
  const rowFlat = new Uint8Array(h), rowText = new Uint8Array(h), bins = new Uint16Array(64), span = Math.max(1, w - 8);
  for (let y = 4; y < h - 4; y += 1) {
    const row = y * w * 4;
    let rf = 0, bestBin = 0, bestCount = 0;
    bins.fill(0);
    for (let x = 4; x < w - 4; x += 1) {
      const at = row + x * 4, q = ((data[at]! >> 6) << 4) | ((data[at + 1]! >> 6) << 2) | (data[at + 2]! >> 6);
      if (x + 1 < w - 4 && diff3(data, at, at + 4) <= 3) rf += 1;
      const c = (bins[q]! += 1);
      if (c > bestCount) { bestCount = c; bestBin = q; }
    }
    if (rf / span >= 0.78) rowFlat[y] = 1;
    if (bestCount / span < 0.42) continue;
    let br = 0, bg = 0, bb = 0, bn = 0;
    for (let x = 4; x < w - 4; x += 2) {
      const at = row + x * 4;
      if ((((data[at]! >> 6) << 4) | ((data[at + 1]! >> 6) << 2) | (data[at + 2]! >> 6)) === bestBin) { br += data[at]!; bg += data[at + 1]!; bb += data[at + 2]!; bn += 1; }
    }
    if (!bn) continue;
    br /= bn; bg /= bn; bb /= bn;
    let inBg = true, trans = 0, lastInk = -999, cluster = 0, hasCluster = false;
    for (let x = 4; x < w - 4; x += 1) {
      const at = row + x * 4, nowBg = Math.max(Math.abs(data[at]! - br), Math.abs(data[at + 1]! - bg), Math.abs(data[at + 2]! - bb)) < 24;
      if (nowBg !== inBg) { trans += 1; if (!nowBg) { cluster = x - lastInk <= 14 ? cluster + 1 : 1; if (cluster >= 6) hasCluster = true; lastInk = x; } inBg = nowBg; }
    }
    if (hasCluster && trans >= 10 && rf / span >= 0.35) rowText[y] = 1;
  }
  let textBands = 0;
  for (let y = 4; y < h - 4; ) {
    if (!rowText[y]) { y += 1; continue; }
    const start = y;
    while (y < h - 4 && rowText[y]) y += 1;
    if (y - start >= 2 && y - start <= 24) {
      let above = false, below = false;
      for (let d = 1; d <= 4; d += 1) { if (start - d >= 0 && rowFlat[start - d]) above = true; if (y - 1 + d < h && rowFlat[y - 1 + d]) below = true; }
      if (above && below) textBands += 1;
    }
  }
  return (textBands >= 3 && hSegs + vSegs >= 2 && blockRatio >= 0.2)
    || (hSegs >= 4 && vSegs >= 3 && axisRatio >= 0.44 && blockRatio >= 0.24)
    || (textBands >= 6 && exactRatio >= 0.32 && blockRatio >= 0.28)
    || (matchesScreen && hSegs >= 3 && vSegs >= 2 && textBands >= 2 && exactRatio >= 0.25 && blockRatio >= 0.18);
}

/** Cuts away a uniform or transparent outer rim while keeping tall mobile viewports intact. */
export function detectEmptyRim(data: Uint8Array, w: number, h: number): { readonly rect: Rect; readonly trimmed: boolean; readonly isRim: RimTest | null } {
  const full: Rect = { x: 0, y: 0, w, h }, whole = { rect: full, trimmed: false, isRim: null };
  if (w < 64 || h < 64) return whole;
  const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => {
    const i = (y! * w + x!) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!] as const;
  });
  const transparent = corners.filter((c) => c[3] <= 8).length >= 3;
  const rim = transparent ? corners[0]! : corners.find((c) => corners.filter((o) => Math.abs(o[0] - c[0]) <= 6 && Math.abs(o[1] - c[1]) <= 6 && Math.abs(o[2] - c[2]) <= 6 && Math.abs(o[3] - c[3]) <= 8).length >= 3);
  if (!rim) return whole;
  const rimTest: RimTest = (from, at) => transparent ? from[at + 3]! <= 8 : Math.abs(from[at]! - rim[0]) <= 6 && Math.abs(from[at + 1]! - rim[1]) <= 6 && Math.abs(from[at + 2]! - rim[2]) <= 6 && Math.abs(from[at + 3]! - rim[3]) <= 10;
  const isRim = (at: number) => rimTest(data, at);
  const rowRim = (y: number) => { for (let x = 0; x < w; x += 1) if (!isRim((y * w + x) * 4)) return false; return true; };
  const colRim = (x: number, t: number, b: number) => { for (let y = t; y <= b; y += 1) if (!isRim((y * w + x) * 4)) return false; return true; };
  let top = 0, bottom = h - 1, left = 0, right = w - 1;
  while (top < h - 1 && rowRim(top)) top += 1;
  while (bottom > top && rowRim(bottom)) bottom -= 1;
  while (left < w - 1 && colRim(left, top, bottom)) left += 1;
  while (right > left && colRim(right, top, bottom)) right -= 1;
  const rawW = right - left + 1, rawH = bottom - top + 1;
  if (Math.max(top, left, h - 1 - bottom, w - 1 - right) < 4 || rawW < Math.max(64, w * 0.25) || rawH < Math.max(64, h * 0.25)) return whole;
  if (!transparent) {
    if (top < h * 0.1 && left < w * 0.1 && w - 1 - right < w * 0.1 && h - 1 - bottom > Math.max(top * 3, h * 0.18)) return whole;
    let hits = 0;
    for (let x = left; x <= right; x += 1) if (!isRim((top * w + x) * 4)) hits += 1;
    if (hits / Math.max(1, rawW) < 0.6) { const keep = Math.min(20, Math.round(Math.min(w, h) * 0.02)); top = Math.max(0, top - keep); left = Math.max(0, left - keep); bottom = Math.min(h - 1, bottom + keep); right = Math.min(w - 1, right + keep); }
  }
  const rect: Rect = { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
  return { rect, trimmed: left > 0 || top > 0 || rect.w < w || rect.h < h, isRim: rimTest };
}

/** The trim to the exact pixel: a small sample can be a few pixels off on a large screenshot. Reads one thin strip along each side. */
export async function tightenTrim(analysis: ScreenshotAnalysis, sampleEdge: number, read: (rect: Rect) => Promise<PixelBuf | null>): Promise<ScreenshotAnalysis> {
  const { hasEmptyRim, isRim, sourceHeight, sourceWidth, trimRect: t } = analysis;
  const reach = Math.ceil(Math.max(sourceWidth, sourceHeight) / Math.max(1, sampleEdge)) + 1;
  if (!hasEmptyRim || !isRim || reach <= 2) return analysis;
  /** Where the picture begins, looking inwards from outside; the edge stays where it is when the strip is all rim. */
  const edge = async (at: number, limit: number, across: boolean, inwards: 1 | -1): Promise<number> => {
    const from = Math.max(0, at - reach), to = Math.min(limit, at + reach);
    if (inwards === 1 ? at <= 0 : at >= limit) return at;
    const strip = await read(across ? { x: from, y: t.y, w: to - from, h: t.h } : { x: t.x, y: from, w: t.w, h: to - from });
    if (!strip) return at;
    const lines = to - from, along = across ? t.h : t.w;
    for (let step = 0; step < lines; step += 1) {
      const line = inwards === 1 ? step : lines - 1 - step;
      for (let i = 0; i < along; i += 1) {
        if (!isRim(strip.data, ((across ? i * strip.width + line : line * strip.width + i)) * 4)) return inwards === 1 ? from + line : from + line + 1;
      }
    }
    return at;
  };
  const left = await edge(t.x, sourceWidth, true, 1), right = await edge(t.x + t.w, sourceWidth, true, -1);
  const top = await edge(t.y, sourceHeight, false, 1), bottom = await edge(t.y + t.h, sourceHeight, false, -1);
  return right - left < 16 || bottom - top < 16 ? analysis : { ...analysis, trimRect: { x: left, y: top, w: right - left, h: bottom - top } };
}

/** Measures empty rim, chrome tone, and calm softened studio tones from a GPU sample. */
export function analyzeScreenshot(sample: PixelBuf, src: { readonly width: number; readonly height: number }): ScreenshotAnalysis {
  const { data, height: h, width: w } = sample, rim = detectEmptyRim(data, w, h);
  const sx = src.width / Math.max(1, w), sy = src.height / Math.max(1, h);
  const trimRect: Rect = rim.trimmed
    ? { x: Math.round(rim.rect.x * sx), y: Math.round(rim.rect.y * sy), w: Math.min(src.width, Math.max(16, Math.round(rim.rect.w * sx))), h: Math.min(src.height, Math.max(16, Math.round(rim.rect.h * sy))) }
    : { x: 0, y: 0, w: src.width, h: src.height };

  const t = rim.rect, topBand = Math.max(4, Math.min(36, Math.round(t.h * 0.08)));
  const stepX = Math.max(1, Math.floor(t.w / 48)), stepY = Math.max(1, Math.floor(t.h / 48));
  let sumR = 0, sumG = 0, sumB = 0, sumN = 0, topLuma = 0, topN = 0, bestScore = 0;
  let accent: [number, number, number] | null = null;
  for (let y = t.y; y < t.y + t.h; y += stepY) for (let x = t.x; x < t.x + t.w; x += stepX) {
    const at = (y * w + x) * 4;
    if (data[at + 3]! < 128) continue;
    const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
    sumR += r; sumG += g; sumB += b; sumN += 1;
    if (y < t.y + topBand) { topLuma += srgbLuma709(r, g, b); topN += 1; }
    const maxC = Math.max(r, g, b), minC = Math.min(r, g, b), sat = maxC ? (maxC - minC) / maxC : 0, lum = (maxC + minC) / 510;
    if (sat > 0.18 && lum > 0.18 && lum < 0.85) { const s = sat * (1 - Math.abs(lum - 0.52) * 1.4); if (s > bestScore) { bestScore = s; accent = [r, g, b]; } }
  }
  const avg: [number, number, number] = sumN ? [sumR / sumN, sumG / sumN, sumB / sumN] : [236, 236, 236];
  const chromeTone: 'light' | 'dark' = (topN ? topLuma / topN : srgbLuma709(avg[0], avg[1], avg[2])) < 122 ? 'dark' : 'light';
  const ac = accent ?? avg;
  const softenedOptions: SoftenedTone[] = [
    { id: 'own', name: 'Softened', angleDeg: 135, from: rgbHex(soften(ac, chromeTone === 'dark' ? [226, 226, 226] : [240, 240, 240], 0.73)), to: rgbHex(soften(avg, chromeTone === 'dark' ? [190, 190, 190] : [212, 212, 212], 0.76)) },
    { id: 'warm', name: 'Warm Stone', angleDeg: 135, from: rgbHex(soften(ac, [244, 239, 232], 0.84)), to: rgbHex(soften(avg, [220, 213, 204], 0.84)) },
    { id: 'dark', name: 'Graphite', angleDeg: 145, from: rgbHex(soften(ac, [54, 54, 54], 0.82)), to: rgbHex(soften(avg, [26, 26, 26], 0.88)) },
  ];
  return { sourceWidth: src.width, sourceHeight: src.height, trimRect, hasEmptyRim: rim.trimmed, chromeTone, softenedOptions, isRim: rim.isRim };
}
