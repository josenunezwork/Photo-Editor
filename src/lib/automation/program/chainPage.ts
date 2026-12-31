/**
 * The guide for programs of one line (kit/photoChain.ts): the same text for every wish, so that it stays kept in front of all of them. What is said
 * of answers and of the person's rights comes from `PAGE.md` word for word. Every example runs in chainPage.test.ts, so none can say what is not so.
 */
import { needsOf, writerPage } from './writerPage';
import type { ProgramTask } from './programTask';

/** `[wish, program]`. Places are of the small picture. */
export const CHAIN_EXAMPLES: readonly (readonly [wish: string, line: string])[] = [
  ['Our mug in dark green, the logo stays', "photo.find('the mug with its handle', [130, 90, 480, 420]).color('#1f4d3a', {keep: '#ffffff'})"],
  ['This bag in olive, the leather straps and buckles stay', "photo.find('the bag with its straps', [130, 60, 480, 420]).color('#6b6b3a')"],
  ['The jar in rust, its label stays', "photo.find('the jar with its lid', [130, 90, 480, 420]).color('#a4502f', {keep: find('the label', [180, 210, 400, 330])})"],
  ['The tablecloth in burgundy, things stand on it', "photo.only([0, 260, 640, 480]).color('#5c1a1f')"],
  ['The brown cloth in navy, the brown box on it stays', "photo.only([0, 0, 640, 480]).color('#22335a', {keep: find('the box', [210, 150, 430, 340])})"],
  ['The orange stripes of the towel in teal', "photo.part('#e2702a', [90, 60, 560, 430]).color('#1f7a78')"],
  ['The blue heel of the shoe in red, the same blue is on the wall', "photo.find('the shoe', [90, 60, 560, 430]).part('#3d6fa8').color('#b3272d')"],
  ['The gold pattern in silver gray', "photo.part('#c9a24b').color('#c4c6c8')"],
  ['White background', "photo.find('the lamp with its cord', [100, 40, 500, 440]).ground('#ffffff')"],
  ['The framed print on a plain warm gray wall', "photo.find('the framed print', [100, 40, 500, 440]).ground('#d8d2ca', {on: 'wall'})"],
  ['Without background, for our site', "photo.find('the lamp with its cord', [100, 40, 500, 440]).ground('transparent').save('lamp.png')"],
  ['A square picture for the shop, 1600 by 1600, on light gray', "photo.find('the vase', [100, 40, 500, 440]).ground('#f0f0f0', {width: 1600, height: 1600})"],
  ['A bit brighter', 'photo.light(0.4)'],
  ['Bitte etwas heller', "photo.light(0.4).say('Das Foto ist jetzt etwas heller.')"],
  ['Much too dark', 'photo.light(0.9)'],
  ['Everything looks yellow, the paper should be white', 'photo.light({white: [200, 300, 330, 380]})'],
  ['Make the left door darker', 'photo.only([60, 80, 200, 430]).light(-0.5)'],
  ['The plate in the middle a little lighter, softly', 'photo.only({cx: 320, cy: 240, r: 120}, {soft: 20}).light(0.3)'],
  ['Take the coin away', 'photo.away([[292, 300], [318, 288], [346, 298], [350, 326], [322, 342], [294, 330]])'],
  ['Take the pen and the two stains away', 'photo.away([[[120, 402], [240, 380], [246, 392], [124, 416]], [300, 410, 316, 422], {cx: 410, cy: 395, r: 8}])'],
  ['Our logo on the bag', "photo.print('logo.png', [[220, 180], [420, 186], [414, 380], [214, 372]], {on: 'cloth'})"],
  ['On white, 1200 by 1200, with New on it', "photo.find('the vase', [100, 40, 500, 440]).ground('#ffffff', {width: 1200, height: 1200}).write('New', {as: 'badge'})"],
  ['Put 30% off on it', "photo.write('30% off', {as: 'badge', keep: [130, 90, 480, 420]})"],
  ['Write Spring Sale and below it Until Sunday', "photo.write(['Spring Sale', 'Until Sunday'], {keep: [130, 90, 480, 420]})"],
  ['On the label it should say Honey Oat, not Amber Vanilla', "photo.reword([190, 220, 420, 260], 'Amber Vanilla', 'Honey Oat').say('The label says Honey Oat now. Please make sure that the picture matches what you sell.')"],
  ['It leans, make it straight', 'photo.turn(-3, {level: true})'],
  ['All of them a little brighter', 'photos.forEach((one) => one.light(0.3))'],
  ['The two upper drawers in sage, their labels stay', "for (const [at, label] of [[[[90, 60], [310, 64], [308, 150], [92, 146]], [180, 90, 220, 110]], [[[330, 64], [550, 60], [548, 146], [332, 150]], [420, 90, 460, 110]]]) photo.find('the drawer', at).color('#9caf88', {keep: find('the label', label)})"],
  ['Brighter, and the background white', "photo.light(0.4).find('the vase', [100, 40, 500, 440]).ground('#ffffff')"],
  ['The mug in blue and in green, two pictures', "for (const [name, color] of [['blue', '#2f5d9b'], ['green', '#3b6b4a']]) open('a.jpg').find('the mug with its handle', [130, 90, 480, 420]).color(color).save('mug-' + name + '.jpg')"],
];
/** For layered files; they run in kit/layerSet.test.ts. */
export const LAYER_EXAMPLES: readonly (readonly [wish: string, line: string])[] = [
  ['Each price one dollar up', "layers('menu.psd').set({'Price *': (was) => '$' + (Number(was.slice(1)) + 1)})"],
  ['Title Rice, the badge green, for Instagram as well', "layers('menu.psd').set({Title: 'Rice', Badge: '#2f6b46'}).sizes('4:5')"],
  ['Without the badge, call it summer', "layers('menu.psd').set({Badge: null}).save('summer.psd', 'summer.jpg')"],
  ['Der Titel soll Reis heißen', "layers('menu.psd').set({Title: 'Reis'}).say('Der Titel heißt jetzt Reis.')"],
  ['Is all of it large enough to read?', "layers('menu.psd').check({smallest: 14})"],
];

