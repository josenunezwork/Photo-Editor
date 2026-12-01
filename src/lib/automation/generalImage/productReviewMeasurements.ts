import type { Doubt, PixelRect, Raster, ResolvedMatte, Rgb } from './layerProgramTypes';
import { framingProductMatte, separateFramingCastShadow } from './localFrameSubject';
import { deriveClassicalSubject, estimateStudioSweepField } from './methodLocalSubject';
import { maskBoundingBox } from './sceneModelAnalysis';
import { pixelRectToNormRect, sampleResolvedMatteBuffer } from './criticCoverageKernel';
import { PRODUCT_REVIEW_COPY } from './productReviewCopy';
import { deltaE2000Lab, srgb8ToLab, type CieLab } from '@/lib/automation/agent/agentColorDifference';

export interface ProductReviewRegion {
  readonly product: Uint8Array | null;
  readonly compareSilhouette: boolean;
  readonly compareEdges?: boolean;
  readonly landmarks: readonly PixelRect[];
  readonly paint: ResolvedMatte | null;
  readonly hardware: Uint8Array | null;
  readonly target: Rgb | null;
  readonly targetLab?: CieLab;
  readonly floor: Uint8Array | null;
  readonly groundedPeers: readonly Uint8Array[];
}

export interface ProductReviewFact {
  readonly measurement: 'geometry' | 'landmarks' | 'paint' | 'hardware' | 'rim' | 'base' | 'contact';
  readonly layerId: string;
  readonly primitive: Doubt['primitive'];
  readonly about: Doubt['about'];
  readonly box: Doubt['box'];
  readonly note: string;
  readonly concern: boolean;
}

const BAND = 3;
const MIN_SAMPLES = 24;
// Full-mask scans run synchronously. Large rasters use only the bounded colour sampler.
export const PRODUCT_REVIEW_MAX_PIXELS = 1_000_000;
const geometryBox = (mask: Uint8Array, image: Raster) => maskBoundingBox(mask, image.width, image.height, 128);
const pct = (fraction: number) => Math.round(100 * fraction);

export function measureReviewSilhouette(image: Raster): Uint8Array | null {
  const { evidence, working, workingAlpha, hasAlpha } = deriveClassicalSubject({
    width: image.width, height: image.height, rgba: image.data,
  });
  if (!workingAlpha || (!hasAlpha && evidence.route !== 'plain-background')
    || (!evidence.alpha && evidence.reason !== 'more-than-one-product')) return null;
  const primary = framingProductMatte(workingAlpha, working, !hasAlpha);
  const sweep = hasAlpha ? null : estimateStudioSweepField(working);
  const product = separateFramingCastShadow(working, primary, sweep, sweep?.borderRgb ?? null)?.alpha ?? primary;
  if (working.width === image.width && working.height === image.height) return product;
  const alpha = new Uint8Array(image.width * image.height);
  for (let y = 0; y < image.height; y += 1) {
    const row = Math.floor(y * working.height / image.height) * working.width;
    for (let x = 0; x < image.width; x += 1) {
      alpha[y * image.width + x] = product[row + Math.floor(x * working.width / image.width)]!;
    }
  }
  return alpha;
}

function luma(image: Raster, index: number): number {
  const offset = index * 4;
  return 0.2126 * image.data[offset]! + 0.7152 * image.data[offset + 1]! + 0.0722 * image.data[offset + 2]!;
}

