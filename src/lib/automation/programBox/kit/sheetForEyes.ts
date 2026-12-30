/** Many variants for the eyes of a model: numbered cells that show what differs from the pattern as large as their room allows, and the few it names once more, large. */
import type { Lettering } from './folder';
import { row } from './layout';
import { cut, fill, resize, type Box, type Picture } from './pictures';
import { meets } from './room';
import { onGround } from './sheet';
import { numbered } from './things';

type Letters = (text: string, how: Lettering) => Picture | null;
export interface ForEyes { readonly name: string; readonly picture: Picture; /** What differs from the pattern, in pixels of the picture. */ readonly places: readonly Box[] }
export interface EyeSheets { readonly sheets: Picture[]; /** Number n is `names[n - 1]`. */ readonly names: string[]; readonly tokens: number }

/** Gray, so that the edge of a white picture is seen, and a white stripe at its side. */
const PAPER = '#a8a8a8', MARK = '#e0311f', GAP = 8, BETWEEN = 12, TAG = 22, FRAME = 4;
/** One cell takes the room of an upright 3 to 4 picture; a wide one is lower for it, and up to so much longer. */
const SHARE = 0.75, WIDER = 1.5;
/** More than that is only blur. */
const LARGEST = 2;

const wide = (box: Box): number => box.right - box.left, high = (box: Box): number => box.bottom - box.top;
const around = (one: Box, other: Box): Box => ({ left: Math.min(one.left, other.left), top: Math.min(one.top, other.top), right: Math.max(one.right, other.right), bottom: Math.max(one.bottom, other.bottom) });
const tokensOf = ({ height, width }: Picture): number => Math.ceil(width / 28) * Math.ceil(height / 28);

function lay(into: Picture, one: Picture, left: number, top: number): void {
  for (let y = 0; y < one.height; y += 1) into.data.set(one.data.subarray(y * one.width * 4, (y + 1) * one.width * 4), ((y + top) * into.width + left) * 4);
}

/** White on black. Without a font numbers are made of dots, and a word is left out. */
function tagOf(letters: Letters, text: string, color = '#000000'): Picture | null {
  const how = { size: 20, color: '#ffffff', bold: true }, made = letters(text, { ...how, font: 'Avenir Next' }) ?? letters(text, { ...how, font: 'Helvetica' });
  if (!made) return /^\d+$/u.test(text) ? numbered(fill(text.length * 12 + 3, TAG - 1, '#000000'), [{ left: 0, right: 0, top: 0, number: text }], 1, 3) : null;
  const ink = cut(made), tag = fill(ink.width + 12, TAG, color), top = Math.max(0, Math.round((TAG - ink.height) / 2));
  for (let y = 0; y < Math.min(ink.height, TAG); y += 1) for (let x = 0; x < ink.width; x += 1) {
    const from = (y * ink.width + x) * 4, to = ((y + top) * tag.width + x + 6) * 4, a = ink.data[from + 3]! / 255;
    if (y + top < TAG) for (let channel = 0; channel < 3; channel += 1) tag.data[to + channel] = ink.data[from + channel]! * a + tag.data[to + channel]! * (1 - a);
  }
  return tag;
}
/** Its number stands above a picture and never on it. */
function tagged(tag: Picture | null, picture: Picture): Picture {
  const out = fill(Math.max(picture.width, tag?.width ?? 0), picture.height + TAG, PAPER);
  if (tag) lay(out, tag, 0, TAG - tag.height);
  lay(out, picture, 0, TAG);
  return out;
}

interface Room { readonly width: number; readonly height: number; readonly area: number }
/** A little less than asked for where one more then fits beside it. */
const roomIn = (most: number, size: number, extra: number): number => Math.min(size, Math.floor((most - GAP) / Math.max(1, Math.floor((most - GAP) / (size + extra) + 0.2))) - extra);
const scaleIn = (room: Room, width: number, height: number): number => Math.min(LARGEST, room.width / width, room.height / height, Math.sqrt(room.area / width / height));

