import type { PixelBuffer } from '@/tools/select/fuzzy';
import { dilate, erode, labelComponents, squaredDistanceTransform } from './morphology';

/** Image evidence for a reviewable draft, never evidence of a qualified product matte. */
export interface ContrastSubjectCutout {
  readonly alpha: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly coverage: number;
  readonly borderContact: number;
  readonly paletteShare: number;
}

const MAX_EDGE = 768;

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** True when every alpha byte of an RGBA buffer is 255; reads one 32-bit word per pixel when the view allows it. */
export function allPixelsOpaque(data: Uint8Array | Uint8ClampedArray): boolean {
  if (LITTLE_ENDIAN && data.byteOffset % 4 === 0 && data.length % 4 === 0) {
    const words = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
    for (let k = 0; k < words.length; k += 1) if (words[k]! < 0xff000000) return false;
    return true;
  }
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}

/** Box samples keep fine fabric/printing from aliasing into false foreground at the working scale. */
function sampleSource(source: PixelBuffer): PixelBuffer {
  const scale = Math.min(1, MAX_EDGE / Math.max(source.width, source.height));
  if (scale === 1) return source;
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  const data = new Uint8Array(width * height * 4), src = source.data;
  // The two sample columns and rows per output pixel, computed once with the same expressions as per pixel.
  const sxs = new Int32Array(width * 2), sys = new Int32Array(height * 2);
  for (let x = 0; x < width; x += 1) for (let dx = 0; dx < 2; dx += 1) {
    sxs[x * 2 + dx] = Math.min(source.width - 1, Math.floor((x + 0.25 + dx * 0.5) * source.width / width));
  }
  for (let y = 0; y < height; y += 1) for (let dy = 0; dy < 2; dy += 1) {
    sys[y * 2 + dy] = Math.min(source.height - 1, Math.floor((y + 0.25 + dy * 0.5) * source.height / height));
  }
  for (let y = 0; y < height; y += 1) {
    const r0 = sys[y * 2]! * source.width, r1 = sys[y * 2 + 1]! * source.width;
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4, a = (r0 + sxs[x * 2]!) * 4, b = (r0 + sxs[x * 2 + 1]!) * 4;
      const c0 = (r1 + sxs[x * 2]!) * 4, d = (r1 + sxs[x * 2 + 1]!) * 4;
      for (let c = 0; c < 3; c += 1) data[p + c] = Math.round((src[a + c]! + src[b + c]! + src[c0 + c]! + src[d + c]!) / 4);
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Deep colour islands are usually printing; shallow enclosed gaps can be holes in handles or loops. */
function fillInterior(mask: Uint8Array, evidence: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(mask.length), queue = new Int32Array(mask.length);
  let head = 0, tail = 0;
  const add = (i: number) => { if (!mask[i] && !outside[i]) { outside[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x += 1) { add(x); add((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { add(y * width); add(y * width + width - 1); }
  const n = mask.length;
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    let j = i - 1;
    if (x > 0 && !mask[j] && !outside[j]) { outside[j] = 1; queue[tail++] = j; }
    j = i + 1;
    if (x + 1 < width && !mask[j] && !outside[j]) { outside[j] = 1; queue[tail++] = j; }
    j = i - width;
    if (i >= width && !mask[j] && !outside[j]) { outside[j] = 1; queue[tail++] = j; }
    j = i + width;
    if (j < n && !mask[j] && !outside[j]) { outside[j] = 1; queue[tail++] = j; }
  }
  // Plain loops: Uint8Array.from with a map callback costs several times a loop at this size.
  const filled = new Uint8Array(n), notEvidence = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) { filled[i] = outside[i] ? 0 : 1; notEvidence[i] = evidence[i] ? 0 : 1; }
  const holes = labelComponents(notEvidence, width, height);
  const enclosed = holes.components.filter(part => !part.touchesFrame && part.pixels >= 4 && part.pixels < mask.length * 0.02);
  if (!enclosed.length) return filled;
  const distance = squaredDistanceTransform(outside, width, height);
  const depthLimit = Math.max(4, Math.min(width, height) * 0.008) ** 2;
  const nearest = new Float64Array(holes.components.length + 1).fill(Infinity), restore = new Uint8Array(nearest.length);
  for (const part of enclosed) restore[part.id] = 1;
  for (let i = 0; i < filled.length; i += 1) if (restore[holes.labels[i]!]) nearest[holes.labels[i]!] = Math.min(nearest[holes.labels[i]!]!, distance[i]!);
  for (let i = 0; i < filled.length; i += 1) if (restore[holes.labels[i]!] && nearest[holes.labels[i]!]! <= depthLimit) filled[i] = 0;
  return filled;
}

/** The chromatic outline also supports neutral parts between coloured pieces, such as laces and tags. */
function chromaticSupport(mask: Uint8Array, width: number, height: number): Uint8Array {
  const { labels, components } = labelComponents(mask, width, height);
  const largest = components.reduce((max, part) => Math.max(max, part.pixels), 0);
  const keep = new Uint8Array(components.length + 1);
  for (const part of components) if (part.pixels >= Math.max(mask.length * 0.0005, largest * 0.025)) keep[part.id] = 1;
  const seeds = new Uint8Array(labels.length);
  for (let i = 0; i < labels.length; i += 1) seeds[i] = keep[labels[i]!]!;
  const points: { x: number; y: number }[] = [];
  for (let y = 0; y < height; y += 1) {
    let left = width, right = -1;
    for (let x = 0; x < width; x += 1) if (seeds[y * width + x]) { left = Math.min(left, x); right = x; }
    if (right >= 0) { points.push({ x: left, y }); if (right !== left) points.push({ x: right, y }); }
  }
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (a: typeof points[number], b: typeof a, c: typeof a) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const hull: typeof points = [];
  for (const p of points) { while (hull.length >= 2 && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, p) <= 0) hull.pop(); hull.push(p); }
  const lower = hull.length;
  for (let i = points.length - 2; i >= 0; i -= 1) { const p = points[i]!; while (hull.length > lower && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, p) <= 0) hull.pop(); hull.push(p); }
  if (hull.length > 1) hull.pop();
  const filled = seeds.slice();
  for (let y = 0; y < height; y += 1) {
    let left = width, right = -1;
    for (let i = 0; i < hull.length; i += 1) {
      const a = hull[i]!, b = hull[(i + 1) % hull.length]!;
      if (a.y === b.y || y < Math.min(a.y, b.y) || y > Math.max(a.y, b.y)) continue;
      const x = a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y);
      left = Math.min(left, x); right = Math.max(right, x);
    }
    if (right >= left) filled.fill(1, y * width + Math.ceil(left), y * width + Math.floor(right) + 1);
  }
  return dilate(filled, width, height, Math.max(3, Math.round(Math.min(width, height) * 0.035)));
}

/**
 * Recover image-supported candidates when the uniform-border and selfie paths both fail. The bundled
 * selfie model has no general object class: its rejected estimate is only a weak spatial prior here.
 * Multiple border modes tolerate a cropped product or printed cloth contaminating part of the frame.
 * A bounded image grid retains details above the model's 256 grid; callers refine it against the source.
 */
export function contrastSubjectCutout(source: PixelBuffer, modelAlpha: Uint8Array | null = null): ContrastSubjectCutout | null {
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 16 || source.height < 16
    || source.data.length !== source.width * source.height * 4
    || (modelAlpha !== null && modelAlpha.length !== source.width * source.height)) return null;
  if (!allPixelsOpaque(source.data)) return null;
  const { width, height, data } = sampleSource(source), n = width * height;
  const counts = new Uint32Array(4096), sums = new Float64Array(4096 * 3);
  const band = Math.max(1, Math.round(Math.min(width, height) * 0.015));
  let borderSamples = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (x >= band && x < width - band && y >= band && y < height - band) continue;
    const p = (y * width + x) * 4, r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
    const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    counts[bin] = counts[bin]! + 1; borderSamples += 1;
    sums[bin * 3] = sums[bin * 3]! + r; sums[bin * 3 + 1] = sums[bin * 3 + 1]! + g; sums[bin * 3 + 2] = sums[bin * 3 + 2]! + b;
  }
  const bins = Array.from(counts.keys()).filter(i => counts[i]! > 0).sort((a, b) => counts[b]! - counts[a]!);
  const dominant = bins[0]!;
  const dominantColor = [0, 1, 2].map(c => sums[dominant * 3 + c]! / counts[dominant]!);
  const dominantShare = counts[dominant]! / borderSamples;
  const modes = bins.filter(i => counts[i]! >= Math.max(borderSamples * 0.015, counts[dominant]! * 0.12)
    && (dominantShare < 0.45 || dominantColor.every((v, c) => Math.abs(sums[i * 3 + c]! / counts[i]! - v) <= 32))).slice(0, 12);
  const palette = modes.map(i => [sums[i * 3]! / counts[i]!, sums[i * 3 + 1]! / counts[i]!, sums[i * 3 + 2]! / counts[i]!] as const);
  const paletteShare = modes.reduce((sum, i) => sum + counts[i]!, 0) / borderSamples;
  const contrast = new Float32Array(n), chromatic = new Uint8Array(n);
  const flatPalette = new Float64Array(palette.length * 3);
  palette.forEach((color, k) => flatPalette.set(color, k * 3));
  for (let i = 0; i < n; i += 1) {
    const p = i * 4, r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
    let distance = 255;
    for (let k = 0; k < flatPalette.length; k += 3) {
      distance = Math.min(distance, Math.max(Math.abs(r - flatPalette[k]!), Math.abs(g - flatPalette[k + 1]!), Math.abs(b - flatPalette[k + 2]!)));
    }
    contrast[i] = distance;
    if (distance >= 32 && Math.max(r, g, b) - Math.min(r, g, b) >= 64) chromatic[i] = 1;
  }

  let best: ContrastSubjectCutout | null = null, bestScore = -Infinity;
  const dominantDark = Math.max(...palette[0]!) < 56 && counts[dominant]! / borderSamples >= 0.45;
  let chromaticCount = 0;
  for (let i = 0; i < n; i += 1) chromaticCount += chromatic[i]!;
  // A coloured object on a dark printed surface supplies a stronger prior than the surface's white ink.
  const useChromatic = dominantDark && chromaticCount >= n * 0.02 && chromaticCount < n * 0.35;
  const support = useChromatic ? chromaticSupport(chromatic, width, height) : null;
  for (const threshold of [16, 28, 44]) {
    const raw = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) raw[i] = contrast[i]! >= threshold && (!support || support[i]) ? 1 : 0;
    const radius = Math.max(1, Math.round(Math.min(width, height) * 0.003));
    const closed = erode(dilate(raw, width, height, radius), width, height, radius);
    // Closing must not hide a product cropped by the source frame.
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (x < radius || x >= width - radius || y < radius || y >= height - radius) closed[y * width + x] = raw[y * width + x]!;
    }
    const { labels, components } = labelComponents(closed, width, height);
    const ranked = components.filter(part => part.pixels >= n * 0.004).map(part => {
      const cx = (part.box.x + part.box.width * 0.5) / width, cy = (part.box.y + part.box.height * 0.5) / height;
      const centrality = Math.max(0, 1 - Math.hypot((cx - 0.5) * 1.4, (cy - 0.5) * 1.2));
      return { part, score: part.pixels * (0.25 + centrality) };
    }).sort((a, b) => b.score - a.score);
    if (!ranked.length) continue;
    const keep = new Uint8Array(components.length + 1);
    // A disconnected region cropped by the frame is not evidence of another complete product.
    for (const { part, score } of ranked.slice(0, 6)) {
      if (score >= ranked[0]!.score * 0.12 && (part.id === ranked[0]!.part.id || !part.touchesFrame)) keep[part.id] = 1;
    }
    const kept = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) kept[i] = keep[labels[i]!]!;
    const mask = fillInterior(kept, raw, width, height);
    let count = 0, ring = 0, touches = 0, center = 0, modelHit = 0, modelCount = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x, on = mask[i]!;
      if (on) { count += 1; if (x >= width * 0.25 && x < width * 0.75 && y >= height * 0.2 && y < height * 0.8) center += 1; }
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) { ring += 1; touches += on; }
      if (modelAlpha) {
        const sx = Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width));
        const sy = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height));
        if (modelAlpha[sy * source.width + sx]! >= 128) { modelCount += 1; modelHit += on; }
      }
    }
    const coverage = count / n, borderContact = touches / ring;
    if (coverage < 0.01 || coverage > 0.85 || center < n * 0.015 || borderContact > 0.2) continue;
    const score = center / n + coverage * 0.2 - borderContact * 2 + (modelCount > n * 0.01 ? modelHit / modelCount * 0.03 : 0);
    if (score <= bestScore) continue;
    bestScore = score;
    const alpha = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) alpha[i] = mask[i]! * 255;
    best = { alpha, width, height, coverage, borderContact, paletteShare };
  }
  return best;
}
