/**
 * Render sampling primitives for the DT3 design evaluators.
 *
 * Everything an evaluator learns about pixels, it learns here. The module is a
 * deliberate choke point: it takes a `DesignRenderSampleV1` (a plain bounded
 * RGBA buffer) and returns numbers. It cannot reach a compositor, a document,
 * a canvas, or the network, and it never writes to the caller's buffer.
 *
 * Two sampling decisions are load-bearing and are made here rather than in each
 * evaluator, so they cannot diverge:
 *
 * 1. **Regions are decimated by an integer stride, not box-averaged.** Averaging
 *    would be the obvious way to bound the work, and it would quietly destroy
 *    the thin strokes that `small-size-legibility` exists to detect — the
 *    evaluator would then measure its own sampler. Point decimation keeps every
 *    sampled pixel a real rendered pixel.
 * 2. **Foreground and background are separated by Otsu's method, from the
 *    rendered pixels.** The alternative — trusting the spec's declared colour
 *    token — is exactly the shortcut that makes a contrast check useless the
 *    moment there is a gradient or a photo behind the type, which is the case
 *    that actually matters.
 *
 * The sample is treated as an opaque composite: the alpha channel is read for
 * validation but never weighted, because a composited render has nothing left
 * to composite against.
 */
import type { DesignFrameV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import { DESIGN_LAYOUT_UNITS_V2 } from '@/lib/automation/studio/grammar/designSpecV2';
import type { DesignRenderSampleV1 } from './evaluatorPort';
import type { DesignSrgb8V1 } from './designColorMetrics';

/**
 * Per-region sample ceiling. Matches `AGENT_IMAGE_INSPECTION_MAX_SAMPLES` so the
 * two local measurement surfaces in this repo bound their work identically and a
 * reviewer only has to learn one number.
 */
export const DESIGN_REGION_SAMPLE_BUDGET_V1 = 65_536;

/** The permille-space coverage grid resolution; 100x100 cells of 1% each. */
export const DESIGN_COVERAGE_GRID_EDGE_V1 = 100;

export interface DesignPixelRectV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A decimated copy of one region of a render sample. Never aliases the input. */
export interface DesignRegionSampleV1 {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

export interface DesignRegionSplitV1 {
  /** The minority cluster — text ink in a text frame. */
  readonly ink: DesignSrgb8V1;
  /** The majority cluster — whatever is actually rendered behind the ink. */
  readonly ground: DesignSrgb8V1;
  readonly inkPixels: number;
  readonly groundPixels: number;
}

/** 256-entry sRGB → linear table; three `Math.pow` calls per pixel is not free. */
const LINEAR_BY_BYTE = (() => {
  const table = new Float64Array(256);
  for (let value = 0; value < 256; value += 1) {
    const channel = value / 255;
    table[value] = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }
  return table;
})();

/** WCAG relative luminance of one sRGB8 triple, through the lookup table. */
function luminance8(r: number, g: number, b: number): number {
  return LINEAR_BY_BYTE[r]! * 0.2126 + LINEAR_BY_BYTE[g]! * 0.7152 + LINEAR_BY_BYTE[b]! * 0.0722;
}

/**
 * Refusal, never repair: a sample whose byte length disagrees with its declared
 * dimensions is not a sample that can be trimmed into shape — some producer is
 * lying about what it rendered, and every number derived from it would be wrong
 * in a way no downstream check could see.
 */
export function assertDesignRenderSampleV1(render: DesignRenderSampleV1): void {
  if (!Number.isSafeInteger(render.width) || !Number.isSafeInteger(render.height)
    || render.width < 1 || render.height < 1) {
    throw new TypeError('Design render sample dimensions must be positive integers.');
  }
  if (!(render.rgba instanceof Uint8ClampedArray)) {
    throw new TypeError('Design render sample must carry a Uint8ClampedArray.');
  }
  if (render.rgba.length !== render.width * render.height * 4) {
    throw new TypeError('Design render sample byte length disagrees with its dimensions.');
  }
}

/**
 * Permille frame → integer pixel rect inside a sample. Returns null for a rect
 * that rounds away to nothing: a sub-pixel frame in a small preview is not
 * measurable, and reporting a measurement of it would be a fabrication.
 */
export function designFramePixelRectV1(
  frame: DesignFrameV2,
  width: number,
  height: number,
): DesignPixelRectV1 | null {
  const x0 = Math.round((frame.x / DESIGN_LAYOUT_UNITS_V2) * width);
  const y0 = Math.round((frame.y / DESIGN_LAYOUT_UNITS_V2) * height);
  const x1 = Math.round(((frame.x + frame.width) / DESIGN_LAYOUT_UNITS_V2) * width);
  const y1 = Math.round(((frame.y + frame.height) / DESIGN_LAYOUT_UNITS_V2) * height);
  const rectWidth = Math.min(x1, width) - Math.max(x0, 0);
  const rectHeight = Math.min(y1, height) - Math.max(y0, 0);
  if (rectWidth < 1 || rectHeight < 1) return null;
  return Object.freeze({ x: Math.max(x0, 0), y: Math.max(y0, 0), width: rectWidth, height: rectHeight });
}

/**
 * Copy one region out of a render sample, decimating by the smallest integer
 * stride that fits the budget. The stride is derived from the region's own size
 * and nothing else, so the same region of the same sample always yields the same
 * bytes.
 */
export function extractDesignRegionV1(
  render: DesignRenderSampleV1,
  rect: DesignPixelRectV1,
  budget: number = DESIGN_REGION_SAMPLE_BUDGET_V1,
): DesignRegionSampleV1 | null {
  assertDesignRenderSampleV1(render);
  if (rect.width < 1 || rect.height < 1) return null;
  let stride = 1;
  while (Math.ceil(rect.width / stride) * Math.ceil(rect.height / stride) > budget) stride += 1;
  const width = Math.ceil(rect.width / stride);
  const height = Math.ceil(rect.height / stride);
  const rgba = new Uint8ClampedArray(width * height * 4);
  let cursor = 0;
  for (let row = 0; row < height; row += 1) {
    const sourceRow = rect.y + row * stride;
    for (let column = 0; column < width; column += 1) {
      const source = (sourceRow * render.width + (rect.x + column * stride)) * 4;
      rgba[cursor] = render.rgba[source]!;
      rgba[cursor + 1] = render.rgba[source + 1]!;
      rgba[cursor + 2] = render.rgba[source + 2]!;
      rgba[cursor + 3] = render.rgba[source + 3]!;
      cursor += 4;
    }
  }
  return Object.freeze({ width, height, rgba });
}

/**
 * Otsu (1979) two-class split of a region's luminance histogram, returning each
 * class summarized by its mean colour.
 *
 * The mean *colour* rather than the mean *luminance* is what comes back, because
 * both contrast formulas downstream want a colour pair, and summarizing once
 * here means the WCAG ratio and the APCA Lc describe the same two colours rather
 * than two different reductions of the same pixels.
 *
 * Returns null for a region Otsu cannot split — a flat fill, or a region so
 * small that one class comes out empty. That is "nothing was measured", and the
 * caller emits no finding rather than a zero.
 */
export function splitDesignRegionByOtsuV1(region: DesignRegionSampleV1): DesignRegionSplitV1 | null {
  const counts = new Float64Array(256);
  const sumR = new Float64Array(256);
  const sumG = new Float64Array(256);
  const sumB = new Float64Array(256);
  const pixels = region.width * region.height;
  if (pixels < 2) return null;
  for (let index = 0; index < pixels; index += 1) {
    const offset = index * 4;
    const r = region.rgba[offset]!;
    const g = region.rgba[offset + 1]!;
    const b = region.rgba[offset + 2]!;
    const bin = Math.round(luminance8(r, g, b) * 255);
    counts[bin]! += 1;
    sumR[bin]! += r;
    sumG[bin]! += g;
    sumB[bin]! += b;
  }
  let total = 0;
  let weighted = 0;
  for (let bin = 0; bin < 256; bin += 1) {
    total += counts[bin]!;
    weighted += bin * counts[bin]!;
  }
  let belowCount = 0;
  let belowWeighted = 0;
  let bestVariance = -1;
  let threshold = -1;
  for (let bin = 0; bin < 256; bin += 1) {
    belowCount += counts[bin]!;
    if (belowCount === 0) continue;
    const aboveCount = total - belowCount;
    if (aboveCount === 0) break;
    belowWeighted += bin * counts[bin]!;
    const belowMean = belowWeighted / belowCount;
    const aboveMean = (weighted - belowWeighted) / aboveCount;
    const between = belowCount * aboveCount * (belowMean - aboveMean) ** 2;
    if (between > bestVariance) {
      bestVariance = between;
      threshold = bin;
    }
  }
  if (threshold < 0) return null;
  let darkCount = 0; let darkR = 0; let darkG = 0; let darkB = 0;
  let lightCount = 0; let lightR = 0; let lightG = 0; let lightB = 0;
  for (let bin = 0; bin < 256; bin += 1) {
    if (bin <= threshold) {
      darkCount += counts[bin]!; darkR += sumR[bin]!; darkG += sumG[bin]!; darkB += sumB[bin]!;
    } else {
      lightCount += counts[bin]!; lightR += sumR[bin]!; lightG += sumG[bin]!; lightB += sumB[bin]!;
    }
  }
  if (darkCount === 0 || lightCount === 0) return null;
  const dark = Object.freeze({
    r: Math.round(darkR / darkCount), g: Math.round(darkG / darkCount), b: Math.round(darkB / darkCount),
  });
  const light = Object.freeze({
    r: Math.round(lightR / lightCount), g: Math.round(lightG / lightCount), b: Math.round(lightB / lightCount),
  });
  // Ink is the minority class: glyphs cover less of a text frame than the ground
  // behind them. An exact tie is resolved toward the darker class, so the result
  // is a function of the pixels alone and never of iteration order.
  const inkIsDark = darkCount <= lightCount;
  return Object.freeze({
    ink: inkIsDark ? dark : light,
    ground: inkIsDark ? light : dark,
    inkPixels: inkIsDark ? darkCount : lightCount,
    groundPixels: inkIsDark ? lightCount : darkCount,
  });
}

/**
 * Integer box downsample. This one DOES average, on purpose: it is the model of
 * what happens to a design when it is shown as a thumbnail, and the averaging is
 * the effect being measured rather than an artifact of the sampler.
 */
export function boxDownsampleDesignRegionV1(
  region: DesignRegionSampleV1,
  factor: number,
): DesignRegionSampleV1 | null {
  if (!Number.isSafeInteger(factor) || factor < 2) {
    throw new TypeError('Design downsample factor must be an integer of at least 2.');
  }
  const width = Math.floor(region.width / factor);
  const height = Math.floor(region.height / factor);
  if (width < 1 || height < 1) return null;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const area = factor * factor;
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let inner = 0; inner < factor; inner += 1) {
        const sourceRow = row * factor + inner;
        for (let across = 0; across < factor; across += 1) {
          const source = (sourceRow * region.width + (column * factor + across)) * 4;
          r += region.rgba[source]!;
          g += region.rgba[source + 1]!;
          b += region.rgba[source + 2]!;
          a += region.rgba[source + 3]!;
        }
      }
      const target = (row * width + column) * 4;
      rgba[target] = Math.round(r / area);
      rgba[target + 1] = Math.round(g / area);
      rgba[target + 2] = Math.round(b / area);
      rgba[target + 3] = Math.round(a / area);
    }
  }
  return Object.freeze({ width, height, rgba });
}

