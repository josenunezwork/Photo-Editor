import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
export { GEMINI_HARD_MASK_LIMITS, GEMINI_HARD_MASK_PATCH_KINDS, GEMINI_HARD_MASK_REVISION_SUFFIX, planGeminiHardMaskWindow } from '@/lib/automation/generalImage/paidImagePlan';
import { attachedCastShadow, growThinRemovalMatte } from './layerSourceExecutor';
import type { PaidPatchKind } from './paidPatchPrompt';
import type { GenerativeSoftZone } from './composePaidCarrierResult';
import { geminiEditInput } from './geminiEditInput';
import type { GeminiThinkingLevel } from './imagePrices';

export type GeminiRegionalMaskMode = 'envelope' | 'hard-mask' | 'auto';

// Omit aspect_ratio (reply keeps the base's native size) and omit max_output_tokens (Nano Banana 3 rejects it).
export function geminiHardMaskRequestBody(input: Readonly<{
  model: string; width: number; height: number; basePngBase64: string; maskPngBase64: string; prompt: string;
  patchKind: PaidPatchKind | undefined; thinkingLevel: GeminiThinkingLevel; imageSize: '1K' | '2K';
}>): string {
  const parts = geminiEditInput({
    width: input.width, height: input.height, focused: true, sourcePngBase64: input.basePngBase64, maskPngBase64: input.maskPngBase64,
    context: [], prompt: input.prompt, patchKind: input.patchKind, regionalDefault: true,
  });
  let images = 0;
  const tagged = parts.map(part => part.type !== 'image' ? part
    : { ...part, annotations: [{ type: 'image_metadata', reference_type: images++ === 0 ? 'base_image' : 'mask' }] });
  return JSON.stringify({ model: input.model, input: tagged, store: false, tools: [], generation_config: { thinking_level: input.thinkingLevel, tool_choice: 'none' }, response_format: { type: 'image', mime_type: 'image/png', image_size: input.imageSize, background: 'opaque' } });
}

export function geminiHardMaskImageSize(width: number, height: number): '1K' | '2K' {
  return width * height <= 1024 * 1024 ? '1K' : '2K';
}

// Minimum 16 px (1/64 of long side) margin keeps the blended mask edge outside the write zone; 4 px left pale blocks on straight edges.
export function geminiHardMaskMarginPx(width: number, height: number): number {
  return Math.max(16, Math.round(Math.max(width, height) / 64));
}

const NEIGHBOUR_EDGE_FLOOR = 24;
const NEIGHBOUR_KEEP_OUT_PX = 4;
const NEIGHBOUR_TOUCH_PX = 3;

