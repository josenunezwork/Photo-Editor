/**
 * Spatial bank regularity filter for repeated-pane / multi-aperture SAM text detections.
 *
 * When SAM matches many repeated apertures (e.g. a 12x4 locker bank plus background wall windows),
 * this module clusters the dominant perspective lattice, drops shape/spatial/luminance outliers
 * (such as bright square wall windows), infers missing closed cells only when their surrounding
 * frame signature matches the closed panes (rejecting open doorless cubbies), and subtracts
 * overlapping person masks (dilated) and protruding hardware masks (keypads, handles).
 */
import { samMaskSubtract } from './samMaskCleanup';

export interface SamBankRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SamBankAcceptedBox {
  readonly score: number;
  readonly bbox: SamBankRect;
  readonly area: number;
}

export interface SamBankPaneSlot {
  readonly col: number;
  readonly row: number;
  readonly bbox: SamBankRect;
  readonly inferred: boolean;
  readonly score: number | null;
}

export interface SamBankFilterInput {
  readonly unionAlpha: Uint8Array;
  readonly acceptedBoxes: readonly SamBankAcceptedBox[];
  readonly width: number;
  readonly height: number;
  readonly sourceRgba?: Uint8Array | null;
  readonly personMasks?: readonly Uint8Array[];
  readonly hardwareMasks?: readonly Uint8Array[];
  /** Pixels to dilate person masks before subtracting from editable panes (default 2). */
  readonly personDilatePx?: number;
  /** Pixels to dilate hardware masks before subtracting from editable panes (default 1). */
  readonly hardwareDilatePx?: number;
}

export interface SamBankFilterResult {
  readonly applied: boolean;
  readonly alpha: Uint8Array;
  readonly keptPanes: readonly SamBankPaneSlot[];
  readonly inferredPanes: readonly SamBankPaneSlot[];
  readonly excludedOutliers: readonly SamBankAcceptedBox[];
  readonly excludedOpenSlots: readonly Readonly<{ col: number; row: number; bbox: SamBankRect }>[];
  readonly coverage: number;
}

const MIN_BANK_INSTANCES = 6;
const ASPECT_LOG_TOLERANCE = 0.34;
const HEIGHT_LOG_TOLERANCE = 0.45;
const BRIGHT_EXTERIOR_LUMA = 0.78;
const DARK_BANK_LUMA_CEILING = 0.62;
const OPEN_CUBBY_TOP_RAIL_RATIO = 0.45;
const MIN_SIDE_EDGE_CONTRAST = 0.035;
const MIN_INFERRED_EDGE_SIDES = 3;
const SIDE_EDGE_RATIO_FLOOR = 0.45;
const INTERIOR_LUMA_TOLERANCE = 0.14;
const INTERIOR_RGB_TOLERANCE = 0.16;
const INTERIOR_STD_TOLERANCE = 0.15;

interface PaneInteriorStats {
  readonly meanR: number;
  readonly meanG: number;
  readonly meanB: number;
  readonly meanLuma: number;
  readonly stdLuma: number;
}

interface PaneSideEdge {
  /** Mean max-RGB contrast between the outer frame strip and inner pane strip (0..1). */
  readonly contrast: number;
  /** Mean signed luma delta: outerLuma - innerLuma (-1..1). */
  readonly signedLuma: number;
}

interface PaneSideEvidence {
  readonly top: PaneSideEdge | null;
  readonly bottom: PaneSideEdge | null;
  readonly left: PaneSideEdge | null;
  readonly right: PaneSideEdge | null;
}

function measureInteriorStats(
  rgba: Uint8Array,
  width: number,
  height: number,
  rect: SamBankRect,
): PaneInteriorStats | null {
  const insetX = Math.min(4, Math.floor(rect.width * 0.12));
  const insetY = Math.min(4, Math.floor(rect.height * 0.12));
  const x0 = Math.max(0, Math.floor(rect.x) + insetX);
  const y0 = Math.max(0, Math.floor(rect.y) + insetY);
  const x1 = Math.min(width, Math.ceil(rect.x + rect.width) - insetX);
  const y1 = Math.min(height, Math.ceil(rect.y + rect.height) - insetY);
  if (x1 <= x0 || y1 <= y0) return null;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumY = 0;
  let sumY2 = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    const row = y * width;
    for (let x = x0; x < x1; x += 1) {
      const off = (row + x) * 4;
      const r = rgba[off]! / 255;
      const g = rgba[off + 1]! / 255;
      const b = rgba[off + 2]! / 255;
      const yVal = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumR += r;
      sumG += g;
      sumB += b;
      sumY += yVal;
      sumY2 += yVal * yVal;
      count += 1;
    }
  }
  if (count === 0) return null;
  const meanY = sumY / count;
  const variance = Math.max(0, sumY2 / count - meanY * meanY);
  return {
    meanR: sumR / count,
    meanG: sumG / count,
    meanB: sumB / count,
    meanLuma: meanY,
    stdLuma: Math.sqrt(variance),
  };
}