/**
 * Mean forward-difference gradient magnitude of luminance, in bp (10000 = the
 * theoretical maximum of |dx| + |dy| = 2, which no real image reaches). This is
 * the "busyness" half of the image-conflict proxy: a calm sky has a near-zero
 * edge density, a face or a crowd does not.
 */
export function designRegionEdgeDensityBpV1(region: DesignRegionSampleV1): number | null {
  if (region.width < 2 || region.height < 2) return null;
  let total = 0;
  let samples = 0;
  for (let row = 0; row < region.height - 1; row += 1) {
    for (let column = 0; column < region.width - 1; column += 1) {
      const here = (row * region.width + column) * 4;
      const right = here + 4;
      const below = here + region.width * 4;
      const base = luminance8(region.rgba[here]!, region.rgba[here + 1]!, region.rgba[here + 2]!);
      const dx = Math.abs(luminance8(region.rgba[right]!, region.rgba[right + 1]!, region.rgba[right + 2]!) - base);
      const dy = Math.abs(luminance8(region.rgba[below]!, region.rgba[below + 1]!, region.rgba[below + 2]!) - base);
      total += dx + dy;
      samples += 1;
    }
  }
  if (samples === 0) return null;
  return Math.min(10_000, Math.round((total / samples) * 10_000));
}

