import { srgbToLinearChannel } from '@/lib/color/color';
import { exactKeys } from '../../graphicsPack/contract';
import { AssetHold, markOptions, raster, VISIBILITY_RULE, type Box, type MarkOptions, type Raster } from './contract';
import { compositeByte, markPlacement } from './mark';

export const CONTRAST_RULE = Object.freeze({ coreAlphaMinimum: 230, minimumCorePixels: 128, percentile: 0.1, tieEpsilon: 0.03 });
export type CriticalRegion = Box & { name: string };
export type VisibilityOptions = { minRatio: number; regions: CriticalRegion[] };
export type ArtworkIdentity = { variant: 'dark' | 'light'; name: string; sha256: string };
export type RegionScore = { name: string; rect: Box; corePixels: number; p10Ratio: number | null; passes: boolean };
export type CandidateScore = ArtworkIdentity & { regions: RegionScore[]; score: number | null; eligible: boolean; reason: string | null; visibleChangedPixels: number };
export type VisibilityEvidence = {
  rule: typeof CONTRAST_RULE; minRatio: number; placement: Box | null; candidates: CandidateScore[];
  selectedArtwork: ArtworkIdentity | null; reason: string;
};

export function visibilityOptions(value: unknown): VisibilityOptions {
  exactKeys(value, ['minRatio', 'regions']);
  if (typeof value.minRatio !== 'number' || !Number.isFinite(value.minRatio) || value.minRatio <= 1 || value.minRatio > 21) throw new Error('invalid-min-visibility');
  if (!Array.isArray(value.regions) || !value.regions.length || value.regions.length > 8) throw new Error('critical-region-count-limit');
  const names = new Set<string>();
  const regions = value.regions.map((region): CriticalRegion => {
    exactKeys(region, ['name', 'x', 'y', 'width', 'height']);
    if (typeof region.name !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,47}$/u.test(region.name) || names.has(region.name)) throw new Error('invalid-critical-region-name');
    names.add(region.name);
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      if (typeof region[key] !== 'number' || !Number.isSafeInteger(region[key]) || region[key] < (key === 'x' || key === 'y' ? 0 : 1) || region[key] > 8192) throw new Error('invalid-critical-region-rectangle');
    }
    return { name: region.name, x: region.x as number, y: region.y as number, width: region.width as number, height: region.height as number };
  });
  for (let i = 0; i < regions.length; i++) for (let j = 0; j < i; j++) {
    const a = regions[i]!, b = regions[j]!;
    if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) throw new Error('overlapping-critical-regions');
  }
  return { minRatio: value.minRatio, regions };
}

export function validateArtwork(dark: Raster, light: Raster, options: VisibilityOptions): void {
  raster(dark); raster(light); visibilityOptions({ minRatio: options.minRatio, regions: options.regions });
  if (dark.width * dark.height > 1_000_000) throw new Error('logo-pixel-limit');
  if (dark.width !== light.width || dark.height !== light.height) throw new Error('logo-dimensions-mismatch');
  let visible = 0, transparent = 0;
  for (let i = 3; i < dark.data.length; i += 4) {
    if (dark.data[i] !== light.data[i]) throw new Error('logo-alpha-grid-mismatch');
    if (dark.data[i]! > 0) visible++;
    if (dark.data[i]! < 255) transparent++;
  }
  if (!visible || !transparent) throw new Error('supplied-logo-requires-visible-transparency');
  for (const region of options.regions) if (region.x + region.width > dark.width || region.y + region.height > dark.height) throw new Error('critical-region-out-of-bounds');
}

const linear = Float64Array.from({ length: 256 }, (_, byte) => srgbToLinearChannel(byte / 255));
function luminance(r: number, g: number, b: number): number { return 0.2126 * linear[r]! + 0.7152 * linear[g]! + 0.0722 * linear[b]!; }

