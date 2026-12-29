import type { HairMap } from './hairMap';
import { fitDarkOutline, outlineLiesInTheDark } from './darkOutline';
import { findSubjectAcrossSurfaces } from './subjectAcrossSurfaces';
import { between } from './betweenCells';
import { findSubjectByHue, productByHue } from './subjectByHue';
import { findSubjectByOutline, joinOutlined, type SubjectByOutline } from './subjectByOutline';
import { completePerson } from './subjectPerson';
import type { ObjectOutline } from './objectMark';
import { openToGround } from './openingsByGround';
import { clearSubjectOpenings, findSubjectOpenings } from './subjectOpenings';
import { settleSubjectEdge, WHOLE } from './subjectEdge';
import { outlinePaleOnPaper } from './paleOnPaper';
import { settlePersonEdge } from './personEdge';
import { settleStrands } from './strandEdge';
import { fitSubjectOutline } from './subjectOutline';
import { outlineWithPieces } from './subjectPieces';
import { lookCloser, lookInRing } from './thingCloser';
import { lookIn, sharperStretches, takeLooks, thingIn, type PhotoPart } from './thingFromCloseLook';
import { closeFinderHoles } from './finderHoles';
import { enhanceClickThing } from './clickThingCandidate';
import { thingUnderClick } from './thingUnderClick';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray; readonly long?: number }

export interface FoundSubject {
  /** 0 to 255 at the photo's size. */
  readonly alpha: Uint8Array;
  /** The finder's own doubt about it. */
  readonly unsure: boolean;
  /** Found by contrast alone, the last resort, whose outline may run through the product. */
  readonly byContrast?: boolean;
  /** A face was seen in it, or something the finder took for one. */
  readonly person?: boolean;
  /** Where the look that saw the face saw hair. */
  readonly hair?: HairMap | null;
  /** Told by an outline that lies on the photo's edges all round, not by colour alone. */
  readonly byEdges?: boolean;
  /** Asked: only a pale product on pale paper is looked for, for Ask. Answered: that is how it was told. */
  readonly onPaper?: boolean;
  /** Produced by the on-device object finder: keep its outline from classical hue/outline overwrites and false doubt. */
  readonly fromObjectFinder?: boolean;
}