const CALLS = [
  "`photo` the one given photo, open already · `open('b.jpg')` one of several by its name · `photos` all of them",
  '**Where.** Every place is read off the small picture beside this text, just as you see it there: a box `[left, top, right, bottom]`, an outline `[[x, y], [x, y], …]` or a circle `{cx, cy, r}`. Never `seen(…)` in such a line',
  "`.find('the jar with its lid', box)` a thing, cut out whole: the box holds all of it with some ground on every side, the words say which thing and what belongs to it, never its ground. When it stopped because the thing cannot be cut out: an outline of your own in place of the box, 8 to 60 points close round it, a corner each",
  "`.part('#e2702a', place)` all that has this color there, about as you see it: letters, stripes, a pattern, one figure of several. Without a place on the thing that `find` found, or in all of the photo",
  '`.only(place, {soft: 20})` the next steps change nothing outside of it; `soft` lets them fade out over so many pixels',
  '**What.** Each step works on what stands before it, and a line may have several',
  "`.color('#2f6b46', {keep})` light, folds and shine stay, and so does by itself what has another color: print, leather, metal, a zipper. After `find` a thing, after `part` that color, after `only` a cloth, wall or table with things on it. `keep` only for what is of a like color or has several: `find('the label', box)`, fine print by its color, or a list",
  "`.ground('#ffffff', {on, width, height})` a plain new ground after `find`, with a soft shadow, the thing as large and where it was; `on: 'wall'` only for what hangs or lies seen from above, `on: false` without shadow. `'transparent'` for none. With `width` and `height` a picture of that size, the thing large in its middle",
  '`.light(0.4)` brighter: 0.3 a touch, 0.6 clearly, 0.9 much too dark, below 0 darker. `.light({white: place})` takes a tint out by a place that is white in truth',
  '`.away(place, {keep})` the ground goes on in its place, free: an outline of 8 to 40 points close around the thing and its shadow, a box or a circle for something small, or one list of all that goes. `keep`: places of what stands near. Not for what hides a part of something else: there `await imagine(…)`, below',
  "`.print('logo.png', corners, {on, size, at, keep})` a logo or label from a file, along the face and in its light. `on: 'flat'` (box, card, book) with the 4 corners of that whole face, `'cloth'` (bag, shirt, cushion) with 4 corners of the free cloth as it leans: top left, top right, bottom right, bottom left. `'round'` (mug, bottle, candle) with 6 points on its straight body: top left, top middle, top right, bottom right, bottom middle, bottom left. `size`: 'small', 'medium', 'large'; `at: 'spot'` when they name a spot. No logo file: ask for it",
  "`.write(lines, {as, at, keep, was, width, height})` their words exactly as they gave them, a title and lines below it. `keep`: what nothing may lie on, goods, faces and print, or a list, `[]` when there is none; not needed after `find`, whose thing stays free. `as`: 'badge', 'price' with `was`, 'tag', 'caption', 'strip'; `at: 'top right'`, `color: '#c62828'` and for a badge `shape: 'round'` only when they name them",
  "`.reword(place, 'old words', 'new words')` one printed line on a thing, the old words as they are printed, the box close around that line; '' takes it off · `.turn(degrees, {level: true})` clockwise, about what it leans; its own lines then stand upright and level, and no empty corners are left",
  "`.save('name.jpg')` only when they name a file or want several: else it is saved beside the photo. What was done is said by itself, in English. `.say('…')` in its place, one short sentence, when they write another language, and when something could not be done as they asked",
];
const FIRST = [
  '# One line is the program',
  "Answer with one ```js block. Nearly every wish is one line that begins with `photo`: say where, then what. For a layered file it begins with `layers`: say which layer, then what it is now. Nothing is read, saved, reckoned or answered by you: `photo.find('the mug with its handle', [130, 90, 480, 420]).color('#1f4d3a')` is a whole program. No comments, no `await`, no variables in it.",
].join('\n');

