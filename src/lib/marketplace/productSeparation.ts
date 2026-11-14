import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import { featherSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { labelComponents } from './morphology';
import { maskSanity } from './subject';

export interface ProductRaster { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
export type SubjectPolicy = 'auto' | 'opaque' | 'thin' | 'transparent' | 'reflective';
export type HolePolicy = 'background' | 'preserve';
export interface ProductSeparationEvidence {
  readonly borderRgb: readonly number[];
  readonly uniformFraction: number;
  readonly threshold: number;
  readonly removedPixels: number;
  readonly retainedComponents: number;
  readonly removedHolePixels: number;
  readonly shadowPixels: number;
  readonly decontaminatedPixels: number;
  readonly edgeUncertainPixels: number;
  readonly framePreserved: boolean;
  readonly reasons: readonly string[];
  readonly semanticChecks: 'unchecked';
}
export interface ProductSeparation {
  readonly alpha: Uint8Array;
  readonly foreground: Uint8Array;
  readonly evidence: ProductSeparationEvidence;
}

export function retainProductSource(source: ProductRaster, reason: string): ProductSeparation {
  const background = productBackground(source);
  return { alpha: new Uint8Array(source.width * source.height).fill(255), foreground: source.rgba.slice(), evidence: {
    borderRgb: background.rgb, uniformFraction: background.uniformFraction, threshold: background.threshold,
    removedPixels: 0, retainedComponents: 1, removedHolePixels: 0, shadowPixels: 0, decontaminatedPixels: 0, edgeUncertainPixels: 0,
    framePreserved: true, reasons: [reason], semanticChecks: 'unchecked',
  } };
}

const linear = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));

