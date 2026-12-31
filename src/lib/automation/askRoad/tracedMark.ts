/**
 * An outline drawn by eye says which thing goes; where that thing ends, the free finder on this device sees better. Its line takes the
 * outline's place only where both mean the same thing: it goes no farther from it than an eye is off.
 */
import { cut, scaled } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { roomy } from '@/lib/automation/cutTool/found';
import { grown } from '@/lib/automation/cutTool/grown';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { ToolPorts } from './contract';

/** The part it sees, in pixels of its long side, and the room around the outline. */
const SEES = 1008, ROOM = 0.3;
/** An eye is off by so much of the photo's long side; so much of the outline lies within that of what is seen, and what is seen is so much of it at least. */
const OFF = 0.018, REACHED = 0.85, LEAST = 0.4;
/** The free finder's cover from which a place is thing, of 255. */
const SOLID = 96;
/** And from which it is surely another one. */
const SURE = 200;
/** A piece smaller than this share of the thing is a crumb. */
const CRUMB = 0.002;

/** A cut as exact as this leaves the soft rim of the thing standing, a hair around where it was: so much of the photo's long side goes along, and some pixels at least. */
const HAIR = 0.0016, LEAST_HAIR = 2;
/** What goes on past the outline and hangs on the thing is a piece of it, up to so large a share of it: the end of a cable, the tip of a brim. More is another thing that touches it. */
const GOES_ON = 0.12;
/** A box holds ground, too. A piece of what is seen is meant when so much of it lies in the box; and together they fill so much of the box, and reach over so much of its width and height, at least: a box is drawn around its thing. */
const MEANT = 0.5, FILLS = 0.06, REACHES = 0.5;
/** A box is drawn with room around its thing. What runs into more of its edge than this share, or is less than `CLEARLY` thing for the finder (of 255) in more of it than that, is not told well: several things, glass, or one of them cut through. */
const AT_EDGE = 0.04, CLEARLY = 235, UNCLEAR = 0.08;

/** `beside`: other things near by that stand out like it. Nobody named them, and they stay. */
export interface Traced { readonly thing: Uint8Array; readonly beside: Uint8Array }
/** `isSure`: the thing stands free in its box, and the finder tells it clearly. */
export interface InBox extends Traced { readonly isSure: boolean }
interface Look { readonly area: Box; readonly part: Pixels; readonly small: Pixels; readonly by: number; readonly cover: Uint8Array; /** The mark, on `small`. */ readonly drawn: Uint8Array }
/** The free finder's look at a mark and the room around it; null where it has no answer or the mark is empty. */
async function lookAt(photo: Pixels, mark: Uint8Array, cutout: ToolPorts['cutout'], signal: AbortSignal): Promise<Look | null> {
  const { width } = photo, box = { left: width, top: photo.height, right: 0, bottom: 0 };
  mark.forEach((is, p) => { if (is) { const x = p % width, y = Math.floor(p / width); box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); } });
  if (box.right <= box.left) return null;
  const area: Box = roomy(box, ROOM, photo), part = cut(photo, area), small = scaled(part, SEES), by = small.width / part.width;
  const at = (p: number): number => (area.top + Math.min(part.height - 1, Math.floor((Math.floor(p / small.width) + 0.5) / by))) * width + area.left + Math.min(part.width - 1, Math.floor((p % small.width + 0.5) / by));
  // It takes all that stands out for one thing: only what lies at the mark counts.
  const cover = await cutout(small, signal).catch((error: unknown) => { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; });
  signal.throwIfAborted();
  return cover && { area, part, small, by, cover, drawn: Uint8Array.from({ length: small.width * small.height }, (_, p) => mark[at(p)]!) };
}
const count = (one: Uint8Array): number => one.reduce((sum, is) => sum + is, 0);
/** What was found on the small part, in the photo. `isNear`: what is no neighbor for certain. */
function laidBack({ width, height }: Pixels, { area, by, cover, small }: Look, isThing: (p: number) => boolean, isNear: (p: number) => boolean): Traced {
  const thing = new Uint8Array(width * height), beside = new Uint8Array(width * height);
  for (let y = area.top; y < area.bottom; y += 1) for (let x = area.left; x < area.right; x += 1) { const p = Math.min(small.height - 1, Math.floor((y - area.top + 0.5) * by)) * small.width + Math.min(small.width - 1, Math.floor((x - area.left + 0.5) * by)); if (isThing(p)) thing[y * width + x] = 1; else if (cover[p]! >= SURE && !isNear(p)) beside[y * width + x] = 1; }
  const whole = grown(thing, width, height, Math.max(LEAST_HAIR, Math.round(HAIR * Math.max(width, height))));
  return { thing: whole.map((is, p) => (beside[p] ? 0 : is)) as Uint8Array<ArrayBuffer>, beside };
}

