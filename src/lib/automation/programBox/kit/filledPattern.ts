/** A layered pattern with other words, photos and colors in it: what changed is drawn anew, all else stays, and what went wrong is named. */
import { drawLayers, whatCannotBeDrawn, type Drawable } from './draw';
import { quoted } from './folder';
import { patched, paintedBox, unlike } from './finished';
import { photoFor, photosFor, type Caution } from './intoPlace';
import type { Doc, Layer } from './kit';
import { blankPicture, type Box, type Picture } from './pictures';
import { recolor } from './recolor';
import { photoInto, withContents } from './smartObject';
import { holds, isGround, meets, placedIn, roomOf, roughUnder, type Placed, type Room } from './room';

export type ListRow = Readonly<Record<string, string>>;
export type Take = string | ((row: ListRow) => string | number | null);
export type Kind = 'photo' | 'color' | 'words';
export interface Pair { readonly layer: Layer; /** Its place and path: two layers can have one name. */ readonly key: string; readonly take: Take; readonly kind: Kind }

export const HEX = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu;
export const hexOf = (cell: string): string => { const own = cell.trim().replace('#', '').toLowerCase(); return `#${own.length === 3 ? [...own].map((one) => one + one).join('') : own}`; };
export const inLine = (text: string): string => text.replaceAll(/\s+/gu, ' ').trim();
/** Null: this row says nothing of it, which is not the same as an empty cell. */
export const shareOf = (row: ListRow, take: Take): string | null => { const own = typeof take === 'string' ? row[take] : take(row); return (own as unknown) === undefined || own === null ? null : String(own).trim(); };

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
export interface Pattern { readonly size: string; readonly doc: Doc; readonly base: Picture; readonly rooms: ReadonlyMap<string, Room>; readonly notes: readonly string[]; /** Pairs of layers that lie on each other in the pattern itself. */ readonly meet: ReadonlyMap<string, number> }
export const pathed = (doc: Doc): Map<string, Layer> => new Map(doc.all().map((layer, at) => [`${at.toString()} ${layer.path}`, layer]));
export function keyOf(doc: Doc, layer: Layer): string { return [...pathed(doc)].find(([, one]) => one.record === layer.record)![0]; }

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

export function patternOf(doc: Doc, size: string, isLaidAnew: boolean, pairs: readonly Pair[]): Pattern {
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
export function lookOver(from: Doc, made: Doc): { readonly why: string | null; readonly notes: string[] } {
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

export interface Outcome { readonly cautions: Caution[]; /** Layers left out because their cell is empty. */ readonly empty: string[]; readonly doc: Doc; readonly picture: Picture; readonly places: Box[]; readonly faults: string[] }
export async function makeOne(names: readonly string[], pattern: Pattern, pairs: readonly Pair[], row: ListRow, photoNamed: (name: string) => Promise<Picture>): Promise<Outcome> {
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
        const [name, ...more] = photosFor(names, value);
        if (!name) throw new Error(`there is no photo “${value}”`);
        if (more.length) throw new Error(`“${value}” can be ${quoted([name, ...more])}: write the folder, too`);
        const photo = await photoNamed(name), tell = (caution: Caution): void => { cautions.push(caution); };
        if (layer.kind === 'smart object') await photoInto(layer, photo, name, tell); else layer.setPicture(photoFor(layer, photo, tell));
      } else {
        if (!HEX.test(value)) throw new Error(`“${value}” is no color: write it like #2f6b46`);
        const color = hexOf(value), over = layer.effects?.solidFill?.[0];
        const inColor = (picture: Picture): Picture => ({ ...recolor(picture as Parameters<typeof recolor>[0], color), left: picture.left, top: picture.top });
        if (layer.kind === 'picture') layer.setPicture(inColor(layer.picture()));
        else if (layer.kind === 'smart object') await withContents(layer, `${layer.name}.png`, (old) => { if (!old) throw new Error('its contents cannot be opened here to color them'); return inColor(old); });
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