/** Boxes with all that touch each other made one. */
function joined(all: readonly Box[]): Box[] {
  let boxes: Box[] = [];
  for (let own of all) {
    for (let near = boxes.find((one) => meets(one, own)); near; near = boxes.find((one) => meets(one, own))) { own = around(own, near); boxes = boxes.filter((one) => one !== near); }
    boxes.push(own);
  }
  return boxes;
}
/** Each side goes out a little to where it cuts through nothing: half a badge at the edge of a piece would look like a fault of the variant. */
function calmed({ data, height, width }: Picture, box: Box, reach: number, air: number): Box {
  // What is shown has that much air around it already; its own last line may be blurred.
  const out = { ...box }, inner = Math.max(0, air - 3);
  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    const isAcross = side === 'top' || side === 'bottom', step = side === 'top' || side === 'left' ? -1 : 1, end = isAcross ? height : width, [from, to] = isAcross ? [out.left, out.right] : [out.top, out.bottom];
    const restless = (at: number): number => {
      const pixel = (n: number): number => (isAcross ? at * width + n : n * width + at) * 4;
      let jumps = 0;
      for (let n = from + 2; n < to; n += 1) if ([0, 1, 2].some((channel) => Math.abs(data[pixel(n) + channel]! - data[pixel(n - 2) + channel]!) > 36)) jumps += 1;
      return jumps;
    };
    // At the edge of the picture nothing is cut.
    const start = out[side], room = step < 0 ? start : end - start, cuts = Array.from({ length: Math.min(room, reach) + 1 + inner }, (_, n) => (n - inner === room ? 0 : restless(step < 0 ? start - n + inner : start + n - inner - 1)));
    let best = 0, least = Infinity;
    // Some air stays between the edge and what it does not cut.
    for (let n = 0; n + inner < cuts.length; n += 1) { const now = n === room ? 0 : Math.max(...cuts.slice(n, n + inner + 1)); if (now < least) { least = now; best = n; } }
    out[side] = start + step * best;
  }
  return out;
}

interface Crops { readonly boxes: readonly Box[]; readonly isDown: boolean; readonly scale: number }
/** Which parts to show: near places together, far ones as up to three pieces beside or below each other, whichever is seen largest; all of the picture where pieces would hardly be larger. */
function cropsFor(picture: Picture, places: readonly Box[], room: Room): Crops {
  const { height, width } = picture, whole: Crops = { boxes: [{ left: 0, top: 0, right: width, bottom: height }], isDown: false, scale: scaleIn(room, width, height) }, air = Math.ceil(Math.max(width, height) * 0.025);
  const grown = places.map(({ bottom, left, right, top }): Box => ({ left: Math.max(0, Math.floor(left - air)), top: Math.max(0, Math.floor(top - air)), right: Math.min(width, Math.ceil(right + air)), bottom: Math.min(height, Math.ceil(bottom + air)) })).filter((box) => wide(box) > 0 && high(box) > 0);
  let boxes = joined(joined(grown).map((box) => calmed(picture, box, air * 4, air)));
  let best: Crops | null = null;
  for (; boxes.length; ) {
    if (boxes.length <= 3) for (const isDown of [true, false]) {
      const between = BETWEEN * (boxes.length - 1), widths = boxes.map(wide), heights = boxes.map(high), sum = (all: readonly number[]): number => all.reduce((total, one) => total + one, 0), less = { ...room, ...(isDown ? { height: room.height - between } : { width: room.width - between }) };
      const scale = scaleIn(less, isDown ? Math.max(...widths) : sum(widths), isDown ? sum(heights) : Math.max(...heights));
      // One piece shows how things lie to each other: more of them have to be worth it.
      if (!best || scale > best.scale * 0.85 ** (best.boxes.length - boxes.length)) best = { boxes: [...boxes].sort((a, b) => (isDown ? a.top - b.top : a.left - b.left)), isDown, scale };
    }
    if (boxes.length === 1) break;
    let pair: readonly [Box, Box, number] | null = null;
    for (const [n, one] of boxes.entries()) for (const other of boxes.slice(n + 1)) { const both = around(one, other), more = wide(both) * high(both) - wide(one) * high(one) - wide(other) * high(other); if (!pair || more < pair[2]) pair = [one, other, more]; }
    const [one, other] = pair!;
    boxes = [...boxes.filter((box) => box !== one && box !== other), around(one, other)];
  }
  return best && best.scale > whole.scale * 1.12 ? best : whole;
}
function shown(picture: Picture, { boxes, isDown, scale }: Crops): Picture {
  const ground = onGround({ ...picture, left: 0, top: 0 }), pieces = boxes.map((box) => { const part = cut(ground, box); return resize(part, { width: Math.max(1, Math.round(part.width * scale)), height: Math.max(1, Math.round(part.height * scale)), fit: 'stretch' }); });
  return pieces.length === 1 ? pieces[0]! : row(pieces, { down: isDown, gap: BETWEEN, align: 'start', color: PAPER });
}

