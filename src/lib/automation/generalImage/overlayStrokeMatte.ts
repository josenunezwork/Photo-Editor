import { srgb8ToLabInto } from '@/lib/marketplace/color';
import type { PixelRect } from './layerProgramTypes';

/**
 * The pixels of lettering or a graphic overlaid on a surface, and only those: the area a removal of a caption printed
 * across a product may write. A caption's extent box covers most of the product it sits on, and a local fill of that
 * box rebuilds the product from the backdrop around it; its own strokes are thin, so a fill of them rebuilds from the
 * product beside each stroke.
 *
 * Evidence, all measured inside the box, nothing assumed about colour, layout or language:
 * - the local surface: a median per cell of a coarse grid (strokes are a minority of most cells), smoothed over the
 *   neighbouring cells and interpolated, so a light product on a lighter backdrop keeps its own surface;
 * - the overlay's ink: the most common colour among pixels far (in CIELAB) from their local surface;
 * - stroke membership: a pixel's colour lies on the line from its surface toward the ink (its coverage `t`), close to
 *   that line. Detail of another colour (dark door numbers under a red caption, a seam, a slot) leaves the line and is
 *   kept;
 * - stroke shape: the strokes are thin, and the surface around them is not their colour; a wide match, or one whose
 *   surface is itself the ink's colour (the outline of a painted panel), is a coloured surface, not an overlay;
 * - the soft shadow: pixels just beside the strokes that are darker than their surface at its own chroma.
 *
 * Refuses (`weak`) when the ink is too close to its surface to separate strokes from the product's own shading: a
 * removal then stops rather than guessing.
 */

/** Lab distance a pixel must be from its local surface to count as ink evidence. */
const OVERLAY_INK_MIN_DE = 14;
/** Lab distance between the ink and its surface below which strokes cannot be separated from shading. */
export const OVERLAY_MIN_CONTRAST_DE = 22;
/** Coverage along the surface-to-ink line that is a stroke's core, and a stroke's anti-aliased edge. */
const CORE_COVERAGE = 0.5;
const EDGE_COVERAGE = 0.25;
/** Off-line tolerance: this share of the surface-to-ink distance, and at least `MIN_OFF_LINE_DE`. */
const OFF_LINE_SHARE = 0.35;
const MIN_OFF_LINE_DE = 10;
/** Stroke shape: the 90th-percentile core depth (px) may be at most this share of the box's shorter side (and 4 px). */
const MAX_STROKE_DEPTH_SHARE = 0.06;
const MIN_MAX_STROKE_DEPTH_PX = 4;
/** A core larger than this share of the box is a surface of that colour, not an overlay. */
const MAX_CORE_SHARE = 0.6;
/** Box pixels whose own surface is the ink's colour, as a share of the core, past which the colour is a surface. */
const MAX_INK_SURFACE_SHARE = 0.25;
/** A soft shadow is at least this much darker (Lab L) than its surface, within this chroma of it. */
const SHADOW_MIN_DARKER_L = 5;
const SHADOW_MAX_CHROMA_DE = 9;

export type OverlayStrokeResult =
  | Readonly<{
      status: 'found';
      /** Full-frame masks, 255 inside: the strokes' cores, and the writable area (edges, small dilation, shadow). */
      core: Uint8Array;
      mask: Uint8Array;
      corePixels: number;
      maskPixels: number;
      /** Lab distance between the ink and its surface. */
      contrast: number;
      /** 90th-percentile chessboard depth of the core: about half a stroke's width. */
      strokeDepthPx: number;
    }>
  | Readonly<{ status: 'none' | 'weak' | 'solid'; contrast: number }>;

interface Lab3 { l: Float64Array; a: Float64Array; b: Float64Array }

function median(values: number[]): number {
  values.sort((x, y) => x - y);
  return values[values.length >> 1]!;
}

/** Chessboard distance from each set pixel to the nearest unset one (outside the frame is unset). */
function chessboardDepth(set: Uint8Array, width: number, height: number): Uint16Array {
  const depth = new Uint16Array(width * height);
  const at = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height ? 0 : depth[y * width + x]!;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (set[i]) depth[i] = 1 + Math.min(at(x - 1, y), at(x - 1, y - 1), at(x, y - 1), at(x + 1, y - 1));
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (set[i]) depth[i] = Math.min(depth[i]!, 1 + Math.min(at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1)));
  }
  return depth;
}

