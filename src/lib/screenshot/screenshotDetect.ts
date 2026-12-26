import { rgbaToHex, srgbLuma709 } from '@/lib/color/color';

import type {
  DetectedUiBox,
  ScreenshotAnalysis,
  ScreenshotDetection,
  ScreenshotPixelBuffer,
  ScreenshotRect,
  SoftenedBackdropOption,
} from './screenshotTypes';

/**
 * Pure screenshot detector, empty-rim trimmer, softened-palette extractor,
 * and UI control/field edge finder. Zero DOM/engine dependencies so it runs
 * identically in Vitest, main thread, and the analysis Web Worker.
 */

const COMMON_SCREEN_WIDTHS = new Set([
  360, 375, 390, 393, 412, 414, 428, 430, 640, 720, 768, 800, 820, 834, 900, 960, 1024, 1080, 1170, 1179,
  1200, 1280, 1290, 1366, 1440, 1512, 1536, 1600, 1680, 1728, 1920, 2048, 2224, 2360, 2560, 2880, 3024, 3456, 3840, 5120,
]);

const COMMON_ASPECT_RATIOS = [
  16 / 9, 16 / 10, 3 / 2, 4 / 3, 5 / 4, 21 / 9,
  9 / 16, 9 / 19.5, 9 / 20, 3 / 4, 2 / 3,
];

function matchesCommonScreenGeometry(width: number, height: number): boolean {
  if (COMMON_SCREEN_WIDTHS.has(width) || COMMON_SCREEN_WIDTHS.has(height)) return true;
  const ratio = width / height;
  return COMMON_ASPECT_RATIOS.some((target) => Math.abs(ratio - target) <= 0.045);
}

function maxChannelDiff(data: Uint8Array, a: number, b: number): number {
  const dr = Math.abs(data[a]! - data[b]!);
  const dg = Math.abs(data[a + 1]! - data[b + 1]!);
  const db = Math.abs(data[a + 2]! - data[b + 2]!);
  return dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
}

/**
 * Decides whether a freshly pasted or opened image is surely a screenshot of a screen, window, or page.
 * Conservative on purpose ("be sure or say nothing"): natural photos and studio product photos return false.
 */
