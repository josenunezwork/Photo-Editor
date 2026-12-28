import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { findSpecks, type SpeckFind } from '@/lib/specks/findSpecks';
import { USUAL_SPECK_AMOUNT, leastSpeckScore } from '@/lib/specks/speckAmount';

import { bridgeLines } from './bridgeLines';
import { findDust } from './findDust';
import { findFading } from './findFading';
import { findFolds, mergeWithFolds, scaleFoundLine } from './findFolds';
import { findHairs } from './findHairs';
import { findLines, isDoubtful, lengthOf, LINE, showsScratches, type FoundLine } from './findLines';
import { findPrint, straighten } from './findPrint';
import { findSoftness } from './findSoftness';
import { findStains } from './findStains';
import { findWaterStains } from './findWaterStains';
import { findTorn, mendTorn } from './findTorn';
import { isOnPale, isThing } from './isThing';
import { mendLines } from './mendLines';
import { mendStainRims } from './mendStainRims';
import { mendSpecks } from './mendSpecks';
import { layPatches } from './patches';
import type { OldPhoto, RestoreFault, RestoreFaultId, RestoreImage, RestoreMarks, Stain } from './restoreTypes';

/** Long edge of the picture that lines and colors are looked for in, and of the small pictures the window shows. */
export const LOOK_EDGE = 1600;
const SMALL_EDGE = 1280;
/** Nobody restores a smaller picture. */
const LEAST_EDGE = 96;
/** The share of pixels just like the one beside them: a photo of this size has at most 0.61, a drawing 0.9. */
const DRAWN = 0.8;

/** What tells dust from the odd speck: this many plain ones. A dusty desk has fifteen of its own. */
const PLAIN_SPECK = 0.6;
const DUSTY = { alone: 20, besideDamage: 8, onScratched: 6, perhaps: 12 } as const;
/** Lashes and threads look much like hairs on the print, so only the plainest hairs are cleaned, and more of the light ones from a print that is both dusty and scratched. */
const PLAIN_HAIR = { usual: 0.75, onScratched: 0.6 } as const;

/** Fainter lines that look like scratches count when there are more of them and all are frayed. */
const MANY = { lines: 4, among: 0.65, long: 0.1 } as const;
/**
 * What all lines that may be scratches have over `from` adds up to on a scratched print, a line shorter than `long` counting for its share. A smooth one longer than
 * `wire` says nothing, however plain it is. Of 98 undamaged photos, half of them with a wire drawn in or with hair and grass, the most any has is 0.63.
 */
const TOGETHER = { from: 0.7, long: 0.1, wire: 0.5, least: 0.76 } as const;

/** A deep scratch and one more of any kind, both believed and this long, speak for it as well: on clean photos no frayed line is both deep and believed. */
const DEEP_PAIR = { weighed: 0.6, long: 0.15 } as const;
/** So does one deep scratch alone that is believed without a doubt, and two frayed ones this wide: of 71 undamaged photos none has either. */
const DEEP_ONE = { weighed: 0.9, long: 0.15 } as const;
const WIDE_PAIR = { weighed: 0.75, long: 0.2, halfWidth: 2 } as const;
/** How sure a deep line on a print with scratches is at least. A thing with an edge like a scratch's is less so. */
const DEEP_SURE = 0.3;
/** On a print that is dusty, faded, stained or crooked as well, two are enough: wires are seldom on one, and scratches often. */
const PAIR = { lines: 2, among: 0.8, certainty: 0.2, long: 0.08 } as const;

/** The most faint lines that are offered: what is found beyond them is the pattern of a cloth. */
const MOST_FAINT = 6;
/** The second look on pale ground: how far the light tones are pulled apart, how sure a new line is there and how little of it lies on a known one, and when one takes the place of a known one: it holds that and is so much longer, but not longer than `most`: then it runs on along a thing. */
const PALE = { apart: 6, certainty: 0.4, weighed: 0.95, long: 0.1, known: 0.4, same: 0.8, longer: 1.2, most: 1.5 } as const;
/** From this on a line may be a scratch, whether or not anything else speaks for damage. */
const MAYBE = { like: 0.5, long: 0.08 } as const;
/** What is found but not sure, and would be damage if it were. */
const DAMAGE: readonly RestoreFaultId[] = ['dust', 'lines', 'faintLines', 'stains'];
/** A hair this near to a line is a part of it. */
const NEAR = 8;
/** The rim of dried water is lifted by a gain of blue below this. What needs more is a thing with a color of its own, as syrup is. */
const RIM_BLUE = 1.7;