/** Square dilation by `radius` (separable max). */
function dilate(set: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return set.slice();
  const rows = new Uint8Array(set.length);
  for (let y = 0; y < height; y++) {
    let last = -Infinity;
    for (let x = 0; x < width; x++) {
      if (set[y * width + x]) last = x;
      if (x - last <= radius) rows[y * width + x] = 1;
    }
    last = Infinity;
    for (let x = width - 1; x >= 0; x--) {
      if (set[y * width + x]) last = x;
      if (last - x <= radius) rows[y * width + x] = 1;
    }
  }
  const out = new Uint8Array(set.length);
  for (let x = 0; x < width; x++) {
    let last = -Infinity;
    for (let y = 0; y < height; y++) {
      if (rows[y * width + x]) last = y;
      if (y - last <= radius) out[y * width + x] = 1;
    }
    last = Infinity;
    for (let y = height - 1; y >= 0; y--) {
      if (rows[y * width + x]) last = y;
      if (last - y <= radius) out[y * width + x] = 1;
    }
  }
  return out;
}

/** The local surface colour at every box pixel: cell medians, smoothed over neighbouring cells, interpolated. */
function localSurface(lab: Lab3, width: number, height: number): Lab3 {
  const cell = Math.max(6, Math.min(48, Math.round(Math.min(width, height) / 12)));
  const cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  const cellMedian = (channel: Float64Array) => {
    const out = new Float64Array(cols * rows);
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
      const values: number[] = [];
      for (let y = cy * cell; y < Math.min(height, (cy + 1) * cell); y++) {
        for (let x = cx * cell; x < Math.min(width, (cx + 1) * cell); x++) values.push(channel[y * width + x]!);
      }
      out[cy * cols + cx] = median(values);
    }
    // A cell that strokes cover more than half of reads as ink; the median over its 3x3 neighbours reads the surface.
    const smooth = new Float64Array(cols * rows);
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
      const values: number[] = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < cols && y < rows) values.push(out[y * cols + x]!);
      }
      smooth[cy * cols + cx] = median(values);
    }
    const full = new Float64Array(width * height);
    for (let y = 0; y < height; y++) {
      const gy = Math.max(0, Math.min(rows - 1, (y + 0.5) / cell - 0.5));
      const y0 = Math.floor(gy), y1 = Math.min(rows - 1, y0 + 1), fy = gy - y0;
      for (let x = 0; x < width; x++) {
        const gx = Math.max(0, Math.min(cols - 1, (x + 0.5) / cell - 0.5));
        const x0 = Math.floor(gx), x1 = Math.min(cols - 1, x0 + 1), fx = gx - x0;
        const top = smooth[y0 * cols + x0]! * (1 - fx) + smooth[y0 * cols + x1]! * fx;
        const bottom = smooth[y1 * cols + x0]! * (1 - fx) + smooth[y1 * cols + x1]! * fx;
        full[y * width + x] = top * (1 - fy) + bottom * fy;
      }
    }
    return full;
  };
  return { l: cellMedian(lab.l), a: cellMedian(lab.a), b: cellMedian(lab.b) };
}

/**
 * The overlay strokes inside `box` (working pixels) of `image`. Masks are full-frame; nothing outside `box` is set.
 */
