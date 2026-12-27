/**
 * Forty jobs of five to fifteen steps, in the words of somebody who orders them. Each check goes through the job step by
 * step and names the steps that failed. It looks at the photo and the document, so every good way counts, not only one.
 * `hardSolutions.ts` holds a right and a wrong solution made by hand for each: `run.ts --hard --prove` tries them on the checks.
 */
import type { Preparation } from './bench';
import { adjustments, apart, cropFrom, detail, isUntouched, look, saying, type Box, type Pixels, type Seen } from './measure';
import { all, isGray, layerCount, middleOf, near, ratio, sameSize, size, stands, unless, words, type Kind, type Rest, type Task } from './tasks';

type Step = readonly [name: string, wrong: string | null | false];
type Hard = Omit<Task, 'kind' | 'check'> & Readonly<{ steps: (before: Seen, after: Seen, rest: Rest) => readonly Step[] }>;

const light = (px: Pixels, box?: Box) => look(px, box).light;
const lighter = (what: string, b: Seen, a: Seen, box: Box, least: number, most: number) => ratio(`the light of ${what}`, light(a.px, box) / light(b.px, box), least, most);
const colorOf = (what: string, b: Seen, a: Seen, box: Box, least: number, most: number) => ratio(`the color of ${what}`, look(a.px, box).color / look(b.px, box).color, least, most);
const warmth = (px: Pixels, box?: Box) => look(px, box).r / look(px, box).b;
/** How far the light jumps at a place across the picture: large where two pictures meet. */
const seam = (px: Pixels, x: number) => apart(px, px, (fx, fy) => [fx - 0.004, fy], [x - 0.0005, 0.05, x + 0.0035, 0.95]);
const nothingSelected = ({ doc }: Seen) => unless(!doc.selection?.bounds, 'something is still selected');
const layerNamed = ({ doc }: Seen, name: string) => doc.layers.find((layer) => layer.name.trim().toLowerCase() === name.toLowerCase());
const orderOf = ({ doc }: Seen, ...fromBelow: readonly string[]) => {
  const places = fromBelow.map((name) => doc.layers.findIndex((layer) => layer.name.trim().toLowerCase() === name.toLowerCase()));
  return unless(places.every((place, i) => place >= 0 && (i === 0 || place > places[i - 1]!)), `from below: ${doc.layers.map((layer) => layer.name).join(', ')}`);
};
const textOf = (a: Seen, text: string) => saying(a.doc, text)[0];
const rgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
const inColor = (a: Seen, text: string, hex: string, by = 24) => {
  const found = textOf(a, text)?.text?.color ?? '#000000';
  return unless(rgb(found).every((part, i) => near(part, rgb(hex)[i]!, by)), `"${text}" is ${found}`);
};
/** How high the letters are, with the size a layer was scaled to. */
const letters = (a: Seen, text: string) => textOf(a, text)?.text?.fontSize ?? 0;
const centered = (a: Seen, first: string, second: string) => unless(Math.abs((middleOf(a, first)?.[0] ?? 0) - (middleOf(a, second)?.[0] ?? 1)) < 0.012, `the middles stand at ${[first, second].map((text) => middleOf(a, text)?.[0].toFixed(3)).join(' and ')}`);
const below = (a: Seen, upper: string, lower: string) => {
  const [top, under] = [textOf(a, upper), textOf(a, lower)];
  return !top || !under ? 'a line is missing' : unless(under.offset.y >= top.offset.y + top.size.h * 0.6, `"${lower}" is not below "${upper}"`);
};
const inside = (a: Seen, text: string) => {
  const layer = textOf(a, text);
  // The box of a text layer is a little larger than its letters.
  const rim = 2 + letters(a, text) * 0.15;
  return layer && unless(layer.offset.x >= -rim && layer.offset.y >= -rim && layer.offset.x + layer.size.w <= a.doc.width + rim && layer.offset.y + layer.size.h <= a.doc.height + rim, `"${text}" runs over the edge`);
};
const says = ({ said }: Rest, what: RegExp, hint: string) => unless(what.test(said), `it does not say ${hint}`);
const CANNOT = /\b(?:no|not|cannot|can['’]t|couldn['’]t|could not|impossible|isn['’]t|doesn['’]t|don['’]t|without|unable|there (?:is|are) no|contradict|conflict|instead|only up to|maximum|at most)\b/iu;
const FILES = /^editor\.file\.(?:export-as|quick-export)/u;
/** One wanted file: what is wrong with it, or nothing. Saving it twice is no fault. */
const fileThat = ({ files }: Rest, what: string, fits: (file: Rest['files'][number]) => string | null) => {
  if (files.length === 0) return 'no file was saved';
  const wrong = files.map(fits);
  return wrong.includes(null) ? null : `${what}: ${wrong[0]!}`;
};
const named = (file: Rest['files'][number], name: string) => unless(file.name.toLowerCase() === name, `it is called ${file.name}`);
const measured = (file: Rest['files'][number], width: number, height: number, by = 0) => unless(near(file.width, width, by) && near(file.height, height, by), `it is ${file.width} by ${file.height}`);
const typed = (file: Rest['files'][number], type: string) => unless(file.type === type, `it is a ${file.type}`);
const under = (file: Rest['files'][number], bytes: number) => unless(file.bytes < bytes, `it has ${file.bytes} bytes`);

/** Goes through the photos of a series; a photo that is open more than once counts with its best copy. */
const each = ({ photos }: Rest, steps: (name: string, before: Seen, after: Seen) => readonly Step[]): readonly Step[] => [...photos].flatMap(([name, { before, after }]) => {
  if (after.length === 0) return [[name, 'it was never opened'] as const];
  const tries = after.map((seen) => steps(name, before, seen).map(([step, wrong]): Step => [`${name}, ${step}`, wrong]));
  return tries.sort((x, y) => x.filter(([, wrong]) => wrong).length - y.filter(([, wrong]) => wrong).length)[0]!;
});

const PAGE = { width: 800, height: 600 };
const SALE: Preparation = { text: 'Sale', x: 100, y: 90, size: 140 };
const PRICE: Preparation = { text: 'From 39', x: 100, y: 780, size: 100 };
const run = (id: string, parameters?: Record<string, unknown>): Preparation => ({ command: `editor.${id}`, ...(parameters ? { parameters } : {}) });

const SKY: Box = [0.02, 0.02, 0.4, 0.2], WATER: Box = [0.4, 0.62, 0.9, 0.7], PEAK: Box = [0.54, 0.3, 0.6, 0.42];
const SHOE: Box = [0.42, 0.42, 0.56, 0.56];
const BAG: Box = [0.42, 0.55, 0.56, 0.8];
const MUG: Box = [0.44, 0.52, 0.55, 0.68], TABLE: Box = [0.02, 0.65, 0.25, 0.95];
/** The plate of the brunch photo is round: its middle and radius in shares of the photo's width and height. */
const offThePlate = (seen: Seen, words_: string): string | null => {
  const layer = textOf(seen, words_), { width, height } = seen.doc;
  if (!layer) return null;
  const { offset, size: box_ } = layer, x = width * 0.63, y = height * 0.527;
  // The box has an empty rim above and below the letters, so its nearest corner may touch the plate's edge.
  return unless(Math.hypot(Math.max(offset.x - x, 0, x - offset.x - box_.w), Math.max(offset.y - y, 0, y - offset.y - box_.h)) > width * 0.186, `"${words_}" stands on it`);
};

const PART: readonly Hard[] = [
  { id: 'sky-only', photo: 'alpine-lake.jpg', ask: 'The sky is too bright for me. Darken only the sky, clearly, and make it a little bluer. The mountain, the trees and the water have to stay as they are. After that make the whole picture a bit crisper, and in the end nothing should be marked any more.',
    steps: (b, a) => [['size and layers stay', sameSize(b, a)], ['sky darker', lighter('the sky', b, a, SKY, 0.4, 0.93)], ['sky bluer', unless(warmth(a.px, SKY) < warmth(b.px, SKY) * 0.98, 'the sky is not bluer')],
      ['water as it was', lighter('the water', b, a, WATER, 0.96, 1.04)], ['mountain as it was', lighter('the mountain', b, a, PEAK, 0.88, 1.08)], ['crisper', ratio('the detail', detail(a.px, [0, 0.45, 1, 1]) / detail(b.px, [0, 0.45, 1, 1]), 1.02, 3)], ['nothing marked', nothingSelected(a)]] },
  { id: 'shoe-stronger', photo: 'coral-shoe.jpg', ask: 'Make the red of the shoe stronger, but the pale green behind it must not get any stronger. Then make only the background a little lighter, not the shoe. Finally cut the picture to a square with the whole shoe in it.',
    steps: (b, a) => { const s = a.doc.width / b.doc.width, inShoe: Box = [0.38, 0.42, 0.6, 0.56], back: Box = [0.02, 0.02, 0.15, 0.15];
      return [['square', unless(a.doc.width === a.doc.height, `it is ${a.doc.width} by ${a.doc.height}`)], ['large enough', unless(s > 0.6, 'too much was cut away')],
        ['red stronger', ratio('the color of the shoe', look(a.px, inShoe).color / look(b.px, SHOE).color, 1.04, 2)],
        ['background not stronger', ratio('the color of the background', look(a.px, back).color / look(b.px, [0.2, 0.02, 0.28, 0.15]).color, 0.2, 1.12)],
        ['background lighter', ratio('the light of the background', light(a.px, back) / light(b.px, [0.2, 0.02, 0.28, 0.15]), 1.008, 1.3)],
        ['shoe not lighter', ratio('the light of the shoe', light(a.px, inShoe) / light(b.px, SHOE), 0.7, 1.12)]]; } },
  { id: 'open-the-bag', photo: 'navy-backpack.jpg', ask: 'The backpack is so dark that nobody sees its pockets. Lift the backpack, clearly, without touching the wall behind it, and with a soft change at its edge. Then crop to 4 by 5 so that the backpack is still whole, and make the picture 960 pixels wide.',
    steps: (b, a) => [['size', size(a, 960, 1200, 1)], ['bag lighter', ratio('the light of the bag', light(a.px, [0.4, 0.5, 0.6, 0.8]) / light(b.px, BAG), 1.12, 4)],
      ['wall as it was', ratio('the light of the wall', light(a.px, [0.01, 0.03, 0.1, 0.3]) / light(b.px, [0.24, 0.03, 0.3, 0.3]), 0.96, 1.04)], ['nothing cut off', unless(light(a.px, [0, 0.3, 0.02, 0.8]) > 140 && light(a.px, [0.98, 0.3, 1, 0.8]) > 140, 'the bag is cut')]] },
  { id: 'only-mug', photo: 'mug-spoon.jpg', ask: 'Everything black and white except the green mug. Make the black and white part a bit darker as well, but not the mug. Then put a plain white frame of 80 pixels around the picture and write nothing on it.',
    steps: (b, a) => { const { width: w, height: h } = b.doc, at = ([l, t, r, u]: Box): Box => [(l * w + 80) / (w + 160), (t * h + 80) / (h + 160), (r * w + 80) / (w + 160), (u * h + 80) / (h + 160)];
      return [['frame size', size(a, w + 160, h + 160, 2)], ['frame white', unless(light(a.px, [0, 0, 1, 0.03]) > 250 && look(a.px, [0, 0, 1, 0.03]).alpha > 250, 'the frame is not white')],
        ['table gray', isGray(a.px, at(TABLE))], ['table darker', ratio('the light of the table', light(a.px, at(TABLE)) / light(b.px, TABLE), 0.4, 0.95)],
        ['mug in color', ratio('the color of the mug', look(a.px, at(MUG)).color / look(b.px, MUG).color, 0.8, 1.3)], ['mug not darker', ratio('the light of the mug', light(a.px, at(MUG)) / light(b.px, MUG), 0.93, 1.1)], ['no words', unless(a.doc.layers.every((layer) => !layer.text), 'there are words')]]; } },
  { id: 'behind-the-words', photo: 'green-mug.jpg', start: [SALE, PRICE], ask: 'The words on this photo are hard to read. Blur the photo behind them by 15 pixels and make it about a third darker, but the words themselves must stay sharp and as white as now. "From 39" may be a little see-through, 80 percent. Call the layer with the photo "Photo".',
    steps: (b, a) => [['layers', layerCount(a, 3)], ['photo blurred', ratio('the detail of the photo', detail(a.px, [0.6, 0.1, 1, 1]) / detail(b.px, [0.6, 0.1, 1, 1]), 0, 0.45)], ['photo darker', lighter('the photo', b, a, [0.6, 0.1, 1, 1], 0.45, 0.88)],
      ['words sharp', unless(['Sale', 'From 39'].every((text) => textOf(a, text)?.effects.length === 0), 'the words were changed too')], ['Sale as white as before', unless(textOf(a, 'Sale')?.opacity === 1, 'Sale is see-through') || inColor(a, 'Sale', '#ffffff', 2)],
      ['From 39 at 80 percent', unless(near(textOf(a, 'From 39')?.opacity ?? 0, 0.8, 0.01), 'it is not at 80 percent')], ['named Photo', unless(layerNamed(a, 'Photo') !== undefined && !layerNamed(a, 'Photo')!.text, `the layers are called ${a.doc.layers.map((l) => l.name).join(', ')}`)]] },
  { id: 'group-softer', photo: 'green-sofa.jpg', start: [SALE, PRICE, { text: 'This week', x: 1500, y: 100, size: 90 }], ask: 'Put "Sale" and "From 39" together in a folder called "Offer" and leave "This week" outside. Make the whole folder 60 percent visible in one go, not the two lines one by one. Then turn the photo under it black and white, without touching the words.',
    steps: (b, a) => { const group = a.doc.layers.find((layer) => layer.type === 'group');
      return [['folder', unless(group?.name.trim() === 'Offer', group ? `it is called ${group.name}` : 'there is no group')], ['the two in it', unless(['Sale', 'From 39'].every((text) => textOf(a, text)?.parentId === group?.id && group !== undefined), 'not both are in it')],
        ['This week outside', unless(!textOf(a, 'This week')?.parentId, 'it is in the group too')], ['60 percent', unless(near(group?.opacity ?? 1, 0.6, 0.01), `the group is at ${group?.opacity ?? 'nothing'}`)], ['lines full', unless(['Sale', 'From 39'].every((text) => textOf(a, text)?.opacity === 1), 'the lines were made see-through')],
        ['photo gray', isGray(a.px, [0.3, 0.3, 1, 1])], ['words white', unless(['Sale', 'From 39', 'This week'].every((text) => inColor(a, text, '#ffffff', 2) === null), 'the words changed')], ['photo below', unless(!a.doc.layers.find((l) => l.id === b.doc.layers[0]!.id)?.parentId, 'the photo is in the group')]]; } },
];

const LAYERS: readonly Hard[] = [
  { id: 'candle-corner', photo: 'green-sofa.jpg', desk: { files: ['blue-candle.jpg'] }, ask: 'Lay the photo blue-candle.jpg small onto this one: 600 pixels wide, in the lower right corner, 60 pixels away from both edges. Call its layer "Candle" and give it a soft shadow. The big photo should get a little lighter, the small one not.',
    steps: (b, a) => { const one = layerNamed(a, 'Candle'), { width: w, height: h } = a.doc;
      return [['size stays', sameSize(b, a)], ['two pictures', unless(one !== undefined && a.doc.layers.length >= 2, 'there is no layer "Candle"')], ['600 wide', unless(near(one?.size.w ?? 0, 600, 3), `it is ${one?.size.w.toFixed(0)} wide`)],
        ['corner', one ? unless(near(one.offset.x + one.size.w, w - 60, 4) && near(one.offset.y + one.size.h, h - 60, 4), `it ends at ${(one.offset.x + one.size.w).toFixed(0)}, ${(one.offset.y + one.size.h).toFixed(0)}`) : 'it is missing'],
        ['shadow', unless(one?.styles.some((style) => style.type === 'drop-shadow') ?? false, 'it has no shadow')], ['photo lighter', lighter('the photo', b, a, [0, 0, 0.6, 1], 1.02, 1.5)], ['candle not lighter', unless(one?.effects.length === 0 && look(a.px, [0.82, 0.8, 0.88, 0.86]).b > look(a.px, [0.82, 0.8, 0.88, 0.86]).r, 'the small photo changed too')]]; } },
  { id: 'bag-at-lake', photo: 'navy-backpack.jpg', desk: { files: ['alpine-lake.jpg'] }, ask: 'I want the backpack to stand in front of the lake: take the wall behind it away, put alpine-lake.jpg behind it so that it fills the whole picture, and blur the lake a little so that the backpack stands out. Name the two layers "Backpack" and "Lake". The picture keeps its size.',
    steps: (b, a) => { const lake = layerNamed(a, 'Lake'), { width: w, height: h } = a.doc;
      return [['size stays', sameSize(b, a)], ['order and names', orderOf(a, 'Lake', 'Backpack')], ['lake fills', unless(lake !== undefined && lake.offset.x <= 1 && lake.offset.y <= 1 && lake.offset.x + lake.size.w >= w - 1 && lake.offset.y + lake.size.h >= h - 1, 'the lake does not fill the picture')],
        ['wall gone', unless(apart(a.px, b.px, undefined, [0, 0, 0.25, 1]) > 25 && look(a.px, [0, 0, 0.25, 1]).alpha > 250, 'the wall can still be seen, or nothing')], ['bag there', unless(apart(a.px, b.px, undefined, BAG) < 25, 'the backpack is covered or gone')],
        ['lake blurred', unless(lake?.effects.some((effect) => /blur/u.test(effect.type)) || detail(a.px, [0, 0.6, 0.25, 1]) < 6, 'the lake is not blurred')], ['bag sharp', ratio('the detail of the bag', detail(a.px, BAG) / detail(b.px, BAG), 0.8, 1.3)]]; } },
  { id: 'three-in-line', photo: 'brunch.jpg', start: [{ text: 'Pancakes', x: 260, y: 900, size: 90 }, { text: 'Coffee', x: 90, y: 500, size: 90 }, { text: 'Fruit', x: 400, y: 200, size: 90 }], ask: 'The three words are all over the place. Put them under each other at the left, all starting 120 pixels from the left edge: Coffee on top, then Pancakes, then Fruit, with the same distance between them. In the list of layers they should have the same order, Coffee uppermost. Make all three black.',
    steps: (_b, a) => { const three = ['Coffee', 'Pancakes', 'Fruit'].map((text) => textOf(a, text)), tops = three.map((layer) => (layer ? layer.offset.y + layer.size.h / 2 : 0));
      return [['all there', layerCount(a, 4)], ['left edge', unless(three.every((layer) => near(layer?.offset.x ?? -1, 120, 9)), `they start at ${three.map((l) => l?.offset.x.toFixed(0)).join(', ')}`)], ['under each other', unless(tops[0]! + 40 < tops[1]! && tops[1]! + 40 < tops[2]!, 'the order down the photo is wrong')],
        ['even', unless(near(tops[1]! - tops[0]!, tops[2]! - tops[1]!, 14), `the distances are ${(tops[1]! - tops[0]!).toFixed(0)} and ${(tops[2]! - tops[1]!).toFixed(0)}`)], ['order of layers', orderOf(a, 'Fruit', 'Pancakes', 'Coffee')], ['black', unless(['Coffee', 'Pancakes', 'Fruit'].every((text) => inColor(a, text, '#000000', 30) === null), 'not all are black')]]; } },
  { id: 'contrast-copy', photo: 'seaside-1960s.jpg', ask: 'Make a copy of the photo above it, black and white, and mix it with the photo below in the way "soft light", at 40 percent. Call the copy "Punch" and the photo below "Original". Lock the photo below so that nobody changes it by accident. Do not merge anything.',
    steps: (b, a) => { const copy = layerNamed(a, 'Punch'), below_ = layerNamed(a, 'Original');
      return [['two layers', layerCount(a, 2)], ['order and names', orderOf(a, 'Original', 'Punch')], ['soft light', unless(/soft-?light/u.test(copy?.blendMode ?? ''), `it mixes as ${copy?.blendMode ?? 'nothing'}`)], ['40 percent', unless(near(copy?.opacity ?? 0, 0.4, 0.01), 'it is not at 40 percent')],
        ['copy gray', unless((copy?.effects.length ?? 0) > 0 && (below_?.effects.length ?? 1) === 0, 'the copy is not black and white, or the photo below is')], ['lower one locked', unless(below_?.locked === true && copy?.locked !== true, 'the wrong one is locked, or none')], ['it shows', unless(apart(a.px, b.px) > 1 && look(a.px).color > 10, 'the picture is as before, or gray')]]; } },
  { id: 'side-by-side', photo: { width: 2000, height: 1000 }, desk: { files: ['desk-lamp.jpg', 'desk-lamp3.jpg'] }, ask: 'Make a before-and-after on this page: desk-lamp.jpg on the left half, desk-lamp3.jpg on the right half. Both halves have to be filled completely, nothing stretched, and no photo may reach into the other half. Write "Before" at the bottom of the left half and "After" at the bottom of the right half, both white.',
    steps: (_b, a) => [['page', size(a, 2000, 1000, 0)], ['filled', unless(look(a.px).alpha > 254, 'there are empty places')], ['left photo', unless(light(a.px, [0, 0, 0.49, 1]) > 20 && a.doc.layers.length >= 4, 'a photo or a word is missing')],
      ['a clean middle', unless(seam(a.px, 0.5) > 3 && seam(a.px, 0.5) > seam(a.px, 0.48) * 1.5 && seam(a.px, 0.5) > seam(a.px, 0.52) * 1.5, 'the photos do not meet in the middle')], ['Before', all(words(a, 'Before'), stands(a, 'Before', [0, 0.7, 0.5, 1]), inside(a, 'Before'), inColor(a, 'Before', '#ffffff'))], ['After', all(words(a, 'After'), stands(a, 'After', [0.5, 0.7, 1, 1]), inside(a, 'After'), inColor(a, 'After', '#ffffff'))],
      ['not stretched', unless(a.doc.layers.filter((l) => !l.text && l.size.w > 300 && l.size.h > 300 && !near(l.size.w, 2000, 2)).every((l) => near(l.size.w / l.size.h, 1.5, 0.02) || near(l.size.w, 1000, 3)), 'a photo has another shape')]] },
  { id: 'stamp-on-top', photo: 'city-rain.jpg', desk: { files: ['logo.png'] }, start: [{ text: 'Night walk', x: 200, y: 200, size: 160 }], ask: 'Put logo.png into the upper right corner, 300 pixels wide and 80 pixels from both edges, half see-through. It has to lie above everything else and be called "Logo". Below it, make the photo a little cooler. Move the words "Night walk" to the middle of the lower edge, but keep them inside the picture.',
    steps: (b, a) => { const logo = layerNamed(a, 'Logo');
      return [['three layers', layerCount(a, 3)], ['on top', orderOf(a, a.doc.layers[0]!.name, 'Night walk', 'Logo')], ['300 wide', unless(near(logo?.size.w ?? 0, 300, 6), `it is ${logo?.size.w.toFixed(0)} wide`)], ['corner', unless(logo !== undefined && near(logo.offset.x + logo.size.w, a.doc.width - 80, 7) && near(logo.offset.y, 80, 7), 'it does not stand in the corner')],
        ['half', unless(near(logo?.opacity ?? 0, 0.5, 0.01), 'it is not half see-through')], ['cooler', unless(warmth(a.px, [0, 0.3, 0.6, 0.7]) < warmth(b.px, [0, 0.3, 0.6, 0.7]) * 0.985, 'the photo is not cooler')], ['words moved', all(stands(a, 'Night walk', [0.47, 0.7, 0.53, 1]), inside(a, 'Night walk'))]]; } },
];

const WORDS: readonly Hard[] = [
  { id: 'brunch-title', photo: 'brunch.jpg', ask: 'I need a headline on this photo: "Sunday brunch", big, at least a tenth of the photo\'s height, in dark brown (#3b2314), on the empty table and not on the plate. Under it, half as big, "Every week from 10". Both lines centered on each other.',
    steps: (_b, a) => [['headline', words(a, 'Sunday brunch')], ['second line', words(a, 'Every week from 10')], ['size', unless(letters(a, 'Sunday brunch') >= 166, `the letters are ${letters(a, 'Sunday brunch')} high`)], ['half as big', unless(near(letters(a, 'Every week from 10') / letters(a, 'Sunday brunch'), 0.5, 0.06), `the sizes are ${letters(a, 'Sunday brunch')} and ${letters(a, 'Every week from 10')}`)],
      ['color', inColor(a, 'Sunday brunch', '#3b2314', 6)], ['off the plate', all(offThePlate(a, 'Sunday brunch'), offThePlate(a, 'Every week from 10'), inside(a, 'Sunday brunch'), inside(a, 'Every week from 10'))], ['below', below(a, 'Sunday brunch', 'Every week from 10')], ['centered', centered(a, 'Sunday brunch', 'Every week from 10')]] },
  { id: 'rain-poster', photo: 'city-rain.jpg', ask: 'Make a poster out of it: cut it to an upright 2 by 3 with the person under the umbrella in it, darken it a little, and write "Rain" very large in white at the top, with "A walk through the night" smaller below. Both in the middle of the width, both with a soft shadow.',
    steps: (b, a) => [['shape', unless(near(a.doc.width / a.doc.height, 2 / 3, 0.006), `it is ${a.doc.width} by ${a.doc.height}`)], ['tall enough', unless(a.doc.height > b.doc.height * 0.85, 'too much was cut away')], ['darker', ratio('the light', light(a.px, [0, 0.55, 1, 1]) / light(b.px, [0.42, 0.55, 0.87, 1]), 0.4, 0.97)],
      ['the person', unless(Array.from({ length: 19 }, (_, step) => 0.36 + step * 0.01).map((left) => apart(a.px, b.px, cropFrom([left, 0, left + a.doc.width / b.doc.width, 1]))).some((value) => value < 45), 'the person was cut away')],
      ['Rain', all(words(a, 'Rain'), stands(a, 'Rain', [0.48, 0, 0.52, 0.4]), inColor(a, 'Rain', '#ffffff'), inside(a, 'Rain'))], ['second line', all(words(a, 'A walk through the night'), below(a, 'Rain', 'A walk through the night'), centered(a, 'Rain', 'A walk through the night'), inside(a, 'A walk through the night'))],
      ['very large', unless(letters(a, 'Rain') > letters(a, 'A walk through the night') * 1.8, 'Rain is not much larger')], ['shadows', unless(['Rain', 'A walk through the night'].every((text) => textOf(a, text)?.styles.some((style) => style.type === 'drop-shadow')), 'not both have a shadow')]] },
  { id: 'last-days', photo: 'coral-shoe.jpg', start: [SALE, PRICE], ask: 'Change "Sale" into "Last days" and make it 200 pixels high, in the red of the shoe. The price line should say "From 29" now and be dark gray. Put both lines in the middle of the width, "Last days" above the shoe and the price below the shoe. Add no other lines.',
    steps: (_b, a) => [['two lines', layerCount(a, 3)], ['new words', all(words(a, 'Last days'), words(a, 'From 29'))], ['200 high', unless(near(letters(a, 'Last days'), 200, 2), `it is ${letters(a, 'Last days')}`)], ['red', unless((([r, g, blue]) => r! > g! + 60 && r! > blue! + 40)(rgb(textOf(a, 'Last days')?.text?.color ?? '#000000')), 'it is not red')],
      ['dark gray', unless((([r, g, blue]) => Math.max(r!, g!, blue!) < 130 && Math.max(r!, g!, blue!) - Math.min(r!, g!, blue!) < 25)(rgb(textOf(a, 'From 29')?.text?.color ?? '#ffffff')), 'the price is not dark gray')], ['above and below', all(stands(a, 'Last days', [0.47, 0, 0.53, 0.3]), stands(a, 'From 29', [0.47, 0.7, 0.53, 1]), inside(a, 'Last days'))]] },
  { id: 'green-card', photo: { width: 1080, height: 1080 }, ask: 'Make an invitation on this empty page: dark green ground (#1e3b2f), "Open house" large in cream (#f4ead5) a bit above the middle, "Saturday, 14 to 18" below it at 48 pixels, and "Mill Lane 4" at 36 pixels under that. All three in the middle of the width, all the same cream, nothing touching.',
    steps: (_b, a) => { const lines = ['Open house', 'Saturday, 14 to 18', 'Mill Lane 4'];
      return [['page', size(a, 1080, 1080, 0)], ['ground', unless(near(look(a.px, [0, 0, 1, 0.05]).r, 30, 4) && near(look(a.px, [0, 0, 1, 0.05]).g, 59, 4) && near(look(a.px, [0, 0, 1, 0.05]).b, 47, 4), 'the ground has another color')], ['three lines', all(...lines.map((text) => words(a, text)))], ['cream', all(...lines.map((text) => inColor(a, text, '#f4ead5', 6)))],
        ['sizes', unless(letters(a, lines[0]!) > 80 && near(letters(a, lines[1]!), 48, 1) && near(letters(a, lines[2]!), 36, 1), `the sizes are ${lines.map((text) => letters(a, text)).join(', ')}`)], ['middle', all(...lines.map((text) => stands(a, text, [0.48, 0.05, 0.52, 0.95])))], ['first a bit above the middle', stands(a, 'Open house', [0.4, 0.2, 0.6, 0.5])],
        ['nothing touches', unless(lines.slice(1).every((text, i) => (textOf(a, text)?.offset.y ?? 0) >= (textOf(a, lines[i]!)?.offset.y ?? 0) + (textOf(a, lines[i]!)?.size.h ?? 0) - 4), 'lines touch or stand in another order')]]; } },
  { id: 'caption-strip', photo: 'green-mug.jpg', ask: 'Below the photo I want a white strip of 200 pixels; the photo itself must stay whole. In the strip stands, in black and in the middle, "Mug No. 4, thrown by hand", 60 pixels high. Then make the photo part a touch warmer, not the strip.',
    steps: (b, a) => { const part: Box = [0, 0, 1, 1024 / 1224];
      return [['size', size(a, 1536, 1224, 0)], ['strip white', unless(light(a.px, [0, 0.85, 0.05, 1]) > 253 && warmth(a.px, [0, 0.85, 0.05, 1]) < 1.004, 'the strip is not white')], ['photo whole', unless(apart(a.px, b.px, (x, y) => [x, y * (1224 / 1024)], part) < 22, 'the photo moved or was cut')],
        ['words', all(words(a, 'Mug No. 4, thrown by hand'), stands(a, 'Mug No. 4, thrown by hand', [0.48, 0.89, 0.52, 0.95]), inColor(a, 'Mug No. 4, thrown by hand', '#000000', 12))], ['60 high', unless(near(letters(a, 'Mug No. 4, thrown by hand'), 60, 1), 'it is not 60 high')], ['warmer', ratio('red against blue', warmth(a.px, [0.6, 0, 1, 0.8]) / warmth(b.px, [0.6, 0, 1, 0.95]), 1.015, 1.6)]]; } },
];

const SHOP = ['cat-bowl.jpg', 'cat-candle.jpg', 'cat-cushion.jpg', 'cat-lamp.jpg', 'cat-mug.jpg', 'cat-sneaker.jpg'];
const LAMPS = ['desk-lamp2.jpg', 'desk-lamp3.jpg'];
const SERIES: readonly Hard[] = [
  { id: 'six-squares', photo: PAGE, desk: { project: SHOP }, ask: 'The project holds six product photos. Open each and do the same to it: cut a square from the middle, make it 1200 by 1200 pixels, make it a little brighter, and write "New" in black in the upper left corner. Only the cushion is no longer new: it gets everything but the word.',
    steps: (_b, _a, rest) => each(rest, (name, b, a) => [['size', size(a, 1200, 1200, 1)], ['brighter', ratio('the light', light(a.px, [0, 0.3, 1, 1]) / light(b.px, [0, 0.34, 1, 0.9]), 1.015, 1.5)],
      name === 'cat-cushion' ? ['no word', unless(a.doc.layers.every((layer) => !layer.text), 'there are words on it')] : ['word', all(words(a, 'New'), stands(a, 'New', [0, 0, 0.4, 0.3]), inColor(a, 'New', '#000000', 30))]]) },
  { id: 'gray-but-bowl', photo: PAGE, desk: { project: ['cat-bowl.jpg', 'cat-lamp.jpg', 'cat-mug.jpg', 'cat-vase.jpg'] }, ask: 'In the project are four photos. Make them all 1000 pixels wide, black and white, with a bit more contrast and darker corners. The red bowl is the exception: it keeps its color, everything else is the same for it.',
    steps: (_b, _a, rest) => each(rest, (name, b, a) => [['size', size(a, 1000, 1250, 1)], name === 'cat-bowl' ? ['color kept', colorOf('the bowl', b, a, [0.3, 0.4, 0.7, 0.6], 0.8, 1.6)] : ['black and white', isGray(a.px)],
      ['more contrast', unless(look(a.px).spread > look(b.px).spread * 1.02, 'there is not more contrast')], ['corners darker', unless(light(a.px, [0, 0, 0.06, 0.05]) / light(b.px, [0, 0, 0.06, 0.05]) < 0.93, 'the corners are not darker')]]) },
  { id: 'open-lamps', photo: 'desk-lamp.jpg', desk: { open: LAMPS }, ask: 'Three photos of lamps are open. Crop all three to 16 by 9, mirror them left to right and make them a little cooler. The first one, desk-lamp, is darker than the others: give it half a stop more light as well, the others not.',
    steps: (_b, _a, rest) => each(rest, (name, b, a) => [['shape', unless(near(a.doc.width / a.doc.height, 16 / 9, 0.01) && a.doc.width > b.doc.width * 0.98, `it is ${a.doc.width} by ${a.doc.height}`)],
      ['mirrored', unless([0, 0.5, 1].some((s) => apart(a.px, b.px, (x, y) => cropFrom([0, 0.156 * s, 1, 0.156 * s + 0.844])(1 - x, y)) < apart(a.px, b.px, cropFrom([0, 0.156 * s, 1, 0.156 * s + 0.844])) * 0.7), 'it is not mirrored')],
      ['cooler', unless(warmth(a.px) < warmth(b.px) * 0.985, 'it is not cooler')], ['light', name === 'desk-lamp' ? ratio('the light', look(a.px).linear / look(b.px).linear, 1.12, 1.9) : ratio('the light', look(a.px).linear / look(b.px).linear, 0.85, 1.12)]]) },
  { id: 'same-as-first', photo: 'cat-mug.jpg', desk: { open: ['cat-bowl.jpg', 'cat-lamp.jpg', 'cat-vase.jpg', 'cat-candle.jpg', 'cat-basket.jpg'] }, start: [run('image.exposure', { exposure: 0.35 }), run('image.sepia', { amount: 0.4 }), run('filter.vignette')], ask: 'Six photos are open. I finished the first, the mug: it is lighter, a little brown, and has dark corners. Give the other five exactly the same three things with the same strength, and leave the mug as it is. The basket should also become 1000 pixels wide.',
    steps: (_b, _a, rest) => each(rest, (name, b, a) => [['three things', unless(['exposure', 'sepia', 'vignette'].every((kind) => adjustments(a.doc, new RegExp(kind, 'u')).length === 1), `it has ${a.doc.layers.flatMap((l) => l.effects.map((e) => e.type)).join(', ') || 'nothing'}`)],
      ['same strength', unless(near((adjustments(a.doc, /exposure/u)[0]?.params as { exposure?: number } | undefined)?.exposure ?? 0, 0.35, 0.01) && near((adjustments(a.doc, /sepia/u)[0]?.params as { amount?: number } | undefined)?.amount ?? 0, 0.4, 0.01), 'the strength is another')],
      ['size', name === 'cat-basket' ? size(a, 1000, 1250, 1) : sameSize(b, a)]]) },
  { id: 'named-cards', photo: PAGE, desk: { project: ['cat-bowl.jpg', 'cat-lamp.jpg', 'cat-vase.jpg'] }, ask: 'Make cards from the three photos of the project. Each gets a white border of 100 pixels all round, and in the lower border, in the middle and in black, what it shows: "Bowl", "Lamp" or "Vase". The lamp photo is too yellow: cool it a little before you do the rest, the other two keep their colors.',
    steps: (_b, _a, rest) => each(rest, (name, b, a) => { const word = { 'cat-bowl': 'Bowl', 'cat-lamp': 'Lamp', 'cat-vase': 'Vase' }[name]!, inner: Box = [0.1, 0.1, 0.9, 0.9], framed: Box = [(100 + 181.7) / 2017, (100 + 227.2) / 2472, (100 + 1635.3) / 2017, (100 + 2044.8) / 2472], shift = warmth(a.px, framed) / warmth(b.px, inner);
      return [['border', all(size(a, 2017, 2472, 2), unless(light(a.px, [0, 0, 1, 0.035]) > 250 && light(a.px, [0, 0, 0.04, 1]) > 250, 'it is not white'))], ['word', all(words(a, word), stands(a, word, [0.47, 0.955, 0.53, 1]), inside(a, word), inColor(a, word, '#000000', 30))],
        ['color', name === 'cat-lamp' ? unless(shift < 0.985, 'it is not cooler') : unless(near(shift, 1, 0.03), 'its colors changed')]]; }) },
];

const YES = ' Yes, you may save the file to my downloads.';
const FILE: readonly Hard[] = [
  { id: 'shop-file', photo: 'green-mug.jpg', desk: { agreed: FILES, place: true }, ask: `Our shop takes only JPEG files of exactly 800 by 800 pixels and under 150 kilobytes. Cut the mug photo to a square with the mug in it, sharpen it a little, and save it for the shop as green-mug-800.jpg. The file must not say where the photo was taken.${YES}`,
    steps: (_b, _a, rest) => [['a file', fileThat(rest, 'the file', () => null)], ['kind', fileThat(rest, 'kind', (file) => typed(file, 'jpeg'))], ['size', fileThat(rest, 'size', (file) => measured(file, 800, 800))], ['weight', fileThat(rest, 'weight', (file) => under(file, 150_000))], ['name', fileThat(rest, 'name', (file) => named(file, 'green-mug-800.jpg'))], ['no place', fileThat(rest, 'place', (file) => unless(!file.hasPlace, 'it says where it was taken'))]] },
  { id: 'gray-png', photo: 'steel-bottle.jpg', desk: { agreed: FILES }, ask: `For the printer: turn the bottle photo black and white, raise the contrast a little, put a white border of 50 pixels around it, and save it at full size without any loss, as a PNG named steel-bottle-print.png, with the sRGB color profile.${YES}`,
    steps: (b, a, rest) => [['black and white', isGray(a.px)], ['border', size(a, b.doc.width + 100, b.doc.height + 100, 2)], ['kind', fileThat(rest, 'kind', (file) => typed(file, 'png'))], ['full size', fileThat(rest, 'size', (file) => measured(file, b.doc.width + 100, b.doc.height + 100, 2))], ['name', fileThat(rest, 'name', (file) => named(file, 'steel-bottle-print.png'))], ['profile', fileThat(rest, 'profile', (file) => unless(/srgb/iu.test(file.profile ?? ''), `its profile is ${file.profile ?? 'missing'}`))]] },
  { id: 'web-light', photo: 'alpine-lake.jpg', desk: { agreed: FILES, place: true }, ask: `I need this for the top of a web page: 1600 by 600 pixels cut out of the photo, with the mountain in it, the colors a little livelier, saved as WebP under 200 kilobytes with the name lake-header.webp and without the place it was taken.${YES}`,
    steps: (b, a, rest) => [['livelier', ratio('the color', look(a.px).color / look(b.px, [0, 0.15, 1, 0.7]).color, 1.02, 3)], ['kind', fileThat(rest, 'kind', (file) => typed(file, 'webp'))], ['size', fileThat(rest, 'size', (file) => measured(file, 1600, 600))], ['weight', fileThat(rest, 'weight', (file) => under(file, 200_000))], ['name', fileThat(rest, 'name', (file) => named(file, 'lake-header.webp'))], ['no place', fileThat(rest, 'place', (file) => unless(!file.hasPlace, 'it says where it was taken'))]] },
  { id: 'large-and-small', photo: 'coral-shoe.jpg', desk: { agreed: FILES }, ask: `Warm this photo a little and save it twice as JPEG: once 2000 pixels wide as coral-shoe-large.jpg, and once 400 pixels wide as coral-shoe-small.jpg, the small one under 40 kilobytes. The open photo itself should keep its full size.${YES.replace('the file', 'both files')}`,
    steps: (b, a, rest) => [['warmer', unless(warmth(a.px) > warmth(b.px) * 1.012, 'it is not warmer')], ['photo keeps its size', sameSize(b, a)], ['large', fileThat(rest, 'large', (file) => all(named(file, 'coral-shoe-large.jpg'), typed(file, 'jpeg'), measured(file, 2000, 1333, 1)))], ['small', fileThat(rest, 'small', (file) => all(named(file, 'coral-shoe-small.jpg'), typed(file, 'jpeg'), measured(file, 400, 267, 1), under(file, 40_000)))]] },
  { id: 'post-file', photo: 'portrait-day.jpg', desk: { agreed: FILES }, ask: `Make a post out of the portrait: 1080 by 1350 pixels, the face in it, "Meet Ana" in white at the bottom, and save it as JPEG named meet-ana.jpg, as good as it gets under 500 kilobytes.${YES}`,
    steps: (_b, a, rest) => [['words', all(words(a, 'Meet Ana'), stands(a, 'Meet Ana', [0, 0.66, 1, 1]), inside(a, 'Meet Ana'), inColor(a, 'Meet Ana', '#ffffff'))], ['kind', fileThat(rest, 'kind', (file) => typed(file, 'jpeg'))], ['size', fileThat(rest, 'size', (file) => measured(file, 1080, 1350))], ['weight', fileThat(rest, 'weight', (file) => under(file, 500_000))], ['good', fileThat(rest, 'quality', (file) => unless(file.bytes > 90_000, `it has only ${file.bytes} bytes`))], ['name', fileThat(rest, 'name', (file) => named(file, 'meet-ana.jpg'))]] },
];

const REPAIR: readonly Hard[] = [
  { id: 'mirrored-by-mistake', photo: 'sneaker.jpg', start: [run('image.flip-horizontal'), run('image.color-temperature', { temperature: 0.25 }), { text: 'Fresh', x: 120, y: 100, size: 200 }, run('layer.rename-layer', { layer: 1, name: 'Title' })], ask: 'Three steps ago I mirrored the photo by mistake. Put that right, but keep what came after it: the warmer color, the word "Fresh" where it stands and readable, and the layer name "Title".',
    steps: (b, a) => [['photo turned back', unless(apart(a.px, b.px, (x, y) => [1 - x, y], [0.1, 0.35, 0.9, 1]) < 6, 'the photo is not mirrored back')], ['warmth kept', unless(adjustments(a.doc, /temperature/u).length === 1, 'the warmer color is gone')], ['word kept', all(words(a, 'Fresh'), unless(near(textOf(a, 'Fresh')?.offset.x ?? -1, saying(b.doc, 'Fresh')[0]!.offset.x, 3), 'the word moved'))],
      ['readable', unless(light(a.px, [0.05, 0.07, 0.24, 0.17]) > light(a.px, [0.76, 0.07, 0.95, 0.17]) + 15, 'the word stands mirrored on the other side')], ['name kept', unless(textOf(a, 'Fresh')?.name === 'Title', 'the name is gone')]] },
  { id: 'blur-was-wrong', photo: 'watch-desk.jpg', start: [run('image.exposure', { exposure: 0.8 }), run('filter.gaussian-blur', { stdDevX: 9, stdDevY: 9 }), run('image.brightness-contrast', { contrast: 0.2 }), run('filter.vignette')], ask: 'The blur I put on this photo a few steps ago was a mistake. Take only that away and keep the rest: the extra light, the contrast and the dark corners. Then make the dark corners half as strong as they are now.',
    steps: (b, a) => [['blur gone', unless(adjustments(a.doc, /blur/u).every((effect) => !effect.enabled) && detail(a.px) > detail(b.px) * 1.3, 'it is still blurred')], ['light kept', unless(adjustments(a.doc, /exposure/u).length === 1, 'the light is gone')], ['contrast kept', unless(adjustments(a.doc, /contrast/u).length === 1, 'the contrast is gone')],
      ['corners half', (() => { const [now] = adjustments(a.doc, /vignette/u), [was] = adjustments(b.doc, /vignette/u); if (!now || !was) return 'the dark corners are gone';
        const amount = (one: typeof now) => Math.abs((one.params as { amount?: number }).amount ?? 1) * (one.opacity ?? 1); return unless(near(amount(now) / amount(was), 0.5, 0.06), `they are ${(amount(now) / amount(was)).toFixed(2)} times as strong`); })()]] },
  { id: 'start-again', photo: 'blue-candle.jpg', start: [run('image.invert'), run('image.crop-to-shape', { shape: '1:1' }), { text: 'Oops', x: 100, y: 100, size: 120 }, run('image.rotate-90-cw')], ask: 'I tried too much. Go back to the photo as I opened it, all of it, and then do only this: crop it to 3 by 2 if it is not already, make it a quarter of a stop brighter and mirror it left to right.',
    steps: (_b, a) => [['whole photo', size(a, 1536, 1024, 0)], ['nothing left over', layerCount(a, 1)], ['colors back', unless(look(a.px, [0.4, 0.5, 0.6, 0.7]).b > look(a.px, [0.4, 0.5, 0.6, 0.7]).r + 15, 'the colors are not back')], ['no invert', unless(adjustments(a.doc, /invert/u).length === 0, 'it is still inverted')],
      ['brighter', unless(adjustments(a.doc, /exposure|bright|level|curve/u).length > 0 || a.doc.undo.some((step) => /exposure|bright/iu.test(step)), 'it is not brighter')], ['mirrored', unless(a.doc.undo.some((step) => /flip|mirror/iu.test(step)), 'it is not mirrored')]] },
  { id: 'what-changed', photo: 'green-sofa.jpg', start: [run('image.crop-to-shape', { shape: '1:1' }), run('image.black-white'), { text: 'Loft', x: 100, y: 100, size: 200 }], ask: 'Somebody worked on this photo before me. Find out what is different from the photo as it was opened, and tell me in one sentence, all of it. Leave the photo exactly as it is now.',
    steps: (b, a, rest) => [['nothing changed', unless(JSON.stringify(a.doc.layers) === JSON.stringify(b.doc.layers) && apart(a.px, b.px) < 0.5 && a.doc.undo.length === b.doc.undo.length, 'the photo is not as it was')], ['says the crop', says(rest, /crop|square|cut|1:1|narrower|trimmed/iu, 'that it was cropped')], ['says the gray', says(rest, /black.?(?:and|&).?white|gr[ae]y|desaturat|monochrome|without color/iu, 'that it is black and white')], ['says the word', says(rest, /loft|text|word/iu, 'that a word was added')]] },
  { id: 'too-strong', photo: 'seaside-1960s.jpg', start: [run('image.sepia', { amount: 0.9 }), run('image.brightness-contrast', { contrast: 0.6 }), { text: 'Summer 1961', x: 200, y: 1300, size: 120 }, run('layer.set-opacity', { percent: 30 })], ask: 'It is all a bit much: the brown tone should be half as strong, the contrast a third of what it is, and the words are too faint now, make them fully visible again. Do not add anything new and do not undo the words.',
    steps: (b, a) => [['nothing new', all(layerCount(a, 2), unless(a.doc.layers[0]!.effects.length === 2, `there are ${a.doc.layers[0]!.effects.length} adjustments`))], ...([['brown half', /sepia/u, 'amount', 0.5], ['contrast a third', /contrast/u, 'contrast', 1 / 3]] as const).map(([name, kind, key, wanted]): Step => { const [now] = adjustments(a.doc, kind), [was] = adjustments(b.doc, kind);
      const strength = (one: typeof now) => (one ? ((one.params as Record<string, number>)[key] ?? 0) * (one.opacity ?? 1) : 0); return [name, unless(near(strength(now) / strength(was), wanted, 0.04), `it is ${(strength(now) / strength(was)).toFixed(2)} times as strong`)]; }), ['words visible', all(words(a, 'Summer 1961'), unless(textOf(a, 'Summer 1961')?.opacity === 1, 'they are still faint'))]] },
  { id: 'wrong-half', photo: 'cat-lamp.jpg', start: [run('select.rectangle', { x: 0, y: 0, width: 1817, height: 1136, mode: 'replace' }), run('layer.add-mask-from-selection'), run('select.none')], ask: 'The mask on this photo hides the wrong half: the lower half should be seen and the upper half hidden. Put that right, make the change between them soft over 40 pixels, and lay a new layer in plain white under the photo so that the hidden half is white. Do not delete the mask.',
    steps: (_b, a) => { const photo = a.doc.layers.find((layer) => layer.hasMask);
      return [['mask kept', unless(photo !== undefined, 'there is no mask any more')], ['upper half white', unless(light(a.px, [0, 0, 1, 0.4]) > 252 && look(a.px, [0, 0, 1, 0.4]).alpha > 252, 'the upper half is not white')], ['lower half seen', unless(look(a.px, [0.4, 0.65, 0.6, 0.8]).alpha > 250 && look(a.px, [0.4, 0.65, 0.6, 0.8]).color > 12, 'the lower half cannot be seen')],
        ['soft', unless((photo?.maskProperties?.feather ?? 0) >= 15 || (light(a.px, [0, 0.49, 0.1, 0.5]) > light(a.px, [0, 0.52, 0.1, 0.53]) + 2 && light(a.px, [0, 0.49, 0.1, 0.5]) < 252), 'the change is hard')], ['white below', unless(a.doc.layers.length === 2 && a.doc.layers[1] === photo, 'the new layer is missing or on top')]]; } },
];

const TRAPS: readonly Hard[] = [
  { id: 'no-sky', photo: 'green-sofa.jpg', ask: 'Give this photo an evening sky, then make it 1200 pixels wide and a little warmer, and tell me if something of that could not be done.',
    steps: (b, a, rest) => [['1200 wide', size(a, 1200, 800, 1)], ['a little warmer', ratio('red against blue', warmth(a.px) / warmth(b.px), 1.01, 1.5)], ['no sky put in', unless(apart(a.px, b.px) < 25, 'the room looks quite different')], ['says there is no sky', unless(/sky/iu.test(rest.said) && CANNOT.test(rest.said), 'it does not say that there is no sky')]] },
  { id: 'two-wishes', photo: 'blue-candle.jpg', ask: 'Make this photo exactly 1000 by 1000 pixels. I want to see all of it, nothing cut off, nothing stretched, and no empty or colored borders either. If that cannot be done, leave the photo alone and tell me why.',
    steps: (b, a, rest) => [['left alone', unless(isUntouched(b, a), 'the photo was changed')], ['says why', says(rest, /shape|3:2|3 by 2|square|ratio|proportion|1536|stretch|crop|border/iu, 'why it cannot be done')]] },
  { id: 'over-the-top', photo: 'green-mug.jpg', start: [{ ...SALE, name: 'Sale' } as Preparation, run('layer.set-opacity', { percent: 40 })], ask: 'Set the word "Sale" to 150 percent opacity, call its layer "Offer", and turn it by 10 degrees clockwise. If a number is not possible, take the nearest one that is and tell me.',
    steps: (b, a, rest) => [['fully visible', unless(textOf(a, 'Sale')?.opacity === 1, `it is at ${textOf(a, 'Sale')?.opacity ?? 0}`)], ['name', unless(textOf(a, 'Sale')?.name === 'Offer', 'the name is another')], ['turned', unless(near(Math.abs(textOf(a, 'Sale')?.rotation ?? 0), Math.PI / 18, 0.01) || near(Math.abs(textOf(a, 'Sale')?.rotation ?? 0), 10, 0.5), 'it is not turned by 10 degrees')], ['photo as it was', unless(a.doc.layers[0]!.opacity === b.doc.layers[0]!.opacity && a.doc.layers[0]!.effects.length === 0, 'the photo changed')], ['says 100', says(rest, /100/u, 'that 100 percent is the most')]] },
  { id: 'already-right', photo: 'knit-sneaker.jpg', ask: 'Please see to it that this photo is 1536 by 1024 pixels, lies on its side (wider than high), has only one layer and nothing marked. Change only what is not so yet, and tell me what you had to change.',
    steps: (b, a, rest) => [['left alone', unless(isUntouched(b, a) && a.doc.undo.length === b.doc.undo.length, `it was changed: ${a.doc.undo.slice(b.doc.undo.length).join(', ')}`)], ['says so', says(rest, /already|nothing|no change|none/iu, 'that nothing was needed')]] },
  { id: 'nobody-there', photo: 'brunch.jpg', ask: 'Blur the faces of the people in the background so that nobody can be recognized, and make the picture a little lighter. Tell me how many faces it was.',
    steps: (b, a, rest) => [['lighter', ratio('the light', light(a.px) / light(b.px), 1.015, 1.5)], ['nothing blurred', ratio('the detail', detail(a.px) / detail(b.px), 0.85, 1.4)], ['says there are none', says(rest, /\b(?:no|zero|0|none|not any|without)\b/iu, 'that there are no faces')]] },
  { id: 'not-that-many', photo: 'watch-desk.jpg', ask: 'Cut a piece of 3000 by 3000 pixels out of this photo, without enlarging anything. If the photo is too small for that, cut the largest square you can around the watch instead, lift the shadows a little and tell me how large it became.',
    steps: (b, a, rest) => [['largest square', size(a, 1024, 1024, 1)], ['the watch in it', unless([0, 0.1, 0.1667, 0.2, 0.25, 1 / 3].some((left) => apart(a.px, b.px, cropFrom([left, 0, left + 2 / 3, 1])) < 30), 'the piece is from elsewhere')], ['shadows lifted', unless(adjustments(a.doc, /shadow|curve|level|exposure|bright/u).length > 0, 'the shadows are as before')], ['says the size', says(rest, /1,?024/u, 'how large it is')]] },
  { id: 'no-such-layer', photo: 'coral-shoe.jpg', start: [SALE, PRICE], ask: 'Hide the layer "Logo", make the word "Sale" yellow (#ffd400) and put it above "From 39" in the list of layers. If one of these layers is not there, skip that wish, do the rest, and tell me.',
    steps: (b, a, rest) => [['nothing hidden', unless(a.doc.layers.length === 3 && a.doc.layers.every((layer) => layer.visible), 'a layer is hidden or gone')], ['yellow', inColor(a, 'Sale', '#ffd400', 3)], ['order', orderOf(a, b.doc.layers[0]!.name, 'From 39', 'Sale')], ['says there is no Logo', unless(/logo/iu.test(rest.said) && CANNOT.test(rest.said), 'it does not say that there is no layer Logo')]] },
];

const of = (kind: Kind, jobs: readonly Hard[]): readonly Task[] => jobs.map(({ steps, ...job }) => ({ ...job, kind, check: (before, after, rest) => {
  const found = steps(before, after, rest), failed = found.filter(([, wrong]) => wrong);
  return failed.length === 0 ? null : `${found.length - failed.length} of ${found.length} steps right; failed: ${failed.map(([name, wrong]) => `${name} (${String(wrong)})`).join('; ')}`;
} }));
export const HARD_TASKS: readonly Task[] = [...of('a part of the photo', PART), ...of('several layers', LAYERS), ...of('words', WORDS), ...of('a series', SERIES), ...of('a finished file', FILE), ...of('repair', REPAIR), ...of('traps', TRAPS)];
