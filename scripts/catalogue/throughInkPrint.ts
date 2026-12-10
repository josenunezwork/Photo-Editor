import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { dilate, erode } from '../generalImageWorker/collateralGate';
import type { CohortInk } from './cohortGhostSuppression';

/**
 * The product's own print seen through a see-through seller overlay (a translucent "Custom Colors Available" banner),
 * and the check that a removal draft kept it (docs/adr/draft-bannerprint.md).
 *
 * Under the overlay's ink footprint the source is C = (1 - a) * B + a * ink, so the product beneath is
 * B = (C - a * ink) / (1 - a). Pixels of B with strong local contrast are print (door numbers, labels, plate edges).
 * A draft keeps the print when, on those pixels, its luma stays near B's and its edges keep most of their strength,
 * and it adds no new ink under or beside the letters.
 */

/** Ink at or below this transmittance hides what lies beneath (feasibilityClassifier's OPAQUE_TRANSMITTANCE). */
export const SEE_THROUGH_TRANSMITTANCE = 0.12;
/** Sobel strength (|gradient| / 4, in luma levels) that marks a pixel of the unmixed product as print. */
const PRINT_EDGE = 40;
/**
 * The same edge on log luma. An overlay's soft drop shadow darkens the product under its own letters by a smooth gain;
 * a gain is a small step in log luma, while printed lettering and plate outlines are large ones.
 */
const PRINT_LOG_EDGE = 0.5;
/** The most the overlay's own shadow may darken the product beneath it (draft brighter than the unmixed read). */
const MAX_OVERLAY_SHADOW = 0.5;
/** Rim pixels of the footprint mix partial ink coverage and the overlay's drop shadow, so they are never read. */
const FOOTPRINT_RIM_PX = 3;
/** Fewer print pixels than this is a bare surface: there is nothing to keep, and no check runs. */
export const MIN_PRINT_PIXELS = 48;
/** A kept print pixel stays within this many luma levels of the unmixed source. */
const LUMA_TOLERANCE = 40;
/** A kept print pixel keeps at least this share of its unmixed edge strength. */
const EDGE_RETENTION = 0.5;
/** The share of print pixels that must be kept. */
const KEPT_SHARE = 0.8;
/** Strong edges the draft adds on bare product under the ink (an invented mark), beyond which the print changed. */
const ADDED_EDGE_LIMIT = 120;
/** Added edges this close to existing print are the print's own edge redrawn, not a new mark. */
const ADDED_EDGE_CLEARANCE_PX = 2;
/** A draft pixel this many luma levels darker than the product it replaces is new ink, not a removed overlay. */
const ADDED_INK_DROP = 60;
/** New ink allowed on bare product under the letters (one px clear of print), and beside them inside the permission. */
const ADDED_INK_UNDER_LIMIT = 24;
const ADDED_INK_BESIDE_LIMIT = 120;

export function seeThroughInk(ink: CohortInk | undefined): ink is CohortInk {
  return !!ink && Number.isFinite(ink.opacity) && 1 - ink.opacity > SEE_THROUGH_TRANSMITTANCE;
}

/** What the source shows of the product's print through the ink, on the footprint's padded box. */
export interface ThroughInkPrint {
  readonly box: PixelRect;
  /** Box-local masks: the read footprint interior, and the print pixels inside it. */
  readonly interior: Uint8Array;
  readonly print: Uint8Array;
  readonly printPixels: number;
  readonly unmixedLuma: Float32Array;
  readonly unmixedLogEdge: Float32Array;
  /** Box-local: permission pixels clear of the letters, where the product is seen directly, and the source luma. */
  readonly beside: Uint8Array;
  readonly sourceLuma: Float32Array;
}

export interface ThroughInkPrintCheck {
  readonly printPixels: number;
  readonly keptPixels: number;
  readonly keptShare: number;
  readonly addedEdgePixels: number;
  readonly addedInkUnder: number;
  readonly addedInkBeside: number;
  readonly kept: boolean;
}

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const logLuma = (values: Float32Array) => values.map(value => Math.log(value + 16));

function sobel(values: Float32Array, width: number, height: number, at: Uint8Array): Float32Array {
  const out = new Float32Array(values.length);
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    if (!at[i]) continue;
    const gx = values[i - width + 1]! + 2 * values[i + 1]! + values[i + width + 1]! - values[i - width - 1]! - 2 * values[i - 1]! - values[i + width - 1]!;
    const gy = values[i + width - 1]! + 2 * values[i + width]! + values[i + width + 1]! - values[i - width - 1]! - 2 * values[i - width]! - values[i - width + 1]!;
    out[i] = Math.hypot(gx, gy) / 4;
  }
  return out;
}

function boxLuma(raster: Raster, box: PixelRect): Float32Array {
  const out = new Float32Array(box.width * box.height);
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    const p = ((y + box.y) * raster.width + x + box.x) * 4;
    out[y * box.width + x] = luma(raster.data[p]!, raster.data[p + 1]!, raster.data[p + 2]!);
  }
  return out;
}

/**
 * Reads the print under a see-through overlay. `footprint` is the overlay's ink on the source grid (non-zero = ink;
 * the catalogue's packed support marks ink 255 and shadow 128, so pass ink only). Null when the ink is opaque, the
 * footprint is empty, or fewer than MIN_PRINT_PIXELS print pixels show through: then there is no print to keep.
 * `permission` (source grid) is where a removal may write; beside the letters a draft may brighten, never add ink.
 */
