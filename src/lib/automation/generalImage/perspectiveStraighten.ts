import { applyHomography, homographyFromUnitSquare, invertHomography, type Homography, type QuadCorners } from '@/lib/homography';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { generalImageFramePreviewSize, generalImagePerspectivePreviewSize, parseGeneralImageFrameTransform, type GeneralImageRetainedFrame } from './framing';

const MAX_DETECTION_SIDE = 640;
const MAX_SLOPE = 0.36;
const SLOPE_STEP = 0.004;
const FIT_TOLERANCE = Math.tan(0.5 * Math.PI / 180);
/** Detection pixels added on every side of a search region, so an edge on the region's border still votes. */
export const PERSPECTIVE_REGION_MARGIN = 8;
const MIN_DETECTION_SIDE = 64;

/** A source-pixel rectangle that limits which vertical lines vote; outside lines are ignored. */
export type PerspectiveSearchRegion = Readonly<{ x: number; y: number; width: number; height: number }>;

type Line = Readonly<{ intercept: number; slope: number; support: number }>;
type Convergence = Readonly<{ roll: number; convergence: number; lines: readonly Line[] }>;

function sampleLuminance(image: RgbaImage, size: Size): Float32Array {
  const gray = new Float32Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) {
    const sy = (y + 0.5) * image.height / size.height - 0.5;
    const top = Math.floor(sy), fy = sy - top;
    for (let x = 0; x < size.width; x++) {
      const sx = (x + 0.5) * image.width / size.width - 0.5;
      const left = Math.floor(sx), fx = sx - left;
      let value = 0;
      for (let j = 0; j < 2; j++) {
        for (let i = 0; i < 2; i++) {
          const offset = (Math.min(top + j, image.height - 1) * image.width + Math.min(left + i, image.width - 1)) * 4;
          const luminance = 0.2126 * image.data[offset]! + 0.7152 * image.data[offset + 1]! + 0.0722 * image.data[offset + 2]!;
          value += (i ? fx : 1 - fx) * (j ? fy : 1 - fy) * (255 + (luminance - 255) * image.data[offset + 3]! / 255);
        }
      }
      gray[y * size.width + x] = value;
    }
  }
  return gray;
}

/** x = intercept + slope*y with centered coordinates. Transpose for horizontal evidence. */
function dominantLines(gray: Float32Array, size: Size, transpose: boolean): readonly Line[] {
  const width = transpose ? size.height : size.width;
  const height = transpose ? size.width : size.height;
  const across = transpose ? size.width : 1, along = transpose ? 1 : size.width;
  const edges: number[] = [];
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = x * across + y * along;
      const gx = gray[i + across]! - gray[i - across]!;
      const gy = gray[i + along]! - gray[i - along]!;
      const strength = Math.abs(gx);
      if (strength < 12 || Math.abs(gy) > 0.65 * strength) continue;
      if (strength < Math.abs(gray[i + 2 * across]! - gray[i]!)
        || strength <= Math.abs(gray[i]! - gray[i - 2 * across]!)) continue;
      edges.push(x + 0.5 - width / 2, y + 0.5 - height / 2, Math.min(strength, 64));
    }
  }

  const bins = width + 2 * Math.ceil(height * MAX_SLOPE) + 4;
  const center = Math.floor(bins / 2);
  const votes = new Float32Array(bins);
  const peaks: Line[] = [];
  const angleSteps = Math.round(MAX_SLOPE / SLOPE_STEP);
  for (let step = -angleSteps; step <= angleSteps; step++) {
    const slope = step * SLOPE_STEP;
    votes.fill(0);
    for (let i = 0; i < edges.length; i += 3) {
      const bin = Math.round(edges[i]! - slope * edges[i + 1]!) + center;
      votes[bin]! += edges[i + 2]!;
    }
    for (let i = 1; i < bins - 1; i++) {
      const score = votes[i]!;
      if (score >= height * 2 && score >= votes[i - 1]! && score > votes[i + 1]!) {
        peaks.push({ intercept: i - center, slope, support: score });
      }
    }
  }

  peaks.sort((a, b) => b.support - a.support);
  const lines: Line[] = [];
  const tested: Line[] = [];
  for (const peak of peaks) {
    if (tested.length >= 96 || lines.length >= 32) break;
    if (tested.some(line => Math.abs(line.intercept - peak.intercept) < 3
      && Math.abs(line.slope - peak.slope) * height < 5)) continue;
    tested.push(peak);
    let count = 0, sx = 0, sy = 0, sxy = 0, syy = 0, strength = 0;
    const occupied = new Uint8Array(height);
    for (let i = 0; i < edges.length; i += 3) {
      const x = edges[i]!, y = edges[i + 1]!;
      if (Math.abs(x - peak.intercept - peak.slope * y) > 1.35) continue;
      occupied[Math.floor(y + height / 2)] = 1;
      count++; sx += x; sy += y; sxy += x * y; syy += y * y; strength += edges[i + 2]!;
    }
    let covered = 0, first = height, last = 0;
    for (let y = 0; y < height; y++) {
      if (!occupied[y]) continue;
      first = Math.min(first, y); last = y; covered++;
    }
    if (covered < height * 0.20 || covered < (last - first + 1) * 0.48) continue;
    const slope = (sxy - sx * sy / count) / (syy - sy * sy / count);
    const intercept = (sx - slope * sy) / count;
    if (Math.abs(slope - peak.slope) * height > 5 || Math.abs(intercept - peak.intercept) > 2) continue;
    if (lines.some(line => Math.abs(line.intercept - intercept) < Math.max(5, width * 0.014))) continue;
    lines.push({ intercept, slope, support: covered ** 2 / height * Math.sqrt(strength / count) });
  }
  return lines.sort((a, b) => b.support - a.support);
}

