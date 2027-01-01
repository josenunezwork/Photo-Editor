/**
 * The guide for programs of front 4: the text of `chainPage.ts` in the words of that front, one unit for every place, and the deep library `px`
 * by its names. It tells only what the kit does: what is planned and not built yet waits in `chainPage4.waits.harness.ts`, and a test says when a
 * sentence may move in here. Nothing of the older commands stands in it, for under this front they are out of scope.
 */
import type { Example } from './chainPage';
import type { ProgramTask } from './programTask';

export const CHAIN_EXAMPLES_4: readonly Example[] = [
  ['The mug in dark green, its print stays, and the bowl beside it in rust', "found[1].recolor('#1f4d3a'); found[2].recolor('#a4502f')"],
  ['On pale sage, 4:5, with Handmade above it', "found[1].background('#dfe6d8', {size: '4:5'}).text('Handmade', {at: 'top'})"],
  ['Take the pen and the two stains away', 'photo.only([[[120, 402], [240, 380], [246, 392], [124, 416]], [300, 410, 316, 422], {cx: 410, cy: 395, r: 8}]).erase()'],
  ['A bit flat and cold, make it pop', 'photo.contrast(0.25).saturation(0.2).warmth(0.15)'],
  ['Our badge on all of them, small, where it covers nothing', "photos.each((one) => one.place('badge.png', {fills: 0.12}))"],
  ['Like a sticker, with a white rim', "found[1].outline('#ffffff', 10).background('transparent')"],
  ['Set of 4 under the mug, in white', "found[1].text('Set of 4', {at: {under: true}, color: '#ffffff'})"],
  ['Name its parts: the handle and the rim', "photo.label([{at: found[2], say: 'Handle'}, {at: [300, 120], say: 'Rim'}])"],
];
/** Lines together with code of the program's own. */
export const MIXED_EXAMPLES_4: readonly Example[] = [
  ['As bright as it can be, but the white cup must not burn out', [
    'const tries = await Promise.all([0.7, 0.5, 0.3, 0.1].map((by) => photo.light(by)));',
    "open(tries.find((one) => px.clipped(one).bright < 0.01) ?? tries[3]).say('Brighter would burn the cup out.')",
  ].join('\n')],
  ['Which colors does the bowl have?', [
    'const {colors} = await found[2].facts;',
    "say('The bowl is ' + colors.slice(0, 3).map((one) => one.name).join(', ') + '.')",
  ].join('\n')],
  ['The sofa in this fabric, its folds kept', [
    "const swatch = await open('swatch.jpg');",
    'found[1].own((picture, mask) => {',
    '  const cloth = px.repeat(px.resize(swatch, picture.width / 6), picture.width, picture.height);',
    '  return px.composite(picture, px.relit(cloth, px.shadingOf(picture, mask)), mask);',
    "}).say('The sofa is in the new fabric, with its own folds and shade.')",
  ].join('\n')],
];
/** The library by what its functions are for, each as it is called. */
export const FAMILIES_4: readonly (readonly [family: string, ...calls: string[]])[] = [
  ['one over another', 'composite(base, top, mask?, {opacity, mode, left, top})', 'opacity(picture, share)', 'applyMask(picture, mask)'],
  ['size and shape', 'resize(pictureOrMask, width, height?, {fit})', 'crop(pictureOrMask, box)', 'trim(picture)', 'pad(picture, by, color)', "flip(picture, 'across' | 'down')", 'rotate(picture, degrees)', 'shift(picture, right, down)', 'tile(picture, width, height)'],
  ['perspective', 'warp(picture, corners, [width, height]?)', 'unwarp(picture, corners)', 'corners(mask)'],
  ['masks', 'mask(picture, placeOrRule)', 'threshold(pictureOrMask, at)', 'colorMask(picture, color, {apart})', 'invert(mask)', 'union(a, b)', 'intersect(a, b)', 'subtract(a, b)', 'bounds(mask) → {left, top, right, bottom, width, height, centerX, centerY}', 'count(mask)', 'components(mask)', 'grow(mask, by)', 'shrink', 'soften', 'fillHoles', 'biggest'],
  ['measured', 'averageColor(picture, mask?)', 'medianColor', 'dominantColors(picture, many, mask?) → [{color, name, share}]', 'brightness(picture, mask?)', 'sharpness', 'tilt(picture)', 'borderColor(picture) → a color, with .even from 0 to 1 beside it', 'percentile(picture, share)', 'difference(a, b) → {share, box, mask}', 'alike(a, b)'],
  ['seeing', 'detail(picture, box?)', 'calmest(picture, size, {keep}) → box', 'edges(picture)', 'lines(picture)', 'clipped', 'colorCast', 'centroid(mask)', 'longAxis(mask)', 'colorAt(picture, x, y) with x, y from 0 to 1'],
  ['light and color apart', 'shadingOf(picture, mask?)', 'flatColor(picture, mask?)', 'relit(colorPicture, shading)', 'splitDetail(picture, by) → {coarse, fine}', 'joinDetail'],
  ['colors', 'colorDistance(a, b)', 'hex(color) → [r, g, b]', 'toHex(rgb)', 'toHsl', 'toLab', 'lighten(color, by)', 'darken', 'ramp(from, to, steps)', 'harmonies(color, kind)', 'contrastRatio(a, b)', 'readableOn(ground)', 'nearest(color, colors)', 'nameOf(color)'],
  ['filters', 'blur(picture, radius)', 'sharpen(picture, by)', 'adjust(picture, {light, contrast, saturation, warmth, shadows, highlights})', 'levels(picture, {black, white, gamma})', 'autoLevels', 'curves(picture, points)', 'grayscale', 'luminance(picture) → mask', 'denoise', 'grain(picture, by, {seed})'],
  ['drawn', 'canvas(width, height, colorOrRule)', 'gradient(width, height, colors, {angle})', 'rect(picture, box, {color, radius, stroke})', 'circle(picture, center, r, how)', 'line(picture, from, to, {color, width})', 'arrow', 'polygon'],
  ['words', 'text(words, {height, color, bold, width})', 'fitText(words, box)', 'measureText', 'textOnArc(words, {radius})', 'badge(words, {shape, color, ink})'],
  ['looks', 'halftone(picture, {cell})', 'gradientMap(picture, colors)', 'pixelate(picture, picture.width / 64) → 64 blocks across', 'posterize', 'vignette(picture, by)', 'outline(picture, {color, width})', 'glow(picture, {color, size})', 'dropShadow(picture, {down, blur, opacity})', 'reflection(picture, {strength, length})', 'contactShadow', 'roundCorners(picture, radius)', 'circleCrop', 'frame(picture, {width, color, bottom})', 'displace(picture, rule)', 'flutedGlass', 'tiltShift', 'motion', 'sketch', 'burn(picture, mask)', 'threeColors(picture, colors)', 'stipple'],
  ['patterns', 'stripes(width, height, colors, {size, angle})', 'dots(width, height, {color, ground, size})', 'checker', 'paper', 'noiseField', 'seamless(picture)', 'repeat(picture, width, height, {scale, drop})'],
];

