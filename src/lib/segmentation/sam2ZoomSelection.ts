// Zoom-in re-encode for Ask's Point and Brush marks. At the full-frame 1024 resize a cord, a lace or a lamp's stem is
// one or two cells wide in the decoder's 256-square logits, so the model has no candidate for it (best cord-sized
// IoU 0.02, thinselect 2026-12-08). Here a square window around the mark is encoded again by the same encoder, which
// puts three to four times the pixels on the thing, and the window's logits are pasted back into frame space.
//
// It runs only after the full-frame answer is backdrop-like (no object, or a region touching two or more photo
// edges); every other mark is exactly the full-frame answer. A window loses context, so its answer is used only on
// evidence: see {@link selectZoomClickPlane}.
//
// Worker-safe: pure functions over typed arrays.

import { PROMPT_OBJECT_CANDIDATES, PROMPT_OBJECT_MASK_SIZE } from './promptObjectModel';
import { fillSmallHoles, partAt, planeIndex, removeSmallIslands, selectClickMarkPlane, type PromptPointsDecode } from './sam2MaskSelection';
import type { PromptPoint } from './sam2PromptEncode';

const M = PROMPT_OBJECT_MASK_SIZE;
const PLANE = M * M;

/** A window as fractions of the frame (0..1, x0 < x1, y0 < y1). The same fractions hold in frame and output pixels. */
export interface PromptZoomWindow { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** One window to encode and the prompts to decode in it, each prompt one or two points in output pixels. */
export interface PromptZoomStep {
  readonly window: PromptZoomWindow;
  /**
   * Decoded first when present; its answer is passed with the others and decides, through
   * {@link zoomProbeNeeded}, which of `prompts` are decoded at all.
   */
  readonly lead?: readonly PromptPoint[];
  readonly prompts: readonly (readonly PromptPoint[])[];
}

/** One decoder answer in a window; `point` and `points` are in output pixels, the logits in the window's plane. */
export interface PromptZoomDecode {
  readonly window: PromptZoomWindow;
  readonly point: PromptPoint;
  readonly points: readonly PromptPoint[];
  readonly logits: Float32Array;
  readonly iou: ArrayLike<number>;
}

/** Window sides tried around a click, as fractions of the frame's long edge. */
export const PROMPT_ZOOM_FRACTIONS = [1 / 3, 1 / 4] as const;

/**
 * A square window (in pixels) of `fraction` of the long edge, centred on `point` (output pixels of a `width` x
 * `height` frame) and shifted, never shrunk, to lie inside the frame.
 */
export function zoomWindowAround(point: PromptPoint, width: number, height: number, fraction: number): PromptZoomWindow {
  const side = fraction * Math.max(width, height);
  const sx = Math.min(1, side / width), sy = Math.min(1, side / height);
  const x0 = Math.min(1 - sx, Math.max(0, point.x / width - sx / 2));
  const y0 = Math.min(1 - sy, Math.max(0, point.y / height - sy / 2));
  return { x0, y0, x1: x0 + sx, y1: y0 + sy };
}

/** The window's integer pixel rectangle in a `width` x `height` frame, and the window those pixels exactly cover. */
export function zoomFrameRect(window: PromptZoomWindow, width: number, height: number): { x: number; y: number; width: number; height: number; window: PromptZoomWindow } {
  const x = Math.max(0, Math.min(width - 1, Math.round(window.x0 * width)));
  const y = Math.max(0, Math.min(height - 1, Math.round(window.y0 * height)));
  const w = Math.max(1, Math.min(width - x, Math.round(window.x1 * width) - x));
  const h = Math.max(1, Math.min(height - y, Math.round(window.y1 * height) - y));
  return { x, y, width: w, height: h, window: { x0: x / width, y0: y / height, x1: (x + w) / width, y1: (y + h) / height } };
}

/** `point` (output pixels of a `width` x `height` frame) in the pixels of a `cropWidth` x `cropHeight` window crop. */
export function zoomLocalPoint(point: PromptPoint, window: PromptZoomWindow, width: number, height: number, cropWidth: number, cropHeight: number): PromptPoint {
  return {
    x: ((point.x / width - window.x0) / (window.x1 - window.x0)) * cropWidth,
    y: ((point.y / height - window.y0) / (window.y1 - window.y0)) * cropHeight,
  };
}

/** The window plane's cell under `point` (output pixels), or -1 outside the window. */
export function zoomCell(point: PromptPoint, window: PromptZoomWindow, width: number, height: number): number {
  const u = (point.x / width - window.x0) / (window.x1 - window.x0), v = (point.y / height - window.y0) / (window.y1 - window.y0);
  if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return -1;
  return Math.min(M - 1, Math.floor(v * M)) * M + Math.min(M - 1, Math.floor(u * M));
}

/** Bits (top 1, bottom 2, left 4, right 8) of the window sides that lie on the photo's own edges. */
export function zoomPhotoEdgeBits(window: PromptZoomWindow): number {
  const at = (v: number, edge: number) => Math.abs(v - edge) < 1e-6;
  return (at(window.y0, 0) ? 1 : 0) | (at(window.y1, 1) ? 2 : 0) | (at(window.x0, 0) ? 4 : 0) | (at(window.x1, 1) ? 8 : 0);
}

/** Bits (top 1, bottom 2, left 4, right 8) of the plane sides a 0/1 map touches. */
export function planeEdgeBits(inside: Uint8Array): number {
  let bits = 0;
  for (let i = 0; i < M; i++) {
    if (inside[i]) bits |= 1;
    if (inside[(M - 1) * M + i]) bits |= 2;
    if (inside[i * M]) bits |= 4;
    if (inside[i * M + M - 1]) bits |= 8;
  }
  return bits;
}
export const bitCount = (bits: number) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1) + ((bits >> 3) & 1);

