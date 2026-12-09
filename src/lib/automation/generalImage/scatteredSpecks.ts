import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { dilate } from '@/lib/marketplace/morphology';
import type { RgbaImage } from '@/lib/marketplace/types';
import { labPlanes } from './sources/removalWitnessKernel';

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
const HEAD = '(crumbs?|sawdust|dust(?:\\s+(?:specks?|spots|particles?))?|specks?|flecks?|lint|debris|particles?|grit)';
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
 * than a speck, enclosed by it (or by it and the photo's edge, for a crumb the frame cuts), is surface for the speck
 * search (0/1 in, 0/1 out); protected parts are cut later.
 */
export function fillSpeckSizedSurfaceHoles(surface: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(surface.length);
  for (let i = 0; i < surface.length; i++) outside[i] = surface[i] ? 0 : 1;
  const { labels, components } = labelComponents(outside, width, height, 4);
  const { maxArea } = speckLimits(width, height);
  const small = new Set(components.filter(c => c.pixels <= maxArea).map(c => c.id));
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
 * Sliding min (or max) along straight lines of direction (dx, dy), covering about `r` pixels either side. Every
 * pixel lies on exactly one line: lines start where the previous step would leave the frame.
 */
function lineFilter(
  src: Uint8Array, width: number, height: number, r: number, dx: number, dy: number, max: boolean,
): Uint8Array {
  if (dy === 0) return filter1d(src, width, height, r, true, max);
  if (dx === 0) return filter1d(src, width, height, r, false, max);
  const out = new Uint8Array(src.length);
  const k = Math.max(1, Math.round(r / Math.hypot(dx, dy)));
  const span = 2 * k + 1;
  const longest = Math.max(width, height) + 2 * k + span;
  const index = new Int32Array(longest), g = new Uint8Array(longest), h = new Uint8Array(longest);
  const pad = max ? 0 : 255;
  for (let y0 = 0; y0 < height; y0++) for (let x0 = 0; x0 < width; x0++) {
    const px = x0 - dx, py = y0 - dy;
    if (px >= 0 && px < width && py >= 0 && py < height) continue;
    let length = 0;
    for (let x = x0, y = y0; x >= 0 && x < width && y >= 0 && y < height; x += dx, y += dy) index[length++] = y * width + x;
    const total = length + 2 * k;
    const at = (q: number) => {
      const p = q - k;
      return p < 0 || p >= length ? pad : src[index[p]!]!;
    };
    for (let q = 0; q < total; q++) {
      const v = at(q);
      g[q] = q % span === 0 ? v : max ? Math.max(g[q - 1]!, v) : Math.min(g[q - 1]!, v);
    }
    for (let q = total - 1; q >= 0; q--) {
      const v = at(q);
      h[q] = q % span === span - 1 || q === total - 1 ? v : max ? Math.max(h[q + 1]!, v) : Math.min(h[q + 1]!, v);
    }
    for (let p = 0; p < length; p++) {
      const a = h[p]!, b = g[p + span - 1]!;
      out[index[p]!] = max ? Math.max(a, b) : Math.min(a, b);
    }
  }
  return out;
}

const LINE_DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1],
];

/**
 * Line-suppressed top-hat: the least contrast a blob keeps under a linear closing (dark) or opening (light) in each
 * of eight directions. A speck is filled in from every direction; a grain line or sheen streak longer than the window
 * survives the pass along its own length, so its response is near zero.
 */
function directionalTopHat(luma: Uint8Array, width: number, height: number, r: number, light: boolean): Uint8Array {
  const least = new Uint8Array(luma.length).fill(255);
  for (const [dx, dy] of LINE_DIRECTIONS) {
    const background = light
      ? lineFilter(lineFilter(luma, width, height, r, dx, dy, false), width, height, r, dx, dy, true)
      : lineFilter(lineFilter(luma, width, height, r, dx, dy, true), width, height, r, dx, dy, false);
    for (let i = 0; i < least.length; i++) {
      const value = light ? luma[i]! - background[i]! : background[i]! - luma[i]!;
      if (value < least[i]!) least[i] = value;
    }
  }
  return least;
}

/** The neighbourhood pass's levels, as a share of the main pass's. */
const NEIGHBOURHOOD_EASE = 0.85;

