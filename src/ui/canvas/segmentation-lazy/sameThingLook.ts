import { distinctThings, readThingAnswer, sharedOutline, thingCell, type ThingAnswer } from '@/lib/segmentation/photoThings';
import { AGREES_LEAST, coverOf, howNear, isSurelySame, layOnOthers, likelyPoints, meanAlone, meanOfMap, pictureOfThing, sameness, thingOnGrey, type Laid, type ThingPrint } from '@/lib/segmentation/sameThing';
import type { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { isMostlyPerson, isSkinAlone } from './photoPeople';
import type { PromptFrame, PromptPoint, SameThingFound } from './promptSegmentationProtocol';
import type { PromptSegmentationRuntime } from './promptSegmentationRuntime';

// The search for one marked thing in the other photos of a project, inside the finder's worker (sameThing.ts says how
// two things are compared). The finder is asked only where its map of a photo looks like the marked thing, and reads
// alone only what agrees with it in shape and colour: about half a second a photo, in turns a click can come between.

/** Places asked in a photo: on the test photos the thing lay under one of twelve in 98 of 100. */
const PLACES_ASKED = 12;
/** Outlines laid on the marked thing, the nearest by the finder's map first. */
const OUTLINES_LAID = 10;
/** The smallest share of a photo a thing may cover: anything smaller is too few pixels to know again. */
const LEAST_AREA = 0.002;

/** An outline that may be the marked thing. */
export interface SameThingCandidate extends Laid { readonly bits: Uint32Array; readonly alike: number; readonly same: number }

/** Lets a waiting message in, such as a click or a cancel: the laying below never waits for anything by itself. */
const turn = (signal?: AbortSignal) => new Promise<void>((resolve) => { setTimeout(resolve, 0); }).then(() => signal?.throwIfAborted());

const readAlone = (finder: PromptSegmentationRuntime, frame: PromptFrame, bits: Uint32Array, picture: Uint8Array, signal?: AbortSignal) =>
  finder.visit(thingOnGrey(frame, bits, picture), async ({ map }) => meanAlone(map, picture), signal);

type People = Pick<LocalSegmentationRuntime, 'classScores'>;
/** Whether the people model sees mostly somebody in an outline: such a mark is not looked for, and such an outline is no answer. */
export const isSomebody = (people: People, frame: PromptFrame, bits: Uint32Array, signal: AbortSignal, marked?: ThingPrint) =>
  isMostlyPerson(frame, bits, (square) => people.classScores(square, signal), marked?.isLikeSkin);

/** What is remembered of the marked thing; null when the mark covers nothing. */
export async function printMarkedThing(finder: PromptSegmentationRuntime, people: People, frame: PromptFrame, bits: Uint32Array, signal: AbortSignal): Promise<ThingPrint | null> {
  const picture = pictureOfThing(frame, bits);
  if (!picture) return null;
  const spot = await finder.visit(frame, async ({ map }) => meanOfMap(map, coverOf(bits)), signal);
  const isLikeSkin = await isSkinAlone(frame, bits, (square) => people.classScores(square, signal));
  return { spot, picture, isLikeSkin, alone: await readAlone(finder, frame, bits, picture, signal) };
}

/** The outlines under `points` (in shares of the photo), or without them where the thing likely lies; the nearest to it first. */
function outlinesNear(finder: PromptSegmentationRuntime, { spot }: ThingPrint, frame: PromptFrame, points: readonly PromptPoint[] | null, signal?: AbortSignal): Promise<{ bits: Uint32Array; near: number }[]> {
  const { height, width } = frame;
  return finder.visit(frame, async ({ map, decode }) => {
    const asked = points ?? likelyPoints(map, spot, PLACES_ASKED), cells = asked.map(({ x, y }) => thingCell(x, y));
    const answers: ThingAnswer[] = [];
    await decode(asked.map(({ x, y }) => ({ x: x * width, y: y * height })), (index, logits, iou) => {
      for (let k = 0; k < iou.length; k++) {
        const answer = readThingAnswer(logits, k, iou[k]!, index, cells[index]!);
        if (answer && (points || answer.area >= LEAST_AREA)) answers.push(answer);
      }
    });
    return distinctThings(answers, cells).map(({ bits }) => ({ bits, near: howNear(meanOfMap(map, coverOf(bits)), spot) })).sort((a, b) => b.near - a.near);
  }, signal);
}

/** The photo's outlines that may be the marked thing: a sure one before any other, then the surest first. */
export async function sameThingCandidates(finder: PromptSegmentationRuntime, marked: ThingPrint, frame: PromptFrame, signal?: AbortSignal): Promise<SameThingCandidate[]> {
  const outlines = await outlinesNear(finder, marked, frame, null, signal);
  const layOn = layOnOthers(marked.picture), candidates: SameThingCandidate[] = [];
  for (const { bits } of outlines.slice(0, OUTLINES_LAID)) {
    await turn(signal);
    const picture = pictureOfThing(frame, bits), laid = picture && layOn(picture);
    if (!laid || laid.agree < AGREES_LEAST) continue;
    const alike = howNear(marked.alone, await readAlone(finder, frame, bits, picture, signal)), same = sameness(alike, laid);
    if (same !== null) candidates.push({ bits, alike, same, ...laid });
  }
  return candidates.sort((a, b) => Number(isSurelySame(b.alike, b)) - Number(isSurelySame(a.alike, a)) || b.same - a.same);
}

/** Where a photo shows what looks the same as the marked thing, or null. However alike it is, somebody is no answer. */
export async function findSameThing(finder: PromptSegmentationRuntime, people: People, marked: ThingPrint, frame: PromptFrame, signal: AbortSignal): Promise<SameThingFound | null> {
  const candidates = await sameThingCandidates(finder, marked, frame, signal);
  for (const [at, best] of candidates.entries()) {
    if (await isSomebody(people, frame, best.bits, signal, marked)) continue;
    const isAlone = candidates.slice(at + 1).every((other) => sharedOutline(best.bits, other.bits) > 0.3);
    return { bits: best.bits, isSure: isAlone && isSurelySame(best.alike, best) };
  }
  return null;
}

/** The outline under a point somebody clicked in a photo, of all those there the nearest to the marked thing; null for nothing or somebody. */
export async function thingUnderPoint(finder: PromptSegmentationRuntime, people: People, marked: ThingPrint, frame: PromptFrame, point: PromptPoint, signal: AbortSignal): Promise<SameThingFound | null> {
  const [nearest] = await outlinesNear(finder, marked, frame, [point], signal);
  return !nearest || await isSomebody(people, frame, nearest.bits, signal, marked) ? null : { bits: nearest.bits, isSure: true };
}
