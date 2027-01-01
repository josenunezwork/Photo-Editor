/**
 * What cg.photos, usual and same reach in the app: a photo cut out and measured as Ask's sets do it (askSet/knowCut.ts), what is usual among many
 * and what each is to be brought to (kit/photoSet.ts), and a photo on its own ground in another size (kit/carry.ts). No model but the cut-out one of
 * this Mac runs, and nothing is sent.
 */
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';

import type { Pixels } from '@/lib/automation/askChain/types';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { stepsOf } from '@/lib/automation/askSet/factsTable';
import { MOST_LARGER } from '@/lib/automation/askSet/kit';
import { unpackCut, type KeptCut } from '@/lib/automation/askSet/keptCuts';
import { MADE_BY } from '@/lib/automation/askSet/madeBy';
import { measureSetPhoto } from '@/lib/automation/askSet/measure';
import { bringsItsCut } from '@/lib/automation/askSet/photoFacts';
import type { SetFacts } from '@/lib/automation/askSet/types';
import { rimMiddle } from '@/lib/automation/askSet/unlike';
import { whyNot } from '@/lib/automation/askSet/words';
import { saidOfRim, tellsOfLight } from '@/lib/automation/cutTool/cutReport';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import { carryOn, endsAt, isPlain, rimAt, SIDES, type Side } from '@/lib/automation/programBox/kit/carry';
import { groupDoubles } from '@/lib/automation/programBox/kit/doubles';
import { enlargeWithDetail } from '@/lib/automation/programBox/kit/enlarge';
import { factsOfGist, PhotoSet, type PhotoFacts, type SameHow, type SetStage } from '@/lib/automation/programBox/kit/photoSet';
import { blankPicture, colorText, cut, resize, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { gistOf } from '@/lib/automation/projectGist/facts';
import { encodeTiff } from '@/lib/export/tiff';

import { pictureDigest } from '../pydesk/deskStore';
import { ToldFailure, type DeskPicture, type NamedTool } from '../pydesk/deskToolsPort';
import { isRecord } from '../pydesk/frames';
import { knowAside, type KnowAside } from './knowAside';
import type { Rounds } from './pyDeskRounds';

/** Goes into the print of each call: raise it when a function behind these gives something else, or old answers are given out for new ones. */
const MADE = 5;
const MOST_PHOTOS = 1000;

/** `isSeenTwice`: SAM has looked at it as well. `isPassing`: it is there and did not answer, so the same photo may be cut better later. */
export type SeenCut = KeptCut & { readonly isSeenTwice?: boolean; readonly isPassing?: boolean };
export interface SetHands {
  /** Several at once. It throws where this Mac could not do it, which says nothing of the photo. */
  readonly know: (photo: Pixels, print: string, signal: AbortSignal) => Promise<SeenCut>;
  readonly close: () => void;
}
/** An answer that took that long and did not come is not worth waiting for; and so long nobody asks again then. */
const NO_ANSWER_MS = 80_000, RESTS_MS = 300_000;
/** On a full Mac SAM answers nothing, and each photo of a set would wait a minute and a half to learn that. `missed`: questions that got no answer for it. `rests`: it is not asked just now. */
export function whileItAnswers(sam: SamFinder, noAnswerMs = NO_ANSWER_MS): SamFinder & { readonly missed: () => number; readonly rests: () => boolean } {
  let restsTo = 0, missed = 0, line: Promise<unknown> = Promise.resolve();
  // One question after the other, as SAM takes them: so those that wait hear in time that there is no answer to be had.
  const ask = <T>(work: () => Promise<T | null>): Promise<T | null> => {
    const mine = line.then(async () => {
      const from = performance.now(), found = from < restsTo ? null : await work();
      if (!found) { missed += 1; if (performance.now() - from >= noAnswerMs) restsTo = performance.now() + RESTS_MS; }
      return found;
    });
    line = mine.catch(() => undefined);
    return mine;
  };
  return { byName: (...given) => ask(() => sam.byName(...given)), inBox: (...given) => ask(() => sam.inBox(...given)), missed: () => missed, rests: () => performance.now() < restsTo };
}
/** From so many cores on two of the app's rows of processes stand side by side: each of them holds back for a window that is not here. */
const CORES_FOR_TWO = 24;
/** The cut and the measures of Ask's sets, in processes of their own, each with a model of its own. `folder`: where each cut stays, under the print of its photo. */
export function setHands(folder: string, sam: SamFinder | null = null): SetHands {
  const pending = new Map<string, ReturnType<SetHands['know']>>(), finder = sam && whileItAnswers(sam);
  let rows: readonly KnowAside[] = [], desk = '', next = 0;
  const begin = (): void => { if (!rows.length) rows = Array.from({ length: availableParallelism() >= CORES_FOR_TWO ? 2 : 1 }, () => knowAside(folder, finder)); if (!desk) desk = mkdtempSync(join(tmpdir(), 'py-desk-set-')); mkdirSync(folder, { recursive: true }); };
  const cutOne: SetHands['know'] = async (photo, print, signal) => {
    // SAM cuts better, so what was cut without it lies under a name of its own, and is given out only where SAM is not there or does not answer.
    const pathOf = (isSeen: boolean): string => join(folder, `${MADE_BY}-${print}${isSeen ? '-sam' : ''}.cut`), kept = (isSeen: boolean): KeptCut | null => { try { return deserialize(readFileSync(pathOf(isSeen))) as KeptCut; } catch { return null; } };
    const seen = finder && kept(true), alone = seen || (finder && !finder.rests()) ? null : kept(false);
    if (seen) return { ...seen, isSeenTwice: true };
    if (alone) return { ...alone, isPassing: finder !== null };
    begin();
    // The processes read a photo from its file.
    const file = join(desk, `${next}.tif`), aside = rows[next % rows.length]!;
    next += 1;
    writeFileSync(file, encodeTiff({ width: photo.width, height: photo.height, data: new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength) }, { compression: 'none' }));
    try {
      const missed = finder?.missed(), made = await aside.know(file, { name: print, print, how: {} }, signal), isSeen = finder !== null && missed === finder.missed(), path = pathOf(isSeen), part = `${path}.${process.pid}.part`;
      writeFileSync(part, serialize(made)); renameSync(part, path);
      return { ...made, isSeenTwice: isSeen, isPassing: finder !== null && !isSeen };
    } finally { rmSync(file, { force: true }); }
  };
  return {
    // Two photos of the same pixels are one cut.
    know: (photo, print, signal) => { const own = pending.get(print) ?? cutOne(photo, print, signal).finally(() => { pending.delete(print); }); pending.set(print, own); return own; },
    close: () => { for (const one of rows) one.close(); rows = []; if (desk) rmSync(desk, { recursive: true, force: true }); desk = ''; },
  };
}