export interface SubjectFinishPorts {
  /** The photo as shown, no longer than about 1500 pixels, and at its own size. */
  preview(): Promise<Photo | null>;
  full(): Promise<Photo | null>;
  /** Only a part of the photo at its own size, where that costs less. */
  part?(part: PhotoPart): Promise<Photo | null>;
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

/** An outline is trusted for the edge when it lacks, and has beside it, no more than these shares of itself; else the answer's own is evened out on a grid of this side. */
const AGREE_MISSING = 0.03, AGREE_BESIDE = 0.04, LINE_SIDE = 360;

/** Longest side of the grid the middle of an answer is read on. */
const MIDDLE_SIDE = 200;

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

/** The share of the product in `seed` that `old` holds or has on three or four of its sides: left, right, above, below. */
function spanned(old: Uint8Array, seed: Uint8Array, w: number, h: number): number {
  const held = between(i => old[i]! > 0 && seed[i]! > 0, w, h);
  let area = 0, within = 0;
  for (let i = 0; i < w * h; i += 1) if (seed[i]) {
    area += 1;
    if (old[i] || held(i % w, Math.floor(i / w))) within += 1;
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
 * The last look at a found subject before a person sees it, for Select Subject and Replace Background: the engine and the
 * batch take the finder's answer as it is, and theirs must not move; Ask takes this one only for a thing found by contrast
 * alone, and the outline of a pale product on pale paper (`surelyWhole`). Where the finder went by contrast alone or gave up (`found` null), a product in front of a wall and
 * a table is looked for whole; then openings still filled with the old backdrop are cleared. Null when there is still no
 * subject.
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
  // White on white, told by color and so perhaps torn: closed by the cheapest line. False only where the finder itself says how it found it, which a click on a thing and Ask's second look do not.
  const pale = !found || (!found.person && !found.fromObjectFinder && found.byContrast === false) ? outlinePaleOnPaper(small, found?.alpha ?? null, width, height) : null;
  if (pale) {
    const alpha = await atFullSize(pale.seed, pale.width, pale.height, FAINT_EDGE);
    if (alpha?.length === width * height) result = { alpha, unsure: found?.unsure ?? true };
  }
  if (found?.onPaper) return result === found ? null : { ...result!, onPaper: true };
  // First of all, so that what was taken for a person is seen to be headphones, and fur is not taken along with a jar.
  const hue = result === found ? findSubjectByHue(small) : null, told = hue && (found ? productByHue(hue, found.alpha, width, height, found.person === true) : hue.seed);
  if (hue && told) {
    const inTheDark = outlineLiesInTheDark(told, hue.width, hue.height, small);
    const alpha = inTheDark ? enlarged(fitDarkOutline(told, hue.width, hue.height, small), small.width, small.height, width, height) : await atFullSize(told, hue.width, hue.height, FAINT_EDGE);
    if (alpha?.length === width * height) result = { alpha, unsure: false };
    // The passes below read an edge by levels that shadows do not have.
    if (inTheDark) return result;
  }
  if (found?.person && result === found) {
    if (!found.unsure) return { ...found, alpha: await withHair(found, found.alpha, width, height, small, full) };
    const person = completePerson(found.alpha, width, height, small);
    const anew = person && await atFullSize(person.seed, person.width, person.height);
    let alpha = found.alpha;
    if (person && anew?.length === width * height) {
      // The rest of the edge stays as the finder drew it.
      alpha = alpha.slice();
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        const how = person.changed[Math.floor((y + 0.5) * person.height / height) * person.width + Math.floor((x + 0.5) * person.width / width)];
        if (how) alpha[y * width + x] = how === 2 ? 255 : anew[y * width + x]!;
      }
    }
    // In front of a plain ground the whole outline is read anew: a bitten sleeve comes back, and hair ends in its own strands.
    const photo = width * height <= WHOLE && small.width !== width ? await full() : small, own = photo?.width === width && photo.height === height;
    const read = own ? settlePersonEdge(alpha, photo) : settlePersonEdge(sampled(alpha, width, height, small.width, small.height), small);
    return { ...(read || alpha !== found.alpha ? {} : found), alpha: await withHair(found, !read ? alpha : own ? read : enlarged(read, small.width, small.height, width, height), width, height, small, full), unsure: true };
  }
  if (result === found && (!found || found.byContrast)) {
    const whole = findSubjectAcrossSurfaces(small);
    if (whole && (!found || whole.completes(found.alpha, width, height))) {
      const alpha = await atFullSize(whole.seed, whole.width, whole.height), byEdges = !whole.notched && whole.explained >= SURE_EXPLAINED && whole.onEdge >= SURE_ON_EDGE;
      if (alpha?.length === width * height) result = { alpha, unsure: !byEdges, byEdges };
    }
  }
  // Contrast lets go of every part that has the colour of the ground anywhere: a dog's shaded forehead, for the sand at its
  // feet. The thing round the middle of what was found keeps it. Only one that ends at an edge all round is no guess.
  if (found?.byContrast && result?.unsure) {
    const [x, y] = middleOf(found.alpha, width, height), thing = thingUnderClick(small, x, y);
    if (thing && thing.onEdge >= SURE_ON_EDGE && compare(found.alpha, width, height, thing.seed, thing.width, thing.height, false) === 'better') {
      const alpha = await atFullSize(thing.seed, thing.width, thing.height);
      if (alpha?.length === width * height) result = { alpha, unsure: false, byEdges: true };
    }
  }
  // White on white: neither colour nor contrast tells the product there, its faint sharp outline does. Always said to be worth a look.
  let outline: SubjectByOutline | null = result === found ? null : pale;
  if (result === found && !found?.fromObjectFinder) {
    outline = findSubjectByOutline(small);
    const than = outline && (found ? compare(found.alpha, width, height, outline.seed, outline.width, outline.height, !found.unsure) : 'better');
    if (found && than === 'doubt') result = { ...found, unsure: true };
    const pieces = found && outline && !found.byContrast && than !== 'better' ? outlineWithPieces(found.alpha, width, height, outline, small) : null;
    if (found && outline && pieces) {
      const alpha = await atFullSize(pieces, outline.width, outline.height), across = findSubjectAcrossSurfaces(small);
      // Told a second way as well, the pieces are no guess.
      const sure = across !== null && outlineWithPieces(found.alpha, width, height, across, small) !== null;
      if (alpha?.length === width * height) result = { alpha: joinOutlined(found.alpha, alpha, width, height), unsure: found.unsure || !sure };
    }
    if (outline && than === 'better') {
      const alpha = await atFullSize(outline.seed, outline.width, outline.height, FAINT_EDGE);
      if (alpha?.length === width * height) result = { alpha: found?.byContrast === false && !holdsTableLine(found.alpha, width, height) ? joinOutlined(found.alpha, alpha, width, height) : alpha, unsure: true };
    }
  }
  if (!result || (found?.person && result === found)) return result;
  // Loaded here: a person and a photo without an answer never need it.
  const { withoutShadeDrawnIn, withoutThrownShade } = await import('./thrownShade');
  const shade = withoutThrownShade(result.alpha, width, height, small), alpha = shade?.alpha ?? result.alpha, unsure = result.unsure || shade?.doubtful === true;
  const last = await drawnAnew(alpha, width, height, small, full, outline && holds(outline, result.alpha, alpha, width, height) ? null : outline);
  return last ? { alpha: withoutShadeDrawnIn(last.alpha, alpha, result.alpha, width, height, small), unsure: unsure || last.doubtful, byEdges: result.byEdges } : shade ? { ...result, alpha, unsure } : result;
}

/** Whether an outline was told with most of the shade in it that has gone since: it is no help for the edge then. */
function holds({ height: h, seed, width: w }: SubjectByOutline, was: Uint8Array, now: Uint8Array, width: number, height: number): boolean {
  let gone = 0, within = 0;
  if (was !== now) for (let i = 0; i < seed.length; i += 1) {
    const at = Math.floor((Math.floor(i / w) + 0.5) * height / h) * width + Math.floor((i % w + 0.5) * width / w);
    if (was[at]! >= 128 && now[at]! < 128) { gone += 1; within += Number(seed[i]! > 0); }
  }
  return within * 2 > gone;
}

/** A person's outline with the single hairs that stand out from it. */
async function withHair({ hair }: FoundSubject, alpha: Uint8Array, width: number, height: number, small: Photo, full: SubjectFinishPorts['full']): Promise<Uint8Array> {
  const photo = small.width === width && small.height === height ? small : await full();
  return photo?.width === width && photo.height === height ? (await import('./softStrands')).keepStrands(alpha, photo, hair) : alpha;
}

/** An answer with the old backdrop out of its openings and its edge drawn from the photo at its own size; null where that cannot be read. */
async function drawnAnew(from: Uint8Array, width: number, height: number, small: Photo, full: SubjectFinishPorts['full'], outline: SubjectByOutline | null): Promise<{ readonly alpha: Uint8Array; readonly doubtful: boolean } | null> {
  const { width: w, height: h } = small, sameSize = w === width && h === height;
  const openings = findSubjectOpenings(sameSize ? from : sampled(from, width, height, w, h), small);
  const photo = sameSize ? small : await full();
  if (photo?.width !== width || photo.height !== height) return null;
  const alpha = openings.length ? clearSubjectOpenings(from, photo, openings, w, h) : from;
  return { alpha: await settleStrands(settled(alpha, photo, small, outline), photo), doubtful: openings.some(opening => opening.doubtful) };
}

/** A thing and what it stands on, cut out at the photo's size, 0 to 255. */
export interface ThingCutOut {
  readonly thing: Uint8Array;
  readonly larger: Uint8Array | null;
  /** Background openings cleared from `thing`, at the click finder's grid size, so mending does not fill them back in. */
  readonly holes?: { readonly width: number; readonly height: number; readonly data: Uint8Array } | null;
  /** The finder's draft at the preview's size, for the join that follows. */
  readonly drawn?: ObjectOutline;
  /** Color and edge tell something much larger that holds `thing`: the finder may know only a part, one cushion of a sofa. */
  readonly inLarger?: boolean;
  /** True when a wider enclosing reading exists (even when `withLarger` was false so click 1 skipped refining it). */
  readonly hasLarger?: boolean;
}

/** How many times the joined thing the one by color and edge must be, and how much of it that must hold, for it to be perhaps only a part. */
const MUCH_LARGER = 1.2, HOLDS = 0.9;

/** The thing under a click at `x`, `y` (0 to 1) at the photo's own size, its edge drawn as that of a found subject is; what it stands on only where that is asked for (`withLarger`). */
export async function cutThingUnderClick(x: number, y: number, withLarger: boolean, width: number, height: number, ports: SubjectFinishPorts): Promise<ThingCutOut | null> {
  const small = await ports.preview(), raw = small && thingUnderClick(small, x, y);
  const found = small ? enhanceClickThing(small, x, y, raw) : null;
  if (!small || !found) return null;
  const cut = async (seed: Uint8Array): Promise<Uint8Array | null> => {
    const isSeed = seed === found.seed;
    if (isSeed && found.keepSeed && found.faintEdge && outlineLiesInTheDark(seed, found.width, found.height, small)) {
      return enlarged(fitDarkOutline(seed, found.width, found.height, small), small.width, small.height, width, height);
    }
    const closer = isSeed && !found.keepSeed ? lookCloser(small, found, x, y) : null;
    const outlined = closer ?? fitSubjectOutline(seed, found.width, found.height, small, found.faintEdge ? FAINT_EDGE : undefined);
    const trustedOutline: SubjectByOutline | null = isSeed && found.keepSeed && found.faintEdge
      ? { width: found.width, height: found.height, seed: found.seed, onEdge: found.onEdge } : null;
    const { withoutShadeDrawnIn, withoutThrownShade } = await import('./thrownShade');
    // On >6 MP photos, keep full-resolution edge settling, thrown-shade removal, openings, and strands,
    // reading only the tight bounding crop via `ports.part()` (as `joinLooks` does) instead of all 24 MP.
    if (width * height > WHOLE && (small.width !== width || small.height !== height) && ports.part) {
      const alphaSmall = (isSeed && withoutThrownShade(outlined, small.width, small.height, small)?.alpha) || outlined;
      const useOutline = trustedOutline && holds(trustedOutline, outlined, alphaSmall, small.width, small.height) ? null : trustedOutline;
      const { line, trusted } = outlineLine(alphaSmall, small.width, small.height, small, useOutline);
      const mended = settleSubjectEdge(alphaSmall, small, line, trusted);
      const { width: w, height: h } = small, room = Math.ceil(Math.max(w, h) * ROOM);
      let left = w, right = -1, top = h, bottom = -1;
      for (let i = 0; i < mended.length; i += 1) if (mended[i]! >= 128 || alphaSmall[i]! >= 128) {
        const gx = i % w, gy = (i - gx) / w;
        if (gx < left) left = gx; if (gx > right) right = gx; if (gy < top) top = gy; bottom = gy;
      }
      if (right < 0) return null;
      const near: PhotoPart = { x: Math.max(0, left - room), y: Math.max(0, top - room), w: Math.min(w, right + 1 + room) - Math.max(0, left - room), h: Math.min(h, bottom + 1 + room) - Math.max(0, top - room) };
      const px = Math.round(near.x * width / w), py = Math.round(near.y * height / h);
      const part: PhotoPart = { x: px, y: py, w: Math.round((near.x + near.w) * width / w) - px, h: Math.round((near.y + near.h) * height / h) - py };
      const read = await ports.part(part) ?? await ports.full().then(photo => photo && partOf(photo, part));
      if (read?.width === part.w && read.height === part.h) {
        const photoPart: Photo = { ...read, long: Math.max(width, height) };
        const lineData = new Uint8Array(near.w * near.h);
        for (let row = 0; row < near.h; row += 1) lineData.set(line.data.subarray((near.y + row) * w + near.x, (near.y + row) * w + near.x + near.w), row * near.w);
        const linePart = { width: near.w, height: near.h, data: lineData };
        const region = lookIn({ alpha: mended, width: w, height: h }, part, width, height);
        const openings = findSubjectOpenings(alphaSmall, small)
          .filter(({ box }) => box.x0 >= near.x && box.y0 >= near.y && box.x1 < near.x + near.w && box.y1 < near.y + near.h)
          .map(({ box, cells, ...rest }) => ({ ...rest, box: { x0: box.x0 - near.x, x1: box.x1 - near.x, y0: box.y0 - near.y, y1: box.y1 - near.y }, cells: cells.map(i => (Math.floor(i / w) - near.y) * near.w + i % w - near.x) }));
        const open = openings.length ? clearSubjectOpenings(region, photoPart, openings, near.w, near.h) : region;
        const settledPart = await settleStrands(settleSubjectEdge(open, photoPart, linePart, false, true), photoPart);
        const out = new Uint8Array(width * height);
        for (let row = 0; row < part.h; row += 1) out.set(settledPart.subarray(row * part.w, (row + 1) * part.w), (row + py) * width + px);
        const smallOut = sampled(out, width, height, w, h);
        const checked = withoutShadeDrawnIn(smallOut, alphaSmall, outlined, w, h, small);
        if (checked !== smallOut) {
          for (let y0 = 0; y0 < part.h; y0 += 1) {
            const sy = Math.min(h - 1, Math.floor((py + y0 + 0.5) * h / height)) * w, dst = (py + y0) * width + px;
            for (let x0 = 0; x0 < part.w; x0 += 1) {
              const s = sy + Math.min(w - 1, Math.floor((px + x0 + 0.5) * w / width));
              if (checked[s]! < smallOut[s]!) out[dst + x0] = Math.min(out[dst + x0]!, checked[s]!);
            }
          }
        }
        return out;
      }
    }
    // The closer look has its line where the thing ends; fitted once more it goes to the nearest strong edge, which may be one inside the thing.
    const drawn = small.width === width && small.height === height ? outlined : closer ? enlarged(closer, small.width, small.height, width, height) : await ports.refine(outlined, { width: small.width, height: small.height });
    // Not `finishFoundSubject`: that looks for the photo's one product, and the click has named the thing.
    if (drawn?.length !== width * height) return null;
    const alpha = (isSeed && withoutThrownShade(drawn, width, height, small)?.alpha) || drawn;
    const last = await drawnAnew(alpha, width, height, small, ports.full, trustedOutline && holds(trustedOutline, drawn, alpha, width, height) ? null : trustedOutline);
    return last ? withoutShadeDrawnIn(last.alpha, alpha, drawn, width, height, small) : alpha;
  };
  const thing = await cut(found.seed);
  return thing && {
    thing,
    larger: withLarger && found.larger ? await cut(found.larger) : null,
    holes: found.holes ? { width: found.width, height: found.height, data: found.holes } : null,
    hasLarger: Boolean(found.larger),
  };
}

/** Room round a thing in the part of the photo its edge is drawn from, as a share of the photo's longer side. */
const ROOM = 0.05;

/**
 * One thing of the looks at it, at the photo's own size: by the finder from close by (`close`), by the finder's first
 * answer (`marked`), and by color and edge (`own`). The finder's two are held against each other in the small photo, and
 * the edge is drawn once, in the part of the photo round the thing. `own` tells only whether the thing is part of
 * something larger: let add to it, it brings what lies beside the thing. `isDrawn`: the edge is drawn already, and `own`,
 * then the photo's subject, gives the thing what it lacks.
 */
export async function joinLooks(own: ObjectOutline | null, marked: ObjectOutline, close: ObjectOutline, width: number, height: number, small: Photo, ports: Pick<SubjectFinishPorts, 'full' | 'part'>, isDrawn = false): Promise<ThingCutOut | null> {
  const adds = isDrawn ? own : null, taken = takeLooks(close, marked, adds, small), { height: h, width: w } = small, long = Math.max(width, height), room = Math.ceil(Math.max(w, h) * ROOM);
  let left = w, right = -1, top = h, bottom = -1, area = 0, round = 0, both = 0;
  taken.on.forEach((on, i) => {
    const there = own && own.alpha[Math.floor((Math.floor(i / w) + 0.5) * own.height / h) * own.width + Math.floor((i % w + 0.5) * own.width / w)]! >= 128;
    if (there) { round += 1; both += on; }
    if (on) { area += 1; left = Math.min(left, i % w); right = Math.max(right, i % w); top = Math.min(top, Math.floor(i / w)); bottom = Math.floor(i / w); }
  });
  if (!area) return null;
  // The part as it lies in the small photo, and the same one at the photo's own size.
  const near: PhotoPart = { x: Math.max(0, left - room), y: Math.max(0, top - room), w: Math.min(w, right + 1 + room) - Math.max(0, left - room), h: Math.min(h, bottom + 1 + room) - Math.max(0, top - room) };
  const x = Math.round(near.x * width / w), y = Math.round(near.y * height / h), part: PhotoPart = { x, y, w: Math.round((near.x + near.w) * width / w) - x, h: Math.round((near.y + near.h) * height / h) - y };
  let thing = thingIn(part, taken, small, close, marked, adds, width, height);
  if (!isDrawn) {
    const read = await ports.part?.(part) ?? await ports.full().then(photo => photo && partOf(photo, part));
    if (read?.width === part.w && read.height === part.h) {
      const photo: Photo = { ...read, long }, look: Photo = { ...partOf(small, near), long: Math.max(w, h) };
      thing = openToGround(thing, photo, taken.on, small, near);
      const openings = findSubjectOpenings(taken.on.map(v => v * 255), small).map(({ box, cells, ...rest }) => ({ ...rest,
        box: { x0: box.x0 - near.x, x1: box.x1 - near.x, y0: box.y0 - near.y, y1: box.y1 - near.y }, cells: cells.map(i => (Math.floor(i / w) - near.y) * near.w + i % w - near.x) }));
      const open = openings.length ? clearSubjectOpenings(thing, photo, openings, near.w, near.h) : thing;
      thing = sharperStretches(thing, await settleStrands(settleSubjectEdge(open, photo, lineOf(open, photo, look), false, true), photo), photo);
    }
  }
  const out = new Uint8Array(width * height);
  for (let row = 0; row < part.h; row += 1) out.set(thing.subarray(row * part.w, (row + 1) * part.w), (row + y) * width + x);
  return { thing: out, larger: null, inLarger: round >= area * MUCH_LARGER && both >= area * HOLDS };
}

function partOf({ data, width }: Photo, { h, w, x, y }: PhotoPart): Photo {
  const out = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) out.set(data.subarray(((row + y) * width + x) * 4, ((row + y) * width + x + w) * 4), row * w * 4);
  return { width: w, height: h, data: out };
}