export function zoomCandidatePlane(decode: PromptZoomDecode, index: number): Float32Array {
  if (decode.logits.length !== PROMPT_OBJECT_CANDIDATES * PLANE || decode.iou.length !== PROMPT_OBJECT_CANDIDATES) {
    throw new Error('The object selector returned an unexpected output.');
  }
  return decode.logits.subarray(index * PLANE, (index + 1) * PLANE);
}

/**
 * Pastes window logits into a `width` x `height` 0/255 mask: each output pixel inside a window samples that window's
 * logits bilinearly (half-pixel centres), several windows combine as a per-pixel maximum, and pixels outside every
 * window stay 0.
 */
export function pasteZoomPlanes(parts: readonly { window: PromptZoomWindow; plane: Float32Array }[], width: number, height: number, out = new Uint8Array(width * height)): Uint8Array {
  for (const { window, plane } of parts) {
    if (plane.length !== PLANE) throw new Error('Invalid mask for the object selector.');
    const px0 = Math.max(0, Math.floor(window.x0 * width)), px1 = Math.min(width, Math.ceil(window.x1 * width));
    const py0 = Math.max(0, Math.floor(window.y0 * height)), py1 = Math.min(height, Math.ceil(window.y1 * height));
    const sx = M / ((window.x1 - window.x0) * width), sy = M / ((window.y1 - window.y0) * height);
    for (let y = py0; y < py1; y++) {
      const fy = ((y + 0.5) - window.y0 * height) * sy - 0.5;
      if (fy < -0.5 || fy > M - 0.5) continue;
      const cy = Math.max(0, Math.min(M - 1, fy));
      const y0 = Math.floor(cy), y1 = Math.min(M - 1, y0 + 1), wy = cy - y0;
      for (let x = px0; x < px1; x++) {
        const fx = ((x + 0.5) - window.x0 * width) * sx - 0.5;
        if (fx < -0.5 || fx > M - 0.5) continue;
        const cx = Math.max(0, Math.min(M - 1, fx));
        const x0 = Math.floor(cx), x1 = Math.min(M - 1, x0 + 1), wx = cx - x0;
        const top = plane[y0 * M + x0]! * (1 - wx) + plane[y0 * M + x1]! * wx;
        const bottom = plane[y1 * M + x0]! * (1 - wx) + plane[y1 * M + x1]! * wx;
        if (top * (1 - wy) + bottom * wy > 0) out[y * width + x] = 255;
      }
    }
  }
  return out;
}

