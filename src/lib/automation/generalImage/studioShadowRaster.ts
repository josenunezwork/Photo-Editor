import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { sameFrameSize } from './framing';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import type { MatteGrid, PartAtlas, PixelRect, Raster, Rgb, RgbCrop, Source } from './layerProgramTypes';
import { GENERAL_IMAGE_STUDIO_SHADOW_DEFAULTS } from './operationRegistry';
import { SourceUnavailableError } from './sources/types';

const PRODUCT = { part: 'product' };
const LIGHT_FLOOR = 175;
const BACKDROP_TOLERANCE = 18;

function subjectCrop(atlas: PartAtlas, grid: MatteGrid, image: Raster): { roi: PixelRect; alpha: Uint8Array } | null {
  if (!atlas.isReliable(PRODUCT)) return null;
  const working = atlas.workingSize;
  const size = grid === 'working' ? working : atlas.nativeSize;
  if (!sameFrameSize(size, image)) return null;
  const workAlpha = atlas.getMask(PRODUCT, 'working');
  if (!workAlpha || workAlpha.length !== working.width * working.height) return null;
  const box = alphaBoundingBox(workAlpha, working, 1);
  if (!box) return null;

  // Native matte refinement can move the boundary beyond the mapped working box.
  const scaleX = size.width / working.width;
  const scaleY = size.height / working.height;
  const x = Math.max(0, Math.floor((box.x - 3) * scaleX));
  const y = Math.max(0, Math.floor((box.y - 3) * scaleY));
  const right = Math.min(size.width, Math.ceil((box.x + box.width + 3) * scaleX));
  const bottom = Math.min(size.height, Math.ceil((box.y + box.height + 3) * scaleY));
  const roi = { x, y, width: right - x, height: bottom - y };
  const alpha = atlas.getMask(PRODUCT, grid, roi);
  return alpha?.length === roi.width * roi.height ? { roi, alpha } : null;
}

function groundSupports(traced: Int32Array, scale: number) {
  const minWidth = Math.max(3, Math.round(scale * 0.024));
  const maxStep = Math.max(2, Math.round(scale * 0.015));
  const segments: { start: number; end: number; bottom: number }[] = [];
  let deepest = -1;
  for (let x = 0; x < traced.length;) {
    const start = x++;
    let bottom = traced[start]!;
    if (bottom < 0) continue;
    while (x < traced.length && traced[x]! >= 0 && Math.abs(traced[x]! - traced[x - 1]!) <= maxStep) {
      bottom = Math.max(bottom, traced[x]!);
      x++;
    }
    if (x - start < minWidth) continue;
    segments.push({ start, end: x, bottom });
    deepest = Math.max(deepest, bottom);
  }

  // A sharp height jump identifies a raised part of the silhouette, such as a cabinet over its feet.
  // Keep the continuous slopes near the lowest credible support and the separate feet on that plane.
  const raw = new Int32Array(traced.length).fill(-1);
  let first = traced.length, last = -1, count = 0;
  for (const { start, end, bottom } of segments) {
    if (deepest - bottom > scale * 0.18) continue;
    raw.set(traced.subarray(start, end), start);
    first = Math.min(first, start);
    last = Math.max(last, end - 1);
    count += end - start;
  }
  return count >= Math.max(5, scale * 0.05) ? { raw, first, last } : null;
}