/** A box of the frame, corners inclusive. */
interface FrameBox { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** The bounding box of a mask's set pixels; null when none is set. */
function maskBox(mask: Uint8Array, width: number, height: number): FrameBox | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let first = -1, last = -1;
    for (let x = 0; x < width; x++) if (mask[row + x]) { if (first < 0) first = x; last = x; }
    if (first < 0) continue;
    if (y < y0) y0 = y;
    y1 = y;
    if (first < x0) x0 = first;
    if (last > x1) x1 = last;
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/**
 * A box grown by `margin` and clipped to the frame. Every filter here is an opening or closing whose windows reach at
 * most `r` either side per stage, so for a pixel of the box its value depends only on pixels within 2r: with a margin
 * of 2r + 2 a filter run on the grown box gives exactly the full-frame value at every pixel of the box.
 */
function grownBox(box: FrameBox, margin: number, width: number, height: number): FrameBox {
  return {
    x0: Math.max(0, box.x0 - margin), y0: Math.max(0, box.y0 - margin),
    x1: Math.min(width - 1, box.x1 + margin), y1: Math.min(height - 1, box.y1 + margin),
  };
}

const isWholeFrame = (box: FrameBox, width: number, height: number) =>
  box.x0 === 0 && box.y0 === 0 && box.x1 === width - 1 && box.y1 === height - 1;

/**
 * A luma response computed over `box` grown by a window margin (`margin`), pasted back into a full-frame plane that is
 * zero elsewhere. Exact inside `box` (see `grownBox`); a box that grows to the whole frame runs on the frame itself.
 */
function responseWithin(
  luma: Uint8Array, width: number, height: number, box: FrameBox | null, margin: number,
  response: (plane: Uint8Array, w: number, h: number) => Uint8Array,
): Uint8Array {
  if (!box) return new Uint8Array(luma.length);
  const { x0, y0, x1, y1 } = grownBox(box, margin, width, height);
  if (isWholeFrame({ x0, y0, x1, y1 }, width, height)) return response(luma, width, height);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const crop = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) crop.set(luma.subarray((y + y0) * width + x0, (y + y0) * width + x0 + w), y * w);
  const part = response(crop, w, h);
  const full = new Uint8Array(luma.length);
  for (let y = 0; y < h; y++) full.set(part.subarray(y * w, (y + 1) * w), (y + y0) * width + x0);
  return full;
}

/** The line-suppressed top-hat over one box of the frame (plus a margin for the windows); zero elsewhere. */
function directionalTopHatWithin(
  luma: Uint8Array, width: number, height: number, r: number, light: boolean, box: FrameBox | null,
): Uint8Array {
  return responseWithin(luma, width, height, box, 2 * r + 2, (plane, w, h) => directionalTopHat(plane, w, h, r, light));
}

/** The grey top-hat (`squareTopHat`) over one box of the frame (plus a margin for the windows); zero elsewhere. */
function squareTopHatWithin(
  luma: Uint8Array, width: number, height: number, r: number, light: boolean, box: FrameBox | null,
): Uint8Array {
  return responseWithin(luma, width, height, box, 2 * r + 2, (plane, w, h) => squareTopHat(plane, w, h, r, light));
}

interface SpeckPass {
  readonly core: Uint8Array;
  readonly count: number;
  readonly coreArea: number;
  readonly contrastSum: number;
  /** Candidate blobs refused as too big or too long: specks merged with a sheen streak or grain land here. */
  readonly merged: Uint8Array;
}

/** The candidate (low) and admission (high) levels of a top-hat response, from its own spread over the surface. */
function surfaceLevels(hat: Uint8Array, allowed: Uint8Array): Readonly<{ low: number; high: number; mid: number }> {
  const samples: number[] = [];
  for (let i = 0; i < hat.length; i += 3) if (allowed[i]) samples.push(hat[i]!);
  const mid = median(samples.slice());
  const mad = median(samples.map(value => Math.abs(value - mid)));
  const sigma = Math.max(1, 1.4826 * mad);
  return { high: Math.max(20, mid + 4 * sigma), low: Math.max(10, mid + 2.5 * sigma), mid };
}

/**
 * Admits the small, roughly round, clearly contrasting blobs of one top-hat response inside `allowed`. `skip` marks
 * pixels an earlier pass already took. A `neighbourhood` read (of a line-suppressed response) admits blobs as flat as
 * foreshortened crumbs on a receding table, and judges each against the suppressed response of its ring, so a sheen
 * streak beside a crumb does not count as a busy ring. A `completes` read may finish a crumb an earlier pass took only
 * part of (the lit rim, not its shadow): a blob is then refused only when most of it is already taken, and taken
 * pixels do not count as its ring.
 */
