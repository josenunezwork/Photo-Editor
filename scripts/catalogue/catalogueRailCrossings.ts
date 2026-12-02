import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  fitRailCrossing, MAX_RAIL_CROP_AREA, MAX_RAIL_SPAN, missesWitnessedRail, renderRailExtrusion, replayRailExtrusion,
  type RailExtrusion, type RailGeometry,
} from '@/lib/automation/generalImage/sources/railExtrusion';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { maskCrop } from '../engine-eval/removalMaskAtlas';
import type { RailContinuity } from './shopReadyRubric';

const FLANK_OFFSET = 5;
const FLANK_CLEARANCE = 9;
const STRIP_STEP = 4;
const STRIP_RADII = [8, 15];
const SEAM = 3;

// Near-axis directions come first so nearly parallel hypotheses do not multiply work on one crossing.
const SLOPES = [0, -1/8, 1/8, -1/4, 1/4, -1/2, 1/2, -3/4, 3/4, -1, 1];

interface Strip {
  readonly roi: PixelRect;
  readonly rail: RailExtrusion;
}

function geometryAt(horizontal: boolean, slope: number, line: number, start: number, end: number, radius: number): RailGeometry {
  const unit = Math.hypot(1, slope);
  const tx = (horizontal ? 1 : slope) / unit;
  const ty = (horizontal ? slope : 1) / unit;
  const along = (major: number) => major * unit + slope * line / unit;
  const center = (horizontal ? line : -line) / unit;
  const halfWidth = radius / unit + 1;
  return { tx, ty, left: along(start) - FLANK_OFFSET, right: along(end - 1) + FLANK_OFFSET,
    first: Math.floor(center - halfWidth), last: Math.ceil(center + halfWidth) };
}

function bounds(rail: RailGeometry, width: number, height: number): PixelRect {
  const { left, right, first, last, tx, ty } = rail;
  const corners = [left - 5, right + 5].flatMap(u => [first, last].map(v => [tx * u - ty * v, ty * u + tx * v] as const));
  const x = Math.max(0, Math.floor(Math.min(...corners.map(p => p[0]))));
  const y = Math.max(0, Math.floor(Math.min(...corners.map(p => p[1]))));
  return { x, y, width: Math.min(width, Math.ceil(Math.max(...corners.map(p => p[0]))) + 2) - x,
    height: Math.min(height, Math.ceil(Math.max(...corners.map(p => p[1]))) + 2) - y };
}

function localGeometry(rail: RailGeometry, x: number, y: number): RailGeometry {
  const u = rail.tx * x + rail.ty * y, v = -rail.ty * x + rail.tx * y;
  return { tx: rail.tx, ty: rail.ty, left: rail.left - u, right: rail.right - u, first: rail.first - v, last: rail.last - v };
}

function weight(rail: RailGeometry, x: number, y: number): number {
  const { tx, ty, left, right, first, last } = rail;
  const u = tx * x + ty * y;
  if (u < left + 2 || u > right - 2) return 0;
  const v = -ty * x + tx * y;
  const t = Math.max(0, Math.min(1, Math.min(v - first, last - v) / SEAM));
  return t * t * (3 - 2 * t);
}

function cropAt(raster: Raster, roi: PixelRect) {
  return { ...roi, roi, data: sliceDestinationRoi(raster, roi) };
}

function luma(data: Uint8Array, pixel: number) {
  return 0.299 * data[4 * pixel]! + 0.587 * data[4 * pixel + 1]! + 0.114 * data[4 * pixel + 2]!;
}

function hasInteriorEndpoint(source: Raster, draft: Raster, proposed: Raster, writable: Uint8Array, rail: RailExtrusion,
  grid?: { toGridX: (x: number) => number; toGridY: (y: number) => number },
) {
  const { tx, ty, left, right, first, last } = rail;
  const pixel = (u: number, v: number) => {
    const px = tx * u - ty * v, py = ty * u + tx * v;
    const x = Math.round(grid ? grid.toGridX(px) : px), y = Math.round(grid ? grid.toGridY(py) : py);
    return x >= 0 && x < draft.width && y >= 0 && y < draft.height ? y * draft.width + x : -1;
  };
  for (let u = Math.ceil(left + 8); u <= right - 8; u++) {
    let supporting = 0;
    let crossMin = Infinity, crossMax = -Infinity;
    for (let v = Math.ceil(first + SEAM); v <= last - SEAM; v++) {
      const a = pixel(u - 2, v), b = pixel(u + 2, v);
      if (writable[a] !== 255 || writable[b] !== 255) continue;
      const before = luma(draft.data, a), after = luma(draft.data, b);
      const jump = before - after;
      if (Math.abs(jump) < 18) continue;
      const sourceJump = luma(source.data, a) - luma(source.data, b);
      const expectedJump = luma(proposed.data, a) - luma(proposed.data, b);
      if (sourceJump * Math.sign(jump) < 9 || Math.abs(jump - expectedJump) < 18) continue;
      supporting++;
      crossMin = Math.min(crossMin, before, after);
      crossMax = Math.max(crossMax, before, after);
    }
    // A source-backed transverse termination is evidence against a continuous profile.
    if (supporting >= 3 && crossMax - crossMin >= 28) return true;
  }
  return false;
}

