import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentGraphV1, CreativeAssignmentBriefV1, CreativeAssignmentRegionV1, CreativeAssignmentScopeV1 } from './assignmentTypes';

export interface LightBackgroundSample {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}
export interface LightBackgroundReference {
  readonly rgb: readonly [number, number, number];
  readonly borderFraction: number;
}
export interface LightBackgroundMask {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
}

const BORDER_FRACTION = 0.06;
const TEXTURE_LIMIT = 3;
const CONNECTED_BACKDROP_FRACTION = 0.75;

function inBorder(x: number, y: number, width: number, height: number): boolean {
  return x < width * BORDER_FRACTION || x >= width * (1 - BORDER_FRACTION)
    || y < height * BORDER_FRACTION || y >= height * (1 - BORDER_FRACTION);
}

function hasSmoothConnectedBackdrop(
  { width, height }: LightBackgroundSample,
  candidates: readonly number[],
  matches: number,
  matchesTone: (offset: number) => boolean,
  lightness: (offset: number) => number,
): boolean {
  let grain = 0, pairs = 0;
  for (const offset of candidates) {
    if (!matchesTone(offset)) continue;
    const p = offset / 4;
    const below = offset + width * 4;
    if (p % width + 1 < width && matchesTone(offset + 4)) {
      grain += Math.abs(lightness(offset) - lightness(offset + 4));
      pairs++;
    }
    if (p + width < width * height && matchesTone(below)) {
      grain += Math.abs(lightness(offset) - lightness(below));
      pairs++;
    }
  }
  if (pairs === 0 || grain / pairs > TEXTURE_LIMIT) return false;

  // Smooth areas between seams also have low grain. Follow the tone through the frame so a
  // subject can split the studio backdrop into two large pieces, while repeated seams cannot.
  const size = width * height;
  const visited = new Uint8Array(size), queue = new Uint32Array(size);
  let tail = 0, largest = 0;
  const visit = (p: number) => {
    if (visited[p]) return;
    visited[p] = 1;
    if (matchesTone(p * 4)) queue[tail++] = p;
  };
  for (const offset of candidates) {
    tail = 0;
    visit(offset / 4);
    let borderCount = 0;
    for (let head = 0; head < tail; head++) {
      const p = queue[head]!, x = p % width;
      if (inBorder(x, (p - x) / width, width, height)) borderCount++;
      if (x > 0) visit(p - 1);
      if (x + 1 < width) visit(p + 1);
      if (p >= width) visit(p - width);
      if (p + width < size) visit(p + width);
    }
    if (borderCount + largest >= matches * CONNECTED_BACKDROP_FRACTION) return true;
    largest = Math.max(largest, borderCount);
  }
  return false;
}

/** Requires one dominant light neutral on three frame edges, rather than merely a bright scene. */
export function analyseLightBackground(sample: LightBackgroundSample): LightBackgroundReference | null {
  const { width: w, height: h, data } = sample;
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 8 || h < 8 || data.length !== w * h * 4) return null;
  const neutralLight = (i: number) => {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    return data[i + 3] === 255 && Math.min(r, g, b) >= 205 && Math.max(r, g, b) - Math.min(r, g, b) <= 20;
  };
  const lightness = (i: number) => (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
  const candidates: number[] = [];
  const bins = new Map<number, number>();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inBorder(x, y, w, h)) continue;
    const i = (y * w + x) * 4;
    candidates.push(i);
    if (!neutralLight(i)) continue;
    const bin = Math.round(lightness(i) / 8);
    bins.set(bin, (bins.get(bin) ?? 0) + 1);
  }
  let mode = -1, count = 0;
  for (const [bin, n] of bins) if (n > count) { mode = bin; count = n; }
  if (mode < 0) return null;
  const matchesTone = (i: number) => neutralLight(i) && Math.abs(lightness(i) - mode * 8) <= 24;
  let rSum = 0, gSum = 0, bSum = 0, matches = 0, lightCount = 0, lightSum = 0, lightSquareSum = 0, textureSum = 0, textureCount = 0;
  const edges = [0, 0, 0, 0], totals = [0, 0, 0, 0];
  for (const i of candidates) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const light = lightness(i), neutral = neutralLight(i);
    const hit = neutral && Math.abs(light - mode * 8) <= 24;
    if (hit) { matches++; rSum += r; gSum += g; bSum += b; }
    if (neutral) {
      lightSum += light; lightSquareSum += light * light; lightCount++;
    }
    const p = i / 4, x = p % w, y = Math.floor(p / w);
    if (x + 1 < w) { textureSum += Math.abs(light - lightness(i + 4)); textureCount++; }
    if (y + 1 < h) { textureSum += Math.abs(light - lightness(i + w * 4)); textureCount++; }
    const at = [x < w * BORDER_FRACTION, x >= w * (1 - BORDER_FRACTION), y < h * BORDER_FRACTION, y >= h * (1 - BORDER_FRACTION)];
    for (let e = 0; e < 4; e++) if (at[e]) { totals[e]!++; if (hit) edges[e]!++; }
  }
  const fraction = matches / candidates.length;
  const variance = lightSquareSum / Math.max(1, lightCount) - (lightSum / Math.max(1, lightCount)) ** 2;
  if (variance > 144 || fraction < 0.7 || edges.filter((n, e) => n / totals[e]! >= 0.65).length < 3) return null;
  // At small sample sizes, the border can register a product edge as texture. Recheck only
  // texture failures with evidence from the backdrop tone, leaving accepted references intact.
  if (textureSum / Math.max(1, textureCount) > TEXTURE_LIMIT
    && !hasSmoothConnectedBackdrop(sample, candidates, matches, matchesTone, lightness)) return null;
  return { rgb: [rSum / matches, gSum / matches, bSum / matches], borderFraction: fraction };
}

