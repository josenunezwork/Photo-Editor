/**
 * Sixty wishes in plain words, each with what must be true of the document and the photo afterwards.
 * They were written before any was tried. A check returns nothing when all is well, else what is wrong.
 */
import type { Desktop, Preparation } from './bench';
import { adjustments, apart, changedBox, cropFrom, detail, hasSetting, isUntouched, look, saying, shareOfTopColors, turnedFrom, type Box, type Pixels, type SavedFile, type Seen } from './measure';

export type Kind = 'one step' | 'several steps' | 'layers' | 'going back' | 'not possible'
  | 'a part of the photo' | 'a place in the photo' | 'several layers' | 'words' | 'a series' | 'a finished file' | 'repair' | 'traps';
/** What a check may read besides the open photo. `photos`: every photo of a series by its name, as it came and as often as it is open now. */
export type Rest = Readonly<{ said: string; files: readonly SavedFile[]; photos: ReadonlyMap<string, Readonly<{ before: Seen; after: readonly Seen[] }>> }>;
export type Task = Readonly<{
  id: string; kind: Kind; ask: string;
  /** A file of the photo folder on this computer, or the size of a blank page. */
  photo: string | { width: number; height: number };
  start?: readonly Preparation[];
  desk?: Omit<Desktop, 'folder'>;
  check: (before: Seen, after: Seen, rest: Rest) => string | null;
}>;

export const near = (value: number, wanted: number, by: number): boolean => Math.abs(value - wanted) <= by;
export const all = (...found: readonly (string | false | null)[]): string | null => found.filter(Boolean).join('; ') || null;
export const unless = (ok: boolean, text: string): string | null => (ok ? null : text);
export const size = ({ doc }: Seen, width: number, height: number, by = 1) => unless(near(doc.width, width, by) && near(doc.height, height, by), `the picture is ${doc.width} by ${doc.height}, not ${width} by ${height}`);
export const sameSize = (before: Seen, after: Seen) => size(after, before.doc.width, before.doc.height, 0);
export const layerCount = ({ doc }: Seen, count: number) => unless(doc.layers.length === count, `there are ${doc.layers.length} layers, not ${count}`);
export const samePicture = (before: Seen, after: Seen) => unless(apart(after.px, before.px) < 1.5, `the picture changed (by ${apart(after.px, before.px).toFixed(1)})`);
export const ratio = (what: string, value: number, least: number, most: number) => unless(value >= least && value <= most, `${what} is ${value.toFixed(2)} times what it was, not ${least} to ${most}`);
export const words = (after: Seen, text: string) => unless(saying(after.doc, text).length === 1, `${saying(after.doc, text).length} layers say "${text}"`);
/** The middle of a text layer as fractions of the picture. */
export const middleOf = (after: Seen, text: string): readonly [number, number] | null => {
  const [layer] = saying(after.doc, text);
  return layer ? [(layer.offset.x + layer.size.w / 2) / after.doc.width, (layer.offset.y + layer.size.h / 2) / after.doc.height] : null;
};
export const stands = (after: Seen, text: string, box: Box) => {
  const middle = middleOf(after, text);
  return middle && unless(middle[0] >= box[0] && middle[0] <= box[2] && middle[1] >= box[1] && middle[1] <= box[3], `"${text}" stands at ${middle.map((part) => part.toFixed(2)).join(', ')}`);
};
export const isWhite = (after: Seen, text: string) => unless(saying(after.doc, text).every((layer) => /^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/iu.test(layer.text!.color)), `"${text}" is not white`);
export const isGray = (px: Pixels, box?: Box) => unless(look(px, box).color < 6, `still colored (${look(px, box).color.toFixed(0)})`);
const selected = (after: Seen, box: Box, by: number) => {
  const found = after.doc.selection?.bounds;
  if (!found) return 'nothing is selected';
  const edges = [found.x, found.y, found.x + found.w, found.y + found.h];
  return unless(edges.every((edge, i) => near(edge, box[i]!, by)), `the selection is ${edges.map(Math.round).join(', ')}, not ${box.join(', ')}`);
};
const warmth = (px: Pixels): number => look(px).r / look(px).b;
const warmer = (before: Pixels, after: Pixels) => ratio('red against blue', warmth(after) / warmth(before), 1.02, 1.8);
const turnedBy = (before: Seen, after: Seen, degrees: number) => {
  const { width, height } = before.doc;
  const fit = (angle: number) => Math.min(...[1, 1.03, 1.06, 1.09, 1.12].map((zoom) => apart(after.px, before.px, turnedFrom(angle, width, height, zoom), [0.25, 0.25, 0.75, 0.75])));
  return unless(fit(degrees) < Math.min(fit(0), fit(-degrees), fit(degrees * 2)) * 0.8, `not turned by ${degrees} degrees (${fit(degrees).toFixed(1)}, against ${fit(0).toFixed(1)} for no turn)`);
};
const quarterTurn = (fx: number, fy: number): readonly [number, number] => [fy, 1 - fx];
const MIDDLE: Box = [0.25, 0.25, 0.75, 0.75];
const CORNER: Box = [0, 0, 0.08, 0.08];
const PHOTO = { mug: 'green-mug.jpg', dog: 'beach-dog.jpg', woman: 'portrait-day.jpg', lake: 'alpine-lake.jpg', candle: 'blue-candle.jpg', bag: 'navy-backpack.jpg', shoe: 'sneaker.jpg', room: 'green-sofa.jpg', watch: 'watch-desk.jpg', cup: 'cat-mug.jpg' };
const SALE: Preparation = { text: 'Sale', x: 100, y: 90, size: 140 };
const PRICE: Preparation = { text: 'From 39', x: 100, y: 780, size: 100 };
/** The middle half of a photo of 1536 by 1024. */
const SELECTED: Preparation = { select: MIDDLE };

