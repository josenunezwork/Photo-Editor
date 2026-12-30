/** One layered file as a pattern, a list, and out come as many finished files as the list has rows: by code alone, and each one checked. */
import { nameKey } from '@/lib/automation/programBox/fileNames';
import { parseListTable } from '@/lib/library/products-lazy/listTable';

import { drawLayers, whatCannotBeDrawn, type Drawable } from './draw';
import { quoted } from './folder';
import { patched, paintedBox, unlike } from './finished';
import { Doc, type Layer } from './kit';
import { Calm } from './lettering/place';
import { blankPicture, cut, resize, type Box, type Picture } from './pictures';
import { laidAnew } from './relay';
import { recolor } from './recolor';
import { looseThing } from './looseThing';
import { holds, isGround, meets, placedIn, roomOf, roughUnder, type Placed, type Room } from './room';
import { things } from './things';
import { widen } from './ground';
import { rememberVariant } from './whole';

export type ListRow = Readonly<Record<string, string>>;
type Take = string | ((row: ListRow) => string | number | null);
export interface VariantsHow {
  /** Layer (its name or path) → column of the list, or a function of the row. What is left out is found by itself. */
  readonly put?: Readonly<Record<string, Take>>;
  /** Column, 'text with {column}', or a function. */
  readonly name?: string | ((row: ListRow, number: number) => string);
  /** '1080x1350' and so on: the same design laid out anew in each. */
  readonly sizes?: readonly string[];
  readonly as?: readonly string[];
  /** A folder for the results. */ readonly folder?: string;
  /** Only the first so many rows. */ readonly only?: number;
}
export interface Variant { readonly name: string; readonly row: ListRow; readonly size: string; readonly picture: Picture; /** The places that differ from the pattern. */ readonly places: readonly Box[]; readonly faults: readonly string[] }
export interface Made { readonly variants: readonly Variant[]; /** Which layer takes which column, in words. */ readonly put: string; readonly said: string; readonly wrong: readonly { readonly name: string; readonly why: string }[] }

export interface VariantTools {
  readonly names: readonly string[];
  openFile(name: string): Promise<Doc>;
  readPicture(name: string): Promise<Picture>;
  readText(name: string): Promise<string>;
  savePicture(picture: Picture, name: string, how?: { quality?: number }): void;
  /** Lets finished files out, so that many have room. */
  makeRoom?(): Promise<void>;
}

