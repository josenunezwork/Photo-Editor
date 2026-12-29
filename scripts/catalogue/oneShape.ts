// One shape for every photo (`catalogue:one-shape`): the photo is only scaled and placed, its own backdrop stays, and a
// plain backdrop is continued where the new shape is wider or taller than the photo. Nothing is cut out and no light or
// color is changed. A photo whose missing part would have to be invented, or whose product is not found, is held.
import { isTextPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { resampleSourceOpaque } from '@/lib/marketplace/resample';

import type { DecodedSource } from '../marketplaceBatch/decode';
import { CONSISTENCY_ENLARGEMENT_MAX, type ConsistencyPolicy } from './consistency';
import { continueBackdrop, edgeQuality, fitEdge, joinSteps, SIDES, type BackdropEdge, type Raster, type Side, type Window } from './oneShapeBackdrop';
import { findSubject, type Box, type ShapeSubject } from './oneShapeSubject';

export type OneShapeVerdict = 'pass' | 'look' | 'held';
export interface OneShapeResult {
  readonly verdict: OneShapeVerdict;
  readonly reason: string | null;
  readonly image: { readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null;
  readonly enlargement: number | null;
  readonly transform: LayoutTransform | null;
  readonly subjectBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
  /** Share of the output that is continued backdrop. */
  readonly addedShare: number;
  readonly edges: Partial<Record<Side, BackdropEdge>>;
  /** Photo pixels on each side that were a faint line along the edge, and are painted over; `null` when there was none. */
  readonly frameLine: Readonly<Record<Side, number>> | null;
}

/** The product is found on a copy no larger than this. */
const ANALYSIS_EDGE = 1000;
const ENLARGEMENT_HELD = 3;
/** Farther from the middle than this share of the canvas, a person looks. */
const OFF_CENTRE_LOOK = 0.02;
/** The clearly visible part spans less of the product's box, or sits farther from its middle, than this: something faint was counted. */
const VISIBLE_SHARE_LOOK = 0.8, VISIBLE_OFFSET_LOOK = 0.06;
const EDGE_RMS_MAX = 3.5, EDGE_PEAK_MAX = 16, EDGE_SWING_MAX = 12, EDGE_LINE_MAX = 1, EDGE_BLOTCH_MAX = 1.6;
/** Where the photo is cropped nothing is continued, so its backdrop may fade more along the new edge. */
const CUT_SWING_MAX = 16;
/** Compression leaves a halo this wide, in pixels, around the product: it is not grain to repeat. */
const HALO = 4;
/** Mean difference, in sRGB steps, at which the outermost rows of a photo are a line and not its backdrop. */
const FRAME_LINE_MIN = 1;
/** Anything along the edge that stands out more than this, in sRGB steps, may be product, lettering or a border: never painted over. */
const FRAME_LINE_MAX = 8;
/** A change of color at a join that a person can see, in sRGB steps. */
const JOIN_LOOK = 3;
/** The shallowest strip of backdrop that still shows its grain and any line. */
const STRIP_MIN = 6;
/** Clear backdrop needed between the product and the edge it is continued from, in canvas pixels. */
const ROOM_MIN = 1.5;

function analysisCopy(source: DecodedSource): { copy: DecodedSource; step: number } {
  const step = Math.max(1, Math.ceil(Math.max(source.width, source.height) / ANALYSIS_EDGE));
  if (step === 1) return { copy: source, step };
  const width = Math.floor(source.width / step), height = Math.floor(source.height / step), rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) {
    let sum = 0;
    for (let dy = 0; dy < step; dy++) for (let dx = 0; dx < step; dx++) sum += source.rgba[((y * step + dy) * source.width + x * step + dx) * 4 + c]!;
    rgba[(y * width + x) * 4 + c] = Math.round(sum / (step * step));
  }
  return { copy: { ...source, width, height, rgba }, step };
}

const onWhite = (photo: DecodedSource): DecodedSource => {
  const rgba = photo.rgba.slice();
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(rgba[i + c]! * a + 255 * (1 - a));
    rgba[i + 3] = 255;
  }
  return { ...photo, rgba };
};