function baseContour(alpha: Uint8Array, roi: PixelRect, sourceHeight: number) {
  const box = alphaBoundingBox(alpha, roi, 128);
  if (!box || box.width < 8 || box.height < 8 || roi.y + box.y + box.height >= sourceHeight) return null;
  const scale = Math.min(box.width, box.height);
  const depth = Math.max(2, Math.round(scale * 0.012));
  const traced = new Int32Array(box.width).fill(-1);
  for (let x = 0; x < box.width; x++) {
    const column = box.x + x;
    let run = 0;
    for (let y = box.y + box.height - 1; y >= box.y; y--) {
      run = alpha[y * roi.width + column]! >= 128 ? run + 1 : 0;
      if (run < depth) continue;
      const bottom = roi.y + y + depth - 1;
      if (sourceHeight - bottom <= depth) break;
      traced[x] = bottom;
      break;
    }
  }
  const supports = groundSupports(traced, scale);
  if (!supports) return null;
  const { raw, first, last } = supports;

  // The diffuse shadow bridges the gaps between feet. The contact shadow stays at the nearest foot.
  const prefix = new Float64Array(box.width + 1);
  const nearest = new Int32Array(box.width);
  let low = first;
  let high = first;
  for (let x = first; x <= last; x++) {
    if (x > high) {
      low = high;
      do high++; while (raw[high] === -1);
    }
    const value = x === high ? raw[high]! : raw[low]! + (raw[high]! - raw[low]!) * (x - low) / (high - low);
    prefix[x + 1] = prefix[x]! + value;
    nearest[x] = x - low < high - x ? low : high;
  }
  const radius = Math.max(1, Math.round(scale * 0.012));
  const curve = new Float64Array(box.width);
  for (let x = first; x <= last; x++) {
    const lo = Math.max(first, x - radius);
    const hi = Math.min(last + 1, x + radius + 1);
    curve[x] = (prefix[hi]! - prefix[lo]!) / (hi - lo);
  }
  return { raw, curve, nearest, first, last, x: roi.x + box.x, scale };
}

function sampleBackdrop(image: Raster, base: NonNullable<ReturnType<typeof baseContour>>): Rgb | null {
  const samples: [number[], number[], number[]] = [[], [], []];
  const stride = Math.max(1, Math.floor((base.last - base.first) / 40));
  for (let x = base.first; x <= base.last; x += stride) {
    if (base.raw[x]! < 0) continue;
    for (const fraction of [0.045, 0.09]) {
      const y = base.raw[x]! + Math.max(2, Math.round(base.scale * fraction));
      if (y >= image.height) continue;
      const p = (y * image.width + base.x + x) * 4;
      if (image.data[p + 3] !== 255) continue;
      samples[0].push(image.data[p]!);
      samples[1].push(image.data[p + 1]!);
      samples[2].push(image.data[p + 2]!);
    }
  }
  const count = samples[0].length;
  if (count < 8) return null;
  const channels = samples.map(channel => {
    channel.sort((a, b) => a - b);
    const low = channel[Math.floor(count * 0.25)]!;
    const high = channel[Math.floor(count * 0.75)]!;
    return low >= LIGHT_FLOOR && high - low <= BACKDROP_TOLERANCE ? high : null;
  });
  const [red, green, blue] = channels;
  return red != null && green != null && blue != null ? [red, green, blue] : null;
}

function gaussian(distance: number): number {
  return distance > 3.5 || distance < -3.5 ? 0 : Math.exp(-0.5 * distance * distance);
}