/** Cells in rows, each row as high as its highest; beside the first one, the pattern, there may be several rows. */
function laidOut(cells: readonly Picture[], most: number): Picture[] {
  const [first, ...others] = cells, sheets: { cell: Picture; left: number; top: number }[][] = [[{ cell: first!, left: GAP, top: GAP }]];
  let left = first!.width + GAP * 2, top = GAP, tall = 0;
  const below = GAP * 2 + first!.height;
  for (const cell of others) {
    if (left + cell.width + GAP > most) {
      top += tall ? tall + GAP : 0; tall = 0;
      const isBeside = sheets.length === 1 && below - top > first!.height / 4 && first!.width + cell.width + GAP * 3 <= most;
      left = isBeside ? first!.width + GAP * 2 : GAP;
      if (!isBeside && sheets.length === 1) top = Math.max(top, below);
    }
    if (top + cell.height + GAP > most) { sheets.push([]); left = GAP; top = GAP; tall = 0; }
    sheets.at(-1)!.push({ cell, left, top });
    left += cell.width + GAP; tall = Math.max(tall, cell.height);
  }
  return sheets.map((all) => {
    const sheet = fill(Math.max(...all.map(({ cell, left: x }) => x + cell.width)) + GAP, Math.max(...all.map(({ cell, top: y }) => y + cell.height)) + GAP, PAPER);
    for (const { cell, left: x, top: y } of all) lay(sheet, cell, x, y);
    return sheet;
  });
}

/** The pattern once, whole and in a red frame, then every variant with its number. `cell`: the long side of an upright one. No sheet is longer than `most`. */
export function sheetForEyes(letters: Letters, pattern: Picture, all: readonly ForEyes[], { cell = 320, most = 1000 }: { readonly cell?: number; readonly most?: number } = {}): EyeSheets {
  const room: Room = { width: roomIn(most, Math.round(cell * WIDER), GAP), height: roomIn(most, cell, TAG + GAP), area: cell * cell * SHARE }, groups = new Map<string, ForEyes[]>();
  for (const one of all) { const size = `${one.picture.width.toString()}x${one.picture.height.toString()}`; groups.set(size, [...groups.get(size) ?? [], one]); }
  // Variants of one size show the same parts, so that one unlike the others strikes the eye. What was laid out anew has no pattern to be compared with.
  const looks = [...groups.values()].map((some) => {
    const { picture } = some[0]!, { height, width } = picture, isSame = Math.abs(width / height / (pattern.width / pattern.height) - 1) < 0.01, crops = cropsFor(picture, isSame ? some.flatMap(({ places }) => places) : [], room);
    return { some, pictures: some.map((one) => shown(one.picture, crops)) };
  }).sort((a, b) => b.pictures[0]!.height - a.pictures[0]!.height);
  const framed = shown(pattern, cropsFor(pattern, [], room)), inner = resize(framed, { width: framed.width - FRAME * 2, height: framed.height - FRAME * 2, fit: 'stretch' });
  framed.data.set(fill(framed.width, framed.height, MARK).data);
  lay(framed, inner, FRAME, FRAME);
  let number = 0;
  const sheets = laidOut([tagged(tagOf(letters, 'Pattern', MARK), framed), ...looks.flatMap(({ pictures }) => pictures.map((picture) => tagged(tagOf(letters, (number += 1).toString()), picture)))], most);
  return { sheets, names: looks.flatMap(({ some }) => some.map(({ name }) => name)), tokens: sheets.reduce((sum, sheet) => sum + tokensOf(sheet), 0) };
}

/** The ones a model named, whole and one by one, with the numbers they had. A number that no cell has is passed over. */
export function largeForEyes(letters: Letters, names: readonly string[], all: readonly ForEyes[], numbers: readonly number[], { most = 900 }: { readonly most?: number } = {}): { readonly number: number; readonly name: string; readonly picture: Picture; readonly tokens: number }[] {
  return [...new Set(numbers)].flatMap((number) => {
    const name = names[number - 1], one = name === undefined ? undefined : all.find((own) => own.name === name);
    if (!one) return [];
    const { height, width } = one.picture, by = Math.min(LARGEST, most / width, (most - TAG) / height), picture = tagged(tagOf(letters, number.toString()), shown(one.picture, { boxes: [{ left: 0, top: 0, right: width, bottom: height }], isDown: false, scale: by }));
    return [{ number, name: one.name, picture, tokens: tokensOf(picture) }];
  });
}