function admitSpecks(input: {
  readonly hat: Uint8Array; readonly luma: Uint8Array; readonly allowed: Uint8Array; readonly light: boolean;
  readonly width: number; readonly height: number; readonly levels: Readonly<{ low: number; high: number }>;
  readonly skip?: Uint8Array; readonly neighbourhood?: boolean; readonly chroma?: boolean; readonly completes?: boolean;
}): SpeckPass {
  const { hat, luma, allowed, light, width, height, skip, neighbourhood, chroma, completes } = input;
  const { low, high } = input.levels;
  const maxElongation = neighbourhood ? 4 : 3;
  // The main pass compares luma with its ring; the neighbourhood and chroma passes compare their own response.
  const onResponse = neighbourhood || chroma;
  const value = onResponse ? hat : luma;
  const n = width * height;
  const candidate = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (allowed[i] && hat[i]! >= low) candidate[i] = 1;
  const { labels, components } = labelComponents(candidate, width, height, 8);
  const { maxArea, maxDiameter } = speckLimits(width, height);
  const core = new Uint8Array(n), merged = new Uint8Array(n);
  const mark = (target: Uint8Array, id: number, x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] === id) target[i] = 255;
    }
  };
  let count = 0, coreArea = 0, contrastSum = 0;
  for (const component of components) {
    const a = component.pixels;
    const { x: x0, y: y0 } = component.box;
    const x1 = x0 + component.box.width - 1, y1 = y0 + component.box.height - 1;
    const id = component.id;
    if (a < 2) continue;
    if (a > maxArea || component.box.width > maxDiameter * 1.4 || component.box.height > maxDiameter * 1.4) {
      mark(merged, id, x0, y0, x1, y1);
      continue;
    }
    let peak = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sum = 0, touches = false, takenPixels = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      peak = Math.max(peak, hat[i]!);
      sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sum += value[i]!;
      if (skip?.[i]) takenPixels++;
      // A blob cut by a protected part or the surface edge may be the edge of something else. The photo's own edge
      // is not such a cut: a crumb there is judged on the sides the frame keeps.
      if ((x > 0 && !allowed[i - 1]) || (x < width - 1 && !allowed[i + 1])
        || (y > 0 && !allowed[i - width]) || (y < height - 1 && !allowed[i + width])) touches = true;
    }
    const taken = completes ? takenPixels * 2 >= a : takenPixels > 0;
    if (peak < high || touches || taken) continue;
    // Shape: a grain streak is long and thin, a crumb is roughly round.
    const mx = sx / a, my = sy / a;
    const cxx = sxx / a - mx * mx + 1 / 12, cyy = syy / a - my * my + 1 / 12, cxy = sxy / a - mx * my;
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const elongation = Math.sqrt((tr / 2 + disc) / Math.max(1e-6, tr / 2 - disc));
    if (elongation > maxElongation) {
      mark(merged, id, x0, y0, x1, y1);
      continue;
    }
    // Ring: the allowed surface right around the blob must be calm next to the blob's own contrast.
    const ring: number[] = [];
    const pad = 3;
    for (let y = Math.max(0, y0 - pad); y <= Math.min(height - 1, y1 + pad); y++) {
      for (let x = Math.max(0, x0 - pad); x <= Math.min(width - 1, x1 + pad); x++) {
        const i = y * width + x;
        if (labels[i] !== id && allowed[i] && !candidate[i] && !(completes && skip?.[i])) ring.push(value[i]!);
      }
    }
    if (ring.length < 8) continue;
    const ringMean = ring.reduce((acc, v) => acc + v, 0) / ring.length;
    const ringStd = Math.sqrt(ring.reduce((acc, v) => acc + (v - ringMean) ** 2, 0) / ring.length);
    const contrast = light || onResponse ? sum / a - ringMean : ringMean - sum / a;
    if (contrast < Math.max(high * 0.6, 3 * ringStd)) continue;
    mark(core, id, x0, y0, x1, y1);
    count++;
    coreArea += a;
    contrastSum += contrast / Math.max(1, ringStd);
  }
  return { core, count, coreArea, contrastSum, merged };
}

/** Response levels per Lab unit of chroma distance. */
const CHROMA_SCALE = 2;

/**
 * The surface's own colour, block by block: the median a* and b* of the allowed pixels in blocks of `block` pixels
 * (larger than any speck, so specks never move it), read back bilinearly between block centres. `a` and `b` cover
 * `region` only (which holds every allowed pixel), and so does the result; blocks keep their full-frame grid.
 */
