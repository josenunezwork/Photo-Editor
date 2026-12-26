import { FALLBACK_FONT_CATALOG, type FontCatalogEntry } from '@/lib/shell/fontCatalog';
import { buildFontCatalog } from '@/lib/shell/fontCatalogList';
import { getLocalFontSessionSnapshot } from '@/lib/shell/localFontSession';
import { missingFontSubstitute } from '@/lib/text/fontPresence';
import { measureMaskTypographyFeatures } from './analyzeStyle';
import type { FontMatchCandidate, WordStyleReading } from './types';

interface FontSignature {
  readonly serifScore: number;
  readonly weightRatio: number;
  readonly widthRatio: number;
  readonly monoScore: number;
  readonly isHandwriting: boolean;
  readonly isDisplay: boolean;
  /** Hash of rendered glyph pixels so two CSS stacks falling back to the same OS font are deduplicated. */
  readonly visualKey: string;
}

interface CatalogPrior {
  readonly serif: number;
  readonly weight: number;
  readonly width: number;
  readonly mono: number;
  readonly handwriting: number;
  readonly display: number;
  /** Fixed-weight faces (Impact, Arial Black) carry their own boldness regardless of CSS weight. */
  readonly fixedWeight?: number;
}

const BUILTIN_PRIORS: Readonly<Record<string, CatalogPrior>> = {
  'fallback:inter': { serif: 0.05, weight: 0.125, width: 0.62, mono: 0, handwriting: 0, display: 0 },
  'fallback:system-ui': { serif: 0.05, weight: 0.125, width: 0.62, mono: 0, handwriting: 0, display: 0 },
  'fallback:arial': { serif: 0.05, weight: 0.13, width: 0.63, mono: 0, handwriting: 0, display: 0 },
  'fallback:helvetica-neue': { serif: 0.05, weight: 0.125, width: 0.62, mono: 0, handwriting: 0, display: 0 },
  'fallback:verdana': { serif: 0.05, weight: 0.135, width: 0.74, mono: 0, handwriting: 0, display: 0 },
  'fallback:trebuchet': { serif: 0.08, weight: 0.13, width: 0.6, mono: 0, handwriting: 0, display: 0 },
  'fallback:georgia': { serif: 0.88, weight: 0.13, width: 0.66, mono: 0, handwriting: 0, display: 0 },
  'fallback:times': { serif: 0.92, weight: 0.115, width: 0.56, mono: 0, handwriting: 0, display: 0 },
  'fallback:palatino': { serif: 0.86, weight: 0.12, width: 0.65, mono: 0, handwriting: 0, display: 0 },
  'fallback:garamond': { serif: 0.9, weight: 0.105, width: 0.58, mono: 0, handwriting: 0, display: 0 },
  'fallback:jetbrains-mono': { serif: 0.08, weight: 0.12, width: 0.65, mono: 1, handwriting: 0, display: 0 },
  'fallback:system-mono': { serif: 0.08, weight: 0.12, width: 0.66, mono: 1, handwriting: 0, display: 0 },
  'fallback:courier-new': { serif: 0.55, weight: 0.1, width: 0.68, mono: 1, handwriting: 0, display: 0 },
  'fallback:impact': { serif: 0.04, weight: 0.3, width: 0.48, mono: 0, handwriting: 0, display: 1, fixedWeight: 700 },
  'fallback:arial-black': { serif: 0.04, weight: 0.28, width: 0.72, mono: 0, handwriting: 0, display: 1, fixedWeight: 900 },
  'fallback:condensed': { serif: 0.05, weight: 0.125, width: 0.45, mono: 0, handwriting: 0, display: 0.5 },
  'fallback:handwriting': { serif: 0.15, weight: 0.1, width: 0.6, mono: 0, handwriting: 1, display: 0, fixedWeight: 400 },
};

const signatureCache = new Map<string, FontSignature>();