// Compare the shape of local contrast. Lighting or paint changes can scale contrast
// without moving an edge, and a periodic or featureless patch is ambiguous.
function trackLandmark(before: Raster, after: Raster, part: PixelRect, original: PixelRect, draft: PixelRect) {
  const w = before.width;
  const h = before.height;
  const x = Math.round(part.x + part.width / 2);
  const y = Math.round(part.y + part.height / 2);
  const halfX = Math.max(4, Math.min(24, Math.round(part.width * 0.45)));
  const halfY = Math.max(4, Math.min(24, Math.round(part.height * 0.45)));
  if (x - halfX < 1 || x + halfX >= w - 1 || y - halfY < 1 || y + halfY >= h - 1) return null;
  const scaleX = draft.width / original.width;
  const scaleY = draft.height / original.height;
  const predictedX = Math.round(draft.x + (x - original.x) * scaleX);
  const predictedY = Math.round(draft.y + (y - original.y) * scaleY);
  const radius = Math.max(8, Math.min(48, Math.round(Math.min(draft.width, draft.height) * 0.12)));
  const points: { x: number; y: number; gradient: number }[] = [];
  const gradient = (image: Raster, index: number) =>
    Math.abs(luma(image, index + 1) - luma(image, index - 1))
      + Math.abs(luma(image, index + w) - luma(image, index - w));
  let total = 0;
  let square = 0;
  for (let dy = -halfY; dy <= halfY; dy += Math.max(1, Math.floor(halfY / 3))) {
    for (let dx = -halfX; dx <= halfX; dx += Math.max(1, Math.floor(halfX / 3))) {
      const value = gradient(before, (y + dy) * w + x + dx);
      points.push({ x: dx, y: dy, gradient: value });
      total += value;
      square += value * value;
    }
  }
  const variance = square - total ** 2 / points.length;
  if (variance < points.length * 36) return null;

  const scoreAt = (cx: number, cy: number, sx = scaleX, sy = scaleY) => {
    if (cx - Math.ceil(halfX * sx) < 1 || cx + Math.ceil(halfX * sx) >= w - 1
      || cy - Math.ceil(halfY * sy) < 1 || cy + Math.ceil(halfY * sy) >= h - 1) return -1;
    let sum = 0;
    let sumSquares = 0;
    let covariance = 0;
    for (const point of points) {
      const value = gradient(after, (cy + Math.round(point.y * sy)) * w + cx + Math.round(point.x * sx));
      sum += value;
      sumSquares += value * value;
      covariance += point.gradient * value;
    }
    const denominator = Math.sqrt(Math.max(0, variance * (sumSquares - sum ** 2 / points.length)));
    return denominator > 0 ? (covariance - total * sum / points.length) / denominator : -1;
  };

  const unchanged = scoreAt(x, y, 1, 1);
  if (unchanged >= 0.97) return { dx: 0, dy: 0, width: 0, height: 0 };
  let best = scoreAt(predictedX, predictedY);
  let bestX = predictedX;
  let bestY = predictedY;
  const step = Math.max(1, Math.floor(radius / 8));
  const coarse: { x: number; y: number; score: number }[] = [];
  const consider = (cx: number, cy: number) => {
    const score = scoreAt(cx, cy);
    if (score > best) {
      best = score;
      bestX = cx;
      bestY = cy;
    }
    return score;
  };
  for (let cy = predictedY - radius; cy <= predictedY + radius; cy += step) {
    for (let cx = predictedX - radius; cx <= predictedX + radius; cx += step) {
      coarse.push({ x: cx, y: cy, score: consider(cx, cy) });
    }
  }
  const centerX = bestX;
  const centerY = bestY;
  for (let cy = centerY - step; cy <= centerY + step; cy += 1) {
    for (let cx = centerX - step; cx <= centerX + step; cx += 1) consider(cx, cy);
  }
  const runnerUp = coarse.reduce((peak, point) =>
    Math.hypot(point.x - bestX, point.y - bestY) > Math.max(4, step * 2) ? Math.max(peak, point.score) : peak, -1);
  if (best < 0.78 || best - runnerUp < 0.08 || best - unchanged < 0.10) return null;
  const scales = [0.8, 0.9, 1, 1.12, 1.25];
  const candidatesX = new Set([scaleX, ...scales]);
  const candidatesY = new Set([scaleY, ...scales]);
  const unscaled = scoreAt(bestX, bestY, 1, 1);
  let bestScaleScore = unscaled + 0.10;
  let bestScaleX = 1;
  let bestScaleY = 1;
  for (const sx of candidatesX) {
    for (const sy of candidatesY) {
      const score = scoreAt(bestX, bestY, sx, sy);
      if (score > bestScaleScore && score >= 0.78) {
        bestScaleX = sx;
        bestScaleY = sy;
        bestScaleScore = score;
      }
    }
  }
  return { dx: bestX - x, dy: bestY - y, width: bestScaleX - 1, height: bestScaleY - 1 };
}

