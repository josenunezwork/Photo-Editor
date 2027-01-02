/** A layered pattern with other words, photos and colors in it: what changed is drawn anew, all else stays, and what went wrong is named. */
import { drawLayers, whatCannotBeDrawn, type Drawable } from './draw';
import { quoted } from './folder';
import { patched, paintedBox, unlike } from './finished';
import { isFrame, photoFor, photosFor, type Caution } from './intoPlace';
import type { Doc, Layer } from './kit';
import { blankPicture, type Box, type Picture } from './pictures';
import { recolor } from './recolor';
import { besideIn } from './relay';
import { photoInto, withContents } from './smartObject';
import { holds, isGround, marginOf, meets, placedIn, roomOf, roughestUnder, roughUnder, type Placed, type Room } from './room';
import { shadowOfNew, shadowsIn, type ShadowWay } from './thingShadow';

export type ListRow = Readonly<Record<string, string>>;
export type Take = string | ((row: ListRow) => string | number | null);
export type Kind = 'photo' | 'color' | 'words' | 'hide' | 'show';
export interface Pair { readonly layer: Layer; /** Its place and path: two layers can have one name. */ readonly key: string; readonly take: Take; readonly kind: Kind }

export const HEX = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/iu;
export const hexOf = (cell: string): string => { const own = cell.trim().replace('#', '').toLowerCase(); return `#${own.length === 3 ? [...own].map((one) => one + one).join('') : own}`; };
export const inLine = (text: string): string => text.replaceAll(/\s+/gu, ' ').trim();
/** Null: this row says nothing of it, which is not the same as an empty cell. */
export const shareOf = (row: ListRow, take: Take): string | null => { const own = typeof take === 'string' ? row[take] : take(row); return (own as unknown) === undefined || own === null ? null : String(own).trim(); };

const isPhoto = ({ kind }: Layer): boolean => kind === 'picture' || kind === 'smart object';
/** Pixels where both are painted. */
function covered(one: Layer, other: Layer): number {
  const a = one.picture(), b = other.picture(), left = Math.max(a.left, b.left), right = Math.min(a.left + a.width, b.left + b.width), top = Math.max(a.top, b.top), bottom = Math.min(a.top + a.height, b.top + b.height);
  let both = 0;
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) if (a.data[((y - a.top) * a.width + x - a.left) * 4 + 3]! > 100 && b.data[((y - b.top) * b.width + x - b.left) * 4 + 3]! > 100) both += 1;
  return both;
}