function priorFor(entry: FontCatalogEntry): CatalogPrior {
  const known = BUILTIN_PRIORS[entry.id];
  if (known) return known;
  const name = entry.family.toLowerCase();
  const isCondensed = /\b(condensed|narrow|compressed|compact)\b/.test(name);
  const isWide = /\b(extended|expanded|wide)\b/.test(name);
  const isHeavy = /\b(black|heavy|ultra|impact|poster)\b/.test(name);
  return {
    serif: entry.group === 'serif' ? 0.88 : entry.group === 'monospace' && /courier|typewriter/.test(name) ? 0.55 : 0.06,
    weight: isHeavy ? 0.28 : 0.125,
    width: isCondensed ? 0.45 : isWide ? 0.78 : 0.62,
    mono: entry.group === 'monospace' ? 1 : 0,
    handwriting: entry.group === 'handwriting' ? 1 : 0,
    display: entry.group === 'display' ? 0.8 : 0,
    ...(isHeavy ? { fixedWeight: 900 } : {}),
  };
}

let probeCanvas: HTMLCanvasElement | null = null;
let probeCtx: CanvasRenderingContext2D | null = null;

function getProbeContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!probeCanvas) {
    probeCanvas = document.createElement('canvas');
    probeCanvas.width = 460;
    probeCanvas.height = 96;
    probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
  }
  return probeCtx;
}

/** Measures the actual rendered glyph signature of a candidate font on this device. */
function measureFontSignature(entry: FontCatalogEntry, weight: number, italic: boolean, allCaps: boolean): FontSignature {
  const prior = priorFor(entry);
  const effectiveWeight = prior.fixedWeight ?? weight;
  const cacheKey = `${entry.value}|${effectiveWeight}|${italic ? 1 : 0}|${allCaps ? 1 : 0}`;
  const cached = signatureCache.get(cacheKey);
  if (cached) return cached;

  const ctx = getProbeContext();
  if (!ctx || !probeCanvas) {
    const fallbackSig: FontSignature = {
      serifScore: prior.serif,
      weightRatio: prior.weight * (effectiveWeight >= 700 && !prior.fixedWeight ? 1.45 : effectiveWeight <= 300 ? 0.72 : 1),
      widthRatio: prior.width,
      monoScore: prior.mono,
      isHandwriting: prior.handwriting > 0.5,
      isDisplay: prior.display > 0.5,
      visualKey: entry.id,
    };
    signatureCache.set(cacheKey, fallbackSig);
    return fallbackSig;
  }

  const w = probeCanvas.width;
  const h = probeCanvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = `${italic ? 'italic ' : ''}${effectiveWeight} 54px ${entry.value}`;

  const iWidth = ctx.measureText('iiii').width;
  const mWidth = ctx.measureText('MMMM').width;
  const monoMetric = mWidth > 0 ? Math.max(0, Math.min(1, (iWidth / mWidth - 0.55) / 0.38)) : prior.mono;

  ctx.fillText(allCaps ? 'HNEOGI' : 'HnxOegI', 14, 70);
  const { data } = ctx.getImageData(0, 0, w, h);
  const mask = new Uint8Array(w * h);
  let hash = 2166136261;
  for (let i = 0; i < w * h; i += 1) {
    const a = data[i * 4 + 3]!;
    if (a >= 120) {
      mask[i] = 1;
      hash = Math.imul(hash ^ (i & 0xffff), 16777619);
    }
  }
  const features = measureMaskTypographyFeatures(mask, w, h);
  // Mostly measured pixels on the same case as the photo, with a gentle catalog prior tiebreaker.
  const sig: FontSignature = {
    serifScore: features.glyphCount >= 4 ? features.serifScore * 0.78 + prior.serif * 0.22 : prior.serif,
    weightRatio: features.glyphCount >= 4 ? features.weightRatio : prior.weight,
    widthRatio: features.glyphCount >= 4 ? features.widthRatio : prior.width,
    monoScore: Math.max(monoMetric, prior.mono * 0.85),
    isHandwriting: prior.handwriting > 0.5,
    isDisplay: prior.display > 0.5,
    visualKey: `${hash >>> 0}:${Math.round(iWidth * 10)}:${Math.round(mWidth * 10)}`,
  };
  signatureCache.set(cacheKey, sig);
  return sig;
}

