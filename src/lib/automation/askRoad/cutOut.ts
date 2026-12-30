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
import { lookAtWhole, type CutEye } from '@/lib/automation/cutTool/cutEye';
import { isRecord } from '@/lib/guards';

import { coverOf, type BoughtOutline } from './boughtOutlines';
import { askTwice, type CutOut, type Thing } from './contract';
import { opaque } from './opaque';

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

interface OutlineLook { /** The thing that was asked for lies in it, whole or not. */ readonly isIt: boolean; readonly inside: string; readonly faults: string; readonly isRight: boolean; /** Nothing else is inside it. */ readonly isAlone: boolean; readonly isSolid: boolean; readonly see: string }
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
  return { isIt, inside: String(raw.inside), faults: String(raw.see).slice(0, 300), isRight: isIt && raw.whole === true && raw.only === true, isAlone: isIt && raw.only === true, isSolid: raw.solid === true, see: String(see).slice(0, 300) };
}

const boxOf = ({ left, pixels: { height, width }, top }: Laid): Box => ({ left, top, right: left + width, bottom: top + height });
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

/** Deeper inside than its edge it gets the photo's pixels in full. Where the photo ends it, there is no edge. */
function solid(photo: Pixels, { left, pixels, report: { cutOff }, top }: CutThing): Pixels {
  const { height, width } = pixels, data = pixels.data.slice(), deep = Math.max(3, Math.round(Math.max(width, height) / 90)), far = stepsTo((p) => pixels.data[p * 4 + 3]! < 25, width, height, deep + 1);
  for (let p = 0; p < far.length; p += 1) {
    const x = p % width, y = (p - x) / width, rim = Math.min(cutOff.includes('left') ? Infinity : x + 1, cutOff.includes('right') ? Infinity : width - x, cutOff.includes('top') ? Infinity : y + 1, cutOff.includes('bottom') ? Infinity : height - y);
    if (data[p * 4 + 3] === 255 || Math.min(far[p]!, rim) <= deep) continue;
    const from = ((y + top) * photo.width + x + left) * 4;
    data.set(photo.data.subarray(from, from + 3), p * 4); data[p * 4 + 3] = 255;
  }
  return { width, height, data };
}

const saidOf = (words: string, { box, cutOff, exact, foot }: Thing): string => `cutOut “${words}”: ${(box.right - box.left).toString()} × ${(box.bottom - box.top).toString()} at [${[box.left, box.top].join(', ')}], stands on y ${foot.toString()}${cutOff.length ? `, cut off by the photo itself at the ${cutOff.join(' and the ')}` : ''}${exact ? '; its edge came from the image model' : ''}`;

export const cutOut: CutOut = async ({ box, photo, words: given }, ports, signal) => {
  const asked = within(box, photo), why: string[] = [], words = given.replace(WITH_LIGHT, '');
  if (asked.right - asked.left < LEAST_SIDE || asked.bottom - asked.top < LEAST_SIDE) return { ok: false, usd: 0, say: `cutOut “${words}”: The box holds nothing of the picture. A box is [left, top, right, bottom].` };
  if (LIGHT.test(words)) return { ok: false, usd: 0, say: `cutOut “${words}”: that is light on the ground and no thing with an edge. \`recolor(photo, thing, color)\` changes it along with its thing, \`shadow\` makes a new one, and \`imagine\` takes one away.` };
  let usd = 0;
  /** A cut that calls itself good is looked at too. */
  const eye: CutEye = async (question, stop) => { const { text, usd: cost } = await ports.ask({ for: 'mask', model: 'small', ...question }, stop); usd += cost; return text; };
  /** What is the thing where an image model has made all else one flat color. */
  const cleared = async (here: Pixels, area: Box): Promise<Uint8Array | null> => {
    if (before) return coverOf(before, area);
    const from = opaque(here), fits = wholePart(from);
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
  let isCutOff = false, reaches: Box | null = null, before: BoughtOutline | null = null;
  for (const exact of ports.paint ? [false, true] : [false]) {
    if (exact && isCutOff) break;
    if (exact) before = ports.bought?.of(asked, reaches, words) ?? null;
    if (before && !before.cover) { why.push(`The image model was paid for its outline before (“${before.words}”), and nothing could be read from what it drew.`); break; }
    const ask = { photo, thing: words, box: asked }, one = exact ? await cutByMask({ ...ask, reaches }, cleared, signal) : await (ports.cut ?? cutFree)({ ...ask, eye, find: ports.cutout, sam: ports.sam ?? null }, signal);
    const endsThere = one.ok && one.report.cutOff.length > 0;
    isCutOff = endsThere;
    if (one.ok) reaches = boxOf(one);
    if (!one.ok || one.use === 'no') { why.push(one.ok ? one.say.join(' ') : one.say); continue; }
    let { pixels } = one, doubt = '';
    // An outline that an image model drew is always looked at. It is paid: when nobody can look now, it stays, and the finished picture is looked at.
    if (exact || one.use === 'look') {
      const look = await askTwice(ports, { for: 'mask', model: 'small', page: PAGE, words: `The thing: ${words}.`, pictures: shown(photo, asked, one) }, readLook, signal).catch((error: unknown) => { if (!exact || signal.aborted || !(error instanceof NoAnswer)) throw error; return { read: null, usd: 0 }; });
      usd += look.usd;
      isCutOff = endsThere && look.read?.isAlone !== false;
      // A bought outline comes back once more even against a look: that can be wrong. Another thing it is not.
      if (before && look.read && !look.read.isRight && (look.read.isIt || names(look.read.inside, words))) doubt = look.read.faults;
      else if (look.read ? !look.read.isRight : !exact) { why.push(look.read ? `A look at its outline says: ${look.read.see}.` : 'Nobody could say whether its outline is right.'); continue; }
      if (look.read?.isSolid) pixels = solid(photo, one);
      // The look at the outline tells which thing it is, and lets a rim pass that is half gone. The one that compares part by part does not.
      if (!exact) {
        const { cover, small } = compared(photo, asked, { ...one, pixels }), wrong = await lookAtWhole(small, cover, words, eye, signal);
        if (wrong) { why.push(`A close look at it says: ${wrong}`); continue; }
      }
    }
    const made: Thing = { box: boxOf(one), pixels, foot: one.report.foot?.y ?? one.report.box.bottom, cutOff: one.report.cutOff, exact };
    const said = `${saidOf(words, made)}${before ? `. That outline was bought for “${before.words}” and is not paid again` : ''}`;
    return doubt ? { ok: true, usd, made, said: `${said}. A look at it says: ${doubt}. Look yourself: if that is so, go another way than cutOut; if not, use it. Either way let \`answer\` say it`, doubt: `The outline of ${words} was bought once and not again. A look at it found: ${doubt}.` } : { ok: true, usd, made, said };
  }
  return { ok: false, usd, say: `cutOut could not get “${words}” whole and alone. ${why.join(' Then: ')} ${ports.bought?.of(asked, reaches, words) ? 'Its outline is paid for and is not bought again: other words or another box give the same one back. If the look was wrong, ask once more with words for just what lies inside; if it was right, let `imagine` change the photo first, and `answer` say what is missing.' : 'Give a box with all of it and a little ground on every side, name what belongs to it, or let `imagine` change the photo where it stands.'}` };
};