/** Only logo-sized buffers are evaluated; final rendering uses markPhoto's identical byte rule. */
function measure(source: Raster, logo: Raster, placement: Box, opacity: number, options: VisibilityOptions, identity: ArtworkIdentity): CandidateScore {
  const ratios = new Float64Array(logo.width * logo.height);
  let covered = 0, changed = 0;
  for (let y = 0; y < logo.height; y++) for (let x = 0; x < logo.width; x++) {
    const li = (y * logo.width + x) * 4, alpha = logo.data[li + 3]!;
    if (!alpha) continue;
    covered++;
    const si = ((placement.y + y) * source.width + placement.x + x) * 4;
    const a = alpha / 255 * (opacity / 100);
    const r = compositeByte(source.data[si]!, logo.data[li]!, a);
    const g = compositeByte(source.data[si + 1]!, logo.data[li + 1]!, a);
    const b = compositeByte(source.data[si + 2]!, logo.data[li + 2]!, a);
    if (Math.max(Math.abs(r - source.data[si]!), Math.abs(g - source.data[si + 1]!), Math.abs(b - source.data[si + 2]!)) >= VISIBILITY_RULE.channelDelta) changed++;
    if (alpha < CONTRAST_RULE.coreAlphaMinimum) continue;
    const before = luminance(source.data[si]!, source.data[si + 1]!, source.data[si + 2]!);
    const after = luminance(r, g, b);
    ratios[y * logo.width + x] = (Math.max(before, after) + 0.05) / (Math.min(before, after) + 0.05);
  }
  const regions = options.regions.map(({ name, ...rect }): RegionScore => {
    const samples = new Float64Array(rect.width * rect.height);
    let count = 0;
    for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
      const ratio = ratios[y * logo.width + x]!;
      if (ratio) samples[count++] = ratio;
    }
    const sorted = samples.subarray(0, count).sort();
    const p10Ratio = count ? sorted[Math.ceil(count * CONTRAST_RULE.percentile) - 1]! : null;
    return { name, rect, corePixels: count, p10Ratio, passes: count >= CONTRAST_RULE.minimumCorePixels && p10Ratio !== null && p10Ratio >= options.minRatio };
  });
  const supported = regions.every(region => region.corePixels >= CONTRAST_RULE.minimumCorePixels);
  const score = supported ? Math.min(...regions.map(region => region.p10Ratio!)) : null;
  const reason = !supported ? 'insufficient-core-support' : score! < options.minRatio ? 'below-minimum'
    : changed < Math.max(1, Math.ceil(covered * VISIBILITY_RULE.coverageFraction)) ? 'insufficient-visible-change' : null;
  return { ...identity, regions, score, eligible: reason === null, reason, visibleChangedPixels: changed };
}

export function chooseMark(source: Raster, dark: Raster, light: Raster, options: MarkOptions, visibility: VisibilityOptions, identities: [ArtworkIdentity, ArtworkIdentity]): VisibilityEvidence {
  validateArtwork(dark, light, visibility); markOptions(options); raster(source);
  const evidence: VisibilityEvidence = { rule: CONTRAST_RULE, minRatio: visibility.minRatio, placement: null, candidates: [], selectedArtwork: null, reason: '' };
  try {
    for (let i = 3; i < source.data.length; i += 4) if (source.data[i] !== 255) throw new AssetHold('nonopaque-photo');
    evidence.placement = markPlacement(source, dark, options);
  } catch (error) {
    if (!(error instanceof AssetHold)) throw error;
    evidence.reason = error.code; return evidence;
  }
  evidence.candidates = [measure(source, dark, evidence.placement, options.opacity, visibility, identities[0]), measure(source, light, evidence.placement, options.opacity, visibility, identities[1])];
  const eligible = evidence.candidates.filter(candidate => candidate.eligible);
  if (!eligible.length) evidence.reason = evidence.candidates.some(candidate => candidate.reason === 'insufficient-core-support') ? 'insufficient-core-support'
    : evidence.candidates.some(candidate => candidate.reason === 'insufficient-visible-change') ? 'insufficient-visible-change' : 'both-below-minimum';
  else if (eligible.length === 2 && Math.abs(eligible[0]!.score! - eligible[1]!.score!) <= CONTRAST_RULE.tieEpsilon) evidence.reason = 'contrast-tie';
  else {
    const selected = eligible.reduce((best, candidate) => candidate.score! > best.score! ? candidate : best);
    evidence.selectedArtwork = { variant: selected.variant, name: selected.name, sha256: selected.sha256 };
    evidence.reason = 'strongest-eligible-critical-region-score';
  }
  return evidence;
}