/** Drop flat flanks before allocating a fitter crop. The profile witness makes the actual decision. */
function hasFlankContrast(source: Raster, rail: RailGeometry, u: number): boolean {
  let previous = -1;
  for (let v = rail.first; v <= rail.last; v++) {
    const x = Math.round(rail.tx * u - rail.ty * v), y = Math.round(rail.ty * u + rail.tx * v);
    if (x < 0 || x >= source.width || y < 0 || y >= source.height) continue;
    const offset = 4 * (y * source.width + x);
    if (source.data[offset + 3] !== 255) {
      previous = -1;
      continue;
    }
    if (previous >= 0 && [0, 1, 2].some(c => Math.abs(source.data[offset + c]! - source.data[previous + c]!) >= 6)) return true;
    previous = offset;
  }
  return false;
}

export function findCatalogueRailCrossings(source: Raster, matte: ResolvedMatte, permission: Uint8Array, protectedPixels?: Uint8Array) {
  const { roi, alpha } = matte;
  const { x: x0, y: y0, width, height } = roi;
  const sw = source.width;
  const excluded = maskCrop(permission, sw, roi);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      excluded[i] = Math.max(excluded[i]!, alpha[i]!, protectedPixels?.[(y + y0) * sw + x + x0] ?? 0);
    }
  }
  const claimed = new Uint8Array(alpha.length);
  const strips: (Strip & { writable: Uint8Array })[] = [];
  const counts = { shortGaps: 0, wideGaps: 0, proposed: 0, oversized: 0, flatFlanks: 0,
    insufficientSupport: 0, overlapping: 0, fitCalls: 0, refused: 0 };
  let maxWindowPixels = 0;

  function inspect(geometry: RailGeometry) {
    const window = bounds(geometry, source.width, source.height);
    const area = window.width * window.height;
    counts.proposed++;
    if (area > MAX_RAIL_CROP_AREA) {
      counts.oversized++;
      return;
    }
    if (!hasFlankContrast(source, geometry, geometry.left) || !hasFlankContrast(source, geometry, geometry.right)) {
      counts.flatFlanks++;
      return;
    }
    const writable = new Uint8Array(area);
    const blocked = maskCrop(permission, sw, window);
    let covered = 0, unclaimed = 0;
    const local = localGeometry(geometry, window.x, window.y);
    for (let y = 0; y < window.height; y++) {
      for (let x = 0; x < window.width; x++) {
        const globalX = window.x + x, globalY = window.y + y;
        const pixel = globalY * sw + globalX;
        const i = y * window.width + x;
        blocked[i] = Math.max(blocked[i]!, protectedPixels?.[pixel] ?? 0);
        const mx = globalX - x0, my = globalY - y0;
        if (mx < 0 || my < 0 || mx >= width || my >= height) continue;
        const m = my * width + mx;
        blocked[i] = Math.max(blocked[i]!, alpha[m]!);
        if (alpha[m] !== 255 || permission[pixel] !== 255 || protectedPixels?.[pixel] || source.data[4 * pixel + 3] !== 255
          || !weight(local, x, y)) continue;
        writable[i] = 255;
        if (claimed[m]) covered++;
        else unclaimed++;
      }
    }
    if (covered > unclaimed) {
      counts.overlapping++;
      return;
    }
    if (unclaimed < 24) {
      counts.insufficientSupport++;
      return;
    }
    counts.fitCalls++;
    maxWindowPixels = Math.max(maxWindowPixels, area);
    const crop = cropAt(source, window);
    const rail = fitRailCrossing(crop, blocked, local);
    if (!rail) {
      counts.refused++;
      return;
    }
    for (let y = 0; y < window.height; y++) {
      for (let x = 0; x < window.width; x++) {
        if (writable[y * window.width + x]) claimed[(y + window.y - y0) * width + x + window.x - x0] = 1;
      }
    }
    strips.push({ roi: window, rail, writable });
  }

  // Project each narrow strip onto its tangent. A rolling sum reuses the overlap
  // between strips. A gap needs clean witness room across the entire strip.
  for (const horizontal of [true, false]) {
    const major = horizontal ? width : height;
    const minor = horizontal ? height : width;
    const majorOffset = horizontal ? x0 : y0;
    const minorOffset = horizontal ? y0 : x0;
    for (const slope of SLOPES) {
      if (!horizontal && Math.abs(slope) === 1) continue;
      const shear = Int32Array.from({ length: major }, (_, i) => Math.round(slope * (majorOffset + i)));
      const first = -Math.max(shear[0]!, shear[major - 1]!);
      const last = minor - 1 - Math.min(shear[0]!, shear[major - 1]!);
      for (const radius of STRIP_RADII) {
        const occupied = new Int16Array(major);
        function accumulate(line: number, delta: number) {
          for (let i = 0; i < major; i++) {
            const j = line + shear[i]!;
            if (j < 0 || j >= minor) continue;
            occupied[i]! += delta * Number(excluded[horizontal ? j * width + i : i * width + j] !== 0);
          }
        }
        for (let line = first - radius; line <= first + radius; line++) accumulate(line, 1);
        for (let line = first; line <= last; line += STRIP_STEP) {
          for (let i = 0; i < major;) {
            while (i < major && !occupied[i]) i++;
            const start = i;
            if (start === major) break;
            let end = i + 1;
            for (i++; i < major && i - end < FLANK_CLEARANCE; i++) {
              if (occupied[i]) end = i + 1;
            }
            const span = (end - start - 1) * Math.hypot(1, slope);
            if (span < 5) {
              counts.shortGaps++;
              continue;
            }
            if (span > MAX_RAIL_SPAN) {
              counts.wideGaps++;
              continue;
            }
            inspect(geometryAt(horizontal, slope, line + minorOffset, start + majorOffset, end + majorOffset, radius));
          }
          for (let k = 0; k < STRIP_STEP; k++) {
            accumulate(line - radius + k, -1);
            accumulate(line + radius + 1 + k, 1);
          }
        }
      }
    }
  }
  return { strips, counts: { ...counts, crossingsFound: strips.length, maxWindowPixels } };
}