export interface OldPhotoOptions {
  readonly native: TextureFillNative | null;
  /** Whether a print may be laid straight, which crops the canvas to it. */
  readonly mayStraighten: boolean;
  readonly onProgress?: (share: number) => void;
}

const shrink = ({ width, height, data }: RestoreImage, edge: number): RestoreImage => downsamplePixelBuffer({ width, height, data: data as Uint8Array }, edge);

/** Whether a picture is made of plain areas, white and black aside: those a scanner leaves round a print. */
function isDrawing({ width, height, data }: RestoreImage): boolean {
  let same = 0, all = 0;
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width - 1; x += 1) {
    const at = (y * width + x) * 4, low = Math.min(data[at]!, data[at + 1]!, data[at + 2]!), high = Math.max(data[at]!, data[at + 1]!, data[at + 2]!);
    if (low >= 250 || high <= 5) continue;
    all += 1;
    if (data[at] === data[at + 4] && data[at + 1] === data[at + 5] && data[at + 2] === data[at + 6]) same += 1;
  }
  return same > DRAWN * all;
}

function isOpaque({ data }: RestoreImage): boolean {
  for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return false;
  return true;
}

/** How far a place is from a line. */
const farFrom = ({ points }: FoundLine, x: number, y: number): number => Math.min(...points.map((p, i) => {
  const q = points[i + 1] ?? p, long = (q.x - p.x) ** 2 + (q.y - p.y) ** 2, along = long ? Math.max(0, Math.min(1, ((x - p.x) * (q.x - p.x) + (y - p.y) * (q.y - p.y)) / long)) : 0;
  return Math.hypot(p.x + (q.x - p.x) * along - x, p.y + (q.y - p.y) * along - y);
}));

/** The picture with its light tones pulled apart: on ground nearly as pale as paper a scratch stands out there as it does elsewhere on any. */
function paleApart({ width, height, data }: RestoreImage): RestoreImage {
  const tones = Uint8Array.from({ length: 256 }, (_, value) => Math.round(255 * (value / 255) ** PALE.apart)), apart = new Uint8Array(data);
  for (let at = 0; at < apart.length; at += 4) for (let c = at; c < at + 3; c += 1) apart[c] = tones[data[c]!]!;
  return { width, height, data: apart };
}

/** Whether most of a mark lies on a line and goes with it. One that only touches the line stays when the line is mended, and is cleaned by itself. */
const isOnLine = (find: SpeckFind, line: FoundLine): boolean => {
  const farOf = (x: number, y: number): number => farFrom(line, x, y);
  if (farOf(find.x, find.y) > line.halfWidth * 2 + find.halfWidth) return false;
  let on = 0, all = 0;
  // Every few pixels of a large mark are enough.
  const step = Math.max(1, Math.floor(Math.sqrt(find.mask.length) / 12));
  for (let y = 0; y < find.height; y += step) for (let x = 0; x < find.width; x += step) if (find.mask[y * find.width + x]) { all += 1; if (farOf(find.left + x, find.top + y) <= line.halfWidth * 1.5) on += 1; }
  return on >= all / 2;
};

/** Whether the middle of a mark is one of the pixels cleaned for another. */
const covers = (other: SpeckFind, { x, y }: SpeckFind): boolean => { const u = Math.floor(x) - other.left, v = Math.floor(y) - other.top; return u >= 0 && v >= 0 && u < other.width && v < other.height && other.mask[v * other.width + u] === 1; };

/** Whether a mark is lighter than what lies right around it: a scratch goes down to the paper, and a thin dark line on a scratched print is as often the joint of a floor. */
function isLight({ width, data }: RestoreImage, { left, top, width: w, height: h, mask }: SpeckFind): boolean {
  let on = 0, off = 0, marked = 0;
  for (let i = 0; i < w * h; i += 1) {
    const at = ((top + Math.floor(i / w)) * width + left + (i % w)) * 4, light = data[at]! + data[at + 1]! + data[at + 2]!;
    if (mask[i]) { on += light; marked += 1; } else off += light;
  }
  return on * (w * h - marked) > off * marked;
}

/** Whether the middle of a stain lies on another. */
const isOver = (stain: Stain, other: Stain): boolean => { const x = stain.x + stain.width / 2, y = stain.y + stain.height / 2; return x > other.x && x < other.x + other.width && y > other.y && y < other.y + other.height; };

/** The page after a repair, small, and see-through where it is as before. */
function changedPart(before: RestoreImage, after: RestoreImage): RestoreImage {
  const data = new Uint8Array(after.data);
  for (let at = 0; at < data.length; at += 4) if (data[at] === before.data[at] && data[at + 1] === before.data[at + 1] && data[at + 2] === before.data[at + 2]) data[at + 3] = 0;
  return { ...after, data };
}

