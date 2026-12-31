/** A step that nobody made: what comes nearest to it, and how code of one's own does what no step does. The words of a step under each front, and what an older name says once it has left the scope. */
import type { Front } from '@/lib/automation/programBox/programBox';

import { STEPS, TAKES, TAKES_4 } from './lineFront';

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
/** Second words of front 4 alone, and the steps they mean: a slider by the names that photo apps have for it, and what a writer types who does not have the first word at hand. Only a word that means one step and takes just what that one takes: `darken` counts the other way, and `crop` could be two steps. */
export const SECOND_4 = { brightness: 'light', brighten: 'light', exposure: 'light', saturate: 'saturation', vibrance: 'saturation', temperature: 'warmth', sharp: 'sharpen', desaturate: 'grayscale', point: 'label', callout: 'label',
  lighten: 'light', warmer: 'warmth', greyscale: 'grayscale', delete: 'away', colour: 'color', backdrop: 'ground', defocus: 'blur', mirror: 'flip', annotate: 'label', stroke: 'outline', addText: 'write' } as const;
/** Under front 4 the first word of these steps is the other one of its pair: a line of that front writes it down of itself and says it, and takes the word of front 3 as a second one. */
export const FIRST_4 = { write: 'text', away: 'erase', color: 'recolor', ground: 'background', turn: 'rotate', reword: 'replaceText', like: 'match', add: 'place', soften: 'feather', alone: 'cutout' } as const satisfies { readonly [F in (typeof SECOND)[keyof typeof SECOND]]?: { readonly [S in keyof typeof SECOND]: (typeof SECOND)[S] extends F ? S : never }[keyof typeof SECOND] };
/** A step by the word of its front. */
export const stepWord = (front: Front, step: string): string => (front === 4 ? (FIRST_4 as Readonly<Record<string, string>>)[step] ?? step : step);
/** Of a word that is not the first one of its step under front 4, that first one. */
const FIRST_OF: Readonly<Record<string, string>> = { ...FIRST_4, ...Object.fromEntries(Object.entries({ ...SECOND, ...SECOND_4 }).map(([second, step]) => [second, stepWord(4, step)] as const).filter(([second, first]) => second !== first)) };
/** All words of front 4 that a line takes for another one. */
export const TAKEN_FOR: readonly string[] = Object.keys(FIRST_OF);
/** For whoever wrote a program that did its work: how the words it was taken by are first spelled. Null where all are. */
export function spelledFirst(words: Iterable<string>): string | null {
  const all = [...words].map((word) => `\`.${word}\` as \`.${FIRST_OF[word]!}\``);
  return all.length ? `Taken: ${all.join(', ')}. These are the first words of those steps.` : null;
}
/** The step that a word names, by either word of its pair. */
export const stepNamed = (word: string): string => (SECOND as Readonly<Record<string, string>>)[word] ?? word;
const WORDS_4 = Object.keys(FIRST_4).join('|');
/** Where a sentence of a line means such a step: behind a line and its dot, and as the first word of a refusal. A `doc.add(…)`, an option `color` and the words of a person are none. */
const SPOKEN = new RegExp(String.raw`(?<=(?:\bphoto|\bfront|[\])\s(,:]|^)\.)(?:${WORDS_4})(?!\w)|^(?:${WORDS_4})(?=[ :])`, 'gu');
/** How the kit's own commands name themselves in what they refuse, and the same in a line of front 4. */
const COMMANDS: readonly (readonly [says: RegExp, now: string])[] = [
  [/^(?:Careful: ){2,}/gu, 'Careful: '],
  [/what cutOut(?: or (?:traced|imagine))? gave(?: of (?:it|that photo|this photo))?/gu, 'a line'], [/put `await` before cutOut/gu, 'put `await` before it'], [/const (\w+) = await cutOut\(photo, .*?\)(?=[;.`]|$)/gu, 'const $1 = await found[1].cutout'], [/await cutOut\(photo, [^()]*\)/gu, 'found[1]'],
  [/seen with its longer side 640/gu, 'seen with its longer side 1000'], [/kit's cut, resize, turn and change/gu, 'kit\'s cut, resize and change'], [/await readPicture, fill, words, cut, resize, turn, change, layer\.picture\(\) and draw\(\)/gu, 'await open(\'b.jpg\'), fill, words, cut, resize, change, px and draw()'],
  [/\bseen\(photo, (\[[^()]*?\])\)/gu, '$1'], [/\bseen\(photo, …\)/gu, 'the places as you see them'],
  [/\bstand\(thing, \{[^{}]*\}\)/gu, 'background(color, {size, at, fills})'], [/\bshadow\(thing, \{ on \}\)/gu, 'background(color, {on})'], [/\bshadow\(thing, \{(\w+)\}\)/gu, 'shadow: $1'], [/\bshadow\(thing, /gu, 'photo.shadow('],
  [/\bprintOn\(photo, /gu, 'photo.print('], [/\bwrite\(photo, /gu, 'photo.text('], [/\bpoint\(photo, \[\{to: /gu, 'photo.label([{at: '], [/\breword\(photo, place, /gu, 'photo.only(place).replaceText('],
  // Whole sentences whose way is another one under front 4, or none.
  [/For a Photoshop file use await openFile\(path\), then doc\.draw\(\) for its picture\./gu, "A Photoshop file is layers('menu.psd'), in lines of its own."], [/For the words in a Photoshop file use await openFile\(path\), then layer\.text\./gu, "The words of a Photoshop file stand in its layers: layers('menu.psd').set({Title: 'Rice'})."],
  [/Layered files open with await openFile\(name\)\./gu, "A layered file is layers('menu.psd')."], [/ All else is code of your own: const doc = await openFile\('menu\.psd'\)\./gu, ''], [/ In code of your own: const f = await laidFlat\(await photo, corners\), then f\.picture, f\.at\(place\) and f\.back\(edited\)\./gu, ''],
  [/(?: Longer lists go| Put it) into a file: saveFile\(text, name\)\./gu, ''], [/ Save it with saveFile\(text, "name\.csv"\) and say what it is\./gu, " Say in say('…') what it comes to."],
  [/is a picture: await readPicture\(path\)\./gu, 'is a picture: open(name) is a line for it.'], [/read a file with await readPicture\(name\)/gu, 'open(name) is that file as a line'], [/and await readPicture\((it\.names\[1\])\) reads it/gu, 'and open($1) is that one'],
  [/In a loop write `await savePicture\(…\)` and `await doc\.saveCopy\(…\)`/gu, "In a loop write `await photo.save('name.jpg')`"], [/savePicture\(doc\.draw\(\), path\)/gu, "open(doc.draw()).save('name.jpg')"],
  [/Give it as cutOut gave it of this very photo; to set it elsewhere take `stand`\./gu, "Take it from this very photo; elsewhere it is set by found[1].background('#ffffff', {size: [1600, 1600], at: [0.5, 0.9]})."], [/, or cut the thing out with `cutOut` and recolor that\./gu, ", or name the thing: photo.find('the shirt', [left, top, right, bottom]).recolor('#2f6b46')."],
  [/takes what cutOut or maskOf gave of this photo/gu, 'takes a thing that was found in this photo'], [/takes given photos and a line, as they are/gu, 'takes given photos, what was found in them and what imagine gave, as they are'], [/`keep` and `clear` take a line, as it gave it/gu, '`keep` takes a thing as it was found'],
  [/^cutOut “/gu, 'find “'], [/^(Careful: )cutOut “/gu, '$1find “'], [/`?\bcutOut\(photo, words, box\)`?/gu, "photo.find('the jar with its lid', [left, top, right, bottom])"], [/Mend it first: const m = maskOf\(photo, thing\), then m\.without\(m\.flood\(\[x, y\]\)\) for what does not belong to it and m\.join\(maskOf\(photo, box\)\.flood\(\[x, y\]\)\) for what is missing, and give m here\./gu, 'Mend it first, behind the find: .without([left, top, right, bottom]) for what does not belong to it, .join([left, top, right, bottom]) for what is missing.'],
  [/Nothing can be built on it before it is mended: maskOf\(photo, thing\) and then \.without\(…\), \.join\(…\) or \.flood\(…\), or another way to the thing\./gu, 'Nothing can be built on it before it is mended: .without(place) or .join(place) behind the find, or an outline of your own in place of the box.'],
  [/Lay it on (one first|another one): maskOf\(photo, await kept\(('[^']*')\)\)(?:\.\w+\(…\))?/gu, 'Lay it on $1: photo.only(kept($2))'], [/maskOf\(photo, await kept\(('[^']*')\)\)/gu, 'photo.only(kept($1))'],
  [/^(save takes) no options, and not (.*?)\. Like .*$/gu, "$1 names alone, and not $2. A file under so many kB: photo.fit([2496, 1560], {weight: 480}).save('mug.jpg')."],
  [/^flood\(\[x, y\]\): there is no even place there/gu, 'find([x, y]): there is no even patch of one color at that spot'], [/ Begin at a smoother spot, or take an outline, or a rough cutOut of what lies there\./gu, " Name what lies there, with a box around all of it, photo.find('the cap', [left, top, right, bottom]), or give an outline close round it."],
  [/like\(photo, other, \{ground: true\}\) needs the thing, or it would change along with the ground: like\(photo, found\[1\], other\)\./gu, "photo.match(other, {ground: true}) needs the thing, or it would change along with the ground: found[1].match('other.jpg', {ground: true})."], [/\blike\(photo, thing, other(?:, )?/gu, 'match(other, '], [/\blike\(…, /gu, 'match(other, '], [/match\(other, \)/gu, 'match(other)'],
  [/variants\(pattern, list, \{put: \{'layer': 'column'\}\}\)/gu, "layers('menu.psd').each('list.csv', (row) => ({'layer': row['column']}))"], [/hide it or draw a new one with shadow\(\)/gu, 'hide it'],
  [/lay turn\(it, (-?[\d.…]+)\) on a level ground, and do not `keep` it/gu, "rotate it, found[1].rotate($1).background('#ffffff'), and do not `keep` it"], [/: turn\(thing, (-?[\d.…]+)\) before this/gu, ': .rotate($1) before this'],
  [/([Ll]et|say so in) `answer`/gu, '$1 `say`'], [/answer with did: 'ask'/gu, "ask with ask('…')"], [/Say so with did: 'ask'/gu, "Say so with ask('…')"],
  [/`?\bstraight\(photo, corners, \{ width, height \}\)`?/gu, 'photo.laidFlat(corners, (front) => …)'], [/\bthrough\(photo, \{(?:flat|\$?…): …?\}\)/gu, 'photo.laidFlat(corners, (front) => …)'], [/\bthrough\(photo, \{(\w+): (?:corners|…)\}(?:, \(front, at\) => …)?\)/gu, 'photo.laidFlat({$1: corners}, (front) => …)'], [/`traced\(photo, ('[^']*'), (?:seen\(photo, )?(\[\[x, y\], \[x, y\], …\])\)?\)`/gu, '`photo.find($1, $2)`'],
  [/(?<![.\w])blur\(photo, /gu, 'photo.blur('], [/(?<![.\w])blur\(…, /gu, 'photo.blur(…, '], [/(?<![.\w])fit\(photo, /gu, 'open(picture).fit('], [/(?<![.\w])recolor\(…, /gu, 'found[1].recolor(…, '],
  // A line that begins with `Careful` names itself by the step.
  [/^Careful: moved: /gu, 'Careful: '], [/^(Careful: )?like: /gu, '$1match: '], [/^(Careful: )?clear: /gu, '$1erase: '],
  [/savePicture writes \.png, \.jpg, \.webp or \.tif\. For layers use doc\.saveCopy\(path\)\./gu, "save writes .png, .jpg, .webp or .tif, like .save('light.jpg'). A file with layers is put together: const doc = newFile({width, height}); doc.add(picture, {name: 'Photo'}); doc.saveCopy('name.psd')."], [/^fixLight takes/gu, 'light takes'], [/^(Careful: )?newGround: /gu, '$1background: '], [/ Do this one with openFile, or in Photoshop\./gu, ' Do this one in Photoshop.'], [/, or a rough cutOut of what lies there/gu, ", or name what lies there: photo.find('the cap', [left, top, right, bottom])"], [/, where there is cutOut, the thing it gives as the place/gu, ' a find as the place'], [/, as cutOut gives one,/gu, ', as await found[1].cutout is,'],
  [/\bfind\(photo, \[left, top, right, bottom\]\)|\bfind\(\[left, top, right, bottom\]\), find\(\[x, y\], '#e8e0d0'\)/gu, "photo.find('the jar with its lid', [left, top, right, bottom])"],
  // What the app's own tools answer.
  [/\bcutOut could not get “/gu, 'find could not get “'],
  [/clear what `cutOut` gives of it\./gu, "take the whole thing away, photo.find('the cup', [left, top, right, bottom]).erase()."], [/`clear\(photo, maskOf\(photo, thatPlace\)\.letters\(\)\)`/gu, '`photo.only(thatPlace).letters().erase()`'], [/`recolor\(photo, thing, color\)`/gu, "`found[1].recolor('#2f6b46')`"], [/so `answer` says nothing of it/gu, 'so nothing has to be said of it'], [/, `shadow` makes a new one,/gu, ', `.shadow({strength: 0.5})` makes a new one,'],
  [/, with `cutOut` or `traced`, and keep that\./gu, ", photo.find('the patch', [left, top, right, bottom]), and keep that."],
  [/\bnewGround\(photo, things?, /gu, 'found[1].background('], [/\bpartOf\(photo, place, /gu, 'photo.only(place).part('], [/\brecolor\(photo, (?:thing|box), /gu, 'found[1].recolor('], [/\bfixLight\(photo(?:, )?/gu, 'photo.light('], [/\bclear\(photo, /gu, 'photo.erase('],
];
/** What a line tells its writer, in the words of its front. */
export const inWordsOf = (front: Front, text: string): string => (front === 4 ? COMMANDS.reduce((said, [says, now]) => said.replace(says, now), text).replace(SPOKEN, (word) => FIRST_4[word as keyof typeof FIRST_4]) : text);
/** The work of a step. What it refuses, at once or later, it says in the words of its front; under front 3 that is as it stands. */
export function spoken<T>(front: Front, work: () => T): T {
  if (front === 3) return work();
  try { const made = work(); return (made instanceof Promise ? made.catch((error: unknown) => { throw retold(error); }) : made) as T; } catch (error) { throw retold(error); }
}
export const retold = (error: unknown): unknown => { if (error instanceof Error) error.message = inWordsOf(4, error.message); return error; };
/** The same for all that an object of the kit does for a program: a new file is one. */
export function spokenAll<T extends object>(one: T): T {
  const names = Object.getOwnPropertyNames(Object.getPrototypeOf(one)).filter((name) => name !== 'constructor' && typeof Object.getOwnPropertyDescriptor(Object.getPrototypeOf(one), name)?.value === 'function');
  return Object.defineProperties(one, Object.fromEntries(names.map((name) => { const own = (one as Record<string, unknown>)[name] as (...given: unknown[]) => unknown; return [name, { configurable: true, value: (...given: unknown[]): unknown => spoken(4, () => own.apply(one, given)) }]; })));
}
/** The other words for the step that this one names. */
export const sameAs = (step: string): readonly string[] => { const first = (SECOND as Readonly<Record<string, string>>)[step] ?? step; return [first, ...Object.entries(SECOND).flatMap(([second, its]) => (its === first ? [second] : []))].filter((name) => name !== step); };
/** Every name that a program calls behind a dot and that no step has: on a picture they are answered, too, for a picture itself holds no more than its pixels. */
export const strangeIn = (program: string, front: Front = 3): readonly string[] => [...new Set([...program.matchAll(/\.\s*([a-z]\w*)\s*\(/gu)].map(([, name]) => name!))].filter((name) => !(name in TAKES) && !(name in SECOND) && !(front === 4 && (name in TAKES_4 || name in SECOND_4)) && !(name in Object.prototype));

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
export function noStep(name: string, front: Front = 3, /** `px` has it. */ isInLibrary = false): Error {
  if (front === 4 && name === 'found') return new Error("A line has no “found”: that is only of the one open photo. A thing of another file is found by its words, open('b.jpg').find('the vase'), and where only one stands there each step takes it by itself.");
  if (isInLibrary && !WAYS.has(name.toLowerCase())) return new Error(`A line has no “${name}”, and the library has: px.${name}(…), by itself on what a line gives, or for a step of your own in photo.own((picture, mask) => px.${name}(picture, …)), where a picture counts its own pixels.`);
  const told = STEPS.map((one) => stepWord(front, one)), known = WAYS.get(name.toLowerCase()), nearest = known ? undefined : near(name, told), step = nearest === undefined ? undefined : STEPS[told.indexOf(nearest)];
  return new Error(inWordsOf(front, `A line has no “${name}”. ${known ?? step ? `Nearest: ${known ?? TAKES[step!].like}. ` : ''}What no step does is code of your own: photo.own((picture, mask) => picture), or photo.change((r, g, b, a, x, y) => [r, g, b, a]) for each pixel. The steps are ${told.join(', ')}.`));
}
/** Read where code asks what something is; they are no steps. */
const ASKED = new Set(['data', 'width', 'height', 'left', 'top', 'right', 'bottom', 'picture', 'toEdge', 'cx', 'cy', 'r', 'foot', 'cutOff', 'name', 'names', 'length', 'wrong', 'made', 'came', 'box', 'size', 'finally', 'toJSON', 'nodeType', 'tagName', 'asymmetricMatch', '$$typeof', '@@__IMMUTABLE_ITERABLE__@@', '@@__IMMUTABLE_RECORD__@@', '_isMockFunction']);
/** Behind a kind of thing: whoever asks it for a name that nobody made hears what there is, in place of “is not a function”. */
export function answering(prototype: object, says: (name: string, /** Who was asked. */ whom: unknown) => Error): void {
  Object.setPrototypeOf(prototype, new Proxy(Object.prototype, { get: (own, name, whom) => { if (typeof name === 'string' && !(name in own) && !ASKED.has(name)) throw says(name, whom); return Reflect.get(own, name, whom) as unknown; } }));
}

/**
 * The older names that have left the scope under front 4, each with how its job is spelled there. Under that front such a name is bound only to say
 * this; under front 3 every one of them runs as before. Told to nobody.
 */
export const LEFT_SCOPE_4: Readonly<Record<string, string>> = {
  cutOut: "photo.find('the jar with its lid', [left, top, right, bottom]) finds a thing by its words and a box around all of it; `await` its .cutout for the thing alone, its .mask for its mask.",
  traced: "photo.find('the jar', [[x, y], [x, y], [x, y]]) takes an outline of your own as it is.",
  maskOf: 'await photo.find(…).mask is the mask of a thing, await photo.only(place).mask that of a place.',
  clear: 'photo.only(place).erase() takes away what lies there, found[1].erase() a thing.',
  recolor: "It is a step of a line: found[1].recolor('#2f6b46').",
  partOf: "photo.find(…).part('#e2702a') is what of a thing has that color, photo.part('#e2702a') all of it in the photo.",
  fixLight: 'photo.light(0.4) is lighter, photo.light({white: place}) takes a tint out, photo.light({warmer: 0.3}) is warmer.',
  newGround: "found[1].background('#ffffff') puts a thing on a new ground.",
  blur: 'It is a step of a line: photo.blur(0.4, {keep: found[1]}).',
  like: "It is a step of a line: found[1].match('other.jpg').",
  moved: 'found[1].scale(1.2) makes a thing larger on its spot, found[1].move(40, 0) sets it elsewhere.',
  printOn: "photo.print('logo.png', corners, {on: 'cloth'}) prints a logo on a face of a thing.",
  reword: "It is a step of a line: photo.only([left, top, right, bottom]).replaceText('old words', 'new words').",
  write: "It is a step of a line: photo.text('Sale', {keep: found[1]}).",
  point: "photo.label([{at: [688, 469], say: 'Handle'}], {keep: found[1]}) names the parts of a thing, photo.arrow([80, 90], found[1]) points at one, photo.measure([100, 80], [100, 700], '28 cm') says how long it is.",
  through: 'photo.laidFlat(corners, (front) => front.erase(place)) lays a slanted or round face flat, works on it and puts it back.',
  laidFlat: 'It is a step of a line: photo.laidFlat(corners, (front) => front.erase(place)).',
  straight: 'photo.laidFlat(corners, (front) => front.erase(place)) works on a slanted face laid flat, and puts it back.',
  inLight: "found[1].match('other.jpg') puts a thing into the light of another photo.",
  learnLook: "photo.match('other.jpg') takes the light and the tint of another photo.",
  withLook: "photo.match('other.jpg') takes the light and the tint of another photo.",
  turn: 'photo.rotate(-3, {level: true}) turns a photo, open(picture).rotate(90) a picture of your own.',
  fit: "It is a step of a line: photo.fit('4:5'), photo.fit([1600, 1600]).",
  widen: 'photo.fit([1600, 1200]) gives a photo another format or size, with more ground where it needs some.',
  stand: "found[1].background('#ffffff', {size: [1600, 1600]}) sets a thing alone on a picture of a size; several: together([found[1], found[2]]).",
  shadow: "found[1].background('#ffffff', {shadow: 0.5}) casts the shadow of a thing on its new ground, {shadow: false} none; found[1].shadow({strength: 0.5}) gives it one where it stands.",
  tallest: "A line sizes a thing by itself: found[1].background('#ffffff', {fills: 0.8}). How large it is in the photo: (await found[1].facts).box.",
  arrange: 'together([found[1], found[2]], {size: [1600, 1200]}) sets several things down as one picture.',
  row: 'together([found[1], found[2]], {gap: 0.05}) sets several things side by side.',
  sheet: "together([found[1], found[2]], {labels: ['A', 'B']}) sets several things down with their names. Whole photos side by side are a page: const doc = newFile({width, height}); doc.add(await open('a.jpg'), {left, top}); open(doc.draw()).save('sheet.jpg').",
  inset: "photo.place(picture, {at: 'top right', fills: 0.3}) lays a picture on a photo; a detail of the photo itself is await photo.only([left, top, right, bottom]).cutout.",
  things: 'found is what stands in the photo, by its number from 1 on; photo.find([x, y]) is what stands at a spot.',
  readPicture: "open('b.jpg') is that photo as a line, and await open('b.jpg') its pixels.",
  openFile: "layers('menu.psd') is a layered file in lines of its own; open('b.jpg') is a photo.",
  savePicture: "A line saves its picture: photo.light(0.4).save('light.jpg'), open(picture).save('name.png').",
  saveFile: "A line saves its picture, .save('name.jpg'), and say('…') tells the person. A text or a list cannot be saved here.",
  rename: "A line names what it saves: photo.save('new-name.jpg').",
  answer: "say('…') tells the person, ask('…') asks them, refuse('…') says why not.",
  seen: 'A place is written as you see it, with nothing around it: photo.only([left, top, right, bottom]).',
  variants: "layers('menu.psd').each('list.csv', (row) => ({Title: row.name, Photo: row.photo})).save('{name}.jpg') makes a file for each row of a list.",
  layered: "photo.text(['Spring Sale', 'Until Sunday'], {keep: found[1]}) sets words on a photo; a layered file comes from layers('menu.psd').",
  showGiven: 'await photo is the picture, and await photo.facts what was measured of it.',
  showVariants: 'await photo is the picture, and await photo.facts what was measured of it.',
  showCameOut: 'await photo is the picture, and await photo.facts what was measured of it.',
  handedBack: 'What a program gives back with `return` is taken by itself.',
  mendedThere: 'A small fault is mended by whoever looks at the result, not by a program.',
};
/** What such a name says to whoever calls it under front 4; `now`: its row. */
export const noCommand = (name: string, now: string): Error => new Error(`There is no command “${name}”. ${now}`);