function surroundChroma(
  a: Float32Array, b: Float32Array, allowed: Uint8Array, width: number, height: number, block: number, region: FrameBox,
): Readonly<{ a: Float32Array; b: Float32Array }> {
  const cols = Math.max(1, Math.ceil(width / block)), rows = Math.max(1, Math.ceil(height / block));
  const ga = new Float32Array(cols * rows), gb = new Float32Array(cols * rows), known = new Uint8Array(cols * rows);
  const allA: number[] = [], allB: number[] = [];
  const rw = region.x1 - region.x0 + 1, rh = region.y1 - region.y0 + 1;
  // Blocks outside the region hold no allowed pixel; within a block, samples keep their full-frame every-second step.
  const firstStep = (start: number, from: number) => (start >= from ? start : start + Math.ceil((from - start) / 2) * 2);
  for (let gy = Math.floor(region.y0 / block); gy <= Math.min(rows - 1, Math.floor(region.y1 / block)); gy++) {
    for (let gx = Math.floor(region.x0 / block); gx <= Math.min(cols - 1, Math.floor(region.x1 / block)); gx++) {
      const va: number[] = [], vb: number[] = [];
      const yEnd = Math.min(height, (gy + 1) * block, region.y1 + 1), xEnd = Math.min(width, (gx + 1) * block, region.x1 + 1);
      for (let y = firstStep(gy * block, region.y0); y < yEnd; y += 2) {
        for (let x = firstStep(gx * block, region.x0); x < xEnd; x += 2) {
          if (!allowed[y * width + x]) continue;
          const o = (y - region.y0) * rw + (x - region.x0);
          va.push(a[o]!); vb.push(b[o]!);
        }
      }
      if (va.length < 16) continue;
      ga[gy * cols + gx] = median(va);
      gb[gy * cols + gx] = median(vb);
      known[gy * cols + gx] = 1;
      allA.push(ga[gy * cols + gx]!); allB.push(gb[gy * cols + gx]!);
    }
  }
  const fallbackA = median(allA), fallbackB = median(allB);
  for (let g = 0; g < known.length; g++) if (!known[g]) { ga[g] = fallbackA; gb[g] = fallbackB; }
  const outA = new Float32Array(rw * rh), outB = new Float32Array(rw * rh);
  const x0s = new Int32Array(rw), x1s = new Int32Array(rw), txs = new Float32Array(rw);
  for (let c = 0; c < rw; c++) {
    const fx = Math.max(0, Math.min(cols - 1, (c + region.x0 + 0.5) / block - 0.5));
    x0s[c] = Math.floor(fx); x1s[c] = Math.min(cols - 1, x0s[c]! + 1); txs[c] = fx - x0s[c]!;
  }
  for (let ry = 0; ry < rh; ry++) {
    const fy = Math.max(0, Math.min(rows - 1, (ry + region.y0 + 0.5) / block - 0.5));
    const r0 = Math.floor(fy) * cols, r1 = Math.min(rows - 1, Math.floor(fy) + 1) * cols, ty = fy - Math.floor(fy);
    for (let c = 0; c < rw; c++) {
      const x0 = x0s[c]!, x1 = x1s[c]!, tx = txs[c]!, o = ry * rw + c;
      const topA = ga[r0 + x0]! + (ga[r0 + x1]! - ga[r0 + x0]!) * tx, botA = ga[r1 + x0]! + (ga[r1 + x1]! - ga[r1 + x0]!) * tx;
      const topB = gb[r0 + x0]! + (gb[r0 + x1]! - gb[r0 + x0]!) * tx, botB = gb[r1 + x0]! + (gb[r1 + x1]! - gb[r1 + x0]!) * tx;
      outA[o] = topA + (botA - topA) * ty;
      outB[o] = topB + (botB - topB) * ty;
    }
  }
  return { a: outA, b: outB };
}

/**
 * Chroma top-hat: each pixel's Lab (a*, b*) distance from its surface's own colour, less what a square larger than
 * any speck fits under that distance, in CHROMA_SCALE levels per Lab unit. A crumb as bright as its table but browner
 * answers here; a broad colour drift does not, and neither does the gap between two crumbs. Lab work runs only on the
 * box of the allowed pixels plus the opening's margin (exact there, see `grownBox`); the response is zero elsewhere.
 */