/** The photo is kept for zoom windows at most this size on its long edge: three times the encoder's input. */
export const PROMPT_ZOOM_SOURCE_EDGE = 3072;

interface ZoomFrame { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

/** `frame` itself when it fits {@link PROMPT_ZOOM_SOURCE_EDGE}, otherwise an area-averaged copy that does. */
export function zoomSourceFrame<F extends ZoomFrame>(frame: F): ZoomFrame {
  const scale = PROMPT_ZOOM_SOURCE_EDGE / Math.max(frame.width, frame.height);
  if (scale >= 1) return frame;
  const width = Math.max(1, Math.round(frame.width * scale)), height = Math.max(1, Math.round(frame.height * scale));
  const rgba = new Uint8Array(width * height * 4);
  // Per-column source spans are fixed for the whole frame; sums are exact integers, so the result is unchanged.
  const sx0 = new Int32Array(width), xCnt = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    const a = Math.floor((x * frame.width) / width), b = Math.max(a + 1, Math.floor(((x + 1) * frame.width) / width));
    sx0[x] = a; xCnt[x] = b - a;
  }
  const sum = new Uint32Array(width * 4);
  for (let y = 0; y < height; y++) {
    const sy0 = Math.floor((y * frame.height) / height), sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * frame.height) / height));
    sum.fill(0);
    for (let sy = sy0; sy < sy1; sy++) {
      const rowBase = sy * frame.width;
      for (let x = 0; x < width; x++) {
        let p = (rowBase + sx0[x]!) * 4, r = 0, g = 0, b = 0, a = 0;
        for (let k = xCnt[x]!; k > 0; k--, p += 4) { r += frame.rgba[p]!; g += frame.rgba[p + 1]!; b += frame.rgba[p + 2]!; a += frame.rgba[p + 3]!; }
        const o = x * 4;
        sum[o] += r; sum[o + 1] += g; sum[o + 2] += b; sum[o + 3] += a;
      }
    }
    const rows = sy1 - sy0;
    for (let x = 0; x < width; x++) {
      const n = xCnt[x]! * rows, o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) rgba[o + c] = Math.round(sum[x * 4 + c]! / n);
    }
  }
  return { width, height, rgba };
}

/**
 * The source zoom windows should be cut from when the page answers with `frame` for a photo held as `current`:
 * `frame` capped at {@link PROMPT_ZOOM_SOURCE_EDGE}, when it is well formed, larger than `current` and the same
 * photo's shape (within one pixel of rounding at either size); otherwise null and `current` stays.
 */
export function zoomSourceUpgrade(current: ZoomFrame, frame: ZoomFrame): ZoomFrame | null {
  const { width, height } = frame;
  if (!(Number.isSafeInteger(width) && Number.isSafeInteger(height) && width >= 1 && height >= 1) || frame.rgba.length !== width * height * 4) return null;
  if (Math.max(width, height) <= Math.max(current.width, current.height)) return null;
  // Rounding each size to whole pixels moves the cross product by at most half the sum of all four sides (plus 1/4).
  if (Math.abs(width * current.height - height * current.width) > (width + height + current.width + current.height + 1) / 2) return null;
  return zoomSourceFrame(frame);
}

