/**
 * The guide for programs of one line (kit/photoChain.ts): one text, the same for every wish, so that it stays kept in front of all of them. A further
 * part comes only with the kind of file, a layered one or several photos (partsFor), never by the words of a wish. Every other command of the kit
 * stands in it by its name; it is explained once a program that used it has stopped (chainRest). What is said of answers and of the person's rights
 * comes from `PAGE.md` word for word. Every example runs in chainPage.test.ts, so none can say what is not so.
 */
import type { Front } from '@/lib/automation/programBox/programBox';

import { chainPage4, partsFor4 } from './chainPage4';
import { leftOut, writerPage } from './writerPage';
import type { ProgramTask } from './programTask';

/** What a person says, and the whole program for it; places are of the small picture. */
export type Example = readonly [wish: string, line: string];
/** Each shows one way of building, and none comes near a wish of a trial (chainPage.near.test.ts): a guide that holds the answers would only be tried on them. */
export const CHAIN_EXAMPLES: readonly Example[] = [
  ['The mug in dark green, its print stays, and the bowl beside it in rust', "found[1].color('#1f4d3a').find(found[2]).color('#a4502f')"],
  ['The blue heel of the shoe in red, the same blue is on the wall', "found[1].part('#3d6fa8').color('#b3272d')"],
  ['On pale sage, 4:5, with Handmade above it', "found[1].ground('#dfe6d8', {size: '4:5'}).write('Handmade', {at: 'top'})"],
  ['For the feed, for a story and wide for the shop page; it is a room with a chair', "photo.fit(['4:5', 'story', 'wide'], {keep: [210, 120, 400, 410]})"],
  ['Take the pen and the two stains away', 'photo.away([[[120, 402], [240, 380], [246, 392], [124, 416]], [300, 410, 316, 422], {cx: 410, cy: 395, r: 8}])'],
  ['Our new label on the front of the tin', "photo.print('label.png', [[220, 180], [318, 192], [414, 186], [410, 380], [316, 392], [226, 372]], {on: 'round', size: 'large'})"],
  ['Alles wirkt gelb, das Papier soll weiß sein', "photo.light({white: [200, 300, 330, 380]}).say('Das Papier ist jetzt weiß.')"],
  ['Like a sticker, a white rim all around the dog', 'found[1].grow(7).without(found[1]).change(() => [255, 255, 255, 255]).say("It has a white rim now.")'],
  ['In blue and in green, two pictures', "for (const [name, color] of [['blue', '#2f5d9b'], ['green', '#3b6b4a']]) found[1].color(color).save('mug-' + name + '.jpg')"],
];
/** Lines together with code of the program's own. */
export const MIXED_EXAMPLES: readonly Example[] = [
  ['The awning in stripes of navy and cream', "found[1].color((x) => (Math.floor(x * 9) % 2 ? '#22335a' : '#f1ece2'))"],
  ['As bright as it can be, but the white cup must not burn out', [
    'const tries = await Promise.all([0.7, 0.5, 0.3, 0.1].map((by) => photo.light(by)));',
    'const burnt = ({data}) => { let many = 0; for (let at = 1; at < data.length; at += 4) many += data[at] > 252; return many * 4 / data.length; };',
    "open(tries.find((one) => burnt(one) < 0.01) ?? tries[3]).say('Brighter would burn the cup out.');",
  ].join('\n')],
  ['As if one saw it through wavy glass', [
    'photo.own(({width, height, data}) => {',
    '  const out = data.slice(), from = (x, y) => (y * width + Math.min(width - 1, Math.max(0, Math.round(x + width / 60 * Math.sin(y / height * 40))))) * 4;',
    '  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out.set(data.subarray(from(x, y), from(x, y) + 4), (y * width + x) * 4);',
    '  return {width, height, data: out};',
    "}).say('Now it is behind wavy glass.')",
  ].join('\n')],
  ['Like an instant photo, with Lisbon on its wide lower border', [
    "const {width, height} = await photo, rim = Math.round(width / 16), all = newFile({width: width + 2 * rim, height: height + 5 * rim}), name = words('Lisbon', {size: rim * 1.6, color: '#3a3a3a'});",
    "all.add(fill(all.width, all.height, '#fbfaf6'));",
    'all.add(await photo, {left: rim, top: rim});',
    'all.add(name, {left: (all.width - name.width) / 2, top: height + 3 * rim - name.height / 2});',
    "open(all.draw()).say('It is an instant photo now.');",
  ].join('\n')],
];
/** For several photos: things are found by `find` there, since nothing is numbered. */
export const SEVERAL_EXAMPLES: readonly Example[] = [
  ['All of them a touch cooler', 'photos.forEach((one) => one.light({warmer: -0.2}))'],
  ['Both upright on the same sand color', "const how = {size: [1200, 1500]};\nopen('a.jpg').find('the mug with its handle', [130, 90, 480, 420]).ground('#e6d9c3', how);\nopen('b.jpg').find('the jar', [150, 80, 460, 430]).ground('#e6d9c3', how)"],
];
/** For layered files; they run in kit/layerSet.test.ts. */
export const LAYER_EXAMPLES: readonly Example[] = [
  ['The title in capital letters, for Instagram as well', "layers('menu.psd').set({Title: (was) => was.toUpperCase()}).sizes('4:5')"],
  ['The photo in it cooler, and its badge goes', "layers('menu.psd').set({Photo: (was) => was.light({warmer: -0.3}), Badge: null})"],
];

