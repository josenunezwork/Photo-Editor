/** Things that were cut out, each alone on a picture of the same size: one ground, one margin, one line to stand on, and all as large to the eye. What one gets does not depend on the others. */
import type { Doc } from './kit';
import { enlargeWithDetail } from './enlarge';
import { evenScale, fadesOn, heavyOf, type Heavy } from './heavy';
import { checkedPicture, colorName, cut, fill, inkBox, inRange, readColor, type Rgb } from './pictures';
import { shadow, stand, tallest, type Named } from './setting';
import { diesOut } from './shadowDiesOut';
import { leanOf } from './standing';
import type { Size } from './lineFront';
import { pixelsOf } from './lineGiven';
import { hangs } from './thingWords';
import { told, type Told } from './told';

export type NewFile = (size: { width: number; height: number }) => Doc;
export interface StandSetOptions { readonly size?: Size; /** '#rrggbb' or 'transparent'. */ readonly ground?: string; /** What stays free on all sides, a share of the shorter one. */ readonly margin?: number; /** Left out, each goes by what it is: a ring or a shirt hangs in the middle, a jar stands. */ readonly on?: 'floor' | 'wall'; /** Share of the height of the line all stand on; on a wall, of the line their middles hang on. */ readonly line?: number }

/** Of the shorter side: what stays free, and how much more of it below the feet, where the shadow lies. */
const MARGIN = 0.1, BELOW = 0.04;
/** More bytes of finished pictures do not lie in memory side by side. */
const MOST_BYTES = 400e6;
/** In a set a thing that is small in its photo is enlarged past what stays quite sharp, so many times that much: a little soft is better than lost in an empty square. */
const SOFTER = 1.9;
/** On a line of its own a hanging thing may get so much smaller than in the middle before it is said. */
const SMALL = 0.8;

export const nameOf = (thing: Named, n: number): string => `“${thing.name ?? `Thing ${(n + 1).toString()}`}”`;
const listed = (all: readonly string[]): string => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}` : all[0] ?? '');

/** The size and the ground, as both commands take them. */
export function readPage(called: string, size: Size | undefined, ground: string, usual: readonly [number, number]): { readonly width: number; readonly height: number; readonly color: Rgb | null; readonly groundSaid: string } {
  const { height, width } = pixelsOf(called, size ?? usual, { width: usual[0], height: usual[1] });
  for (const [side, value] of [['width', width], ['height', height]] as const) if (!Number.isInteger(inRange(value, 100, 12_000, `${called}: the ${side} in size`))) throw new Error(`${called}: the ${side} in size is a whole number of pixels, not ${String(value)}.`);
  const color = ground === 'transparent' ? null : readColor(ground);
  return { width, height, color, groundSaid: color ? `on ${colorName(color)}` : 'on a clear ground' };
}

/** Each thing with how heavy it looks; refused when one of them cannot be set free on a ground. */
export function readThings(called: string, example: string, given: readonly Named[], on: 'floor' | 'wall' | undefined, canCutOff: boolean): { readonly things: readonly Named[]; readonly heavy: readonly Heavy[]; readonly uncut: readonly boolean[] } {
  if (!Array.isArray(given) || !given.length) throw new Error(`${called} takes a list of things that were cut out, like ${example}.`);
  if (on !== undefined && on !== 'floor' && on !== 'wall') throw new Error(`${called}: on is 'floor' (they stand) or 'wall' (they hang, or are seen from above), not ${String(on)}.`);
  const things = given as readonly Named[],
    // `cutOut` may hand over a box in place of a cut that is still being made: it has a foot, as every cut has, and is no whole photo.
    uncut = things.map((thing) => { const { data } = checkedPicture(thing); if ('foot' in thing) return false; for (let at = 3; at < data.length; at += 4) if (data[at]! < 128) return false; return true; });
  const whole = uncut.flatMap((is, n) => (is ? [nameOf(things[n]!, n)] : []));
  if (whole.length && on !== 'wall') throw new Error(`${listed(whole)}: this is a whole photo with its ground, no thing that was cut out. Cut it first: const jar = await cutOut(photo, 'the jar', box), then ${example}. If it is a flat thing that fills its picture, like a poster, take on: 'wall'.`);
  const sides = things.map((thing) => (thing.cutOff ?? []).filter((side) => !(canCutOff && side === 'bottom'))), cutOff = sides.flatMap((all, n) => (all.length ? [`${nameOf(things[n]!, n)} (${all.join(' and ')})`] : []));
  if (cutOff.length) throw new Error(`${listed(cutOff)}: the photo ends there, so the thing is not whole and one would see the straight cut. Have the rest drawn first with \`imagine\`, or leave ${cutOff.length > 1 ? 'them' : 'it'} out and say so in \`answer\`.`);
  return { things, heavy: things.map(heavyOf), uncut };
}

/** What has to be said of a thing however it is set. */
export function signsOf(thing: Named, heavy: Heavy, called: string, on: 'floor' | 'wall', color: Rgb | null): string[] {
  const lean = on === 'floor' ? Math.round(leanOf(thing)) : 0;
  return [
    ...(color && fadesOn(heavy, color) ? [`${called} has nearly the color of the ground, so its edge is hard to see: ${color.every((value) => value > 235) ? "ground: '#ececea' shows it better" : 'another ground shows it better'}.`] : []),
    ...(lean ? [`${called} leans by ${Math.abs(lean).toString()} degrees, as it did in its photo: turn(thing, ${(-lean).toString()}) before this sets it upright.`] : []),
  ];
}