/**
 * Luminance standard deviation x 10000 — the other half of the busyness proxy.
 * A flat backdrop and a high-frequency texture can share an edge density (fine
 * noise vs. a hard edge); the spread separates them.
 */
export function designRegionLuminanceSpreadBpV1(region: DesignRegionSampleV1): number | null {
  const pixels = region.width * region.height;
  if (pixels < 2) return null;
  let sum = 0;
  let sumSquares = 0;
  for (let index = 0; index < pixels; index += 1) {
    const offset = index * 4;
    const value = luminance8(region.rgba[offset]!, region.rgba[offset + 1]!, region.rgba[offset + 2]!);
    sum += value;
    sumSquares += value * value;
  }
  const mean = sum / pixels;
  const variance = Math.max(0, sumSquares / pixels - mean * mean);
  return Math.min(10_000, Math.round(Math.sqrt(variance) * 10_000));
}

/**
 * A 100x100 boolean grid over the permille canvas. Frames overlap constantly in
 * a real layout, so summing frame areas would report more than 100% coverage;
 * marking cells counts each part of the canvas exactly once. One cell is 1% of
 * an edge, and the grid holds exactly 10000 cells, so the marked count IS the
 * coverage in bp with no second rounding step.
 */
export function createDesignCoverageGridV1(): Uint8Array {
  return new Uint8Array(DESIGN_COVERAGE_GRID_EDGE_V1 * DESIGN_COVERAGE_GRID_EDGE_V1);
}

export function markDesignCoverageV1(grid: Uint8Array, frame: DesignFrameV2): void {
  const cell = DESIGN_LAYOUT_UNITS_V2 / DESIGN_COVERAGE_GRID_EDGE_V1;
  for (let row = 0; row < DESIGN_COVERAGE_GRID_EDGE_V1; row += 1) {
    const centreY = (row + 0.5) * cell;
    if (centreY < frame.y || centreY >= frame.y + frame.height) continue;
    for (let column = 0; column < DESIGN_COVERAGE_GRID_EDGE_V1; column += 1) {
      const centreX = (column + 0.5) * cell;
      if (centreX < frame.x || centreX >= frame.x + frame.width) continue;
      grid[row * DESIGN_COVERAGE_GRID_EDGE_V1 + column] = 1;
    }
  }
}

export function designCoverageBpV1(grid: Uint8Array): number {
  let marked = 0;
  for (let index = 0; index < grid.length; index += 1) if (grid[index] === 1) marked += 1;
  return marked;
}
