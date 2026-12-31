/**
 * A thing out of a photo with the photo's own pixels. `cutTool` finds it for nothing and says itself whether the cut can be
 * used. In doubt fresh eyes look at its outline; what fails goes to the image model, which clears the ground, and the outline
 * is taken from there. Never its pixels.
 */
import { coverFrom, keyFor } from '@/lib/automation/askChain/keyed';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import { wholePart } from '@/lib/automation/askChain/part';
import { cut, scaled, sized, whole, within } from '@/lib/automation/askChain/picture';
import { EDGE, outlined, roomy, view } from '@/lib/automation/askChain/shown';
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { keyWords } from '@/lib/automation/askChain/words';
import { cutByMask, cutOut as cutFree, type CutThing } from '@/lib/automation/cutTool/cutOut';
import { readWhole, type CutEye } from '@/lib/automation/cutTool/cutEye';
import { EYE_PAGES } from '@/lib/automation/cutTool/eyePages';
import { sureCut } from '@/lib/automation/cutTool/sureCut';
import { edgeShare } from '@/lib/automation/programBox/kit/inBox';
import { isRecord } from '@/lib/guards';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { coverOf, type BoughtOutline } from './boughtOutlines';
import { BY_ITS_COLORS, askTwice, type CutOut, type Nearly, type Thing, type Tooled } from './contract';
import { keptAfterAll, type Kept } from './goodEnough';
import { opaque } from './opaque';
import { toldWrong, wrongIn } from './wrongIn';

/** A box narrower than this holds nothing. */
const LEAST_SIDE = 16;
/** Light on the ground, and no thing: it has no edge that anybody could cut along, least of all for money. A shadow box is a thing. */
const GLEAM = String.raw`(?:(?:the|its|their|a|an|all|only|soft|pale|faint|whole)\s+)*(?:reflections?|mirror images?|shadows?|shine|glow)(?=$|[,.]|\s+(?:on|in|under|below|beneath|beside|behind|from|of|and)\b)`;
/** It alone; and it named along with a thing, which is then cut out without it. */
const LIGHT = new RegExp(`^${GLEAM}`, 'iu'), WITH_LIGHT = new RegExp(String.raw`,?\s+(?:and|with|plus|including|(?:together|along) with)\s+${GLEAM}.*$`, 'iu');
/** The long side of the copy that is compared part by part. */
const COPY = 1000;

const PAGE = `You look at one thing in a photo, for somebody who wants to cut it out. The first picture is the photo there, the second the same with a thin pink outline around what a program found.
Answer with one JSON object and nothing else, in this order:
{"inside": "what lies inside the pink outline, in a few words", "is": true or false: that is the thing that was asked for, "see": "in a few words: is anything of the thing outside of the outline, is anything else inside it, and where", "whole": true or false: all of the thing is inside the outline, "only": true or false: nothing else is inside it, "solid": true, or false when one can see through the thing}
A pixel or two at the edge does not matter; a missing handle, a piece of the ground or a second thing does. When the thing that was asked for is not in the picture at all, "is" is false.`;

/** A cut that is compared part by part afterwards is asked only which thing it is: asked for both at once, a small model said no to the thing for a flaw at its edge. */
const WHICH = `You look at one thing in a photo. The first picture is the photo there, the second the same with a thin pink outline around what a program found.
Say what lies inside the pink outline, and whether that is the thing that was asked for. Somebody else checks how well the outline follows its edge: a rough edge, a nick or a sliver of the ground does not matter here. What a thing holds, wears or has printed on it belongs to it.
Answer with one JSON object and nothing else, in this order:
{"inside": "each separate thing that lies inside the pink outline, as you see it yourself", "is": "it" when that is the thing that was asked for, "other" when it is another thing, "larger" when the outline holds a larger thing of which only a piece was asked for, "more" when it is that thing and beside it a second one that the words do not name and that does not belong to it, "part" when a piece of it is outside, "made of": "its material, in a few words", "clear": true when any part of it is clear glass, clear plastic, gauze, lace, mesh or open wire, false for cloth, leather, metal, wood, card and all else}`;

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

