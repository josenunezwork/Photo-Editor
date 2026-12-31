/** A step that nobody made: what comes nearest to it, and how code of one's own does what no step does. */
import { STEPS, TAKES } from './lineFront';

const PIXELS = 'photo.change((r, g, b, a) => { const gray = 0.3 * r + 0.59 * g + 0.11 * b; return [gray, gray, gray, a]; }), a rule of your own for each pixel';
/** Words that people and other libraries have for it. */
const NEAREST: readonly (readonly [names: string, way: string])[] = [
  ['vignette', 'photo.only((x, y) => Math.min(1, 2 * Math.hypot(x - 0.5, y - 0.5))).light(-0.6), darker by a rule of your own'],
  ['crop trim', "photo.fit('4:5', {keep: found[1]}) for a format, photo.own((p) => cut(p, {left, top, right, bottom})) for a box: finds and places go along"],
  ['rotate straighten', 'photo.turn(-3, {level: true})'], ['resize', 'photo.fit([1200, 1200])'], ['flip mirror', 'photo.own((picture) => …) that writes each row the other way round'],
  ['brightness brighten lighten darken exposure', 'photo.light(0.4), and darker below 0'], ['warmth temperature warm cool warmer cooler', 'photo.light({warmer: 0.3})'],
  ['contrast saturation saturate desaturate grayscale greyscale sepia invert levels curves tint posterize threshold', PIXELS], ['opacity alpha', 'photo.change((r, g, b, a) => [r, g, b, a * 0.5])'],
  ['recolor colour paint', "found[1].color('#2f6b46')"], ['remove delete erase', 'found[1].away()'], ['background backdrop newGround', "found[1].ground('#ffffff')"], ['defocus soften', 'photo.blur(0.4, {keep: found[1]})'],
  ['caption title addText', "photo.write('Sale', {keep: found[1]})"], ['logo stamp', "photo.print('logo.png', corners, {on: 'cloth'})"],
  ['overlay blend composite', 'const doc = newFile({width, height}); doc.add(await photo); doc.add(await other).blendMode = \'screen\'; open(doc.draw())'],
];
const WAYS = new Map(NEAREST.flatMap(([names, way]) => names.split(' ').map((name) => [name.toLowerCase(), way] as const)));
/**
 * A second word for a step, and the first one: a line takes both, does the first and writes the first down of itself. Told to nobody.
 * To tell the other word of a pair, turn the pair round here and rename the step in lineFront.ts: the compiler names every other place.
 */
export const SECOND = { text: 'write', erase: 'away', remove: 'away', recolor: 'color', background: 'ground', rotate: 'turn', replaceText: 'reword', match: 'like', export: 'save', place: 'add', paste: 'add', feather: 'soften', cutout: 'alone' } as const;
/** The other words for the step that this one names. */
export const sameAs = (step: string): readonly string[] => { const first = (SECOND as Readonly<Record<string, string>>)[step] ?? step; return [first, ...Object.entries(SECOND).flatMap(([second, its]) => (its === first ? [second] : []))].filter((name) => name !== step); };
/** Every name that a program calls behind a dot and that no step has: on a picture they are answered, too, for a picture itself holds no more than its pixels. */
export const strangeIn = (program: string): readonly string[] => [...new Set([...program.matchAll(/\.\s*([a-z]\w*)\s*\(/gu)].map(([, name]) => name!))].filter((name) => !(name in TAKES) && !(name in SECOND) && !(name in Object.prototype));

/** Letters put in, left out or changed; two that changed places are one slip. */
function slips(one: string, other: string): number {
  const rows = [Array.from({ length: other.length + 1 }, (_, n) => n)];
  for (let y = 1; y <= one.length; y += 1) {
    rows.push([y]);
    for (let x = 1; x <= other.length; x += 1) rows[y]!.push(Math.min(rows[y - 1]![x]! + 1, rows[y]![x - 1]! + 1, rows[y - 1]![x - 1]! + Number(one[y - 1] !== other[x - 1]), one[y - 1] === other[x - 2] && one[y - 2] === other[x - 1] ? (rows[y - 2]?.[x - 2] ?? Infinity) + 1 : Infinity));
  }
  return rows.at(-1)!.at(-1)!;
}
const ALLOWED = 0.34;
const near = (name: string, all: readonly string[]): string | undefined => all.map((one) => [one, slips(name.toLowerCase(), one.toLowerCase())] as const).filter(([one, many]) => many <= Math.max(1, Math.floor(Math.max(one.length, name.length) * ALLOWED))).sort((a, b) => a[1] - b[1])[0]?.[0];
export function noStep(name: string): Error {
  const known = WAYS.get(name.toLowerCase()), step = known ? undefined : near(name, STEPS) as keyof typeof TAKES | undefined;
  return new Error(`A line has no “${name}”. ${known ?? step ? `Nearest: ${known ?? TAKES[step!].like}. ` : ''}What no step does is code of your own: photo.own((picture, mask) => picture), or photo.change((r, g, b, a, x, y) => [r, g, b, a]) for each pixel. The steps are ${STEPS.join(', ')}.`);
}
/** Read where code asks what something is; they are no steps. */
const ASKED = new Set(['data', 'width', 'height', 'left', 'top', 'right', 'bottom', 'picture', 'toEdge', 'cx', 'cy', 'r', 'foot', 'cutOff', 'name', 'names', 'length', 'wrong', 'made', 'came', 'box', 'size', 'finally', 'toJSON', 'nodeType', 'tagName', 'asymmetricMatch', '$$typeof', '@@__IMMUTABLE_ITERABLE__@@', '@@__IMMUTABLE_RECORD__@@', '_isMockFunction']);
/** Behind a kind of thing: whoever asks it for a name that nobody made hears what there is, in place of “is not a function”. */
export function answering(prototype: object, says: (name: string) => Error): void {
  Object.setPrototypeOf(prototype, new Proxy(Object.prototype, { get: (own, name, whom) => { if (typeof name === 'string' && !(name in own) && !ASKED.has(name)) throw says(name); return Reflect.get(own, name, whom) as unknown; } }));
}
