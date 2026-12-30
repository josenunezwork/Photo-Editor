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
import { holds, isGround, meets, placedIn, roomOf, type Placed, type Room } from './room';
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
  cutOut?(photo: Picture): Promise<Picture>;
  /** Lets finished files out, so that many have room. */
  makeRoom?(): Promise<void>;
}

const PICTURE = /\.(?:png|jpe?g|webp|tiff?|heic)$/iu, HEX = /^#?[0-9a-f]{6}$/iu;
const plain = (text: string): string => text.toLowerCase().normalize('NFKD').replaceAll(/[^\p{L}\p{N}]+/gu, ' ').trim();
const inLine = (text: string): string => text.replaceAll(/\s+/gu, ' ').trim();
/** Words that stand for each other in the heads of lists and the names of layers. */
const ALIKE: readonly (readonly string[])[] = [['name', 'title', 'headline', 'product', 'heading'], ['price', 'amount', 'preis'], ['old price', 'was', 'before', 'regular price', 'list price'], ['photo', 'picture', 'image', 'file', 'product photo'], ['description', 'text', 'subtitle', 'line', 'tagline', 'body', 'copy'], ['button', 'cta', 'button text'], ['color', 'colour', 'hex'], ['badge', 'offer', 'label']];

export async function readRows(tools: Pick<VariantTools, 'readText'>, list: string | readonly ListRow[]): Promise<{ columns: string[]; rows: ListRow[] }> {
  if (typeof list !== 'string') {
    if (!Array.isArray(list) || !list.length) throw new Error("variants takes a list: 'products.csv', or [{name: 'Mug', price: '$16'}, …].");
    const rows = (list as readonly ListRow[]).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value ?? '')])));
    return { columns: [...new Set(rows.flatMap((row) => Object.keys(row)))], rows };
  }
  const [heads = [], ...lines] = parseListTable(await tools.readText(list)).rows, columns = heads.map((head, at) => head.trim() || `column ${(at + 1).toString()}`), twice = columns.find((head, at) => columns.indexOf(head) !== at);
  if (!lines.length) throw new Error(`“${list}” has no rows under its first line.`);
  if (twice) throw new Error(`Two columns of “${list}” are called “${twice}”. Read it with readText, and give variants rows of your own.`);
  return { columns, rows: lines.map((line) => Object.fromEntries(columns.map((column, at) => [column, line[at] ?? '']))) };
}