/** A thing as a finder outlined it on a coarse grid of its own, at the preview's size, its edge drawn as that of a clicked thing is. */
async function drawOutlined(outline: ObjectOutline, small: Photo): Promise<Uint8Array> {
  const { height, width } = small, alpha = enlarged(closeFinderHoles(outline, small).alpha, outline.width, outline.height, width, height);
  return (await drawnAnew(alpha, width, height, small, () => Promise.resolve(small), null))?.alpha ?? alpha;
}

/** That thing at the photo's own size, with an edge no finer than the preview's: there in a fraction of the time, for the wait. */
export async function draftOutlined(outline: ObjectOutline, width: number, height: number, { preview }: Pick<SubjectFinishPorts, 'preview'>): Promise<ThingCutOut | null> {
  const small = await preview();
  if (!small) return null;
  const drawn = await drawOutlined(outline, small);
  return { thing: small.width === width && small.height === height ? drawn : enlarged(drawn, small.width, small.height, width, height), larger: null, drawn: { alpha: drawn, width: small.width, height: small.height } };
}

/** The thing a ring was drawn round, at the photo's own size, its edge drawn as that of a clicked thing is. `ring` is 1 inside, at the size of the preview. */
export async function cutThingInRing(ring: Uint8Array, width: number, height: number, ports: SubjectFinishPorts): Promise<ThingCutOut | null> {
  const small = await ports.preview(), found = small && ring.length === small.width * small.height ? lookInRing(small, ring) : null;
  if (!small || !found) return null;
  const alpha = small.width === width && small.height === height ? found : enlarged(found, small.width, small.height, width, height);
  return { thing: (await drawnAnew(alpha, width, height, small, ports.full, null))?.alpha ?? alpha, larger: null };
}