/** Set down, however far it is enlarged. */
function setDown(thing: Named, { height: tall }: Heavy, how: { readonly height: number; readonly centerX: number; readonly foot: number }): Named {
  if (how.height <= tallest(thing)) return stand(thing, how);
  const own = cut(thing, inkBox(thing)), by = how.height / tall, large = enlargeWithDetail(own, { width: Math.round(own.width * by), height: Math.round(own.height * by) });
  return stand({ ...large, left: 0, top: 0, ...(thing.name === undefined ? {} : { name: thing.name }), ...(thing.cutOff === undefined ? {} : { cutOff: thing.cutOff }) }, how);
}

export function standSet(newFile: NewFile, given: readonly Named[], { ground = '#ffffff', line, margin, on, size }: StandSetOptions = {}): (Named & Told)[] {
  const called = '`standSet(things, {size: [1600, 1600]})`', { color, groundSaid, height, width } = readPage(called, size, ground, [1600, 1600]), { heavy, things, uncut } = readThings(called, 'standSet([jar, cup], {size: [1600, 1600]})', given, on, true);
  if (things.length * width * height * 4 > MOST_BYTES) throw new Error(`${called}: ${things.length.toString()} pictures of ${width.toString()} × ${height.toString()} are too many at once. Go through the photos one by one, it comes out just the same, since the size of a thing does not depend on the others: for each, const [one] = standSet([thing], {size: [${width.toString()}, ${height.toString()}]}), then savePicture(one, name).`);
  const short = Math.min(width, height), free = margin === undefined ? short * MARGIN : short * inRange(margin, 0, 0.45, `${called}: margin`, 'It is a share of the shorter side: 0.1 is a tenth.');
  const stands = line === undefined ? undefined : height * inRange(line, 0.2, 1, `${called}: line`, 'It is a share of the height: 0.9 is near the lower edge.');
  const places = things.map((thing) => {
    // What its photo ends below has no foot to stand on: only the edge of the picture hides the cut.
    const isCut = thing.cutOff?.includes('bottom') === true, way = isCut ? 'floor' as const : on ?? (hangs(thing.name) ? 'wall' as const : 'floor' as const), at = way === 'wall' ? (on === 'wall' ? stands : undefined) ?? height / 2 : stands ?? height - free - short * BELOW;
    return { isCut, way, at, frame: { width: width - free * 2, height: isCut ? height - free : way === 'wall' ? 2 * (Math.min(at, height - at) - free) : at - free } };
  });
  if (!places.every(({ frame }) => frame.height > 10)) throw new Error(`${called}: with that margin and that line there is no room for the things. Leave both out.`);
  const wanted = heavy.map((own, n) => own.height * evenScale(own, places[n]!.frame)), sharp = things.map((thing, n) => (wanted[n]! > heavy[n]!.height ? tallest(thing) : Infinity));
  const least = Math.min(...sharp.map((one, n) => one / wanted[n]!)), smaller = least < 0.97 && short * least >= 400 && margin === undefined && line === undefined ? `, or, for all of them, size: [${[width, height].map((side) => (Math.floor(side * least / 10) * 10).toString()).join(', ')}]` : '';
  return things.map((thing, n) => {
    const own = heavy[n]!, name = nameOf(thing, n), { at, isCut, way } = places[n]!, wrong = signsOf(thing, own, name, way, color), tall = Math.min(wanted[n]!, sharp[n]! * SOFTER), isEven = tall >= wanted[n]! * 0.97;
    if (uncut[n]) wrong.push(`${name} fills its whole picture, so it was taken as a flat thing with straight edges: if one sees its old ground, cut it out first.`);
    if (tall > sharp[n]! * 1.03) wrong.push(`${name} is only ${own.width.toString()} × ${own.height.toString()} pixels in its photo, so it is ${isEven ? '' : `${Math.round((1 - tall / wanted[n]!) * 100).toString()} % smaller than the others look and still `}a little soft at this size: a larger photo of it would mend that${smaller}.`);
    if (way === 'wall' && stands !== undefined && at !== height / 2) {
      const inMiddle = own.height * evenScale(own, { width: width - free * 2, height: height - 2 * free });
      if (wanted[n]! < inMiddle * SMALL) wrong.push(`${name} is only ${Math.round(wanted[n]! / inMiddle * 100).toString()} % as large as there is room for: on a wall \`line\` is where its middle hangs, not its foot, and so near to an edge less has room. Leave line out, or take on: 'floor'.`);
    }
    if (isCut) wrong.push(`${name} is cut off below in its photo, so it rises from the lower edge and does not stand on the line of the others.`);
    const set = setDown(thing, own, { height: tall, centerX: width / 2, foot: isCut ? height + 1 : way === 'wall' ? at + tall / 2 : at }), doc = newFile({ width, height });
    if (color) doc.add(fill(width, height, ground), { name: 'Ground' });
    if (!isCut) { const under = diesOut(shadow(set, { on: way }), set, { width, height }, way); doc.add(under, { name: under.name, empty: true }); }
    doc.add(set, { name: thing.name ?? 'Thing' });
    return { ...told(doc.draw(), { said: `${name} is alone ${groundSaid}, ${isCut ? 'rising from the lower edge' : way === 'wall' ? 'in the middle' : 'standing'}, ${isEven ? 'and looks as large as the other things made by this rule' : 'as large as its photo allows'}.`, sure: 0.92 - wrong.length * 0.2, wrong }), ...(thing.name === undefined ? {} : { name: thing.name }) };
  });
}