type Place = readonly [number, number, number, number];
type Size = Parameters<NamedTool>[1][number];
/** All that code knows of one photo. `why`: why it has no place among others as it is; `isCutOff`: only because the photo itself ends in the middle of its thing. */
interface Row {
  readonly width: number; readonly height: number; readonly box: Place | null; readonly fills: number | null; readonly foot: number | null; readonly ground: string | null; readonly shadow: number | null;
  readonly light: number; readonly sharp: number; readonly kind: PhotoFacts['kind']; readonly colors: PhotoFacts['colors']; readonly why: string; readonly isCutOff: boolean; readonly doubt: string;
  /** The cut-out was looked at by a second finder; and what to say of a doubt where that one had no time. */ readonly isSeenTwice: boolean; readonly later: string;
  /** The sentences of `doubt` that count no more once the networks drew its edge (pyDeskEdge.ts); and whether its light told a pale face of it from the ground, which they would open again. */ readonly rim: readonly string[]; readonly isSettled: boolean;
  /** What each channel is multiplied by for a neutral light, as bright as that of the others. */ readonly even: readonly number[];
  readonly facts: SetFacts | null; /** 32 by 32, to know the same photo again. */ readonly copy: string;
}
const NO_MODEL = 'model is not on this Mac';
const asPixels = ({ data, height, width }: DeskPicture): Pixels => ({ width, height, data });
/** The colors as a page would show them: under clear pixels lies whatever somebody left there. */
function onWhite({ data, height, width }: Pixels): Pixels {
  const out = new Uint8ClampedArray(data.length).fill(255);
  for (let at = 0; at < data.length; at += 4) { const share = data[at + 3]! / 255; for (let c = 0; c < 3; c += 1) out[at + c] = 255 + (data[at + c]! - 255) * share; }
  return { width, height, data: out };
}
/** What is known of the thing in a photo: by the cut that was made here, or by a mask that somebody has already. */
interface Known { readonly cover: Uint8Array; readonly facts: SetFacts | null; readonly light: readonly number[]; readonly why: string; readonly isCutOff: boolean; readonly doubt: string; readonly isSeenTwice: boolean; readonly later: string }
const LATER = 'This Mac was too busy for a second look at it, so the same call may do better later.';
function knownOf(photo: Pixels, kept: SeenCut): Known {
  const { cover, facts: { doubt = '', facts, isMostLost, not, sides }, light } = unpackCut(photo, kept);
  return { cover, facts, light, why: not ? whyNot(not, sides) : '', isCutOff: not === 'cut', doubt: isMostLost ? 'most of the thing may be missing in its cut-out' : doubt, isSeenTwice: kept.isSeenTwice === true, later: kept.isPassing ? LATER : '' };
}
const unknown = ({ height, width }: Pixels, why: string): Known => ({ cover: new Uint8Array(width * height), facts: null, light: [1, 1, 1], why, isCutOff: false, doubt: '', isSeenTwice: false, later: '' });
function rowOf(photo: Pixels, { cover, doubt, facts, isCutOff, isSeenTwice, later, light, why }: Known): Row {
  const { height, width } = photo, shown = bringsItsCut(photo) ? onWhite(photo) : photo, gist = gistOf('', shown, (small) => coverAt({ width, height, alpha: cover }, small)), { brightness, colors, ground, kind, sharpness } = factsOfGist(gist, rimMiddle(shown), 'own'), box = facts?.box, isShadowRead = kind !== 'scene';
  return {
    width, height, box: box ? [Math.round(box.left * width), Math.round(box.top * height), Math.round(box.right * width), Math.round(box.bottom * height)] : null, fills: facts?.size ?? null, foot: facts?.foot ?? null,
    ground: facts ? colorText(facts.ground) : ground, shadow: isShadowRead ? facts?.shadow.strength ?? null : null, light: brightness, sharp: sharpness, kind, colors, why, isCutOff, doubt, isSeenTwice, later, rim: saidOfRim(doubt), isSettled: tellsOfLight(doubt), even: light, facts: facts && { ...facts, isShadowRead }, copy: Buffer.from(gist.copy.data).toString('base64'),
  };
}
const photosTool = ({ know }: SetHands): NamedTool => (args, photos) => (Object.keys(args).length || !photos.length ? null : {
  args: { made: MADE, cut: MADE_BY },
  make: async (all, signal) => {
    let isPassing = false;
    const known = await Promise.all(all.map(async (one): Promise<Known> => {
      const photo = asPixels(one);
      try {
        const kept = await know(photo, pictureDigest(one.width, one.height, new Uint8Array(one.data.buffer, one.data.byteOffset, one.data.byteLength)), signal);
        isPassing ||= kept.isPassing === true;
        return knownOf(photo, kept);
      } catch (error) {
        signal.throwIfAborted();
        isPassing = true;
        if (String(error).includes(NO_MODEL)) throw new ToldFailure('The cut-out model is not on this Mac, so no thing can be told from its ground.');
        return unknown(photo, whyNot('busy'));
      }
    }));
    return { value: { rows: known.map((one, n) => rowOf(asPixels(all[n]!), one)) }, blocks: known.map(({ cover }) => cover), isPassing };
  },
  sizes: () => photos.map(({ height, width }) => width * height),
});
/** The same of a picture whose thing somebody has a mask of: it comes as a picture a quarter as wide, four of its pixels in each of that one's. */
const measuredTool: NamedTool = (args, [photo, mask, ...more]) => (Object.keys(args).length || !photo || more.length || mask?.width !== Math.ceil(photo.width / 4) || mask.height !== photo.height ? null : {
  args: { made: MADE }, sizes: () => [],
  make: ([one, other]) => {
    const picture = asPixels(one!), { height, width } = picture, cover = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) cover.set(other!.data.subarray(y * mask.width * 4, y * mask.width * 4 + width), y * width);
    return Promise.resolve({ value: { rows: [rowOf(picture, { ...unknown(picture, ''), cover, facts: measureSetPhoto(picture, cover) })] }, blocks: [] });
  },
});