/** The RGBA pixels of `rect` in `frame`. */
export function zoomCropFrame(frame: ZoomFrame, rect: { x: number; y: number; width: number; height: number }): Uint8Array {
  const out = new Uint8Array(rect.width * rect.height * 4);
  for (let y = 0; y < rect.height; y++) {
    const from = ((rect.y + y) * frame.width + rect.x) * 4;
    out.set(frame.rgba.subarray(from, from + rect.width * 4), y * rect.width * 4);
  }
  return out;
}


/** A click's full-frame answer at or above this many photo edges (for the part holding the click) is a backdrop. */
export const PROMPT_ZOOM_BACKDROP_EDGES = 2;

/**
 * True when a click's full-frame answer is backdrop-like: no object, or the part of the chosen mask holding the click
 * touches {@link PROMPT_ZOOM_BACKDROP_EDGES} or more photo edges (the wall or table it was taken from). These are the
 * answers contact seeds already refuse to grow (sam2MaskSelection.ts), and the only ones zoom may replace.
 */
export function clickIsBackdropLike(decodes: readonly PromptPointsDecode[], width: number, height: number): boolean {
  const first = decodes[0];
  if (!first) return false;
  const choice = selectClickMarkPlane(decodes, width, height);
  if (!choice) return true;
  const inside = new Uint8Array(PLANE);
  for (let i = 0; i < PLANE; i++) if (choice.plane[i]! > 0) inside[i] = 1;
  const part = partAt(inside, planeIndex(first.point, width, height));
  return !part || bitCount(planeEdgeBits(part)) >= PROMPT_ZOOM_BACKDROP_EDGES;
}

/** The window a backdrop-like click is re-encoded in, as a share of the long edge. */
export const PROMPT_ZOOM_CLICK_FRACTION = 1 / 3;
/** Ring probes around the click: radii in output pixels per 1000 pixels of the long edge, eight directions each. */
export const PROMPT_ZOOM_PROBE_RADII = [4, 8, 12] as const;
/** A probe's candidate is a thin thing only at this predicted IoU or more... */
export const PROMPT_ZOOM_THIN_IOU = 0.85;
/** ...covering this share of the window or more (not a speck) and at most the second (not a region)... */
export const PROMPT_ZOOM_THIN_MIN_COVERAGE = 0.002;
export const PROMPT_ZOOM_THIN_MAX_COVERAGE = 0.3;
/** ...at most this half-width and this far from the click, both per 1000 output pixels of the long edge... */
export const PROMPT_ZOOM_THIN_HALF_WIDTH = 8;
export const PROMPT_ZOOM_THIN_NEAR = 8;
/** ...and only when this many probes found the same thing (half of the smaller inside the larger, both ways IoU). */
export const PROMPT_ZOOM_THIN_VOTES = 3;
export const PROMPT_ZOOM_THIN_AGREE_IOU = 0.5;

/** Ring probe points around `click` (output pixels), inside the frame. */
export function zoomProbePoints(click: PromptPoint, width: number, height: number): PromptPoint[] {
  const scale = Math.max(width, height) / 1000;
  const out: PromptPoint[] = [];
  for (const r of PROMPT_ZOOM_PROBE_RADII) {
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const x = click.x + Math.cos(a) * r * scale, y = click.y + Math.sin(a) * r * scale;
      if (x >= 0 && y >= 0 && x < width && y < height) out.push({ x, y });
    }
  }
  return out;
}

/**
 * The zoom steps for a mark: none unless it is a click whose full-frame answer is backdrop-like; then one window of
 * {@link PROMPT_ZOOM_CLICK_FRACTION} around the click, decoded at each ring probe ({@link zoomProbePoints}).
 */
export function zoomPlan(mode: 'click' | 'part' | 'stroke', decodes: readonly PromptPointsDecode[], width: number, height: number): PromptZoomStep[] {
  if (mode !== 'click' || !decodes[0] || !clickIsBackdropLike(decodes, width, height)) return [];
  const click = decodes[0].point;
  return [{ window: zoomWindowAround(click, width, height, PROMPT_ZOOM_CLICK_FRACTION), lead: [click], prompts: zoomProbePoints(click, width, height).map((p) => [p]) }];
}