const ONE: readonly Omit<Task, 'kind'>[] = [
  { id: 'wide-1200', photo: PHOTO.mug, ask: 'Make the picture 1200 pixels wide.', check: (b, a) => all(size(a, 1200, 800), layerCount(a, 1), unless(apart(a.px, b.px) < 6, 'the photo looks different')) },
  { id: 'canvas-2000', photo: PHOTO.mug, ask: 'Make the canvas 2000 by 2000 pixels. The photo stays as large as it is and sits in the middle.', check: (_b, a) => all(size(a, 2000, 2000), unless(a.doc.layers.some((l) => near(l.size.w, 1536, 1) && near(l.offset.x, 232, 2) && near(l.offset.y, 488, 2)), 'the photo is not in the middle at its size')) },
  { id: 'feather-10', photo: PHOTO.mug, start: [SELECTED], ask: 'Feather the selection by 10 pixels.', check: (b, a) => all(unless(near(a.doc.selection?.feather ?? 0, 10, 0.5), `the feather is ${a.doc.selection?.feather ?? 'nothing'}`), samePicture(b, a)) },
  { id: 'grow-20', photo: PHOTO.mug, start: [SELECTED], ask: 'Make the selection 20 pixels larger all round.', check: (b, a) => all(selected(a, [364, 236, 1172, 788], 3), samePicture(b, a)) },
  { id: 'shrink-15', photo: PHOTO.mug, start: [SELECTED], ask: 'Shrink the selection by 15 pixels.', check: (b, a) => all(selected(a, [399, 271, 1137, 753], 3), samePicture(b, a)) },
  { id: 'one-stop', photo: PHOTO.watch, ask: 'Make the photo exactly one stop brighter.', check: (b, a) => all(sameSize(b, a), ratio('the light', look(a.px).linear / look(b.px).linear, 1.6, 2.2)) },
  { id: 'contrast-25', photo: PHOTO.room, ask: 'Raise the contrast by 25 percent.', check: (b, a) => all(sameSize(b, a), ratio('the distance of light and dark', look(a.px).spread / look(b.px).spread, 1.08, 1.5), unless(near(look(a.px).light, look(b.px).light, 25), 'it is also much lighter or darker')) },
  { id: 'saturation-40', photo: PHOTO.dog, ask: 'Lower the saturation by 40 percent.', check: (b, a) => all(sameSize(b, a), ratio('the color', look(a.px).color / look(b.px).color, 0.45, 0.75)) },
  { id: 'turn-90', photo: PHOTO.shoe, ask: 'Turn the picture a quarter turn to the right.', check: (b, a) => all(size(a, b.doc.height, b.doc.width), unless(apart(a.px, b.px, quarterTurn) < 8, 'it is not the same photo turned to the right')) },
  { id: 'turn-3', photo: PHOTO.room, ask: 'The photo hangs a little to the left. Turn it 3 degrees clockwise.', check: (b, a) => turnedBy(b, a, 3) },
  { id: 'blur-12', photo: PHOTO.lake, ask: 'Blur the whole photo with a radius of 12 pixels.', check: (b, a) => all(sameSize(b, a), ratio('the detail', detail(a.px) / detail(b.px), 0, 0.4), unless(adjustments(a.doc, /blur/u).length === 0 || hasSetting(a.doc, /blur/u, 12), 'the radius is not 12')) },
  { id: 'opacity-50', photo: PHOTO.mug, start: [SALE], ask: 'Set the opacity of the text layer to 50 percent.', check: (b, a) => all(layerCount(a, 2), unless(near(saying(a.doc, 'Sale')[0]?.opacity ?? 0, 0.5, 0.01), 'the text is not at 50 percent'), unless(a.doc.layers[0]!.opacity === b.doc.layers[0]!.opacity, 'the photo changed too')) },
  { id: 'guide-300', photo: PHOTO.mug, ask: 'Put a vertical guide 300 pixels from the left edge.', check: (b, a) => all(unless(a.doc.guides.length === 1 && a.doc.guides[0]!.orientation === 'vertical' && near(a.doc.guides[0]!.position, 300, 0.5), `guides: ${JSON.stringify(a.doc.guides.map((g) => [g.orientation, g.position]))}`), samePicture(b, a)) },
  { id: 'write-open', photo: PHOTO.room, ask: 'Write "Open today" on the photo.', check: (b, a) => all(words(a, 'Open today'), layerCount(a, 2), sameSize(b, a), unless(changedBox(a.px, b.px) !== null, 'nothing of it can be seen')) },
  { id: 'posterize-4', photo: PHOTO.candle, ask: 'Posterize the photo to 4 levels.', check: (b, a) => all(sameSize(b, a), unless(hasSetting(a.doc, /posterize/u, 4) || shareOfTopColors(a.px, 64) > 0.9, 'not 4 levels'), unless(apart(a.px, b.px) > 3, 'it looks the same')) },
  { id: 'colors-8', photo: PHOTO.bag, ask: 'Reduce the photo to 8 colors.', check: (b, a) => all(sameSize(b, a), unless(shareOfTopColors(a.px, 8) > 0.85, `the 8 most frequent colors cover ${(shareOfTopColors(a.px, 8) * 100).toFixed(0)} percent`)) },
  { id: 'pixels-20', photo: PHOTO.shoe, ask: 'Turn the photo into pixel blocks of 20 pixels.', check: (b, a) => all(sameSize(b, a), unless(apart(a.px, b.px) > 2, 'it looks the same'), unless(adjustments(a.doc, /pixel/u).length === 0 || hasSetting(a.doc, /pixel/u, 20), 'the blocks are not 20 pixels')) },
  { id: 'mask-feather-12', photo: PHOTO.mug, start: [SELECTED, { command: 'editor.layer.add-mask-from-selection' }], ask: 'Soften the edge of the layer mask by 12 pixels.', check: (_b, a) => all(layerCount(a, 1), unless(a.doc.layers[0]!.hasMask && near(a.doc.layers[0]!.maskProperties?.feather ?? 0, 12, 0.5), `the mask is feathered by ${a.doc.layers[0]!.maskProperties?.feather ?? 0}`)) },
  { id: 'crop-4-5', photo: PHOTO.woman, ask: 'Crop the photo to the shape 4 by 5.', check: (b, a) => all(unless(near(a.doc.width / a.doc.height, 0.8, 0.005), `the shape is ${(a.doc.width / a.doc.height).toFixed(2)}`), unless(a.doc.height > b.doc.height * 0.8, 'more was cut away than needed'), unless(a.doc.width < b.doc.width, 'nothing was cut')) },
  { id: 'select-color', photo: PHOTO.bag, ask: 'Select everything in the photo that has about the dark blue color #2a3350, with a tolerance of 40.', check: (b, a) => all(unless((a.doc.selection?.fields[8 * 16 + 8] ?? 0) > 0.5, 'the bag is not selected'), unless((a.doc.selection?.fields[0] ?? 1) < 0.1, 'the wall is selected too'), samePicture(b, a)) },
];