/** Darkens measured floor pixels around the product's lower silhouette on the current photo grid. */
export function renderStudioShadowPatch(
  source: Extract<Source, { op: string }>,
  crop: RgbCrop,
  allowed: Uint8Array,
  image: Raster,
  atlas: PartAtlas,
  grid: MatteGrid,
): { patch: RgbCrop; alpha: Uint8Array } {
  const refuse = () => new SourceUnavailableError('op:studio-shadow', COPY.studioShadowBaseUnavailable);
  const subject = subjectCrop(atlas, grid, image);
  if (!subject) throw refuse();
  const base = baseContour(subject.alpha, subject.roi, image.height);
  if (!base) throw refuse();
  const backdrop = sampleBackdrop(image, base);
  if (!backdrop) throw refuse();

  const { light, strength } = (source.params ?? {}) as { light?: string; strength?: number };
  const power = typeof strength === 'number' && Number.isFinite(strength)
    ? Math.max(0.1, Math.min(1, strength)) : GENERAL_IMAGE_STUDIO_SHADOW_DEFAULTS.strength;
  const shift = light === 'front-left' ? 0.07 : light === 'front-right' ? -0.07 : 0;
  const contactY = Math.max(1.2, base.scale * 0.012);
  const contactX = Math.max(1.2, base.scale * 0.018);
  const dropY = Math.max(2.5, base.scale * 0.036);
  const dropX = Math.max(2.5, base.scale * 0.06);
  const dropOffsetY = dropY * 0.85;
  const dropOffsetX = shift * base.scale;
  const data = crop.data.slice();
  const { roi } = crop;
  const firstX = Math.max(0, Math.floor(base.x + base.first - 3.5 * dropX + Math.min(0, dropOffsetX) - roi.x));
  const endX = Math.min(roi.width, Math.ceil(base.x + base.last + 3.5 * dropX + Math.max(0, dropOffsetX) - roi.x));
  let top = image.height, bottom = 0;
  for (let x = base.first; x <= base.last; x++) {
    top = Math.min(top, base.curve[x]!);
    bottom = Math.max(bottom, base.curve[x]!);
  }
  const firstY = Math.max(0, Math.floor(top + dropOffsetY - 3.5 * dropY) - roi.y);
  const endY = Math.min(roi.height, Math.ceil(bottom + dropOffsetY + 3.5 * dropY) - roi.y);
  if (firstX >= endX || firstY >= endY) throw refuse();
  const width = endX - firstX;
  const height = endY - firstY;
  // Resolve the entire write footprint so native-only product detail outside the base crop stays locked.
  const protect = atlas.getMask(PRODUCT, grid, { x: roi.x + firstX, y: roi.y + firstY, width, height });
  if (protect?.length !== width * height) throw refuse();
  const alpha = new Uint8Array(allowed.length);
  let changed = false;

  for (let x = firstX; x < endX; x++) {
    const globalX = roi.x + x;
    const relative = globalX - base.x;
    const contact = base.nearest[Math.max(base.first, Math.min(base.last, relative))]!;
    const shifted = relative - dropOffsetX;
    const drop = Math.max(base.first, Math.min(base.last, Math.round(shifted)));
    const contactBase = base.curve[contact]!;
    const dropBase = base.curve[drop]! + dropOffsetY;
    const contactWeight = 0.26 * gaussian((relative - contact) / contactX);
    const dropWeight = 0.25 * gaussian((shifted - drop) / dropX);
    const floor = base.raw[relative] ?? -1;
    const startY = Math.max(firstY, Math.floor(Math.min(contactBase - 3.5 * contactY, dropBase - 3.5 * dropY)) - roi.y);
    const stopY = Math.min(endY, Math.ceil(Math.max(contactBase + 3.5 * contactY, dropBase + 3.5 * dropY)) - roi.y);

    for (let y = startY; y < stopY; y++) {
      const i = y * roi.width + x;
      const p = i * 4;
      const globalY = roi.y + y;
      const productAlpha = protect[(y - firstY) * width + x - firstX]!;
      // The backdrop matte can already contain the product complement. Cap the
      // blend with it once, while preserving narrower selection and part bounds.
      const coverage = Math.min(allowed[i]!, 255 - productAlpha);
      if (!coverage || (!productAlpha && globalY <= floor) || data[p + 3] !== 255) continue;

      const red = data[p]!, green = data[p + 1]!, blue = data[p + 2]!;
      const delta = Math.max(Math.abs(red - backdrop[0]), Math.abs(green - backdrop[1]), Math.abs(blue - backdrop[2]));
      if (delta >= BACKDROP_TOLERANCE) continue;
      const floorWeight = Math.min(1, (BACKDROP_TOLERANCE - delta) / 8);
      const contactOpacity = contactWeight * gaussian((globalY - contactBase - 1) / contactY);
      const dropOpacity = dropWeight * gaussian((globalY - dropBase) / dropY);
      const lightRemaining = 1 - power * floorWeight * (contactOpacity + dropOpacity);
      data[p] = encodeLinear(SRGB8_TO_LINEAR[red]! * lightRemaining);
      data[p + 1] = encodeLinear(SRGB8_TO_LINEAR[green]! * lightRemaining);
      data[p + 2] = encodeLinear(SRGB8_TO_LINEAR[blue]! * lightRemaining);
      if (data[p] !== red || data[p + 1] !== green || data[p + 2] !== blue) {
        alpha[i] = coverage;
        changed = true;
      }
    }
  }
  if (!changed) throw refuse();
  return { patch: { ...crop, data }, alpha };
}