interface WhichLook { readonly isIt: boolean; readonly is: Nearly['is']; readonly isSolid: boolean; readonly inside: string }
function readWhich(answer: string): WhichLook | null {
  let raw: unknown;
  try { raw = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  if (!isRecord(raw) || typeof raw.is !== 'string') return null;
  return { isIt: raw.is === 'it', is: raw.is === 'larger' ? 'more' : raw.is === 'it' || raw.is === 'more' || raw.is === 'part' ? raw.is : 'other', isSolid: raw.clear === false, inside: String(raw.inside).slice(0, 300) };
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

/** The place, small, and what the cut covers there. */
function compared(photo: Pixels, asked: Box, one: Laid): { readonly small: Pixels; readonly cover: Uint8Array } {
  const { area, mask } = placeOf(photo, asked, one), gray = cut(photo, area), small = scaled(gray, COPY);
  mask.forEach((cover, p) => { gray.data[p * 4 + 3] = cover; });
  const { data } = scaled(gray, COPY);
  return { small, cover: Uint8Array.from({ length: small.width * small.height }, (_, p) => data[p * 4 + 3]!) };
}

/** A rim a shade fuller is the same outline to whoever looks; a hole that was filled is not. */
const SHADE = 24;
const isSame = (one: Uint8Array, other: Uint8Array): boolean => one.length === other.length && one.every((value, p) => Math.abs(value - other[p]!) <= SHADE);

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

export const cutOut: CutOut = async ({ box, photo, words: given }, ports, signal) => {
  const asked = within(box, photo), why: string[] = [], words = given.replace(WITH_LIGHT, '');
  if (asked.right - asked.left < LEAST_SIDE || asked.bottom - asked.top < LEAST_SIDE) return { ok: false, usd: 0, say: `cutOut “${words}”: The box holds nothing of the picture. A box is [left, top, right, bottom].` };
  if (LIGHT.test(words)) return { ok: false, usd: 0, say: `cutOut “${words}”: that is light on the ground and no thing with an edge. \`recolor(photo, thing, color)\` changes it along with its thing, \`shadow\` makes a new one, and \`imagine\` takes one away.` };
  let usd = 0;
  /** A cut that calls itself good is looked at too. */
  const eye: CutEye = async ({ page, ...question }, stop) => { const { text, usd: cost } = await ports.ask({ for: 'mask', model: 'small', page: EYE_PAGES[page], ...question }, stop); usd += cost; return text; };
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
  let graded: { readonly of: Nearly; readonly kept: Kept | null } | null = null;
  /** A cut that was refused for something small goes out with that said: before an outline is bought only one without a flaw, and any that will do once there is no other way. */
  const afterAll = async (isLast: boolean): Promise<Tooled<Thing> | null> => {
    const one = nearly;
    // A bought outline has its own way back, for nothing.
    if (!one || one.thing.exact) return null;
    if (graded?.of !== one) { const { kept, usd: cost } = await keptAfterAll(photo, asked, words, one, ports, signal); usd += cost; graded = { of: one, kept }; }
    const { kept } = graded;
    if (!kept || (kept.grade === 'small' && !isLast)) return null;
    const tell = kept.tell.replace(/[.\s]*$/u, ''), fault = one.thing.exact ? '' : sureCut({ photo, one: { left: kept.thing.box.left, top: kept.thing.box.top, pixels: kept.thing.pixels, thing: words } }), doubt = [tell, fault].filter(Boolean).join('; ');
    return { ok: true, usd, made: kept.thing, said: `${saidOf(words, kept.thing)}${tell ? `. All of it is there but for this: ${tell}. No other words or box give a better one, and an outline by eye is worse. The person reads of it beside the result, so \`answer\` says nothing of it` : ''}`, ...(doubt ? { doubt: `Please look close: ${doubt}.` } : {}) };
  };
  for (const by of [ports.cutout, ...(ports.cutoutElse ? [ports.cutoutElse] : []), ...(ports.paint ? ['paint' as const] : [])]) {
    const exact = by === 'paint';
    if (exact) { const free = await afterAll(false); if (free) return free; }
    if (exact && isCutOff) break;
    if (exact) before = ports.bought?.of(asked, reaches, words) ?? null;
    if (before && !before.cover) { why.push(`The image model was paid for its outline before (“${before.words}”), and nothing could be read from what it drew.`); break; }
    const ask = { photo, thing: words, box: asked }, one = exact ? await cutByMask({ ...ask, reaches }, cleared, signal) : await (ports.cut ?? cutFree)({ ...ask, eye, find: by, sam: ports.sam ?? null }, signal);
    const endsThere = one.ok && one.report.cutOff.length > 0;
    isCutOff = endsThere;
    if (one.ok) reaches = boxOf(one);
    let pixels = one.ok ? one.pixels : null, doubt = '';
    /** Refused, but not thrown away: whoever drew an outline by eye in its place may have made a worse one. Of two finders the one that came nearer to the thing counts, and of two alike the first. */
    const no = (is: Nearly['is'], reason: string): void => { why.push(reason); if (one.ok && pixels) drawn.push({ is, box: boxOf(one), pixels, foot: one.report.box.bottom, cutOff: one.report.cutOff, exact }); if (one.ok && pixels && !(exact && nearly) && (!nearly || nearTo(is) > nearTo(nearly.is))) nearly = { is, why: reason, thing: { box: boxOf(one), pixels, foot: one.report.foot?.y ?? one.report.box.bottom, cutOff: one.report.cutOff, exact } }; };
    if (!one.ok || !pixels || one.use === 'no') { no(null, one.ok ? one.say.join(' ') : one.say); continue; }
    if (exact) {
      // An outline that an image model drew is always looked at. It is paid: when nobody can look now, it stays, and the finished picture is looked at.
      const look = await askTwice(ports, { for: 'mask', model: 'small', page: PAGE, words: `The thing: ${words}.`, pictures: shown(photo, asked, one) }, readLook, signal).catch((error: unknown) => { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return { read: null, usd: 0 }; });
      usd += look.usd;
      // A bought outline comes back once more even against a look: that can be wrong. Another thing it is not.
      if (before && look.read && !look.read.isRight && (look.read.isIt || names(look.read.inside, words))) doubt = look.read.faults;
      else if (look.read && !look.read.isRight) { no(look.read.isIt ? 'it' : 'other', `A look at its outline says: ${look.read.see}.`); continue; }
      if (look.read?.isSolid) pixels = solid(photo, one);
    } else if (one.use === 'look') {
      // Which thing it is and whether it is whole are asked side by side: the second answer counts only for the very outline it was asked about.
      const early = compared(photo, asked, one), said = readWhole(early.small, early.cover, words, eye, signal);
      said.catch(() => undefined);
      const which = await askTwice(ports, { for: 'mask', model: 'small', page: WHICH, words: `The thing: ${words}.`, pictures: shown(photo, asked, one) }, readWhich, signal);
      usd += which.usd;
      if (!which.read?.isIt) { isCutOff = endsThere && !which.read; no(which.read ? which.read.is : null, which.read ? `A look at its outline says: inside it lies ${which.read.inside}.` : NOBODY); continue; }
      if (which.read.isSolid) pixels = solid(photo, one);
      // That tells which thing it is; whether it is whole and alone tells the look that compares part by part.
      const { cover, small } = pixels === one.pixels ? early : compared(photo, asked, { ...one, pixels }), whole = await (isSame(cover, early.cover) ? said : readWhole(small, cover, words, eye, signal));
      isCutOff = endsThere && whole?.isAlone !== false;
      if (!whole || whole.wrong) { no('it', whole ? `A close look at it says: ${whole.wrong!}` : NOBODY); continue; }
    }
    const made: Thing = { box: boxOf(one), pixels, foot: one.report.foot?.y ?? one.report.box.bottom, cutOff: one.report.cutOff, exact };
    const said = `${saidOf(words, made)}${before ? `. That outline was bought for “${before.words}” and is not paid again` : ''}`;
    // The finders share their mistakes and a look is small: last, the photo itself says whether the edge can be right.
    const fault = exact ? '' : sureCut({ photo, one });
    if (fault) return { ok: true, usd, made, said: `${said}. It was measured: ${fault}. Look at it there. The person reads of it beside the result, so \`answer\` says nothing of it`, doubt: `Please look close: ${fault}.` };
    return doubt ? { ok: true, usd, made, said: `${said}. A look at it says: ${doubt}. Look yourself: if that is so, go another way than cutOut; if not, use it. Either way let \`answer\` say it`, doubt: `The outline of ${words} was bought once and not again. A look at it found: ${doubt}.` } : { ok: true, usd, made, said };
  }
  const last = await afterAll(true);
  if (last) return last;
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
