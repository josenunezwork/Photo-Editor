/**
 * The guide for programs of one line (kit/photoChain.ts): one text, the same for every wish, so that it stays kept in front of all of them. A further
 * part comes only with the kind of file, a layered one or several photos (partsFor), never by the words of a wish. Every other command of the kit
 * stands in it by its name; it is explained once a program that used it has stopped (chainRest). What is said of answers and of the person's rights
 * comes from `PAGE.md` word for word. Every example runs in chainPage.test.ts, so none can say what is not so.
 */
import { leftOut, writerPage } from './writerPage';
import type { ProgramTask } from './programTask';

/** What a person says, and the whole program for it; places are of the small picture. */
export type Example = readonly [wish: string, line: string];
export const CHAIN_EXAMPLES: readonly Example[] = [
  ['Our mug in dark green, the logo stays', "found[1].color('#1f4d3a')"],
  ['The jar in rust, its label stays', "found[1].color('#a4502f', {keep: find('the label', [180, 210, 400, 330])})"],
  ['The blue heel of the shoe in red, the same blue is on the wall', "found[1].part('#3d6fa8').color('#b3272d')"],
  ['This bag in olive, the leather straps and buckles stay', "photo.find('the bag with its straps', [130, 60, 480, 420]).color('#6b6b3a')"],
  ['The stripe of many blues in gold', "photo.find('the stripe', [[250, 140], [272, 148], [258, 230], [266, 330], [244, 334], [236, 232]]).color('#c9a24b', {all: true})"],
  ['The brown cloth in navy, the brown box on it stays', "photo.only([0, 0, 640, 480]).color('#22335a', {keep: found[2]})"],
  ['White background', "found[1].ground('#ffffff')"],
  ['Without background, for our site', "found[1].ground('transparent').save('mug.png')"],
  ['The framed print on a plain warm gray wall', "photo.find('the framed print', [100, 40, 500, 440]).ground('#d8d2ca', {on: 'wall'})"],
  ['On white, 1200 by 1200, with New on it', "found[1].ground('#ffffff', {size: [1200, 1200]}).write('New', {as: 'badge'})"],
  ['The mug in dark green and the bowl beside it in rust', "found[1].color('#1f4d3a').find(found[2]).color('#a4502f')"],
  ['As 4:5 for Instagram', "photo.fit('4:5')"],
  ['A banner, 2400 by 1000, the cup on the right and the wall goes on to the left, for our words', 'found[1].fit([2400, 1000], {at: [0.8, 0.9]})'],
  ['For the feed, for a story and wide for the shop page; it is a room with a chair', "photo.fit(['4:5', 'story', 'wide'], {keep: [210, 120, 400, 410]})"],
  ['Take the pen and the two stains away', 'photo.away([[[120, 402], [240, 380], [246, 392], [124, 416]], [300, 410, 316, 422], {cx: 410, cy: 395, r: 8}])'],
  ['The spoon beside the cup should go', 'photo.away(found[2], {keep: found[1]})'],
  ['Our logo in the middle of the bag', "photo.print('logo.png', [[220, 180], [420, 186], [414, 380], [214, 372]], {on: 'cloth', at: [0.5, 0.5]})"],
  ['Write Spring Sale and below it Until Sunday', "photo.write(['Spring Sale', 'Until Sunday'], {keep: found[1]})"],
  ['On the label it should say Honey Oat, not Amber Vanilla', "photo.reword([190, 220, 420, 260], 'Amber Vanilla', 'Honey Oat').say('The label says Honey Oat now. Please make sure that the picture matches what you sell.')"],
  ['Bitte etwas heller', "photo.light(0.4).say('Das Foto ist jetzt etwas heller.')"],
  ['Everything looks yellow, the paper should be white', 'photo.light({white: [200, 300, 330, 380]})'],
  ['Warmer light, but the mug keeps its color', 'photo.without(found[1]).light({warmer: 0.3})'],
  ['The room behind it out of focus', 'photo.blur(0.4, {keep: found[1]})'],
  ['It leans, make it straight', 'photo.turn(-3, {level: true})'],
  ['In blue and in green, two pictures', "for (const [name, color] of [['blue', '#2f5d9b'], ['green', '#3b6b4a']]) found[1].color(color).save('mug-' + name + '.jpg')"],
];
/** Lines together with code of the program's own. */
export const MIXED_EXAMPLES: readonly Example[] = [
  ['Darker toward the right, softly, for words there', 'photo.only((x) => x * x).light(-0.6)'],
  ['Dyed from teal at the top to coral at the bottom', "found[1].color((x, y) => mix('#2a7f86', '#e8735a', y))"],
  ['All in black and white, only the shoes keep their color', 'photo.without(found[1]).change((r, g, b, a) => { const gray = 0.3 * r + 0.59 * g + 0.11 * b; return [gray, gray, gray, a]; })'],
  ['Three lights side by side to choose from', [
    'const three = await Promise.all([0.2, 0.4, 0.7].map((by) => photo.light(by))), {width, height} = three[0], all = newFile({width: width * 3, height});',
    'three.forEach((one, n) => all.add({...one, left: n * width, top: 0}));',
    "open(all.draw()).save('three-lights.jpg').say('A touch lighter, clearly lighter and very light, from left to right.')",
  ].join('\n')],
];
/** For several photos: things are found by `find` there, since nothing is numbered. */
export const SEVERAL_EXAMPLES: readonly Example[] = [
  ['All of them a little brighter', 'photos.forEach((one) => one.light(0.3))'],
  ['Both on the same white, 1200 square', "const how = {size: [1200, 1200]};\nopen('a.jpg').find('the mug with its handle', [130, 90, 480, 420]).ground('#ffffff', how);\nopen('b.jpg').find('the jar', [150, 80, 460, 430]).ground('#ffffff', how)"],
];
/** For layered files; they run in kit/layerSet.test.ts. */
export const LAYER_EXAMPLES: readonly Example[] = [
  ['Each price one dollar up', "layers('menu.psd').set({'Price *': (was) => '$' + (Number(was.slice(1)) + 1)})"],
  ['Title Rice, the badge green, for Instagram as well', "layers('menu.psd').set({Title: 'Rice', Badge: '#2f6b46'}).sizes('4:5')"],
  ['Without the badge, call it summer', "layers('menu.psd').set({Badge: null}).save('summer.psd', 'summer.jpg')"],
  ['Der Titel soll Reis heißen', "layers('menu.psd').set({Title: 'Reis'}).say('Der Titel heißt jetzt Reis.')"],
  ['The photo in it a touch brighter', "layers('menu.psd').set({Photo: (was) => was.light(0.3)})"],
  ['Is all of it large enough to read?', "layers('menu.psd').check({smallest: 14})"],
];