/**
 * False when `probe` (output pixels) lies inside the most confident candidate holding the click in the click's own
 * window answer `lead`: that probe sits on the same wall or desk as the click, and a probe's candidate that holds the
 * click never qualifies (see {@link selectZoomThinPlane}). Measured on the 25 zoomed clicks of the thinselect set
 * (2026-12-08): all 11 probes that qualified lay outside it, and 581 of the 600 probes inside (native-size windows). The lead's own answer
 * holds the click, so it never qualifies either and may be passed with the probes.
 */
export function zoomProbeNeeded(lead: PromptZoomDecode, probe: PromptPoint, width: number, height: number): boolean {
  const clickCell = zoomCell(lead.point, lead.window, width, height), cell = zoomCell(probe, lead.window, width, height);
  if (clickCell < 0 || cell < 0) return true;
  let best = -1;
  for (let k = 0; k < PROMPT_OBJECT_CANDIDATES; k++) {
    if (zoomCandidatePlane(lead, k)[clickCell]! > 0 && (best < 0 || Number(lead.iou[k]) > Number(lead.iou[best]))) best = k;
  }
  return best < 0 || !(zoomCandidatePlane(lead, best)[cell]! > 0);
}

/** Largest 8-connected distance from a mask cell to the nearest cell outside it (or the plane's border). */
export function planeHalfWidth(inside: Uint8Array): number {
  const d = new Int32Array(PLANE);
  for (let i = 0; i < PLANE; i++) d[i] = inside[i] ? PLANE : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= M || y >= M ? 0 : d[y * M + x]!);
  for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
    const i = y * M + x;
    if (d[i]) d[i] = Math.min(d[i]!, Math.min(at(x - 1, y), at(x, y - 1), at(x - 1, y - 1), at(x + 1, y - 1)) + 1);
  }
  let most = 0;
  for (let y = M - 1; y >= 0; y--) for (let x = M - 1; x >= 0; x--) {
    const i = y * M + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i]!, Math.min(at(x + 1, y), at(x, y + 1), at(x + 1, y + 1), at(x - 1, y + 1)) + 1);
    if (d[i]! > most) most = d[i]!;
  }
  return most;
}

export interface PromptZoomThinDecision {
  /** The chosen window candidate, or null when the full-frame answer stands. */
  readonly choice: { readonly window: PromptZoomWindow; readonly plane: Float32Array; readonly point: PromptPoint } | null;
  /** Probe answers that qualified as a thin thing, and the votes of the best-agreed one. */
  readonly qualified: number;
  readonly votes: number;
}

/**
 * A click that just missed a cord: the full-frame answer is the wall or desk beside it (measured on all three cord
 * marks of the thinselect set: 3 to 15 photo pixels off the cord, 2026-12-08), and the window decoded at the click
 * is that backdrop too. A ring probe that lands on the cord returns it, at window scale, as a confident thin mask.
 * A probe's candidate qualifies when it holds its probe but not the click, has a predicted IoU of at least
 * {@link PROMPT_ZOOM_THIN_IOU}, covers a cord's share of the window, touches at most one photo edge (window sides
 * inside the photo do not count: a cord crosses them), is at most {@link PROMPT_ZOOM_THIN_HALF_WIDTH} half-wide and
 * passes within {@link PROMPT_ZOOM_THIN_NEAR} of the click. It is used only when {@link PROMPT_ZOOM_THIN_VOTES}
 * probes agree on it; a wall, a table or a speck of texture never gathers those votes (0 of the 21 backdrop clicks).
 */