function sampleRectMeans(
  rgba: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Readonly<{ r: number; g: number; b: number; luma: number }> | null {
  const cx0 = Math.max(0, Math.min(width, x0));
  const cy0 = Math.max(0, Math.min(height, y0));
  const cx1 = Math.max(0, Math.min(width, x1));
  const cy1 = Math.max(0, Math.min(height, y1));
  if (cx1 <= cx0 || cy1 <= cy0) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = cy0; y < cy1; y += 1) {
    const row = y * width;
    for (let x = cx0; x < cx1; x += 1) {
      const off = (row + x) * 4;
      r += rgba[off]! / 255;
      g += rgba[off + 1]! / 255;
      b += rgba[off + 2]! / 255;
      count += 1;
    }
  }
  if (count === 0) return null;
  const mr = r / count;
  const mg = g / count;
  const mb = b / count;
  return { r: mr, g: mg, b: mb, luma: 0.2126 * mr + 0.7152 * mg + 0.0722 * mb };
}

function compareEdgeBands(
  outer: Readonly<{ r: number; g: number; b: number; luma: number }> | null,
  inner: Readonly<{ r: number; g: number; b: number; luma: number }> | null,
): PaneSideEdge | null {
  if (!outer || !inner) return null;
  const contrast = Math.max(
    Math.abs(outer.r - inner.r),
    Math.abs(outer.g - inner.g),
    Math.abs(outer.b - inner.b),
  );
  return { contrast, signedLuma: outer.luma - inner.luma };
}

/** Measures edge contrast across all four sides of a candidate pane rectangle against its immediate outer frame. */
function measureSideEvidence(
  rgba: Uint8Array,
  width: number,
  height: number,
  rect: SamBankRect,
): PaneSideEvidence {
  const x0 = Math.floor(rect.x);
  const y0 = Math.floor(rect.y);
  const x1 = Math.ceil(rect.x + rect.width);
  const y1 = Math.ceil(rect.y + rect.height);
  const insetX = Math.min(4, Math.floor(rect.width * 0.12));
  const insetY = Math.min(4, Math.floor(rect.height * 0.12));
  const band = 3;

  const top = y0 >= 2
    ? compareEdgeBands(
        sampleRectMeans(rgba, width, height, x0 + insetX, y0 - band - 1, x1 - insetX, y0 - 1),
        sampleRectMeans(rgba, width, height, x0 + insetX, y0 + 1, x1 - insetX, Math.min(y1, y0 + band + 1)),
      )
    : null;
  const bottom = y1 <= height - 2
    ? compareEdgeBands(
        sampleRectMeans(rgba, width, height, x0 + insetX, y1 + 1, x1 - insetX, y1 + band + 1),
        sampleRectMeans(rgba, width, height, x0 + insetX, Math.max(y0, y1 - band - 1), x1 - insetX, y1 - 1),
      )
    : null;
  const left = x0 >= 2
    ? compareEdgeBands(
        sampleRectMeans(rgba, width, height, x0 - band - 1, y0 + insetY, x0 - 1, y1 - insetY),
        sampleRectMeans(rgba, width, height, x0 + 1, y0 + insetY, Math.min(x1, x0 + band + 1), y1 - insetY),
      )
    : null;
  const right = x1 <= width - 2
    ? compareEdgeBands(
        sampleRectMeans(rgba, width, height, x1 + 1, y0 + insetY, x1 + band + 1, y1 - insetY),
        sampleRectMeans(rgba, width, height, Math.max(x0, x1 - band - 1), y0 + insetY, x1 - 1, y1 - insetY),
      )
    : null;

  return { top, bottom, left, right };
}