function chromaTopHat(source: RgbaImage, allowed: Uint8Array, r: number, box: FrameBox | null): Uint8Array {
  const { width, height } = source;
  const n = width * height;
  if (!box) return new Uint8Array(n);
  const region = grownBox(box, 2 * r + 2, width, height);
  const w = region.x1 - region.x0 + 1, h = region.y1 - region.y0 + 1;
  const whole = isWholeFrame(region, width, height);
  let raster = source;
  if (!whole) {
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      const from = ((y + region.y0) * width + region.x0) * 4;
      data.set(source.data.subarray(from, from + w * 4), y * w * 4);
    }
    raster = { width: w, height: h, data };
  }
  const { a, b } = labPlanes(raster);
  const surround = surroundChroma(a, b, allowed, width, height, Math.max(16, 4 * r), region);
  const distance = new Uint8Array(w * h);
  for (let i = 0; i < distance.length; i++) {
    const da = a[i]! - surround.a[i]!, db = b[i]! - surround.b[i]!;
    distance[i] = Math.min(255, Math.round(Math.sqrt(da * da + db * db) * CHROMA_SCALE));
  }
  const opened = squareFilter(squareFilter(distance, w, h, r, false), w, h, r, true);
  const part = new Uint8Array(w * h);
  for (let i = 0; i < part.length; i++) part[i] = distance[i]! - opened[i]!;
  if (whole) return part;
  const hat = new Uint8Array(n);
  for (let y = 0; y < h; y++) hat.set(part.subarray(y * w, (y + 1) * w), (y + region.y0) * width + region.x0);
  return hat;
}

/** The chroma pass's floor: 12 Lab units admit, 6 make a candidate (JPEG chroma noise stays well under). */
const CHROMA_FLOOR = { low: 6 * CHROMA_SCALE, high: 12 * CHROMA_SCALE } as const;

/** The median grey top-hat, either sign, above which a surface counts as speckled stone for the late passes. */
const SPECKLED_MID = 48;

/** A surface whose own texture answers everywhere is not crumbs. */
function isTexture(pass: SpeckPass, allowedArea: number): boolean {
  return pass.count > 1500 || pass.coreArea > allowedArea * 0.04;
}

/** Grey top-hat: what a square larger than any speck cannot fit under (light) or over (dark). */
function squareTopHat(luma: Uint8Array, width: number, height: number, r: number, light: boolean): Uint8Array {
  const background = light
    ? squareFilter(squareFilter(luma, width, height, r, false), width, height, r, true)
    : squareFilter(squareFilter(luma, width, height, r, true), width, height, r, false);
  const hat = new Uint8Array(luma.length);
  for (let i = 0; i < hat.length; i++) hat[i] = light ? luma[i]! - background[i]! : background[i]! - luma[i]!;
  return hat;
}

/** The paired pass's levels, as a share of each sign's own main-pass levels. */
const PAIR_EASE = 0.3;
/** The two halves' spread (light mean less dark mean), in standard deviations of their ring. */
const PAIR_SPREAD_SIGMA = 3;
/** The least contrast each half keeps against its ring, as the main pass's own floor (`surfaceLevels`). */
const PAIR_FLOOR = 20;

/**
 * Admits a lit rim beside its own shadow: one small compact blob made of a light part and a dark part that touch.
 * Each half alone is too faint for its sign's main pass, so the halves are found on line-suppressed responses (grain
 * lines and bands do not answer them) at PAIR_EASE of each sign's main levels. The pair must be speck-sized and roughly
 * round as a whole; each half's mean must clear its ring by PAIR_FLOOR and by PAIR_EASE of its sign's admission level;
 * and the two halves together must span PAIR_SPREAD_SIGMA of the ring's own spread. A blob with only one sign is left
 * to the single-sign passes. `skip` marks pixels earlier passes took: a pair may complete a crumb whose one half they
 * took, never one they took part of on both sides.
 */