/** A photo that is already cut out says itself where the product is. */
function alphaSubject({ width, height, rgba }: DecodedSource): { box: Box; whole: Box; objects: Box; mask: Uint8Array; touches: boolean; visible?: ShapeSubject['visible'] } | null {
  const mask = new Uint8Array(width * height);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (rgba[(y * width + x) * 4 + 3]! >= 16) {
    mask[y * width + x] = 1;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < 0) return null;
  const box = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  return { box, whole: box, objects: box, mask, touches: left === 0 || top === 0 || right === width - 1 || bottom === height - 1 };
}

/** The photo without the thin, faint line that some editors and encoders leave along its edge: neither backdrop nor product. */
function withoutFrameLine({ width, height, rgba }: DecodedSource): Window {
  if (width < 32 || height < 32) return { left: 0, top: 0, right: width, bottom: height };
  const faint = (length: number, index: (along: number, depth: number) => number, lines: number) => {
    for (let a = 0; a < length; a++) for (let depth = 0; depth < lines; depth++) for (const c of [0, 1, 2]) {
      if (Math.abs(rgba[index(a, depth) * 4 + c]! - rgba[index(a, lines) * 4 + c]!) > FRAME_LINE_MAX) return false;
    }
    return true;
  };
  const thick = (length: number, index: (along: number, depth: number) => number) => {
    for (let depth = 3; depth >= 0; depth--) for (const c of [0, 1, 2]) {
      const apart = Array.from({ length }, (_, a) => rgba[index(a, depth) * 4 + c]! - (rgba[index(a, 5) * 4 + c]! + rgba[index(a, 6) * 4 + c]! + rgba[index(a, 7) * 4 + c]!) / 3).sort((x, y) => x - y);
      const middle = apart.slice(length >> 2, length - (length >> 2));
      if (Math.abs(middle.reduce((sum, value) => sum + value, 0) / middle.length) > FRAME_LINE_MIN) return faint(length, index, depth + 1) ? depth + 1 : 0;
    }
    return 0;
  };
  return { left: thick(height, (a, d) => a * width + d), top: thick(width, (a, d) => d * width + a),
    right: width - thick(height, (a, d) => a * width + width - 1 - d), bottom: height - thick(width, (a, d) => (height - 1 - d) * width + a) };
}

function cropped(source: DecodedSource, { left, top, right, bottom }: Window): DecodedSource {
  if (!left && !top && right === source.width && bottom === source.height) return source;
  const width = right - left, height = bottom - top, rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) rgba.set(source.rgba.subarray(((y + top) * source.width + left) * 4, ((y + top) * source.width + right) * 4), y * width * 4);
  return { ...source, width, height, rgba };
}

/** The photo with any line along its edge painted over by the pixels beside it, so that resampling does not mix the line in. */
function overFrameLine(photo: DecodedSource, frame: Window): Uint8Array {
  const { width, height } = photo;
  if (!frame.left && !frame.top && frame.right === width && frame.bottom === height) return photo.rgba;
  const data = photo.rgba.slice();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const nx = Math.max(frame.left, Math.min(frame.right - 1, x)), ny = Math.max(frame.top, Math.min(frame.bottom - 1, y));
    if (nx !== x || ny !== y) data.set(photo.rgba.subarray((ny * width + nx) * 4, (ny * width + nx) * 4 + 4), (y * width + x) * 4);
  }
  return data;
}

/**
 * The product at the margin and in the middle. When its shadow or lettering would then leave the canvas, the photo is moved,
 * and made smaller if it must be, until everything is in the picture.
 */
function place(box: Box, whole: Box, photo: DecodedSource, policy: ConsistencyPolicy): { transform: LayoutTransform; offCentre: number; smaller: boolean } {
  const canvas = { width: policy.width, height: policy.height };
  const centred = (targetFill: number) => planLayout(box, photo, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: targetFill }, exportCanvas: canvas });
  const fill = 1 - 2 * policy.margin, asked = centred(fill), pad = Math.min(policy.margin / 2, 0.02) * Math.min(canvas.width, canvas.height);
  const most = Math.min((canvas.width - 2 * pad) / whole.width, (canvas.height - 2 * pad) / whole.height);
  const smaller = asked.scale > most, base = smaller ? centred(fill * most / asked.scale) : asked, { scale } = base;
  const moved = (from: number, size: number, translate: number, room: number) => Math.max(pad - from * scale, Math.min(room - pad - (from + size) * scale, translate));
  const translateX = moved(whole.x, whole.width, base.translateX, canvas.width), translateY = moved(whole.y, whole.height, base.translateY, canvas.height);
  const dx = translateX - base.translateX, dy = translateY - base.translateY, { left, right, top, bottom } = base.placedBox;
  return { smaller, offCentre: Math.max(Math.abs(dx) / canvas.width, Math.abs(dy) / canvas.height),
    transform: dx || dy ? { ...base, translateX, translateY, placedBox: { left: left + dx, right: right + dx, top: top + dy, bottom: bottom + dy } } : base };
}