/** Flooding from the border leaves enclosed white labels and disconnected highlights on the subject. */
export function lightBackgroundSubjectMask(sample: LightBackgroundSample, reference: LightBackgroundReference, cached?: LightBackgroundMask | null): LightBackgroundMask {
  const { width: w, height: h, data } = sample;
  const n = w * h, background = new Uint8Array(n), queue = new Uint32Array(n);
  let head = 0, tail = 0;
  const visit = (p: number) => {
    if (background[p]) return;
    const i = p * 4;
    if (data[i + 3] !== 255 || Math.max(Math.abs(data[i]! - reference.rgb[0]), Math.abs(data[i + 1]! - reference.rgb[1]), Math.abs(data[i + 2]! - reference.rgb[2])) > 56 || Math.max(data[i]!, data[i + 1]!, data[i + 2]!) - Math.min(data[i]!, data[i + 1]!, data[i + 2]!) > 25) return;
    background[p] = 1; queue[tail++] = p;
  };
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { visit(y * w); visit(y * w + w - 1); }
  while (head < tail) {
    const p = queue[head++]!, x = p % w;
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p < n - w) visit(p + w);
  }
  const alpha = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const distance = Math.max(Math.abs(data[i]! - reference.rgb[0]), Math.abs(data[i + 1]! - reference.rgb[1]), Math.abs(data[i + 2]! - reference.rgb[2]));
    const t = Math.max(0, Math.min(1, (distance - 40) / 16));
    alpha[p] = background[p] ? Math.round(255 * t * t * (3 - 2 * t)) : 255;
    if (cached && cached.alpha.length === cached.width * cached.height) {
      const x = Math.min(cached.width - 1, Math.floor((p % w + 0.5) * cached.width / w));
      const y = Math.min(cached.height - 1, Math.floor((Math.floor(p / w) + 0.5) * cached.height / h));
      alpha[p] = Math.max(alpha[p]!, cached.alpha[y * cached.width + x]!);
    }
  }
  return { width: w, height: h, alpha };
}

/** A loose lettering stroke can cover the same flat studio tone as the border. Protect the glyphs and their tinted edges. */
export function excludeFlatBackdropFromLettering(sample: LightBackgroundSample, lettering: Uint8Array): Uint8Array {
  if (lettering.length !== sample.width * sample.height) return lettering;
  const reference = analyseLightBackground(sample);
  if (!reference) return lettering;
  const foreground = lightBackgroundSubjectMask(sample, reference).alpha;
  const [red, green, blue] = reference.rgb;
  const refined = lettering.map((coverage, index) => {
    if (!coverage || foreground[index] !== 0) return coverage;
    const offset = index * 4;
    const sameTone = Math.abs(sample.data[offset]! - red) <= 2
      && Math.abs(sample.data[offset + 1]! - green) <= 2
      && Math.abs(sample.data[offset + 2]! - blue) <= 2;
    return sameTone ? 0 : coverage;
  });
  return refined.some(coverage => coverage > 0) ? refined : lettering;
}

