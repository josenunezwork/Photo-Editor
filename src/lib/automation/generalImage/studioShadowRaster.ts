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
/**
 * Darkest plain sweep that still takes a shadow, as linear relative luminance (about sRGB grey 108).
 * At the default strength the deepest contact darkening is about 36% in linear light; below this floor
 * that is under about 20 sRGB levels, too little to read, and a dark floor no longer separates from a
 * dark product's base.
 */
const MIN_SWEEP_LUMINANCE = 0.15;
/** Most floor samples a mid-tone sweep may have off its median colour: grout, seams, grain and stone veins exceed it. */
const MAX_SWEEP_OUTLIERS = 0.03;
const AMBIENT_FLOOR = 0.04;
/**
 * Smallest backdrop share (255 - product alpha) for which a matte-edge pixel that fails the colour gate may still
 * take its share of the shadow: below about 10% the share's darkening is under a level or two, and a matte that
 * is only one or two levels off opaque marks a product pixel, not a mixed one.
 */
const MIN_EDGE_BACKDROP_SHARE = 26;
/**
 * Share of the unfaded cast a clipped white sweep keeps inside the contact band. Enough to lift every band pixel
 * off pure white (census A01: 0.10 leaves 69 white band pixels, 0.15 and 0.20 leave the 20 the unfaded cast does);
 * 0.20 for margin. The insertion bank's clipped sources pay 1.6-1.8 MAE for it against the full fade.
 */
const CONTACT_CAST_KEEP = 0.2;
const SQRT2 = Math.SQRT2;
const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

/** Abramowitz & Stegun 7.1.26 erf approximation (max error 1.5e-7) for analytic penumbra convolution. */
function erfApprox(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - poly * Math.exp(-ax * ax));
}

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

/**
 * Steepest a floor contact line may rise across the frame (about 14 degrees). A base edge that climbs faster is a
 * tilted silhouette edge in the air, not a line of contact with the floor.
 */
const MAX_GROUND_SLOPE = 0.25;
/** How far above the local ground line a base row may sit and still touch the floor, as a share of product height. */
const GROUND_TOLERANCE = 0.05;

/**
 * Local ground line under every column: the lower envelope of the traced base, made of its shallow stretches and
 * its deepest point. A column under a steep stretch takes the deeper of its nearest shallow stretches, extended.
 */
function groundLine(traced: Int32Array, inSegment: Uint8Array) {
  const hull: number[] = [];
  for (let x = 0; x < traced.length; x++) {
    if (!inSegment[x]) continue;
    // In image rows the envelope keeps the deepest points: drop a middle point on or above the chord.
    while (hull.length >= 2) {
      const a = hull[hull.length - 2]!, b = hull[hull.length - 1]!;
      if ((b - a) * (traced[x]! - traced[a]!) - (traced[b]! - traced[a]!) * (x - a) < 0) break;
      hull.pop();
    }
    hull.push(x);
  }
  let deepest = hull[0]!;
  for (const x of hull) if (traced[x]! > traced[deepest]!) deepest = x;
  const pieces: { start: number; end: number; slope: number }[] = [];
  for (let index = 0; index < hull.length; index++) {
    const a = hull[index]!, b = hull[index + 1];
    if (a === deepest) pieces.push({ start: a, end: a, slope: 0 });
    if (b === undefined) continue;
    const slope = (traced[b]! - traced[a]!) / (b - a);
    if (Math.abs(slope) <= MAX_GROUND_SLOPE) pieces.push({ start: a, end: b, slope });
  }
  const at = ({ start, slope }: (typeof pieces)[number], x: number) => traced[start]! + slope * (x - start);
  const ground = new Float64Array(traced.length);
  let next = 0;
  for (let x = 0; x < traced.length; x++) {
    while (next < pieces.length && pieces[next]!.end < x) next++;
    const right = pieces[next];
    if (right && right.start <= x) {
      ground[x] = at(right, x);
      continue;
    }
    const left = pieces[next - 1];
    ground[x] = Math.max(left ? at(left, x) : -Infinity, right ? at(right, x) : -Infinity);
  }
  return ground;
}