function projectWindow(roi: PixelRect, scaleX: number, scaleY: number) {
  const x = Math.floor(roi.x * scaleX), y = Math.floor(roi.y * scaleY);
  const window = { x, y, width: Math.ceil((roi.x + roi.width) * scaleX) - x,
    height: Math.ceil((roi.y + roi.height) * scaleY) - y };
  return {
    x, y, window,
    mapX: (col: number) => (col + x + 0.5) / scaleX - 0.5 - roi.x,
    mapY: (row: number) => (row + y + 0.5) / scaleY - 0.5 - roi.y,
    toGridX: (col: number) => (col + roi.x + 0.5) * scaleX - 0.5 - x,
    toGridY: (row: number) => (row + roi.y + 0.5) * scaleY - 0.5 - y,
  };
}

function composite(
  source: Raster, draft: Raster, matte: ResolvedMatte, working: Raster, strips: readonly Strip[],
  permission: Uint8Array, protectedPixels?: Uint8Array,
) {
  const scaleX = source.width / working.width, scaleY = source.height / working.height;
  const native = scaleX !== 1 || scaleY !== 1;
  let data: Uint8Array | undefined;
  const coverage = new Map<number, number>();
  let crossingsExtruded = 0;
  let interiorEndpoints = 0;
  for (const { roi, rail } of strips) {
    const grid = projectWindow(roi, scaleX, scaleY);
    const { x, y, window, mapX, mapY } = grid;
    const crop = cropAt(source, window);
    const blocked = maskCrop(permission, source.width, window);
    const alpha = new Uint8Array(blocked.length);
    for (let row = 0; row < window.height; row++) {
      for (let col = 0; col < window.width; col++) {
        const i = row * window.width + col, pixel = (row + y) * source.width + col + x;
        if (protectedPixels?.[pixel]) {
          blocked[i] = 255;
          continue;
        }
        if (blocked[i] !== 255 || !weight(rail, mapX(col), mapY(row))) continue;
        const mx = Math.round(mapX(col) + roi.x) - matte.roi.x;
        const my = Math.round(mapY(row) + roi.y) - matte.roi.y;
        if (mx < 0 || my < 0 || mx >= matte.roi.width || my >= matte.roi.height
          || matte.alpha[my * matte.roi.width + mx] !== 255 || draft.data[4 * pixel + 3] !== 255) continue;
        alpha[i] = 255;
      }
    }
    const rendered = native ? replayRailExtrusion(crop, alpha, blocked, rail, mapX, mapY, true)
      : renderRailExtrusion(crop, alpha, rail);
    if (native && hasInteriorEndpoint(crop, cropAt(draft, window), rendered, alpha, rail, grid)) {
      interiorEndpoints++;
      continue;
    }
    let wrote = false;
    for (let row = 0; row < window.height; row++) {
      for (let col = 0; col < window.width; col++) {
        const i = row * window.width + col;
        if (alpha[i] !== 255 || crop.data[4 * i + 3] !== 255) continue;
        const pixel = (row + y) * source.width + col + x;
        const fade = weight(rail, mapX(col), mapY(row));
        if ((coverage.get(pixel) ?? 0) >= fade) continue;
        for (let c = 0; c < 3; c++) {
          const k = 4 * pixel + c;
          const before = draft.data[k]!;
          const after = encodeLinear((1 - fade) * SRGB8_TO_LINEAR[before]! + fade * SRGB8_TO_LINEAR[rendered.data[4 * i + c]!]!);
          if (after === before && !data) continue;
          data ??= draft.data.slice();
          data[k] = after;
          wrote ||= before !== after;
        }
        coverage.set(pixel, fade);
      }
    }
    crossingsExtruded += Number(wrote);
  }
  const raster = data ? { ...draft, data } : draft;
  let changed = 0;
  if (data) for (const p of coverage.keys()) {
    const i = p * 4;
    changed += Number(data[i] !== draft.data[i] || data[i + 1] !== draft.data[i + 1] || data[i + 2] !== draft.data[i + 2]);
  }
  return { raster, changed, crossingsExtruded, interiorEndpoints };
}