/** Whether a canvas pixel lies on backdrop: a few source pixels from anything else, or outside the photo. */
function clearance(mask: Uint8Array, width: number, height: number, frame: Window, step: number, { scale, translateX, translateY }: LayoutTransform) {
  const grown = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!mask[y * width + x]) continue;
    // Only the rim grows; the inside is covered already.
    if (x && y && x < width - 1 && y < height - 1 && mask[y * width + x - 1] && mask[y * width + x + 1] && mask[(y - 1) * width + x] && mask[(y + 1) * width + x]) { grown[y * width + x] = 1; continue; }
    for (let ny = Math.max(0, y - HALO); ny <= Math.min(height - 1, y + HALO); ny++) for (let nx = Math.max(0, x - HALO); nx <= Math.min(width - 1, x + HALO); nx++) grown[ny * width + nx] = 1;
  }
  return (x: number, y: number) => {
    const sx = Math.floor(((x + 0.5 - translateX) / scale - frame.left) / step), sy = Math.floor(((y + 0.5 - translateY) / scale - frame.top) / step);
    return sx < 0 || sy < 0 || sx >= width || sy >= height || !grown[sy * width + sx];
  };
}

const plain = (quality: Omit<BackdropEdge, 'gap'>) => quality.rms <= EDGE_RMS_MAX && quality.peak <= EDGE_PEAK_MAX && quality.swing <= EDGE_SWING_MAX
  && quality.line <= EDGE_LINE_MAX && quality.blotch <= EDGE_BLOTCH_MAX;

