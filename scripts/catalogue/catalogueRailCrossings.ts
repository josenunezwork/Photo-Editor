import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  fitRailCrossing, MAX_RAIL_CROP_AREA, MAX_RAIL_SPAN, missesWitnessedRail, renderRailExtrusion, replayRailExtrusion,
  type RailExtrusion, type RailGeometry,
} from '@/lib/automation/generalImage/sources/railExtrusion';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { maskCrop } from '../engine-eval/removalMaskAtlas';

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
        if (alpha[m] !== 255 || permission[pixel] !== 255 || source.data[4 * pixel + 3] !== 255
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

function composite(
  source: Raster, draft: Raster, matte: ResolvedMatte, working: Raster, strips: readonly Strip[],
  permission: Uint8Array, protectedPixels?: Uint8Array,
) {
  const scaleX = source.width / working.width, scaleY = source.height / working.height;
  const native = scaleX !== 1 || scaleY !== 1;
  let data: Uint8Array | undefined;
  const coverage = new Map<number, number>();
  let crossingsExtruded = 0;
  for (const { roi, rail } of strips) {
    const x = Math.floor(roi.x * scaleX), y = Math.floor(roi.y * scaleY);
    const window = { x, y, width: Math.ceil((roi.x + roi.width) * scaleX) - x,
      height: Math.ceil((roi.y + roi.height) * scaleY) - y };
    const mapX = (col: number) => (col + x + 0.5) / scaleX - 0.5 - roi.x;
    const mapY = (row: number) => (row + y + 0.5) / scaleY - 0.5 - roi.y;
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
  return { raster, changed, crossingsExtruded };
}

export function extrudeCatalogueCrossings(input: {
  working: Raster; draft: Raster; matte: ResolvedMatte; permission: Uint8Array; protectedPixels?: Uint8Array;
  native?: { source: Raster; draft: Raster; permission: Uint8Array; protectedPixels?: Uint8Array };
}) {
  const { working, draft, matte, permission, protectedPixels, native } = input;
  const start = performance.now();
  const { strips, counts } = findCatalogueRailCrossings(working, matte, permission, protectedPixels);
  const missing = strips.filter(({ roi, rail, writable }) => {
    const proposed = renderRailExtrusion(cropAt(working, roi), writable, rail);
    return missesWitnessedRail(cropAt(draft, roi), proposed, { ...roi, x: 0, y: 0 }, writable, rail);
  });
  const preview = composite(working, draft, matte, working, missing, permission, protectedPixels);
  const full = native
    ? composite(native.source, native.draft, matte, working, missing, native.permission, native.protectedPixels) : preview;
  return { preview: preview.raster, result: full.raster, metrics: { ...counts, existingFill: strips.length - missing.length,
    crossingsExtruded: full.crossingsExtruded, previewChanged: preview.changed, nativeChanged: full.changed,
    milliseconds: performance.now() - start } };
}