/** The place in `mask` that lies deepest inside it, from 0 to 1. */
function middleOf(mask: Uint8Array, width: number, height: number): readonly [number, number] {
  const scale = Math.min(1, MIDDLE_SIDE / Math.max(width, height)), w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const inside = sampled(mask, width, height, w, h), depth = new Uint16Array(w * h);
  // Steps to the nearest place outside: counted from the top left, then from the foot on the right.
  for (let i = 0; i < w * h; i += 1) depth[i] = inside[i]! < 128 || i < w || i % w === 0 ? 0 : 1 + Math.min(depth[i - 1]!, depth[i - w]!);
  let at = 0;
  for (let i = w * h - 1; i >= 0; i -= 1) {
    if (depth[i]) depth[i] = i >= w * (h - 1) || i % w === w - 1 ? 0 : Math.min(depth[i]!, 1 + depth[i + 1]!, 1 + depth[i + w]!);
    if (depth[i]! > depth[at]!) at = i;
  }
  return [(at % w + 0.5) / w, (Math.floor(at / w) + 0.5) / h];
}

/** `mask` read at the middle of each cell of a grid of `w` by `h`. */
function sampled(mask: Uint8Array, width: number, height: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) out[y * w + x] = mask[Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]!;
  return out;
}

/** `mask` of `w` by `h` at the photo's size. */
const enlarged = (mask: Uint8Array, w: number, h: number, width: number, height: number): Uint8Array => lookIn({ alpha: mask, width: w, height: h }, { x: 0, y: 0, w: width, h: height }, width, height);