function fitConvergence(lines: readonly Line[], width: number, height: number): Convergence | null {
  let best: readonly Line[] = [];
  let bestScore = 0;
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i]!;
    for (let j = i + 1; j < lines.length; j++) {
      const b = lines[j]!;
      if (Math.abs(a.intercept - b.intercept) < width * 0.18) continue;
      const convergence = (a.slope - b.slope) / (a.intercept - b.intercept);
      if (Math.abs(convergence * height) > 0.65) continue;
      const roll = a.slope - convergence * a.intercept;
      const inliers = lines.filter(line => Math.abs(line.slope - roll - convergence * line.intercept) <= FIT_TOLERANCE);
      const score = inliers.reduce((total, line) => total + line.support, 0);
      if (score > bestScore) { bestScore = score; best = inliers; }
    }
  }
  if (best.length < 3 || bestScore < lines.reduce((total, line) => total + line.support, 0) * 0.50) return null;
  // Use the worst residual for this consensus. The residual envelope changes
  // slope only where two measured line equations cross.
  let residual = Infinity, convergence = 0, roll = 0;
  for (let i = 0; i < best.length; i++) {
    const a = best[i]!;
    for (let j = i + 1; j < best.length; j++) {
      const b = best[j]!;
      const candidate = (a.slope - b.slope) / (a.intercept - b.intercept);
      if (!Number.isFinite(candidate) || Math.abs(candidate * height) > 0.65) continue;
      const offsets = best.map(line => line.slope - candidate * line.intercept);
      const low = Math.min(...offsets), high = Math.max(...offsets);
      if (high - low >= residual) continue;
      residual = high - low;
      convergence = candidate;
      roll = (high + low) / 2;
    }
  }
  return Number.isFinite(residual) && Math.abs(roll) <= MAX_SLOPE ? { convergence, roll, lines: best } : null;
}

function rectangle(halfWidth: number, halfHeight: number): QuadCorners {
  return [{ x: -halfWidth, y: -halfHeight }, { x: halfWidth, y: -halfHeight },
    { x: halfWidth, y: halfHeight }, { x: -halfWidth, y: halfHeight }];
}

function mapQuad(matrix: Homography, quad: QuadCorners): QuadCorners | null {
  const [a, b, c, d] = quad.map(point => applyHomography(matrix, point));
  return a && b && c && d ? [a, b, c, d] : null;
}

export interface PerspectiveCorrection {
  readonly output: Size;
  readonly inverse: Homography;
  readonly verticalLines: number;
  readonly horizontalLines: number;
  readonly beforeDegrees: number;
  readonly afterDegrees: number;
}

