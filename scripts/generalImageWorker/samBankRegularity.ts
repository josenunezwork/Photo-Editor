/**
 * Spatial bank regularity filter for repeated-pane / multi-aperture SAM text detections.
 *
 * When SAM matches many repeated apertures (e.g. a 12x4 locker bank plus background wall windows),
 * this module clusters the dominant perspective lattice, drops shape/spatial/luminance outliers
 * (such as bright square wall windows), infers missing closed cells only when their surrounding
 * frame signature matches the closed panes (rejecting open doorless cubbies), and subtracts
 * overlapping person masks (dilated) and protruding hardware masks (keypads, handles).
 */
import { erodeBinaryMask, samMaskSubtract } from './samMaskCleanup';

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
  /** Pixels to dilate hardware masks (keypads, handles) before subtracting from editable panes (default 3). */
  readonly hardwareDilatePx?: number;
  /** Pixels to erode each pane mask inward clear of surrounding frames/rails (default adaptive: 2 px for panes >= 24 px, 1 px for >= 12 px, 0 below). */
  readonly paneErodePx?: number;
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

export const SAM_BANK_MIN_INSTANCES = 4;
const MIN_BANK_INSTANCES = SAM_BANK_MIN_INSTANCES;
const MAX_PERSPECTIVE_TAPER = 0.28;
const MAX_EXTRAPOLATED_COLUMNS = 16;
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

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function verifyInferredSlot(
  predRect: SamBankRect,
  peerRects: readonly SamBankRect[],
  sourceRgba: Uint8Array,
  width: number,
  height: number,
  medianTopRailLum: number | null,
  medianBankLuma: number | null,
): boolean {
  if (predRect.width < 4 || predRect.height < 4) return false;
  const rail = topRailMeanLuma(sourceRgba, width, height, predRect);
  const missingDoorRail = medianTopRailLum !== null && medianTopRailLum >= 0.12 && rail !== null && rail < medianTopRailLum * OPEN_CUBBY_TOP_RAIL_RATIO;
  const slotLuma = rectMeanLuma(sourceRgba, width, height, predRect);
  const brightExterior = medianBankLuma !== null && medianBankLuma < DARK_BANK_LUMA_CEILING && slotLuma > BRIGHT_EXTERIOR_LUMA;
  if (missingDoorRail || brightExterior) return false;

  const candInterior = measureInteriorStats(sourceRgba, width, height, predRect);
  const candSides = measureSideEvidence(sourceRgba, width, height, predRect);
  if (!candInterior) return false;

  const peerInteriors = peerRects
    .map(rect => measureInteriorStats(sourceRgba, width, height, rect))
    .filter((item): item is PaneInteriorStats => item !== null);
  const peerSideList = peerRects.map(rect => measureSideEvidence(sourceRgba, width, height, rect));
  if (peerInteriors.length === 0) return false;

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

  return supportedSides >= MIN_INFERRED_EDGE_SIDES && interiorMatches;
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
  const hardwareDilatePx = input.hardwareDilatePx ?? 3;
  const requestedPaneErodePx = input.paneErodePx;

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

  // 3. Keep the largest spatially contiguous bank of columns (allowing 1 skipped interior column while rejecting disconnected clusters).
  const pitches: number[] = [];
  for (let i = 1; i < columns.length; i += 1) {
    pitches.push(columns[i]!.cx - columns[i - 1]!.cx);
  }
  const medianPitch = median(pitches);
  const maxGap = Math.max(medianWidth * 2.8, medianPitch * 2.35);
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

  // 4. Determine row count from columns and fit 1st-order perspective row, width, and column-pitch models.
  for (const col of bankColumns) col.items.sort((a, b) => a.cy - b.cy);
  const columnCounts = bankColumns.map(col => col.items.length);
  let rowCount = Math.max(...columnCounts);
  const fullColumns = rowCount >= 2 ? bankColumns.filter(col => col.items.length === rowCount) : [];
  const fullColumnsAligned = fullColumns.length >= 2 && (() => {
    for (let r = 0; r < rowCount; r += 1) {
      for (let i = 1; i < fullColumns.length; i += 1) {
        const dx = Math.max(1, fullColumns[i]!.cx - fullColumns[i - 1]!.cx);
        const dy = Math.abs(fullColumns[i]!.items[r]!.cy - fullColumns[i - 1]!.items[r]!.cy);
        if (dy / dx > 0.45) return false;
      }
    }
    return true;
  })();

  const rowTopModels: LinearModel[] = [];
  const rowHeightModels: LinearModel[] = [];
  if (fullColumnsAligned) {
    for (let r = 0; r < rowCount; r += 1) {
      const topPts = fullColumns.map(col => [col.cx, col.items[r]!.box.bbox.y] as const);
      const heightPts = fullColumns.map(col => [col.cx, col.items[r]!.box.bbox.height] as const);
      rowTopModels.push(fitLine(topPts));
      rowHeightModels.push(fitLine(heightPts));
    }
  } else {
    // Sparse seed fallback (< 2 full columns): cluster detections into rows by cy proximity and fit perspective lines.
    const allBankItems = bankColumns.flatMap(col => col.items).sort((a, b) => a.cy - b.cy);
    interface RowCluster { cy: number; items: (typeof enriched[number])[] }
    const rowClusters: RowCluster[] = [];
    const rowMergeTol = Math.max(2, medianHeight * 0.55);
    for (const item of allBankItems) {
      let bestRow: RowCluster | null = null;
      let bestDist = Infinity;
      for (const cluster of rowClusters) {
        const dist = Math.abs(item.cy - cluster.cy);
        if (dist <= rowMergeTol && dist < bestDist) {
          bestDist = dist;
          bestRow = cluster;
        }
      }
      if (bestRow) {
        bestRow.items.push(item);
        bestRow.cy = bestRow.items.reduce((sum, entry) => sum + entry.cy, 0) / bestRow.items.length;
      } else {
        rowClusters.push({ cy: item.cy, items: [item] });
      }
    }
    rowClusters.sort((a, b) => a.cy - b.cy);
    rowCount = rowClusters.length;
    if (rowCount < 2) return fallback();

    const fittedTops: (LinearModel | null)[] = [];
    const fittedHeights: (LinearModel | null)[] = [];
    const ySlopePts: (readonly [number, number])[] = [];
    const hSlopePts: (readonly [number, number])[] = [];
    for (let r = 0; r < rowClusters.length; r += 1) {
      const cluster = rowClusters[r]!;
      const distinctXs = new Set(cluster.items.map(item => Math.round(item.cx / Math.max(1, colMergeTol))));
      if (distinctXs.size >= 2) {
        const topModel = fitLine(cluster.items.map(item => [item.cx, item.box.bbox.y] as const));
        const heightModel = fitLine(cluster.items.map(item => [item.cx, item.box.bbox.height] as const));
        fittedTops.push(topModel);
        fittedHeights.push(heightModel);
        ySlopePts.push([r, topModel.slope]);
        hSlopePts.push([r, heightModel.slope]);
      } else {
        fittedTops.push(null);
        fittedHeights.push(null);
      }
    }
    const ySlopeByRow = fitLine(ySlopePts);
    const hSlopeByRow = fitLine(hSlopePts);
    for (let r = 0; r < rowClusters.length; r += 1) {
      const cluster = rowClusters[r]!;
      if (fittedTops[r] && fittedHeights[r]) {
        rowTopModels.push(fittedTops[r]!);
        rowHeightModels.push(fittedHeights[r]!);
      } else {
        const rowYSlope = ySlopePts.length > 0 ? clamp(evalLine(ySlopeByRow, r), -0.35, 0.35) : 0;
        const rowHSlope = hSlopePts.length > 0 ? clamp(evalLine(hSlopeByRow, r), -0.35, 0.35) : 0;
        const meanCx = cluster.items.reduce((sum, item) => sum + item.cx, 0) / cluster.items.length;
        const meanY = cluster.items.reduce((sum, item) => sum + item.box.bbox.y, 0) / cluster.items.length;
        const meanH = cluster.items.reduce((sum, item) => sum + item.box.bbox.height, 0) / cluster.items.length;
        rowTopModels.push({ slope: rowYSlope, intercept: meanY - rowYSlope * meanCx });
        rowHeightModels.push({ slope: rowHSlope, intercept: meanH - rowHSlope * meanCx });
      }
    }
  }

  // Fit 1st-order perspective column width and column pitch slopes (clamped to +-28% gradual taper).
  const unclippedBankWidthPts: (readonly [number, number])[] = [];
  const distinctWidthCols = new Set<number>();
  for (let c = 0; c < bankColumns.length; c += 1) {
    for (const item of bankColumns[c]!.items) {
      if (!item.edgeClipped) {
        unclippedBankWidthPts.push([item.cx, item.box.bbox.width]);
        distinctWidthCols.add(c);
      }
    }
  }
  const colWidthModel: LinearModel = distinctWidthCols.size >= 2
    ? fitLine(unclippedBankWidthPts)
    : { slope: 0, intercept: medianWidth };
  const predictColWidth = (cx: number): number => clamp(
    evalLine(colWidthModel, cx),
    medianWidth * (1 - MAX_PERSPECTIVE_TAPER),
    medianWidth * (1 + MAX_PERSPECTIVE_TAPER),
  );
  const predictRowHeight = (r: number, cx: number): number => clamp(
    evalLine(rowHeightModels[r]!, cx),
    Math.max(4, medianHeight * (1 - MAX_PERSPECTIVE_TAPER)),
    medianHeight * (1 + MAX_PERSPECTIVE_TAPER),
  );

  const bankPitches: number[] = [];
  const pitchPts: (readonly [number, number])[] = [];
  for (let i = 1; i < bankColumns.length; i += 1) {
    const dx = bankColumns[i]!.cx - bankColumns[i - 1]!.cx;
    bankPitches.push(dx);
  }
  const bankMedianPitch = median(bankPitches);
  for (let i = 1; i < bankColumns.length; i += 1) {
    const dx = bankColumns[i]!.cx - bankColumns[i - 1]!.cx;
    if (dx >= bankMedianPitch * 0.65 && dx <= bankMedianPitch * 1.45) {
      pitchPts.push([(bankColumns[i]!.cx + bankColumns[i - 1]!.cx) / 2, dx]);
    }
  }
  const pitchModel: LinearModel = pitchPts.length >= 2
    ? fitLine(pitchPts)
    : { slope: 0, intercept: bankMedianPitch };
  const predictPitch = (cx: number): number => clamp(
    evalLine(pitchModel, cx),
    bankMedianPitch * (1 - MAX_PERSPECTIVE_TAPER),
    bankMedianPitch * (1 + MAX_PERSPECTIVE_TAPER),
  );

  // Reconstruct any skipped interior columns between detected bank columns so missing full columns stay on the lattice.
  interface LatticeColumn {
    readonly cx: number;
    readonly items: readonly (typeof enriched[number])[];
    readonly virtual: boolean;
  }
  const latticeColumns: LatticeColumn[] = [];
  for (let i = 0; i < bankColumns.length; i += 1) {
    if (i > 0) {
      const prevCx = bankColumns[i - 1]!.cx;
      const currCx = bankColumns[i]!.cx;
      const dx = currCx - prevCx;
      const localPitch = predictPitch((prevCx + currCx) / 2);
      const steps = Math.round(dx / Math.max(1, localPitch));
      if (steps >= 2 && steps <= 3 && Math.abs(dx / steps - localPitch) <= localPitch * 0.35) {
        for (let s = 1; s < steps; s += 1) {
          latticeColumns.push({ cx: prevCx + (dx * s) / steps, items: [], virtual: true });
        }
      }
    }
    latticeColumns.push({ cx: bankColumns[i]!.cx, items: bankColumns[i]!.items, virtual: false });
  }

  // Assign each box in each lattice column to its nearest lattice row.
  const grid = new Map<string, (typeof enriched[number])>();
  const slotKey = (c: number, r: number) => `${c}:${r}`;
  for (let c = 0; c < latticeColumns.length; c += 1) {
    const col = latticeColumns[c]!;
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
    for (let c = 0; c < latticeColumns.length; c += 1) {
      const col = latticeColumns[c]!;
      if (col.items.length === 0) continue;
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
  const allDetectedPeerRects = Array.from(grid.values()).map(item => item.box.bbox);

  for (let c = 0; c < latticeColumns.length; c += 1) {
    const col = latticeColumns[c]!;
    const colEntries = Array.from({ length: rowCount }, (_, r) => grid.get(slotKey(c, r))).filter((v): v is (typeof enriched[number]) => v !== undefined);
    const colWidth = colEntries.length > 0 ? median(colEntries.map(item => item.box.bbox.width)) : predictColWidth(col.cx);
    const colLeft = colEntries.length > 0 ? median(colEntries.map(item => item.box.bbox.x)) : col.cx - colWidth / 2;

    for (let r = 0; r < rowCount; r += 1) {
      const predY = Math.max(0, Math.round(evalLine(rowTopModels[r]!, col.cx)));
      const predH = Math.max(4, Math.round(col.virtual ? predictRowHeight(r, col.cx) : evalLine(rowHeightModels[r]!, col.cx)));
      const predX = Math.max(0, Math.round(colLeft));
      const predRight = Math.min(width, Math.round(colLeft + colWidth));
      const predW = Math.max(4, predRight - predX);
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
        const directNeighbours: SamBankRect[] = [];
        for (const [dc, dr] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const nb = grid.get(slotKey(c + dc, r + dr));
          if (nb) directNeighbours.push(nb.box.bbox);
        }
        const peerRects: readonly SamBankRect[] = directNeighbours.length >= 2
          ? directNeighbours
          : allDetectedPeerRects;
        if (!verifyInferredSlot(predRect, peerRects, sourceRgba, width, height, medianTopRailLum, medianBankLuma)) {
          excludedOpenSlots.push({ col: c, row: r, bbox: predRect });
          continue;
        }
        const inferredSlot: SamBankPaneSlot = { col: c, row: r, bbox: predRect, inferred: true, score: null };
        inferredPanes.push(inferredSlot);
        keptPanes.push(inferredSlot);
      }
    }
  }

  // 5b. Outward perspective column extension (only when source pixels exist and at least half of the column's slots verify).
  if (sourceRgba && allDetectedPeerRects.length >= MIN_BANK_INSTANCES) {
    const minVerifiedPerColumn = Math.max(2, Math.ceil(rowCount * 0.5));
    const probeColumn = (
      curCx: number,
      stepPitch: number,
      direction: -1 | 1,
      colIndex: number,
    ): Readonly<{ cx: number; slots: SamBankPaneSlot[] }> => {
      const baseCx = curCx + direction * stepPitch;
      const maxSnap = Math.min(14, Math.max(4, Math.round(stepPitch * 0.18)));
      let bestCx = baseCx;
      let bestSlots: SamBankPaneSlot[] = [];
      let bestEdgeScore = -1;
      for (let shift = 0; shift <= maxSnap; shift += 2) {
        const offsets = shift === 0 ? [0] : [-shift, shift];
        for (const dx of offsets) {
          const candCx = baseCx + dx;
          const predW = predictColWidth(candCx);
          const rawLeft = candCx - predW / 2;
          const rawRight = candCx + predW / 2;
          if (rawRight <= 4 || rawLeft >= width - 4) continue;
          const predX = Math.max(0, Math.round(rawLeft));
          const predRight = Math.min(width, Math.round(rawRight));
          const clampedW = predRight - predX;
          if (clampedW < Math.max(4, predW * 0.4)) continue;

          const verifiedSlots: SamBankPaneSlot[] = [];
          let edgeScore = 0;
          for (let r = 0; r < rowCount; r += 1) {
            const predY = Math.max(0, Math.round(evalLine(rowTopModels[r]!, candCx)));
            const predH = Math.max(4, Math.round(predictRowHeight(r, candCx)));
            const clampedH = Math.min(height - predY, predH);
            if (clampedH < Math.max(4, predH * 0.6)) continue;
            const predRect: SamBankRect = { x: predX, y: predY, width: clampedW, height: clampedH };
            if (verifyInferredSlot(predRect, allDetectedPeerRects, sourceRgba, width, height, medianTopRailLum, medianBankLuma)) {
              verifiedSlots.push({ col: colIndex, row: r, bbox: predRect, inferred: true, score: null });
              const sides = measureSideEvidence(sourceRgba, width, height, predRect);
              edgeScore += (sides.left?.contrast ?? 0) + (sides.right?.contrast ?? 0);
            }
          }
          if (verifiedSlots.length > bestSlots.length || (verifiedSlots.length === bestSlots.length && edgeScore > bestEdgeScore)) {
            bestSlots = verifiedSlots;
            bestEdgeScore = edgeScore;
            bestCx = candCx;
          }
        }
      }
      return { cx: bestCx, slots: bestSlots };
    };
    const extendSide = (direction: -1 | 1): void => {
      let curCx = direction < 0 ? latticeColumns[0]!.cx : latticeColumns[latticeColumns.length - 1]!.cx;
      let lastStep = predictPitch(curCx);
      let colIndex = direction < 0 ? -1 : latticeColumns.length;
      for (let step = 0; step < MAX_EXTRAPOLATED_COLUMNS; step += 1) {
        const modelStep = predictPitch(curCx);
        // When pitch slope is unavailable (< 3 columns), track the last snapped pitch to follow oblique perspective taper.
        const stepPitch = pitchPts.length >= 2 ? modelStep : lastStep;
        const probed = probeColumn(curCx, stepPitch, direction, colIndex);
        if (probed.slots.length === 0) break;
        if (probed.slots.length < minVerifiedPerColumn) {
          // A column with an open cubby or partial occluder may verify only 1 slot; accept it only if the next column confirms the bank continues.
          const lookaheadPitch = pitchPts.length >= 2 ? predictPitch(probed.cx) : stepPitch;
          const next = probeColumn(probed.cx, lookaheadPitch, direction, colIndex + direction);
          if (next.slots.length < minVerifiedPerColumn) break;
        }
        for (const slot of probed.slots) {
          inferredPanes.push(slot);
          keptPanes.push(slot);
        }
        const actualStep = Math.abs(probed.cx - curCx);
        if (actualStep >= bankMedianPitch * (1 - MAX_PERSPECTIVE_TAPER) && actualStep <= bankMedianPitch * (1 + MAX_PERSPECTIVE_TAPER)) {
          lastStep = actualStep;
        }
        curCx = probed.cx;
        colIndex += direction;
      }
    };
    extendSide(-1);
    extendSide(1);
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

  // Erode each kept pane inward clear of surrounding frames and keypad bezels before subtracting occluders.
  const medianMinDim = keptPanes.length > 0
    ? median(keptPanes.map(pane => Math.min(pane.bbox.width, pane.bbox.height)))
    : 0;
  const adaptiveErode = medianMinDim >= 24 ? 2 : medianMinDim >= 12 ? 1 : 0;
  const paneErodePx = requestedPaneErodePx !== undefined ? Math.max(0, Math.floor(requestedPaneErodePx)) : adaptiveErode;
  let erodedRebuilt: Uint8Array = rebuilt;
  for (let r = paneErodePx; r >= 1; r -= 1) {
    const candidate = erodeBinaryMask(rebuilt, width, height, r);
    if (candidate.some(value => value > 0)) {
      erodedRebuilt = candidate;
      break;
    }
  }
  const finalAlpha = applyOccluders(erodedRebuilt, width, height, personMasks, hardwareMasks, personDilatePx, hardwareDilatePx);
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