/** Border consensus admits studio sweeps; textured borders require a model or an exception. */
export function productBackground(source: ProductRaster): { rgb: [number, number, number]; uniformFraction: number; threshold: number; plain: boolean } {
  const { width, height, rgba } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 3 || height < 3 || rgba.length !== width * height * 4) throw new Error('Invalid product raster');
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let count = 0;
  const sample = (i: number) => { for (let c = 0; c < 3; c++) hist[c]![rgba[i * 4 + c]!]!++; count++; };
  for (let x = 0; x < width; x++) { sample(x); sample((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { sample(y * width); sample(y * width + width - 1); }
  const rgb = hist.map(channel => { let sum = 0; for (let i = 0; i < 256; i++) { sum += channel[i]!; if (sum >= count / 2) return i; } return 255; }) as [number, number, number];
  const deviation = new Uint32Array(256);
  const add = (i: number) => { const d = Math.max(Math.abs(rgba[i * 4]! - rgb[0]), Math.abs(rgba[i * 4 + 1]! - rgb[1]), Math.abs(rgba[i * 4 + 2]! - rgb[2])); deviation[d]!++; };
  for (let x = 0; x < width; x++) { add(x); add((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { add(y * width); add(y * width + width - 1); }
  let near = 0, p85 = 0;
  for (let d = 0; d < 256; d++) { near += deviation[d]!; if (near >= count * 0.85) { p85 = d; break; } }
  let uniform = 0;
  for (let d = 0; d <= 14; d++) uniform += deviation[d]!;
  return { rgb, uniformFraction: uniform / count, threshold: Math.max(12, Math.min(36, p85 * 2 + 6)), plain: uniform / count >= 0.85 };
}

/** Tiny round islands are noise; long disconnected parts survive and require review. */
export function cleanProductComponents(mask: Uint8Array, width: number, height: number): { mask: Uint8Array; removed: number; retained: number; thin: boolean } {
  const { labels, components } = labelComponents(mask, width, height, 8);
  let largest = 0;
  for (const part of components) largest = Math.max(largest, part.pixels);
  const keep = new Uint8Array(components.length + 1);
  let removed = 0, retained = 0, thin = false;
  for (const part of components) {
    const long = Math.max(part.box.width, part.box.height), short = Math.min(part.box.width, part.box.height);
    const slender = long / short >= 6 && long >= Math.min(width, height) * 0.05;
    if (part.pixels < Math.max(4, largest * 0.002) && !slender) removed += part.pixels;
    else { keep[part.id] = 1; retained++; thin ||= slender; }
  }
  return { mask: Uint8Array.from(labels, id => keep[id] ? 255 : 0), removed, retained, thin };
}

export function preserveProductInteriors(mask: Uint8Array, width: number, height: number): { mask: Uint8Array; filled: number } {
  const background = labelComponents(Uint8Array.from(mask, value => value >= 128 ? 0 : 1), width, height, 4);
  const enclosed = new Uint8Array(background.components.length + 1);
  let filled = 0;
  for (const part of background.components) if (!part.touchesFrame) { enclosed[part.id] = 1; filled += part.pixels; }
  return { mask: Uint8Array.from(mask, (value, i) => enclosed[background.labels[i]!] ? 255 : value), filled };
}

/** Full-size colour-line refinement unmixes edge pixels in linear light and leaves opaque interiors exact. */
export function refineProductEdges(source: ProductRaster, mask: Uint8Array, background: readonly number[]): { alpha: Uint8Array; foreground: Uint8Array; changed: number; uncertain: number } {
  const { width, height, rgba } = source;
  const soft = featherSubjectCutout(mask, width, height), alpha = soft.slice(), foreground = rgba.slice();
  const radius = Math.max(1, Math.round(Math.min(width, height) / 1400));
  const search = radius * 2 + 3;
  let changed = 0, uncertain = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (alpha[i] === 0 || alpha[i] === 255) continue;
    let nearest = -1, best = Infinity;
    for (let dy = -search; dy <= search; dy++) for (let dx = -search; dx <= search; dx++) {
      const xx = x + dx, yy = y + dy, d = dx * dx + dy * dy;
      if (d >= best || xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
      const j = yy * width + xx;
      if (soft[j] === 255 && mask[j]) { nearest = j; best = d; }
    }
    if (nearest < 0) { alpha[i] = Math.max(alpha[i]!, mask[i]! >= 128 ? 128 : 0); continue; }
    let dot = 0, length = 0;
    for (let c = 0; c < 3; c++) {
      const bg = linear[background[c]!]!, direction = linear[rgba[nearest * 4 + c]!]! - bg;
      dot += (linear[rgba[i * 4 + c]!]! - bg) * direction; length += direction * direction;
    }
    if (length < 0.01) continue;
    const coverage = Math.max(0, Math.min(1, dot / length));
    let residual = 0;
    for (let c = 0; c < 3; c++) {
      const bg = linear[background[c]!]!, direction = linear[rgba[nearest * 4 + c]!]! - bg;
      residual += (linear[rgba[i * 4 + c]!]! - bg - coverage * direction) ** 2;
    }
    // A different product colour is not evidence of partial coverage.
    if (residual > 0.005 * length + 0.0004) { alpha[i] = mask[i]!; uncertain++; continue; }
    alpha[i] = Math.round(coverage * 255);
    if (coverage <= 0 || coverage >= 1) continue;
    for (let c = 0; c < 3; c++) {
      const bg = linear[background[c]!]!;
      const recovered = (linear[rgba[i * 4 + c]!]! - (1 - coverage) * bg) / coverage;
      foreground[i * 4 + c] = Math.round(linearToSrgbChannel(Math.max(0, Math.min(1, recovered))) * 255);
    }
    changed++;
  }
  return { alpha, foreground, changed, uncertain };
}

/** A local matte is a candidate, with source evidence retained separately from geometric QC. */
export function separatePlainProduct(source: ProductRaster, policy: SubjectPolicy = 'auto', holes: HolePolicy = 'background'): ProductSeparation | null {
  const background = productBackground(source);
  if (!background.plain && (policy === 'auto' || policy === 'opaque')) return null;
  const { width, height, rgba } = source, n = width * height;
  const possible = new Uint8Array(n), outside = new Uint8Array(n), queue = new Int32Array(n), shadowOnly = new Uint8Array(n);
  let shadowPixels = 0;
  const nearWhite = Math.min(...background.rgb) >= 235;
  for (let i = 0; i < n; i++) {
    let difference = 0, minDrop = Infinity, maxDrop = -Infinity;
    for (let c = 0; c < 3; c++) {
      const drop = background.rgb[c]! - rgba[i * 4 + c]!;
      difference = Math.max(difference, Math.abs(drop)); minDrop = Math.min(minDrop, drop); maxDrop = Math.max(maxDrop, drop);
    }
    const shadow = nearWhite && minDrop >= 0 && maxDrop <= 38 && maxDrop - minDrop <= 5;
    possible[i] = difference <= background.threshold || shadow ? 1 : 0;
    if (shadow && maxDrop >= 3) shadowOnly[i] = 1;
  }
  let head = 0, tail = 0;
  const seed = (i: number) => { if (possible[i] && !outside[i]) { outside[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x++) { seed(x); seed((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { seed(y * width); seed(y * width + width - 1); }
  while (head < tail) { const i = queue[head++]!, x = i % width; if (x > 0) seed(i - 1); if (x < width - 1) seed(i + 1); if (i >= width) seed(i - width); if (i < n - width) seed(i + width); }
  shadowPixels = 0;
  for (let i = 0; i < n; i++) {
    // Enclosed pale lettering belongs to the hole policy, not to exterior shadow detection.
    if (!outside[i]) { shadowOnly[i] = 0; continue; }
    if (shadowOnly[i]) {
      let difference = 0;
      for (let c = 0; c < 3; c++) difference = Math.max(difference, Math.abs(background.rgb[c]! - rgba[i * 4 + c]!));
      if (difference > background.threshold) shadowPixels++;
    }
  }
  const mask = Uint8Array.from(outside, value => value ? 0 : 255);
  let removedHolePixels = 0;
  if (holes === 'background') {
    const enclosed = Uint8Array.from(possible, (value, i) => value && !outside[i] ? 1 : 0);
    const labelled = labelComponents(enclosed, width, height, 4);
    const remove = new Uint8Array(labelled.components.length + 1);
    for (const part of labelled.components) if (part.pixels >= Math.max(12, n * 0.0005)) { remove[part.id] = 1; removedHolePixels += part.pixels; }
    for (let i = 0; i < n; i++) if (remove[labelled.labels[i]!]) mask[i] = 0;
  }
  const cleaned = cleanProductComponents(mask, width, height);
  const sanity = maskSanity(cleaned.mask, source), reasons: string[] = [];
  let framePreserved = sanity.coverage > 0.85 || sanity.borderContact > 0.2 || sanity.coverage < 0.002;
  if (framePreserved) reasons.push('frame-or-low-contrast-subject: source retained without cropping');
  if (policy === 'thin' || policy === 'transparent' || policy === 'reflective') {
    reasons.push('subject-policy-' + policy + ': source retained for a supplied matte'); framePreserved = true;
  }
  if (cleaned.retained > 1) reasons.push('disconnected-subject-or-debris');
  if (cleaned.thin) reasons.push('thin-parts');
  let narrow = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    if (cleaned.mask[i] && ((!cleaned.mask[i - 1] && !cleaned.mask[i + 1]) || (!cleaned.mask[i - width] && !cleaned.mask[i + width]))) narrow++;
  }
  if (narrow > Math.max(3, n * 0.00005)) reasons.push('thin-parts');
  // A large neutral region can be a white or translucent product rather than a shadow.
  if (shadowOnly.some(value => value !== 0)) {
    const shadowParts = labelComponents(shadowOnly, width, height, 8).components;
    const thinShadow = shadowParts.some(part => Math.min(part.box.width, part.box.height) <= Math.max(2, Math.round(Math.min(width, height) / 500))
      && Math.max(part.box.width, part.box.height) >= Math.min(width, height) * 0.05);
    if (shadowPixels > 0 || thinShadow) reasons.push('shadow-or-reflective-subject');
    if (shadowPixels > n * 0.02 || thinShadow) framePreserved = true;
  }
  if (removedHolePixels > 0) reasons.push('interior-background-or-product-detail');
  const refined = framePreserved ? { alpha: new Uint8Array(n).fill(255), foreground: rgba.slice(), changed: 0, uncertain: 0 }
    : refineProductEdges(source, cleaned.mask, background.rgb);
  if (refined.uncertain > 0) reasons.push('edge-colour-not-a-background-mixture');
  return { alpha: refined.alpha, foreground: refined.foreground, evidence: { borderRgb: background.rgb, uniformFraction: background.uniformFraction,
    threshold: background.threshold, removedPixels: cleaned.removed, retainedComponents: cleaned.retained, removedHolePixels,
    shadowPixels, decontaminatedPixels: refined.changed, edgeUncertainPixels: refined.uncertain, framePreserved, reasons, semanticChecks: 'unchecked' } };
}