/** `mark`: 1 inside of one outline. The same, as exact as the free finder sees it; null where it sees another thing, or none. */
export async function tracedMark(photo: Pixels, mark: Uint8Array, { cutout }: Pick<ToolPorts, 'cutout'>, signal: AbortSignal): Promise<Traced | null> {
  const look = await lookAt(photo, mark, cutout, signal);
  return look && alongIn(photo, look);
}
/** Of an outline of what goes: a loose one, drawn around the loops of a cable, holds ground as a box does. */
export async function goingIn(photo: Pixels, mark: Uint8Array, { cutout }: Pick<ToolPorts, 'cutout'>, signal: AbortSignal): Promise<Traced | null> {
  const look = await lookAt(photo, mark, cutout, signal);
  return look && (alongIn(photo, look) ?? meantIn(photo, mark, look));
}
/** Adds to what was `found` the short ends of it that go on. */
function withEnds(found: Uint8Array, isSeen: (p: number) => boolean, width: number, height: number): void {
  const past = labelComponents(found.map((is, p) => Number(!is && isSeen(p))), width, height), hangs = new Set<number>(), most = GOES_ON * count(found);
  for (let p = 0; p < found.length; p += 1) if (found[p]) for (const to of [p % width ? p - 1 : p, p % width < width - 1 ? p + 1 : p, p - width, p + width]) if (past.labels[to]) hangs.add(past.labels[to]!);
  const ends = new Set(past.components.filter(({ id, pixels }) => hangs.has(id) && pixels <= most).map(({ id }) => id));
  past.labels.forEach((id, p) => { if (ends.has(id)) found[p] = 1; });
}
function alongIn(photo: Pixels, look: Look): Traced | null {
  const { by, cover, drawn, small: { height, width } } = look, off = Math.max(3, Math.round(OFF * Math.max(photo.width, photo.height) * by)), near = grown(drawn, width, height, off), found = Uint8Array.from<number>(cover, (value, p) => (value >= SOLID && near[p] ? 1 : 0)), beside = grown(found, width, height, off);
  if (drawn.reduce((sum, is, p) => sum + (is & beside[p]!), 0) < REACHED * count(drawn) || count(found) < LEAST * count(drawn)) return null;
  withEnds(found, (p) => cover[p]! >= SOLID, width, height);
  const { components, labels } = labelComponents(found, width, height), least = CRUMB * count(found), crumbs = new Set(components.filter(({ pixels }) => pixels < least).map(({ id }) => id));
  return laidBack(photo, look, (p) => found[p] === 1 && !crumbs.has(labels[p]!), (p) => near[p] === 1);
}

/** `mark`: 1 inside of one box. The thing that the box was drawn around, and what stands beside it; null where the free finder sees none that fits the box. */
export async function thingIn(photo: Pixels, mark: Uint8Array, { cutout }: Pick<ToolPorts, 'cutout'>, signal: AbortSignal): Promise<InBox | null> {
  const look = await lookAt(photo, mark, cutout, signal);
  return look && meantIn(photo, mark, look);
}
function meantIn(photo: Pixels, mark: Uint8Array, look: Look): InBox | null {
  const { cover, drawn, small: { height, width } } = look, { components, labels } = labelComponents(Uint8Array.from<number>(cover, (value) => (value >= SOLID ? 1 : 0)), width, height), into = new Uint32Array(components.length + 1), all = count(drawn), sides = (is: (p: number) => boolean): readonly [number, number] => { let l = width, t = height, r = 0, b = 0; for (let p = 0; p < drawn.length; p += 1) if (drawn[p] && is(p)) { const x = p % width, y = (p - x) / width; l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); } return [r - l, b - t]; };
  for (let p = 0; p < drawn.length; p += 1) if (drawn[p]) into[labels[p]!]! += 1;
  const meant = components.filter(({ id, pixels }) => into[id]! >= MEANT * pixels), most = meant.reduce((sum, { pixels }) => sum + pixels, 0), mine = new Set(meant.filter(({ pixels }) => pixels >= CRUMB * most).map(({ id }) => id));
  if (most < FILLS * all) return null;
  const [wide, high] = sides(() => true), [long, tall] = sides((p) => mine.has(labels[p]!));
  if (long < REACHES * wide || tall < REACHES * high) return null;
  // Two things that touch are one for the finder: of what goes on past the box only a short end belongs to the thing in it.
  const found = drawn.map((is, p) => Number(is && mine.has(labels[p]!)));
  withEnds(found, (p) => mine.has(labels[p]!), width, height);
  const seen = laidBack(photo, look, (p) => found[p] === 1, () => false), across = photo.width;
  let edge = 0, cut = 0;
  mark.forEach((is, p) => { if (is && !(p % across && mark[p - 1] && (p + 1) % across && mark[p + 1] && mark[p - across] && mark[p + across])) { edge += 1; cut += seen.thing[p]!; } });
  return { ...seen, isSure: cut <= AT_EDGE * edge && found.reduce((sum, is, p) => sum + Number(is && cover[p]! < CLEARLY), 0) <= UNCLEAR * count(found) };
}