const photoOf = (names: readonly string[], cell: string): string | null => {
  const wanted = nameKey(cell.trim()).replace(/^\.?\//u, ''), last = (name: string): string => nameKey(name.split('/').at(-1)!);
  if (!wanted) return null;
  const found = names.filter((name) => PICTURE.test(name) && (nameKey(name) === wanted || last(name) === wanted.split('/').at(-1) || last(name).replace(PICTURE, '') === wanted));
  return found.length === 1 ? found[0]! : found.find((name) => nameKey(name) === wanted) ?? null;
};
type Kind = 'photo' | 'color' | 'words';
const kindOf = (names: readonly string[], cells: readonly string[]): Kind => {
  const filled = cells.filter((cell) => cell.trim());
  return filled.length && filled.filter((cell) => PICTURE.test(cell.trim()) || photoOf(names, cell)).length > filled.length / 2 ? 'photo' : filled.length && filled.every((cell) => HEX.test(cell.trim())) ? 'color' : 'words';
};

/** How well a column belongs to a layer: the pattern's own words stand in the list, the names agree, or both look alike. */
function likelihood(layer: Placed, column: string, cells: readonly string[], kind: Kind, isLargest: boolean): number {
  const { colors, name, text } = layer.layer, own = plain(name), head = plain(column), near = ALIKE.some((words) => words.includes(own) && words.includes(head)), named = own === head ? 5 : own.split(' ').some((word) => word.length > 2 && head.split(' ').includes(word)) ? 2 : near ? 3 : 0;
  if (kind === 'words') {
    if (text === null) return 0;
    const says = cells.some((cell) => cell.trim() && plain(cell) === plain(text)), shape = (one: string): string => one.replaceAll(/[\d.,\s]+/gu, '9').replaceAll(/\p{L}+/gu, 'a'), alike = cells.filter((cell) => shape(cell) === shape(text)).length > cells.length / 2 && /\d/u.test(text);
    return named + (says ? 6 : 0) + (alike ? 1 : 0);
  }
  if (kind === 'color') return text === null && colors.some((color) => cells.some((cell) => `#${cell.trim().replace('#', '').toLowerCase()}` === color)) ? 6 : layer.layer.kind === 'shape' || layer.layer.kind === 'fill' ? named : 0;
  return layer.layer.kind === 'picture' || layer.layer.kind === 'smart object' ? named + (isLargest ? 2 : 0) : 0;
}

interface Pair { readonly layer: Layer; readonly path: string; readonly take: Take; readonly kind: Kind }
/** Which layer takes which column. */
function pairsFor(doc: Doc, names: readonly string[], columns: readonly string[], rows: readonly ListRow[], put: VariantsHow['put'] = {}): { pairs: Pair[]; unused: string[] } {
  const placed = placedIn(doc.all()), pairs: Pair[] = [], area = ({ box }: Placed): number => (box.right - box.left) * (box.bottom - box.top), pictures = placed.filter((one) => ['picture', 'smart object'].includes(one.layer.kind) && !isGround(one, doc.width, doc.height)), largest = [...pictures].sort((a, b) => area(b) - area(a))[0];
  for (const [name, take] of Object.entries(put)) {
    const layer = doc.one(name), head = typeof take === 'string' ? columns.find((column) => plain(column) === plain(take)) : undefined;
    if (typeof take === 'string' && !head) throw new Error(`put: the list has no column “${take}”. It has: ${quoted(columns)}. For words of your own: (row) => '…'.`);
    const cells = rows.map((row) => String(typeof take === 'string' ? row[head!] : take(row) ?? '')), kind = kindOf(names, cells);
    if (layer.kind === 'text' ? kind === 'photo' : kind === 'words') throw new Error(`put: “${layer.name}” is a ${layer.kind} and cannot take ${kind === 'photo' ? 'a photo' : `words like “${cells.find(Boolean) ?? ''}”`}${kind === 'words' ? ', or its files are not in the folder' : ''}.`);
    pairs.push({ layer, path: layer.path, take: head ?? take, kind });
  }
  const free = columns.filter((column) => !pairs.some(({ take }) => take === column)), ways = free.flatMap((column) => { const cells = rows.map((row) => row[column] ?? ''), kind = kindOf(names, cells); return placed.filter(({ layer }) => !pairs.some((pair) => pair.layer.record === layer.record)).map((one) => ({ column, kind, one, by: likelihood(one, column, cells, kind, one === largest) })); }).filter(({ by }) => by >= 2).sort((a, b) => b.by - a.by);
  const taken = new Set<string>(), used = new Set<Layer>();
  for (const { column, kind, one } of ways) {
    if (used.has(one.layer) || (taken.has(column) && kind !== 'color')) continue;
    pairs.push({ layer: one.layer, path: one.layer.path, take: column, kind }); taken.add(column); used.add(one.layer);
  }
  return { pairs, unused: free.filter((column) => !taken.has(column)) };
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
function filling(photo: Picture, width: number, height: number): Picture {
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
/** The new photo as it goes into the place of the old one. */
async function photoFor(tools: VariantTools, layer: Layer, photo: Picture, tell: (isKnown: boolean) => void): Promise<Picture> {
  const old = layer.picture(), { height, left, top, width } = old;
  if (isFrame(old)) {
    const made = filling(photo, width, height);
    const isKnown = cutInto.get(made);
    if (isKnown !== undefined) tell(isKnown);
    if (made.data.some((value, at) => at % 4 === 3 && value < 255 && old.data[at]! === 255) && !hasClear(photo)) throw new Error('its photo does not fill the frame');
    // A round frame, or one with round corners, stays round.
    for (let at = 3; at < made.data.length; at += 4) made.data[at] = made.data[at]! * old.data[at]! / 255;
    return { ...made, left, top };
  }
  let thing: Picture | null = hasClear(photo) ? cut(photo) : null;
  if (!thing) { try { const [only, ...more] = things(photo); if (only && !more.length) thing = only.picture; } catch { /* no even ground */ } thing ??= await tools.cutOut?.(photo) ?? null; }
  if (!thing) throw new Error('its photo has a ground of its own, and here a thing without ground belongs');
  const small = resize(thing, { width, height, fit: 'inside' });
  // Things stand where the old one stood.
  return { ...small, left: Math.round(left + (width - small.width) / 2), top: top + height - small.height };
}

// ── One variant ──

const shareOf = (row: ListRow, take: Take): string => String((typeof take === 'string' ? row[take] : take(row)) ?? '').trim();
const safe = (name: string): string => name.replaceAll(/[/\\:*?"<>|\p{Cc}]+/gu, '-').replaceAll(/\s+/gu, ' ').replace(/^[.\s-]+|[.\s]+$/gu, '').slice(0, 100);

/** Pixels where both are painted. */
function covered(one: Layer, other: Layer): number {
  const a = one.picture(), b = other.picture(), left = Math.max(a.left, b.left), right = Math.min(a.left + a.width, b.left + b.width), top = Math.max(a.top, b.top), bottom = Math.min(a.top + a.height, b.top + b.height);
  let both = 0;
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) if (a.data[((y - a.top) * a.width + x - a.left) * 4 + 3]! > 100 && b.data[((y - b.top) * b.width + x - b.left) * 4 + 3]! > 100) both += 1;
  return both;
}

/** The pattern in one size, with all that is the same for each of its variants. */
interface Pattern { readonly size: string; readonly doc: Doc; readonly base: Picture; readonly rooms: ReadonlyMap<string, Room>; readonly notes: readonly string[]; /** Pairs of layers that lie on each other in the pattern itself. */ readonly meet: ReadonlyMap<string, number> }
const pathed = (doc: Doc): Map<string, Layer> => new Map(doc.all().map((layer, at) => [`${at.toString()} ${layer.path}`, layer]));
const keyOf = (doc: Doc, layer: Layer): string => [...pathed(doc)].find(([, one]) => one.record === layer.record)![0];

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
  const placed = placedIn(doc.all()), rooms = new Map<string, Room>(), meet = new Map<string, number>(), changing = new Set(pairs.map(({ path }) => path));
  for (const one of placed) if (changing.has(one.layer.path)) {
    if (one.layer.kind === 'text') rooms.set(keyOf(doc, one.layer), roomOf(one, placed, doc.width, doc.height));
    for (const other of placed) if (other !== one && !isGround(other, doc.width, doc.height) && meets(one.box, other.box)) meet.set(`${keyOf(doc, one.layer)}|${keyOf(doc, other.layer)}`, covered(one.layer, other.layer));
  }
  return { size, doc, base: base!, rooms, notes, meet };
}

interface Outcome { /** What is done, and still worth a look. */ readonly cautions: ('cut' | 'busy')[]; readonly doc: Doc; readonly picture: Picture; readonly places: Box[]; readonly faults: string[] }
async function makeOne(tools: VariantTools, pattern: Pattern, pairs: readonly Pair[], row: ListRow, photoNamed: (name: string) => Promise<Picture>): Promise<Outcome> {
  const { doc: from } = pattern, doc = from.again(), layers = pathed(doc), places: Box[] = [], faults: string[] = [], cautions: ('cut' | 'busy')[] = [], changed: { key: string; layer: Layer }[] = [], pushes: { from: number; by: number; own: Layer }[] = [], tops = new Map([...layers.values()].map((layer) => [layer, layer.top]));
  for (const pair of pairs) {
    const found = [...layers].find(([key]) => key.slice(key.indexOf(' ') + 1) === pair.path), value = shareOf(row, pair.take);
    if (!found) { faults.push(`“${pair.path}” is not there in this size`); continue; }
    const [key, layer] = found, called = `“${layer.name}”`;
    if (!value) {
      // An empty cell means that there is no such thing: its words go, and never the pattern's stay.
      if (pair.kind === 'words') { places.push(drawnBox(layer)); layer.hidden = true; } else faults.push(`${called} stays as in the pattern: the cell for it is empty`);
      continue;
    }
    const before = drawnBox(layer);
    try {
      if (pair.kind === 'words') {
        if (inLine(layer.text ?? '') === inLine(value)) continue;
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
        const name = photoOf(tools.names, value);
        if (!name) throw new Error(`there is no photo “${value}”`);
        layer.setPicture(await photoFor(tools, layer, await photoNamed(name), (isKnown) => { cautions.push(isKnown ? 'cut' : 'busy'); }), { turnIntoPicture: true });
      } else {
        const color = `#${value.replace('#', '').toLowerCase()}`;
        if (layer.kind === 'picture' || layer.kind === 'smart object') { const { left, top } = layer; layer.setPicture({ ...recolor(layer.picture() as Parameters<typeof recolor>[0], color), left, top }, { turnIntoPicture: true }); }
        else layer.setColor(color, { from: 'all' });
      }
    } catch (error) { faults.push(`${called}: ${error instanceof Error ? error.message : String(error)}`); }
    places.push(before, drawnBox(layer));
    changed.push({ key, layer });
  }
  // All that stood below a text with a new line goes down with it, once everything else has its place.
  for (const { layer } of pushes.length ? placedIn(doc.all()).filter((one) => !isGround(one, doc.width, doc.height)) : []) {
    const by = Math.max(0, ...pushes.filter((push) => push.own !== layer && tops.get(layer)! >= push.from).map((push) => push.by));
    if (by > 0) { places.push(drawnBox(layer)); layer.move({ byY: by }); places.push(drawnBox(layer)); }
  }
  if (!places.length) return { cautions, doc, picture: pattern.base, places, faults };
  // Letters are compared with the list, places with the pattern.
  for (const { key, layer } of changed) {
    const pair = pairs.find(({ path }) => path === key.slice(key.indexOf(' ') + 1))!, value = shareOf(row, pair.take);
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
  if (faults.length) return { cautions, doc, picture: pattern.base, places, faults };
  const area = around(places), can = near(doc.drawables(), doc.inside, area), cannot = whatCannotBeDrawn(can);
  if (cannot.length) { faults.push(`its finished picture cannot be drawn here: ${cannot.slice(0, 3).join('; ')}`); return { cautions, doc, picture: pattern.base, places, faults }; }
  return { cautions, doc, picture: patched(pattern.base, can, places), places, faults };
}

/** Everything else is code: `variants('card.psd', 'products.csv')`. */
export async function variants(tools: VariantTools, pattern: string, list: string | readonly ListRow[], { as = ['psd', 'jpg'], folder = 'variants', name, only, put, sizes = [] }: VariantsHow = {}): Promise<Made> {
  const kinds = as.map((one) => one.replace('.', '').toLowerCase()), odd = kinds.find((one) => !['psd', 'jpg', 'png', 'webp', 'tif'].includes(one));
  if (odd) throw new Error(`as takes 'psd', 'jpg', 'png', 'webp' or 'tif', not '${odd}'.`);
  const { columns, rows: all } = await readRows(tools, list), rows = only === undefined ? all : all.slice(0, Math.max(1, only)), first = await tools.openFile(pattern), { pairs, unused } = pairsFor(first, tools.names, columns, all, put);
  if (!pairs.length) throw new Error(`No column of the list belongs to a layer by its name or its words. Say which: variants(pattern, list, {put: {'layer': 'column'}}). Columns: ${quoted(columns)}. Layers: ${quoted(placedIn(first.all()).map(({ layer }) => layer.path))}.`);
  const formats = sizes.length ? sizes.map((size) => { const [, width, height] = /^\s*(\d{2,5})\s*[x×]\s*(\d{2,5})\s*$/iu.exec(String(size)) ?? []; if (!width || !height) throw new Error(`sizes are written like '1080x1350', not '${String(size)}'.`); return { width: Number(width), height: Number(height) }; }) : [{ width: first.width, height: first.height }];
  // A second line needs its room when the design is laid out: how long each text gets is seen before.
  const more = new Map<string, number>();
  if (sizes.length) for (const { kind, layer, path, take } of pairs) if (kind === 'words') {
    const longest = [...new Set(all.map((row) => shareOf(row, take)))].filter((value) => !value.includes('\n')).sort((a, b) => b.length - a.length).slice(0, 3), trial = pathed(first.again()), key = keyOf(first, layer);
    if (Math.max(0, ...longest.map((value) => trial.get(key)!.setText(value).width)) > layer.width * 1.16 && !layer.isBoxOfWords && !roomOf(placedIn(first.all()).find((one) => one.layer === layer)!, placedIn(first.all()), first.width, first.height).plate) more.set(path, layer.fontSize! * 1.2);
  }
  const patterns = formats.map(({ height, width }) => { const size = `${width.toString()}x${height.toString()}`, isSame = width === first.width && height === first.height; return patternOf(isSame ? first : laidAnew(first.again(), width, height, { filling, isFrame, more }), size, !isSame, pairs); });
  const unique = columns.find((column) => new Set(all.map((row) => row[column]?.trim())).size === all.length && all.every((row) => row[column]?.trim()) && kindOf(tools.names, all.map((row) => row[column] ?? '')) === 'words');
  const nameOf = (row: ListRow, at: number): string => safe(typeof name === 'function' ? String(name(row, at + 1)) : name && columns.includes(name) ? row[name] ?? '' : name ? name.replaceAll(/\{([^}]+)\}/gu, (whole, column: string) => row[columns.find((one) => plain(one) === plain(column)) ?? ''] ?? (column === 'number' ? (at + 1).toString() : whole)) : unique ? row[unique] ?? '' : (at + 1).toString().padStart(2, '0')) || (at + 1).toString().padStart(2, '0');
  const cutOff: string[] = [], busy: string[] = [], made: Variant[] = [], wrong: { name: string; why: string }[] = [], taken = new Set<string>();
  let photo: { name: string; picture: Promise<Picture> } | null = null;
  const photoNamed = (wanted: string): Promise<Picture> => { if (photo?.name !== wanted) photo = { name: wanted, picture: tools.readPicture(wanted) }; return photo.picture; };
  for (const [at, row] of rows.entries()) for (const one of patterns) {
    let own = `${nameOf(row, at)}${patterns.length > 1 ? `-${one.size}` : ''}`;
    for (let n = 2, plainName = own; taken.has(nameKey(own)); n += 1) own = `${plainName}-${n.toString()}`;
    taken.add(nameKey(own));
    const { cautions, doc, faults, picture: drawn, places } = await makeOne(tools, one, pairs, row, photoNamed), where = `${folder ? `${folder}/` : ''}${own}`;
    // Among other sizes a cut-out of one looks like a picture that lacks something.
    const differs = patterns.length === 1 ? places : [{ left: 0, top: 0, right: drawn.width, bottom: drawn.height }], picture = rememberVariant({ ...drawn }, pattern, differs), shown = rememberVariant(doc.outside(picture), pattern, differs);
    // What is known to be wrong is named and not handed over as if it were done.
    if (faults.length) wrong.push({ name: own, why: faults.join('; ') });
    else for (const kind of kinds) { if (kind === 'psd') doc.saveCopy(`${where}${/\.psb$/iu.test(pattern) ? '.psb' : '.psd'}`, picture); else tools.savePicture(shown, `${where}.${kind}`, kind === 'jpg' ? { quality: 92 } : undefined); }
    await tools.makeRoom?.();
    if (!faults.length) { if (cautions.includes('cut')) cutOff.push(own); else if (cautions.includes('busy')) busy.push(own); }
    const small = resize(shown, { width: 900, height: 900, fit: 'inside' }), by = small.width / picture.width;
    made.push({ name: own, row, size: one.size, faults, picture: small.width < picture.width ? small : picture, places: places.map((place) => ({ left: place.left * by, top: place.top * by, right: place.right * by, bottom: place.bottom * by })) });
  }
  const layerWords = pairs.map(({ kind, layer, take }) => `“${layer.name}” ← ${typeof take === 'string' ? `“${take}”` : 'your own words'}${kind === 'words' ? '' : ` (${kind})`}`).join(', '), done = made.length - wrong.length, notes = [...new Set(patterns.flatMap((one) => one.notes))];
  const said = [`${done.toString()} of ${made.length.toString()} variants are done (${rows.length.toString()} rows${patterns.length > 1 ? ` in ${patterns.length.toString()} sizes` : ''}).`, wrong.length ? `Not made: ${wrong.map((one) => `${one.name} (${one.why})`).join('; ')}.` : '', cutOff.length ? `The frame cuts a part of the thing off on ${cutOff.join(', ')}.` : '', busy.length ? `On a busy ground it cannot be told by code whether the frame cuts something off, so look at the photos of ${busy.join(', ')}.` : '', ...notes].filter(Boolean).join(' ');
  return { variants: made, put: `${layerWords}${unused.length ? `. Not used: ${quoted(unused)}` : ''}`, said, wrong };
}