export function extractOverlayStrokes(
  image: Readonly<{ data: Uint8Array | Uint8ClampedArray; width: number; height: number }>,
  box: PixelRect,
): OverlayStrokeResult {
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const width = Math.min(image.width, Math.ceil(box.x + box.width)) - x0;
  const height = Math.min(image.height, Math.ceil(box.y + box.height)) - y0;
  if (width < 8 || height < 8) return { status: 'none', contrast: 0 };
  const n = width * height;
  const lab: Lab3 = { l: new Float64Array(n), a: new Float64Array(n), b: new Float64Array(n) };
  const tmp = new Float64Array(3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = ((y0 + y) * image.width + x0 + x) * 4;
    srgb8ToLabInto(image.data[p]!, image.data[p + 1]!, image.data[p + 2]!, tmp);
    const i = y * width + x;
    lab.l[i] = tmp[0]!; lab.a[i] = tmp[1]!; lab.b[i] = tmp[2]!;
  }
  const surface = localSurface(lab, width, height);
  const distance = (i: number) => Math.hypot(lab.l[i]! - surface.l[i]!, lab.a[i]! - surface.a[i]!, lab.b[i]! - surface.b[i]!);

  // The ink: the most common colour (10-unit Lab bins) among pixels far from their surface, refined to its mean.
  const minEvidence = Math.max(24, Math.round(n * 0.0005));
  const bins = new Map<number, number>();
  const candidates: number[] = [];
  for (let i = 0; i < n; i++) {
    if (distance(i) < OVERLAY_INK_MIN_DE) continue;
    candidates.push(i);
    const key = Math.floor(lab.l[i]! / 10) * 1024 + (Math.floor(lab.a[i]! / 10) + 16) * 32 + Math.floor(lab.b[i]! / 10) + 16;
    bins.set(key, (bins.get(key) ?? 0) + 1);
  }
  if (candidates.length < minEvidence) return { status: candidates.length > 0 ? 'weak' : 'none', contrast: 0 };
  let bestKey = 0, bestCount = -1;
  for (const [key, count] of bins) if (count > bestCount || (count === bestCount && key < bestKey)) { bestKey = key; bestCount = count; }
  let ink = [(Math.floor(bestKey / 1024) + 0.5) * 10, ((Math.floor(bestKey / 32) % 32) - 16 + 0.5) * 10, ((bestKey % 32) - 16 + 0.5) * 10];
  for (let pass = 0; pass < 2; pass++) {
    let count = 0;
    const sum = [0, 0, 0];
    for (const i of candidates) {
      if (Math.hypot(lab.l[i]! - ink[0]!, lab.a[i]! - ink[1]!, lab.b[i]! - ink[2]!) > 15) continue;
      sum[0] += lab.l[i]!; sum[1] += lab.a[i]!; sum[2] += lab.b[i]!; count++;
    }
    if (count) ink = sum.map(value => value / count);
  }
  const contrasts: number[] = [];
  for (const i of candidates) {
    if (Math.hypot(lab.l[i]! - ink[0]!, lab.a[i]! - ink[1]!, lab.b[i]! - ink[2]!) <= 12) contrasts.push(distance(i));
  }
  const contrast = contrasts.length ? median(contrasts) : 0;
  if (contrasts.length < minEvidence || contrast < OVERLAY_MIN_CONTRAST_DE) return { status: 'weak', contrast };

  // Coverage of each pixel along its surface-to-ink line, and its distance off that line.
  const core = new Uint8Array(n), edge = new Uint8Array(n);
  let corePixels = 0;
  for (let i = 0; i < n; i++) {
    const kl = ink[0]! - surface.l[i]!, ka = ink[1]! - surface.a[i]!, kb = ink[2]! - surface.b[i]!;
    const span2 = kl * kl + ka * ka + kb * kb;
    if (span2 < OVERLAY_MIN_CONTRAST_DE * OVERLAY_MIN_CONTRAST_DE) continue;
    const pl = lab.l[i]! - surface.l[i]!, pa = lab.a[i]! - surface.a[i]!, pb = lab.b[i]! - surface.b[i]!;
    const t = (pl * kl + pa * ka + pb * kb) / span2;
    if (t < EDGE_COVERAGE) continue;
    const off = Math.hypot(pl - t * kl, pa - t * ka, pb - t * kb);
    if (off > Math.max(MIN_OFF_LINE_DE, OFF_LINE_SHARE * Math.sqrt(span2))) continue;
    edge[i] = 1;
    if (t >= CORE_COVERAGE) { core[i] = 1; corePixels++; }
  }
  if (corePixels < minEvidence) return { status: 'weak', contrast };
  if (corePixels > MAX_CORE_SHARE * n) return { status: 'solid', contrast };
  // Where the local surface itself is the ink's colour, the colour is a surface (a painted panel), and what reads as
  // strokes is only its outline.
  let inkSurface = 0;
  for (let i = 0; i < n; i++) {
    if (Math.hypot(surface.l[i]! - ink[0]!, surface.a[i]! - ink[1]!, surface.b[i]! - ink[2]!) < contrast / 2) inkSurface++;
  }
  if (inkSurface > MAX_INK_SURFACE_SHARE * corePixels) return { status: 'solid', contrast };
  const depth = chessboardDepth(core, width, height);
  const depths: number[] = [];
  for (let i = 0; i < n; i++) if (core[i]) depths.push(depth[i]!);
  depths.sort((x, y) => x - y);
  const strokeDepthPx = depths[Math.min(depths.length - 1, Math.floor(depths.length * 0.9))]!;
  if (strokeDepthPx > Math.max(MIN_MAX_STROKE_DEPTH_PX, MAX_STROKE_DEPTH_SHARE * Math.min(width, height))) {
    return { status: 'solid', contrast };
  }

  // The writable area: edges grown by about half a stroke, plus a darker same-chroma shadow just beside the strokes.
  const grow = Math.max(1, Math.min(4, Math.ceil(strokeDepthPx / 2) + 1));
  const area = dilate(edge, width, height, grow);
  const near = dilate(core, width, height, 2 * grow + 2);
  for (let i = 0; i < n; i++) {
    if (area[i] || !near[i]) continue;
    const darker = surface.l[i]! - lab.l[i]!;
    const chroma = Math.hypot(lab.a[i]! - surface.a[i]!, lab.b[i]! - surface.b[i]!);
    if (darker >= SHADOW_MIN_DARKER_L && chroma <= SHADOW_MAX_CHROMA_DE) area[i] = 1;
  }
  const mask = dilate(area, width, height, 1);
  const fullCore = new Uint8Array(image.width * image.height);
  const fullMask = new Uint8Array(image.width * image.height);
  let maskPixels = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, f = (y0 + y) * image.width + x0 + x;
    if (core[i]) fullCore[f] = 255;
    if (mask[i]) { fullMask[f] = 255; maskPixels++; }
  }
  return { status: 'found', core: fullCore, mask: fullMask, corePixels, maskPixels, contrast, strokeDepthPx };
}