function fullViewBounds(correction: Homography, size: Size, native: Size): { output: Size; quad: QuadCorners } | null {
  const corrected = mapQuad(correction, rectangle(size.width / 2, size.height / 2));
  if (!corrected) return null;
  const scaleX = native.width / size.width, scaleY = native.height / size.height;
  const xs = corrected.map(point => point.x * scaleX), ys = corrected.map(point => point.y * scaleY);
  // Round outward on the native grid, then use those exact bounds for preview and Keep.
  const left = Math.floor(Math.min(...xs)), right = Math.ceil(Math.max(...xs));
  const top = Math.floor(Math.min(...ys)), bottom = Math.ceil(Math.max(...ys));
  const output = { width: right - left, height: bottom - top };
  const x0 = left / scaleX, x1 = right / scaleX, y0 = top / scaleY, y1 = bottom / scaleY;
  return { output, quad: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] };
}

type Window = Readonly<{ left: number; top: number; width: number; height: number }>;

/** The region plus margin on the detection grid, or null (search the whole frame) when it is too small to measure. */
function searchWindow(region: PerspectiveSearchRegion, image: Size, scale: number, size: Size): Window | null {
  if (![region.x, region.y, region.width, region.height].every(Number.isFinite)) return null;
  const left = Math.max(0, Math.floor(region.x * scale) - PERSPECTIVE_REGION_MARGIN);
  const top = Math.max(0, Math.floor(region.y * scale) - PERSPECTIVE_REGION_MARGIN);
  const right = Math.min(size.width, Math.ceil(Math.min(image.width, region.x + region.width) * scale) + PERSPECTIVE_REGION_MARGIN);
  const bottom = Math.min(size.height, Math.ceil(Math.min(image.height, region.y + region.height) * scale) + PERSPECTIVE_REGION_MARGIN);
  if (right - left < MIN_DETECTION_SIDE || bottom - top < MIN_DETECTION_SIDE) return null;
  if (right - left >= size.width && bottom - top >= size.height) return null;
  return { left, top, width: right - left, height: bottom - top };
}

function regionLines(gray: Float32Array, size: Size, area: Window): readonly Line[] {
  const crop = new Float32Array(area.width * area.height);
  for (let y = 0; y < area.height; y++) {
    crop.set(gray.subarray((area.top + y) * size.width + area.left, (area.top + y) * size.width + area.left + area.width), y * area.width);
  }
  // x = b + s*y in window coordinates becomes X = (b + cx - s*cy) + s*Y around the frame centre.
  const cx = area.left + area.width / 2 - size.width / 2, cy = area.top + area.height / 2 - size.height / 2;
  return dominantLines(crop, area, false).map(line => ({ ...line, intercept: line.intercept + cx - line.slope * cy }));
}

function measureCorrection(image: RgbaImage, native: Size, fullView: boolean, region?: PerspectiveSearchRegion): PerspectiveCorrection | 'canvas-limit' | null {
  const scale = Math.min(1, MAX_DETECTION_SIDE / Math.max(image.width, image.height));
  const size = { width: Math.round(image.width * scale), height: Math.round(image.height * scale) };
  const { width, height } = size;
  if (Math.min(width, height) < 64) return null;
  const gray = sampleLuminance(image, size);
  const search = region ? searchWindow(region, image, scale, size) : null;
  // Only vertical evidence inside the window votes; its lines move back to whole-frame centred coordinates.
  const verticals = search ? regionLines(gray, size, search) : dominantLines(gray, size, false);
  const fit = fitConvergence(verticals, search ? search.width : width, height);
  if (!fit) return null;
  const { roll, convergence, lines } = fit;
  const horizontals = dominantLines(gray, size, true);
  if (Math.abs(convergence * width) < FIT_TOLERANCE && horizontals.length < 2) return null;

  const correction: Homography = [1, -roll, 0, roll, 1, 0, 0, convergence, 1];
  const inverse = invertHomography(correction);
  if (!inverse) return null;
  // The crop keeps the source aspect and only samples the original raster. Convexity makes checking all four corners sufficient.
  let low = 0, high = 1;
  for (let i = 0; i < 28; i++) {
    const mid = (low + high) / 2;
    const quad = mapQuad(inverse, rectangle(width * mid / 2, height * mid / 2));
    if (quad?.every(point => Math.abs(point.x) <= width / 2 - 0.5 && Math.abs(point.y) <= height / 2 - 0.5)) low = mid;
    else high = mid;
  }
  if (low < 0.65) return null;
  const bounds = fullView ? fullViewBounds(correction, size, native) : null;
  if (fullView && !bounds) return null;
  if (bounds && !generalImageFramePreviewSize(bounds.output)) return 'canvas-limit';
  const sourceQuad = mapQuad(inverse, bounds?.quad ?? rectangle(width * low / 2, height * low / 2));
  if (!sourceQuad) return null;
  const toImage = ({ x, y }: QuadCorners[number]) => ({ x: x + width / 2, y: y + height / 2 });
  const [tl, tr, br, bl] = sourceQuad;
  const solved = homographyFromUnitSquare([toImage(tl), toImage(tr), toImage(br), toImage(bl)]);
  if (!solved) return null;

  const output = bounds?.output ?? { width: Math.floor(native.width * low), height: Math.floor(native.height * low) };
  const beforeAspect = (native.width / width) / (native.height / height);
  const afterAspect = fullView ? beforeAspect : (output.width / width) / (output.height / height);
  const before = Math.max(...lines.map(line => Math.abs(Math.atan(line.slope * beforeAspect))));
  const after = Math.max(...lines.map(({ slope, intercept }) => Math.abs(Math.atan(
    afterAspect * (slope - roll - convergence * intercept) / (1 + roll * slope - convergence * roll * intercept),
  ))));
  if (before < Math.PI / 720 || before - after < Math.PI / 3600 || after > Math.atan(FIT_TOLERANCE)) return null;

  const [a, b, c, d, e, f, g, h, j] = solved;
  return {
    output,
    inverse: Object.freeze([a / width, b / width, c / width, d / height, e / height, f / height, g, h, j]),
    verticalLines: lines.length, horizontalLines: horizontals.length,
    beforeDegrees: before * 180 / Math.PI, afterDegrees: after * 180 / Math.PI,
  };
}