const listed = (examples: readonly Example[]): string => examples.map(([wish, line]) => (line.includes('\n') ? `- ${wish}:\n\`\`\`js\n${line}\n\`\`\`` : `- ${wish}: \`${line}\``)).join('\n');
const GUIDE = `# Lines, and your own code where no line does it
Answer with one \`\`\`js block. A line says where, then what. The photo is open, the result is saved and the person is told, all by itself: \`found[1].color('#1f4d3a')\` is a whole program. No comments, no \`await\`, no \`answer\` in such a line.

**Think first, then write**
1. Take the idea apart: what does the finished picture show, from the back to the front? What stays, what changes, what is new?
2. Give each part its where (a number, a \`find\`, a color, a rule, the rest of all these) and its what (a step below). Most wishes are one where and one what: write that line, and you are done.
3. Else combine. Every line gives a picture and a place, and both go wherever one goes: into the next line, over or under another picture, into a layered file, into your own code.
4. What the pixels know, measure and do not guess: how light, which color, how full, and where a thing really ends: its last row that is more than half there. Let the code decide by the number.
5. Where several could be right, make them, measure each and take the best.
6. No step for it? See the commands at the end first: they set a thing on its foot, cast its shadow, set letters, lay out a row. Else write it: a new pixel comes from its own color (\`change\`), from its place (a rule of \`x\` and \`y\`), or from other pixels (\`own\`: say for each new one where in the old picture it is taken from, or what lies around it). Think of its edges, too: soft, whole, nothing left over.

**Where**
- \`found[2]\` what stands in the photo is found already when a picture beside this text shows it with numbers. Take it whenever one of them is what they mean. Nearly right: \`.join(place)\`, \`.without(place)\`, \`.grow(1)\`, \`.shrink(1)\`, \`.rim()\` lays its rim anew along the edge. \`photo.without(found[2])\` is all but it.
- \`photo.find('the jar with its lid', box)\` a thing without a number, cut out whole: the box holds all of it with some ground on every side, the words say what belongs to it, never its ground. Where it refuses, and for one thing in front of another just like it: an outline of your own in place of the box, 8 to 60 points close round it, a corner each; a ring is the outer outline and then \`.without(inner)\`, five petals are a list of five outlines.
- \`photo.part('#e2702a', place)\` all that has this color there, about as you see it: letters, stripes, a pattern. After a thing it looks only on that thing. Not for a whole thing in light and shade, nor for what shimmers in several colors: that is \`find\` with an outline.
- \`photo.only(place, {soft: 20})\` the next steps change nothing outside of it, and fade out over so much; after a thing only that part of it. \`photo.only((x, y) => x)\` by a rule of your own, how much from 0 to 1.

A place is read off the small picture and stays good behind \`turn\`, a cut and in a new size: a box \`[left, top, right, bottom]\`, an outline \`[[x, y], [x, y], …]\` or a circle \`{cx, cy, r}\`, or a list of these. \`soft\` and \`grow\` count its pixels, too. In a rule \`x\` and \`y\` go from 0 to 1, over the thing in \`color\` and \`change\`, over the whole picture in \`only\` and \`ground\`.

**What**
- \`.color('#2f6b46', {keep})\` its light, folds and shine stay, and so does by itself what has another color: print, leather, metal, a zipper: leave \`keep\` out then. It is only for what is of a like color as the thing, or has several colors: a number, \`find('the label', box)\`, or a list; print too fine for that by its color, \`'#ffffff'\`; never a bare box. Name all parts that change, a lamp with its cord. Dark blue is a dark hex: \`#22335a\`, not \`#2f5d9b\`. In place of the color a rule. \`{all: true}\` when what has another color inside it changes, too: a pattern, a melange.
- \`photo.light(0.4)\` brighter: 0.3 a touch, 0.6 clearly, 0.9 much too dark, below 0 darker. \`.light({white: place})\` takes a tint out by a truly white place. \`.light({warmer: 0.3})\` a touch warmer, below 0 cooler; white and skin hold.
- \`photo.blur(0.4, {keep: found[1]})\` the ground out of focus, more the farther behind; 0.2 a touch. Seen from above or before a wall: \`{depth: false}\`. A place alone, a face: \`photo.only(place).blur(0.8)\`. Loose hair may keep a rim: say so then.
- \`.ground('#ffffff')\` a new ground, with its shadow. Where a wish for one photo says nothing of size or place, the app sets the thing large in the middle of a plain one and tells them, so say nothing of it; else it stays where it was. \`{stay: true}\` when they want its size or place kept, in whatever language. \`{size: [1200, 1200]}\` or \`{size: '4:5'}\` a picture of that size, the thing large in its middle; \`{fills: 0.6, at: [0.5, 0.9]}\` only when they say how large or where, \`at\` is its foot. \`{shadow: 0.5}\` weaker, \`{shadow: false}\` none, \`{on: 'wall'}\` for what hangs or lies seen from above. In place of the color \`'transparent'\`, a rule, or a picture: \`open('table.jpg')\`.
- \`.away(place, {keep})\` it goes, and the ground goes on there, free: an outline of 8 to 40 points close around it and its shadow, a box or circle for something small, a number, or one list of all that goes. \`keep\`: what stands near. For what hides a part of something else \`await imagine(…)\`, which costs money.
- \`.write(lines, {as, at, keep, was})\` their words exactly as they gave them, \`['Spring Sale', 'Until Sunday']\` a title and a line below it. \`keep\`: what nothing may lie on, goods, faces and print, \`[]\` when there is none; not needed after \`found[1]\` or \`find\`, whose thing stays free. \`as\`: 'badge', 'price' with \`was\`, 'tag', 'caption', 'strip'; \`at: 'top right'\`, \`color\` and for a badge \`shape: 'round'\` only when they name them.
- \`.print('logo.png', corners, {on, size, at, keep})\` a logo or label from a file, in the light of the face. \`on: 'flat'\` (box, card, book) with the 4 corners of that whole face, \`'cloth'\` (bag, shirt, cushion) with 4 corners of the free cloth as it leans, from the top left clockwise; \`'round'\` (mug, bottle, candle) with 6 points on its straight body: left, middle and right at the top, then right, middle and left at the bottom. \`size\`: 'small', 'medium', 'large'; \`at: [0.5, 0.5]\` the middle of the corners; \`at: 'spot'\` when they name a spot. No logo file: ask for it.
- \`.reword(place, 'old words', 'new words')\` one printed line on a thing, the old words as they are printed, the box close around that line; '' takes it off.
- \`photo.turn(degrees, {level: true})\` the whole photo clockwise, about what it leans; its own lines then stand upright.
- \`.fit('4:5')\`, \`.fit(1600, 1600)\` the same photo in another format or size, or a list, a file for each: even ground goes on, else it is cropped, words are not cut. \`keep\`: what must stay whole, always in a room or on a set table; after \`find\` it is that thing. \`at: [0.8, 0.9]\` where its foot stands, as in \`ground\`: so words get room beside it. \`margin: 0.1\` free ground around it, \`weight: 300\` at most so many kB. Last in a line; with a new ground take the \`size\` of \`ground\`.
- \`.save('name.jpg')\` the picture as it is at that point: only when they name a file or want several, then a save for each. What was done is said by itself, in English. \`.say('…')\` in its place, one short sentence: in their language, after code of your own, and when something could not be done as they asked.

What a line made is measured. Patches or a rest of the old color are not saved: you hear what is wrong and where, then mend it or go another way. Several lines for one photo come one behind the other into the same file.

**Your own code around the lines.** \`photo\` stays the photo, so lines stand in loops and conditions. \`await line\` gives its picture, \`{width, height, data}\`, four bytes a pixel, which goes on like \`photo\`; its \`wrong\` lists what was found wrong. \`await line.mask\` what the line is for, the same with one number a pixel, 0 to 255; \`await line.sure\` how much of its rim lies on an edge, \`await line.parts\` the \`ground\`, \`shadow\` and \`thing\` of a new ground. \`for (const one of found)\` takes all that was found.
A picture (a line, what \`await\` gives, a file by its name, also one saved before, a layer, \`{width, height, data}\` of your own) goes in as a ground, a logo, a layer and by \`open(…)\`; a place (a box, an outline, a circle, a number, a line, a mask, also of your own) as a place or a \`keep\`.
\`.change((r, g, b, a, x, y) => [r, g, b, a])\` a rule for each pixel there. \`.own((picture, mask) => picture)\` any step of your own, in the file's pixels: take lengths as shares of \`width\`. Behind a place it shows only there: \`photo.only(place).own(() => earlier)\` lays an earlier picture back over it.

**A line is the program**
${listed(CHAIN_EXAMPLES)}

**Lines and your own code**
${listed(MIXED_EXAMPLES)}`;