export function looksLikeScreenshot(
  sample: ScreenshotPixelBuffer,
  sourceSize: { readonly width: number; readonly height: number },
): ScreenshotDetection {
  const emptySignals = {
    flatRunRatio: 0,
    exactFlatRunRatio: 0,
    flatBlockRatio: 0,
    straightHSegments: 0,
    straightVSegments: 0,
    axisEdgeRatio: 0,
    textBands: 0,
    matchesScreenSize: false,
  };
  const { width: srcW, height: srcH } = sourceSize;
  const minSrc = Math.min(srcW, srcH);
  const maxSrc = Math.max(srcW, srcH);
  if (minSrc < 240 || maxSrc < 360 || srcW / srcH > 4.5 || srcH / srcW > 4.5) {
    return { isScreenshot: false, confidence: 0, signals: emptySignals };
  }
  const { data, height, width } = sample;
  if (width < 48 || height < 48 || data.length < width * height * 4) {
    return { isScreenshot: false, confidence: 0, signals: emptySignals };
  }

  const matchesScreenSize = matchesCommonScreenGeometry(srcW, srcH);

  // 1. Flat pixel runs (exact and near-exact) + axis-aligned vs diagonal edge ratio.
  let flatPairs = 0;
  let exactFlatPairs = 0;
  let totalPairs = 0;
  let strongEdges = 0;
  let axisEdges = 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const at = row + x * 4;
      if (x + 1 < width) {
        const d = maxChannelDiff(data, at, at + 4);
        totalPairs += 1;
        if (d <= 2) flatPairs += 1;
        if (d === 0) exactFlatPairs += 1;
      }
      if (y + 1 < height) {
        const d = maxChannelDiff(data, at, at + width * 4);
        totalPairs += 1;
        if (d <= 2) flatPairs += 1;
        if (d === 0) exactFlatPairs += 1;
      }
      if (x > 2 && x < width - 3 && y > 2 && y < height - 3) {
        const gx = maxChannelDiff(data, at - 4, at + 4);
        const gy = maxChannelDiff(data, at - width * 4, at + width * 4);
        if (gx >= 16 || gy >= 16) {
          strongEdges += 1;
          if ((gx >= 16 && gy <= 4) || (gy >= 16 && gx <= 4)) axisEdges += 1;
        }
      }
    }
  }
  const flatRunRatio = totalPairs > 0 ? flatPairs / totalPairs : 0;
  const exactFlatRunRatio = totalPairs > 0 ? exactFlatPairs / totalPairs : 0;
  const axisEdgeRatio = strongEdges > 0 ? axisEdges / strongEdges : 0;

  // 2. Low-variance 8x8 blocks (UI backgrounds, bars, cards have crisp zero/near-zero variance).
  let flatBlocks = 0;
  let totalBlocks = 0;
  for (let by = 0; by + 8 <= height; by += 8) {
    for (let bx = 0; bx + 8 <= width; bx += 8) {
      let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
      for (let dy = 0; dy < 8; dy += 2) {
        const row = (by + dy) * width * 4;
        for (let dx = 0; dx < 8; dx += 2) {
          const at = row + (bx + dx) * 4;
          const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
          if (r < minR) minR = r;
          if (r > maxR) maxR = r;
          if (g < minG) minG = g;
          if (g > maxG) maxG = g;
          if (b < minB) minB = b;
          if (b > maxB) maxB = b;
        }
      }
      totalBlocks += 1;
      if (maxR - minR <= 4 && maxG - minG <= 4 && maxB - minB <= 4) flatBlocks += 1;
    }
  }
  const flatBlockRatio = totalBlocks > 0 ? flatBlocks / totalBlocks : 0;

  // 3. Long straight interior axis-aligned step-edge segments (ignoring outer 4px photo borders).
  const margin = 4;
  const minHLen = Math.max(20, Math.round(width * 0.065));
  const minVLen = Math.max(18, Math.round(height * 0.065));
  let straightHSegments = 0;
  let straightVSegments = 0;

  for (let y = margin; y < height - margin; y += 1) {
    let run = 0;
    const row = y * width * 4;
    const prev = (y - 1) * width * 4;
    for (let x = margin; x < width - margin; x += 1) {
      const at = row + x * 4;
      const above = prev + x * 4;
      const step = maxChannelDiff(data, at, above);
      const along = x > margin
        ? Math.min(maxChannelDiff(data, at, at - 4), maxChannelDiff(data, above, above - 4))
        : 0;
      if (step >= 10 && along <= 3) {
        run += 1;
      } else {
        if (run >= minHLen) straightHSegments += 1;
        run = 0;
      }
    }
    if (run >= minHLen) straightHSegments += 1;
  }

  for (let x = margin; x < width - margin; x += 1) {
    let run = 0;
    for (let y = margin; y < height - margin; y += 1) {
      const at = (y * width + x) * 4;
      const left = at - 4;
      const step = maxChannelDiff(data, at, left);
      const along = y > margin
        ? Math.min(maxChannelDiff(data, at, at - width * 4), maxChannelDiff(data, left, left - width * 4))
        : 0;
      if (step >= 10 && along <= 3) {
        run += 1;
      } else {
        if (run >= minVLen) straightVSegments += 1;
        run = 0;
      }
    }
    if (run >= minVLen) straightVSegments += 1;
  }

  // 4. Crisp text bands: horizontal strips with rapid high-contrast transitions sitting on flat rows.
  const rowFlat = new Uint8Array(height);
  const rowText = new Uint8Array(height);
  const rowBins = new Uint16Array(64);

  for (let y = margin; y < height - margin; y += 1) {
    const row = y * width * 4;
    let flats = 0;
    rowBins.fill(0);
    for (let x = margin; x < width - margin; x += 1) {
      const at = row + x * 4;
      if (x + 1 < width - margin && maxChannelDiff(data, at, at + 4) <= 3) flats += 1;
      const q = ((data[at]! >> 6) << 4) | ((data[at + 1]! >> 6) << 2) | (data[at + 2]! >> 6);
      rowBins[q]! += 1;
    }
    const span = Math.max(1, width - 2 * margin);
    if (flats / span >= 0.78) rowFlat[y] = 1;

    // Find dominant background bin on this row.
    let bestBin = 0;
    let bestCount = 0;
    for (let b = 0; b < 64; b += 1) {
      if (rowBins[b]! > bestCount) {
        bestCount = rowBins[b]!;
        bestBin = b;
      }
    }
    if (bestCount / span < 0.42) continue;

    // Count crisp high-contrast transitions between dominant background and text ink inside tight clusters.
    let inBg = true;
    let transitions = 0;
    let lastInkX = -999;
    let clusterTransitions = 0;
    let hasTextCluster = false;
    let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
    for (let x = margin; x < width - margin; x += 2) {
      const at = row + x * 4;
      const q = ((data[at]! >> 6) << 4) | ((data[at + 1]! >> 6) << 2) | (data[at + 2]! >> 6);
      if (q === bestBin) {
        bgR += data[at]!; bgG += data[at + 1]!; bgB += data[at + 2]!; bgN += 1;
      }
    }
    if (bgN === 0) continue;
    bgR /= bgN; bgG /= bgN; bgB /= bgN;

    for (let x = margin; x < width - margin; x += 1) {
      const at = row + x * 4;
      const diff = Math.max(Math.abs(data[at]! - bgR), Math.abs(data[at + 1]! - bgG), Math.abs(data[at + 2]! - bgB));
      const nowBg = diff < 24;
      if (nowBg !== inBg) {
        transitions += 1;
        if (!nowBg) {
          if (x - lastInkX <= 14) {
            clusterTransitions += 1;
            if (clusterTransitions >= 6) hasTextCluster = true;
          } else {
            clusterTransitions = 1;
          }
          lastInkX = x;
        }
        inBg = nowBg;
      }
    }
    if (hasTextCluster && transitions >= 10 && flats / span >= 0.35) {
      rowText[y] = 1;
    }
  }

  let textBands = 0;
  let y = margin;
  while (y < height - margin) {
    if (!rowText[y]) {
      y += 1;
      continue;
    }
    const start = y;
    while (y < height - margin && rowText[y]) y += 1;
    const bandHeight = y - start;
    if (bandHeight >= 2 && bandHeight <= 24) {
      let flatAbove = false;
      let flatBelow = false;
      for (let d = 1; d <= 4; d += 1) {
        if (start - d >= 0 && rowFlat[start - d]) flatAbove = true;
        if (y - 1 + d < height && rowFlat[y - 1 + d]) flatBelow = true;
      }
      if (flatAbove && flatBelow) textBands += 1;
    }
  }

  const signals = {
    flatRunRatio,
    exactFlatRunRatio,
    flatBlockRatio,
    straightHSegments,
    straightVSegments,
    axisEdgeRatio,
    textBands,
    matchesScreenSize,
  };

  // Strict combined gate ("be sure or say nothing").
  if (flatRunRatio < 0.32 || flatBlockRatio < 0.16) {
    return { isScreenshot: false, confidence: 0, signals };
  }

  const straightTotal = straightHSegments + straightVSegments;
  const hasStrongTextAndUi = textBands >= 3 && straightTotal >= 2 && flatBlockRatio >= 0.2;
  const hasStrongUiGrid = straightHSegments >= 4 && straightVSegments >= 3 && axisEdgeRatio >= 0.44 && flatBlockRatio >= 0.24;
  const hasDenseTextPage = textBands >= 6 && exactFlatRunRatio >= 0.32 && flatBlockRatio >= 0.28;
  const hasScreenChromeWithPhoto =
    matchesScreenSize
    && straightHSegments >= 3
    && straightVSegments >= 2
    && textBands >= 2
    && exactFlatRunRatio >= 0.25
    && flatBlockRatio >= 0.18;

  const isScreenshot = hasStrongTextAndUi || hasStrongUiGrid || hasDenseTextPage || hasScreenChromeWithPhoto;
  const score =
    Math.min(0.3, flatBlockRatio * 0.6)
    + Math.min(0.3, straightTotal * 0.03)
    + Math.min(0.3, textBands * 0.05)
    + (matchesScreenSize ? 0.1 : 0);

  return {
    isScreenshot,
    confidence: isScreenshot ? Math.min(1, Math.max(0.55, score)) : Math.min(0.45, score),
    signals,
  };
}