const isIn = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && value >= least && value <= most;
const isWhole = (value: unknown, least: number, most: number): value is number => Number.isSafeInteger(value) && isIn(value, least, most);
const orNone = (value: unknown, is: (one: unknown) => boolean): boolean => value === null || is(value);
const isShare = (value: unknown): boolean => isIn(value, 0, 1), isColor = (value: unknown): boolean => typeof value === 'string' && /^#[0-9a-f]{6}$/u.test(value);
const isPlace = (value: unknown): boolean => Array.isArray(value) && value.length === 4 && value.every((one) => isIn(one, -100_000, 100_000));
/** Rows come back from a cell, which may have changed them: each number that is reckoned with is looked at. */
const areFacts = (value: unknown): boolean => isRecord(value) && isRecord(value.box) && Object.values(value.box).every(isShare) && [value.foot, value.middle].every(isShare) && isIn(value.size, 1e-6, 10) && Array.isArray(value.ground) && value.ground.length === 3 && value.ground.every((one) => isIn(one, 0, 255))
  && isRecord(value.shadow) && isShare(value.shadow.strength) && isIn(value.shadow.side, -1, 1) && orNone(value.tint, (one) => isRecord(one) && isIn(one.warm, -2, 2) && isIn(one.green, -2, 2));
const isRow = (value: unknown): value is Row & { readonly name: string } => isRecord(value) && typeof value.name === 'string' && value.name.length <= 300 && isWhole(value.width, 1, 100_000) && isWhole(value.height, 1, 100_000) && orNone(value.box, isPlace) && orNone(value.fills, (one) => isIn(one, 0, 10))
  && orNone(value.foot, isShare) && orNone(value.ground, isColor) && orNone(value.shadow, isShare) && isShare(value.light) && isShare(value.sharp) && orNone(value.facts, areFacts) && typeof value.copy === 'string' && value.copy.length < 10_000 && Array.isArray(value.colors) && typeof value.kind === 'string';
