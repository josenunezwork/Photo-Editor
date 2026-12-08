import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { RgbaImage } from '@/lib/marketplace/types';

/**
 * Many tiny scattered things (crumbs, dust, specks, lint) are not one object a text detector can outline. They are
 * found as small compact local-contrast blobs on the named surface, outside every protected part, and removed
 * together as one union mask of many small components.
 */
export interface ScatteredDefectRoute {
  /** The defect head noun as the person wrote it ("crumbs", "dust"). */
  readonly head: string;
  /** The surface they lie on ("table"), when named. */
  readonly surface: string | null;
  /** Lighter or darker than the surface, when the person said so. */
  readonly polarity: 'light' | 'dark' | null;
  readonly plural: boolean;
}

const QUALIFIER = '(?:the|these|those|all|any|some|of|small|tiny|little|loose|stray|scattered|leftover|visible|fine'
  + '|bread|cookie|cake|toast|biscuit|food|wood|paper|white|light|pale|dark|black|brown|gr[ae]y)';
const HEAD = '(crumbs?|sawdust|dust(?:\\s+(?:specks?|spots?|particles?))?|specks?|flecks?|lint|debris|particles?|grit)';
const SCATTERED_NOUN_RE = new RegExp(
  `^(?:${QUALIFIER}\\s+)*${HEAD}(?:\\s+(?:on|from|off|across|over|in)\\s+(?:the\\s+|this\\s+|that\\s+|my\\s+|a\\s+)?([\\p{L}\\p{N} '-]{1,40}))?$`,
  'iu',
);

/** Routes a find noun naming many tiny scattered things to the speck detector; null for every other noun. */
export function scatteredDefectRoute(noun: string): ScatteredDefectRoute | null {
  const match = SCATTERED_NOUN_RE.exec(noun.trim().replace(/\s+/gu, ' '));
  if (!match) return null;
  const head = match[1]!.toLowerCase();
  const word = head.split(' ')[0]!;
  const qualifiers = noun.slice(0, match.index + noun.toLowerCase().indexOf(word)).toLowerCase();
  const polarity = /\b(?:white|light|pale)\b/u.test(qualifiers) ? 'light'
    : /\b(?:dark|black|brown)\b/u.test(qualifiers) ? 'dark' : null;
  const plural = /s$/u.test(head) || /^(?:dust|sawdust|lint|debris|grit)/u.test(head);
  return Object.freeze({ head: word, surface: match[2]?.trim().toLowerCase() || null, polarity, plural });
}

