/**
 * A thing out of a photo with the photo's own pixels. `cutTool` finds it for nothing and says itself whether the cut can be
 * used. In doubt fresh eyes look at its outline; what fails goes to the image model, which clears the ground, and the outline
 * is taken from there. Never its pixels.
 */
import { coverFrom, keyFor } from '@/lib/automation/askChain/keyed';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import { wholePart } from '@/lib/automation/askChain/part';
import { cut, sized, whole, within } from '@/lib/automation/askChain/picture';
import { EDGE, outlined, roomy, view } from '@/lib/automation/askChain/shown';
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { keyWords } from '@/lib/automation/askChain/words';
import { CLEAN, cutByMask, cutOut as cutFree, type Cut, type CutThing } from '@/lib/automation/cutTool/cutOut';
import type { CutEye } from '@/lib/automation/cutTool/cutEye';
import { EYE_PAGES } from '@/lib/automation/cutTool/eyePages';
import { grown } from '@/lib/automation/cutTool/grown';
import { sureCut } from '@/lib/automation/cutTool/sureCut';
import { edgeShare } from '@/lib/automation/programBox/kit/inBox';
import { isRecord } from '@/lib/guards';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { coverOf, type BoughtOutline } from './boughtOutlines';
import { BY_ITS_COLORS, askTwice, type CutOut, type Nearly, type Thing, type Tooled, type ToolPorts } from './contract';
import { fitOf, type Fit } from './fitsWish';
import { opaque } from './opaque';
import { withoutHoles } from './withoutHoles';
import { toldWrong, wrongIn } from './wrongIn';

/** A box narrower than this holds nothing. */
const LEAST_SIDE = 16;
/** Light on the ground, and no thing: it has no edge that anybody could cut along, least of all for money. A shadow box is a thing. */
const GLEAM = String.raw`(?:(?:the|its|their|a|an|all|only|soft|pale|faint|whole)\s+)*(?:reflections?|mirror images?|shadows?|shine|glow)(?=$|[,.]|\s+(?:on|in|under|below|beneath|beside|behind|from|of|and)\b)`;
/** It alone; and it named along with a thing, which is then cut out without it. */
const LIGHT = new RegExp(`^${GLEAM}`, 'iu'), WITH_LIGHT = new RegExp(String.raw`,?\s+(?:and|with|plus|including|(?:together|along) with)\s+${GLEAM}.*$`, 'iu');
/** The long side of the copy in which two cuts are compared. */
const COPY = 1000;

const PAGE = `You look at one thing in a photo, for somebody who wants to cut it out. The first picture is the photo there, the second the same with a thin pink outline around what a program found.
Answer with one JSON object and nothing else, in this order:
{"inside": "what lies inside the pink outline, in a few words", "is": true or false: that is the thing that was asked for, "see": "in a few words: is anything of the thing outside of the outline, is anything else inside it, and where", "whole": true or false: all of the thing is inside the outline, "only": true or false: nothing else is inside it, "solid": true, or false when one can see through the thing}
A pixel or two at the edge does not matter; a missing handle, a piece of the ground or a second thing does. When the thing that was asked for is not in the picture at all, "is" is false.`;

const NOBODY = 'Nobody could say whether its outline is right.';