function productGeometry(before: Raster, after: Raster, product: Uint8Array, region: ProductReviewRegion) {
  const original = geometryBox(product, before);
  const afterMask = region.compareSilhouette ? measureReviewSilhouette(after) : null;
  const measuredDraft = afterMask && geometryBox(afterMask, after);
  if (!original || original.width < 20 || original.height < 20) return null;

  const draft = measuredDraft ?? original;
  const width = draft.width / original.width - 1;
  const height = draft.height / original.height - 1;
  const x = draft.x + draft.width / 2 - original.x - original.width / 2;
  const y = draft.y + draft.height / 2 - original.y - original.height / 2;
  const outlineConcern = measuredDraft !== null && (
    Math.abs(width) > 0.08 || Math.abs(height) > 0.08
    || Math.abs(x) > Math.max(4, original.width * 0.05)
    || Math.abs(y) > Math.max(4, original.height * 0.05)
  );
  const landmarks = region.landmarks
    .map(part => trackLandmark(before, after, part, original, draft))
    .filter(part => part !== null);
  const moved = landmarks.filter(part => Math.hypot(part.dx, part.dy) > Math.max(4, Math.min(original.width, original.height) * 0.025));
  const resized = landmarks.filter(part => Math.abs(part.width) >= 0.18 || Math.abs(part.height) >= 0.18);
  return { draft: measuredDraft, width, height, x, y, outlineConcern, landmarks, moved, resized };
}

function difference(image: Raster, a: number, b: number, c: number, impulse: boolean): number {
  const data = image.data;
  const r = a * 4, s = b * 4, t = c * 4;
  if (data[r + 3]! < 128 || data[s + 3]! < 128 || data[t + 3]! < 128) return 0;
  let peak = 0;
  for (let k = 0; k < 3; k += 1) {
    const left = data[r + k]!, center = data[s + k]!, right = data[t + k]!;
    const deviation = impulse
      ? Math.max(Math.min(left, right) - center, center - Math.max(left, right), 0)
      : Math.abs(left - 2 * center + right);
    peak = Math.max(peak, deviation);
  }
  return peak;
}

interface Energy {
  count: number;
  before: number;
  after: number;
  excess: Uint32Array;
}
const energy = (): Energy => ({ count: 0, before: 0, after: 0, excess: new Uint32Array(511) });

function recordEnergy(bin: Energy, before: Raster, after: Raster, a: number, b: number, c: number, impulse: boolean) {
  const old = difference(before, a, b, c, impulse);
  const next = difference(after, a, b, c, impulse);
  bin.count += 1;
  bin.before += old;
  bin.after += next;
  bin.excess[Math.max(0, next - old)]! += 1;
}

function upperDecile(bin: Energy) {
  let seen = 0;
  for (let i = bin.excess.length - 1; i > 0; i -= 1) {
    seen += bin.excess[i]!;
    if (seen >= bin.count * 0.1) return i;
  }
  return 0;
}

