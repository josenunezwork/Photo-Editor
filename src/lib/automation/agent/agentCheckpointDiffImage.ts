/**
 * Local diagnostic rasters for one agent checkpoint transition.
 *
 * The metrics-only checkpoint diff reports numbers to the provider; this
 * module turns the same before/after bounded sRGB8 composite samples into two
 * operator-facing rasters: a binary changed-pixel mask and a delta-magnitude
 * heatmap. Both are ALPHA-AWARE — a change only in the alpha channel must
 * register exactly like an RGB change (this codebase has a recurring
 * alpha-blindness bug class).
 *
 * Everything here is CPU typed-array math over already-bounded samples. The
 * rasters are derived diagnostics: neither the baseline bytes nor the current
 * sample bytes are ever returned.
 */
import {
  computeAgentCheckpointDiffHotspotsV1,
  type AgentCheckpointDiffHotspotGeometryV1,
  type AgentCheckpointDiffHotspotV1,
} from './agentCheckpointDiffHotspots';
import type { AgentImageInspectionPixels } from './agentImageInspection';

export const AGENT_CHECKPOINT_DIFF_IMAGE_V1 = 'checkpoint-diff-image-v1';
/** Diff rasters stay bounded on the long edge like every other agent preview surface. */
export const AGENT_CHECKPOINT_DIFF_IMAGE_MAX_EDGE = 768;
/** Encoded mask/heatmap PNG budget, matching the existing bounded preview captures. */
export const AGENT_CHECKPOINT_DIFF_IMAGE_MAX_BYTES = 350 * 1024;

/**
 * Which diagnostic rasters to derive. The heatmap alone is the default: it is
 * the only raster with a production consumer, and it subsumes the mask (every
 * changed pixel is opaque in both). `'both'` additionally materializes the
 * binary changed-pixel mask for tests and future consumers.
 */
export type AgentCheckpointDiffImageRastersModeV1 = 'heatmap' | 'both';

export interface AgentCheckpointDiffImageComputeOptionsV1 {
  readonly rasters?: AgentCheckpointDiffImageRastersModeV1;
  /**
   * CR6 Cut B: derive at most three change hotspots from the SAME two sample
   * buffers, before this function returns and their scope ends. Absent — the
   * default, and every seat but the keyless one — costs nothing at all and
   * yields an empty list. The geometry is the document the samples were
   * bounded down from; hotspot bounds are projected back onto it.
   */
  readonly hotspots?: AgentCheckpointDiffHotspotGeometryV1;
}

export interface AgentCheckpointDiffImageRastersV1 {
  readonly version: typeof AGENT_CHECKPOINT_DIFF_IMAGE_V1;
  readonly width: number;
  readonly height: number;
  readonly totalPixelCount: number;
  readonly changedPixelCount: number;
  /** `changedPixelCount / totalPixelCount` in basis points (0..10,000). */
  readonly changedPixelCoverageBp: number;
  /** Largest per-channel absolute delta observed anywhere, alpha included (0..255). */
  readonly maxChannelDelta: number;
  /**
   * RGBA8 binary mask: changed pixels are opaque white, unchanged pixels
   * transparent. Materialized only when `'both'` rasters were requested;
   * null in the default heatmap-only mode.
   */
  readonly mask: Uint8ClampedArray | null;
  /**
   * RGBA8 heatmap: per-pixel max |Δ channel| (alpha included) mapped through a
   * perceptual (viridis-style) ramp; unchanged pixels stay transparent.
   */
  readonly heatmap: Uint8ClampedArray;
  /**
   * CR6 Cut B: at most three connected change regions over the same samples.
   * Empty unless `hotspots` geometry was requested.
   */
  readonly hotspots: readonly AgentCheckpointDiffHotspotV1[];
}

/** The encoded, bounded form a canvas host returns across the automation port. */
export interface AgentCheckpointDiffImageResultV1 {
  readonly version: typeof AGENT_CHECKPOINT_DIFF_IMAGE_V1;
  readonly width: number;
  readonly height: number;
  readonly totalPixelCount: number;
  readonly changedPixelCount: number;
  readonly changedPixelCoverageBp: number;
  readonly maxChannelDelta: number;
  /** Empty string with a zero byte length unless `'both'` rasters were requested and the mask encoded. */
  readonly maskPngDataUrl: string;
  readonly maskPngByteLength: number;
  readonly heatmapPngDataUrl: string;
  readonly heatmapPngByteLength: number;
  /** CR6 Cut B: bounded, display-only change regions. Empty unless requested. */
  readonly hotspots: readonly AgentCheckpointDiffHotspotV1[];
}

/**
 * Viridis anchor stops (dark violet → blue → teal → green → yellow). Viridis
 * is perceptually uniform and colorblind-safe, so equal delta steps read as
 * equal visual steps.
 */
const RAMP_STOPS: readonly (readonly [number, number, number])[] = [
  [68, 1, 84],
  [59, 82, 139],
  [33, 145, 140],
  [94, 201, 98],
  [253, 231, 37],
];

/** One 256-entry RGB lookup table built once; the per-pixel loop never allocates. */
const RAMP: Uint8Array = (() => {
  const table = new Uint8Array(256 * 3);
  for (let value = 0; value < 256; value += 1) {
    const position = (value / 255) * (RAMP_STOPS.length - 1);
    const low = Math.min(RAMP_STOPS.length - 2, Math.floor(position));
    const t = position - low;
    const from = RAMP_STOPS[low] ?? [0, 0, 0];
    const to = RAMP_STOPS[low + 1] ?? [0, 0, 0];
    for (let channel = 0; channel < 3; channel += 1) {
      table[value * 3 + channel] = Math.round((from[channel] ?? 0) * (1 - t) + (to[channel] ?? 0) * t);
    }
  }
  return table;
})();