/**
 * Finds the content rectangle with any uniform or transparent outer rim cut away.
 * Never trims into an empty or tiny sliver; leaves tidy inner breathing room when trimming a plain page margin.
 */
export function detectEmptyRim(
  data: Uint8Array,
  width: number,
  height: number,
): { readonly rect: ScreenshotRect; readonly trimmed: boolean } {
  const full: ScreenshotRect = { x: 0, y: 0, w: width, h: height };
  if (width < 64 || height < 64) return { rect: full, trimmed: false };

  const px = (x: number, y: number): [number, number, number, number] => {
    const at = (y * width + x) * 4;
    return [data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!];
  };

  const corners = [px(0, 0), px(width - 1, 0), px(0, height - 1), px(width - 1, height - 1)];
  const transparentCorners = corners.filter((c) => c[3] <= 8).length;
  const useTransparent = transparentCorners >= 3;

  let rimColor = corners[0]!;
  if (!useTransparent) {
    // At least 3 of 4 corners must agree closely so we never trim part of a real header/sidebar.
    let matched: [number, number, number, number] | null = null;
    for (const candidate of corners) {
      const count = corners.filter((other) =>
        Math.abs(other[0] - candidate[0]) <= 6
        && Math.abs(other[1] - candidate[1]) <= 6
        && Math.abs(other[2] - candidate[2]) <= 6
        && Math.abs(other[3] - candidate[3]) <= 8,
      ).length;
      if (count >= 3) {
        matched = candidate;
        break;
      }
    }
    if (!matched) return { rect: full, trimmed: false };
    rimColor = matched;
  }

  const tol = 6;
  const matchesRim = (at: number): boolean => {
    if (useTransparent) return data[at + 3]! <= 8;
    return Math.abs(data[at]! - rimColor[0]) <= tol
      && Math.abs(data[at + 1]! - rimColor[1]) <= tol
      && Math.abs(data[at + 2]! - rimColor[2]) <= tol
      && Math.abs(data[at + 3]! - rimColor[3]) <= 10;
  };

  const rowIsRim = (y: number): boolean => {
    const row = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      if (!matchesRim(row + x * 4)) return false;
    }
    return true;
  };
  const colIsRim = (x: number, top: number, bottom: number): boolean => {
    for (let y = top; y <= bottom; y += 1) {
      if (!matchesRim((y * width + x) * 4)) return false;
    }
    return true;
  };

  let top = 0;
  while (top < height - 1 && rowIsRim(top)) top += 1;
  let bottom = height - 1;
  while (bottom > top && rowIsRim(bottom)) bottom -= 1;
  let left = 0;
  while (left < width - 1 && colIsRim(left, top, bottom)) left += 1;
  let right = width - 1;
  while (right > left && colIsRim(right, top, bottom)) right -= 1;

  const rawW = right - left + 1;
  const rawH = bottom - top + 1;
  const maxCut = Math.max(top, left, height - 1 - bottom, width - 1 - right);
  if (maxCut < 4 || rawW < Math.max(64, width * 0.25) || rawH < Math.max(64, height * 0.25)) {
    return { rect: full, trimmed: false };
  }

  // When trimming a solid page margin (not transparency), check whether the content begins with a crisp window edge.
  // If not (e.g. text/cards floating on a plain page), keep a clean small breathing margin inside so content never kisses rounded corners,
  // and do not crop away a lone empty page tail at the bottom of a full-bleed mobile or web viewport.
  if (!useTransparent) {
    let edgeHits = 0;
    const edgeRow = top * width * 4;
    for (let x = left; x <= right; x += 1) {
      if (!matchesRim(edgeRow + x * 4)) edgeHits += 1;
    }
    const isWindowEdge = edgeHits / Math.max(1, rawW) >= 0.6;
    if (!isWindowEdge) {
      const bottomCut = height - 1 - bottom;
      const rightCut = width - 1 - right;
      const smallOtherSides = top < height * 0.08 && left < width * 0.08 && rightCut < width * 0.08;
      if (smallOtherSides && bottomCut > Math.max(top * 3, height * 0.18)) {
        return { rect: full, trimmed: false };
      }
      const keep = Math.min(20, Math.round(Math.min(width, height) * 0.02));
      top = Math.max(0, top - keep);
      left = Math.max(0, left - keep);
      bottom = Math.min(height - 1, bottom + keep);
      right = Math.min(width - 1, right + keep);
    }
  }

  const w = right - left + 1;
  const h = bottom - top + 1;
  const trimmed = left > 0 || top > 0 || w < width || h < height;
  return { rect: { x: left, y: top, w, h }, trimmed };
}