const listed = (examples: readonly Example[]): string => examples.map(([wish, line]) => (line.includes('\n') ? `- ${wish}:\n\`\`\`js\n${line}\n\`\`\`` : `- ${wish}: \`${line}\``)).join('\n');
const GUIDE = `# One line is the program
Answer with one \`\`\`js block. Nearly every wish is one line: say where, then what. The photo is open, places are as you see them, the result is saved and the person is told, all by itself: \`found[1].color('#1f4d3a')\` is a whole program. No comments, no \`await\`, no \`answer\` in such a line.

**Where**
- \`found[2]\` what stands in the photo is found already when a picture beside this text shows it with numbers. Take it whenever one of them is what they mean: its rim lies on the edges of the photo. Nearly right: \`found[2].join(found[3])\`, \`.join([left, top, right, bottom])\`, \`.without(…)\`, \`.grow(1)\`, \`.shrink(1)\`, \`.rim()\` lays its rim anew along the edge. \`photo.without(found[2])\` is all but it.
- \`photo.find('the jar with its lid', box)\` a thing without a number, cut out whole: the box holds all of it with some ground on every side, the words say what belongs to it, never its ground. It refuses when nothing of that name is in the box, when the box cuts it off, and when its rim cannot be told from the ground; then, and for one thing in front of another just like it: an outline of your own in place of the box, 8 to 60 points close round it, a corner each; a ring is the outer outline and then \`.without(inner)\`, five petals are a list of five outlines. Not for one color of a thing: that is \`part\`.
- \`photo.part('#e2702a', place)\` all that has this color there, about as you see it: letters, stripes, a pattern. After a thing it looks only on that thing. Not for a whole thing in light and shade, and not for what shimmers in several colors, an opal, a melange: that is \`find\` with an outline.
- \`photo.only(place, {soft: 20})\` the next steps change nothing outside of it, and fade out over so much; after a thing only that part of it. \`photo.only((x, y) => x)\` by a rule of your own, how much from 0 to 1.

A place is read off the small picture, just as you see it there, and stays good behind \`turn\` and in a new size: a box \`[left, top, right, bottom]\`, an outline \`[[x, y], [x, y], …]\` or a circle \`{cx, cy, r}\`, or a list of these. Never \`seen(…)\` in a line. \`soft\`, \`grow\` and \`rim\` count its pixels, too. In a rule \`x\` and \`y\` go from 0 to 1, over the thing in \`color\` and \`change\`, over the whole picture in \`only\` and \`ground\`.

**What**
- \`.color('#2f6b46', {keep})\` its light, folds and shine stay, and so does by itself what has another color: print, leather, metal, a zipper. So most lines need no \`keep\`: only for what is of a like color as the thing, or has several colors: a number, a \`find\`, or a list; print too fine for that by its color, \`'#ffffff'\`; never a bare box. Name all parts that change, a lamp with its cord. A dark color asked for is a dark hex: \`#22335a\` is navy, \`#2f5d9b\` is not. In place of the color a rule. \`{all: true}\` when what has another color inside it changes, too: an opal, a melange, a pattern.
- \`photo.light(0.4)\` brighter: 0.3 a touch, 0.6 clearly, 0.9 much too dark, below 0 darker. “This one” is the photo. \`.light({white: place})\` takes a tint out by a truly white place. \`.light({warmer: 0.3})\` a touch warmer, below 0 cooler; white and skin hold.
- \`photo.blur(0.4, {keep: found[1]})\` the ground out of focus, more the farther behind; 0.2 a touch. Seen from above or before a wall: \`{depth: false}\`. A place alone, a face, a number plate: \`photo.only(place).blur(0.8)\`. A person's loose hair may keep a rim: say so then.
- \`.ground('#ffffff')\` a new ground; the thing stays as large and where it was, with its shadow. \`{size: [1200, 1200]}\` or \`{size: '4:5'}\` a picture of that size, the thing large in its middle; \`{fills: 0.6, at: [0.5, 0.9]}\` only when they say how large or where, \`at\` is its foot. \`{shadow: 0.5}\` weaker, \`{shadow: false}\` none, \`{on: 'wall'}\` for what hangs or lies seen from above. In place of the color \`'transparent'\`, a rule, or a picture: \`open('table.jpg')\`.
- \`.away(place, {keep})\` it goes, and the ground goes on there, free: an outline of 8 to 40 points close around it and its shadow, a box or circle for something small, a number, or one list of all that goes. \`keep\`: what stands near. Not for what hides a part of something else: there \`await imagine(…)\`, which costs money.
- \`.write(lines, {as, at, keep, was})\` their words exactly as they gave them, a title and lines below it. \`keep\`: what nothing may lie on, goods, faces and print, \`[]\` when there is none; not needed after \`found[1]\` or \`find\`, whose thing stays free. \`as\`: 'badge', 'price' with \`was\`, 'tag', 'caption', 'strip'; \`at: 'top right'\`, \`color\` and for a badge \`shape: 'round'\` only when they name them.
- \`.print('logo.png', corners, {on, size, at, keep})\` a logo or label from a file, along the face and in its light. \`on: 'flat'\` (box, card, book) with the 4 corners of that whole face, \`'cloth'\` (bag, shirt, cushion) with 4 corners of the free cloth as it leans: top left, top right, bottom right, bottom left. \`'round'\` (mug, bottle, candle) with 6 points on its straight body: top left, top middle, top right, bottom right, bottom middle, bottom left. \`size\`: 'small', 'medium', 'large'; \`at: [0.5, 0.5]\` the middle of the corners, and it stays there; \`at: 'spot'\` when they name a spot. No logo file: ask for it.
- \`.reword(place, 'old words', 'new words')\` one printed line on a thing, the old words as they are printed, the box close around that line; '' takes it off. Not for new words on a photo: that is \`write\`.
- \`photo.turn(degrees, {level: true})\` the whole photo clockwise, about what it leans; its own lines then stand upright, and no empty corner is left.
- \`.fit('4:5')\`, \`.fit(1600, 1600)\` the same photo in another format or size, or a list, a file for each: even ground goes on, else it is cropped, words are not cut. \`keep\`: what must stay whole, always in a room or on a set table; after \`find\` it is that thing. \`at: [0.8, 0.9]\` where its foot stands, as in \`ground\`: so words get room beside it. \`margin: 0.1\` free ground around it, \`weight: 300\` at most so many kB. Last in a line. Not for a new ground: that is \`ground\` with a \`size\`.
- \`.save('name.jpg')\` the picture as it is at that point: only when they name a file or want several, then each needs a save of its own. What was done is said by itself, in English. \`.say('…')\` in its place, one short sentence, when they write another language, and when something could not be done as they asked.

What a line made is measured. Patches, a rest of the old color or a thing out of its place are not saved: you hear what is wrong and where, then mend it or go another way.

Several changes of one picture are one line, or one line each: they come one behind the other into the same file.

**Lines are steps for your own code, too.** \`photo\` stays the photo, so lines stand in loops and conditions. \`await line\` gives its picture (\`width\`, \`height\`, \`data\`, four bytes a pixel), which goes on like \`photo\` and into every command; its \`wrong\` lists what was found wrong. \`await line.mask\` what the line is for (\`data\`, 0 to 255), \`await line.sure\` how much of its rim lies on an edge, \`await line.parts\` the \`ground\`, \`shadow\` and \`thing\` of a new ground. \`found\` is a list from 1 on: \`for (const one of found)\`. A mask, a line or a picture of your own goes wherever a place, a \`keep\`, a ground, a shadow or a logo goes. \`.change((r, g, b, a, x, y) => [r, g, b, a])\` a rule for each pixel there, \`.own((picture, mask) => picture)\` any step of your own; behind \`only\` it shows only there: \`photo.only(place, {soft: 20}).own(() => earlier)\` lays a picture you kept back over that place.

**What they say, and the whole program**
${listed(CHAIN_EXAMPLES)}

**Lines and own code together**
${listed(MIXED_EXAMPLES)}`;