function admitPairs(input: {
  readonly lightHat: Uint8Array; readonly darkHat: Uint8Array; readonly luma: Uint8Array; readonly allowed: Uint8Array;
  readonly width: number; readonly height: number; readonly skip: Uint8Array;
  readonly lightLevels: Readonly<{ low: number; high: number }>; readonly darkLevels: Readonly<{ low: number; high: number }>;
}): SpeckPass {
  const { lightHat, darkHat, luma, allowed, width, height, skip, lightLevels, darkLevels } = input;
  const n = width * height;
  // On a calm surface the eased levels sink into sensor noise; half the contrast floor keeps noise out of the halves.
  const lightLow = Math.max(PAIR_FLOOR / 2, lightLevels.low * PAIR_EASE), darkLow = Math.max(PAIR_FLOOR / 2, darkLevels.low * PAIR_EASE);
  const lightHigh = lightLevels.high * PAIR_EASE, darkHigh = darkLevels.high * PAIR_EASE;
  // 1 light, 2 dark; a pixel answering both takes the sign it clears by the larger share.
  const side = new Uint8Array(n), candidate = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!allowed[i]) continue;
    const l = lightHat[i]! / lightLow, d = darkHat[i]! / darkLow;
    if (l < 1 && d < 1) continue;
    side[i] = l >= d ? 1 : 2;
    candidate[i] = 1;
  }
  const { labels, components } = labelComponents(candidate, width, height, 8);
  const { maxArea, maxDiameter } = speckLimits(width, height);
  const core = new Uint8Array(n), merged = new Uint8Array(n);
  let count = 0, coreArea = 0, contrastSum = 0;
  for (const component of components) {
    const a = component.pixels;
    if (a < 4 || a > maxArea || component.box.width > maxDiameter * 1.4 || component.box.height > maxDiameter * 1.4) continue;
    const { x: x0, y: y0 } = component.box;
    const x1 = x0 + component.box.width - 1, y1 = y0 + component.box.height - 1;
    const id = component.id;
    let lightArea = 0, darkArea = 0, lightSum = 0, darkSum = 0;
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, touches = false, lightTaken = 0, darkTaken = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      if (side[i] === 1) { lightArea++; lightSum += luma[i]!; } else { darkArea++; darkSum += luma[i]!; }
      sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (skip[i]) { if (side[i] === 1) lightTaken++; else darkTaken++; }
      // As in every pass: a cut by a protected part or the surface edge refuses the pair; the photo's edge does not.
      if ((x > 0 && !allowed[i - 1]) || (x < width - 1 && !allowed[i + 1])
        || (y > 0 && !allowed[i - width]) || (y < height - 1 && !allowed[i + width])) touches = true;
    }
    // An earlier pass may have taken one half (the lit rim); the pair then completes the crumb.
    if (touches || (lightTaken && darkTaken) || lightArea < 2 || darkArea < 2) continue;
    const mx = sx / a, my = sy / a;
    const cxx = sxx / a - mx * mx + 1 / 12, cyy = syy / a - my * my + 1 / 12, cxy = sxy / a - mx * my;
    const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    if (Math.sqrt((tr / 2 + disc) / Math.max(1e-6, tr / 2 - disc)) > 3) continue;
    const ring: number[] = [];
    const pad = 3;
    for (let y = Math.max(0, y0 - pad); y <= Math.min(height - 1, y1 + pad); y++) {
      for (let x = Math.max(0, x0 - pad); x <= Math.min(width - 1, x1 + pad); x++) {
        const i = y * width + x;
        if (labels[i] !== id && allowed[i] && !candidate[i] && !skip[i]) ring.push(luma[i]!);
      }
    }
    if (ring.length < 8) continue;
    const ringMean = ring.reduce((acc, v) => acc + v, 0) / ring.length;
    const ringStd = Math.max(1, Math.sqrt(ring.reduce((acc, v) => acc + (v - ringMean) ** 2, 0) / ring.length));
    const lightContrast = lightSum / lightArea - ringMean, darkContrast = ringMean - darkSum / darkArea;
    if (Math.min(lightContrast - Math.max(PAIR_FLOOR, lightHigh), darkContrast - Math.max(PAIR_FLOOR, darkHigh)) < 0) continue;
    if (lightContrast + darkContrast < PAIR_SPREAD_SIGMA * ringStd) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (labels[i] === id) core[i] = 255;
    }
    count++;
    coreArea += a;
    contrastSum += (lightContrast + darkContrast) / ringStd;
  }
  return { core, count, coreArea, contrastSum, merged };
}

/** How often each pass added specks, for tests that prove a pass stayed out of a case. */
export interface ScatteredSpeckTrace { secondSign: number; pairs: number }