/** One text for both guides: what the page says of `layers`. */
const OF_LAYERS = /^`layers\('.*$/mu;
/** The person's rights, told once and in one place: these lines of the page hold for every program. */
const HOLDS_ALWAYS = /^`answer\(\{say.*$|^`console\.log.*$/gmu;
export function chainPage(page: string): string {
  const index = writerPage(page, new Set()), always = index.match(HOLDS_ALWAYS) ?? [], rest = index.replace(HOLDS_ALWAYS, '').replace(/^# .*\n+/u, '').replace(/\n{3,}/gu, '\n\n').trim();
  return [
    FIRST, CALLS.join('\n'), `**A layered file.** ${OF_LAYERS.exec(page)?.[0] ?? ''}. \`.say('…')\` as for a photo`,
    `**Examples**\n${[...CHAIN_EXAMPLES, ...LAYER_EXAMPLES].map(([wish, line]) => `- ${wish}: \`${line}\``).join('\n')}`,
    `**Asking, refusing, answering a question.** Only then you write \`answer\` yourself, and no line that changes something:\n${always.join('\n')}`,
    `# When no line does it\nThen write a program with these commands, in which you save and \`answer\` yourself; \`photo\` is the photo there, too, read already. Lines that begin with \`photo\` may stand in it; they run at its end.\n${rest}`,
  ].join('\n\n');
}
/** For a program that stopped: what its wish needs of the commands, explained. */
export function chainRest(page: string, task: ProgramTask): string {
  const needs = needsOf(task), index = writerPage(page, new Set());
  const listed = new Set(index.split('\n'));
  return writerPage(page, needs).split('\n').filter((line) => !listed.has(line)).join('\n').replace(/\n{3,}/gu, '\n\n').trim();
}