/** A private mask is expanded once for native resource admission; no inference is started. */
export function expandLightBackgroundMask(mask: LightBackgroundMask, width: number, height: number, selection?: Readonly<{ width: number; height: number; data: Float32Array }> | null): Uint8Array {
  if (!selection && mask.width === width && mask.height === height) return mask.alpha.slice();
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, Math.min(mask.height - 1, (y + 0.5) * mask.height / height - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(mask.height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.max(0, Math.min(mask.width - 1, (x + 0.5) * mask.width / width - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(mask.width - 1, x0 + 1), fx = sx - x0;
      const top = mask.alpha[y0 * mask.width + x0]! * (1 - fx) + mask.alpha[y0 * mask.width + x1]! * fx;
      const bottom = mask.alpha[y1 * mask.width + x0]! * (1 - fx) + mask.alpha[y1 * mask.width + x1]! * fx;
      const coverage = selection ? selection.data[Math.min(selection.height - 1, Math.floor((y + 0.5) * selection.height / height)) * selection.width
        + Math.min(selection.width - 1, Math.floor((x + 0.5) * selection.width / width))]! : 1;
      out[y * width + x] = Math.round((top * (1 - fy) + bottom * fy) * coverage);
    }
  }
  return out;
}

export function lookRequestsMood(text: string): boolean {
  return !/\b(?:clean|catalogue|catalog|pure white|keep (?:the )?background white)\b/iu.test(text)
    && /\b(?:cinematic|moody|moodier|noir|dramatic|vintage|film|golden hour|night look|vignette|darken the (?:edges|corners))\b/iu.test(text);
}

export function readWholeFrameLook(text: string): Readonly<{ text: string; includingBackground: boolean }> {
  const includingBackground = /\b(?:including (?:the )?background|(?:on|across) the (?:whole|entire) (?:photo|frame))\b/iu.test(text);
  if (!includingBackground) return { includingBackground: false, text };
  const stripped = text.replace(/[,;]?\s*\b(?:including (?:the )?background|(?:on|across) the (?:whole|entire) (?:photo|frame))\b/giu, '').trim();
  return { includingBackground: true, text: stripConversationalEdgesV1(stripped).length > 0 ? stripped : '' };
}

const WHOLE_PHOTO_ONLY_KINDS = new Set(['crop', 'straighten', 'denoise', 'frame-subject', 'floor-shadow']);

/** Scope changes retain operation identity and values so steering never compounds the look. */
export function scopeLightBackgroundLook<T extends { graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1 }>(input: T, region: CreativeAssignmentRegionV1, protect: boolean, forceProtection = false): T {
  if (protect && !forceProtection && input.brief.clauses.some(clause => lookRequestsMood(clause.wording))) return input;
  const scope = (value: CreativeAssignmentScopeV1, kind?: string): CreativeAssignmentScopeV1 => protect
    ? value.kind === 'whole-photo' && (!kind || !WHOLE_PHOTO_ONLY_KINDS.has(kind)) ? { kind: 'region', regionId: region.regionId } : value
    : value.kind === 'region' && value.regionId === region.regionId ? { kind: 'whole-photo' } : value;
  const regions = input.graph.regions.filter(value => value.regionId !== region.regionId);
  const operations = input.graph.operations.map(operation => ({ ...operation, scope: scope(operation.scope, operation.kind) }));
  if (protect && operations.some(operation => operation.scope.kind === 'region' && operation.scope.regionId === region.regionId)) regions.push(region);
  const rank = (value: CreativeAssignmentScopeV1) => value.kind === 'whole-photo' ? -1 : regions.findIndex(item => item.regionId === value.regionId);
  if (input.graph.operationOrder !== 'request') operations.sort((a, b) => rank(a.scope) - rank(b.scope));
  return { ...input, graph: { ...input.graph, regions, operations },
    brief: { ...input.brief, clauses: input.brief.clauses.map(clause => ({ ...clause, scope: scope(clause.scope, clause.operation?.kind) })) } };
}