/** The person's rights, told once and in one place: these lines of the page hold for every program. */
const HOLDS_ALWAYS = /^`answer\(\{say.*$|^`console\.log.*$/gmu, OF_LAYERS = /^`layers\('.*$/mu;
/** `front`: the one that its reader writes in; whoever hands the guide on says the same to the box. */
export function chainPage(page: string, front: Front = 3): string {
  if (front === 4) return chainPage4(page);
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
export function partsFor(page: string, { about, recipes }: Pick<ProgramTask, 'about' | 'recipes'>, front: Front = 3): string {
  const isLayered = /\.ps[db]\b/iu.test(about), isSeveral = !isLayered && (about.match(PHOTO)?.length ?? 0) > 1;
  if (front === 4) return partsFor4({ recipes }, isLayered ? 'layered' : isSeveral ? 'several' : 'one');
  return isLayered ? `**A layered file**: the line begins with \`layers\`. ${OF_LAYERS.exec(page)?.[0] ?? ''} \`.say('…')\` as for a photo. Where the name of a photo goes, a line or a picture of your own goes, too: \`open('b.jpg')\` is a photo beside the file, a line like \`photo\`. A function gets the old words, or of a photo layer its old picture as a line, and what it gives back lies where that lay; places in it are those of the whole file as you see it, and a layer without ground is that thing already.\n${listed(LAYER_EXAMPLES)}`
    : isSeveral ? `**Several photos**: \`photos\` are all of them, \`open('b.jpg')\` is one by its name, each a line of its own like \`photo\`, saved beside its photo by itself. Nothing is numbered: things are found by \`find\`. The same ground, size and place in all of a set.\n${listed(SEVERAL_EXAMPLES)}` : '';
}
/** For a program that stopped: what its own commands need, explained. Under front 4 there are none: an older name says itself how its job is written there (kit/lineNames.ts). */
export function chainRest(page: string, program: string, front: Front = 3): string {
  if (front === 4) return '';
  return leftOut(page, new Set()).split(/^(?=## )/mu).filter((text) => [...text.matchAll(/`(?:await )?(?:doc\.)?(\w+)\(/gu)].some(([, name]) => new RegExp(String.raw`(?<!\.)\b${name!}\(`, 'u').test(program))).map((text) => text.trim()).join('\n\n');
}