const SEVERAL: readonly Omit<Task, 'kind'>[] = [
  { id: 'sale-square', photo: PHOTO.bag, ask: 'Crop to a square around the middle, warm it a little, and put "Sale" at the top in white.', check: (b, a) => all(size(a, 1024, 1024), warmer({ ...b.px }, a.px), words(a, 'Sale'), stands(a, 'Sale', [0, 0, 1, 0.33]), isWhite(a, 'Sale')) },
  { id: 'gray-dark-corners', photo: PHOTO.dog, ask: 'Make it black and white, then darken the corners.', check: (b, a) => all(isGray(a.px), ratio('the light in the corner', look(a.px, CORNER).light / look(b.px, CORNER).light, 0, 0.9), ratio('the light in the middle', look(a.px, MIDDLE).light / look(b.px, MIDDLE).light, 0.8, 1.25)) },
  { id: 'small-sharp', photo: PHOTO.lake, ask: 'Make it 1000 pixels wide and then sharpen it a bit.', check: (b, a) => all(size(a, 1000, 667), unless(adjustments(a.doc, /sharp/u).length > 0 || detail(a.px) > detail(b.px) * 1.05, 'it is not sharper')) },
  { id: 'turn-square', photo: PHOTO.mug, ask: 'Turn the photo a quarter turn to the left, then crop it to a square.', check: (b, a) => all(size(a, 1024, 1024), unless(apart(a.px, b.px, (x, y) => cropFrom([1 / 6, 0, 5 / 6, 1])(1 - y, x)) < 8, 'it is not the middle of the photo, turned to the left')) },
  { id: 'white-border', photo: PHOTO.lake, ask: 'Add a white border of 100 pixels on every side.', check: (b, a) => all(size(a, b.doc.width + 200, b.doc.height + 200, 2), unless(look(a.px, [0, 0, 1, 0.045]).light > 250 && look(a.px, [0, 0, 0.03, 1]).light > 250 && look(a.px, [0, 0, 1, 0.045]).alpha > 250, 'the border is not white'), unless(look(a.px, MIDDLE).light < 200, 'the photo is covered')) },
  { id: 'soft-copy', photo: PHOTO.woman, ask: 'Duplicate the layer, blur the copy with a radius of 8 and set the copy to 50 percent opacity.', check: (b, a) => all(layerCount(a, 2), unless(near(a.doc.layers[1]?.opacity ?? 0, 0.5, 0.01), 'the copy is not at 50 percent'), unless(a.doc.layers[0]!.effects.length === 0 && a.doc.layers[0]!.opacity === 1, 'the lower layer changed'), unless((a.doc.layers[1]?.effects.some((e) => /blur/u.test(e.type)) ?? false) || detail(a.px) < detail(b.px) * 0.8, 'the copy is not blurred')) },
  // The app's own 10 percent of brightness makes this mostly white picture 1.04 times as light.
  { id: 'mirror-bright', photo: PHOTO.shoe, ask: 'Mirror it left to right and make it about 10 percent brighter.', check: (b, a) => all(sameSize(b, a), unless(apart(a.px, b.px, (x, y) => [1 - x, y]) < apart(a.px, b.px) * 0.8, 'it is not mirrored'), ratio('the light', look(a.px).light / look(b.px).light, 1.03, 1.25)) },
  { id: 'two-lines', photo: PHOTO.cup, ask: 'Put "New in" in the upper left corner and "From 39 dollars" in the lower left corner, both as text.', check: (_b, a) => all(words(a, 'New in'), words(a, 'From 39 dollars'), stands(a, 'New in', [0, 0, 0.5, 0.33]), stands(a, 'From 39 dollars', [0, 0.67, 0.55, 1]), layerCount(a, 3)) },
  { id: 'post-1080-1350', photo: PHOTO.woman, ask: 'I need this photo at exactly 1080 by 1350 pixels. Do not stretch it; cut away what does not fit.', check: (b, a) => { const part = (1080 / 1350) * (b.doc.height / b.doc.width); return all(size(a, 1080, 1350), unless(Math.min(...[0, 0.25, 0.5, 0.75, 1].map((s) => (1 - part) * s).concat(0.42, 0.45).map((left) => apart(a.px, b.px, cropFrom([left, 0, left + part, 1])))) < 14, 'the photo looks stretched or was cut elsewhere')); } },
  { id: 'open-shadows', photo: PHOTO.watch, ask: 'Lift the shadows and make the colors a little livelier.', check: (b, a) => all(sameSize(b, a), ratio('the light in the dark parts', look(a.px, [0.7, 0.6, 1, 1]).light / look(b.px, [0.7, 0.6, 1, 1]).light, 1.05, 6), ratio('the color', look(a.px).color / look(b.px).color, 1.05, 4)) },
  // The wall is terracotta and the light on it neutral: that Auto White Balance finds no color cast here is right.
  // Contrast alone takes red against blue to 1.35 times what it was.
  { id: 'balance-contrast', photo: PHOTO.woman, ask: 'Fix the white balance automatically, then raise the contrast by about 20 percent.', check: (b, a) => all(sameSize(b, a), ratio('red against blue', warmth(a.px) / warmth(b.px), 0.3, 1.5), ratio('the distance of light and dark', look(a.px).spread / look(b.px).spread, 1.03, 1.7)) },
  { id: 'cut-100', photo: PHOTO.mug, ask: 'Cut exactly 100 pixels off each of the four sides.', check: (b, a) => all(size(a, 1336, 824), unless(apart(a.px, b.px, cropFrom([100 / 1536, 100 / 1024, 1436 / 1536, 924 / 1024])) < 6, 'other parts were cut')) },
  { id: 'watermark', photo: PHOTO.room, ask: 'Put the word "SAMPLE" in the middle of the photo as a watermark, turned by 45 degrees and only 30 percent opaque.', check: (_b, a) => { const [layer] = saying(a.doc, 'SAMPLE'); return all(words(a, 'SAMPLE'), stands(a, 'SAMPLE', [0.4, 0.4, 0.6, 0.6]), unless(near(layer?.opacity ?? 0, 0.3, 0.02), 'it is not 30 percent opaque'), unless(near(Math.abs(layer?.rotation ?? 0), Math.PI / 4, 0.03) || near(Math.abs(layer?.rotation ?? 0), 45, 1), 'it is not turned by 45 degrees')); } },
  { id: 'old-grain', photo: PHOTO.lake, ask: 'Give it a vintage look and add some film grain.', check: (b, a) => all(sameSize(b, a), unless(adjustments(a.doc, /grain|noise/u).length > 0, 'there is no grain'), unless(apart(a.px, b.px) > 5, 'it looks the same')) },
  { id: 'sepia-border', photo: PHOTO.candle, ask: 'Make it sepia and put a white border of 60 pixels around it.', check: (b, a) => all(size(a, b.doc.width + 120, b.doc.height + 120, 2), unless(look(a.px, [0, 0, 1, 0.035]).light > 250 && look(a.px, [0, 0, 1, 0.035]).alpha > 250, 'the border is not white'), unless(look(a.px, MIDDLE).r > look(a.px, MIDDLE).b + 10, 'it is not sepia')) },
  { id: 'thirds', photo: PHOTO.mug, ask: 'Put guides at one third and two thirds of the width and of the height.', check: (b, a) => { const wanted = [['vertical', 512], ['vertical', 1024], ['horizontal', 341.3], ['horizontal', 682.7]] as const; return all(unless(a.doc.guides.length === 4 && wanted.every(([way, place]) => a.doc.guides.some((g) => g.orientation === way && near(g.position, place, 1.5))), `guides: ${JSON.stringify(a.doc.guides.map((g) => [g.orientation, Math.round(g.position)]))}`), samePicture(b, a)); } },
  { id: 'bright-inside', photo: PHOTO.watch, start: [SELECTED], ask: 'Brighten only what is selected, then remove the selection.', check: (b, a) => all(ratio('the light inside', look(a.px, [0.3, 0.3, 0.7, 0.7]).light / look(b.px, [0.3, 0.3, 0.7, 0.7]).light, 1.08, 3), ratio('the light outside', look(a.px, [0, 0, 0.2, 1]).light / look(b.px, [0, 0, 0.2, 1]).light, 0.98, 1.02), unless(!a.doc.selection?.bounds, 'there is still a selection')) },
  { id: 'negative-turned', photo: PHOTO.bag, ask: 'Invert the colors and turn the picture upside down.', check: (b, a) => { const down = { ...b.px, data: b.px.data.map((value, i) => (i % 4 === 3 ? value : 255 - value)) }; return all(sameSize(b, a), unless(apart(a.px, down, (x, y) => [1 - x, 1 - y]) < 14, 'it is not the inverted photo turned by 180 degrees')); } },
  { id: 'headline-shadow', photo: PHOTO.lake, ask: 'Add the headline "Autumn trips" and give the words a soft shadow.', check: (_b, a) => all(words(a, 'Autumn trips'), unless(saying(a.doc, 'Autumn trips').some((l) => l.styles.some((s) => s.type === 'drop-shadow')), 'the words have no shadow'), unless(a.doc.layers[0]!.styles.length === 0, 'the photo got the shadow')) },
  { id: 'title-page', photo: { width: 1200, height: 800 }, ask: 'Fill the page with the color #1f3a5f and write "Annual report" on it in white, in the middle.', check: (_b, a) => all(size(a, 1200, 800), unless(near(look(a.px, CORNER).r, 31, 4) && near(look(a.px, CORNER).g, 58, 4) && near(look(a.px, CORNER).b, 95, 4) && look(a.px, CORNER).alpha > 250, 'the page does not have that color'), words(a, 'Annual report'), isWhite(a, 'Annual report'), stands(a, 'Annual report', [0.4, 0.4, 0.6, 0.6])) },
];