export function geminiHardMaskNeighbours(
  source: Uint8Array,
  seed: Uint8Array,
  region: Uint8Array,
  width: number,
  height: number,
  marginPx: number,
  touchingObjects = false,
): { neighbour: Uint8Array; touchingPixels: number } {
  const pixels = width * height;
  const luma = new Float32Array(pixels);
  for (let i = 0, at = 0; i < pixels; i++, at += 4) luma[i] = 0.2126 * source[at]! + 0.7152 * source[at + 1]! + 0.0722 * source[at + 2]!;
  const strength = new Float32Array(pixels);
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    const gx = luma[i - width + 1]! + 2 * luma[i + 1]! + luma[i + width + 1]! - luma[i - width - 1]! - 2 * luma[i - 1]! - luma[i + width - 1]!;
    const gy = luma[i + width - 1]! + 2 * luma[i + width]! + luma[i + width + 1]! - luma[i - width - 1]! - 2 * luma[i - width]! - luma[i - width + 1]!;
    strength[i] = Math.hypot(gx, gy) / 4;
  }
  const histogram = new Uint32Array(256);
  let sampled = 0;
  for (let i = 0; i < pixels; i++) if (region[i] && !seed[i]) { histogram[Math.min(255, Math.round(strength[i]!))]!++; sampled++; }
  let p90 = 0;
  for (let subtotal = 0; p90 < 255 && subtotal < sampled * 0.9; p90++) subtotal += histogram[p90]!;
  const bar = Math.max(NEIGHBOUR_EDGE_FLOOR, 1.5 * p90);
  const wall = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) if (strength[i]! >= bar && !seed[i]) wall[i] = 1;
  const barrier = dilateSquare(wall, width, height, 1);
  const reached = Uint8Array.from(seed);
  const queue = new Int32Array(pixels);
  let tail = 0;
  for (let i = 0; i < pixels; i++) if (seed[i]) queue[tail++] = i;
  for (let head = 0; head < tail; head++) {
    const at = queue[head]!, x = at % width;
    for (const next of [at - width, at + width, x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1]) {
      if (next < 0 || next >= pixels || reached[next] || !region[next] || barrier[next] && !seed[next]) continue;
      reached[next] = 1;
      queue[tail++] = next;
    }
  }
  const grown = dilateSquare(reached, width, height, 3);
  const shrunk = dilateSquare(Uint8Array.from(grown, value => (value ? 0 : 1)), width, height, 3);
  const open = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) open[i] = region[i] && shrunk[i] && !seed[i] ? 1 : 0;
  const neighbour = new Uint8Array(pixels);
  const nearSeed = dilateSquare(seed, width, height, NEIGHBOUR_TOUCH_PX);
  const minimumArea = Math.max(64, Math.round(marginPx * marginPx / 2));
  let touchingPixels = 0;
  for (let start = 0; start < pixels; start++) {
    if (!open[start]) continue;
    tail = 0;
    queue[tail++] = start;
    open[start] = 0;
    let crossesOut = false, touching = 0;
    for (let head = 0; head < tail; head++) {
      const at = queue[head]!, x = at % width;
      if (nearSeed[at]) touching++;
      if (x === 0 || x === width - 1 || at < width || at >= pixels - width) crossesOut = true;
      for (const next of [at - width, at + width, x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1]) {
        if (next < 0 || next >= pixels) continue;
        if (!region[next]) { crossesOut = true; continue; }
        if (!open[next]) continue;
        open[next] = 0;
        queue[tail++] = next;
      }
    }
    if (!crossesOut || tail < minimumArea) continue;
    for (let k = 0; k < tail; k++) neighbour[queue[k]!] = 1;
    touchingPixels += touching;
  }
  if (!touchingObjects) return { neighbour, touchingPixels };
  const visited = fillEnclosed(seed, width, height);
  const pieces: { start: number; end: number; rim: number; bounded: boolean; colour: readonly [number, number, number] }[] = [];
  tail = 0;
  for (let start = 0; start < pixels; start++) {
    if (!nearSeed[start] || barrier[start] || visited[start]) continue;
    const first = tail;
    queue[tail++] = start;
    visited[start] = 1;
    let rim = 0, bounded = true, red = 0, green = 0, blue = 0;
    for (let head = first; head < tail; head++) {
      const at = queue[head]!, x = at % width;
      if (nearSeed[at]) { rim++; red += source[at * 4]!; green += source[at * 4 + 1]!; blue += source[at * 4 + 2]!; }
      if (x === 0 || x === width - 1 || at < width || at >= pixels - width) bounded = false;
      for (const next of [at - width, at + width, x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1]) {
        if (next < 0 || next >= pixels || visited[next] || barrier[next]) continue;
        visited[next] = 1;
        queue[tail++] = next;
      }
    }
    pieces.push({ start: first, end: tail, rim, bounded, colour: [red / rim, green / rim, blue / rim] });
  }
  const widest = pieces.reduce((best, piece) => Math.max(best, piece.rim), 0);
  const surround = pieces.findIndex(piece => piece.rim === widest);
  const ground = pieces[surround]?.colour ?? [0, 0, 0];
  for (const [index, piece] of pieces.entries()) {
    if (index === surround || piece.rim < marginPx || piece.end - piece.start < minimumArea) continue;
    if (!piece.bounded && piece.colour.every((value, channel) => Math.abs(value - ground[channel]!) < NEIGHBOUR_EDGE_FLOOR)) continue;
    for (let k = piece.start; k < piece.end; k++) if (region[queue[k]!]) neighbour[queue[k]!] = 1;
    touchingPixels += piece.rim;
  }
  return { neighbour, touchingPixels };
}