const TITLE = '# Lines, and your own code where no line does it', ONE_BLOCK = 'Answer with one ```js block and nothing else.';
const IMAGINES = " `await imagine(photo, 'a wooden table', {keep})` paints what the words say; it costs money.";
const GUIDE = `A line says where, then what. The photo is open, the result is saved beside it and the person is told, all by itself: \`found[1].recolor('#1f4d3a')\` is a whole program. Each step gives a new line; nothing changes by itself. No comments.

**Think first.** What does the finished picture show, from back to front; what stays, what changes, what is new? Most wishes are one where and one what: write that line and stop. Else combine: every line gives a picture and a place, and both go wherever one goes. Measure what the pixels know and let the code decide. Where several could be right, make them, measure each, take the best. Before you end, hold your line against the wish: the shape they named, how many pictures, the exact words.

**One unit.** A place or a length on a line counts the pixels of the picture you are shown, exactly as you see it. Its size is said with it, such as 800 by 1000: the longer side is 1000 (less only for a small photo), so an upright picture is narrower than 1000. A place is a box \`[left, top, right, bottom]\`, an outline \`[[x, y], …]\`, a spot \`[x, y]\`, a circle \`{cx, cy, r}\`, or a list of these. Wherever a place goes, a number of \`found\`, a line or a mask goes too. An amount goes from 0 to 1, a slider from -1 to 1, an angle in degrees clockwise. Only the size of a file to be made counts real pixels: \`[1200, 1200]\`, or a shape: '4:5', 'square', 'story', 'wide', 'banner'.

**Where** (each makes what the line is for more exact)
- \`found[2]\` what stands in the photo is found already and numbered. \`photo\` is the whole photo, \`photos\` all of them, \`open('b.jpg')\` another file, each a line. A step that needs a thing takes the one of its photo by itself: \`photo.background('#ffffff')\`; where several stand, name one, or all as one: \`found[1].join(found[2])\`.
- \`.find('the jar with its lid', box)\` a thing by its words, cut out whole; the box holds all of it, or give an outline close round it; without either it is the one thing of the photo. \`.find([x, y])\` what hangs together with that spot, only on an even patch of one color.
- \`.part('#e2702a')\` all that has this color there: letters, stripes, a pattern.
- \`.only(place, {soft: 20})\` the next steps change nothing outside of it; \`.only((x, y) => x)\` by a rule, x and y from 0 to 1.
- \`.join(place)\` \`.without(place)\` \`.grow(4)\` \`.shrink(4)\` \`.feather()\` \`.rim()\` \`.fillHoles()\` \`.biggest()\` mend a place. \`photo.without(found[2])\` is all but it.

**What** (each changes what the line is for, and nothing else)
- \`.recolor('#2f6b46', {keep})\` a new color; light, folds and shine stay, and so does what has another color (print, leather, metal). \`keep\`: a part that must stay though it has a like color, as a number, a place or a line; never a bare color, which leaves specks. A color is '#rrggbb' or \`[r, g, b]\`, in every step. In place of it a rule \`(x, y) => color\`.
- \`.erase({keep})\` it goes, and the ground goes on there. \`await imagine(photo, 'a wooden table', {keep})\` paints what the words say; it costs money.
- \`.text(lines, {as, at, color, bold, keep})\` words on the picture, where there is room: \`as\` 'title', 'badge', 'price', 'tag', 'caption', 'strip'; \`at\` a corner word ('top right', 'bottom', 'middle'), or by a thing: \`{under: found[1]}\`, also \`above\`, \`beside\`, \`on\`, and \`behind\`: large, with the thing before their lower part; after \`found[1]\`, \`{under: true}\` means under that thing and \`{behind: true}\` behind it. \`keep\`: what they may not lie on, \`[]\` for nothing; without it they keep off what was found. A price with its old price: \`{as: 'price', was: '119 €'}\`. Write the words they quote, exactly, and no other word of the wish.
- \`.place(picture, {at, fills, opacity, shadow, keep})\` a picture laid on top, flat: a badge, a sticker, a second photo. \`fills\`: how much of the picture it takes, 0 to 1. \`at\` a corner word, a spot or a box; without it it lies where the least is going on.
- \`.print('logo.png', corners, {on, size, at})\` a logo on a face of a thing, in its light and lean: \`on\` 'flat' with the 4 corners of the face, 'cloth' with 4 corners of free cloth, 'round' with 6 points on the body; \`size\` 'small', 'medium', 'large'.
- \`.replaceText('old words', 'new words')\` one printed line, after \`.only(box)\`.
- \`.scale(1.2)\` larger on its spot, \`.move(40, 0)\` elsewhere; shadows go along. \`photo.flip()\` the whole photo mirrored.
- \`.match('other.jpg', {light, color, shadow})\` in the light and tint of another photo.
- \`.shadow({strength, soft, from})\` its own shadow on the ground, where it stands: \`strength\` and \`soft\` from 0 to 1, \`from\` where the light stands, 'left', 'top left', 'top', 'top right', 'right', so the shadow falls to the other side. Only with \`right\` or \`down\`, and always for words or a placed picture, it is a drop shadow. \`.outline('#ffffff', 8)\` a rim around it. \`.glow('#ffd27a', 30)\` light around it.
- \`.label([{at: place, say: 'Handle'}], {as})\` names on the picture, each with a line to its place: \`as\` 'names', 'numbers', or 'sizes' with \`{at: found[1], height: '28 cm', width: '10 cm'}\`, drawn beside the thing. \`.arrow(from, to)\` and \`.measure(from, to, '12 cm')\` go from a spot or a thing to another.

**Sliders** (one scale: -1 to 1, 0 changes nothing; on \`photo\`, or after a where only there)
\`.light(0.4)\` \`.contrast(0.3)\` \`.saturation(-1)\` \`.warmth(0.2)\` \`.sharpen(0.5)\` \`.shadows(0.4)\` \`.highlights(-0.3)\`. \`.light({white: place})\` takes a tint out by a place that is white in truth. \`.blur(0.4, {keep: found[1]})\` out of focus, 0 to 1; drawn out sideways, as from a moving camera: \`px.motion\` in \`own\`. \`.grain(0.3)\` \`.vignette(0.4)\` \`.grayscale()\` likewise from 0 to 1.

**Frame** (each makes a new picture around what the line is for)
- \`.background('#ffffff', {size, at, fills, on, shadow, reflection})\` a new ground. Where a wish for one photo says nothing of size or place, the app sets the thing large in the middle of a plain one and tells them, so say nothing of it. Else, and with \`{stay: true}\`, which is for a wish that wants its size or place kept in whatever language, it stays where and as large as it was, with the shadow it has in the photo where that can be told, else a new one: the result says which. \`size\` a new picture with the thing large in its middle; \`at\` where its foot stands: a corner word, a spot of the new picture as you will see it, or shares, \`[0.5, 0.9]\`; \`fills\` how much of the height it takes; \`on\` 'floor' or 'wall'; \`shadow\` \`false\` for none, or \`{strength, soft, from}\`; \`reflection: 0.35\` its mirror image below it. In place of the color 'transparent', a rule, or a picture. Glass or clear plastic: \`{clear: place}\` around the clear part only.
- \`.fit('4:5', {keep, at, margin})\` the same photo in another format or size, or a list of them, a file for each; \`.fit([2496, 1560], {weight: 480})\` a file under 480 kB.
- \`.rotate(-3, {level: true})\` the whole photo; \`level\` finds the exact angle of its own lines. \`found[1].rotate(16)\` turns that one thing on its foot.
- \`.laidFlat(corners, (front) => front.only(place).erase())\` a slanted face laid flat, worked on there, and put back.

**End.** \`.save('name.jpg')\` only when they name a file or want several. \`.say('…')\` one short sentence, in their language, after code of your own or when something could not be done as asked. Without a line: \`say(words)\`; \`ask(words)\` when only the person knows, or when they point at what you were not shown (the last one, as always); \`refuse(words)\` when it is wrong or impossible.

**Handed back to your code.** \`await line\` its picture \`{width, height, data}\`; \`await line.mask\` its place as a mask; \`await line.cutout\` the thing by itself, see-through around it; \`await line.facts\`: \`{box, color, colors, brightness, sharpness, tilt, filled, foot}\`, measured, never guessed: a question about a thing is answered from the facts of that thing, not of the whole photo. A line, a thing or \`kept('name')\` that is handed to \`px\` or to a step is waited for by itself, \`px.blur(photo, 8)\`; \`await\` stands only where you read a field, \`(await px.difference(kept('a'), photo)).mask\`. What code measured goes on as the value it is, a mask or \`(await line.mask).box\`; do not retype its numbers. \`keep('name', value)\` holds one line, picture, mask or number for the next program, each under a name of its own; \`kept('name')\` goes on from it. No other name of a program outlives it. Where a refusal names \`kept('refused')\`, that is what the line had before: go on from there, only with what is new.

**Putting together.** \`together(things, {size, ground, gap, tall: 'alike', labels})\` several things set down as one picture, by mechanics: equal feet, even gaps. Things of different kinds need \`tall\`: the height of each, \`['12 cm', '30 cm']\`, or 'alike'. It sizes them itself: sizes of your own go through \`newFile\`. \`gap\` above 1 is pixels as you will see them, below 1 a share of the shorter side. Its things keep their names there: \`.label([{at: found[1], say: 'Mug'}])\`. Free hand: \`const page = newFile({width: 2000, height: 1600}); page.add(picture, {left, top}); open(page.draw())\`. A layered file: \`layers('menu.psd').set({Title: 'Tomato soup', Photo: 'soup.jpg', Plate: '#2f6b46', Badge: null}).sizes('4:5')\`; many from a list: \`.each('list.csv')\`.

**Your own code.** \`.change((r, g, b, a, x, y) => [r, g, b, a])\` a rule for each pixel. \`.own((picture, mask) => picture)\` any step of your own on the data; after a where it shows only there. For that work \`px\` is a full library; in it a picture counts its own pixels (\`picture.width\`), a color is '#rrggbb', and every call gives a new picture or mask. Never write a loop over pixels where it has the function:
${FAMILIES_4.map(([family, ...calls]) => `- ${family}: ${calls.map((one) => `\`px.${one}\``).join(' ')}`).join('\n')}`;
export const SET_PART_4 = `**Many photos are a set.** \`photos\` and any part of it (\`photos.slice(-6)\`, \`photos.filter(…)\`) has verbs of its own. \`photo\` is none of them: name one, \`open('b.jpg')\`, or take \`photos\`. There is no \`found\`: a step takes the one thing of its photo, and \`open('b.jpg').find('the vase')\` finds any other.
- \`await photos.facts\` a table, a row for each photo: \`{name, width, height, box, fills, foot, ground, brightness, sharpness, colors, kind}\`; \`brightness\` is the whole photo's, the thing's is \`(await one.find('the vase').facts).brightness\`. \`await photos.usual\` what is normal in this set.
- \`photos.same({ground, size, fills, foot})\` makes them one set in what you name: one ground, size, share filled and foot line; \`true\` for one of them takes the set's own usual, and a part of them takes that usual in whole: \`photos.slice(-6).same(await photos.usual)\`. Light stays unless you name \`light\`.
- \`await photos.odd('ground')\` those unlike the rest, each with its \`why\`. \`await photos.groups('kind')\` → \`[{name, photos}]\`. \`await photos.alike()\` → groups of the same or nearly the same photo, the sharpest first.
- \`photos.each((one) => one.…)\` a line for every photo, side by side; every other step goes through it. \`photos.sheet({labels, columns})\` one picture of them all.
- \`await photos.check({ground, fills, size, sharpness, weight})\` → \`{pass, fail: [{name, why}]}\`, by code; \`photos.check(brand)\` against the shop's own.
- \`photos.save({format, weight, name: (one, n) => …})\` how they are saved. \`.say('…')\` goes behind \`same\`, \`each\` and \`save\`, too.`;
export const LAYER_PART_4 = `**A layered file is a list, too.** \`await layers('sheet.psd').all\` its layers: each has \`name, kind, text, box, hidden\` and is a picture and a line of its own: \`for (const layer of await layers('sheet.psd').all) open(layer).save(layer.name + '.png')\`. Many variants: \`.each(rows, (row) => ({Title: row.name, Photo: row.file}))\`, each checked by code; \`.save('{number}-{name}.jpg')\` names each by the list's own columns, and \`{number}\` counts the rows where it has none of that name; \`.sizes('4:5', 'story')\` for every one of them; \`.check(brand)\`.`;