function medianAbsDev(values: readonly number[], center: number): number {
  if (values.length === 0) return 0;
  return median(values.map(v => Math.abs(v - center)));
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function lumaAt(rgba: Uint8Array, offset: number): number {
  return (0.2126 * rgba[offset]! + 0.7152 * rgba[offset + 1]! + 0.0722 * rgba[offset + 2]!) / 255;
}

function rectMeanLuma(rgba: Uint8Array, width: number, height: number, rect: SamBankRect): number {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(height, Math.ceil(rect.y + rect.height));
  if (x1 <= x0 || y1 <= y0) return 0;
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    const row = y * width;
    for (let x = x0; x < x1; x += 1) {
      sum += lumaAt(rgba, (row + x) * 4);
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

/** Samples the door-frame rail immediately above a pane aperture to distinguish closed doors from dark open voids. */
function topRailMeanLuma(rgba: Uint8Array, width: number, height: number, rect: SamBankRect): number | null {
  const band = Math.max(6, Math.min(12, Math.round(rect.height * 0.1)));
  const y1 = Math.max(0, Math.min(height, Math.floor(rect.y) - 2));
  const y0 = Math.max(0, y1 - band);
  const insetX = Math.min(4, Math.floor(rect.width * 0.1));
  const x0 = Math.max(0, Math.floor(rect.x) + insetX);
  const x1 = Math.min(width, Math.ceil(rect.x + rect.width) - insetX);
  if (y1 - y0 < 2 || x1 - x0 < 4) return null;
  return rectMeanLuma(rgba, width, height, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
}

interface LinearModel {
  readonly slope: number;
  readonly intercept: number;
}

function fitLine(points: readonly (readonly [number, number])[]): LinearModel {
  if (points.length === 0) return { slope: 0, intercept: 0 };
  if (points.length === 1) return { slope: 0, intercept: points[0]![1] };
  let sumX = 0;
  let sumY = 0;
  for (const [x, y] of points) {
    sumX += x;
    sumY += y;
  }
  const meanX = sumX / points.length;
  const meanY = sumY / points.length;
  let num = 0;
  let den = 0;
  for (const [x, y] of points) {
    const dx = x - meanX;
    num += dx * (y - meanY);
    den += dx * dx;
  }
  const slope = den > 1e-6 ? num / den : 0;
  return { slope, intercept: meanY - slope * meanX };
}

function evalLine(model: LinearModel, x: number): number {
  return model.slope * x + model.intercept;
}

function applyOccluders(
  alpha: Uint8Array,
  width: number,
  height: number,
  personMasks: readonly Uint8Array[],
  hardwareMasks: readonly Uint8Array[],
  personDilatePx: number,
  hardwareDilatePx: number,
): Uint8Array {
  let result = alpha;
  if (personMasks.length > 0) {
    result = samMaskSubtract(result, personMasks, width, height, personDilatePx);
  }
  if (hardwareMasks.length > 0) {
    result = samMaskSubtract(result, hardwareMasks, width, height, hardwareDilatePx);
  }
  return result;
}

function maskCoverage(alpha: Uint8Array): number {
  let count = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]! >= 128) count += 1;
  }
  return alpha.length > 0 ? count / alpha.length : 0;
}

export function filterRepeatedPaneBank(input: SamBankFilterInput): SamBankFilterResult {
  const { unionAlpha, acceptedBoxes, width, height } = input;
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || unionAlpha.length !== count) {
    throw new RangeError('pane bank mask size does not match its dimensions');
  }
  const sourceRgba = input.sourceRgba && input.sourceRgba.length === count * 4 ? input.sourceRgba : null;
  const personMasks = input.personMasks ?? [];
  const hardwareMasks = input.hardwareMasks ?? [];
  const personDilatePx = input.personDilatePx ?? 2;
  const hardwareDilatePx = input.hardwareDilatePx ?? 1;

  const fallback = (): SamBankFilterResult => {
    const cleaned = applyOccluders(unionAlpha, width, height, personMasks, hardwareMasks, personDilatePx, hardwareDilatePx);
    return {
      applied: false,
      alpha: cleaned,
      keptPanes: [],
      inferredPanes: [],
      excludedOutliers: [],
      excludedOpenSlots: [],
      coverage: maskCoverage(cleaned),
    };
  };

  if (acceptedBoxes.length < MIN_BANK_INSTANCES) return fallback();

  // 1. Find the dominant aspect-ratio and height cluster among non-edge-clipped detections.
  const enriched = acceptedBoxes.map((box, index) => {
    const { x, y, width: bw, height: bh } = box.bbox;
    const aspect = bw / Math.max(1, bh);
    const edgeClipped = x <= 2 || x + bw >= width - 2;
    const meanLuma = sourceRgba ? rectMeanLuma(sourceRgba, width, height, box.bbox) : null;
    return { box, index, cx: x + bw / 2, cy: y + bh / 2, aspect, edgeClipped, meanLuma };
  });

  const unclipped = enriched.filter(item => !item.edgeClipped);
  const seedPool = unclipped.length >= MIN_BANK_INSTANCES ? unclipped : enriched;
  let bestCluster: typeof enriched = [];
  for (const seed of seedPool) {
    const members = seedPool.filter(candidate =>
      Math.abs(Math.log(candidate.aspect / seed.aspect)) <= ASPECT_LOG_TOLERANCE
      && Math.abs(Math.log(candidate.box.bbox.height / seed.box.bbox.height)) <= HEIGHT_LOG_TOLERANCE,
    );
    if (members.length > bestCluster.length) bestCluster = members;
  }
  if (bestCluster.length < MIN_BANK_INSTANCES) return fallback();

  const medianAspect = median(bestCluster.map(item => item.aspect));
  const medianHeight = median(bestCluster.map(item => item.box.bbox.height));
  const medianWidth = median(bestCluster.map(item => item.box.bbox.width));
  const bankLumas = bestCluster.map(item => item.meanLuma).filter((value): value is number => value !== null);
  const medianBankLuma = bankLumas.length > 0 ? median(bankLumas) : null;

  const shapeInliers: typeof enriched = [];
  const excludedSet = new Set<number>();
  for (const item of enriched) {
    const heightFits = Math.abs(Math.log(item.box.bbox.height / medianHeight)) <= HEIGHT_LOG_TOLERANCE;
    const aspectFits = item.edgeClipped
      ? item.box.bbox.width >= medianWidth * 0.4 && item.box.bbox.width <= medianWidth * 1.22
      : Math.abs(Math.log(item.aspect / medianAspect)) <= ASPECT_LOG_TOLERANCE;
    const lumaFits = medianBankLuma === null || item.meanLuma === null
      || !(medianBankLuma < DARK_BANK_LUMA_CEILING && item.meanLuma > BRIGHT_EXTERIOR_LUMA);
    if (heightFits && aspectFits && lumaFits) shapeInliers.push(item);
    else excludedSet.add(item.index);
  }
  if (shapeInliers.length < MIN_BANK_INSTANCES) return fallback();

  // 2. Group shape inliers into vertical columns by center-x proximity.
  const sortedByX = [...shapeInliers].sort((a, b) => a.cx - b.cx);
  interface ColumnGroup {
    cx: number;
    items: (typeof enriched[number])[];
  }
  const columns: ColumnGroup[] = [];
  const colMergeTol = Math.max(2, medianWidth * 0.55);
  for (const item of sortedByX) {
    let bestCol: ColumnGroup | null = null;
    let bestDist = Infinity;
    for (const col of columns) {
      const dist = Math.abs(item.cx - col.cx);
      if (dist <= colMergeTol && dist < bestDist) {
        bestDist = dist;
        bestCol = col;
      }
    }
    if (bestCol) {
      bestCol.items.push(item);
      bestCol.cx = bestCol.items.reduce((sum, entry) => sum + entry.cx, 0) / bestCol.items.length;
    } else {
      columns.push({ cx: item.cx, items: [item] });
    }
  }
  columns.sort((a, b) => a.cx - b.cx);
  if (columns.length < 2) return fallback();

  // 3. Keep the largest spatially contiguous bank of columns (rejecting disconnected background clusters).
  const pitches: number[] = [];
  for (let i = 1; i < columns.length; i += 1) {
    pitches.push(columns[i]!.cx - columns[i - 1]!.cx);
  }
  const medianPitch = median(pitches);
  const maxGap = Math.max(medianWidth * 2.5, medianPitch * 1.85);
  let bestRunStart = 0;
  let bestRunEnd = 0;
  let bestRunCount = 0;
  let runStart = 0;
  for (let i = 0; i <= columns.length; i += 1) {
    const breakRun = i === columns.length || (i > runStart && columns[i]!.cx - columns[i - 1]!.cx > maxGap);
    if (breakRun) {
      let itemCount = 0;
      for (let c = runStart; c < i; c += 1) itemCount += columns[c]!.items.length;
      if (itemCount > bestRunCount) {
        bestRunCount = itemCount;
        bestRunStart = runStart;
        bestRunEnd = i;
      }
      runStart = i;
    }
  }
  for (let c = 0; c < columns.length; c += 1) {
    if (c < bestRunStart || c >= bestRunEnd) {
      for (const item of columns[c]!.items) excludedSet.add(item.index);
    }
  }
  const bankColumns = columns.slice(bestRunStart, bestRunEnd);
  if (bankColumns.length < 2 || bestRunCount < MIN_BANK_INSTANCES) return fallback();

  // 4. Determine row count from columns and fit perspective row/column geometry.
  const columnCounts = bankColumns.map(col => col.items.length);
  const rowCount = Math.max(...columnCounts);
  if (rowCount < 2) return fallback();

  for (const col of bankColumns) col.items.sort((a, b) => a.cy - b.cy);
  const fullColumns = bankColumns.filter(col => col.items.length === rowCount);
  if (fullColumns.length < 2) return fallback();

  const rowTopModels: LinearModel[] = [];
  const rowHeightModels: LinearModel[] = [];
  for (let r = 0; r < rowCount; r += 1) {
    const topPts = fullColumns.map(col => [col.cx, col.items[r]!.box.bbox.y] as const);
    const heightPts = fullColumns.map(col => [col.cx, col.items[r]!.box.bbox.height] as const);
    rowTopModels.push(fitLine(topPts));
    rowHeightModels.push(fitLine(heightPts));
  }

  // Assign each box in each bank column to its nearest lattice row.
  const grid = new Map<string, (typeof enriched[number])>();
  const slotKey = (c: number, r: number) => `${c}:${r}`;
  for (let c = 0; c < bankColumns.length; c += 1) {
    const col = bankColumns[c]!;
    for (const item of col.items) {
      let bestRow = -1;
      let bestErr = Infinity;
      for (let r = 0; r < rowCount; r += 1) {
        const predY = evalLine(rowTopModels[r]!, col.cx);
        const predH = Math.max(4, evalLine(rowHeightModels[r]!, col.cx));
        const predCy = predY + predH / 2;
        const err = Math.abs(item.cy - predCy);
        if (err < bestErr && err <= predH * 0.65) {
          bestErr = err;
          bestRow = r;
        }
      }
      if (bestRow < 0) {
        excludedSet.add(item.index);
        continue;
      }
      const key = slotKey(c, bestRow);
      const existing = grid.get(key);
      if (!existing || item.box.score > existing.box.score) {
        if (existing) excludedSet.add(existing.index);
        grid.set(key, item);
      } else {
        excludedSet.add(item.index);
      }
    }
  }

  // Measure the closed-door top-rail luminance across well-fitting detected panes.
  const topRailSamples: number[] = [];
  if (sourceRgba) {
    for (let c = 0; c < bankColumns.length; c += 1) {
      const col = bankColumns[c]!;
      const colWidths = col.items.map(item => item.box.bbox.width);
      const colMedW = median(colWidths);
      for (let r = 0; r < rowCount; r += 1) {
        const item = grid.get(slotKey(c, r));
        if (!item) continue;
        const predH = Math.max(4, evalLine(rowHeightModels[r]!, col.cx));
        if (item.box.bbox.width > colMedW * 1.2 || item.box.bbox.height > predH * 1.18) continue;
        const rail = topRailMeanLuma(sourceRgba, width, height, item.box.bbox);
        if (rail !== null) topRailSamples.push(rail);
      }
    }
  }
  const medianTopRailLum = topRailSamples.length >= 4 ? median(topRailSamples) : null;

  // 5. Inspect every lattice slot (c, r): validate detected cells, infer closed missing cells, reject open cubbies.
  const keptPanes: SamBankPaneSlot[] = [];
  const inferredPanes: SamBankPaneSlot[] = [];
  const excludedOpenSlots: { col: number; row: number; bbox: SamBankRect }[] = [];

  for (let c = 0; c < bankColumns.length; c += 1) {
    const col = bankColumns[c]!;
    const colEntries = Array.from({ length: rowCount }, (_, r) => grid.get(slotKey(c, r))).filter((v): v is (typeof enriched[number]) => v !== undefined);
    const colLeft = median(colEntries.map(item => item.box.bbox.x));
    const colWidth = median(colEntries.map(item => item.box.bbox.width));

    for (let r = 0; r < rowCount; r += 1) {
      const predY = Math.max(0, Math.round(evalLine(rowTopModels[r]!, col.cx)));
      const predH = Math.max(4, Math.round(evalLine(rowHeightModels[r]!, col.cx)));
      const predX = Math.max(0, Math.round(colLeft));
      const predW = Math.max(4, Math.min(width - predX, Math.round(colWidth)));
      const predRect: SamBankRect = {
        x: predX,
        y: predY,
        width: predW,
        height: Math.min(height - predY, predH),
      };

      const detected = grid.get(slotKey(c, r));
      if (detected) {
        // Check if this detected cell is actually an oversized open cubby missing its door rail.
        const oversized = detected.box.bbox.width > colWidth * 1.24 || detected.box.bbox.height > predH * 1.18 || detected.box.bbox.y < predY - predH * 0.14;
        const rail = sourceRgba ? topRailMeanLuma(sourceRgba, width, height, predRect) : null;
        const missingDoorRail = medianTopRailLum !== null && medianTopRailLum >= 0.12 && rail !== null && rail < medianTopRailLum * OPEN_CUBBY_TOP_RAIL_RATIO;
        if (oversized && missingDoorRail) {
          excludedSet.add(detected.index);
          excludedOpenSlots.push({ col: c, row: r, bbox: detected.box.bbox });
          continue;
        }
        keptPanes.push({ col: c, row: r, bbox: detected.box.bbox, inferred: false, score: detected.box.score });
      } else {
        // Missing lattice slot: accept an inferred cell ONLY when the image itself shows a pane there:
        // edge evidence on at least 3 sides consistent with detected neighbours, and consistent interior statistics.
        // Without source pixels or when in doubt, leave the cell out.
        if (!sourceRgba) {
          excludedOpenSlots.push({ col: c, row: r, bbox: predRect });
          continue;
        }
        const rail = topRailMeanLuma(sourceRgba, width, height, predRect);
        const missingDoorRail = medianTopRailLum !== null && medianTopRailLum >= 0.12 && rail !== null && rail < medianTopRailLum * OPEN_CUBBY_TOP_RAIL_RATIO;
        const slotLuma = rectMeanLuma(sourceRgba, width, height, predRect);
        const brightExterior = medianBankLuma !== null && medianBankLuma < DARK_BANK_LUMA_CEILING && slotLuma > BRIGHT_EXTERIOR_LUMA;
        if (missingDoorRail || brightExterior) {
          excludedOpenSlots.push({ col: c, row: r, bbox: predRect });
          continue;
        }

        const candInterior = measureInteriorStats(sourceRgba, width, height, predRect);
        const candSides = measureSideEvidence(sourceRgba, width, height, predRect);
        if (!candInterior) {
          excludedOpenSlots.push({ col: c, row: r, bbox: predRect });
          continue;
        }

        // Prefer immediate 4-connected detected neighbours; fall back to same row/column and then full bank.
        const directNeighbours: SamBankRect[] = [];
        for (const [dc, dr] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const nb = grid.get(slotKey(c + dc, r + dr));
          if (nb) directNeighbours.push(nb.box.bbox);
        }
        const peerRects: SamBankRect[] = directNeighbours.length >= 2
          ? directNeighbours
          : Array.from(grid.values()).map(item => item.box.bbox);

        const peerInteriors = peerRects
          .map(rect => measureInteriorStats(sourceRgba, width, height, rect))
          .filter((item): item is PaneInteriorStats => item !== null);
        const peerSideList = peerRects.map(rect => measureSideEvidence(sourceRgba, width, height, rect));
        if (peerInteriors.length === 0) {
          excludedOpenSlots.push({ col: c, row: r, bbox: predRect });
          continue;
        }

        // Check edge evidence across all four sides against detected neighbours.
        const sideNames = ['top', 'bottom', 'left', 'right'] as const;
        let supportedSides = 0;
        for (const side of sideNames) {
          const candEdge = candSides[side];
          if (!candEdge || candEdge.contrast < MIN_SIDE_EDGE_CONTRAST) continue;
          const peerEdges = peerSideList
            .map(entry => entry[side])
            .filter((edge): edge is PaneSideEdge => edge !== null);
          if (peerEdges.length === 0) continue;
          const refContrast = median(peerEdges.map(edge => edge.contrast));
          const refSigned = median(peerEdges.map(edge => edge.signedLuma));
          if (refContrast < MIN_SIDE_EDGE_CONTRAST) continue;
          const contrastMatches = candEdge.contrast >= Math.max(MIN_SIDE_EDGE_CONTRAST, refContrast * SIDE_EDGE_RATIO_FLOOR);
          const polarityMatches = Math.abs(refSigned) < 0.03 || candEdge.signedLuma * refSigned > 0;
          if (contrastMatches && polarityMatches) {
            supportedSides += 1;
          }
        }

        // Check interior statistics (luma, RGB means, and luma spread) against detected neighbours.
        const refLuma = median(peerInteriors.map(item => item.meanLuma));
        const refR = median(peerInteriors.map(item => item.meanR));
        const refG = median(peerInteriors.map(item => item.meanG));
        const refB = median(peerInteriors.map(item => item.meanB));
        const refStd = median(peerInteriors.map(item => item.stdLuma));
        const lumaTol = Math.max(INTERIOR_LUMA_TOLERANCE, 2.5 * medianAbsDev(peerInteriors.map(item => item.meanLuma), refLuma));
        const rgbTol = Math.max(
          INTERIOR_RGB_TOLERANCE,
          2.5 * Math.max(
            medianAbsDev(peerInteriors.map(item => item.meanR), refR),
            medianAbsDev(peerInteriors.map(item => item.meanG), refG),
            medianAbsDev(peerInteriors.map(item => item.meanB), refB),
          ),
        );
        const stdTol = Math.max(INTERIOR_STD_TOLERANCE, 2.5 * medianAbsDev(peerInteriors.map(item => item.stdLuma), refStd));
        const interiorMatches = Math.abs(candInterior.meanLuma - refLuma) <= lumaTol
          && Math.abs(candInterior.meanR - refR) <= rgbTol
          && Math.abs(candInterior.meanG - refG) <= rgbTol
          && Math.abs(candInterior.meanB - refB) <= rgbTol
          && Math.abs(candInterior.stdLuma - refStd) <= stdTol;

        if (supportedSides < MIN_INFERRED_EDGE_SIDES || !interiorMatches) {
          excludedOpenSlots.push({ col: c, row: r, bbox: predRect });
          continue;
        }
        const inferredSlot: SamBankPaneSlot = { col: c, row: r, bbox: predRect, inferred: true, score: null };
        inferredPanes.push(inferredSlot);
        keptPanes.push(inferredSlot);
      }
    }
  }

  // 6. Rebuild filtered alpha mask from kept SAM contours + inferred closed cells, then subtract person & hardware masks.
  const rebuilt = new Uint8Array(count);
  for (const pane of keptPanes) {
    const { x, y, width: bw, height: bh } = pane.bbox;
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const x1 = Math.min(width, x + bw);
    const y1 = Math.min(height, y + bh);
    if (pane.inferred) {
      const pad = bw >= 12 && bh >= 12 ? 1 : 0;
      for (let py = y0 + pad; py < y1 - pad; py += 1) {
        const rowOffset = py * width;
        for (let px = x0 + pad; px < x1 - pad; px += 1) {
          rebuilt[rowOffset + px] = 255;
        }
      }
    } else {
      for (let py = y0; py < y1; py += 1) {
        const rowOffset = py * width;
        for (let px = x0; px < x1; px += 1) {
          if (unionAlpha[rowOffset + px]! >= 128) rebuilt[rowOffset + px] = 255;
        }
      }
    }
  }

  const finalAlpha = applyOccluders(rebuilt, width, height, personMasks, hardwareMasks, personDilatePx, hardwareDilatePx);
  const excludedOutliers = acceptedBoxes.filter((_, index) => excludedSet.has(index));
  return {
    applied: true,
    alpha: finalAlpha,
    keptPanes,
    inferredPanes,
    excludedOutliers,
    excludedOpenSlots,
    coverage: maskCoverage(finalAlpha),
  };
}
