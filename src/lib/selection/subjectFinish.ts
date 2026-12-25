import { convexHull } from '@/lib/vector/vectorPaintHull';

import { findSubjectAcrossSurfaces } from './subjectAcrossSurfaces';
import { findSubjectByOutline, joinOutlined } from './subjectByOutline';
import { completePerson } from './subjectPerson';
import { clearSubjectOpenings, findSubjectOpenings } from './subjectOpenings';
import { fitSubjectOutline } from './subjectOutline';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

export interface FoundSubject {
  /** 0 to 255 at the photo's size. */
  readonly alpha: Uint8Array;
  /** The finder's own doubt about it. */
  readonly unsure: boolean;
  /** Found by contrast alone, the last resort, whose outline may run through the product. */
  readonly byContrast?: boolean;
  /** A face was seen in it. It comes here only when the finder is not sure. */
  readonly person?: boolean;
}

export interface SubjectFinishPorts {
  /** The photo as shown, no longer than about 1500 pixels, and at its own size. */
  preview(): Promise<Photo | null>;
  full(): Promise<Photo | null>;
  /** Fits an answer at the preview's size to the photo at its own size. */
  refine(seed: Uint8Array, grid: { readonly width: number; readonly height: number }): Promise<Uint8Array | null>;
}

/** How well a product across surfaces must be told from them, and lie on the photo's edges, to need no second look. */
const SURE_EXPLAINED = 0.98, SURE_ON_EDGE = 0.97;
/** Colour change that counts as an edge where product and backdrop are nearly the same. */
const FAINT_EDGE = 4;
/** Share of a product found by its outline that an earlier answer must lack to be replaced, and most of it that may lie outside. */
const OUTLINE_ADDS = 0.06, OUTLINE_DROPS = 0.12;
/** The same for an answer the finder is sure of: only a white plate with little more than its rim found gives way. */
const SURE_ADDS = 0.2, SURE_DROPS = 0.03;
/** How much of the new outline a sure answer must span to give way, and to be doubted: a rim spans its plate, a mug never the board it stands on. */
const SURE_SPANS = 0.9, DOUBT_SPANS = 0.8;

/** Most of either side of the photo that the line where a wall meets a table takes, and most of the product that may be missing when such a line is dropped. */
const LINE = 0.03, LINE_LACKS = 0.02;

/** Whether `mask` runs off both sides of the photo as a thin line, and not off its top or foot: the line where a wall meets a table. */
function holdsTableLine(mask: Uint8Array, width: number, height: number): boolean {
  for (let x = 0; x < width; x += 1) if (mask[x]! >= 128 || mask[(height - 1) * width + x]! >= 128) return false;
  // Thin a good way in as well: a product's own foot near the side is not.
  for (const share of [0.01, 0.02, 0.03, 0.04, 0.05, 0.06]) for (const x of [Math.round(width * share), width - 1 - Math.round(width * share)]) {
    let on = 0;
    for (let y = 0; y < height; y += 1) if (mask[y * width + x]! >= 128) on += 1;
    if (!on || on > height * LINE) return false;
  }
  return true;
}

/** The share of the product in `seed` that lies within the convex hull of what `old` has of it. */
function spanned(old: Uint8Array, seed: Uint8Array, w: number, h: number): number {
  const ends: { x: number; y: number }[] = [];
  for (let y = 0; y < h; y += 1) {
    let first = -1, last = -1;
    for (let x = 0; x < w; x += 1) if (old[y * w + x] && seed[y * w + x]) { if (first < 0) first = x; last = x; }
    if (first >= 0) ends.push({ x: first, y }, { x: last + 1, y }, { x: first, y: y + 1 }, { x: last + 1, y: y + 1 });
  }
  const hull = convexHull(ends);
  let area = 0, within = 0;
  for (let y = 0; y < h; y += 1) {
    let from = Infinity, to = -Infinity;
    hull.forEach((a, k) => {
      const b = hull[(k + 1) % hull.length]!, at = y + 0.5;
      if ((a.y <= at) === (b.y <= at)) return;
      const x = a.x + (b.x - a.x) * (at - a.y) / (b.y - a.y);
      from = Math.min(from, x);
      to = Math.max(to, x);
    });
    for (let x = 0; x < w; x += 1) if (seed[y * w + x]) { area += 1; if (x + 0.5 >= from && x + 0.5 <= to) within += 1; }
  }
  return within / Math.max(1, area);
}