/** Lists all fonts the app already offers (built-ins + any loaded local fonts), skipping symbols and non-Latin scripts. */
export function availableAppFonts(): readonly FontCatalogEntry[] {
  const faces = getLocalFontSessionSnapshot().faces;
  const catalog = faces.length > 0 ? buildFontCatalog(faces, '') : FALLBACK_FONT_CATALOG;
  const out: FontCatalogEntry[] = [];
  const seen = new Set<string>();
  for (const entry of catalog) {
    if (entry.group === 'symbols' || entry.group === 'scripts' || entry.group === 'current') continue;
    if (seen.has(entry.value)) continue;
    if (!entry.availableLocally && entry.source !== 'fallback') {
      try {
        if (missingFontSubstitute(entry.value) !== null) continue;
      } catch {
        continue;
      }
    }
    seen.add(entry.value);
    out.push(entry);
  }
  return out;
}

const MAX_FONT_PROBES = 40;
const FONT_SLICE_BUDGET_MS = 6;

/** Fast metadata-only distance so hundreds of loaded local fonts are pre-filtered before pixel probing. */
function priorDistance(entry: FontCatalogEntry, style: WordStyleReading): number {
  const prior = priorFor(entry);
  const weight = prior.fixedWeight ?? style.fontWeight;
  const estWeight = prior.weight * (weight >= 700 && !prior.fixedWeight ? 1.45 : weight <= 300 ? 0.72 : 1);
  const dSerif = Math.abs(prior.serif - style.serifScore) * 3.0;
  const dWeight = Math.abs(estWeight - style.weightRatio) * 8.0;
  const dWidth = Math.abs(prior.width - style.widthRatio) * 3.5;
  const dMono = Math.abs(prior.mono - style.monoScore) * (style.isMonospace ? 3.2 : 1.6);
  const dHand = style.scriptScore >= 0.45
    ? (prior.handwriting > 0.5 ? 0 : 2.2 * style.scriptScore)
    : (prior.handwriting > 0.5 ? 2.4 : 0);
  const dDisplay = style.weightRatio < 0.21 && prior.display > 0.5 && prior.fixedWeight ? 1.5 : 0;
  return Math.hypot(dSerif, dWeight, dWidth, dMono, dHand, dDisplay);
}

/** Keeps all built-in fallbacks and caps local font pixel-probing to the nearest metadata matches. */
export function selectFontsToProbe(
  style: WordStyleReading,
  candidates: readonly FontCatalogEntry[],
  maxProbes = MAX_FONT_PROBES,
): readonly FontCatalogEntry[] {
  if (candidates.length <= maxProbes) return candidates;
  const fallbacks: FontCatalogEntry[] = [];
  const locals: Array<{ entry: FontCatalogEntry; dist: number }> = [];
  for (const entry of candidates) {
    if (entry.source === 'fallback') {
      fallbacks.push(entry);
    } else {
      locals.push({ entry, dist: priorDistance(entry, style) });
    }
  }
  locals.sort((a, b) => a.dist - b.dist || a.entry.label.localeCompare(b.entry.label));
  const localQuota = Math.max(0, maxProbes - fallbacks.length);
  return [...fallbacks, ...locals.slice(0, localQuota).map((item) => item.entry)];
}