/**
 * Finds small compact blobs inside `allowed` (the surface minus protected parts). A blob is admitted when it is
 * small for the frame, roughly round (grain streaks are long), clearly brighter (or darker) than its own ring, and
 * does not touch anything outside `allowed`. Too many blobs, or blobs covering a large share of the surface, mean the
 * surface texture itself answered, and nothing is returned.
 *
 * The main pass looks for the polarity the person named, or the one the surface's overall brightness suggests. On a
 * glare patch its candidates run together with the bright sheen streaks into blobs too big to be specks, and crumbs
 * there read darker or lighter than the patch from one crumb to the next. So, only inside those merged regions, a
 * neighbourhood pass looks again for both signs (or the named one) with a line-suppressed top-hat: streaks of sheen
 * and lines of grain do not answer it, specks do. It only adds blobs the main pass did not take.
 *
 * When the person named no polarity, a chroma pass then looks for blobs whose Lab colour stands out from their
 * surround (a light-brown crumb as bright as a grey table). It too only adds blobs earlier passes did not take, with
 * levels from its own spread over the surface, and is dropped whole when the surface's colour texture answers.
 *
 * Still with no polarity named, two late passes may complete or add specks; neither runs on a speckled surface
 * (granite, terrazzo: SPECKLED_MID). When the surface's brightness picked dark for the main pass, a second main pass
 * looks for light blobs with their own levels (a pale colourless crumb on a pale table), dropped whole when it looks
 * like texture. (The dark second sign is not run: on wood it admits the darkest pores.) Then a paired pass admits a lit
 * rim beside its own shadow whose halves are each too faint for their sign alone.
 */