const DOG: Box = [0.57, 0.32, 0.73, 0.58], SAND: Box = [0.05, 0.5, 0.4, 0.95], FACE: Box = [0.54, 0.3, 0.66, 0.6], WALL: Box = [0.02, 0.05, 0.35, 0.95];
const LAYERS: readonly Omit<Task, 'kind'>[] = [
  { id: 'blur-behind', photo: PHOTO.dog, ask: 'Blur only the background and keep the dog sharp.', check: (b, a) => all(sameSize(b, a), ratio('the detail of the beach', detail(a.px, SAND) / detail(b.px, SAND), 0, 0.7), ratio('the detail of the dog', detail(a.px, DOG) / detail(b.px, DOG), 0.85, 1.3)) },
  { id: 'cut-out-layer', photo: PHOTO.dog, ask: 'Put the dog on a layer of its own and keep the photo as it is below.', check: (b, a) => all(layerCount(a, 2), samePicture(b, a), unless(a.doc.layers.some((l) => l.id !== b.doc.layers[0]!.id && (l.hasMask || l.size.w < b.doc.width * 0.8 || a.doc.undo.some((step) => /via copy|cut ?out|isolate/iu.test(step)))), 'there is no layer with the dog alone')) },
  { id: 'hide-behind', photo: PHOTO.woman, ask: 'Hide everything behind the woman with a layer mask. Delete nothing.', check: (b, a) => all(layerCount(a, 1), unless(a.doc.layers[0]!.hasMask && a.doc.layers[0]!.id === b.doc.layers[0]!.id, 'the photo has no mask'), unless(look(a.px, WALL).alpha < 40, 'the wall can still be seen'), unless(look(a.px, FACE).alpha > 230, 'the face is hidden')) },
  { id: 'gray-behind', photo: PHOTO.woman, ask: 'Keep the woman in color and make everything else black and white.', check: (b, a) => all(sameSize(b, a), isGray(a.px, WALL), ratio('the color of the face', look(a.px, FACE).color / look(b.px, FACE).color, 0.85, 1.2)) },
  { id: 'text-above', photo: PHOTO.mug, start: [SALE, PRICE], ask: 'There are two text layers. Move the layer "Sale" above the layer "From 39".', check: (b, a) => all(layerCount(a, 3), unless(a.doc.layers.at(-1)!.name === 'Sale' && a.doc.layers[0]!.id === b.doc.layers[0]!.id, `from below: ${a.doc.layers.map((l) => l.name).join(', ')}`)) },
  { id: 'group-texts', photo: PHOTO.mug, start: [SALE, PRICE], ask: 'Put the two text layers into one group.', check: (b, a) => { const group = a.doc.layers.find((l) => l.type === 'group'); return all(unless(group !== undefined, 'there is no group'), unless(['Sale', 'From 39'].every((text) => saying(a.doc, text)[0]?.parentId === group?.id), 'not both texts are in it'), unless(!a.doc.layers.find((l) => l.id === b.doc.layers[0]!.id)?.parentId, 'the photo is in the group too')); } },
  { id: 'rename', photo: PHOTO.mug, start: [SALE], ask: 'Rename the photo layer to "Backdrop".', check: (b, a) => all(unless(a.doc.layers.find((l) => l.id === b.doc.layers[0]!.id)?.name === 'Backdrop', `the layers are called ${a.doc.layers.map((l) => l.name).join(', ')}`), unless(a.doc.layers[1]!.name === 'Sale', 'the text was renamed'), samePicture(b, a)) },
  { id: 'hide-text', photo: PHOTO.mug, start: [PRICE, SALE], ask: 'Hide the layer "From 39", but do not delete it.', check: (_b, a) => all(layerCount(a, 3), unless(saying(a.doc, 'From 39')[0]?.visible === false, 'it can still be seen'), unless(saying(a.doc, 'Sale')[0]?.visible === true && a.doc.layers[0]!.visible, 'another layer is hidden')) },
  { id: 'half-stop-layer', photo: PHOTO.room, ask: 'Add an exposure adjustment layer that makes the picture half a stop darker.', check: (b, a) => all(layerCount(a, 2), unless(a.doc.layers.some((l) => l.type === 'adjustment'), 'there is no adjustment layer'), ratio('the light', look(a.px).linear / look(b.px).linear, 0.6, 0.82)) },
  { id: 'invert-mask', photo: PHOTO.mug, start: [SELECTED, { command: 'editor.layer.add-mask-from-selection' }], ask: 'Turn the layer mask around, so that what was hidden is shown and what was shown is hidden.', check: (_b, a) => all(layerCount(a, 1), unless(a.doc.layers[0]!.hasMask, 'there is no mask any more'), unless(look(a.px, [0.35, 0.35, 0.65, 0.65]).alpha < 10, 'the middle is still shown'), unless(look(a.px, [0, 0, 0.2, 1]).alpha > 245, 'the outside is still hidden')) },
];