function measureRim(before: Raster, after: Raster, alpha: Uint8Array, box: PixelRect, sampleInnerRim: boolean) {
  const w = before.width;
  const h = before.height;
  const rim = energy();
  const base = energy();
  const inside = energy();
  const rimSections = Array.from({ length: 16 }, energy);
  const baseSections = Array.from({ length: 4 }, energy);
  const solid = (x: number, y: number) => alpha[y * w + x]! >= 128;
  const measureEdge = (x: number, y: number, dx: number, dy: number, bin: Energy, section: Energy) => {
    const x3 = x + dx * BAND;
    const y3 = y + dy * BAND;
    const x2 = x - dx * (BAND - 1);
    const y2 = y - dy * (BAND - 1);
    const step = dy * w + dx;
    const index = y * w + x;
    if (x3 >= 0 && x3 < w && y3 >= 0 && y3 < h
      && !solid(x + 2 * dx, y + 2 * dy) && !solid(x3, y3)) {
      recordEnergy(bin, before, after, index + step, index + 2 * step, index + 3 * step, false);
      recordEnergy(section, before, after, index + step, index + 2 * step, index + 3 * step, false);
      // Speckles can run along the seam while each floorward profile remains smooth.
      const tangent = dx * w + dy;
      if (x3 > 0 && x3 < w - 1 && y3 > 0 && y3 < h - 1) {
        const center = index + step;
        if (alpha[center - tangent]! < 128 && alpha[center + tangent]! < 128) {
          recordEnergy(bin, before, after, center - tangent, center, center + tangent, true);
          recordEnergy(section, before, after, center - tangent, center, center + tangent, true);
        }
      }
    }
    if (sampleInnerRim && x2 >= 0 && x2 < w && y2 >= 0 && y2 < h
      && solid(x - dx, y - dy) && solid(x2, y2)) {
      // Monotone antialias ramps legitimately steepen when paint changes.
      recordEnergy(bin, before, after, index, index - step, index - 2 * step, true);
      recordEnergy(section, before, after, index, index - step, index - 2 * step, true);
    }
  };
  for (let x = box.x; x < box.x + box.width; x += 1) {
    let bottom = -1;
    const column = Math.floor(4 * (x - box.x) / box.width);
    for (let y = box.y; y < box.y + box.height; y += 1) {
      if (!solid(x, y)) continue;
      bottom = y;
      const section = rimSections[Math.floor(4 * (y - box.y) / box.height) * 4 + column]!;
      if (x > 0 && !solid(x - 1, y)) measureEdge(x, y, -1, 0, rim, section);
      if (x + 1 < w && !solid(x + 1, y)) measureEdge(x, y, 1, 0, rim, section);
      if (y > 0 && !solid(x, y - 1)) measureEdge(x, y, 0, -1, rim, section);
      if (y + 1 < h && !solid(x, y + 1)) measureEdge(x, y, 0, 1, rim, section);
      if (x % 3 === 0 && y % 3 === 0 && x > BAND && x < w - BAND - 1
        && y > BAND && y < h - BAND - 1
        && solid(x - BAND - 1, y) && solid(x + BAND + 1, y)
        && solid(x, y - BAND - 1) && solid(x, y + BAND + 1)) {
        recordEnergy(inside, before, after, y * w + x - 1, y * w + x, y * w + x + 1, true);
        recordEnergy(inside, before, after, (y - 1) * w + x, y * w + x, (y + 1) * w + x, true);
      }
    }
    if (bottom >= 0 && bottom < h - 1) measureEdge(x, bottom, 0, 1, base, baseSections[column]!);
  }
  const interiorGain = upperDecile(inside);
  return ([['rim', rim, rimSections], ['base', base, baseSections]] as const)
    .filter(([, bin]) => bin.count >= MIN_SAMPLES && inside.count >= MIN_SAMPLES)
    .map(([kind, bin, sections]) => {
      const gain = Math.max(...[bin, ...sections].filter(section => section.count >= MIN_SAMPLES
        && (section.after - section.before) / section.count >= 2).map(upperDecile), 0);
      return {
        kind, gain, interiorGain, samples: bin.count,
        before: bin.before / bin.count, after: bin.after / bin.count, inside: inside.after / inside.count,
      };
    });
}