function fillEnclosed(mask: Uint8Array, width: number, height: number): Uint8Array {
  const pixels = width * height, outside = new Uint8Array(pixels), queue = new Int32Array(pixels);
  let tail = 0;
  const enter = (i: number) => { if (!mask[i] && !outside[i]) { outside[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x++) { enter(x); enter(pixels - width + x); }
  for (let y = 0; y < height; y++) { enter(y * width); enter(y * width + width - 1); }
  for (let head = 0; head < tail; head++) {
    const at = queue[head]!, x = at % width;
    if (at >= width) enter(at - width);
    if (at < pixels - width) enter(at + width);
    if (x > 0) enter(at - 1);
    if (x < width - 1) enter(at + 1);
  }
  return Uint8Array.from(outside, value => (value ? 0 : 1));
}

/**
 * A cast shadow lying apart from the target: a dark piece of the write zone, at least margin x margin px, that the
 * sent mask does not cover. The model leaves shadows outside the mask, so such a call belongs to the envelope. Dark is
 * measured against the uncovered zone's own median and spread, so grain and veins do not count.
 */
function hasDetachedShadow(source: Uint8Array, zone: Uint8Array, covered: Uint8Array, width: number, height: number, marginPx: number): boolean {
  const pixels = width * height, histogram = new Uint32Array(256), luma = new Uint8Array(pixels);
  let uncovered = 0;
  for (let i = 0, at = 0; i < pixels; i++, at += 4) {
    if (!zone[i] || covered[i]) continue;
    luma[i] = Math.round(0.2126 * source[at]! + 0.7152 * source[at + 1]! + 0.0722 * source[at + 2]!);
    histogram[luma[i]!]!++;
    uncovered++;
  }
  if (uncovered < marginPx * marginPx) return false;
  const level = (share: number) => { let bin = 0; for (let subtotal = histogram[0]!; subtotal < uncovered * share && bin < 255;) subtotal += histogram[++bin]!; return bin; };
  const median = level(0.5), dark = median - Math.max(20, 2 * (median - level(0.25)));
  const open = new Uint8Array(pixels), queue = new Int32Array(uncovered);
  for (let i = 0; i < pixels; i++) open[i] = zone[i] && !covered[i] && luma[i]! < dark ? 1 : 0;
  for (let start = 0; start < pixels; start++) {
    if (!open[start]) continue;
    let tail = 0;
    queue[tail++] = start;
    open[start] = 0;
    for (let head = 0; head < tail; head++) {
      const at = queue[head]!, x = at % width;
      for (const next of [at - width, at + width, x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1]) {
        if (next < 0 || next >= pixels || !open[next]) continue;
        open[next] = 0;
        queue[tail++] = next;
      }
    }
    if (tail >= marginPx * marginPx) return true;
  }
  return false;
}

export function geminiHardMaskPlane(
  source: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  softZone: GenerativeSoftZone | null,
  neighbourSafe = false,
  touchingObjects = false,
): { rgba: Uint8Array; editablePixels: number; shadowPixels: number; marginPx: number; neighbourPixels: number; neighbourTouchingPixels: number; wrappedPixels: number; neighbourOverlap: boolean; detachedShadow: boolean } {
  const pixels = width * height;
  if (source.length !== pixels * 4 || mask.length !== pixels * 4) throw new Error('Gemini hard mask dimensions are invalid.');
  const zone = Uint8Array.from({ length: pixels }, (_, i) => (mask[i * 4 + 3]! > 0 ? 1 : 0));
  const matte = softZone ? Uint8Array.from(softZone.core, value => (value ? 1 : 0)) : zone;
  const thin = growThinRemovalMatte(source, matte, width, height);
  const editable = Uint8Array.from(zone);
  const target = Uint8Array.from(matte);
  let shadowPixels = 0;
  if (thin) {
    for (let i = 0; i < pixels; i++) if (thin.alpha[i]) editable[i] = target[i] = 1;
    shadowPixels = thin.shadowPixels;
  } else {
    const shadow = attachedCastShadow(source, matte, width, height);
    if (shadow) for (let i = 0; i < pixels; i++) if (shadow[i]) { if (!editable[i]) shadowPixels++; editable[i] = target[i] = 1; }
  }
  const marginPx = geminiHardMaskMarginPx(width, height);
  const tight = neighbourSafe;
  const widened = tight ? fillEnclosed(dilateSquare(target, width, height, marginPx), width, height) : dilateSquare(editable, width, height, marginPx);
  let keepOut: Uint8Array | null = null, neighbourPixels = 0, neighbourTouchingPixels = 0;
  if (tight) {
    const seed = dilateSquare(target, width, height, 2);
    const found = geminiHardMaskNeighbours(source, seed, widened, width, height, marginPx, touchingObjects);
    for (let i = 0; i < pixels; i++) if (found.neighbour[i]) neighbourPixels++;
    neighbourTouchingPixels = found.touchingPixels;
    if (neighbourPixels > 0) {
      keepOut = dilateSquare(found.neighbour, width, height, NEIGHBOUR_KEEP_OUT_PX);
      for (let i = 0; i < pixels; i++) if (seed[i]) keepOut[i] = 0;
    }
  }
  let wrappedPixels = 0;
  if (tight) {
    const between = new Uint8Array(pixels);
    for (let y = 0; y < height; y++) {
      let first = -1, last = -1;
      for (let x = 0; x < width; x++) if (target[y * width + x]) { if (first < 0) first = x; last = x; }
      for (let x = first + 1; first >= 0 && x < last; x++) between[y * width + x] = 1;
    }
    for (let x = 0; x < width; x++) {
      let first = -1, last = -1;
      for (let y = 0; y < height; y++) if (target[y * width + x]) { if (first < 0) first = y; last = y; }
      for (let y = first + 1; first >= 0 && y < last; y++) between[y * width + x] = 1;
    }
    for (let i = 0; i < pixels; i++) if (between[i] && zone[i] && !widened[i]) wrappedPixels++;
  }
  const neighbourOverlap = tight && (neighbourTouchingPixels >= marginPx || wrappedPixels >= marginPx * marginPx);
  const detachedShadow = tight && hasDetachedShadow(source, zone, widened, width, height, marginPx);
  const rgba = new Uint8Array(pixels * 4);
  let editablePixels = 0;
  for (let i = 0; i < pixels; i++) {
    const on = widened[i] && !softZone?.protectedPixels?.[i] && !keepOut?.[i] ? 255 : 0;
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = on;
    rgba[i * 4 + 3] = 255;
    if (on) editablePixels++;
  }
  return { rgba, editablePixels, shadowPixels, marginPx, neighbourPixels, neighbourTouchingPixels, wrappedPixels, neighbourOverlap, detachedShadow };
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
export function readGeminiPngGeometry(bytes: Uint8Array): Readonly<{ width: number; height: number }> | null {
  if (bytes.length < 33 || PNG_SIGNATURE.some((value, i) => bytes[i] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return null;
  const width = view.getUint32(16), height = view.getUint32(20);
  return width > 0 && height > 0 && width <= 16_384 && height <= 16_384 ? Object.freeze({ width, height }) : null;
}