const orUsual = (value: unknown, is: (one: unknown) => boolean): boolean => value === undefined || value === true || orNone(value, is);
const isSame = (value: unknown): value is SameHow => isRecord(value) && Object.keys(value).every((name) => ['ground', 'size', 'fills', 'foot', 'shadow'].includes(name)) && orUsual(value.ground, isColor) && [value.fills, value.foot, value.shadow].every((one) => orUsual(one, isShare))
  && orUsual(value.size, (one) => Array.isArray(one) && one.length === 2 && one.every((side) => isWhole(side, 16, 12_000)));

interface Line { readonly name: string; readonly n: number }
const EDGE = 32;
/** `how`: null where only what is usual is asked. */
const usualTool: NamedTool = ({ how, rows }, [...none]) => {
  if (none.length || !Array.isArray(rows) || !rows.length || rows.length > MOST_PHOTOS || !rows.every(isRow) || !(how === null || isSame(how))) return null;
  const all = rows as readonly (Row & { readonly name: string })[];
  return {
    args: { made: MADE, how, rows }, sizes: () => [],
    make: async () => {
      const stages: SetStage<Line>[] = [], no = (): never => { throw new Error('Not asked here.'); }, steps = stepsOf(all.map(({ facts, height, width }) => ({ facts, height, width })));
      const set = new PhotoSet<Line>(all.map(({ name }, n) => ({ name, n })), {
        counted: 'own', mostLarger: MOST_LARGER, uncutOf: no, thumbOf: no, groupsOf: no, sheetOf: no, usualShadow: () => (steps.each.some(Boolean) ? steps.usual.shadow : null), plan: (stage, lines) => { stages.push(stage); return lines; },
        factsOf: ({ n }) => { const { box, colors, fills, foot, ground, height, kind, light, name, shadow, sharp, width } = all[n]!; return Promise.resolve({ name, width, height, brightness: light, sharpness: sharp, ground, kind, box, fills: fills === null ? null : Math.min(1, fills), foot, shadow, colors }); },
        stepsOf: (lines) => Promise.resolve({ usual: steps.each.some(Boolean) ? steps.usual : null, each: lines.map(({ n }) => { const one = steps.each[n]; return one ? { ...one, words: Object.fromEntries(one.words.map(({ trait, words }) => [trait, words])) } : null; }) }),
      });
      const usual = await set.usual, odd = (await set.odd()).map(({ n, why }) => ({ n, why }));
      const twice = groupDoubles(all.map(({ copy, height, width }, n) => ({ name: n.toString(), pixels: width * height, shape: Math.log(width / height), data: new Uint8ClampedArray(Buffer.from(copy, 'base64')) })).filter(({ data }) => data.length === EDGE * EDGE * 4)).map((some) => some.map(Number));
      if (how === null) return { value: { usual, odd, twice, plan: null }, blocks: [] };
      set.same(how);
      const [stage] = stages;
      if (stage?.verb !== 'same') throw new Error('The set gave no plan.');
      const { alone, target } = await stage.plan;
      return { value: { usual, odd, twice, plan: { target: { ...target, shadow: target.shadow ?? null }, alone: alone.map(({ name, why }) => ({ n: all.findIndex((row) => row.name === name), why })) } }, blocks: [] };
    },
  };
};