const KEEP_CLAUSE_RE = /\b(?:keep(?:ing)?|leave|leaving|preserve|protect|don['’]?t\s+touch|do\s+not\s+touch|without\s+touching|except(?:\s+for)?|but\s+not)\s+(.+?)(?=\s+(?:exactly|as\s+(?:it|they)\s+(?:is|are|were)|intact|untouched|unchanged|alone|in\s+place|as\s+is)\b|[.;!?]|$)/giu;
const PRONOUN_RE = /^(?:it|them|this|that|everything|everything\s+else|the\s+rest|all|what)\b/iu;

/** "..., keep the mug, spoon and plate exactly as they are." -> ["mug", "spoon", "plate"]. */
export function protectedNounsFromGoal(goal: string): readonly string[] {
  const nouns: string[] = [];
  for (const clause of goal.matchAll(KEEP_CLAUSE_RE)) {
    const list = clause[1]!.trim();
    if (PRONOUN_RE.test(list)) continue;
    for (const raw of list.split(/\s*(?:,\s*(?:and\s+|or\s+)?|\s+(?:and|or|&)\s+)\s*/iu)) {
      const noun = raw.replace(/^(?:(?:the|a|an|my|its|their|both|all)\s+)+/iu, '').trim();
      if (noun && !PRONOUN_RE.test(noun) && noun.split(' ').length <= 4) nouns.push(noun.toLowerCase());
    }
  }
  return [...new Set(nouns)].slice(0, 6);
}

export type ScatteredSpeckResult =
  | Readonly<{ status: 'found'; core: Uint8Array; alpha: Uint8Array; count: number; confidence: number }>
  | Readonly<{ status: 'none'; why: 'nothing' | 'texture' }>;

/** The largest speck the detector admits, for this frame: about 5% of the long edge across. */
export function speckLimits(width: number, height: number): Readonly<{ maxDiameter: number; maxArea: number }> {
  const maxDiameter = Math.max(5, Math.round(Math.max(width, height) * 0.05));
  return { maxDiameter, maxArea: Math.ceil(Math.PI * (maxDiameter / 2) ** 2 * 1.15) };
}

/**
 * A text detector's surface mask leaves larger crumbs out as objects of their own. A hole in the surface no bigger
 * than a speck, enclosed by it, is surface for the speck search (0/1 in, 0/1 out); protected parts are cut later.
 */
export function fillSpeckSizedSurfaceHoles(surface: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(surface.length);
  for (let i = 0; i < surface.length; i++) outside[i] = surface[i] ? 0 : 1;
  const { labels, components } = labelComponents(outside, width, height, 4);
  const { maxArea } = speckLimits(width, height);
  const small = new Set(components.filter(c => !c.touchesFrame && c.pixels <= maxArea).map(c => c.id));
  const filled = surface.slice();
  if (small.size) for (let i = 0; i < filled.length; i++) if (small.has(labels[i]!)) filled[i] = 1;
  return filled;
}

/** Sliding min (or max) over a window of 2r+1 along rows or columns (van Herk / Gil-Werman, O(1) per pixel). */
function filter1d(src: Uint8Array, width: number, height: number, r: number, horizontal: boolean, max: boolean): Uint8Array {
  const out = new Uint8Array(src.length);
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const step = horizontal ? 1 : width;
  const span = 2 * r + 1;
  const g = new Uint8Array(length + span), h = new Uint8Array(length + span);
  const pick = max ? (a: number, b: number) => (a > b ? a : b) : (a: number, b: number) => (a < b ? a : b);
  const pad = max ? 0 : 255;
  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * width : line;
    const at = (k: number) => {
      const p = k - r;
      return p < 0 || p >= length ? pad : src[base + p * step]!;
    };
    const total = length + 2 * r;
    for (let k = 0; k < total; k++) g[k] = k % span === 0 ? at(k) : pick(g[k - 1]!, at(k));
    for (let k = total - 1; k >= 0; k--) h[k] = k % span === span - 1 || k === total - 1 ? at(k) : pick(h[k + 1]!, at(k));
    for (let p = 0; p < length; p++) out[base + p * step] = pick(h[p]!, g[p + span - 1]!);
  }
  return out;
}

function squareFilter(src: Uint8Array, width: number, height: number, r: number, max: boolean): Uint8Array {
  return filter1d(filter1d(src, width, height, r, true, max), width, height, r, false, max);
}

function median(values: number[]): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

/**
 * Finds small compact blobs of one polarity inside `allowed` (the surface minus protected parts). A blob is admitted
 * when it is small for the frame, roughly round (grain streaks are long), clearly brighter (or darker) than its own
 * ring, and does not touch anything outside `allowed`. Too many blobs, or blobs covering a large share of the
 * surface, mean the surface texture itself answered, and nothing is returned.
 */
export function detectScatteredSpecks(input: {
  readonly source: RgbaImage;
  readonly allowed: Uint8Array;
  readonly polarity: 'light' | 'dark' | null;
  readonly plural: boolean;
}): ScatteredSpeckResult {
  const { source, allowed } = input;
  const { width, height, data } = source;
  const n = width * height;
  const luma = new Uint8Array(n);
  const surfaceLuma: number[] = [];
  let allowedArea = 0;
  for (let i = 0; i < n; i++) {
    luma[i] = Math.round(0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!);
    if (allowed[i]) { allowedArea++; if ((i & 7) === 0) surfaceLuma.push(luma[i]!); }
  }
  if (allowedArea < 64) return { status: 'none', why: 'nothing' };
  const light = input.polarity ? input.polarity === 'light' : median(surfaceLuma) < 150;
  const longEdge = Math.max(width, height);
  const { maxDiameter } = speckLimits(width, height);
  const r = Math.ceil(maxDiameter / 2) + 1;
  // Grey top-hat: what a square larger than any speck cannot fit under (light) or over (dark).
  const background = light
    ? squareFilter(squareFilter(luma, width, height, r, false), width, height, r, true)
    : squareFilter(squareFilter(luma, width, height, r, true), width, height, r, false);
  const hat = new Uint8Array(n);
  const samples: number[] = [];
  for (let i = 0; i < n; i++) {
    hat[i] = light ? luma[i]! - background[i]! : background[i]! - luma[i]!;
    if (allowed[i] && (i % 3) === 0) samples.push(hat[i]!);
  }
  const mid = median(samples.slice());
  const mad = median(samples.map(value => Math.abs(value - mid)));
  const sigma = Math.max(1, 1.4826 * mad);
  const high = Math.max(20, mid + 4 * sigma);
  const low = Math.max(10, mid + 2.5 * sigma);
  const candidate = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (allowed[i] && hat[i]! >= low) candidate[i] = 1;
  const { labels, components } = labelComponents(candidate, width, height, 8);
  const { maxArea } = speckLimits(width, height);
  const core = new Uint8Array(n);
  let count = 0, coreArea = 0, contrastSum = 0;
  for (const component of components) {
    const a = component.pixels;
    const { x: x0, y: y0 } = component.box;
    const x1 = x0 + component.box.width - 1, y1 = y0 + component.box.height - 1;
    const id = component.id;
    if (a < 2 || a > maxArea || component.box.width > maxDiameter * 1.4 || component.box.height > maxDiameter * 1.4) continue;
    let peak = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sum = 0, touches = false;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      peak = Math.max(peak, hat[i]!);
      sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sum += luma[i]!;
      // A blob cut by a protected part or the surface edge may be the edge of something else.
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1
        || !allowed[i - 1] || !allowed[i + 1] || !allowed[i - width] || !allowed[i + width]) touches = true;
    }
    if (peak < high || touches) continue;
    // Shape: a grain streak is long and thin, a crumb is roughly round.
    const mx = sx / a, my = sy / a;
    const cxx = sxx / a - mx * mx + 1 / 12, cyy = syy / a - my * my + 1 / 12, cxy = sxy / a - mx * my;
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const elongation = Math.sqrt((tr / 2 + disc) / Math.max(1e-6, tr / 2 - disc));
    if (elongation > 3) continue;
    // Ring: the allowed surface right around the blob must be calm next to the blob's own contrast.
    const ring: number[] = [];
    const pad = 3;
    for (let y = Math.max(0, y0 - pad); y <= Math.min(height - 1, y1 + pad); y++) {
      for (let x = Math.max(0, x0 - pad); x <= Math.min(width - 1, x1 + pad); x++) {
        const i = y * width + x;
        if (labels[i] !== id && allowed[i] && !candidate[i]) ring.push(luma[i]!);
      }
    }
    if (ring.length < 8) continue;
    const ringMean = ring.reduce((acc, value) => acc + value, 0) / ring.length;
    const ringStd = Math.sqrt(ring.reduce((acc, value) => acc + (value - ringMean) ** 2, 0) / ring.length);
    const contrast = light ? sum / a - ringMean : ringMean - sum / a;
    if (contrast < Math.max(high * 0.6, 3 * ringStd)) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] === id) core[i] = 255;
    }
    count++;
    coreArea += a;
    contrastSum += contrast / Math.max(1, ringStd);
  }
  if (count < (input.plural ? 2 : 1)) return { status: 'none', why: 'nothing' };
  // A surface whose own texture answers everywhere is not crumbs.
  if (count > 1500 || coreArea > allowedArea * 0.04) {
    return { status: 'none', why: 'texture' };
  }
  const halo = Math.max(1, Math.round(longEdge * 0.003));
  const alpha = squareFilter(core, width, height, halo, true);
  for (let i = 0; i < n; i++) if (!allowed[i]) alpha[i] = 0;
  const confidence = Math.min(0.95, Math.max(0.55, 0.5 + contrastSum / count / 40));
  return Object.freeze({ status: 'found', core, alpha, count, confidence });
}