function measureColour(before: Raster, after: Raster, product: Uint8Array | null, region: ProductReviewRegion) {
  if (!region.paint || !region.target) return null;
  const { width, height } = before;
  const matte = region.paint;
  const box = matte.roi;
  const [r, g, b] = region.target;
  const targetX = r - g;
  const targetY = b - g;
  const targetChroma = Math.hypot(targetX, targetY);
  let paint = 0, remnant = 0, hardware = 0, shifted = 0;
  const tileCount = 16;
  const paintTiles = new Uint32Array(tileCount ** 2);
  const remnantTiles = new Uint32Array(tileCount ** 2);
  const stride = Math.max(1, Math.floor(Math.sqrt(box.width * box.height / 80_000)));
  const swatchStride = Math.max(stride, Math.floor(Math.sqrt(box.width * box.height / 8_000)));
  const swatchErrors: number[] = [];

  for (let y = box.y; y < box.y + box.height; y += stride) {
    for (let x = box.x; x < box.x + box.width; x += stride) {
      const i = y * width + x;
      const o = i * 4;
      if (before.data[o + 3]! < 128 || after.data[o + 3]! < 128) continue;
      if (product && product[i]! < 128) continue;
      const bx = before.data[o]! - before.data[o + 1]!;
      const by = before.data[o + 2]! - before.data[o + 1]!;
      const ax = after.data[o]! - after.data[o + 1]!;
      const ay = after.data[o + 2]! - after.data[o + 1]!;
      const oldChroma = Math.hypot(bx, by);
      const newChroma = Math.hypot(ax, ay);
      const shift = Math.hypot(ax - bx, ay - by);
      if (region.hardware && region.hardware[i]! >= 128) {
        hardware += 1;
        // Silver has no stable hue, but a new tint is observable.
        if (oldChroma < 10 ? newChroma >= 16 && shift >= 16
          : newChroma >= 10 && shift >= 12 && (bx * ax + by * ay) < oldChroma * newChroma * 0.87) shifted += 1;
        continue;
      }
      if (sampleResolvedMatteBuffer(matte.alpha, box, x, y, width, height) < 128) continue;
      if (region.targetLab && (x - box.x) % swatchStride === 0 && (y - box.y) % swatchStride === 0) {
        swatchErrors.push(deltaE2000Lab(region.targetLab, srgb8ToLab(after.data[o]!, after.data[o + 1]!, after.data[o + 2]!)));
      }
      // Neutral highlights and dark details have no stable paint hue to compare.
      if (oldChroma < 12) continue;
      if (Math.max(oldChroma, targetChroma) < 16) continue;
      if (targetChroma >= 12 && oldChroma >= 12
        && (bx * targetX + by * targetY) >= oldChroma * targetChroma * 0.85) continue;
      const tile = Math.floor(tileCount * (y - box.y) / box.height) * tileCount + Math.floor(tileCount * (x - box.x) / box.width);
      paint += 1;
      paintTiles[tile]! += 1;
      const stillOld = newChroma >= 12 && newChroma >= oldChroma * 0.55
        && (bx * ax + by * ay) >= oldChroma * newChroma * 0.94;
      if (stillOld) {
        remnant += 1;
        remnantTiles[tile]! += 1;
      }
    }
  }
  const peak = paintTiles.reduce((max, count, tile) =>
    count >= MIN_SAMPLES && remnantTiles[tile]! >= 8 ? Math.max(max, remnantTiles[tile]! / count) : max, 0);
  swatchErrors.sort((a, b) => a - b);
  return { paint, remnant, peak, hardware, shifted, swatchError: swatchErrors[swatchErrors.length >> 1], swatchSamples: swatchErrors.length };
}

function contactContrast(image: Raster, object: Uint8Array, floor: Uint8Array, box: PixelRect) {
  const { width, height } = image;
  // Contact occlusion is close to the footprint. A broad floor tint can darken a large
  // region without changing the local contact contrast.
  const depth = Math.max(3, Math.min(5, Math.round(box.height * 0.02)));
  const samples: number[] = [];
  for (let x = box.x; x < box.x + box.width; x += 1) {
    let base = box.y + box.height - 1;
    while (base >= box.y && object[base * width + x]! < 128) base -= 1;
    if (base < box.y || base + 3 * depth >= height) continue;
    let near = 0;
    let far = 0;
    let count = 0;
    for (let d = 1; d <= depth; d += 1) {
      const a = (base + d) * width + x;
      const b = a + 2 * depth * width;
      if (floor[a]! < 128 || floor[b]! < 128 || object[a]! >= 128 || object[b]! >= 128
        || image.data[a * 4 + 3]! < 128 || image.data[b * 4 + 3]! < 128) continue;
      near += luma(image, a);
      far += luma(image, b);
      count += 1;
    }
    if (count >= depth / 2 && far / count >= 20) samples.push(1 - near / far);
  }
  if (samples.length < Math.min(MIN_SAMPLES, Math.max(8, Math.round(box.width * 0.35)))) return null;
  samples.sort((a, b) => a - b);
  return { contrast: samples[Math.floor(samples.length / 2)]!, samples: samples.length };
}