/** Looks at a photo once, and makes every repair of its pixels. `photo` is changed in place. */
export function readOldPhoto(photo: RestoreImage, { native, mayStraighten, onProgress = () => undefined }: OldPhotoOptions): OldPhoto {
  const { width, height } = photo, smallPhoto = shrink(photo, SMALL_EDGE), sizes = { photo: { width, height } };
  const nothing: OldPhoto = {
    ...sizes, page: { width, height }, corners: null, straight: null, faults: [], isDoubtful: false, dust: [], lines: [], faintLines: [], torn: [], stains: [], stainRims: [], contrast: null, faded: null, yellowing: null, soft: null,
    small: { photo: smallPhoto, angle: null, dust: null, lines: null, faintLines: null, torn: null, stainRims: null },
  };
  if (Math.min(width, height) < LEAST_EDGE) return nothing;

  const print = mayStraighten && isOpaque(smallPhoto) ? findPrint(photo) : null, straight = print && straighten(photo, print);
  const page: RestoreImage = print && straight ? { width: print.width, height: print.height, data: straight.slice() } : photo;
  onProgress(0.1);
  const look = shrink(page, LOOK_EDGE), up = page.width / look.width;
  if (isDrawing(look)) return nothing;

  const specks = findSpecks(page).finds;
  onProgress(0.2);
  const folds = findFolds(look);
  const all: FoundLine[] = mergeWithFolds(folds, findLines(look, LINE.faint, true));
  const seen = all.filter(({ certainty }) => certainty >= LINE.besideDamage);
  const onPage = (line: FoundLine) => scaleFoundLine(line, up);
  const pageFolds = folds.map(onPage);
  const plain = specks.filter((find) => find.score >= PLAIN_SPECK && !pageFolds.some((fold) => farFrom(fold, find.x, find.y) <= fold.halfWidth * 2.5 + find.halfWidth)).length;
  const believed = all.filter(({ weighed, isFold, isFrayed, points }) => isFrayed && !isFold && weighed >= DEEP_PAIR.weighed && lengthOf(points) >= DEEP_PAIR.long * Math.max(look.width, look.height));
  const isAsLong = ({ points }: FoundLine, long: number): boolean => lengthOf(points) >= long * Math.max(look.width, look.height);
  const speaksScratch = showsScratches(seen.filter(({ isFold }) => !isFold), Math.max(look.width, look.height))
    || (believed.length > 1 && believed.some(({ isDeep }) => isDeep))
    || believed.some((line) => line.isDeep && line.weighed >= DEEP_ONE.weighed && isAsLong(line, DEEP_ONE.long))
    || believed.filter((line) => line.halfWidth >= WIDE_PAIR.halfWidth && line.weighed >= WIDE_PAIR.weighed && isAsLong(line, WIDE_PAIR.long)).length > 1
    || all.some(({ isFold, isPlain }) => !isFold && isPlain)
    || all.filter(({ among, isFrayed, points }) => isFrayed && among >= MANY.among && lengthOf(points) >= MANY.long * Math.max(look.width, look.height)).length >= MANY.lines
    || all.reduce((sum, { weighed, isFold, isFrayed, points }) => { const long = lengthOf(points) / Math.max(look.width, look.height); return sum + (isFold || (!isFrayed && long >= TOGETHER.wire) ? 0 : Math.max(0, weighed - TOGETHER.from) * Math.min(1, long / TOGETHER.long)); }, 0) >= TOGETHER.least;
  const speaks = speaksScratch || showsScratches(seen, Math.max(look.width, look.height)) || all.some(({ isPlain }) => isPlain);
  onProgress(0.35);
  const water = findWaterStains(page), stains: Stain[] = [...water.map(({ far: _, ...stain }) => stain), ...findStains(page).filter((stain) => !water.some((other) => isOver(stain, other)))], faded = findFading(look), hasFaded = Boolean(faded.contrast ?? faded.faded ?? faded.yellowing);
  const soft = findSoftness(page), tornAreas = findTorn(page);
  onProgress(0.4);

  // A warm patch without a rim is as often the light of a lamp: it is lifted only from a print that is damaged as well.
  const hasRing = stains.some(({ extra }) => (extra?.length ?? 0) > 1 && extra!.every(({ gains }) => gains[2] < RIM_BLUE)), others = [print !== null, hasFaded, hasRing].some(Boolean);
  // A fold alone says nothing about dust: concrete grain and raindrops stay what they are unless scratches or other damage also speak.
  const isPlainlyDusty = plain >= DUSTY.alone || (plain >= DUSTY.besideDamage && (others || speaksScratch));
  const isPair = all.filter(({ certainty, among, isFold, points }) => !isFold && certainty >= PAIR.certainty && among >= PAIR.among && lengthOf(points) >= PAIR.long * Math.max(look.width, look.height)).length >= PAIR.lines;
  const isScratched = speaks || ((seen.length > 0 || isPair) && (others || isPlainlyDusty));
  // A fold says nothing about hairs: beside it the joint of a floor stays what it is.
  const hasScratch = (speaksScratch && all.some(({ isFold, isPlain, certainty, among, weighed }) => !isFold && (certainty >= LINE.besideDamage || isPlain || among >= MANY.among || weighed >= LINE.weighed))) || ((others || isPlainlyDusty) && isPair);
  // Where nothing speaks for damage they are shown and offered, not mended. On a damaged print that goes for the unsure ones.
  // One that is known to have scratches has fainter ones as well, and a line that looks unlike them is a cable.
  const isDamagedSoFar = others || isPlainlyDusty || isScratched;
  const foldOnly = folds.length > 0 && !hasScratch && !others && !isPlainlyDusty;
  const isTaken = (line: FoundLine): boolean => (hasScratch && !line.isFold ? line.weighed >= LINE.weighed || (line.among >= LINE.amongShort && lengthOf(line.points) < LINE.short * Math.max(look.width, look.height)) : foldOnly ? Boolean(line.isFold) || line.certainty >= LINE.alone : line.certainty >= LINE.besideDamage && !(isDamagedSoFar && isDoubtful(line))) || (hasScratch && Boolean(line.isDeep) && line.certainty >= DEEP_SURE);
  const usual = all.filter((line) => isTaken(line) && (line.isFold || !isThing(look, line)));
  const partOn = (line: FoundLine, others: readonly FoundLine[]): number => line.points.filter(({ x, y }) => others.some((other) => farFrom(other, x, y) < NEAR)).length / line.points.length;
  const pale = hasScratch ? findLines(paleApart(look), LINE.faint, true).filter((line) => line.isFrayed && !line.isFold && isAsLong(line, PALE.long) && !isThing(look, line)) : [];
  // There a scratch that is known may be followed farther, which needs no more proof. A new one does.
  const longer = pale.filter((line) => usual.some((other) => !other.isFold && lengthOf(line.points) > PALE.longer * lengthOf(other.points) && lengthOf(line.points) < PALE.most * lengthOf(other.points) && partOn(other, [line]) > PALE.same)
    && isOnPale(look, line.points.filter(({ x, y }) => usual.every((other) => farFrom(other, x, y) >= NEAR)), line.halfWidth));
  const isReplaced = (line: FoundLine): boolean => !line.isFold && longer.some((other) => lengthOf(other.points) > PALE.longer * lengthOf(line.points) && partOn(line, [other]) > PALE.same);
  const unknown = pale.filter((line) => partOn(line, usual) < PALE.known), taken = [...usual.filter((line) => !isReplaced(line)), ...longer, ...unknown.filter((line) => line.certainty >= PALE.certainty && line.weighed >= PALE.weighed)];
  // On lively ground and in grain the usual look for specks is shy: a scratched print has a look of its own at them, with its scratches bridged.
  const bridged = hasScratch ? bridgeLines(look, taken) : look, ownDust = hasScratch ? findDust(bridged, up) : [], isDusty = isPlainlyDusty || ownDust.filter(({ score }) => score === 1).length >= DUSTY.onScratched, isDamaged = isDamagedSoFar || isDusty;
  // Its hairs are found by another look, and what is known already is left out.
  const hairs = hasScratch && isDusty ? findHairs(bridged).filter(({ points }) => !taken.some((line) => points.some((p) => line.points.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < NEAR)))) : [], found = [...taken, ...hairs].map(onPage);
  const faint = isScratched ? [...all, ...unknown.filter((line) => line.weighed >= MAYBE.like)].filter((line) => !taken.includes(line) && !isReplaced(line)).sort((a, b) => Math.max(b.certainty, b.among) - Math.max(a.certainty, a.among)).slice(0, MOST_FAINT).map(onPage) : [];
  const cleaned = isDusty || plain >= DUSTY.perhaps
    ? specks.filter((find) => find.score >= (find.kind === 'scratch' ? (isDusty && hasScratch && isLight(page, find) ? PLAIN_HAIR.onScratched : PLAIN_HAIR.usual) : leastSpeckScore(USUAL_SPECK_AMOUNT)) && !found.some((line) => isOnLine(find, line))) : [];
  // What the usual look leaves alone on lively ground is dust as well where the print is known to have it.
  if (isDusty) cleaned.push(...ownDust.filter((find) => !cleaned.some((other) => covers(other, find)) && !found.some((line) => isOnLine(find, line))));
  // Where nothing but the damage speaks for it, colors just off the usual are offered, not changed.
  const colors = hasFaded || !isDamaged ? faded : findFading(look, true);

  const smallEdge = Math.max(1, Math.round((Math.max(page.width, page.height) * smallPhoto.width) / width));
  const smallPage = print ? shrink(page, smallEdge) : smallPhoto;
  const dust = mendSpecks(page, cleaned, native, (share) => onProgress(0.4 + 0.12 * share)), withoutDust = dust.length ? shrink(page, smallEdge) : smallPage;
  const linesEnd = 1 - (faint.length ? 0.1 : 0) - (tornAreas.length ? 0.2 : 0);
  let hasManualFoldHint = false;
  const lines = mendLines(page, found, native, (share) => onProgress(0.52 + (linesEnd - 0.52) * share), () => { hasManualFoldHint = true; }), withoutLines = lines.length ? shrink(page, smallEdge) : withoutDust;
  const faintLines = mendLines(page, faint, native, (share) => onProgress(linesEnd + 0.1 * share)), withoutFaint = faintLines.length ? shrink(page, smallEdge) : withoutLines;
  const torn = mendTorn(page, tornAreas, native, (share) => onProgress(0.8 + 0.2 * share));

  const stainRims = mendStainRims(page, water, native), withoutTorn = torn.length ? shrink(page, smallEdge) : withoutFaint;
  layPatches(page, stainRims);
  const rimsSmall = stainRims.length ? shrink(page, smallEdge) : withoutTorn;

  const faults: RestoreFault[] = [];
  const add = (id: RestoreFaultId, isSure: boolean, count?: number, marks?: Partial<RestoreMarks>): void => { faults.push({ id, isSure, count, marks: marks && { spots: [], lines: [], ...marks } }); };
  if (print) add('angle', true);
  if (dust.length) add('dust', isDusty, cleaned.length, { spots: cleaned.map(({ x, y, halfLength }) => ({ x: x / page.width, y: y / page.height, radius: halfLength / page.width })) });
  const along = (those: readonly FoundLine[]): Partial<RestoreMarks> => ({ lines: those.map(({ points }) => points.map(({ x, y }) => ({ x: x / page.width, y: y / page.height }))) });
  if (lines.length) add('lines', isScratched, found.length, along(found));
  if (faintLines.length) add('faintLines', false, faint.length, along(faint));
  if (tornAreas.length) add('torn', true, tornAreas.length, { areas: tornAreas.map(({ outline }) => outline) });
  if (stains.length) {
    add('stains', isDamaged, stains.length, { spots: stains.map((stain) => ({ x: (stain.x + stain.width / 2) / page.width, y: (stain.y + stain.height / 2) / page.height, radius: Math.min(stain.width, stain.height) / 2 / page.width })) });
  }
  for (const id of ['contrast', 'faded', 'yellowing'] as const) if (colors[id]) add(id, colors.isSure);
  if (soft) add('soft', isDamaged);
  if (faults.length && colors.isMonochrome) add('toning', false);

  const hasDoubt = faults.some(({ id, isSure }) => !isSure && DAMAGE.includes(id)) || all.some((line) => !taken.includes(line) && Math.max(line.certainty, line.among, line.weighed) >= MAYBE.like && isAsLong(line, MAYBE.long));
  return {
    ...sizes, isDoubtful: hasDoubt, ...(hasManualFoldHint ? { hasManualFoldHint: true } : {}), page: { width: page.width, height: page.height }, corners: print?.corners ?? null, straight, faults, dust, lines, faintLines, torn, stains, stainRims, soft,
    contrast: colors.contrast, faded: colors.faded, yellowing: colors.yellowing,
    small: {
      photo: smallPhoto, angle: print ? smallPage : null,
      dust: dust.length ? changedPart(smallPage, withoutDust) : null,
      lines: lines.length ? changedPart(withoutDust, withoutLines) : null,
      faintLines: faintLines.length ? changedPart(withoutLines, withoutFaint) : null,
      torn: torn.length ? changedPart(withoutFaint, withoutTorn) : null,
      stainRims: stainRims.length ? changedPart(withoutTorn, rimsSmall) : null,
    },
  };
}