function validRaster(pixels: AgentImageInspectionPixels): boolean {
  return Number.isSafeInteger(pixels.width) && Number.isSafeInteger(pixels.height)
    && pixels.width > 0 && pixels.height > 0
    && Math.max(pixels.width, pixels.height) <= AGENT_CHECKPOINT_DIFF_IMAGE_MAX_EDGE
    && pixels.data.byteLength === pixels.width * pixels.height * 4;
}

/**
 * Produces the delta heatmap — and, when `'both'` rasters are requested, the
 * changed-pixel mask — for two same-shape bounded samples. A pixel counts as
 * changed when ANY of its four channels differs — including an alpha-only
 * change. Returns null for mismatched or unbounded input instead of guessing.
 */
export function computeAgentCheckpointDiffImage(
  before: AgentImageInspectionPixels,
  after: AgentImageInspectionPixels,
  options: AgentCheckpointDiffImageComputeOptionsV1 = {},
): AgentCheckpointDiffImageRastersV1 | null {
  if (!validRaster(before) || !validRaster(after) || before.width !== after.width || before.height !== after.height) return null;
  const count = before.width * before.height;
  const mask = options.rasters === 'both' ? new Uint8ClampedArray(count * 4) : null;
  const heatmap = new Uint8ClampedArray(count * 4);
  const beforeData = before.data;
  const afterData = after.data;
  let changed = 0;
  let maxDelta = 0;
  for (let pixel = 0; pixel < count; pixel += 1) {
    const offset = pixel * 4;
    let magnitude = 0;
    for (let channel = 0; channel < 4; channel += 1) {
      const delta = Math.abs((afterData[offset + channel] ?? 0) - (beforeData[offset + channel] ?? 0));
      if (delta > magnitude) magnitude = delta;
    }
    if (magnitude === 0) continue;
    changed += 1;
    if (magnitude > maxDelta) maxDelta = magnitude;
    if (mask) {
      mask[offset] = 255;
      mask[offset + 1] = 255;
      mask[offset + 2] = 255;
      mask[offset + 3] = 255;
    }
    const rampOffset = magnitude * 3;
    heatmap[offset] = RAMP[rampOffset] ?? 0;
    heatmap[offset + 1] = RAMP[rampOffset + 1] ?? 0;
    heatmap[offset + 2] = RAMP[rampOffset + 2] ?? 0;
    heatmap[offset + 3] = 255;
  }
  // CR6 Cut B: the component pass runs HERE, over the two buffers this
  // function already holds, because they are the only place the pre-commit
  // baseline and the post-commit sample coexist. No render, no readback, no
  // PNG decode — and nothing at all when the caller did not ask.
  const hotspots = options.hotspots
    ? computeAgentCheckpointDiffHotspotsV1(before, after, options.hotspots)
    : Object.freeze([] as readonly AgentCheckpointDiffHotspotV1[]);
  // Freeze the wrapper only: freezing a non-empty typed array is a TypeError.
  return Object.freeze({
    version: AGENT_CHECKPOINT_DIFF_IMAGE_V1,
    width: before.width,
    height: before.height,
    totalPixelCount: count,
    changedPixelCount: changed,
    changedPixelCoverageBp: Math.round((changed * 10_000) / count),
    maxChannelDelta: maxDelta,
    mask,
    heatmap,
    hotspots,
  });
}

/**
 * Creates the exact object allowed to cross the async canvas-port boundary. A
 * plain literal would inherit a hostile `Object.prototype.then` and be
 * assimilated by Promise resolution instead of delivered as the result.
 */
export function createExactAgentCheckpointDiffImageResult(
  fields: Omit<AgentCheckpointDiffImageResultV1, 'version'>,
): AgentCheckpointDiffImageResultV1 {
  const result = Object.create(null) as AgentCheckpointDiffImageResultV1;
  Object.defineProperties(result, {
    version: { configurable: false, enumerable: true, value: AGENT_CHECKPOINT_DIFF_IMAGE_V1, writable: false },
    width: { configurable: false, enumerable: true, value: fields.width, writable: false },
    height: { configurable: false, enumerable: true, value: fields.height, writable: false },
    totalPixelCount: { configurable: false, enumerable: true, value: fields.totalPixelCount, writable: false },
    changedPixelCount: { configurable: false, enumerable: true, value: fields.changedPixelCount, writable: false },
    changedPixelCoverageBp: { configurable: false, enumerable: true, value: fields.changedPixelCoverageBp, writable: false },
    maxChannelDelta: { configurable: false, enumerable: true, value: fields.maxChannelDelta, writable: false },
    maskPngDataUrl: { configurable: false, enumerable: true, value: fields.maskPngDataUrl, writable: false },
    maskPngByteLength: { configurable: false, enumerable: true, value: fields.maskPngByteLength, writable: false },
    heatmapPngDataUrl: { configurable: false, enumerable: true, value: fields.heatmapPngDataUrl, writable: false },
    heatmapPngByteLength: { configurable: false, enumerable: true, value: fields.heatmapPngByteLength, writable: false },
    hotspots: { configurable: false, enumerable: true, value: Object.freeze([...fields.hotspots]), writable: false },
  });
  return Object.freeze(result);
}