/** Preserve horizontal depth cues in oblique rooms while removing vertical convergence. */
export function measurePerspectiveCorrection(image: RgbaImage, native: Size, region?: PerspectiveSearchRegion): PerspectiveCorrection | null {
  const correction = measureCorrection(image, native, false, region);
  return correction === 'canvas-limit' ? null : correction;
}

export function planFullViewPerspectiveFrame(source: RgbaImage, native: Size): GeneralImageRetainedFrame | 'canvas-limit' | null {
  if (!generalImageFramePreviewSize(native)) return 'canvas-limit';
  const correction = measureCorrection(source, native, true);
  if (!correction || correction === 'canvas-limit') return correction;
  const requestedSize = Object.freeze(correction.output);
  const output = generalImagePerspectivePreviewSize(source, requestedSize);
  const transform = output && parseGeneralImageFrameTransform({
    source: { width: source.width, height: source.height }, output,
    centerX: source.width / 2, centerY: source.height / 2, scale: 1, rotation: 0,
    perspective: correction.inverse,
  }, false, 'full-view');
  return transform ? Object.freeze({ transform, requestedSize, subjectMask: null, perspectiveFullView: true }) : null;
}

/** `region` (source pixels) limits the vertical-line search to a marked face; the frame maths are unchanged. */
export function planPerspectiveFrame(source: RgbaImage, native: Size, preview: boolean, crop?: Size,
  region?: PerspectiveSearchRegion): GeneralImageRetainedFrame | null {
  const correction = measurePerspectiveCorrection(source, native, region);
  if (!correction) return null;
  const requested = crop ?? correction.output;
  const previewSize = generalImagePerspectivePreviewSize(source, requested);
  if (!previewSize || requested.width > correction.output.width || requested.height > correction.output.height) return null;
  const output = preview ? previewSize : requested;
  let inverse = correction.inverse;
  if (crop) {
    // Crop inside the measured clean rectangle in its own coordinates, then sample the source once.
    const aspectScale = (crop.width * native.height) / (crop.height * native.width);
    const width = Math.min(1, aspectScale), height = Math.min(1, 1 / aspectScale);
    const x = (1 - width) / 2, y = (1 - height) / 2;
    const [a, b, c, d, e, f, g, h, i] = inverse;
    inverse = [a * width, b * height, a * x + b * y + c,
      d * width, e * height, d * x + e * y + f,
      g * width, h * height, g * x + h * y + i];
  }
  const transform = parseGeneralImageFrameTransform({
    source: { width: source.width, height: source.height },
    output, centerX: source.width / 2, centerY: source.height / 2, scale: 1, rotation: 0,
    perspective: inverse,
  }, !preview, true);
  return transform ? Object.freeze({ transform, requestedSize: Object.freeze({ ...requested }), subjectMask: null }) : null;
}