/** 'better' when the product in `seed` holds a real piece that `mask` lacks, and nearly all that `mask` has, or `mask` holds a table's line beside it; 'doubt' when that is so but not plain enough to overrule a sure answer. */
function compare(mask: Uint8Array, width: number, height: number, seed: Uint8Array, w: number, h: number, sure: boolean): 'better' | 'doubt' | null {
  let area = 0, missing = 0, extra = 0;
  const old = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const x = i % w, on = mask[Math.floor(((i - x) / w + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]! >= 128;
    old[i] = Number(on);
    if (seed[i]) { area += 1; if (!on) missing += 1; } else if (on) extra += 1;
  }
  if (missing >= area * (sure ? SURE_ADDS : OUTLINE_ADDS) && extra <= area * (sure ? SURE_DROPS : OUTLINE_DROPS) && (!sure || spanned(old, seed, w, h) >= SURE_SPANS)) return 'better';
  if (missing <= area * LINE_LACKS && holdsTableLine(mask, width, height)) return 'better';
  if (missing < area * OUTLINE_ADDS || extra > area * OUTLINE_DROPS || spanned(old, seed, w, h) < DOUBT_SPANS) return null;
  // An opening is no missing piece: only what lacks at the outside counts, where one gets to from the photo's edge.
  const outside = Array.from({ length: w * h }, (_, i) => i).filter(i => !old[i] && (i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1));
  for (const i of outside) old[i] = 1;
  let lacks = 0;
  for (let k = 0; k < outside.length; k += 1) {
    const i = outside[k]!, x = i % w;
    if (seed[i]) lacks += 1;
    for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]] as const) if (inside && !old[j]) { old[j] = 1; outside.push(j); }
  }
  return lacks >= area * OUTLINE_ADDS ? 'doubt' : null;
}

/**
 * The last look at a found subject before a person sees it, for Select Subject and Replace Background alone: Ask, the
 * engine and the batch take the finder's answer as it is, and theirs must not move. Where the finder went by contrast alone or gave
 * up (`found` null), a product in front of a wall and a table is looked for whole; then openings still filled with the old
 * backdrop are cleared. Null when there is still no subject.
 */
export async function finishFoundSubject(
  found: FoundSubject | null, width: number, height: number, { preview, full, refine }: SubjectFinishPorts,
): Promise<FoundSubject | null> {
  const small = await preview();
  if (!small) return found;
  for (let i = 3; i < small.data.length; i += 4) if (small.data[i] !== 255) return found;
  let result = found;
  const atFullSize = async (seed: Uint8Array, w: number, h: number, halfEdge?: number): Promise<Uint8Array | null> => {
    const outlined = fitSubjectOutline(seed, w, h, small, halfEdge);
    return small.width === width && small.height === height ? outlined : refine(outlined, { width: small.width, height: small.height });
  };
  if (found?.person) {
    const person = completePerson(found.alpha, width, height, small);
    const anew = person && await atFullSize(person.seed, person.width, person.height);
    if (person && anew?.length === width * height) {
      // Hair and the rest of the edge stay as the finder drew them.
      const alpha = found.alpha.slice();
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        const how = person.changed[Math.floor((y + 0.5) * person.height / height) * person.width + Math.floor((x + 0.5) * person.width / width)];
        if (how) alpha[y * width + x] = how === 2 ? 255 : anew[y * width + x]!;
      }
      return { alpha, unsure: true };
    }
  }
  if (!found || found.byContrast) {
    const whole = findSubjectAcrossSurfaces(small);
    if (whole && (!found || whole.completes(found.alpha, width, height))) {
      const alpha = await atFullSize(whole.seed, whole.width, whole.height);
      if (alpha?.length === width * height) result = { alpha, unsure: whole.notched || whole.explained < SURE_EXPLAINED || whole.onEdge < SURE_ON_EDGE };
    }
  }
  // White on white: neither colour nor contrast tells the product there, its faint sharp outline does. Always said to be worth a look.
  if (result === found) {
    const outline = findSubjectByOutline(small);
    const than = outline && (found ? compare(found.alpha, width, height, outline.seed, outline.width, outline.height, !found.unsure) : 'better');
    if (found && than === 'doubt') result = { ...found, unsure: true };
    if (outline && than === 'better') {
      const alpha = await atFullSize(outline.seed, outline.width, outline.height, FAINT_EDGE);
      if (alpha?.length === width * height) result = { alpha: found?.byContrast === false && !holdsTableLine(found.alpha, width, height) ? joinOutlined(found.alpha, alpha, width, height) : alpha, unsure: true };
    }
  }
  if (!result || (found?.person && result === found)) return result;
  const { width: w, height: h } = small;
  let mask = result.alpha;
  if (w !== width || h !== height) {
    mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) mask[y * w + x] = result.alpha[Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]!;
  }
  const openings = findSubjectOpenings(mask, small);
  if (!openings.length) return result;
  const photo = w === width && h === height ? small : await full();
  if (photo?.width !== width || photo.height !== height) return result;
  return { alpha: clearSubjectOpenings(result.alpha, photo, openings, w, h), unsure: result.unsure || openings.some(opening => opening.doubtful) };
}