export function measureProductReview(
  before: Raster, after: Raster, layerId: string, region: ProductReviewRegion,
): readonly ProductReviewFact[] {
  const { width, height } = before;
  if (width !== after.width || height !== after.height
    || before.data.length !== width * height * 4 || after.data.length !== before.data.length) return [];
  const product = region.product?.length === width * height ? region.product : null;
  const box = product && width * height <= PRODUCT_REVIEW_MAX_PIXELS ? geometryBox(product, before) : null;
  const facts: ProductReviewFact[] = [];
  const add = (measurement: ProductReviewFact['measurement'], primitive: Doubt['primitive'], note: string, concern: boolean, area = box) => {
    facts.push({
      layerId, measurement, primitive, about: primitive === 'composition' || primitive === 'seam' ? 'where' : 'what',
      box: area && pixelRectToNormRect(area, width, height), note, concern,
    });
  };

  if (product && box && (region.compareSilhouette || region.landmarks.length > 0)) {
    const geometry = productGeometry(before, after, product, region);
    if (geometry?.draft) add('geometry', 'composition', PRODUCT_REVIEW_COPY.geometry(
      pct(geometry.width), pct(geometry.height), Math.round(geometry.x), Math.round(geometry.y),
    ), geometry.outlineConcern, geometry.draft);
    if (geometry?.landmarks.length) {
      const farthest = geometry.landmarks.reduce((max, part) => Math.max(max, Math.hypot(part.dx, part.dy)), 0);
      const widest = Math.max(...geometry.landmarks.map(part => Math.abs(part.width)));
      const tallest = Math.max(...geometry.landmarks.map(part => Math.abs(part.height)));
      add('landmarks', 'protected-detail', PRODUCT_REVIEW_COPY.landmarks(
        geometry.moved.length, geometry.resized.length, geometry.landmarks.length, Math.round(farthest), pct(widest), pct(tallest),
      ), false);
    }
  }
  const colour = measureColour(before, after, product, region);
  if (colour?.swatchError !== undefined && colour.swatchSamples >= MIN_SAMPLES) {
    add('paint', 'edit-effect', PRODUCT_REVIEW_COPY.swatch(colour.swatchError, colour.swatchSamples), false);
  }
  if (colour && colour.paint >= MIN_SAMPLES) {
    const share = colour.remnant / colour.paint;
    add('paint', 'edit-effect', PRODUCT_REVIEW_COPY.paint(pct(share), pct(colour.peak), colour.paint),
      colour.remnant >= 12 && (share >= 0.07 || colour.peak >= 0.16));
  }
  if (colour && colour.hardware >= MIN_SAMPLES) {
    const share = colour.shifted / colour.hardware;
    add('hardware', 'protected-detail', PRODUCT_REVIEW_COPY.hardware(pct(share), colour.hardware),
      colour.shifted >= 8 && share >= 0.12);
  }
  if (product && box && region.compareEdges !== false) {
    for (const rim of measureRim(before, after, product, box, region.target === null)) {
      add(rim.kind, 'seam', PRODUCT_REVIEW_COPY.rim(rim.kind, rim.before, rim.after, rim.inside, rim.gain, rim.interiorGain, rim.samples),
        false);
    }
  }
  if (product && box && region.floor?.length === width * height) {
    const old = contactContrast(before, product, region.floor, box);
    const draft = contactContrast(after, product, region.floor, box);
    if (old && draft) {
      const peers: number[] = [];
      for (const peer of region.groundedPeers) {
        if (peer.length !== width * height || peer === product) continue;
        const peerBox = geometryBox(peer, after);
        if (!peerBox || Math.abs(peerBox.y + peerBox.height - box.y - box.height) > height * 0.15) continue;
        const contrast = contactContrast(after, peer, region.floor, peerBox);
        if (contrast) peers.push(contrast.contrast);
      }
      peers.sort((a, b) => a - b);
      const reference = peers[Math.floor(peers.length / 2)];
      add('contact', 'surface', PRODUCT_REVIEW_COPY.contact(pct(old.contrast), pct(draft.contrast),
        reference === undefined ? null : pct(reference), peers.length, draft.samples),
      false);
    }
  }
  return facts;
}

export function productReviewDoubts(facts: readonly ProductReviewFact[]): readonly Doubt[] {
  return facts.filter(fact => fact.concern).map(({ concern: _concern, ...fact }) => ({
    ...fact, from: 'measured', gating: false,
  }));
}