function groundSupports(traced: Int32Array, scale: number, height: number) {
  const minWidth = Math.max(3, Math.round(scale * 0.024));
  const maxStep = Math.max(2, Math.round(scale * 0.015));
  const segments: { start: number; end: number }[] = [];
  const inSegment = new Uint8Array(traced.length);
  for (let x = 0; x < traced.length;) {
    const start = x++;
    if (traced[start]! < 0) continue;
    while (x < traced.length && traced[x]! >= 0 && Math.abs(traced[x]! - traced[x - 1]!) <= maxStep) x++;
    if (x - start < minWidth) continue;
    segments.push({ start, end: x });
    inSegment.fill(1, start, x);
  }
  if (!segments.length) return null;

  // A column touches the floor when its base lies within the tolerance of the local ground line. Raised rails,
  // a tilted product's rising edge and parts held above the floor sit higher and are not contact.
  const ground = groundLine(traced, inSegment);
  const tolerance = Math.max(maxStep, height * GROUND_TOLERANCE);
  const raw = new Int32Array(traced.length).fill(-1);
  const kept: { start: number; end: number }[] = [];
  let first = traced.length, last = -1, count = 0;
  for (const segment of segments) {
    for (let x = segment.start; x < segment.end;) {
      const start = x;
      while (x < segment.end && ground[x]! - traced[x]! <= tolerance) x++;
      if (x - start >= minWidth) {
        raw.set(traced.subarray(start, x), start);
        kept.push({ start, end: x });
        first = Math.min(first, start);
        last = Math.max(last, x - 1);
        count += x - start;
      }
      if (x === start) x++;
    }
  }
  return count >= Math.max(5, scale * 0.05) ? { raw, kept, first, last } : null;
}

export function baseContour(alpha: Uint8Array, roi: PixelRect, sourceHeight: number) {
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
  const supports = groundSupports(traced, scale, box.height);
  if (!supports) return null;
  const { raw, kept, first, last } = supports;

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
  return { raw, curve, nearest, segments: kept, first, last, x: roi.x + box.x, scale, height: box.height };
}

interface FloorEnvironment {
  readonly backdrop: Rgb;
  readonly clippedFraction: number;
  readonly ambientTint: readonly [number, number, number];
}

type BaseContour = NonNullable<ReturnType<typeof baseContour>>;
type SubjectCrop = NonNullable<ReturnType<typeof subjectCrop>>;

/**
 * Floor row for a sample `offset` rows below the traced base of column `x`. An out-of-focus base leaves a wide
 * coverage ramp below its 50 % row; a sample inside that ramp mixes product into the floor colour. Such a sample
 * is taken the same offset below the ramp's end, where the matte is clear. A sharp base is already clear there.
 */
function floorSampleRow(subject: SubjectCrop, base: BaseContour, x: number, offset: number): number {
  const { roi, alpha } = subject;
  const column = base.x + x - roi.x;
  const covered = (y: number) => column >= 0 && column < roi.width && y >= roi.y && y < roi.y + roi.height
    && alpha[(y - roi.y) * roi.width + column]! > 0;
  const y = base.raw[x]! + offset;
  if (!covered(y)) return y;
  let clear = base.raw[x]! + 1;
  while (covered(clear)) clear++;
  return clear + offset;
}