/** The person's rights, told once and in one place: these lines of the page hold for every program. */
const HOLDS_ALWAYS = /^`answer\(\{say.*$|^`console\.log.*$/gmu, OF_LAYERS = /^`layers\('.*$/mu;
export function chainPage(page: string): string {
  const index = writerPage(page, new Set()), always = index.match(HOLDS_ALWAYS) ?? [], rest = index.replace(HOLDS_ALWAYS, '').replace(/^# .*\n+/u, '').replace(/\n{3,}/gu, '\n\n').trim();
  return [
    GUIDE,
    `**Asking, refusing, answering a question.** Only then you write \`answer\` yourself, and no line that changes something:\n${always.join('\n')}`,
    `# When no line does it\nThen write a program with these commands, in which you save and \`answer\` yourself; \`photo\` is the photo there, too, read already. Lines may stand in it; they run at its end.\n${rest}`,
  ].join('\n\n');
}
/** A photo as the first look names it (kit/looks.ts), which tells a logo beside it apart. */
const PHOTO = /\.(?:png|jpe?g|webp|tiff?|heic|avif|bmp|gif): photo\b/giu;
/** What the kind of the files adds to the guide; it stands behind it, in front of the wish. */
export function partsFor(page: string, { about }: Pick<ProgramTask, 'about'>): string {
  const isLayered = /\.ps[db]\b/iu.test(about), isSeveral = !isLayered && (about.match(PHOTO)?.length ?? 0) > 1;
  return isLayered ? `**A layered file**: the line begins with \`layers\`. ${OF_LAYERS.exec(page)?.[0] ?? ''} \`.say('…')\` as for a photo. Where the name of a photo goes, a line or a picture of your own goes, too: \`open('b.jpg')\` is a photo beside the file, a line like \`photo\`. A function gets the old words, or of a photo layer its old picture as a line, and what it gives back lies where that lay; places in it are those of the whole file as you see it, and a layer without ground is that thing already.\n${listed(LAYER_EXAMPLES)}`
    : isSeveral ? `**Several photos**: \`photos\` are all of them, \`open('b.jpg')\` is one by its name, each a line of its own like \`photo\`, saved beside its photo by itself. Nothing is numbered: things are found by \`find\`. The same ground, size and place in all of a set.\n${listed(SEVERAL_EXAMPLES)}` : '';
}
/** For a program that stopped: what its own commands need, explained. */
export function chainRest(page: string, program: string): string {
  return leftOut(page, new Set()).split(/^(?=## )/mu).filter((text) => [...text.matchAll(/`(?:await )?(?:doc\.)?(\w+)\(/gu)].some(([, name]) => new RegExp(String.raw`(?<!\.)\b${name!}\(`, 'u').test(program))).map((text) => text.trim()).join('\n\n');
}