const PICTURE = /\.(?:png|jpe?g|webp|tiff?|heic)$/iu, HEX = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu;
const hexOf = (cell: string): string => { const own = cell.trim().replace('#', '').toLowerCase(); return `#${own.length === 3 ? [...own].map((one) => one + one).join('') : own}`; };
/** Accents do not count; the marks that make another letter in other scripts (パ, not バ) do. */
const plain = (text: string): string => text.toLowerCase().normalize('NFKD').replaceAll(/[\u0300-\u036F]+/gu, '').normalize('NFC').replaceAll(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
const inLine = (text: string): string => text.replaceAll(/\s+/gu, ' ').trim();
const PHOTO_HEADS = ['photo', 'picture', 'image', 'file', 'product photo', 'foto', 'bild'], COLOR_HEADS = ['color', 'colour', 'hex', 'farbe', 'color code', 'colour code'];
/** Words that stand for each other in the heads of lists and the names of layers. */
const ALIKE: readonly (readonly string[])[] = [['name', 'title', 'headline', 'product', 'heading'], ['price', 'amount', 'preis'], ['old price', 'was', 'before', 'regular price', 'list price'], PHOTO_HEADS, ['description', 'text', 'subtitle', 'line', 'tagline', 'body', 'copy'], ['button', 'cta', 'button text'], COLOR_HEADS, ['badge', 'offer', 'label']];

export async function readRows(tools: Pick<VariantTools, 'readText'>, list: string | readonly ListRow[]): Promise<{ columns: string[]; rows: ListRow[] }> {
  if (typeof list !== 'string') {
    if (!Array.isArray(list) || !list.length) throw new Error("variants takes a list: 'products.csv', or [{name: 'Mug', price: '$16'}, …].");
    const rows = (list as readonly ListRow[]).map((row) => Object.fromEntries(Object.entries(row).flatMap(([key, value]) => ((value as unknown) === undefined || (value as unknown) === null ? [] : [[key, String(value)]]))));
    return { columns: [...new Set(rows.flatMap((row) => Object.keys(row)))], rows };
  }
  const [heads = [], ...lines] = parseListTable(await tools.readText(list)).rows, columns = heads.map((head, at) => head.trim() || `column ${(at + 1).toString()}`), twice = columns.find((head, at) => columns.indexOf(head) !== at);
  if (!lines.length) throw new Error(`“${list}” has no rows under its first line.`);
  if (twice) throw new Error(`Two columns of “${list}” are called “${twice}”. Read it with readText, and give variants rows of your own.`);
  return { columns, rows: lines.map((line) => Object.fromEntries(columns.map((column, at) => [column, line[at] ?? '']))) };
}

/** The photos a cell means: by its name, with its ending or without, and in its folder when it names one. */
function photosFor(names: readonly string[], cell: string): string[] {
  const wanted = nameKey(cell.trim()).replaceAll('\\', '/').replace(/^\.?\//u, ''), bare = (name: string): string => name.replace(PICTURE, '');
  if (!wanted) return [];
  const all = names.filter((name) => PICTURE.test(name)), alike = (name: string, own: string): boolean => name === own || bare(name) === own, exact = all.filter((name) => alike(nameKey(name), wanted));
  // An address of the web or of another disk says nothing of the folders here.
  const isElsewhere = /^(?:https?:|[a-z]:|users\/|volumes\/)/u.test(wanted), own = isElsewhere ? wanted.split('/').at(-1)!.replace(/[?#].*$/u, '') : wanted;
  return exact.length ? exact : all.filter((name) => alike(nameKey(name), own) || nameKey(name).endsWith(`/${own}`) || bare(nameKey(name)).endsWith(`/${own}`));
}
type Kind = 'photo' | 'color' | 'words';
interface Holds { readonly photo: boolean; /** Photos and surely nothing else. */ readonly onlyPhoto: boolean; readonly color: boolean }
/** What a column can be. Names of products can be names of photos, too, and an article number can look like a color: the layer decides. */
function holdsIn(names: readonly string[], head: string, cells: readonly string[]): Holds {
  const filled = cells.map((cell) => cell.trim()).filter(Boolean), most = (is: (cell: string) => boolean): boolean => filled.length > 0 && filled.filter(is).length * 2 >= filled.length, own = plain(head), onlyPhoto = most((cell) => PICTURE.test(cell)) || (filled.length > 0 && PHOTO_HEADS.includes(own));
  return { onlyPhoto, photo: onlyPhoto || most((cell) => photosFor(names, cell).length > 0), color: most((cell) => HEX.test(cell)) && (COLOR_HEADS.includes(own) || most((cell) => cell.startsWith('#'))) };
}
const isPhotoLayer = ({ kind }: Layer): boolean => kind === 'picture' || kind === 'smart object';
/** What this layer would take from it; null when it cannot. */
function kindFor(layer: Layer, { color, onlyPhoto, photo }: Holds): Kind | null {
  if (layer.kind === 'text') return onlyPhoto || color ? null : 'words';
  return isPhotoLayer(layer) && photo ? 'photo' : color && (isPhotoLayer(layer) || layer.kind === 'shape' || layer.kind === 'fill') ? 'color' : null;
}

/** How well a column belongs to a layer: the pattern's own words stand in the list, the names agree, or both look alike. */
function likelihood(layer: Placed, column: string, cells: readonly string[], kind: Kind, isLargest: boolean): number {
  const { colors, name, text } = layer.layer, own = plain(name), head = plain(column), near = ALIKE.some((words) => words.includes(own) && words.includes(head)), named = own === head ? 5 : own.split(' ').some((word) => word.length > 2 && head.split(' ').includes(word)) ? 2 : near ? 3 : 0;
  if (kind === 'words') {
    if (text === null) return 0;
    const says = cells.some((cell) => cell.trim() && plain(cell) === plain(text)), shape = (one: string): string => one.replaceAll(/[\d.,\s]+/gu, '9').replaceAll(/\p{L}+/gu, 'a'), alike = cells.filter((cell) => shape(cell) === shape(text)).length > cells.length / 2 && /\d/u.test(text);
    return named + (says ? 6 : 0) + (alike ? 1 : 0);
  }
  if (kind === 'color') return colors.some((color) => cells.some((cell) => HEX.test(cell.trim()) && hexOf(cell) === color)) ? 6 : named;
  return named + (isLargest ? 2 : 0) + (PHOTO_HEADS.includes(head) ? 1 : 0);
}

interface Pair { readonly layer: Layer; /** Its place and path: two layers can have one name. */ readonly key: string; readonly take: Take; readonly kind: Kind }
/** Which layer takes which column. */
function pairsFor(doc: Doc, names: readonly string[], columns: readonly string[], rows: readonly ListRow[], put: VariantsHow['put'] = {}): { pairs: Pair[]; unused: string[]; lost: string[] } {
  const placed = placedIn(doc.all()), pairs: Pair[] = [], area = ({ box }: Placed): number => (box.right - box.left) * (box.bottom - box.top), pictures = placed.filter((one) => isPhotoLayer(one.layer) && !isGround(one, doc.width, doc.height)), largest = [...pictures].sort((a, b) => area(b) - area(a))[0], cellsOf = (column: string): string[] => rows.map((row) => row[column] ?? '');
  for (const [name, take] of Object.entries(put)) {
    if (typeof take !== 'string' && typeof take !== 'function') throw new Error(`put: “${name}” needs the name of a column, or (row) => '…'.`);
    const layer = doc.one(name), head = typeof take === 'string' ? columns.find((column) => plain(column) === plain(take)) : undefined;
    if (typeof take === 'string' && !head) throw new Error(`put: the list has no column “${take}”. It has: ${quoted(columns)}. For words of your own: (row) => '…'.`);
    if (!layer.shown || layer.width === 0) throw new Error(`put: “${layer.name}” is hidden or empty in the pattern. Show it first, or leave it out.`);
    const cells = head ? cellsOf(head) : rows.map((row) => String((take as (row: ListRow) => unknown)(row) ?? '')), filled = cells.filter((cell) => cell.trim()), share = (is: (cell: string) => boolean): boolean => filled.length > 0 && filled.filter(is).length * 2 >= filled.length, holds = holdsIn(names, head ?? '', cells), areColors = share((cell) => HEX.test(cell.trim()));
    const kind: Kind | null = layer.kind === 'text' ? (areColors && share((cell) => cell.trim().startsWith('#')) ? 'color' : holds.onlyPhoto ? null : 'words') : isPhotoLayer(layer) && (holds.photo || (!areColors && filled.some((cell) => PICTURE.test(cell.trim())))) ? 'photo' : areColors && layer.kind !== 'group' && layer.kind !== 'adjustment' ? 'color' : null;
    if (!kind) throw new Error(`put: “${layer.name}” is a ${layer.kind} and cannot take ${holds.onlyPhoto ? 'a photo' : `“${filled[0] ?? ''}”`}${isPhotoLayer(layer) ? ': it takes names of photos in the folder, or colors like #2f6b46' : layer.kind === 'text' ? '' : ': it takes colors like #2f6b46'}.`);
    pairs.push({ layer, key: keyOf(doc, layer), take: head ?? take, kind });
  }
  const free = columns.filter((column) => !pairs.some(({ take }) => take === column)), held = new Map(free.map((column) => [column, holdsIn(names, column, cellsOf(column))]));
  const ways = free.flatMap((column) => placed.filter(({ layer }) => !pairs.some((pair) => pair.layer.record === layer.record)).flatMap((one) => { const kind = kindFor(one.layer, held.get(column)!); return kind ? [{ column, kind, one, by: likelihood(one, column, cellsOf(column), kind, one === largest) }] : []; })).filter(({ by }) => by >= 2).sort((a, b) => b.by - a.by);
  const taken = new Set<string>(), used = new Set<Layer>();
  for (const { column, kind, one } of ways) {
    if (used.has(one.layer) || (taken.has(column) && kind !== 'color')) continue;
    pairs.push({ layer: one.layer, key: keyOf(doc, one.layer), take: column, kind }); taken.add(column); used.add(one.layer);
  }
  const unused = free.filter((column) => !taken.has(column));
  // What a program's own words read is used, too.
  const read = new Set<string>(), watched = rows.map((row) => new Proxy(row, { get: (own, key) => { if (typeof key === 'string') read.add(key); return own[key as string]; } }));
  for (const { take } of pairs) if (typeof take === 'function') for (const row of watched) take(row);
  const left = unused.filter((column) => !read.has(column));
  // The person gave photos or colors, and every file would show the ones of the pattern.
  return { pairs, unused: left, lost: left.filter((column) => held.get(column)!.onlyPhoto || held.get(column)!.color) };
}

// ── Photos ──

/** A frame holds a photo and is as full on the left as on the right; a thing that was cut out is not. */
function isFrame(picture: Picture): boolean {
  const { data, height, width } = picture;
  let painted = 0, differ = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const a = data[(y * width + x) * 4 + 3]!; painted += a; differ += Math.abs(a - data[(y * width + width - 1 - x) * 4 + 3]!) + Math.abs(a - data[((height - 1 - y) * width + x) * 4 + 3]!); }
  return painted > width * height * 255 * 0.7 && differ < painted * 0.04;
}
const hasClear = ({ data }: Picture): boolean => { let clear = 0; for (let at = 3; at < data.length; at += 4) if (data[at]! < 20) clear += 1; return clear > data.length / 4 * 0.04; };
/** Whether something stands on the line where a photo was cut: along it the picture jumps, which an even ground does not. */
function standsOnCut({ data, height, width }: Picture, isWide: boolean): boolean {
  const long = isWide ? height : width, jumps = (line: number): number => {
    const at = (n: number, channel: number): number => data[((isWide ? n * width + line : line * width + n)) * 4 + channel]!, step = Math.max(2, Math.round(long / 150));
    let count = 0;
    for (let n = 0; n + step < long; n += step) if ([0, 1, 2].some((channel) => Math.abs(at(n, channel) - at(n + step, channel)) > 40)) count += 1;
    return count;
  };
  return [1, (isWide ? width : height) - 2].some((line) => jumps(line) >= 1);
}
/** What is done and still worth a look: the frame cuts into the thing · nobody can tell whether it does · a photo much smaller than its frame · a thing cut out of its photo here. */
type Caution = 'cut' | 'busy' | 'small' | 'loose' | 'pale';
/** Photos of which a part had to be cut off to fill their frame: true when the thing is known, false when its ground is too busy to tell. */
const cutInto = new WeakMap<Picture, boolean>();
/** Where the thing is, from one end of the photo to the other. */
function seenAlong(photo: Picture, isWide: boolean): readonly [number, number, boolean] {
  try {
    const all = things(photo).filter((one) => (one.right - one.left) * (one.bottom - one.top) > photo.width * photo.height * 0.01);
    // Many patches are a room or a table full of things: which of them is meant, nobody can tell from pixels.
    if (all.length === 1) return isWide ? [Math.min(...all.map(({ left }) => left)), Math.max(...all.map(({ right }) => right)), true] : [Math.min(...all.map(({ top }) => top)), Math.max(...all.map(({ bottom }) => bottom)), true];
  } catch { /* No even ground: what is restless is what is to be seen. */ }
  const long = isWide ? photo.width : photo.height, calm = new Calm(photo), bands = Array.from({ length: 60 }, (_, n) => calm.at(isWide ? { left: long * n / 60, right: long * (n + 1) / 60, top: 0, bottom: photo.height } : { left: 0, right: photo.width, top: long * n / 60, bottom: long * (n + 1) / 60 }).busy), sum = bands.reduce((all, one) => all + one, 0);
  let before = 0, from = 0, to = 60;
  for (const [n, one] of bands.entries()) { if (before < sum * 0.04) from = n; before += one; if (before < sum * 0.96) to = n + 2; }
  return [from / 60 * long, Math.min(60, to) / 60 * long, false];
}
/** The photo in the shape of its frame, with all of the thing in it: where the thing is too long for that, its even ground goes on beside it. */
function filling(given: Picture, width: number, height: number): Picture {
  // Wherever it lay: `cut` counts from the canvas.
  const photo = { ...given, left: 0, top: 0 };
  const isWide = photo.width / photo.height > width / height, long = isWide ? photo.width : photo.height, side = Math.min(long, isWide ? photo.height * width / height : photo.width * height / width), [from, to, isKnown] = seenAlong(photo, isWide), air = (to - from) * 0.07;
  const strip = (one: Picture, start: number, size: number): Picture => resize(cut(one, isWide ? { left: Math.round(start), right: Math.round(start + size), top: 0, bottom: one.height } : { left: 0, right: one.width, top: Math.round(start), bottom: Math.round(start + size) }), { width, height, fit: 'stretch' });
  const startFor = (size: number): number => Math.min(long - size, Math.max(0, (from + to) / 2 - size / 2)), needs = Math.min(long, to - from + air * 2);
  // On a busy ground the restless part need not be the thing: every photo that loses a strip there has to be looked at, and each where something stands on the cut.
  const cutTo = (): Picture => {
    const made = strip(photo, startFor(side), side);
    if (long > side * 1.04 && isKnown && to - from > side * 1.04) cutInto.set(made, true);
    else if (long > side * 1.04 && (!isKnown || standsOnCut(made, isWide))) cutInto.set(made, false);
    return made;
  };
  if (needs <= side || to - from <= side * 0.98) return cutTo();
  const more = Math.ceil((needs / side - 1) * (isWide ? photo.height : photo.width) / 2);
  try { return strip({ ...widen(photo, isWide ? { top: more, bottom: more } : { left: more, right: more }), left: 0, top: 0 }, startFor(needs), needs); } catch { /* Its ground cannot go on. */ }
  return cutTo();
}
/** What can be seen of a layer: its own picture under its mask and inside the layer it is clipped to. */
function seenOf(layer: Layer): { readonly picture: Picture; readonly isHeld: boolean } {
  const own = layer.picture(), siblings = layer.parent ? layer.parent.layers : layer.doc.layers, base = layer.clipping ? siblings.slice(siblings.findIndex(({ record }) => record === layer.record) + 1).find(({ clipping }) => !clipping) : undefined;
  const holder = base && !base.inside && base.width > 0 && base.kind !== 'adjustment' ? base.picture() : null, mask = layer.hasMask && !layer.maskOff ? layer.maskPicture() : null;
  if (!mask && !holder?.data.length) return { picture: own, isHeld: false };
  const data = new Uint8ClampedArray(own.data);
  for (let y = 0; y < own.height; y += 1) for (let x = 0; x < own.width; x += 1) {
    const at = (y * own.width + x) * 4 + 3, left = x + own.left, top = y + own.top, inside = (one: Picture, channel: number): number => { const h = left - one.left, v = top - one.top; return h < 0 || v < 0 || h >= one.width || v >= one.height ? 0 : one.data[(v * one.width + h) * 4 + channel]! / 255; };
    data[at] = data[at]! * (mask ? inside({ ...mask, left: 0, top: 0 }, 0) : 1) * (holder?.data.length ? inside(holder, 3) : 1);
  }
  const box = { left: own.width, top: own.height, right: 0, bottom: 0 };
  for (let y = 0; y < own.height; y += 1) for (let x = 0; x < own.width; x += 1) if (data[(y * own.width + x) * 4 + 3]! > 20) { box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); }
  if (box.right <= box.left) throw new Error('nothing of it can be seen in the pattern');
  const seen = cut({ ...own, left: 0, top: 0, data }, box);
  return { picture: { ...seen, left: own.left + box.left, top: own.top + box.top }, isHeld: true };
}
/** A round frame, or one with a wave in it: whether the thing goes past it. */
function goesPast(made: Picture, frame: Picture): boolean | null {
  let open = 0, past = 0;
  for (let at = 3; at < frame.data.length; at += 4) if (frame.data[at]! < 100) open += 1;
  if (open < frame.data.length / 4 * 0.02) return false;
  try {
    const [only, ...more] = things(made);
    if (!only || more.length) return null;
    const { data, height, width } = only.picture;
    let own = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! > 128) { own += 1; if ((frame.data[((y + Math.round(only.top)) * frame.width + x + Math.round(only.left)) * 4 + 3] ?? 0) < 100) past += 1; }
    return past > own * 0.005;
  } catch { return null; }
}
/** So much larger than it is, a photo looks soft. */
const MOST_ENLARGED = 2;
/** The new photo as it goes into the place of the old one. */
async function photoFor(tools: VariantTools, layer: Layer, photo: Picture, tell: (caution: Caution) => void): Promise<Picture> {
  const { isHeld, picture: old } = seenOf(layer), { height, left, top, width } = old;
  if (Math.min(width / photo.width, height / photo.height) > MOST_ENLARGED) tell('small');
  if (isFrame(old) || isHeld) {
    const made = filling(photo, width, height), isKnown = cutInto.get(made), isPast = goesPast(made, old);
    if (isKnown || isPast) tell('cut'); else if (isKnown === false || isPast === null) tell('busy');
    if (made.data.some((value, at) => at % 4 === 3 && value < 255 && old.data[at]! === 255) && !hasClear(photo)) throw new Error('its photo does not fill the frame');
    // A round frame, or one with round corners, stays round. Under a mask it does so by itself.
    if (!isHeld) for (let at = 3; at < made.data.length; at += 4) made.data[at] = made.data[at]! * old.data[at]! / 255;
    return { ...made, left, top };
  }
  let thing: Picture | null = hasClear(photo) ? cut(photo) : null;
  if (!thing) { thing = looseThing(photo); if (thing) tell('loose'); }
  if (!thing) throw new Error('its photo has a ground of its own, and here a thing without ground belongs: give a photo of it on nothing, or on plain white with room around it');
  const small = resize(thing, { width, height, fit: 'inside' });
  // Things stand where the old one stood.
  return { ...small, left: Math.round(left + (width - small.width) / 2), top: top + height - small.height };
}

// ── One variant ──

/** Null: this row says nothing of it, which is not the same as an empty cell. */
const shareOf = (row: ListRow, take: Take): string | null => { const own = typeof take === 'string' ? row[take] : take(row); return (own as unknown) === undefined || own === null ? null : String(own).trim(); };
const safe = (name: string): string => name.replaceAll(/[/\\:*?"<>|\p{Cc}]+/gu, '-').replaceAll(/\s+/gu, ' ').replace(/^[.\s-]+|[.\s]+$/gu, '').slice(0, 100);

/** Pixels where both are painted. */
function covered(one: Layer, other: Layer): number {
  const a = one.picture(), b = other.picture(), left = Math.max(a.left, b.left), right = Math.min(a.left + a.width, b.left + b.width), top = Math.max(a.top, b.top), bottom = Math.min(a.top + a.height, b.top + b.height);
  let both = 0;
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) if (a.data[((y - a.top) * a.width + x - a.left) * 4 + 3]! > 100 && b.data[((y - b.top) * b.width + x - b.left) * 4 + 3]! > 100) both += 1;
  return both;
}

/** Below this contrast words are hard to tell from what lies under them. */
const HARD_TO_TELL = 2;
/** The contrast of words to what is seen around them, from 1 to 21. */
function standsOut(picture: Picture, layer: Layer): number {
  const { data, height, left, top, width } = layer.picture(), sums = [0, 0], counts = [0, 0], linear = (value: number): number => ((value / 255 + 0.055) / 1.055) ** 2.4;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const alpha = data[(y * width + x) * 4 + 3]!, own = alpha > 220 ? 0 : alpha < 8 ? 1 : -1, px = Math.round(left) + x, py = Math.round(top) + y;
    if (own < 0 || px < 0 || py < 0 || px >= picture.width || py >= picture.height) continue;
    const at = (py * picture.width + px) * 4;
    sums[own]! += 0.2126 * linear(picture.data[at]!) + 0.7152 * linear(picture.data[at + 1]!) + 0.0722 * linear(picture.data[at + 2]!); counts[own]! += 1;
  }
  if (!counts[0] || !counts[1]) return 21;
  const [words, around] = sums.map((sum, own) => sum / counts[own]! + 0.05) as [number, number];
  return Math.max(words, around) / Math.min(words, around);
}

/** The pattern in one size, with all that is the same for each of its variants. */
interface Pattern { readonly size: string; readonly doc: Doc; readonly base: Picture; readonly rooms: ReadonlyMap<string, Room>; readonly notes: readonly string[]; /** Pairs of layers that lie on each other in the pattern itself. */ readonly meet: ReadonlyMap<string, number> }
const pathed = (doc: Doc): Map<string, Layer> => new Map(doc.all().map((layer, at) => [`${at.toString()} ${layer.path}`, layer]));
function keyOf(doc: Doc, layer: Layer): string { return [...pathed(doc)].find(([, one]) => one.record === layer.record)![0]; }

/** Only what can be seen in a place is drawn for it, so what lies elsewhere need not be drawable. */
function near(all: readonly Drawable[], layers: readonly Layer[], place: Box): Drawable[] {
  return all.flatMap((one, at): Drawable[] => {
    const layer = layers[at]!, { bottom, left, right, top } = layer;
    if (one.inside) return [{ ...one, inside: near(one.inside, layer.inside!, place) }];
    const isTied = one.clipping || all[at + 1]?.clipping === true;
    return isTied || layer.kind === 'adjustment' || layer.width === 0 || meets(paintedBox(one, { left, top, right, bottom }), place) ? [one] : [];
  });
}
const around = (places: readonly Box[]): Box => ({ left: Math.min(...places.map(({ left }) => left)), top: Math.min(...places.map(({ top }) => top)), right: Math.max(...places.map(({ right }) => right)), bottom: Math.max(...places.map(({ bottom }) => bottom)) });
const drawnBox = (layer: Layer): Box => paintedBox(layer.drawable(), { left: layer.left, top: layer.top, right: layer.right, bottom: layer.bottom });

function patternOf(doc: Doc, size: string, isLaidAnew: boolean, pairs: readonly Pair[]): Pattern {
  const notes: string[] = [], stored = isLaidAnew ? null : doc.stored(), cannot = whatCannotBeDrawn(doc.drawables());
  if (cannot.length && !stored) throw new Error(`The pattern${isLaidAnew ? ` in ${size}` : ''} cannot be drawn here: ${cannot.slice(0, 4).join('; ')}.`);
  let base = stored;
  if (!cannot.length) {
    const drawn = drawLayers(blankPicture(doc.width, doc.height), doc.drawables()), off = stored && unlike(stored, drawn);
    if (off && off.share > 0.002) {
      const under = placedIn(doc.all()).filter((one) => !isGround(one, doc.width, doc.height) && off.boxes.some((box) => meets(box, one.box))).map(({ layer }) => `“${layer.name}”`).slice(0, 4);
      notes.push(`Drawn here, the pattern itself looks a little unlike the finished picture in its file${under.length ? `, at ${under.join(', ')}` : ''}: compare one result with it in Photoshop.`);
    }
    if (!base || (off && off.share > 0.002)) base = drawn;
  }
  const placed = placedIn(doc.all()), rooms = new Map<string, Room>(), meet = new Map<string, number>(), changing = new Set(pairs.map(({ key }) => key));
  for (const one of placed) if (changing.has(keyOf(doc, one.layer))) {
    if (one.layer.kind === 'text') rooms.set(keyOf(doc, one.layer), roomOf(one, placed, doc.width, doc.height));
    for (const other of placed) if (other !== one && !isGround(other, doc.width, doc.height) && meets(one.box, other.box)) meet.set(`${keyOf(doc, one.layer)}|${keyOf(doc, other.layer)}`, covered(one.layer, other.layer));
  }
  return { size, doc, base: base!, rooms, notes, meet };
}
/** Under this many pixels letters are only gray lines; under the other they are hard to read. */
const UNREADABLE = 6, HARD_TO_READ = 10;
/** What is wrong with a design that was laid out anew, before any variant is made of it: letters nobody can read, layers that lie on each other and did not before, and words that left their calm place on a photo. */
function lookOver(from: Doc, made: Doc): { readonly why: string | null; readonly notes: string[] } {
  const [before, after] = [from, made].map((doc) => { const placed = new Map(placedIn(doc.all()).map((one) => [keyOf(doc, one.layer), one])); return { doc, placed, front: [...placed].filter(([, one]) => !isGround(one, doc.width, doc.height)) }; }) as [{ doc: Doc; placed: Map<string, Placed>; front: [string, Placed][] }, { doc: Doc; placed: Map<string, Placed>; front: [string, Placed][] }];
  const size = `${made.width.toString()}x${made.height.toString()}`, texts = after.front.filter(([, { layer }]) => layer.kind === 'text'), smallest = [...texts].sort((a, b) => a[1].layer.fontSize! - b[1].layer.fontSize!)[0]?.[1].layer, notes: string[] = [], letters = smallest?.fontSize ?? 100;
  if (letters < UNREADABLE) return { why: `there is no room for all of it: the letters of “${smallest!.name}” would be ${letters.toFixed(0)} pixels high`, notes };
  if (letters < HARD_TO_READ && letters < Math.min(...before.front.flatMap(([, { layer }]) => layer.fontSize ?? []))) notes.push(`In ${size} the letters of “${smallest!.name}” are only ${letters.toFixed(0)} pixels high.`);
  const isIn = (doc: Doc, box: Box): boolean => holds({ left: 0, top: 0, right: doc.width, bottom: doc.height }, box, 2);
  for (const [n, [key, one]] of after.front.entries()) {
    const own = before.placed.get(key);
    if (one.layer.kind !== 'text' && own && isIn(from, own.box) && !isIn(made, one.box)) return { why: `“${one.layer.name}” would run over the edge there`, notes };
    if (one.layer.kind === 'text' && !holds({ left: 0, top: 0, right: made.width, bottom: made.height }, one.box)) return { why: `“${one.layer.name}” runs over the edge there`, notes };
    for (const [other, two] of after.front.slice(n + 1)) {
      if ((one.layer.kind !== 'text' && two.layer.kind !== 'text') || !meets(one.box, two.box)) continue;
      const a = before.placed.get(key), b = before.placed.get(other), both = covered(one.layer, two.layer), words = one.layer.kind === 'text' ? one : two;
      if (both > Math.max(12, words.layer.width * words.layer.height * 0.002) && !(a && b && meets(a.box, b.box))) return { why: `“${one.layer.name}” would lie on “${two.layer.name}” there`, notes };
    }
    const photos = [before, after].map(({ doc, placed }) => [...placed.values()].find((ground) => isGround(ground, doc.width, doc.height) && ground.layer.picture().data.length > 0)), was = before.placed.get(key), under = after.front.slice(n + 1).some(([, plate]) => meets(plate.box, one.box));
    if (one.layer.kind === 'text' && was && !under && photos[0] && photos[1]) { const now = roughUnder(photos[1], one.box); if (now > Math.max(0.05, roughUnder(photos[0], was.box) * 2)) notes.push(`In ${size} “${one.layer.name}” lies on a restless part of the photo: look whether it can be read.`); }
  }
  return { why: null, notes };
}

interface Outcome { readonly cautions: Caution[]; /** Layers left out because their cell is empty. */ readonly empty: string[]; readonly doc: Doc; readonly picture: Picture; readonly places: Box[]; readonly faults: string[] }
async function makeOne(tools: VariantTools, pattern: Pattern, pairs: readonly Pair[], row: ListRow, photoNamed: (name: string) => Promise<Picture>): Promise<Outcome> {
  const { doc: from } = pattern, doc = from.again(), layers = pathed(doc), places: Box[] = [], faults: string[] = [], cautions: Caution[] = [], empty: string[] = [], changed: { key: string; layer: Layer }[] = [], pushes: { from: number; by: number; own: Layer }[] = [], tops = new Map([...layers.values()].map((layer) => [layer, layer.top]));
  for (const pair of pairs) {
    const { key } = pair, layer = layers.get(key), value = shareOf(row, pair.take);
    if (!layer) { faults.push(`“${pair.layer.name}” is not there in this size`); continue; }
    if (value === null) continue;
    const called = `“${layer.name}”`;
    if (!value) {
      // An empty cell means that there is no such thing: its words go, and the button under them; never the pattern's stay.
      if (pair.kind === 'words') {
        const plate = pattern.rooms.get(key)?.plate, under = plate && layers.get(keyOf(from, plate.layer)), alone = plate && ![...layers].some(([other, one]) => other !== key && one !== under && !one.inside && one.shown && one.width > 0 && holds(plate.box, one));
        for (const one of [layer, ...(under && alone && (plate.box.right - plate.box.left) * (plate.box.bottom - plate.box.top) < doc.width * doc.height * 0.15 ? [under] : [])]) { places.push(drawnBox(one)); one.hidden = true; }
        empty.push(layer.name);
      } else faults.push(`${called} stays as in the pattern: the cell for it is empty`);
      continue;
    }
    const before = drawnBox(layer);
    try {
      if (pair.kind === 'words') {
        if ((layer.text ?? '').trim() === value) continue;
        const { gives, inside, plate } = pattern.rooms.get(key)!, end = layer.bottom, middle = { x: (layer.left + layer.right) / 2, y: (layer.top + layer.bottom) / 2 }, high = layer.height, isCentered = plate && Math.abs(middle.x - (plate.box.left + plate.box.right) / 2) < (plate.box.right - plate.box.left) * 0.03;
        layer.setText(value, { inside });
        if (layer.whyOld) throw new Error(layer.whyOld);
        if (isCentered) layer.move({ centerX: (plate.box.left + plate.box.right) / 2 });
        // More lines keep the middle of a plate; elsewhere they go down, and up where there is no more room below.
        if (layer.height > high * 1.5 && plate) layer.move({ centerY: Math.max(plate.box.top, middle.y) });
        else {
          const grown = layer.height > high * 1.5 ? Math.min(gives, layer.bottom - end) : 0;
          if (layer.bottom > inside.bottom - gives + grown + 1) layer.move({ bottom: Math.max(inside.bottom - gives + grown, inside.top + layer.height) });
          if (grown > 0) pushes.push({ from: end - 2, by: grown, own: layer });
        }
      } else if (pair.kind === 'photo') {
        const [name, ...more] = photosFor(tools.names, value);
        if (!name) throw new Error(`there is no photo “${value}”`);
        if (more.length) throw new Error(`“${value}” can be ${quoted([name, ...more])}: write the folder, too`);
        layer.setPicture(await photoFor(tools, layer, await photoNamed(name), (caution) => { cautions.push(caution); }), { turnIntoPicture: true });
      } else {
        if (!HEX.test(value)) throw new Error(`“${value}” is no color: write it like #2f6b46`);
        const color = hexOf(value), over = layer.effects?.solidFill?.[0];
        if (layer.kind === 'picture' || layer.kind === 'smart object') { const { left, top } = layer; layer.setPicture({ ...recolor(layer.picture() as Parameters<typeof recolor>[0], color), left, top }, { turnIntoPicture: true }); }
        else layer.setColor(color, { from: 'all' });
        // A color laid over it by an effect is the one that is seen.
        if (over?.enabled !== false && over && layer.effects) layer.setEffects({ ...layer.effects, solidFill: [{ ...over, color: color as never }] });
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error), same = faults.findIndex((fault) => fault.endsWith(`: ${why}`));
      if (same >= 0) faults[same] = `${called}, ${faults[same]!}`; else faults.push(`${called}: ${why}`);
      continue;
    }
    places.push(before, drawnBox(layer));
    changed.push({ key, layer });
  }
  // All that stood below a text with a new line goes down with it, once everything else has its place.
  for (const { layer } of pushes.length ? placedIn(doc.all()).filter((one) => !isGround(one, doc.width, doc.height)) : []) {
    const by = Math.max(0, ...pushes.filter((push) => push.own !== layer && tops.get(layer)! >= push.from).map((push) => push.by));
    if (by > 0) { places.push(drawnBox(layer)); layer.move({ byY: by }); places.push(drawnBox(layer)); }
  }
  if (!places.length) return { cautions, empty, doc, picture: pattern.base, places, faults };
  // Letters are compared with the list, places with the pattern.
  for (const { key, layer } of changed) {
    const pair = pairs.find((one) => one.key === key)!, value = shareOf(row, pair.take) ?? '';
    if (pair.kind === 'words' && !layer.whyOld && inLine(layer.text ?? '') !== inLine(value)) faults.push(`“${layer.name}” says “${layer.text ?? ''}” and not “${value}”`);
    if (pair.kind === 'words' && !holds({ left: 0, top: 0, right: doc.width, bottom: doc.height }, layer)) faults.push(`“${layer.name}” runs over the edge`);
    const lies = pattern.rooms.get(key)?.plate, plate = lies && layers.get(keyOf(pattern.doc, lies.layer));
    if (plate && !holds(plate, layer, 2)) faults.push(`“${layer.name}” runs over “${plate.name}”`);
    for (const [other, one] of layers) {
      if (one === layer || one.inside || !one.shown || one.width === 0 || one.kind === 'adjustment' || isGround({ layer: one, box: one }, doc.width, doc.height) || !meets(layer, one)) continue;
      const both = covered(layer, one), was = pattern.meet.get(`${key}|${other}`) ?? 0, own = layer.width * layer.height;
      if (!was && both > Math.max(12, own * 0.002) && one !== plate) faults.push(`“${layer.name}” lies on “${one.name}”`);
    }
  }
  if (faults.length) return { cautions, empty, doc, picture: pattern.base, places, faults };
  const area = around(places), can = near(doc.drawables(), doc.inside, area), cannot = whatCannotBeDrawn(can);
  if (cannot.length) { faults.push(`its finished picture cannot be drawn here: ${cannot.slice(0, 3).join('; ')}`); return { cautions, empty, doc, picture: pattern.base, places, faults }; }
  const picture = patched(pattern.base, can, places);
  for (const [key, layer] of layers) if (layer.kind === 'text' && layer.shown && places.some((place) => meets(place, layer))) {
    const before = pathed(from).get(key), now = standsOut(picture, layer);
    if (before && now < HARD_TO_TELL && now < standsOut(pattern.base, before) * 0.75) { cautions.push('pale'); break; }
  }
  return { cautions, empty, doc, picture, places, faults };
}

const OPTIONS = ['put', 'name', 'sizes', 'as', 'folder', 'only'];
/** What a program can write wrongly is said in words that tell it what to write. */
function checkHow(how: VariantsHow): void {
  const { as, folder, name, only, put, sizes } = how as Record<string, unknown>, wrong = Object.keys(how).find((key) => !OPTIONS.includes(key));
  if (wrong) throw new Error(`variants has no option “${wrong}”. It has: ${OPTIONS.join(', ')}.`);
  if (as !== undefined && (!Array.isArray(as) || !as.length)) throw new Error("as is a list of endings: as: ['psd', 'jpg'].");
  if (sizes !== undefined && !Array.isArray(sizes)) throw new Error("sizes is a list: sizes: ['1080x1080', '1920x1080'].");
  if (put !== undefined && (typeof put !== 'object' || put === null || Array.isArray(put))) throw new Error("put is written {'Layer': 'column'}.");
  if (name !== undefined && typeof name !== 'string' && typeof name !== 'function') throw new Error("name is a column, 'card {column}', or (row, number) => '…'.");
  if (folder !== undefined && typeof folder !== 'string') throw new Error("folder is a name, or '' for none.");
  if (only !== undefined && !(Number.isInteger(only) && (only as number) > 0)) throw new Error('only is how many rows to make: 1 or more.');
}
/** The column that names the files: one that is different in each row, a number or a name before all else, and never a price. */
function nameColumn(names: readonly string[], columns: readonly string[], rows: readonly ListRow[]): string | null {
  const cellsOf = (column: string): string[] => rows.map((row) => row[column]?.trim() ?? ''), isPrice = (cell: string): boolean => /\p{Sc}|^\d+[.,]\d\d$/u.test(cell), can = columns.filter((column) => { const cells = cellsOf(column), { color, onlyPhoto } = holdsIn(names, column, cells); return !onlyPhoto && !color && cells.every(Boolean) && !cells.every(isPrice); });
  const isCalled = (column: string): boolean => /\b(?:sku|code|id|nr|no|number|article|artikel|item|file|name|title|product)\b/iu.test(column), unique = can.filter((column) => new Set(cellsOf(column).map(nameKey)).size === rows.length);
  return unique.find(isCalled) ?? unique[0] ?? can.find(isCalled) ?? null;
}
const CAUTIONS: Readonly<Record<Caution, (names: string) => string>> = {
  cut: (names) => `The frame cuts a part of the thing off on ${names}.`,
  busy: (names) => `On a busy ground it cannot be told by code whether the frame cuts something off, so look at the photos of ${names}.`,
  small: (names) => `The photo is much smaller than its frame and looks soft on ${names}.`,
  pale: (names) => `Words can hardly be told from the color under them on ${names}.`,
  loose: (names) => `The thing was cut out of its photo here, so look at its edge on ${names}.`,
};

/** Everything else is code: `variants('card.psd', 'products.csv')`. */
export async function variants(tools: VariantTools, pattern: string, list: string | readonly ListRow[], how: VariantsHow = {}): Promise<Made> {
  checkHow(how);
  const { as = ['psd', 'jpg'], folder = 'variants', name, only, put, sizes = [] } = how, kinds = [...new Set(as.map((one) => String(one).replace('.', '').toLowerCase().replace('jpeg', 'jpg')))], odd = kinds.find((one) => !['psd', 'jpg', 'png', 'webp', 'tif'].includes(one));
  if (odd !== undefined) throw new Error(`as takes 'psd', 'jpg', 'png', 'webp' or 'tif', not '${odd}'.`);
  const { columns, rows: all } = await readRows(tools, list), rows = only === undefined ? all : all.slice(0, only), first = await tools.openFile(pattern), { lost, pairs, unused } = pairsFor(first, tools.names, columns, all, put);
  if (!pairs.length) throw new Error(`No column of the list belongs to a layer by its name or its words. Say which: variants(pattern, list, {put: {'layer': 'column'}}). Columns: ${quoted(columns)}. Layers: ${quoted(placedIn(first.all()).map(({ layer }) => layer.path))}.`);
  const holes = typeof name === 'string' && !columns.some((one) => plain(one) === plain(name)) ? [...name.matchAll(/\{([^}]+)\}/gu)].map(([, column]) => column!) : [], missing = holes.find((hole) => hole !== 'number' && !columns.some((one) => plain(one) === plain(hole)));
  if (typeof name === 'string' && (missing !== undefined || (!holes.length && !columns.some((one) => plain(one) === plain(name))))) throw new Error(`name: the list has no column “${missing ?? name}”. It has: ${quoted(columns)}.`);
  const formats = sizes.length ? sizes.map((size) => { const [, width, height] = /^\s*(\d{2,5})\s*[x×]\s*(\d{2,5})\s*$/iu.exec(String(size)) ?? []; if (!width || !height) throw new Error(`sizes are written like '1080x1350', not '${String(size)}'.`); return { width: Number(width), height: Number(height) }; }) : [{ width: first.width, height: first.height }];
  // A second line needs its room when the design is laid out: how long each text gets is seen before.
  const more = new Map<string, number>();
  if (sizes.length) for (const { key, kind, layer, take } of pairs) if (kind === 'words') {
    const longest = [...new Set(all.map((row) => shareOf(row, take) ?? ''))].filter((value) => value && !value.includes('\n')).sort((a, b) => b.length - a.length).slice(0, 3), trial = pathed(first.again());
    if (Math.max(0, ...longest.map((value) => trial.get(key)!.setText(value).width)) > layer.width * 1.16 && !layer.isBoxOfWords && !roomOf(placedIn(first.all()).find((one) => one.layer === layer)!, placedIn(first.all()), first.width, first.height).plate) more.set(layer.path, layer.fontSize! * 1.2);
  }
  /** `why`: the design does not go into this size at all. */
  const patterns = formats.map(({ height, width }): { readonly size: string; readonly why: string | null; readonly made: Pattern | null; readonly notes: readonly string[] } => {
    const size = `${width.toString()}x${height.toString()}`, isSame = width === first.width && height === first.height;
    if (isSame) return { size, why: null, made: patternOf(first, size, false, pairs), notes: [] };
    try { const doc = laidAnew(first.again(), width, height, { filling, isFrame, more }), { notes, why } = lookOver(first, doc); return { size, why, made: why ? null : patternOf(doc, size, true, pairs), notes }; }
    catch (error) { return { size, why: error instanceof Error ? error.message : String(error), made: null, notes: [] }; }
  });
  const unique = nameColumn(tools.names, columns, all), cell = (row: ListRow, column: string): string => row[columns.find((one) => plain(one) === plain(column)) ?? ''] ?? '';
  const nameOf = (row: ListRow, at: number): string => { const number = (at + 1).toString().padStart(2, '0'); return safe(typeof name === 'function' ? String(name(row, at + 1)) : name && !holes.length ? cell(row, name) : name ? name.replaceAll(/\{([^}]+)\}/gu, (_, column: string) => (column === 'number' ? number : cell(row, column))) : unique ? row[unique] ?? '' : number) || number; };
  const looks = new Map<Caution, string[]>(), left = new Map<string, string[]>(), made: Variant[] = [], wrong: { name: string; why: string }[] = [], taken = new Set<string>(), told = new Set<string>(patterns.flatMap(({ made: one, notes }) => [...notes, ...(one?.notes ?? [])]));
  /** They are kept to the end for the overview, which shows many of them smaller. */
  const toShow = rows.length * patterns.length, edge = toShow > 300 ? 240 : toShow > 60 ? 420 : 900;
  let photo: { name: string; picture: Promise<Picture> } | null = null;
  const photoNamed = (wanted: string): Promise<Picture> => { if (photo?.name !== wanted) photo = { name: wanted, picture: tools.readPicture(wanted) }; return photo.picture; }, note = <K>(notes: Map<K, string[]>, key: K, own: string): void => { notes.set(key, [...notes.get(key) ?? [], own]); };
  for (const [at, row] of rows.entries()) for (const { made: one, size } of patterns) {
    let own = `${nameOf(row, at)}${patterns.length > 1 ? `-${size}` : ''}`;
    for (let n = 2, plainName = own; taken.has(nameKey(own)); n += 1) own = `${plainName}-${n.toString()}`;
    taken.add(nameKey(own));
    if (!one) continue;
    const { cautions, doc, empty, faults, picture: drawn, places } = await makeOne(tools, one, pairs, row, photoNamed), where = `${folder ? `${folder}/` : ''}${own}`;
    // Among other sizes a cut-out of one looks like a picture that lacks something.
    const differs = patterns.length === 1 ? places : [{ left: 0, top: 0, right: drawn.width, bottom: drawn.height }], picture = rememberVariant({ ...drawn }, pattern, differs), shown = rememberVariant(doc.outside(picture), pattern, differs);
    // What is known to be wrong is named and not handed over as if it were done.
    if (faults.length) wrong.push({ name: own, why: faults.join('; ') });
    else for (const kind of kinds) { if (kind === 'psd') doc.saveCopy(`${where}${/\.psb$/iu.test(pattern) ? '.psb' : '.psd'}`, picture); else tools.savePicture(shown, `${where}.${kind}`, kind === 'jpg' ? { quality: 92 } : undefined); }
    // The app tells the notes of a layered file by itself, once for all that have them.
    if (!kinds.includes('psd')) for (const sentence of doc.noted) told.add(sentence);
    await tools.makeRoom?.();
    if (!faults.length) { for (const caution of new Set(cautions.includes('cut') ? cautions.filter((other) => other !== 'busy') : cautions)) note(looks, caution, own); for (const layer of empty) note(left, layer, own); }
    const small = resize(shown, { width: edge, height: edge, fit: 'inside' }), by = small.width / picture.width;
    made.push({ name: own, row, size: one.size, faults, picture: small.width < picture.width ? small : picture, places: places.map((place) => ({ left: place.left * by, top: place.top * by, right: place.right * by, bottom: place.bottom * by })) });
  }
  const not = patterns.filter(({ why }) => why !== null), count = rows.length * patterns.length, done = made.length - wrong.length, some = (names: readonly string[]): string => `${names.slice(0, 30).join(', ')}${names.length > 30 ? ` and ${(names.length - 30).toString()} more` : ''}`, stays = placedIn(first.all()).filter(({ layer }) => layer.kind === 'text' && !pairs.some((pair) => pair.layer.record === layer.record)).map(({ layer }) => `“${layer.name}” (${inLine(layer.text ?? '').slice(0, 40)})`);
  for (const { size, why } of not) for (const [at, row] of rows.entries()) wrong.push({ name: `${nameOf(row, at)}${patterns.length > 1 ? `-${size}` : ''}`, why: `${size}: ${why!}` });
  const layerWords = pairs.map(({ kind, layer, take }) => `“${layer.name}” ← ${typeof take === 'string' ? `“${take}”` : 'your own words'}${kind === 'words' ? '' : ` (${kind})`}`).join(', ');
  const said = [
    lost.length ? `Careful: ${quoted(lost)} of the list went to no layer, so every file shows what the pattern has. Say where it belongs with put.` : '',
    `${done.toString()} of ${count.toString()} variants are done (${rows.length.toString()} rows${patterns.length > 1 ? ` in ${patterns.length.toString()} sizes` : ''}).`,
    ...not.map(({ size, why }) => `Not made in ${size}: ${why!}.`),
    made.some(({ faults }) => faults.length) ? `Not made: ${wrong.filter((one) => made.some((variant) => variant.name === one.name)).slice(0, 30).map((one) => `${one.name} (${one.why})`).join('; ')}.` : '',
    ...[...looks].map(([caution, names]) => CAUTIONS[caution](some(names))),
    ...[...left].map(([layer, names]) => `“${layer}” is left out where its cell is empty: ${some(names)}.`),
    ...[...told].slice(0, 6),
  ].filter(Boolean).join(' ');
  return { variants: made, put: `${layerWords}${stays.length ? `. Stays as in the pattern: ${stays.join(', ')}` : ''}${unused.length ? `. Not used: ${quoted(unused)}` : ''}`, said, wrong };
}