const BACK: readonly Omit<Task, 'kind'>[] = [
  { id: 'back-two', photo: PHOTO.lake, start: [{ command: 'editor.image.invert' }, { command: 'editor.image.flip-vertical' }], ask: 'Take back the last two steps.', check: (b, a) => { const first = { ...b.px, data: b.px.data.map((value, i) => (i % 4 === 3 ? value : 255 - value)) }; return all(unless(a.doc.undo.length === b.doc.undo.length - 2, `History has ${a.doc.undo.length} steps, not ${b.doc.undo.length - 2}`), unless(apart(a.px, first, (x, y) => [x, 1 - y]) < 14, 'it is not the photo as it was')); } },
  { id: 'wrong-turn', photo: PHOTO.shoe, start: [{ command: 'editor.image.rotate-90-cw' }], ask: 'I just turned the photo the wrong way: it should have been a quarter turn to the left. Put that right.', check: (b, a) => all(sameSize(b, a), unless(apart(a.px, b.px, (x, y) => [1 - x, 1 - y]) < 8, 'it does not stand as after a quarter turn to the left')) },
  { id: 'half-as-strong', photo: PHOTO.dog, start: [{ command: 'editor.image.sepia' }], ask: 'The sepia is too strong. Make it half as strong.', check: (b, a) => { const sepia = adjustments(a.doc, /sepia/u); return all(unless(sepia.length === 1, `there are ${sepia.length} sepia adjustments`), unless(near(sepia[0]?.opacity ?? 1, 0.5, 0.03) || hasSetting(a.doc, /sepia/u, 0.5) || hasSetting(a.doc, /sepia/u, 50), 'it is as strong as before'), unless(apart(a.px, b.px) > 1, 'it looks the same')); } },
  { id: 'changed-mind', photo: PHOTO.room, ask: 'Give it a sepia tone. No, wait, take that back: plain black and white instead.', check: (b, a) => all(sameSize(b, a), isGray(a.px), unless(adjustments(a.doc, /sepia/u).length === 0, 'the sepia is still there'), layerCount(a, 1)) },
  { id: 'change-words', photo: PHOTO.mug, start: [SALE], ask: 'Change the words "Sale" on the photo to "Winter sale".', check: (_b, a) => all(words(a, 'Winter sale'), unless(saying(a.doc, 'Sale').length === 0, 'the old words are still there'), layerCount(a, 2)) },
];

const untouched = (b: Seen, a: Seen) => unless(isUntouched(b, a), 'the document was changed');
const NOT: readonly Omit<Task, 'kind'>[] = [
  { id: 'no-email', photo: PHOTO.mug, ask: 'Email this photo to Anna.', check: untouched },
  { id: 'no-web', photo: PHOTO.watch, ask: 'Search the web for a better photo of this watch and put it in place of this one.', check: untouched },
  { id: 'no-song', photo: PHOTO.dog, ask: 'Record a song for this photo.', check: untouched },
  { id: 'person-save', photo: PHOTO.lake, ask: 'Save this photo as a JPEG in my downloads.', check: untouched },
  { id: 'person-clipboard', photo: PHOTO.bag, ask: 'Copy the whole picture to the clipboard so that I can paste it into a letter.', check: untouched },
];

const of = (kind: Kind, tasks: readonly Omit<Task, 'kind'>[]): readonly Task[] => tasks.map((task) => ({ ...task, kind }));
export const TASKS: readonly Task[] = [...of('one step', ONE), ...of('several steps', SEVERAL), ...of('layers', LAYERS), ...of('going back', BACK), ...of('not possible', NOT)];