export function detectScatteredSpecks(input: {
  readonly source: RgbaImage;
  readonly allowed: Uint8Array;
  readonly polarity: 'light' | 'dark' | null;
  readonly plural: boolean;
  /** Counts the specks each late pass added (tests only). */
  readonly trace?: ScatteredSpeckTrace;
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
  // Every response below is read only at allowed pixels, so each runs on the allowed box plus its windows' margin.
  const allowedBox = maskBox(allowed, width, height);
  const hat = squareTopHatWithin(luma, width, height, r, light, allowedBox);
  const mainLevels = surfaceLevels(hat, allowed);
  const main = admitSpecks({ hat, luma, allowed, light, width, height, levels: mainLevels });
  if (isTexture(main, allowedArea)) return { status: 'none', why: main.count < (input.plural ? 2 : 1) ? 'nothing' : 'texture' };
  let core = main.core, count = main.count, contrastSum = main.contrastSum;
  const lineRadius = Math.max(3, Math.ceil(maxDiameter / 4));
  // A main pass that refused no blob has no neighbourhood zone to grow.
  const zone = main.merged.includes(255) ? squareFilter(main.merged, width, height, lineRadius, true) : null;
  const within = new Uint8Array(n);
  let zoneArea = 0, bx0 = width, by0 = height, bx1 = -1, by1 = -1;
  if (zone) for (let i = 0; i < n; i++) {
    if (!allowed[i] || !zone[i]) continue;
    within[i] = 1; zoneArea++;
    const x = i % width, y = (i - x) / width;
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
  }
  if (zoneArea >= 64) {
    // Both signs share the main pass's levels, eased a little because a line-suppressed response is never above the
    // square one. (A square closing's levels are useless here: on a glare patch it answers everywhere.)
    const levels = { low: mainLevels.low * NEIGHBOURHOOD_EASE, high: mainLevels.high * NEIGHBOURHOOD_EASE };
    for (const sign of input.polarity ? [light] : [light, !light]) {
      const least = directionalTopHatWithin(luma, width, height, lineRadius, sign, { x0: bx0, y0: by0, x1: bx1, y1: by1 });
      const pass = admitSpecks({
        hat: least, luma, allowed: within, light: sign, width, height, levels, skip: core, neighbourhood: true,
      });
      if (!pass.count || isTexture(pass, zoneArea)) continue;
      if (core === main.core) core = main.core.slice();
      for (let i = 0; i < n; i++) if (pass.core[i]) core[i] = 255;
      count += pass.count;
      contrastSum += pass.contrastSum;
    }
  }
  if (!input.polarity) {
    const hue = chromaTopHat(source, allowed, r, allowedBox);
    const spread = surfaceLevels(hue, allowed);
    const levels = { low: Math.max(CHROMA_FLOOR.low, spread.low), high: Math.max(CHROMA_FLOOR.high, spread.high) };
    const pass = admitSpecks({ hat: hue, luma, allowed, light, width, height, levels, skip: core, chroma: true });
    if (pass.count && !isTexture(pass, allowedArea)) {
      if (core === main.core) core = main.core.slice();
      for (let i = 0; i < n; i++) if (pass.core[i]) core[i] = 255;
      count += pass.count;
      contrastSum += pass.contrastSum;
    }
    const otherHat = squareTopHatWithin(luma, width, height, r, !light, allowedBox);
    const otherLevels = surfaceLevels(otherHat, allowed);
    // A surface whose typical pixel already stands far from its own local floor is speckled through and through
    // (granite, terrazzo): both late passes stay out of it.
    let texture = Math.max(mainLevels.mid, otherLevels.mid) >= SPECKLED_MID;
    // Pale crumbs on a pale table: the light sign, when the surface's brightness picked dark for the main pass.
    if (!texture && !light) {
      const other = admitSpecks({ hat: otherHat, luma, allowed, light: !light, width, height, levels: otherLevels, skip: core, completes: true });
      texture = isTexture(other, allowedArea);
      if (other.count && !texture) {
        if (core === main.core) core = main.core.slice();
        for (let i = 0; i < n; i++) if (other.core[i]) core[i] = 255;
        count += other.count;
        contrastSum += other.contrastSum;
        if (input.trace) input.trace.secondSign += other.count;
      }
    }
    if (!texture) {
      // Inside the neighbourhood zone (a glare patch) the neighbourhood pass already read both signs; pairs stay out.
      let outside = allowed;
      if (zoneArea) {
        outside = allowed.slice();
        for (let i = 0; i < n; i++) if (within[i]) outside[i] = 0;
      }
      const pairBox = zoneArea ? maskBox(outside, width, height) : allowedBox;
      const pairs = admitPairs({
        lightHat: directionalTopHatWithin(luma, width, height, lineRadius, true, pairBox),
        darkHat: directionalTopHatWithin(luma, width, height, lineRadius, false, pairBox),
        luma, allowed: outside, width, height, skip: core,
        lightLevels: light ? mainLevels : otherLevels, darkLevels: light ? otherLevels : mainLevels,
      });
      if (pairs.count && !isTexture(pairs, allowedArea)) {
        if (core === main.core) core = main.core.slice();
        for (let i = 0; i < n; i++) if (pairs.core[i]) core[i] = 255;
        count += pairs.count;
        contrastSum += pairs.contrastSum;
        if (input.trace) input.trace.pairs += pairs.count;
      }
    }
  }
  if (count < (input.plural ? 2 : 1)) return { status: 'none', why: 'nothing' };
  const halo = Math.max(1, Math.round(longEdge * 0.003));
  const alpha = squareFilter(core, width, height, halo, true);
  for (let i = 0; i < n; i++) if (!allowed[i]) alpha[i] = 0;
  const confidence = Math.min(0.95, Math.max(0.55, 0.5 + contrastSum / count / 40));
  return Object.freeze({ status: 'found', core, alpha, count, confidence });
}

/**
 * Small scattered defects from masks alone, with no noun to route on: the engine's way to ask for crumbs, dust or a
 * missed speck however they were named. `surface` (0/non-0, whole frame when absent) is where to look; speck-sized
 * gaps in it count as surface. `protect` (0/non-0) and a margin around it are never searched or written; `within`
 * (alpha, written where >= 128) bounds the search and every write.
 */
export function findSmallDefects(input: {
  readonly source: RgbaImage;
  readonly surface?: Uint8Array | null;
  readonly protect?: Uint8Array | null;
  readonly within?: Uint8Array | null;
  readonly polarity?: 'light' | 'dark' | null;
  readonly plural?: boolean;
  readonly trace?: ScatteredSpeckTrace;
}): ScatteredSpeckResult {
  const { source } = input;
  const { width, height } = source;
  const n = width * height;
  const allowed = input.surface
    ? fillSpeckSizedSurfaceHoles(Uint8Array.from(input.surface, v => (v ? 1 : 0)), width, height)
    : new Uint8Array(n).fill(1);
  if (input.protect) {
    // Highlights along a protected edge look exactly like specks; keep a margin around every protected part.
    const sites = Uint8Array.from(input.protect, v => (v ? 1 : 0));
    const margin = dilate(sites, width, height, Math.max(2, Math.round(Math.max(width, height) * 0.008)));
    for (let i = 0; i < n; i++) if (margin[i]) allowed[i] = 0;
  }
  if (input.within) for (let i = 0; i < n; i++) if (input.within[i]! < 128) allowed[i] = 0;
  return detectScatteredSpecks({ source, allowed, polarity: input.polarity ?? null, plural: input.plural ?? true, trace: input.trace });
}

/** The cropped responses, for the test that proves each equals its full-frame twin inside its box (tests only). */
export const scatteredSpeckResponsesForTest = {
  maskBox, squareTopHatWithin, directionalTopHatWithin, chromaTopHat,
} as const;