function scoreFontCandidate(
  entry: FontCatalogEntry,
  style: WordStyleReading,
): { readonly candidate: FontMatchCandidate; readonly visualKey: string } {
  const prior = priorFor(entry);
  const weight = prior.fixedWeight ?? style.fontWeight;
  const italic = style.isItalic && !prior.fixedWeight && entry.group !== 'handwriting';
  const sig = measureFontSignature(entry, weight, italic, style.isAllCaps);

  // Weighted feature distance across all measured attributes (concavely curved serif signal separates serif >= 0.34 from sans < 0.12).
  const styleSerifCurve = Math.pow(Math.max(0, Math.min(1, style.serifScore)), 0.72);
  const sigSerifCurve = Math.pow(Math.max(0, Math.min(1, sig.serifScore)), 0.72);
  const dSerif = Math.abs(sigSerifCurve - styleSerifCurve) * 3.3;
  const dWeight = Math.abs(sig.weightRatio - style.weightRatio) * 10.5;
  const dWidth = Math.abs(sig.widthRatio - style.widthRatio) * 4.2;
  const dMono = Math.abs(sig.monoScore - style.monoScore) * (style.isMonospace ? 3.2 : 1.6);
  const dHand = style.scriptScore >= 0.45
    ? (sig.isHandwriting ? 0 : 2.2 * style.scriptScore)
    : (sig.isHandwriting ? 2.4 : 0);
  // Heavy display fonts shouldn't crowd out clean sans/serifs on normal body text.
  const dDisplay = style.weightRatio < 0.21 && sig.isDisplay && prior.fixedWeight ? 1.5 : 0;

  const distance = Math.hypot(dSerif, dWeight, dWidth, dMono, dHand, dDisplay);
  return {
    visualKey: sig.visualKey,
    candidate: {
      id: entry.id,
      family: entry.family,
      label: entry.label,
      value: entry.value,
      group: entry.group,
      fontWeight: weight,
      fontStretch: style.fontStretch,
      italic,
      distance,
    },
  };
}

function pickDistinctTopFonts(
  scored: Array<{ readonly candidate: FontMatchCandidate; readonly visualKey: string }>,
  limit: number,
): FontMatchCandidate[] {
  scored.sort((a, b) => a.candidate.distance - b.candidate.distance || a.candidate.label.localeCompare(b.candidate.label));
  // Deduplicate entries that fall back to the exact same rendered face on this device so all choices differ visibly.
  const picked: FontMatchCandidate[] = [];
  const usedVisuals = new Set<string>();
  for (const item of scored) {
    if (usedVisuals.has(item.visualKey)) continue;
    usedVisuals.add(item.visualKey);
    picked.push(item.candidate);
    if (picked.length >= limit) break;
  }
  return picked;
}

/**
 * Ranks the fonts the app offers against the measured properties of the old words
 * (stroke weight, serifs, width, monospace, handwriting) and returns the `limit` nearest distinct fonts.
 */
export function rankNearestFonts(
  style: WordStyleReading,
  candidates: readonly FontCatalogEntry[] = availableAppFonts(),
  limit = 4,
): FontMatchCandidate[] {
  const pool = selectFontsToProbe(style, candidates);
  const scored = pool.map((entry) => scoreFontCandidate(entry, style));
  return pickDistinctTopFonts(scored, limit);
}

/**
 * Non-blocking sibling of `rankNearestFonts`: pre-filters large local font catalogs and yields
 * between short main-thread slices so probing never freezes a 24 MP edit session.
 */
export async function rankNearestFontsAsync(
  style: WordStyleReading,
  signal?: AbortSignal,
  candidates: readonly FontCatalogEntry[] = availableAppFonts(),
  limit = 4,
): Promise<FontMatchCandidate[]> {
  if (signal?.aborted) return [];
  const pool = selectFontsToProbe(style, candidates);
  const scored: Array<{ readonly candidate: FontMatchCandidate; readonly visualKey: string }> = [];
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let sliceStart = now();

  for (let i = 0; i < pool.length; i += 1) {
    if (signal?.aborted) return [];
    scored.push(scoreFontCandidate(pool[i]!, style));
    if (i + 1 < pool.length && now() - sliceStart >= FONT_SLICE_BUDGET_MS) {
      await new Promise<void>((resolve) => {
        globalThis.setTimeout(resolve, 0);
      });
      if (signal?.aborted) return [];
      sliceStart = now();
    }
  }
  return pickDistinctTopFonts(scored, limit);
}