/** The outline of an answer itself, evened out and fitted to the small photo. */
function lineOf(alpha: Uint8Array, { height, width }: Photo, small: Photo): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const scale = Math.min(1, LINE_SIDE / (small.long ?? Math.max(width, height))), of = small.long ? small : { width, height }, w = Math.max(1, Math.round(of.width * scale)), h = Math.max(1, Math.round(of.height * scale));
  return { width: small.width, height: small.height, data: fitSubjectOutline(sampled(alpha, width, height, w, h).map(v => v >= 128 ? 255 : 0), w, h, small, FAINT_EDGE) };
}

/** Chooses the trusted outline or the answer's own fitted line on `small`. */
function outlineLine(alpha: Uint8Array, width: number, height: number, small: Photo, outline: SubjectByOutline | null): { readonly line: { readonly width: number; readonly height: number; readonly data: Uint8Array }; readonly trusted: boolean } {
  let area = 0, missing = 0, beside = 0;
  outline?.seed.forEach((inside, i) => {
    const x = i % outline.width, on = alpha[Math.floor(((i - x) / outline.width + 0.5) * height / outline.height) * width + Math.floor((x + 0.5) * width / outline.width)]! >= 128;
    if (inside) area += 1;
    if (inside && !on) missing += 1; else if (!inside && on) beside += 1;
  });
  const trusted = outline !== null && missing <= area * AGREE_MISSING && beside <= area * AGREE_BESIDE;
  const line = trusted ? { width: small.width, height: small.height, data: fitSubjectOutline(outline.seed, outline.width, outline.height, small, FAINT_EDGE) } : lineOf(alpha, { width, height, data: alpha }, small);
  return { line, trusted };
}

/** The edge drawn anew along the outline of the product, or, where that outline tells another story, along the answer's own. */
function settled(alpha: Uint8Array, photo: Photo, small: Photo, outline: SubjectByOutline | null): Uint8Array {
  const { width, height } = photo;
  const { line, trusted } = outlineLine(alpha, width, height, small, outline);
  if (width * height <= WHOLE) return settleSubjectEdge(alpha, photo, line, trusted);
  const mended = settleSubjectEdge(sampled(alpha, width, height, small.width, small.height), small, line, trusted);
  return settleSubjectEdge(enlarged(mended, small.width, small.height, width, height), photo, line, false);
}