const listed = (examples: readonly Example[]): string => examples.map(([wish, line]) => (line.includes('\n') ? `- ${wish}:\n\`\`\`js\n${line}\n\`\`\`` : `- ${wish}: \`${line}\``)).join('\n');
const EXAMPLES = `**A line is the program**\n${listed(CHAIN_EXAMPLES_4)}\n\n**Lines and your own code**\n${listed(MIXED_EXAMPLES_4)}`;

/** What the page of the kit says of the person's rights holds for every front; only how one says, asks and refuses is written otherwise here. */
const RIGHTS = /^`answer\(\{say.*?(?=Never guess )(.*)$/mu;
const rightsIn = (page: string): string => (RIGHTS.exec(page)?.[1] ?? '').replace("'refuse' only", '`refuse` only');
/** Stands on the page of the kit where there is no image model, and there the guide does not tell of one. */
export const NO_MODEL = 'No image model is there for this wish: `imagine` refuses, and a hard edge cannot be had. Do it with the other commands, or let `answer` say what is missing.';
const guideFor = (canPaint: boolean): string => (canPaint ? GUIDE : GUIDE.replace(IMAGINES, ''));
export function chainPage4(page: string): string {
  return [
    `${TITLE}\n${ONE_BLOCK} ${guideFor(!page.includes(NO_MODEL))}`,
    EXAMPLES,
    `**Asking, refusing, answering a question.** Only then, and with no line that changes something:\n\`say(words)\` a short sentence to the person, without a list of files, colors or names that they see anyway, or the bare answer to a question. \`ask(words)\` only the person knows. \`refuse(words)\` wrong or impossible: say why. ${rightsIn(page)}\n\`console.log(…)\` Only where your next step hangs on something you must see first, write a program that prints it and changes nothing: you see what you printed, and write again.`,
  ].join('\n\n');
}
/** Behind the page of the desk (askDesk/page.ts), which says for itself how one answers there and what may not be done. */
export const deskGuide4 = (canPaint: boolean): string => `${TITLE}\n${guideFor(canPaint)}\n\n${EXAMPLES}`;
export function partsFor4(task: Pick<ProgramTask, 'recipes'>, kind: 'layered' | 'several' | 'one'): string {
  return [kind === 'layered' ? LAYER_PART_4 : kind === 'several' ? SET_PART_4 : '', task.recipes ?? ''].filter(Boolean).join('\n\n');
}