function railContinuity(strips: readonly Strip[], working: Raster, source: Raster, draft: Raster,
  permission: Uint8Array, protectedPixels?: Uint8Array): RailContinuity {
  const sx = source.width / working.width, sy = source.height / working.height;
  let witnessed = 0, minEnergyRetention = 1;
  for (const { roi, rail } of strips) {
    if (rail.junction) continue;
    const grid = projectWindow(roi, sx, sy);
    const { x, y, window, mapX, mapY } = grid;
    const crop = cropAt(source, window);
    const excluded = maskCrop(permission, source.width, window);
    const valid = new Uint8Array(window.width * window.height);
    for (let row = 0; row < window.height; row++) for (let col = 0; col < window.width; col++) {
      const p = (row + y) * source.width + col + x;
      if (protectedPixels?.[p]) excluded[row * window.width + col] = 255;
      if (permission[p] === 255 && !protectedPixels?.[p] && source.data[4 * p + 3] === 255
        && weight(rail, mapX(col), mapY(row)) >= 0.75) valid[row * window.width + col] = 255;
    }
    const proposed = sx === 1 && sy === 1 ? renderRailExtrusion(crop, valid, rail)
      : replayRailExtrusion(crop, valid, excluded, rail, mapX, mapY, true);
    if ((sx !== 1 || sy !== 1) && hasInteriorEndpoint(crop, cropAt(draft, window), proposed, valid, rail, grid)) continue;
    const normalX = Number(Math.abs(rail.ty) > Math.abs(rail.tx));
    const normalY = 1 - normalX;
    const stride = normalX + normalY * window.width;
    const step = normalX + normalY * source.width;
    const sliceScore = (expE: number, actE: number, dotProduct: number) => {
      const alignment = actE > 0 ? Math.max(0, dotProduct) / Math.sqrt(expE * actE) : 0;
      const contrast = Math.sqrt(actE / expE);
      return contrast >= 0.65 ? alignment : alignment * (contrast / 0.65);
    };
    let expectedEnergy = 0, actualEnergy = 0, dot = 0, samples = 0;
    const major = normalX ? window.height : window.width;
    const minor = normalX ? window.width : window.height;
    const sliceRetentions: number[] = [];
    for (let u = 0; u < major; u++) {
      let sExp = 0, sAct = 0, sDot = 0, sCount = 0;
      for (let v = 1; v < minor - 1; v++) {
        const row = normalX ? u : v;
        const col = normalX ? v : u;
        const i = row * window.width + col;
        if (!valid[i] || !valid[i - stride] || !valid[i + stride]) continue;
        const expected = luma(proposed.data, i + stride) - luma(proposed.data, i - stride);
        if (Math.abs(expected) < 10) continue;
        const p = (row + y) * draft.width + col + x;
        const actual = luma(draft.data, p + step) - luma(draft.data, p - step);
        expectedEnergy += expected ** 2;
        actualEnergy += actual ** 2;
        dot += expected * actual;
        samples++;
        sExp += expected ** 2;
        sAct += actual ** 2;
        sDot += expected * actual;
        sCount++;
      }
      if (sCount >= 2 && sExp > 0) sliceRetentions.push(sliceScore(sExp, sAct, sDot));
    }
    if (samples < 24) continue;
    witnessed++;
    // Directional profile continuity gated by minimum rail contrast avoids penalizing natural
    // lighting falloff or resampling softness. Using the 25th-percentile longitudinal slice score
    // also tolerates a narrow perpendicular door seam crossing an intact upright while still
    // rejecting any real break across the span.
    const pooled = sliceScore(expectedEnergy, actualEnergy, dot);
    let retention = pooled;
    if (sliceRetentions.length >= 8) {
      sliceRetentions.sort((a, b) => a - b);
      retention = Math.max(pooled, sliceRetentions[Math.floor(sliceRetentions.length * 0.25)]!);
    }
    minEnergyRetention = Math.min(minEnergyRetention, retention);
  }
  return { witnessed, minEnergyRetention };
}