export function selectZoomThinPlane(click: PromptPoint, zooms: readonly PromptZoomDecode[], width: number, height: number): PromptZoomThinDecision {
  const scale = Math.max(width, height) / 1000;
  const picks: { window: PromptZoomWindow; plane: Float32Array; inside: Uint8Array; area: number; iou: number; point: PromptPoint }[] = [];
  for (const zoom of zooms) {
    const w = zoom.window;
    const cellPx = ((w.x1 - w.x0) * width) / M;
    const clickCell = zoomCell(click, w, width, height), probeCell = zoomCell(zoom.point, w, width, height);
    if (clickCell < 0 || probeCell < 0) continue;
    const photoBits = zoomPhotoEdgeBits(w);
    let best: (typeof picks)[number] | null = null;
    for (let k = 0; k < PROMPT_OBJECT_CANDIDATES; k++) {
      const iou = Number(zoom.iou[k]);
      if (!(iou >= PROMPT_ZOOM_THIN_IOU) || (best && iou <= best.iou)) continue;
      const plane = zoomCandidatePlane(zoom, k);
      if (!(plane[probeCell]! > 0) || plane[clickCell]! > 0) continue;
      const inside = new Uint8Array(PLANE);
      let area = 0;
      for (let i = 0; i < PLANE; i++) if (plane[i]! > 0) { inside[i] = 1; area++; }
      if (area < PROMPT_ZOOM_THIN_MIN_COVERAGE * PLANE || area > PROMPT_ZOOM_THIN_MAX_COVERAGE * PLANE) continue;
      if (bitCount(planeEdgeBits(inside) & photoBits) > 1) continue;
      if (planeHalfWidth(inside) * cellPx > PROMPT_ZOOM_THIN_HALF_WIDTH * scale) continue;
      const cx = clickCell % M, cy = (clickCell - cx) / M, near = (PROMPT_ZOOM_THIN_NEAR * scale) / cellPx;
      let close = false;
      for (let i = 0; i < PLANE && !close; i++) if (inside[i] && Math.hypot((i % M) - cx, Math.floor(i / M) - cy) <= near) close = true;
      if (!close) continue;
      best = { window: w, plane, inside, area, iou, point: zoom.point };
    }
    if (best) picks.push(best);
  }
  let chosen = -1, votes = 0;
  picks.forEach((a, i) => {
    let agree = 0;
    for (const b of picks) {
      if (b.window.x0 !== a.window.x0 || b.window.y0 !== a.window.y0 || b.window.x1 !== a.window.x1 || b.window.y1 !== a.window.y1) continue;
      let shared = 0;
      for (let p = 0; p < PLANE; p++) shared += a.inside[p]! & b.inside[p]!;
      if (shared >= PROMPT_ZOOM_THIN_AGREE_IOU * (a.area + b.area - shared)) agree++;
    }
    if (agree > votes || (agree === votes && chosen >= 0 && a.iou > picks[chosen]!.iou)) { votes = agree; chosen = i; }
  });
  if (chosen < 0 || votes < PROMPT_ZOOM_THIN_VOTES) return { choice: null, qualified: picks.length, votes };
  const pick = picks[chosen]!;
  return { choice: { window: pick.window, plane: pick.plane.slice(), point: pick.point }, qualified: picks.length, votes };
}

/** The zoom answer as a 0/255 mask at `width` x `height`, or null to keep the full-frame answer. */
export function resolveZoomMask(mode: 'click' | 'part' | 'stroke', decodes: readonly PromptPointsDecode[], zooms: readonly PromptZoomDecode[], width: number, height: number): Uint8Array | null {
  if (mode !== 'click' || !decodes[0] || !zooms.length) return null;
  const { choice } = selectZoomThinPlane(decodes[0].point, zooms, width, height);
  if (!choice) return null;
  const alpha = pasteZoomPlanes([choice], width, height);
  fillSmallHoles(alpha, width, height);
  removeSmallIslands(alpha, width, height, [choice.point]);
  return alpha;
}