/** Below this contrast words are hard to tell from what lies under them. */
export const HARD_TO_TELL = 2;
/** The contrast of words to what is seen around them, from 1 to 21. */
export function standsOut(picture: Picture, layer: Layer): number {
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
export interface Pattern { readonly size: string; readonly doc: Doc; /** Null: it cannot be drawn here, and nobody asked for a picture of it. */ readonly base: Picture | null; readonly rooms: ReadonlyMap<string, Room>; readonly notes: readonly string[]; /** Pairs of layers that lie on each other in the pattern itself. */ readonly meet: ReadonlyMap<string, number>; /** By the keys of their things. */ readonly shadows: ReturnType<typeof shadowsIn> }
export const pathed = (doc: Doc): Map<string, Layer> => new Map(doc.all().map((layer, at) => [`${at.toString()} ${layer.path}`, layer]));
export function keyOf(doc: Doc, layer: Layer): string { return [...pathed(doc)].find(([, one]) => one.record === layer.record)![0]; }

const breaksIn = (text: string | null): number => (text ?? '').split('\n').length - 1;
/** It, or of a group every layer in it. */
const insideOf = (layer: Layer): Layer[] => (layer.inside ? layer.inside.flatMap(insideOf) : [layer]);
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

/** `isOldFine`: only the layered file is wanted, and Photoshop will draw what cannot be drawn here. `lookedLike`: the file before hidden layers were switched on in it. */
export interface PatternHow { readonly isOldFine?: boolean; readonly lookedLike?: Doc }
/** How far a thing that stands free may reach to its left and right: up to its neighbors and the margin of the design. */
function freeAround(placed: readonly Placed[], layer: Layer, { height, width }: Doc): { readonly left: number; readonly right: number } {
  const margin = marginOf(placed, width, height), free = { left: Math.min(layer.left, margin), right: Math.max(layer.right, width - margin) }, gap = Math.max(6, margin * 0.5);
  for (const { box, layer: other } of placed) if (other !== layer && !isGround({ box, layer: other }, width, height) && box.top < layer.bottom && box.bottom > layer.top && !holds(box, layer, 2)) {
    if (box.left >= layer.right) free.right = Math.min(free.right, Math.max(layer.right, box.left - gap)); else if (box.right <= layer.left) free.left = Math.max(free.left, Math.min(layer.left, box.right + gap));
  }
  // What it lies on, a card or a plate, holds it, too.
  for (const { box, layer: other } of placed) if (other !== layer && holds(box, layer, 2) && !isGround({ box, layer: other }, width, height)) { free.left = Math.max(free.left, box.left); free.right = Math.min(free.right, box.right); }
  return free;
}
/** Where a new place would cut through the shadow or glow of a layer, all of it is drawn anew: the old half and the new one need not meet. */
function withWholeShadows(doc: Doc, places: readonly Box[]): Box[] {
  return placedIn(doc.all()).filter((one) => !isGround(one, doc.width, doc.height)).flatMap(({ box, layer }) => { const all = drawnBox(layer); return holds(box, all, 0) || !places.some((place) => meets(place, all) && !holds(place, all, 0)) ? [] : [all]; });
}
const undrawable = (doc: Doc): string[] => (doc.file.depth === 8 && doc.file.mode === 3 ? whatCannotBeDrawn(doc.drawables()) : ['its colors are not 8-bit RGB']);
export function patternOf(doc: Doc, size: string, isLaidAnew: boolean, pairs: readonly Pair[], { isOldFine = false, lookedLike = doc }: PatternHow = {}): Pattern {
  const notes: string[] = [], cannot = undrawable(lookedLike);
  let base: Picture | null;
  if (cannot.length) {
    const stored = isLaidAnew ? null : lookedLike.stored();
    if (!stored && !isOldFine) throw new Error(`The pattern${isLaidAnew ? ` in ${size}` : ''} cannot be drawn here: ${cannot.slice(0, 4).join('; ')}.`);
    base = stored;
  } else {
    const drawn = drawLayers(blankPicture(doc.width, doc.height), lookedLike.drawables());
    const stored = isLaidAnew ? null : lookedLike.stored(), off = stored && unlike(stored, drawn);
    if (off && off.share > 0.002) {
      const under = placedIn(doc.all()).filter((one) => !isGround(one, doc.width, doc.height) && off.boxes.some((box) => meets(box, one.box))).map(({ layer }) => `“${layer.name}”`).slice(0, 4);
      notes.push(`Drawn here, the pattern itself looks a little unlike the finished picture in its file${under.length ? `, at ${under.join(', ')}` : ''}: compare one result with it in Photoshop.`);
    }
    base = !stored || (off && off.share > 0.002) ? drawn : stored;
  }
  // A shadow is no neighbor: words may stand where it fades.
  const shadows = shadowsIn(pathed(doc)), soft = new Set([...shadows.values()].map(({ key }) => key)), placed = placedIn(doc.all()).filter(({ layer }) => !soft.size || !soft.has(keyOf(doc, layer))), rooms = new Map<string, Room>(), meet = new Map<string, number>(), changing = new Set(pairs.map(({ key }) => key));
  for (const one of placed) if (changing.has(keyOf(doc, one.layer))) {
    if (one.layer.kind === 'text') rooms.set(keyOf(doc, one.layer), roomOf(one, placed, doc.width, doc.height));
    for (const other of placed) if (other !== one && !isGround(other, doc.width, doc.height) && meets(one.box, other.box)) meet.set(`${keyOf(doc, one.layer)}|${keyOf(doc, other.layer)}`, covered(one.layer, other.layer));
  }
  return { size, doc, base, rooms, notes, meet, shadows };
}
/** Under this many pixels letters are only gray lines; under the other they are hard to read. */
export const UNREADABLE = 6, HARD_TO_READ = 10;
/** What is wrong with a design that was laid out anew, before any variant is made of it: letters nobody can read, layers that lie on each other and did not before, and words that left their calm place on a photo. */
export function lookOver(from: Doc, made: Doc): { readonly why: string | null; readonly notes: string[] } {
  // A soft shadow may end at the edge, and words may lie where it fades.
  const soft = new Set([...shadowsIn(pathed(from)).values()].map(({ key }) => key));
  const [before, after] = [from, made].map((doc) => { const placed = new Map(placedIn(doc.all()).map((one) => [keyOf(doc, one.layer), one])); return { doc, placed, front: [...placed].filter(([key, one]) => !isGround(one, doc.width, doc.height) && !soft.has(key)) }; }) as [{ doc: Doc; placed: Map<string, Placed>; front: [string, Placed][] }, { doc: Doc; placed: Map<string, Placed>; front: [string, Placed][] }];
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

/** What is done and still worth a look, and where. */
export interface Doubt { readonly caution: Caution; readonly layer: string; readonly photo?: string }
export interface Outcome { readonly cautions: Caution[]; readonly doubts: Doubt[]; /** Layers left out because their cell is empty. */ readonly empty: string[]; readonly doc: Doc; /** Null when it could not be drawn, and need not be. */ readonly picture: Picture | null; readonly places: Box[]; readonly faults: string[]; /** Every layer that is another one now, by its key. */ readonly touched: ReadonlySet<string> }
export async function makeOne(names: readonly string[], pattern: Pattern, pairs: readonly Pair[], row: ListRow, photoNamed: (name: string) => Promise<Picture>, { isOldFine = false }: PatternHow = {}): Promise<Outcome> {
  const { doc: from } = pattern, doc = from.again(), layers = pathed(doc), touched = new Set<string>(), places: Box[] = [], faults: string[] = [], doubts: Doubt[] = [], order = (layer: Layer): number => [...layers.values()].indexOf(layer), cautions: Caution[] = [], empty: string[] = [], changed: { key: string; layer: Layer }[] = [], pushes: { from: number; by: number; own: Layer }[] = [], tops = new Map([...layers.values()].map((layer) => [layer, layer.top]));
  /** The shadow under it, unless the row itself says what that is. */
  const castOf = (thing: string): { readonly key: string; readonly layer: Layer; readonly way: ShadowWay } | null => { const own = pattern.shadows.get(thing), layer = own && layers.get(own.key); return own && layer && !pairs.some(({ key }) => key === own.key) ? { key: own.key, layer, way: own.way } : null; }, thingOver = new Map([...pattern.shadows].map(([thing, { key }]) => [layers.get(key), layers.get(thing)!]));
  const beside = besideIn(from);
  let isOld = false;
  for (const pair of pairs) {
    const { key } = pair, layer = layers.get(key), value = shareOf(row, pair.take);
    if (!layer) { faults.push(`“${pair.layer.name}” is not there in this size`); continue; }
    if (value === null) continue;
    const called = `“${layer.name}”`, isOut = pair.kind === 'hide';
    if (isOut || pair.kind === 'show') {
      places.push(...insideOf(layer).filter(({ width }) => width > 0).map(drawnBox)); touched.add(key);
      // Without the thing its shadow would lie there by itself.
      const cast = isOut ? castOf(key) : null;
      if (cast) { places.push(drawnBox(cast.layer)); cast.layer.hidden = true; touched.add(cast.key); }
      if (isOut) { layer.hidden = true; empty.push(layer.name); }
      continue;
    }
    if (!value) {
      // An empty cell means that there is no such thing: its words go, and the button under them; never the pattern's stay.
      if (pair.kind === 'words') {
        const plate = pattern.rooms.get(key)?.plate, under = plate && layers.get(keyOf(from, plate.layer)), alone = plate && ![...layers].some(([other, one]) => other !== key && one !== under && !one.inside && one.shown && one.width > 0 && holds(plate.box, one));
        for (const one of [layer, ...(under && alone && (plate.box.right - plate.box.left) * (plate.box.bottom - plate.box.top) < doc.width * doc.height * 0.15 ? [under] : [])]) { places.push(drawnBox(one)); one.hidden = true; touched.add([...layers].find(([, other]) => other === one)![0]); }
        empty.push(layer.name);
      } else faults.push(`${called} stays as in the pattern: the cell for it is empty`);
      continue;
    }
    const before = drawnBox(layer);
    try {
      if (pair.kind === 'words') {
        if ((layer.text ?? '').trim() === value) continue;
        const isBeside = beside?.words.includes([...layers.keys()].indexOf(key)) === true && !pattern.rooms.get(key)!.plate, { gives, inside, plate } = isBeside ? { gives: Infinity, inside: beside.column, plate: null } : pattern.rooms.get(key)!, end = layer.bottom, middle = { x: (layer.left + layer.right) / 2, y: (layer.top + layer.bottom) / 2 }, high = layer.height, breaks = breaksIn(layer.text), isCentered = plate && Math.abs(middle.x - (plate.box.left + plate.box.right) / 2) < (plate.box.right - plate.box.left) * 0.03;
        layer.setText(value, { inside, ...(isBeside ? { lines: 3 } : {}) });
        if (layer.whyOld && isOldFine && !layer.hasNoRoom) { isOld = true; touched.add(key); continue; }
        if (layer.whyOld) throw new Error(layer.whyOld);
        if (isCentered) layer.move({ centerX: (plate.box.left + plate.box.right) / 2 });
        // More lines keep the middle of a plate; elsewhere they go down, and up where there is no more room below.
        if (layer.height > high * 1.5 && plate) layer.move({ centerY: Math.max(plate.box.top, middle.y) });
        else {
          // By its lines, not by its ink: “the winter edition” ends higher than “Speckled mug”, and what follows keeps its distance.
          const grown = layer.height > high * 1.5 ? Math.min(gives, Math.max(layer.bottom - end, (breaksIn(layer.text) - breaks) * layer.lineStep)) : 0;
          if (!isBeside && layer.bottom > inside.bottom - gives + grown + 1) layer.move({ bottom: Math.max(inside.bottom - gives + grown, inside.top + layer.height) });
          if (grown > 0) pushes.push({ from: end - 2, by: grown, own: layer });
        }
      } else if (pair.kind === 'photo') {
        const [name, ...more] = photosFor(names, value);
        if (!name) throw new Error(`there is no photo “${value}”`);
        if (more.length) throw new Error(`“${value}” can be ${quoted([name, ...more])}: write the folder, too`);
        const photo = await photoNamed(name), tell = (caution: Caution): void => { cautions.push(caution); doubts.push({ caution, layer: layer.name, photo: name }); };
        const cast = castOf(key), shape = cast && layer.picture(), laid = layer.kind === 'smart object' ? null : photoFor(layer, photo, tell, freeAround(placedIn(doc.all()), layer, doc), beside !== undefined && [...layers.keys()].indexOf(key) === beside.product);
        if (laid) layer.setPicture(laid); else await photoInto(layer, photo, name, tell);
        // Another thing has another foot; a frame that was filled anew is the shape it was, and one in which a thing without ground stands is not.
        if (cast && !(isFrame(shape!) && isFrame(laid ?? layer.picture()))) { places.push(drawnBox(cast.layer)); cast.layer.setPicture(shadowOfNew(laid ?? { ...layer.picture(), cutOff: (photo as { readonly cutOff?: readonly string[] }).cutOff ?? [] }, cast.way)); places.push(drawnBox(cast.layer)); touched.add(cast.key); }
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
      const why = (error instanceof Error ? error.message : String(error)).replace(/\.$/u, ''), same = faults.findIndex((fault) => fault.endsWith(`: ${why}`));
      if (same >= 0) faults[same] = `${called}, ${faults[same]!}`; else faults.push(`${called}: ${why}`);
      continue;
    }
    places.push(before, drawnBox(layer));
    changed.push({ key, layer });
    touched.add(key);
  }
  // All that stood below a text with a new line goes down with it, once everything else has its place.
  const pushed = pushes.length ? pathed(doc) : null;
  for (const { layer } of pushed ? placedIn(doc.all()).filter((one) => !isGround(one, doc.width, doc.height)) : []) {
    const by = Math.max(0, ...pushes.filter((push) => push.own !== layer && tops.get(thingOver.get(layer) ?? layer)! >= push.from).map((push) => push.by));
    if (by > 0) { places.push(drawnBox(layer)); layer.move({ byY: by }); places.push(drawnBox(layer)); touched.add([...pushed!].find(([, one]) => one.record === layer.record)![0]); }
  }
  if (beside) {
    const now = pathed(doc), keys = [...now.keys()], words = beside.words.map((at) => keys[at]!).filter((key) => { const layer = now.get(key)!; return layer.shown && layer.width > 0; }), boxes = words.map((key) => now.get(key)!), by = boxes.length ? Math.round(beside.middle - (Math.min(...boxes.map(({ top }) => top)) + Math.max(...boxes.map(({ bottom }) => bottom))) / 2) : 0;
    if (by) for (const key of words) { const layer = now.get(key)!; places.push(drawnBox(layer)); layer.move({ byY: by }); places.push(drawnBox(layer)); touched.add(key); }
  }
  const out = { cautions, doubts, empty, doc, places, faults, touched };
  if (!places.length) return { ...out, picture: isOld ? null : pattern.base };
  // Letters are compared with the list, places with the pattern.
  for (const { key, layer } of changed) {
    const pair = pairs.find((one) => one.key === key)!, value = shareOf(row, pair.take) ?? '';
    if (pair.kind === 'words' && !layer.whyOld && inLine(layer.text ?? '') !== inLine(value)) faults.push(`“${layer.name}” says “${layer.text ?? ''}” and not “${value}”`);
    if (pair.kind === 'words' && !holds({ left: 0, top: 0, right: doc.width, bottom: doc.height }, layer)) faults.push(`“${layer.name}” runs over the edge`);
    const lies = pattern.rooms.get(key)?.plate, plate = lies && layers.get(keyOf(pattern.doc, lies.layer));
    if (plate && !holds(plate, layer, 2)) faults.push(`“${layer.name}” runs over “${plate.name}”`);
    for (const [other, one] of layers) {
      if (one === layer || thingOver.has(one) || one.inside || !one.shown || one.width === 0 || one.kind === 'adjustment' || isGround({ layer: one, box: one }, doc.width, doc.height) || !meets(layer, one)) continue;
      const both = covered(layer, one), was = pattern.meet.get(`${key}|${other}`) ?? 0, own = layer.width * layer.height;
      if (!was && both > Math.max(12, own * 0.002) && one !== plate) faults.push(`“${layer.name}” lies on “${one.name}”`);
    }
  }
  if (faults.length || isOld || !pattern.base) return { ...out, picture: isOld ? null : pattern.base };
  places.push(...withWholeShadows(doc, places));
  const area = around(places), can = near(doc.drawables(), doc.inside, area), cannot = whatCannotBeDrawn(can);
  if (cannot.length && isOldFine) return { ...out, picture: null };
  if (cannot.length) { faults.push(`its finished picture cannot be drawn here: ${cannot.slice(0, 3).join('; ')}`); return { ...out, picture: pattern.base }; }
  const picture = patched(pattern.base, can, places);
  for (const [key, layer] of layers) if (layer.kind === 'text' && layer.shown && places.some((place) => meets(place, layer))) {
    const before = pathed(from).get(key), now = standsOut(picture, layer);
    if (before && now < HARD_TO_TELL && now < standsOut(pattern.base, before) * 0.75) { cautions.push('pale'); doubts.push({ caution: 'pale', layer: layer.name }); break; }
  }
  // Words that lay on a calm part of a photo can lie on the thing itself in another one.
  for (const { key, layer: photo } of changed) if (isPhoto(photo)) for (const [other, words] of layers) {
    const before = pathed(from).get(other), old = pathed(from).get(key)!;
    if (words.kind !== 'text' || !words.shown || !before || !holds(photo, words, 2) || [...layers.values()].some((plate) => plate !== photo && plate !== words && !plate.inside && plate.shown && plate.kind !== 'text' && plate.kind !== 'adjustment' && holds(plate, words, 2) && order(plate) < order(photo) && order(plate) > order(words))) continue;
    if (roughestUnder({ layer: photo, box: photo }, words) > Math.max(0.07, roughestUnder({ layer: old, box: old }, before) * 2)) doubts.push({ caution: 'restless', layer: words.name });
  }
  return { ...out, picture };
}