function sampleFloorEnvironment(image: Raster, base: BaseContour, subject: SubjectCrop): FloorEnvironment | null {
  const samples: [number[], number[], number[]] = [[], [], []];
  const linSamples: { y: number; r: number; g: number; b: number }[] = [];
  let clipped = 0;
  const stride = Math.max(1, Math.floor((base.last - base.first) / 40));
  for (let x = base.first; x <= base.last; x += stride) {
    if (base.raw[x]! < 0) continue;
    for (const fraction of [0.06, 0.12, 0.18]) {
      const y = floorSampleRow(subject, base, x, Math.max(3, Math.round(base.scale * fraction)));
      if (y >= image.height) continue;
      const p = (y * image.width + base.x + x) * 4;
      if (image.data[p + 3] !== 255) continue;
      const r = image.data[p]!, g = image.data[p + 1]!, b = image.data[p + 2]!;
      samples[0].push(r);
      samples[1].push(g);
      samples[2].push(b);
      if (Math.min(r, g, b) >= 253) clipped++;
      const lr = SRGB8_TO_LINEAR[r]!, lg = SRGB8_TO_LINEAR[g]!, lb = SRGB8_TO_LINEAR[b]!;
      linSamples.push({ y: LUMA_R * lr + LUMA_G * lg + LUMA_B * lb, r: lr, g: lg, b: lb });
    }
  }
  const count = samples[0].length;
  if (count < 8) return null;
  const channels = samples.map(channel => {
    const sorted = channel.slice().sort((a, b) => a - b);
    return {
      low: sorted[Math.floor(count * 0.25)]!,
      median: sorted[Math.floor(count * 0.5)]!,
      high: sorted[Math.floor(count * 0.75)]!,
    };
  });
  // A plain sweep has a narrow spread in every channel, whatever its colour.
  if (channels.some(({ low, high }) => high - low > BACKDROP_TOLERANCE)) return null;
  // Light sweeps keep the original admission unchanged. Darker or tinted sweeps must also be bright enough
  // for a shadow to read and free of texture the sparse quartiles can miss.
  if (channels.some(({ low }) => low < LIGHT_FLOOR)
    && !plainMidToneSweep(image, base, subject, [channels[0]!.median, channels[1]!.median, channels[2]!.median])) return null;
  const [red, green, blue] = channels.map(({ high }) => high) as [number, number, number];

  // Sample ambient shadow chromaticity C_sh when existing floor shading provides lit vs shaded contrast.
  let ambientTint: readonly [number, number, number] = [1, 1, 1];
  if (linSamples.length >= 16) {
    linSamples.sort((a, b) => a.y - b.y);
    const band = Math.max(4, Math.floor(linSamples.length * 0.2));
    const darkMid = linSamples[Math.floor(band * 0.5)]!;
    const litMid = linSamples[linSamples.length - 1 - Math.floor(band * 0.5)]!;
    if (litMid.y - darkMid.y >= 0.025) {
      const attR = 1 - Math.max(0.05, Math.min(0.99, darkMid.r / Math.max(litMid.r, 1e-4)));
      const attG = 1 - Math.max(0.05, Math.min(0.99, darkMid.g / Math.max(litMid.g, 1e-4)));
      const attB = 1 - Math.max(0.05, Math.min(0.99, darkMid.b / Math.max(litMid.b, 1e-4)));
      const denom = LUMA_R * attR + LUMA_G * attG + LUMA_B * attB;
      if (denom > 1e-4) {
        const wr = Math.max(0.75, Math.min(1.25, attR / denom));
        const wg = Math.max(0.75, Math.min(1.25, attG / denom));
        const wb = Math.max(0.75, Math.min(1.25, attB / denom));
        const norm = LUMA_R * wr + LUMA_G * wg + LUMA_B * wb;
        ambientTint = [wr / norm, wg / norm, wb / norm];
      }
    }
  }
  return { backdrop: [red, green, blue], clippedFraction: clipped / count, ambientTint };
}

/** Admits a darker or tinted sweep only when it is bright enough to show a shadow and densely plain. */
function plainMidToneSweep(image: Raster, base: BaseContour, subject: SubjectCrop, median: Rgb): boolean {
  const luminance = LUMA_R * SRGB8_TO_LINEAR[median[0]]! + LUMA_G * SRGB8_TO_LINEAR[median[1]]!
    + LUMA_B * SRGB8_TO_LINEAR[median[2]]!;
  if (luminance < MIN_SWEEP_LUMINANCE) return false;
  const stride = Math.max(1, Math.floor((base.last - base.first) / 160));
  let total = 0;
  let outliers = 0;
  for (let x = base.first; x <= base.last; x += stride) {
    if (base.raw[x]! < 0) continue;
    for (let step = 2; step <= 10; step++) {
      const y = floorSampleRow(subject, base, x, Math.max(3, Math.round(base.scale * step * 0.02)));
      if (y >= image.height) continue;
      const p = (y * image.width + base.x + x) * 4;
      if (image.data[p + 3] !== 255) continue;
      total++;
      const delta = Math.max(Math.abs(image.data[p]! - median[0]), Math.abs(image.data[p + 1]! - median[1]),
        Math.abs(image.data[p + 2]! - median[2]));
      if (delta > BACKDROP_TOLERANCE) outliers++;
    }
  }
  return total >= 16 && outliers <= total * MAX_SWEEP_OUTLIERS;
}