function rgb255ToHex(rgb: readonly [number, number, number]): string {
  return rgbaToHex({ r: rgb[0] / 255, g: rgb[1] / 255, b: rgb[2] / 255, a: 1 });
}

function mixRgb(a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function softenColor(rgb: readonly [number, number, number], toward: readonly [number, number, number], mix: number): [number, number, number] {
  // Desaturate slightly first so studio backdrops stay calm, never loud.
  const gray = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  const muted: [number, number, number] = [
    gray + (rgb[0] - gray) * 0.55,
    gray + (rgb[1] - gray) * 0.55,
    gray + (rgb[2] - gray) * 0.55,
  ];
  return mixRgb(muted, toward, mix);
}

/** Extracts calm softened backdrop gradients and light/dark chrome tone from the screenshot. */
export function extractScreenshotPalette(
  data: Uint8Array,
  width: number,
  height: number,
  trim: ScreenshotRect,
): {
  readonly chromeTone: 'light' | 'dark';
  readonly softenedOptions: readonly SoftenedBackdropOption[];
} {
  let topLumaSum = 0;
  let topCount = 0;
  const topBandH = Math.max(4, Math.min(36, Math.round(trim.h * 0.08)));

  let sumR = 0, sumG = 0, sumB = 0, sumN = 0;
  let bestAccent: [number, number, number] | null = null;
  let bestAccentScore = 0;

  const stepX = Math.max(1, Math.floor(trim.w / 48));
  const stepY = Math.max(1, Math.floor(trim.h / 48));

  for (let y = trim.y; y < trim.y + trim.h; y += stepY) {
    const row = y * width * 4;
    for (let x = trim.x; x < trim.x + trim.w; x += stepX) {
      const at = row + x * 4;
      if (data[at + 3]! < 128) continue;
      const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
      sumR += r; sumG += g; sumB += b; sumN += 1;

      if (y < trim.y + topBandH) {
        topLumaSum += srgbLuma709(r, g, b);
        topCount += 1;
      }

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const lum = (maxC + minC) / 510;
      // Favor pleasant mid-tone accents, skip washed white or crushed black.
      if (sat > 0.18 && lum > 0.18 && lum < 0.85) {
        const score = sat * (1 - Math.abs(lum - 0.52) * 1.4);
        if (score > bestAccentScore) {
          bestAccentScore = score;
          bestAccent = [r, g, b];
        }
      }
    }
  }

  const avg: [number, number, number] = sumN > 0 ? [sumR / sumN, sumG / sumN, sumB / sumN] : [235, 235, 238];
  const topLuma = topCount > 0 ? topLumaSum / topCount : srgbLuma709(avg[0], avg[1], avg[2]);
  const chromeTone: 'light' | 'dark' = topLuma < 122 ? 'dark' : 'light';
  const accent = bestAccent ?? avg;

  // Contrast subtly against the screenshot's own tone so the frame separates effortlessly.
  const ownFrom = chromeTone === 'dark'
    ? softenColor(accent, [224, 224, 229], 0.72)
    : softenColor(accent, [238, 238, 242], 0.74);
  const ownTo = chromeTone === 'dark'
    ? softenColor(avg, [188, 190, 198], 0.76)
    : softenColor(avg, [208, 210, 218], 0.76);

  const mistFrom = softenColor(accent, [242, 243, 247], 0.84);
  const mistTo = softenColor(accent, [218, 220, 227], 0.84);

  const warmFrom = softenColor(accent, [244, 240, 235], 0.85);
  const warmTo = softenColor(accent, [224, 218, 211], 0.85);

  const duskFrom = softenColor(accent, [54, 55, 62], 0.8);
  const duskTo = softenColor(avg, [30, 31, 36], 0.84);

  const inkFrom = softenColor(accent, [36, 36, 40], 0.88);
  const inkTo = softenColor(avg, [18, 18, 21], 0.92);

  const softenedOptions: SoftenedBackdropOption[] = [
    { id: 'own', name: 'Softened', from: rgb255ToHex(ownFrom), to: rgb255ToHex(ownTo), angleDeg: 135 },
    { id: 'mist', name: 'Mist', from: rgb255ToHex(mistFrom), to: rgb255ToHex(mistTo), angleDeg: 145 },
    { id: 'warm', name: 'Warm Stone', from: rgb255ToHex(warmFrom), to: rgb255ToHex(warmTo), angleDeg: 135 },
    { id: 'dusk', name: 'Dusk', from: rgb255ToHex(duskFrom), to: rgb255ToHex(duskTo), angleDeg: 140 },
    { id: 'ink', name: 'Graphite', from: rgb255ToHex(inkFrom), to: rgb255ToHex(inkTo), angleDeg: 150 },
  ];

  return { chromeTone, softenedOptions };
}

interface RawBox {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'control' | 'field' | 'text';
}

function boxIou(a: RawBox, b: RawBox): number {
  const ix = Math.max(a.x, b.x);
  const iy = Math.max(a.y, b.y);
  const ix2 = Math.min(a.x + a.w, b.x + b.w);
  const iy2 = Math.min(a.y + a.h, b.y + b.h);
  if (ix2 <= ix || iy2 <= iy) return 0;
  const inter = (ix2 - ix) * (iy2 - iy);
  return inter / (a.w * a.h + b.w * b.h - inter);
}

/**
 * Finds buttons, inputs, cards, and text spans in source pixel coordinates so annotations
 * feel for the edges of buttons and fields near the pointer.
 */
export function detectUiBoxes(
  data: Uint8Array,
  width: number,
  height: number,
  trim: ScreenshotRect,
): DetectedUiBox[] {
  const maxWork = 640;
  const scale = Math.min(1, maxWork / Math.max(trim.w, trim.h));
  const ww = Math.max(32, Math.round(trim.w * scale));
  const wh = Math.max(32, Math.round(trim.h * scale));
  const work = new Uint8Array(ww * wh * 4);

  for (let y = 0; y < wh; y += 1) {
    const sy = Math.min(height - 1, trim.y + Math.floor((y + 0.5) / scale));
    for (let x = 0; x < ww; x += 1) {
      const sx = Math.min(width - 1, trim.x + Math.floor((x + 0.5) / scale));
      const srcAt = (sy * width + sx) * 4;
      const dstAt = (y * ww + x) * 4;
      work[dstAt] = data[srcAt]!;
      work[dstAt + 1] = data[srcAt + 1]!;
      work[dstAt + 2] = data[srcAt + 2]!;
      work[dstAt + 3] = data[srcAt + 3]!;
    }
  }

  const found: RawBox[] = [];

  // Pass 1: Horizontal edge segments -> paired top/bottom edges of outlined buttons, inputs, cards.
  interface HSeg { y: number; x1: number; x2: number }
  const hSegs: HSeg[] = [];
  const minSegW = Math.max(14, Math.round(ww * 0.03));

  for (let y = 2; y < wh - 2; y += 1) {
    let start = -1;
    const row = y * ww * 4;
    const prev = (y - 1) * ww * 4;
    for (let x = 1; x < ww - 1; x += 1) {
      const at = row + x * 4;
      const up = prev + x * 4;
      const step = maxChannelDiff(work, at, up);
      const flat = Math.min(maxChannelDiff(work, at, at - 4), maxChannelDiff(work, up, up - 4)) <= 6;
      if (step >= 12 && flat) {
        if (start < 0) start = x;
      } else {
        if (start >= 0 && x - start >= minSegW) {
          hSegs.push({ y, x1: start, x2: x });
        }
        start = -1;
      }
    }
    if (start >= 0 && ww - 1 - start >= minSegW) {
      hSegs.push({ y, x1: start, x2: ww - 1 });
    }
  }

  // Match horizontal edge pairs with aligned left & right ends and real vertical walls.
  const bySpan = hSegs.slice(0, 600);
  for (let i = 0; i < bySpan.length; i += 1) {
    const top = bySpan[i]!;
    const tw = top.x2 - top.x1;
    if (tw > ww * 0.92) continue;
    for (let j = i + 1; j < bySpan.length; j += 1) {
      const bot = bySpan[j]!;
      const bh = bot.y - top.y;
      if (bh < 10) continue;
      if (bh > Math.min(220, wh * 0.45)) break;
      if (Math.abs(bot.x1 - top.x1) > 6 || Math.abs(bot.x2 - top.x2) > 6) continue;
      // Confirm vertical edge contrast along left & right sides (at least half the height).
      const lx = Math.max(1, Math.min(ww - 2, Math.round((top.x1 + bot.x1) / 2)));
      const rx = Math.max(1, Math.min(ww - 2, Math.round((top.x2 + bot.x2) / 2)));
      let sideHits = 0;
      const checks = Math.max(1, Math.min(12, bh - 2));
      for (let k = 0; k < checks; k += 1) {
        const cy = top.y + 1 + Math.floor((k * (bh - 2)) / checks);
        const lAt = (cy * ww + lx) * 4;
        const rAt = (cy * ww + rx) * 4;
        if (maxChannelDiff(work, lAt - 4, lAt + 4) >= 10 || maxChannelDiff(work, rAt - 4, rAt + 4) >= 10) {
          sideHits += 1;
        }
      }
      if (sideHits >= checks * 0.45) {
        const w = rx - lx;
        const kind: RawBox['kind'] = bh <= 38 && w / bh >= 2.2 ? 'field' : 'control';
        found.push({ x: lx, y: top.y, w, h: bh, kind });
        break;
      }
    }
  }

  // Pass 2: Flat filled contrast controls (borderless buttons, badges, pills) on a 320px grid.
  const cScale = Math.min(1, 320 / Math.max(ww, wh));
  const cw = Math.max(24, Math.round(ww * cScale));
  const ch = Math.max(24, Math.round(wh * cScale));
  const qMap = new Int32Array(cw * ch);
  for (let y = 0; y < ch; y += 1) {
    const wy = Math.min(wh - 1, Math.floor((y + 0.5) / cScale));
    for (let x = 0; x < cw; x += 1) {
      const wx = Math.min(ww - 1, Math.floor((x + 0.5) / cScale));
      const at = (wy * ww + wx) * 4;
      qMap[y * cw + x] = ((work[at]! >> 4) << 8) | ((work[at + 1]! >> 4) << 4) | (work[at + 2]! >> 4);
    }
  }

  const visited = new Uint8Array(cw * ch);
  const queue = new Int32Array(cw * ch);
  for (let sy = 1; sy < ch - 1; sy += 1) {
    for (let sx = 1; sx < cw - 1; sx += 1) {
      const startIdx = sy * cw + sx;
      if (visited[startIdx]) continue;
      const target = qMap[startIdx]!;
      let head = 0, tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;
      let minX = sx, maxX = sx, minY = sy, maxY = sy, pixels = 0;

      while (head < tail) {
        const idx = queue[head++]!;
        pixels += 1;
        const cx = idx % cw;
        const cy = (idx - cx) / cw;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const nbs = [idx - 1, idx + 1, idx - cw, idx + cw];
        for (const nb of nbs) {
          if (nb < 0 || nb >= cw * ch || visited[nb]) continue;
          const nx = nb % cw;
          if (Math.abs(nx - cx) > 1) continue;
          if (qMap[nb] === target) {
            visited[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < 12 || bh < 7 || bw > cw * 0.72 || bh > ch * 0.38) continue;
      const fillRatio = pixels / (bw * bh);
      if (fillRatio < 0.65) continue;
      // Check outer contrast against immediate surround.
      const ox = Math.min(ww - 1, Math.round((minX + bw * 0.5) / cScale));
      const oy = Math.min(wh - 1, Math.round((minY + bh * 0.5) / cScale));
      const outY = Math.max(0, Math.round((minY - 2) / cScale));
      if (maxChannelDiff(work, (oy * ww + ox) * 4, (outY * ww + ox) * 4) < 14) continue;
      found.push({
        x: Math.round(minX / cScale),
        y: Math.round(minY / cScale),
        w: Math.round(bw / cScale),
        h: Math.round(bh / cScale),
        kind: bh <= 22 && bw / bh >= 2.6 ? 'field' : 'control',
      });
    }
  }

  // Pass 3: Tight text-span boxes (great for Hide on names/keys/emails and Highlight on labels).
  for (let y = 3; y < wh - 3; y += 2) {
    const row = y * ww * 4;
    let spanStart = -1;
    let spanEnd = -1;
    let jumps = 0;
    for (let x = 2; x < ww - 2; x += 1) {
      const d = maxChannelDiff(work, row + x * 4, row + (x - 1) * 4);
      if (d >= 26) {
        if (spanStart < 0) {
          spanStart = x;
          spanEnd = x;
          jumps = 1;
        } else if (x - spanEnd <= 10) {
          spanEnd = x;
          jumps += 1;
        } else {
          if (jumps >= 5 && spanEnd - spanStart >= 18 && spanEnd - spanStart <= ww * 0.65) {
            found.push({
              x: Math.max(0, spanStart - 3),
              y: Math.max(0, y - 5),
              w: Math.min(ww - Math.max(0, spanStart - 3), spanEnd - spanStart + 6),
              h: Math.min(wh - Math.max(0, y - 5), 14),
              kind: 'text',
            });
          }
          spanStart = x;
          spanEnd = x;
          jumps = 1;
        }
      }
    }
    if (spanStart >= 0 && jumps >= 5 && spanEnd - spanStart >= 18 && spanEnd - spanStart <= ww * 0.65) {
      found.push({
        x: Math.max(0, spanStart - 3),
        y: Math.max(0, y - 5),
        w: Math.min(ww - Math.max(0, spanStart - 3), spanEnd - spanStart + 6),
        h: Math.min(wh - Math.max(0, y - 5), 14),
        kind: 'text',
      });
    }
  }

  // Merge stacked text slices that belong to the same text line.
  const merged: RawBox[] = [];
  for (const box of found) {
    if (box.kind === 'text') {
      const match = merged.find((other) =>
        other.kind === 'text'
        && Math.abs(other.x - box.x) <= 10
        && Math.abs((other.x + other.w) - (box.x + box.w)) <= 16
        && box.y <= other.y + other.h + 3
        && box.y + box.h >= other.y - 3
        && Math.max(other.y + other.h, box.y + box.h) - Math.min(other.y, box.y) <= 28,
      );
      if (match) {
        const nx = Math.min(match.x, box.x);
        const ny = Math.min(match.y, box.y);
        match.w = Math.max(match.x + match.w, box.x + box.w) - nx;
        match.h = Math.max(match.y + match.h, box.y + box.h) - ny;
        match.x = nx;
        match.y = ny;
        continue;
      }
    }
    merged.push({ ...box });
  }

  // Deduplicate overlapping boxes (preferring control/field over text, smaller first).
  merged.sort((a, b) => {
    const rank = (k: RawBox['kind']) => (k === 'control' ? 0 : k === 'field' ? 1 : 2);
    const rd = rank(a.kind) - rank(b.kind);
    return rd !== 0 ? rd : (a.w * a.h) - (b.w * b.h);
  });

  const kept: RawBox[] = [];
  for (const candidate of merged) {
    if (candidate.w < 10 || candidate.h < 8) continue;
    if (kept.some((existing) => boxIou(existing, candidate) > 0.72)) continue;
    kept.push(candidate);
    if (kept.length >= 160) break;
  }

  // Convert back to source pixel coordinates (relative to full source image).
  return kept.map((b) => ({
    x: Math.round(trim.x + b.x / scale),
    y: Math.round(trim.y + b.y / scale),
    w: Math.max(8, Math.round(b.w / scale)),
    h: Math.max(8, Math.round(b.h / scale)),
    kind: b.kind,
  }));
}

/** Runs full screenshot analysis (rim trim, softened palette, chrome tone, UI edge boxes). */
export function analyzeScreenshotPixels(
  data: Uint8Array,
  width: number,
  height: number,
  onProgress?: (fraction: number) => void,
): ScreenshotAnalysis {
  onProgress?.(0.15);
  const rim = detectEmptyRim(data, width, height);
  onProgress?.(0.45);
  const palette = extractScreenshotPalette(data, width, height, rim.rect);
  onProgress?.(0.7);
  const uiBoxesSource = detectUiBoxes(data, width, height, rim.rect);
  onProgress?.(1);

  return {
    sourceWidth: width,
    sourceHeight: height,
    trimRect: rim.rect,
    hasEmptyRim: rim.trimmed,
    chromeTone: palette.chromeTone,
    softenedOptions: palette.softenedOptions,
    uiBoxesSource,
  };
}