interface OutlineLook { /** The thing that was asked for lies in it, whole or not. */ readonly isIt: boolean; readonly inside: string; readonly faults: string; readonly isRight: boolean; readonly isSolid: boolean; readonly see: string }
/** A color says nothing of what a thing is. */
const COLOR = /^(?:black|white|gr[ae]y|silver|gold(?:en)?|red|pink|orange|yellow|green|blue|purple|brown|beige|cream|dark|light|pale|with|whole|from|that|this|small|large)$/u;
const nounsOf = (words: string): string[] => (words.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((one) => !COLOR.test(one));
/** Whoever looked names what was asked for, whatever they say of it: “the body of the pouch” is the pouch. */
const names = (inside: string, words: string): boolean => { const asked = nounsOf(words); return nounsOf(inside).some((one) => asked.includes(one)); };

/** Null when nobody can read the answer. */
function readLook(answer: string): OutlineLook | null {
  let raw: unknown;
  try { raw = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  if (!isRecord(raw) || [raw.is, raw.whole, raw.only].some((one) => typeof one !== 'boolean')) return null;
  const isIt = raw.is === true, see = isIt ? raw.see : `inside it lies ${String(raw.inside)}`;
  return { isIt, inside: String(raw.inside), faults: String(raw.see).slice(0, 300), isRight: isIt && raw.whole === true && raw.only === true, isSolid: raw.solid === true, see: String(see).slice(0, 300) };
}

const boxOf = ({ left, pixels: { height, width }, top }: Laid): Box => ({ left, top, right: left + width, bottom: top + height });
/** Two outlines of the same thing share at least so much of the smaller one's box. */
const SAME_THING = 0.5;
const areaOf = ({ bottom, left, right, top }: Box): number => Math.max(0, right - left) * Math.max(0, bottom - top);
const shared = (one: Box, two: Box): number => areaOf({ left: Math.max(one.left, two.left), top: Math.max(one.top, two.top), right: Math.min(one.right, two.right), bottom: Math.min(one.bottom, two.bottom) }) / Math.max(1, Math.min(areaOf(one), areaOf(two)));
/** Whoever looks must see the place that was asked for, not only what was found there. */
const around = (one: Box, other: Box): Box => ({ left: Math.min(one.left, other.left), top: Math.min(one.top, other.top), right: Math.max(one.right, other.right), bottom: Math.max(one.bottom, other.bottom) });

type Laid = Pick<CutThing, 'left' | 'pixels' | 'top'>;
/** The place in the photo round a cut, and what the cut covers there. */
function placeOf(photo: Pixels, asked: Box, one: Laid): { readonly area: Box; readonly mask: Uint8Array } {
  const area = roomy(around(asked, boxOf(one)), photo, 0.2), wide = area.right - area.left, mask = new Uint8Array(wide * (area.bottom - area.top)), { data, height, width } = one.pixels;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) mask[(y + one.top - area.top) * wide + x + one.left - area.left] = data[(y * width + x) * 4 + 3]!;
  return { area, mask };
}

/** The place in the photo, and the same with the outline of what was cut out. */
function shown(photo: Pixels, asked: Box, one: Laid): readonly Pixels[] {
  const { area, mask } = placeOf(photo, asked, one), marked = outlined(cut(photo, area), mask);
  return [view(photo, '', area, EDGE, true).pixels, view(marked, '', whole(marked), EDGE, true).pixels];
}

/** Two cuts of one thing, over both their boxes: whether they part anywhere by more than so many pixels of the copy, over more than so much of the thing. A strip of the neighbor is thin, and long. */
const APART = 2, STRIP = 0.0015;
function isAlike(one: Laid, other: Laid): boolean {
  const all = around(boxOf(one), boxOf(other)), width = all.right - all.left, height = all.bottom - all.top, by = Math.min(1, COPY / Math.max(width, height)), w = Math.max(1, Math.round(width * by)), h = Math.max(1, Math.round(height * by));
  const solidOf = ({ left, pixels, top }: Laid): Uint8Array => Uint8Array.from({ length: w * h }, (_, p) => { const x = Math.floor((p % w + 0.5) / by) + all.left - left, y = Math.floor((Math.floor(p / w) + 0.5) / by) + all.top - top; return Number(x >= 0 && y >= 0 && x < pixels.width && y < pixels.height && pixels.data[(y * pixels.width + x) * 4 + 3]! >= 128); });
  const a = solidOf(one), b = solidOf(other), nearA = grown(a, w, h, APART), nearB = grown(b, w, h, APART), size = Math.max(1, a.reduce((sum, value) => sum + value, 0));
  return a.reduce((sum, value, p) => sum + Number((value && !nearB[p]) || (b[p] && !nearA[p])), 0) < size * STRIP;
}

/** How near a refused cut came to the thing that was asked for. */
const nearTo = (is: Nearly['is']): number => (is === 'it' ? 3 : is === 'more' || is === 'part' ? 2 : is === null ? 1 : 0);

/** A closed clear place smaller than this share of the thing, or than so many pixels, is a speck in its print, and no opening. */
const SPECK = 0.00005, SPECK_LEAST = 4;
/** From this step on, a half-clear place is no edge when at least half of the rim around it is full at the same depth: it is print as pale as the ground. A soft edge is full nowhere at that depth. */
const HARD = 4, FULL_AROUND = 0.5;
function paleInRim(cover: (p: number) => number, far: ArrayLike<number>, width: number, height: number, deep: number): Set<number> {
  const row = width + 1, all = new Uint32Array(row * (height + 1)), full = new Uint32Array(all.length), found = new Set<number>(), reach = 3 * deep;
  for (let depth = HARD; depth <= deep; depth += 1) {
    const pale: number[] = [];
    for (let p = 0; p < far.length; p += 1) {
      const at = p + row + (p - p % width) / width + 1, isHere = far[p] === depth, isFull = isHere && cover(p) > 250;
      all[at] = all[at - 1]! + all[at - row]! - all[at - row - 1]! + Number(isHere);
      full[at] = full[at - 1]! + full[at - row]! - full[at - row - 1]! + Number(isFull);
      if (isHere && !isFull) pale.push(p);
    }
    for (const p of pale) {
      const x = p % width, y = (p - x) / width, l = Math.max(0, x - reach), r = Math.min(width, x + reach + 1), t = Math.max(0, y - reach) * row, b = Math.min(height, y + reach + 1) * row, within = (sums: Uint32Array): number => sums[b + r]! - sums[t + r]! - sums[b + l]! + sums[t + l]!;
      if (within(full) >= FULL_AROUND * within(all)) found.add(p);
    }
  }
  return found;
}
/** Deeper inside than its edge it gets the photo's pixels in full. Where the photo ends it, there is no edge. */
function solid(photo: Pixels, { left, pixels, report: { cutOff }, top }: CutThing): Pixels {
  const { height, width } = pixels, data = pixels.data.slice(), deep = Math.max(3, Math.round(Math.max(width, height) / 90)), clear = Uint8Array.from({ length: width * height }, (_, p) => Number(pixels.data[p * 4 + 3]! < 25)), { components, labels } = labelComponents(clear, width, height, 4), least = Math.max(SPECK_LEAST, (clear.length - clear.reduce((sum, one) => sum + one, 0)) * SPECK);
  const open = new Set(components.filter(({ pixels: many, touchesFrame }) => touchesFrame || many >= least).map(({ id }) => id)), far = stepsTo((p) => open.has(labels[p]!), width, height, deep + 1);
  const steps = Float64Array.from(far, (step, p) => { const x = p % width, y = (p - x) / width; return Math.min(step, cutOff.includes('left') ? Infinity : x + 1, cutOff.includes('right') ? Infinity : width - x, cutOff.includes('top') ? Infinity : y + 1, cutOff.includes('bottom') ? Infinity : height - y); }), pale = paleInRim((p) => data[p * 4 + 3]!, steps, width, height, deep);
  for (let p = 0; p < steps.length; p += 1) {
    if (data[p * 4 + 3] === 255 || (steps[p]! <= deep && !pale.has(p))) continue;
    const x = p % width, from = ((p - x) / width + top) * photo.width + x + left;
    data.set(photo.data.subarray(from * 4, from * 4 + 3), p * 4); data[p * 4 + 3] = 255;
  }
  return { width, height, data };
}

const saidOf = (words: string, { box, cutOff, exact, foot }: Thing): string => `cutOut “${words}”: ${(box.right - box.left).toString()} × ${(box.bottom - box.top).toString()} at [${[box.left, box.top].join(', ')}], stands on y ${foot.toString()}${cutOff.length ? `, cut off by the photo itself at the ${cutOff.join(' and the ')}` : ''}${exact ? '; its edge came from the image model' : ''}`;

/** Whether what was found is to be built on (programBox/kit/unsure.ts): a line through an even place is no edge, and a thing that nobody knew is none. */
function sureOf(photo: Pixels, { is, thing: { box, pixels } }: Nearly): number {
  if (is === null || is === 'other') return 0;
  const cover = new Uint8Array(photo.width * photo.height);
  for (let y = 0; y < pixels.height; y += 1) for (let x = 0; x < pixels.width; x += 1) cover[(y + box.top) * photo.width + x + box.left] = pixels.data[(y * pixels.width + x) * 4 + 3]!;
  return edgeShare(photo, cover, box);
}

/** To the pixel. */
const isSame = (one: Thing, other: Thing): boolean => one.box.left === other.box.left && one.box.top === other.box.top && one.pixels.width === other.pixels.width && one.pixels.height === other.pixels.height && one.pixels.data.every((value, n) => value === other.pixels.data[n]);
/** One way a finder drew the thing, and what the look says of it. */
interface Way { readonly one: CutThing & { readonly use: 'yes' | 'look' | 'no' }; /** Filled inside, as a thing is that nobody can see through. */ readonly full: Pixels; readonly pixels: Pixels; readonly fit: Fit | null }
const RANK = { good: 0, small: 1, bad: 2 };
/** Along so much of its outline, in one stretch, the photo's own edge lies outside of the cut: a piece is left behind there, whatever a look says. Of 40 cuts that an eye judged no good one had more than 0.037, and a lid without its end had 0.12. */
const BITTEN = 0.05;
const measured = (fit: Fit | null, { report: { rim } }: CutThing): Fit | null => (fit && fit.use !== 'bad' && rim.bitten >= BITTEN ? { ...fit, use: 'bad', is: 'part', why: `It was measured: along ${Math.round(rim.bitten * 100).toString()} % of its outline the photo shows the edge of the thing farther out, so a piece of it is left behind there.` } : fit);
/** Close to a pale thing the finder takes its paper for the ground and leaves the print: then what it drew is loose pieces, and none of them is most of it. */
const inPieces = ({ pixels: { data, height, width } }: Laid): boolean => { const { components } = labelComponents(Uint8Array.from({ length: width * height }, (_, p) => Number(data[p * 4 + 3]! >= 128)), width, height); return Math.max(0, ...components.map(({ pixels }) => pixels)) < components.reduce((sum, { pixels }) => sum + pixels, 0) * WHOLE; };
const WHOLE = 0.9;
/** Only a guess, for what is shown first: whoever looks says whether one sees through it. */
const CLEAR = /\b(?:glass|clear|crystal|transparent|see-through|lace|mesh|gauze|tulle|wire|net)\b/iu;
/** What a look says of holes in a thing. */
const HOLES = /\bholes?\b|magenta|see-through|\bthrough\b|cut away/iu;

export const cutOut: CutOut = async ({ box, isEarly, photo, wish = '', words: given }, ports, signal) => {
  const asked = within(box, photo), why: string[] = [], words = given.replace(WITH_LIGHT, '');
  if (asked.right - asked.left < LEAST_SIDE || asked.bottom - asked.top < LEAST_SIDE) return { ok: false, usd: 0, say: `cutOut “${words}”: The box holds nothing of the picture. A box is [left, top, right, bottom].` };
  if (LIGHT.test(words)) return { ok: false, usd: 0, say: `cutOut “${words}”: that is light on the ground and no thing with an edge. \`recolor(photo, thing, color)\` changes it along with its thing, \`shadow\` makes a new one, and \`imagine\` takes one away.` };
  let usd = 0;
  /** Whether places in it are holes is asked while it is cut. Whether it is whole is the one question of fitsWish.ts, afterwards. */
  const eye: CutEye = async ({ page, ...question }, stop) => { if (page !== 'places') return null; const { text, usd: cost } = await ports.ask({ for: 'mask', model: 'small', page: EYE_PAGES[page], ...question }, stop); usd += cost; return text; };
  /** What is the thing where an image model has made all else one flat color. */
  const cleared = async (here: Pixels, area: Box): Promise<Uint8Array | null> => {
    if (before) return coverOf(before, area);
    const from = opaque(here), fits = wholePart(from, ports.by);
    if (!fits) return null;
    const part = sized(from, fits.size), key = keyFor(part), made = await ports.paint!({ part, hole: new Uint8Array(part.width * part.height).fill(1), whole: true, words: keyWords(words, key), attempt: 1, shape: fits.shape }, signal);
    usd += made.usd;
    const cover = made.patch.width === part.width && made.patch.height === part.height ? coverFrom(part, made.patch, key) : null;
    if (!cover) { ports.bought?.add({ asked, words, area, cover: null }); return null; }
    const gray: Pixels = { width: part.width, height: part.height, data: new Uint8ClampedArray(cover.length * 4) };
    cover.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
    const own = sized(gray, here);
    const drawn = Uint8Array.from({ length: here.width * here.height }, (_, p) => own.data[p * 4 + 3]!);
    ports.bought?.add({ asked, words, area, cover: drawn });
    return drawn;
  };
  /** Where the photo itself ends the thing an image model cannot find more of it: that would be money for nothing. A cut with something else in it does not say so: what the photo ends may be the other thing. */
  let isCutOff = false, reaches: Box | null = null, before: BoughtOutline | null = null, nearly: Nearly | null = null;
  /** What each finder drew: where two part, one is wrong. */
  const drawn: (Thing & { readonly is: Nearly['is'] })[] = [];
  const thingOf = ({ one }: Way, pixels: Pixels): Thing => ({ box: boxOf(one), pixels, foot: one.report.foot?.y ?? one.report.box.bottom, cutOff: one.report.cutOff, exact: false });
  /** Refused, but not thrown away: whoever drew an outline by eye in its place may have made a worse one. The one that came nearest to the thing counts, and of two alike the first. */
  const refuse = (way: Way, is: Nearly['is'], reason: string): void => { why.push(reason); drawn.push({ ...thingOf(way, way.pixels), foot: way.one.report.box.bottom, is }); if (!nearly || nearTo(is) > nearTo(nearly.is)) nearly = { is, why: reason, thing: thingOf(way, way.pixels) }; };
  const wayOf = (one: Way['one']): Way => { const full = solid(photo, one); return { one, full, pixels: CLEAR.test(words) ? one.pixels : full, fit: null }; };
  const by = ports.cut ?? cutFree, askOf = (find: ToolPorts['cutout']) => ({ photo, thing: words, box: asked, eye, find, sam: ports.sam ?? null }), hasClose = !ports.sam && await ports.isSharp?.() === true;
  const closeOf = (one: Cut): Way | null => (one.ok && one.use !== 'no' && !inPieces(one) ? wayOf(one) : null);
  /** What a finder drew, each way that is another one. Where two ways are alike, what is said of one is true of both. `isNearFirst`: the close look is seen already and goes first, so that nothing changes before the person's eyes without a reason; `had`: that look itself. */
  const waysOf = async (find: ToolPorts['cutout'], isCloseToo: boolean, isNearFirst = false, had: Way | null = null): Promise<Way[]> => {
    const [one, near] = await Promise.all([by(askOf(find), signal), had ?? (isCloseToo ? by({ ...askOf(find), isClose: true }, signal).then(closeOf) : null)]), far = one.ok && one.use !== 'no' ? wayOf(one) : null;
    isCutOff = one.ok && one.report.cutOff.length > 0;
    if (one.ok) reaches = boxOf(one);
    const ways = [near, far].filter((way) => way !== null);
    // By measure, before anybody looked: the one with less against it stands first.
    if (!isNearFirst) ways.sort((a, b) => a.one.report.doubt - b.one.report.doubt);
    if (!ways.length) { if (one.ok) refuse(wayOf(one), null, one.say.join(' ')); else why.push(one.say); }
    return ways.length === 2 && isAlike(ways[0]!.one, ways[1]!.one) ? ways.slice(0, 1) : ways;
  };
  const look = async (way: Way, pixels: Pixels): Promise<Way> => { const { read, usd: cost } = await fitOf(photo, asked, { left: way.one.left, top: way.one.top, pixels }, words, wish, ports, signal); usd += cost; return { ...way, pixels, fit: measured(read, way.one) }; };
  const asSolid = (way: Way): Way => (way.fit?.isClear || way.pixels === way.full ? way : { ...way, pixels: way.full });
  /** Each is asked about once, side by side, and the better one is taken: null when none will do. */
  const chosen = async (ways: readonly Way[]): Promise<Way | null> => {
    const seen = (await Promise.all(ways.map((way) => (way.fit ? way : look(way, way.pixels))))).sort((a, b) => RANK[a.fit?.use ?? 'bad'] - RANK[b.fit?.use ?? 'bad']), [best] = seen;
    if (best?.fit && best.fit.use !== 'bad') return asSolid(best);
    // A place that is as pale as the ground was taken out of it: whether it belongs there, the filled one tells.
    for (const way of seen) if (way.fit?.is === 'it' && HOLES.test(way.fit.why)) {
      const filled = withoutHoles(photo, { box: boxOf(way.one), pixels: way.pixels }), again = filled && await look(way, filled);
      if (again?.fit && again.fit.use !== 'bad') return again;
    }
    for (const way of seen) refuse(way, way.fit?.is ?? null, way.fit ? `A look at it says: ${way.fit.why}${/[.!?]$/u.test(way.fit.why) ? '' : '.'}` : NOBODY);
    isCutOff &&= seen[0]?.fit?.is === 'it' || seen[0]?.fit?.is === 'part';
    return null;
  };
  const handed = (way: Way): Tooled<Thing> & { readonly ok: true } => {
    // The finders share their mistakes and a look is small: last, the photo itself says whether the edge can be right.
    const made = thingOf(way, way.pixels), tell = way.fit?.use === 'small' ? way.fit.tell.replace(/[.\s]*$/u, '') : '', fault = sureCut({ photo, one: { ...way.one, pixels: way.pixels } }), doubt = [tell, fault].filter(Boolean).join('; ');
    return { ok: true, usd, made, said: `${saidOf(words, made)}${tell ? `. All of it is there but for this: ${tell}. No other words or box give a better one, and an outline by eye is worse. The person reads of it beside the result, so \`answer\` says nothing of it` : ''}${fault ? `. It was measured: ${fault}. Look at it there. The person reads of it beside the result, so \`answer\` says nothing of it` : ''}`, ...(doubt ? { doubt: `Please look close: ${doubt}.` } : {}) };
  };
  const freely = async (first: readonly Way[]): Promise<(Tooled<Thing> & { readonly ok: true }) | null> => {
    const one = await chosen(first) ?? (ports.cutoutElse ? await waysOf(ports.cutoutElse, false).then((ways) => chosen(ways.filter((way) => !first.some((before) => isAlike(before.one, way.one))))) : null);
    return one && handed(one);
  };
  /** An outline from the image model, where the person allowed one; else what stands in the way, and the ways on. */
  const byPaint = async (): Promise<Tooled<Thing>> => {
    const no = (is: Nearly['is'], reason: string, one: Awaited<ReturnType<typeof cutByMask>>): void => { why.push(reason); if (one.ok) { const thing: Thing = { box: boxOf(one), pixels: one.pixels, foot: one.report.foot?.y ?? one.report.box.bottom, cutOff: one.report.cutOff, exact: true }; drawn.push({ ...thing, foot: one.report.box.bottom, is }); nearly ??= { is, why: reason, thing }; } };
    // Where the photo itself ends the thing it would be money for nothing.
    if (ports.paint && !isCutOff) {
      const bought = before = ports.bought?.of(asked, reaches, words) ?? null;
      if (bought && !bought.cover) why.push(`The image model was paid for its outline before (“${bought.words}”), and nothing could be read from what it drew.`);
      else {
        const one = await cutByMask({ photo, thing: words, box: asked, reaches }, cleared, signal);
        if (!one.ok || one.use === 'no') no(null, one.ok ? one.say.join(' ') : one.say, one);
        else {
          // An outline that an image model drew is always looked at. It is paid: when nobody can look now, it stays, and the finished picture is looked at.
          const look = await askTwice(ports, { for: 'mask', model: 'small', page: PAGE, words: `The thing: ${words}.`, pictures: shown(photo, asked, one) }, readLook, signal).catch((error: unknown) => { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return { read: null, usd: 0 }; });
          usd += look.usd;
          // A bought outline comes back once more even against a look: that can be wrong. Another thing it is not.
          const doubt = bought && look.read && !look.read.isRight && (look.read.isIt || names(look.read.inside, words)) ? look.read.faults : '';
          if (look.read && !look.read.isRight && !doubt) no(look.read.isIt ? 'it' : 'other', `A look at its outline says: ${look.read.see}.`, one);
          else {
            const made: Thing = { box: boxOf(one), pixels: look.read?.isSolid ? solid(photo, one) : one.pixels, foot: one.report.foot?.y ?? one.report.box.bottom, cutOff: one.report.cutOff, exact: true }, said = `${saidOf(words, made)}${bought ? `. That outline was bought for “${bought.words}” and is not paid again` : ''}`;
            return doubt ? { ok: true, usd, made, said: `${said}. A look at it says: ${doubt}. Look yourself: if that is so, go another way than cutOut; if not, use it. Either way let \`answer\` say it`, doubt: `The outline of ${words} was bought once and not again. A look at it found: ${doubt}.` } : { ok: true, usd, made, said };
          }
        }
      }
    }
    const rough = nearly as Nearly | null, /** What the other finder drew tells what is missing only when it is the same thing: a look said so, or, where nobody looked, the two lie on each other. */
      isThatToo = (one: (typeof drawn)[number]): boolean => rough !== null && one.pixels !== rough.thing.pixels && one.is !== 'other' && rough.is !== 'other' && ((one.is !== null && rough.is !== null) || shared(one.box, rough.thing.box) >= SAME_THING), wrong = rough ? wrongIn(photo, rough.thing, drawn.find(isThatToo) ?? null) : [];
    const isBought = Boolean(ports.bought?.of(asked, reaches, words));
    // A mask that holds the thing with a flaw is nearer to it than any outline by eye.
    const isNear = rough !== null && rough.is !== 'other' && !isBought, head = `cutOut could not get “${words}” whole and alone.`, askThem = 'If nothing can do it, let `answer({did: \'ask\'})` ask the person to point at it, or for a photo where it lies free. `imagine` costs money and is only for what must be drawn, never for a color, a plain ground or an edge.';
    const ways = isNear ? `What it found is not lost: the same call with \`{rough: true}\` after the box gives it as a mask.${wrong.length ? ` Measured: ${toldWrong(wrong, photo, ports.inOwnPixels)}.` : ''} Mend it there: \`const m = await cutOut(photo, words, box, {rough: true})\`, then \`m.without(m.flood(seen(photo, [x, y])))\` takes off what is too much, \`.join(part)\` adds what is missing, a rough cutOut of that part in a small box, and \`.cut('the jar')\` makes the thing of it. Its rim lies on the thing already and true corners are in it: \`.smooth(2)\` before that only where it is really jagged. Not \`traced\`: an outline of the whole by eye is worse. ${askThem}`
      : isBought ? 'Its outline is paid for and is not bought again: other words or another box give the same one back. If the look was wrong, ask once more with words for just what lies inside; if it was right, let `imagine` change the photo first, and `answer` say what is missing.'
        : `Go the free ways first: once more with a box with all of it and a little ground on every side, and words that name what belongs to it; then ${BY_ITS_COLORS}; and only then \`traced(photo, name, seen(photo, points))\`, your own outline of it. ${askThem}`;
    return { ok: false, usd, isRefused: true, ...(rough ? { nearly: { ...rough, wrong, ...(isNear ? { sure: sureOf(photo, rough) } : {}) } } : {}), say: `${head} ${why.join(' Then: ')} ${ways}` };
  };
  // It is used at once, and looked at meanwhile: what the look changes is made again. From close by one look of the finder is enough for that, and nobody is asked where the ground shows through.
  const near = isEarly && hasClose ? await by({ ...askOf(ports.cutout), eye: null, isClose: true }, signal).then(closeOf) : null, first = near ? null : await waysOf(ports.cutout, hasClose && !isEarly), used = near ?? (isEarly ? first?.[0] : undefined);
  const surely = async (ways: readonly Way[]): Promise<Tooled<Thing>> => await freely(ways) ?? byPaint();
  if (!used) return surely(first ?? []);
  const made = thingOf(used, used.pixels), sure = (async () => {
    // Good is good: only where the look has something against it, or where places in it may be openings, the thing is cut another way, too.
    const seen = near && !near.one.report.unsureInside ? await look(near, near.pixels) : null, got = seen?.fit?.use === 'good' ? handed(asSolid(seen)) : await surely(first ?? await waysOf(ports.cutout, true, true, seen));
    return got.ok && isSame(got.made, made) ? { ...got, made: { ...got.made, pixels: made.pixels } } : got;
  })();
  sure.catch(() => undefined);
  const isClean = used.one.report.doubt <= CLEAN && used.one.report.by !== 'colors' && !sureCut({ photo, one: used.one });
  return { ok: true, usd: 0, made, said: saidOf(words, made), sure, ...(isClean ? { isClean: true as const } : {}) };
};