/** Darkens measured floor pixels around the product's lower silhouette using a two-component linear-light shadow model. */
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
  const env = sampleFloorEnvironment(image, base, subject);
  if (!env) throw refuse();
  const { backdrop, clippedFraction, ambientTint } = env;

  const { light, strength } = (source.params ?? {}) as { light?: string; strength?: number };
  const power = typeof strength === 'number' && Number.isFinite(strength)
    ? Math.max(0.1, Math.min(1, strength)) : GENERAL_IMAGE_STUDIO_SHADOW_DEFAULTS.strength;
  // Two-component linear-light model: tight foot-contact AO plus perspective-sheared cast
  // shadow with distance-linear penumbra sigma(d) = sigma_0 + k*d.
  const shearX = light === 'front-left' ? 0.55 : light === 'front-right' ? -0.55 : 0;
  const gridScale = grid === 'native-roi'
    ? Math.max(1, Math.min(image.width / atlas.workingSize.width, image.height / atlas.workingSize.height))
    : 1;
  const sigmaAoY = Math.max(1.4 * gridScale, Math.min(3.8 * gridScale, base.scale * 0.025));
  const sigmaAoX = Math.max(1.8 * gridScale, Math.min(5.2 * gridScale, base.scale * 0.035));
  const castLen = Math.max(6.5 * gridScale, Math.min(20.0 * gridScale, base.scale * 0.125));
  const sigma0 = Math.max(1.6 * gridScale, Math.min(4.0 * gridScale, base.scale * 0.024));
  const kPen = 0.28;
  const maxCastY = Math.ceil(2.6 * castLen);
  const maxSigma = sigma0 + kPen * maxCastY;
  const maxShear = Math.abs(shearX) * maxCastY;
  // A clipped white sweep is overexposed: the studio light that blew it out also fills most of the cast
  // shadow, so photographed shadows there are faint. Raise the cast's exposure with the clipped share
  // (up to 1.5 EV-like headroom). The foot-contact AO is not ramped, so pure white keeps a readable contact.
  const sweepEv = clippedFraction >= 0.55 ? 1 + 0.50 * Math.min(1, (clippedFraction - 0.55) / 0.25) : 1;
  // The scene's contact-shadow band reaches 4.5% of product height below the base (3..18 working px), further
  // than the AO's sigma. Inside that reach the faded cast keeps at least CONTACT_CAST_KEEP of its unfaded
  // strength, so the band never stays pure white; that floor ramps out over one more reach.
  const contactReach = Math.max(3 * gridScale, Math.min(18 * gridScale, base.height * 0.045));

  const data = crop.data.slice();
  const { roi } = crop;
  const padX = Math.ceil(3.5 * maxSigma + maxShear);
  const firstX = Math.max(0, Math.floor(base.x + base.first - padX - roi.x));
  const endX = Math.min(roi.width, Math.ceil(base.x + base.last + padX - roi.x));
  let top = image.height, bottom = 0;
  for (let x = base.first; x <= base.last; x++) {
    top = Math.min(top, base.curve[x]!);
    bottom = Math.max(bottom, base.curve[x]!);
  }
  const padUp = Math.ceil(3.5 * Math.max(sigmaAoY, sigma0));
  const firstY = Math.max(0, Math.floor(top - padUp) - roi.y);
  const endY = Math.min(roi.height, Math.ceil(bottom + maxCastY) - roi.y);
  if (firstX >= endX || firstY >= endY) throw refuse();
  const width = endX - firstX;
  const height = endY - firstY;
  // Resolve the entire write footprint so native-only product detail outside the base crop stays locked.
  const protect = atlas.getMask(PRODUCT, grid, { x: roi.x + firstX, y: roi.y + firstY, width, height });
  if (protect?.length !== width * height) throw refuse();
  const alpha = new Uint8Array(allowed.length);
  let changed = false;
  const castSigmaY = 0.62 * castLen;
  const edgeReach = Math.ceil(4 * gridScale);
  /** A mixed pixel holds at least its backdrop share of the sweep's light; a darker one is not over the sweep. */
  const holdsBackdropShare = (p: number, productAlpha: number) => {
    const share = 1 - productAlpha / 255;
    for (let c = 0; c < 3; c++) {
      if (SRGB8_TO_LINEAR[crop.data[p + c]!]! < 0.85 * share * SRGB8_TO_LINEAR[backdrop[c]!]!) return false;
    }
    return true;
  };
  /** True when the nearest ring of plain (alpha-0) pixels around a matte-edge pixel all pass the colour gate. */
  const sweepBesideEdge = (x: number, y: number) => {
    for (let r = 1; r <= edgeReach; r++) {
      let seen = 0;
      for (let ny = y - r; ny <= y + r; ny++) {
        if (ny < firstY || ny >= endY) continue;
        for (let nx = x - r; nx <= x + r; nx++) {
          if (nx < firstX || nx >= endX || (Math.abs(nx - x) < r && Math.abs(ny - y) < r)) continue;
          if (protect[(ny - firstY) * width + nx - firstX]) continue;
          const q = (ny * roi.width + nx) * 4;
          if (data[q + 3] !== 255) continue;
          seen++;
          if (Math.max(Math.abs(crop.data[q]! - backdrop[0]), Math.abs(crop.data[q + 1]! - backdrop[1]),
            Math.abs(crop.data[q + 2]! - backdrop[2])) >= BACKDROP_TOLERANCE) return false;
        }
      }
      if (seen) return true;
    }
    return false;
  };

  for (let x = firstX; x < endX; x++) {
    const globalX = roi.x + x;
    const relative = globalX - base.x;
    const clampedRel = Math.max(base.first, Math.min(base.last, relative));
    const contact = base.nearest[clampedRel]!;
    const contactBase = base.curve[contact]!;
    const dxContact = (relative - contact) / sigmaAoX;
    const floor = base.raw[relative] ?? -1;
    const startY = Math.max(firstY, Math.floor(contactBase - padUp) - roi.y);
    const stopY = Math.min(endY, Math.ceil(contactBase + maxCastY) - roi.y);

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
      // A matte-edge pixel of a product unlike the sweep fails the colour gate on its product share alone.
      // Judge its backdrop share by the plain floor beside it instead.
      const besideEdge = delta >= BACKDROP_TOLERANCE;
      if (besideEdge && !(productAlpha && 255 - productAlpha >= MIN_EDGE_BACKDROP_SHARE
        && holdsBackdropShare(p, productAlpha) && sweepBesideEdge(x, y))) continue;
      // On a matte-edge pixel the product share explains the colour difference and the matte already
      // limits the write to the backdrop share, so only plain floor pixels fade by their distance.
      const floorWeight = productAlpha ? 1 : Math.min(1, (BACKDROP_TOLERANCE - delta) / 8);

      const dy = globalY - contactBase;
      // Above-base feathering belongs to the traced foot. In a gap it would shade the air.
      if (floor < 0 && dy < 0) continue;
      const aboveFeather = dy < 0 ? Math.exp(-0.5 * (dy / sigmaAoY) ** 2) : 1;
      const dyPos = Math.max(0, dy - 0.5);
      const aoDistSq = dxContact * dxContact + (dyPos / sigmaAoY) ** 2;
      const alphaAo = aoDistSq < 12.25 ? power * 0.42 * Math.exp(-0.5 * aoDistSq) * aboveFeather : 0;

      let alphaCast = 0;
      if (dy >= -2.5 * sigma0 && dy <= maxCastY) {
        const dCast = Math.max(0, dy);
        const sigmaD = sigma0 + kPen * dCast;
        const invDenom = 1 / (SQRT2 * sigmaD);
        const xSrc = relative - dCast * shearX;
        let horizCov = 0;
        for (const seg of base.segments) {
          const cov = 0.5 * (erfApprox((xSrc - seg.start) * invDenom) - erfApprox((xSrc - seg.end) * invDenom));
          if (cov > horizCov) horizCov = cov;
        }
        if (horizCov > 1e-4) {
          const castEntry = dy < 0 ? Math.exp(-0.5 * (dy / sigma0) ** 2) : 1;
          const sigmaY = castSigmaY + 0.12 * dCast;
          const vertDecay = Math.exp(-0.5 * (dCast / sigmaY) ** 2) * Math.exp(-0.5 * (dCast / (1.05 * castLen)) ** 2);
          alphaCast = power * 0.38 * horizCov * vertDecay * castEntry;
        }
      }

      if (sweepEv > 1) {
        const keep = CONTACT_CAST_KEEP * Math.max(0, Math.min(1, 2 - Math.max(0, dy) / contactReach));
        alphaCast = Math.max(keep * alphaCast, 1 - sweepEv * (1 - alphaCast));
      }
      const combined = 1 - (1 - alphaAo) * (1 - alphaCast);
      const eff = floorWeight * combined;
      if (eff <= 1e-4) continue;
      let writeAlpha = coverage;
      if (besideEdge && allowed[i]! >= 255 - productAlpha) {
        // A dark product's edge holds less light than its backdrop share loses, so the patch cannot reach the
        // truth at the backdrop-share weight. Remove exactly that share's lost light with a higher weight
        // instead: out = in - (1-a)*B*(1-shade) per channel, which never touches the product share a*F.
        const share = 1 - productAlpha / 255;
        const value = [0, 1, 2].map(c => SRGB8_TO_LINEAR[data[p + c]!]!);
        const loss = [0, 1, 2].map(c => share * SRGB8_TO_LINEAR[backdrop[c]!]!
          * (1 - Math.max(AMBIENT_FLOOR, 1 - eff * ambientTint[c]!)));
        let need = share;
        for (let c = 0; c < 3; c++) if (value[c]! > 0) need = Math.max(need, loss[c]! / value[c]!);
        writeAlpha = Math.min(255, Math.ceil(need * 255));
        for (let c = 0; c < 3; c++) data[p + c] = encodeLinear(Math.max(0, value[c]! - loss[c]! * 255 / writeAlpha));
      } else if (productAlpha) {
        // A matte-edge pixel is part product. Shading all of it would darken the product's share too and
        // leave a dark rim, so remove only the light the backdrop share loses: in - (1-a)*B*(1-shade) once
        // composited at `coverage`, never below the product share.
        const weight = coverage / 255;
        const backdropShare = (1 - productAlpha / 255) / weight;
        for (let c = 0; c < 3; c++) {
          const value = SRGB8_TO_LINEAR[data[p + c]!]!;
          const sweepLight = SRGB8_TO_LINEAR[backdrop[c]!]!;
          const removed = sweepLight * (1 - Math.max(AMBIENT_FLOOR, 1 - eff * ambientTint[c]!));
          data[p + c] = encodeLinear(Math.max(0, value - backdropShare * sweepLight, value - removed));
        }
      } else {
        data[p] = encodeLinear(SRGB8_TO_LINEAR[red]! * Math.max(AMBIENT_FLOOR, 1 - eff * ambientTint[0]));
        data[p + 1] = encodeLinear(SRGB8_TO_LINEAR[green]! * Math.max(AMBIENT_FLOOR, 1 - eff * ambientTint[1]));
        data[p + 2] = encodeLinear(SRGB8_TO_LINEAR[blue]! * Math.max(AMBIENT_FLOOR, 1 - eff * ambientTint[2]));
      }
      if (data[p] !== red || data[p + 1] !== green || data[p + 2] !== blue) {
        alpha[i] = writeAlpha;
        changed = true;
      }
    }
  }
  if (!changed) throw refuse();
  return { patch: { ...crop, data }, alpha };
}