export function oneShape(photo: DecodedSource, policy: ConsistencyPolicy): OneShapeResult {
  const nothing = { image: null, enlargement: null, transform: null, subjectBox: null, addedShare: 0, edges: {}, frameLine: null };
  const source = photo.alphaInput ? onWhite(photo) : photo;
  const frame = photo.alphaInput ? { left: 0, top: 0, right: photo.width, bottom: photo.height } : withoutFrameLine(photo);
  const line = { left: frame.left, right: photo.width - frame.right, top: frame.top, bottom: photo.height - frame.bottom };
  const frameLine = SIDES.some(side => line[side]) ? line : null;
  const { copy, step } = analysisCopy(cropped(photo, frame));
  if (!photo.alphaInput && isTextPhoto(downsamplePixelBuffer({ width: copy.width, height: copy.height, data: copy.rgba }, 640))) return { ...nothing, verdict: 'held', reason: 'This is a page of text, not a photo of a product' };
  const subject = photo.alphaInput ? alphaSubject(copy) : findSubject(copy);
  if (!subject) return { ...nothing, verdict: 'held', reason: 'The backdrop is not plain, so the product cannot be placed without inventing scenery' };
  const onPhoto = (box: Box): Box => ({ x: box.x * step + frame.left, y: box.y * step + frame.top, width: box.width * step, height: box.height * step });
  const box = onPhoto(subject.box), whole = onPhoto(subject.whole);
  if (subject.touches) return { ...nothing, subjectBox: box, verdict: 'held', reason: 'The product touches the edge of the photo, or a line, shadow or cable beside it does' };
  const canvas = { width: policy.width, height: policy.height };
  const { transform, offCentre, smaller } = place(box, whole, photo, policy), { scale, translateX, translateY } = transform;
  const held = (reason: string, edges: OneShapeResult['edges'] = {}): OneShapeResult => ({ ...nothing, enlargement: scale, transform, subjectBox: box, edges, verdict: 'held', reason });
  if (scale > ENLARGEMENT_HELD) return held('The photo is too small for this size: it would be enlarged ' + scale.toFixed(1) + ' times');

  const raster: Raster = { ...canvas, rgba: resampleSourceOpaque({ width: photo.width, height: photo.height, data: overFrameLine(source, frame) }, transform) };
  const start = (at: number) => at > 0 ? Math.ceil(at) : 0, end = (at: number, size: number) => at < size ? Math.floor(at) : size;
  const window: Window = { left: start(frame.left * scale + translateX), top: start(frame.top * scale + translateY),
    right: end(frame.right * scale + translateX, canvas.width), bottom: end(frame.bottom * scale + translateY, canvas.height) };
  const objects = onPhoto(subject.objects);
  const shown = { left: objects.x * scale + translateX, top: objects.y * scale + translateY, right: (objects.x + objects.width) * scale + translateX, bottom: (objects.y + objects.height) * scale + translateY };
  const room: Record<Side, number> = { left: shown.left - window.left, top: shown.top - window.top, right: window.right - shown.right, bottom: window.bottom - shown.bottom };
  const gap: Record<Side, number> = { left: window.left, top: window.top, right: canvas.width - window.right, bottom: canvas.height - window.bottom };
  const clear = clearance(subject.mask, copy.width, copy.height, frame, step, transform);
  const depth = Math.max(8, Math.round(0.1 * Math.min(canvas.width, canvas.height)));
  const deep: Partial<Record<Side, number>> = {}, edges: Partial<Record<Side, BackdropEdge>> = {};
  let busyCrop = false;
  for (const side of SIDES) {
    if (!gap[side]) {
      // Nothing is invented here, but faint lettering, a prop or a shadow may be cut by the new edge.
      const cut = edgeQuality(fitEdge(raster, window, side, 4, clear));
      busyCrop ||= cut.rms > EDGE_RMS_MAX || cut.peak > EDGE_PEAK_MAX || cut.swing > CUT_SWING_MAX;
      continue;
    }
    if (room[side] < ROOM_MIN) return held('The product is too close to the edge of the photo to continue the backdrop', edges);
    // The deepest strip that is plain all through: near the product its soft shadow is not.
    let at = Math.min(depth, Math.floor((side === 'left' || side === 'right' ? window.right - window.left : window.bottom - window.top) / 3));
    let quality = edgeQuality(fitEdge(raster, window, side, at, clear));
    while (!plain(quality) && at > STRIP_MIN) { at = Math.max(STRIP_MIN, at >> 1); quality = edgeQuality(fitEdge(raster, window, side, at, clear)); }
    deep[side] = at;
    edges[side] = { gap: gap[side], ...quality };
    if (!plain(quality)) return held('The backdrop at the ' + side + ' edge is not plain enough to continue', edges);
  }
  const addedShare = 1 - (window.right - window.left) * (window.bottom - window.top) / (canvas.width * canvas.height);
  const grown = { ...window };
  for (const side of SIDES) {
    if (!gap[side]) continue;
    continueBackdrop(raster, fitEdge(raster, grown, side, deep[side]!, clear));
    if (side === 'left') grown.left = 0; else if (side === 'right') grown.right = canvas.width; else if (side === 'top') grown.top = 0; else grown.bottom = canvas.height;
  }
  const joins = joinSteps(raster, window), seen = SIDES.filter(side => gap[side] && joins[side] > JOIN_LOOK);
  const doubts: string[] = [];
  if (seen.length) doubts.push('The join with the added backdrop may show (' + seen.join(', ') + ')');
  if (busyCrop) doubts.push('Something faint at the edge may be cut');
  if (photo.alphaInput) doubts.push('The transparent background was made white');
  if (smaller || offCentre > OFF_CENTRE_LOOK) doubts.push('The product is ' + [smaller ? 'smaller' : '', offCentre > OFF_CENTRE_LOOK ? 'off center' : ''].filter(Boolean).join(' and ') + ', so that its shadow or lettering stays in the picture');
  const faint = subject.visible && (subject.visible.share < VISIBLE_SHARE_LOOK || subject.visible.offset > VISIBLE_OFFSET_LOOK);
  if (faint) doubts.push('Something faint was counted with the product, so the product may be small or off center');
  if (scale > CONSISTENCY_ENLARGEMENT_MAX) doubts.push('Enlarged ' + scale.toFixed(1) + ' times, so it may look soft');
  return { image: raster, enlargement: scale, transform, subjectBox: box, addedShare, edges, frameLine, verdict: doubts.length ? 'look' : 'pass', reason: doubts.join('; ') || null };
}