export function readThroughInkPrint(source: Raster, footprint: Uint8Array, ink: CohortInk | undefined,
  permission?: Uint8Array): ThroughInkPrint | null {
  if (!seeThroughInk(ink)) return null;
  const { width, height, data } = source;
  if (footprint.length !== width * height || data.length !== footprint.length * 4) throw new Error('Through-ink print needs the source grid.');
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let i = 0; i < footprint.length; i++) {
    if (!footprint[i]) continue;
    const x = i % width, y = (i - x) / width;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const pad = FOOTPRINT_RIM_PX + 8;
  const box = { x: Math.max(0, x0 - pad), y: Math.max(0, y0 - pad), width: 0, height: 0 };
  box.width = Math.min(width, x1 + pad + 1) - box.x;
  box.height = Math.min(height, y1 + pad + 1) - box.y;
  const local = new Uint8Array(box.width * box.height);
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    local[y * box.width + x] = footprint[(y + box.y) * width + x + box.x] ? 1 : 0;
  }
  const interior = erode(local, box.width, box.height, FOOTPRINT_RIM_PX);
  const opacity = ink.opacity, transmittance = 1 - opacity;
  const unmixedLuma = new Float32Array(local.length);
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    const i = y * box.width + x, p = ((y + box.y) * width + x + box.x) * 4;
    const channel = (c: number) => local[i]
      ? Math.min(255, Math.max(0, (data[p + c]! - opacity * ink.rgb[c]!) / transmittance)) : data[p + c]!;
    unmixedLuma[i] = luma(channel(0), channel(1), channel(2));
  }
  const unmixedEdge = sobel(unmixedLuma, box.width, box.height, interior);
  const unmixedLogEdge = sobel(logLuma(unmixedLuma), box.width, box.height, interior);
  const print = new Uint8Array(local.length);
  let printPixels = 0;
  for (let i = 0; i < print.length; i++) {
    if (interior[i] && unmixedEdge[i]! > PRINT_EDGE && unmixedLogEdge[i]! > PRINT_LOG_EDGE) { print[i] = 1; printPixels++; }
  }
  if (printPixels < MIN_PRINT_PIXELS) return null;
  // Beside the letters (gaps, the shadow) the product is seen directly; a removal may brighten it, never ink it.
  const rim = dilate(local, box.width, box.height, 2);
  const beside = new Uint8Array(local.length);
  const sourceLuma = boxLuma(source, box);
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    const i = y * box.width + x;
    if (!rim[i] && permission?.[(y + box.y) * width + x + box.x]) beside[i] = 1;
  }
  return { box, interior, print, printPixels, unmixedLuma, unmixedLogEdge, beside, sourceLuma };
}

/** Whether a draft on the source grid kept the print read through the ink, and whether it drew new marks there. */
export function checkThroughInkPrint(read: ThroughInkPrint, draft: Raster): ThroughInkPrintCheck {
  const { box, interior, print, unmixedLuma, unmixedLogEdge } = read;
  if (draft.width < box.x + box.width || draft.height < box.y + box.height) throw new Error('Through-ink print check needs the source grid.');
  const draftLuma = boxLuma(draft, box);
  const draftEdge = sobel(draftLuma, box.width, box.height, interior);
  const draftLogEdge = sobel(logLuma(draftLuma), box.width, box.height, interior);
  // The unmixed read still carries the overlay's own shadow, so a kept pixel may be brighter by up to that gain.
  const brightest = 1 / (1 - MAX_OVERLAY_SHADOW);
  let keptPixels = 0;
  for (let i = 0; i < print.length; i++) {
    if (!print[i]) continue;
    const value = draftLuma[i]!, read_ = unmixedLuma[i]!;
    if (value >= read_ - LUMA_TOLERANCE && value <= read_ * brightest + LUMA_TOLERANCE
      && draftLogEdge[i]! >= EDGE_RETENTION * unmixedLogEdge[i]!) keptPixels++;
  }
  const nearPrint = dilate(print, box.width, box.height, ADDED_EDGE_CLEARANCE_PX);
  let addedEdgePixels = 0;
  for (let i = 0; i < print.length; i++) {
    if (interior[i] && !nearPrint[i] && draftEdge[i]! > PRINT_EDGE && draftLogEdge[i]! > PRINT_LOG_EDGE
      && unmixedLogEdge[i]! < PRINT_LOG_EDGE / 2) addedEdgePixels++;
  }
  const clear = dilate(print, box.width, box.height, 1);
  let addedInkUnder = 0, addedInkBeside = 0;
  for (let i = 0; i < print.length; i++) {
    if (interior[i] && !clear[i] && draftLuma[i]! < unmixedLuma[i]! - ADDED_INK_DROP) addedInkUnder++;
    if (read.beside[i] && draftLuma[i]! < read.sourceLuma[i]! - ADDED_INK_DROP) addedInkBeside++;
  }
  const keptShare = keptPixels / read.printPixels;
  return { printPixels: read.printPixels, keptPixels, keptShare, addedEdgePixels, addedInkUnder, addedInkBeside,
    kept: keptShare >= KEPT_SHARE && addedEdgePixels <= ADDED_EDGE_LIMIT
      && addedInkUnder <= ADDED_INK_UNDER_LIMIT && addedInkBeside <= ADDED_INK_BESIDE_LIMIT };
}