interface CatalogueRailInput {
  working: Raster; draft: Raster; matte: ResolvedMatte; permission: Uint8Array; protectedPixels?: Uint8Array;
  native?: { source: Raster; draft: Raster; permission: Uint8Array; protectedPixels?: Uint8Array };
}

function railMeasurements({ working, permission, protectedPixels, native }: CatalogueRailInput, accepted: readonly Strip[]) {
  const measurePreview = (candidate: Raster) => railContinuity(accepted, working, working, candidate, permission, protectedPixels);
  return {
    measurePreview,
    measureNative: native
      ? (candidate: Raster) => railContinuity(accepted, working, native.source, candidate, native.permission, native.protectedPixels)
      : measurePreview,
  };
}

export function extrudeCatalogueCrossings(input: CatalogueRailInput) {
  const { working, draft, matte, permission, protectedPixels, native } = input;
  const start = performance.now();
  const { strips, counts } = findCatalogueRailCrossings(working, matte, permission, protectedPixels);
  let interiorEndpoints = 0;
  const accepted: Strip[] = [], missing: Strip[] = [];
  for (const strip of strips) {
    const { roi, rail, writable } = strip;
    const source = cropAt(working, roi);
    const existing = cropAt(draft, roi);
    const proposed = renderRailExtrusion(source, writable, rail);
    if (hasInteriorEndpoint(source, existing, proposed, writable, rail)) {
      interiorEndpoints++;
      continue;
    }
    accepted.push(strip);
    if (missesWitnessedRail(existing, proposed, { ...roi, x: 0, y: 0 }, writable, rail)) missing.push(strip);
  }
  const preview = composite(working, draft, matte, working, missing, permission, protectedPixels);
  const full = native
    ? composite(native.source, native.draft, matte, working, missing, native.permission, native.protectedPixels) : preview;
  return { preview: preview.raster, result: full.raster, ...railMeasurements(input, accepted),
    metrics: { ...counts, interiorEndpoints, nativeInteriorEndpoints: full.interiorEndpoints, existingFill: accepted.length - missing.length,
    crossingsExtruded: full.crossingsExtruded, previewChanged: preview.changed, nativeChanged: full.changed,
    milliseconds: performance.now() - start } };
}

export function measureCatalogueRails(input: CatalogueRailInput) {
  const { working, draft, matte, permission, protectedPixels } = input;
  const { strips } = findCatalogueRailCrossings(working, matte, permission, protectedPixels);
  const accepted = strips.filter(({ roi, rail, writable }) => {
    const source = cropAt(working, roi);
    const proposed = renderRailExtrusion(source, writable, rail);
    return !hasInteriorEndpoint(source, cropAt(draft, roi), proposed, writable, rail);
  });
  return railMeasurements(input, accepted);
}