/** Ground that is not one even surface goes on by no more than this share of the photo (kit/frameSearch.ts), and what reaches the edge is told on a copy as large as there. */
const SHORT_WAY = 0.08, LOOKED = 900, PLAIN_ENLARGED = 1.3;
const isAcross = (side: Side): boolean => side === 'left' || side === 'right';
const hasClear = ({ data }: Pixels): boolean => { for (let at = 3; at < data.length; at += 4) if (data[at]! < 255) return true; return false; };
/** Why the ground of the photo cannot go on so far past its sides; null where it can. `past`, `bare`: how far the window goes past each side, and how far in from it nothing stands. */
function whyNotOn(photo: Picture, [left, top, right, bottom]: Place, past: Readonly<Record<Side, number>>, bare: Readonly<Record<Side, number>>): string | null {
  const scale = Math.min(1, LOOKED / Math.max(photo.width, photo.height)), small = scale < 1 ? resize(photo, { width: Math.round(photo.width * scale), height: Math.round(photo.height * scale), fit: 'stretch' }) : photo;
  for (const side of SIDES) {
    if (past[side] <= 0) continue;
    if (past[side] > (isAcross(side) ? photo.width : photo.height) * SHORT_WAY && !isPlain(small, side, bare[side] * scale)) return `its own ground is not even at the ${side} and cannot go on so far`;
    const [from, to] = isAcross(side) ? [top, bottom] : [left, right];
    if (endsAt(small, side, bare[side] * scale).subarray(Math.max(0, Math.round(from * scale)), Math.max(0, Math.round(to * scale))).includes(1)) return `something reaches the edge of the photo at the ${side}, so its own ground cannot go on there`;
  }
  return null;
}
/** What the window shows of the photo, in that size: its own ground goes on where the window is larger than the photo (kit/carry.ts). */
function inWindow(photo: Picture, window: Place, { height, width }: Size, past: Readonly<Record<Side, number>>, bare: Readonly<Record<Side, number>>): Picture {
  const by = width / (window[2] - window[0]), isClear = hasClear(photo), rim = (side: Side): number => (past[side] > 0 && !isClear ? rimAt(photo, side) : 0);
  const inside = { left: Math.max(rim('left'), Math.round(window[0])), top: Math.max(rim('top'), Math.round(window[1])), right: Math.min(photo.width - rim('right'), Math.round(window[2])), bottom: Math.min(photo.height - rim('bottom'), Math.round(window[3])) }, part = cut(photo, inside);
  const isPast = Object.values(past).some((one) => one > 0), to = isPast ? { width: Math.min(width, Math.max(1, Math.round(part.width * by))), height: Math.min(height, Math.max(1, Math.round(part.height * by))) } : { width, height };
  const sized = { ...(by > PLAIN_ENLARGED ? enlargeWithDetail(part, to) : resize(part, { ...to, fit: 'stretch' })), left: 0, top: 0 };
  if (!isPast) return sized;
  const at = { left: Math.min(width - to.width, Math.max(0, Math.round((inside.left - window[0]) * by))), top: Math.min(height - to.height, Math.max(0, Math.round((inside.top - window[1]) * by))) }, out = blankPicture(width, height);
  for (let y = 0; y < to.height; y += 1) out.data.set(sized.data.subarray(y * to.width * 4, (y + 1) * to.width * 4), ((y + at.top) * width + at.left) * 4);
  if (isClear) return out;
  // The two sides first; then what is above and below over all of the width, so that the corners go on, too.
  const more = { left: at.left, top: at.top, right: width - at.left - to.width, bottom: height - at.top - to.height };
  for (const side of ['left', 'right'] as const) if (more[side]) carryOn(out, sized, side, { more: more[side], bare: bare[side] * by }, at);
  const band = to.width === width ? sized : cut(out, { left: 0, top: at.top, right: width, bottom: at.top + to.height });
  for (const side of ['top', 'bottom'] as const) if (more[side]) carryOn(out, band, side, { more: more[side], bare: bare[side] * by }, { left: 0, top: at.top });
  return out;
}
/** A photo on its own ground in another size: `window` is what is to be seen of it, in its own pixels and also past its sides. The thing lies in `box`. */
const windowTool: NamedTool = ({ box, size, window }, [photo, ...more]) => {
  if (!photo || more.length || !isPlace(box) || !isPlace(window) || !Array.isArray(size) || size.length !== 2 || !size.every((one) => isWhole(one, 16, 12_000))) return null;
  const [left, top, right, bottom] = window as unknown as Place, [x0, y0, x1, y1] = box as unknown as Place, [width, height] = size as unknown as [number, number];
  if (!(right - left >= 8 && bottom - top >= 8 && left < photo.width - 8 && top < photo.height - 8 && right > 8 && bottom > 8)) return null;
  return {
    args: { made: MADE, box, size, window },
    make: ([one]) => {
      // Half a pixel more is only the rounding of the window.
      const own: Picture = { width: photo.width, height: photo.height, left: 0, top: 0, data: one!.data }, over = (value: number): number => (value > 0.5 ? value : 0), past = { left: over(-left), top: over(-top), right: over(right - photo.width), bottom: over(bottom - photo.height) }, bare = { left: x0, top: y0, right: photo.width - x1, bottom: photo.height - y1 };
      const why = hasClear(own) ? null : whyNotOn(own, [left, top, right, bottom], past, bare);
      if (why !== null) return Promise.resolve({ value: { why }, blocks: [] });
      const { data } = inWindow(own, [left, top, right, bottom], { width, height }, past, bare);
      return Promise.resolve({ value: { why }, blocks: [new Uint8Array(data.buffer, data.byteOffset, data.byteLength)] });
    },
    sizes: ({ why }) => (why === null ? [width * height * 4] : []),
  };
};

/** Larger than it is, with clean edges (kit/enlarge.ts). */
const enlargedTool: NamedTool = ({ size }, [picture, ...more]) => {
  if (!picture || more.length || !Array.isArray(size) || size.length !== 2 || !size.every((one) => isWhole(one, 1, 12_000))) return null;
  const [width, height] = size as unknown as [number, number];
  if (width < picture.width || height < picture.height) return null;
  return {
    args: { made: MADE, size }, sizes: () => [width * height * 4],
    make: ([one]) => { const { data } = enlargeWithDetail({ width: picture.width, height: picture.height, left: 0, top: 0, data: one!.data }, { width, height }); return Promise.resolve({ value: {}, blocks: [new Uint8Array(data.buffer, data.byteOffset, data.byteLength)] }); },
  };
};

export const setTools = (hands: SetHands, { of }: Rounds): Readonly<Record<string, NamedTool>> => ({ photos: of(photosTool(hands)), measured: measuredTool, usual: usualTool, same: windowTool, enlarged: enlargedTool });
