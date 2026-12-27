import { createAspectFitPreprocess } from '@/lib/automation/spatial/localSegmentation';
import { srgb8ToLabInto } from '@/lib/marketplace/color';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';
import { refineSubjectCutout } from './subjectCutoutRefinement';
import type { PersonGarmentRegion } from './personRecolorWords';

/**
 * The pieces of a person that take a new color on their own: one garment, or the hair. The people model that comes with
 * the app names every cell of a 256-cell square (background, hair, body, face, clothes, other things worn). Looking again
 * at a tight crop of the person is what makes sleeves, straps and hands come out right; the photo's own edges then
 * place the border between cloth and skin (Refine Edge).
 */

export interface PeoplePhoto { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
/** A crop of the photo with the model's answer for it: 256 × 256 cells of six scores. */
export interface PeopleCrop extends Box { readonly scores: Float32Array }
/** `several`: another person is about as large, so words alone do not say who is meant. */
export interface PersonView { readonly crop: PeopleCrop; readonly several: boolean; readonly point: PiecePoint | null }
export interface PiecePoint { readonly x: number; readonly y: number }
export type PersonWish = 'hair' | PersonGarmentRegion | 'pointed';
/** Photo-sized coverage, 0..255: what takes the color, and the skin and hair that never may. */
export interface PersonPieces { readonly piece: Uint8Array | null; readonly keepOut: Uint8Array }

const SIDE = 256, CLASSES = 6;
const HAIR = 1, BODY = 2, FACE = 3, CLOTHES = 4, WORN = 5;
/** Longest edge the border is read at; above it a border is as sharp as the photo's own focus. */
const WORK_EDGE = 1600;

interface Cells { readonly width: number; readonly height: number; readonly share: readonly Float32Array[]; readonly kind: Uint8Array; readonly given?: Int32Array }

/** The model's scores as shares of 1 per class, without the bars around a photo that is not square. */
function readCells(crop: PeopleCrop): Cells {
  const fit = createAspectFitPreprocess(Math.max(1, Math.round(crop.width)), Math.max(1, Math.round(crop.height)));
  const width = fit.resizedWidth, height = fit.resizedHeight, size = width * height;
  const share = Array.from({ length: CLASSES }, () => new Float32Array(size)), kind = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const at = ((fit.padTop + Math.floor(i / width)) * SIDE + fit.padLeft + i % width) * CLASSES;
    let best = 0, sum = 0;
    for (let c = 1; c < CLASSES; c++) if (crop.scores[at + c]! > crop.scores[at + best]!) best = c;
    for (let c = 0; c < CLASSES; c++) sum += share[c]![i] = Math.exp(crop.scores[at + c]! - crop.scores[at + best]!);
    for (let c = 0; c < CLASSES; c++) share[c]![i]! /= sum;
    kind[i] = best;
  }
  return { width, height, share, kind };
}

/** The crop drawn into the model's square, averaged over the pixels of each cell. */
function drawCrop(photo: PeoplePhoto, box: Box): Uint8Array {
  const fit = createAspectFitPreprocess(Math.max(1, Math.round(box.width)), Math.max(1, Math.round(box.height)));
  const out = new Uint8Array(SIDE * SIDE * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  const small = resample(photo, box, fit.resizedWidth, fit.resizedHeight);
  for (let y = 0; y < fit.resizedHeight; y++) {
    out.set(small.subarray(y * fit.resizedWidth * 4, (y + 1) * fit.resizedWidth * 4), ((fit.padTop + y) * SIDE + fit.padLeft) * 4);
  }
  return out;
}

function resample(photo: PeoplePhoto, box: Box, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4), stepX = box.width / width, stepY = box.height / height;
  const taps = Math.max(1, Math.min(4, Math.round(Math.max(stepX, stepY))));
  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 4) {
    let r = 0, g = 0, b = 0;
    for (let v = 0; v < taps; v++) {
      const row = Math.min(photo.height - 1, Math.floor(box.y + (y + (v + 0.5) / taps) * stepY)) * photo.width;
      for (let u = 0; u < taps; u++) {
        const p = (row + Math.min(photo.width - 1, Math.floor(box.x + (x + (u + 0.5) / taps) * stepX))) * 4;
        r += photo.data[p]!; g += photo.data[p + 1]!; b += photo.data[p + 2]!;
      }
    }
    const n = taps * taps;
    out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n); out[o + 3] = 255;
  }
  return out;
}

/** `sure`: enough is certain to say it is a person; otherwise it is only a place worth a closer look. */
interface Person { readonly label: number; readonly cells: number; readonly box: Box; readonly sure: boolean }

/**
 * Connected figures that wear something. A person has a head the model is sure of above clothes it is sure of, or, cut
 * off at the neck, bare skin it is sure of beside them. A bag, a shoe, a candle or a dog gets some of these names too,
 * never surely (measured on 43 photos).
 */
function findPeople(crop: PeopleCrop, cells: Cells): { people: Person[]; labels: Int32Array } {
  const { width, height, kind, share } = cells;
  const { labels, components } = labelComponents(Uint8Array.from(kind, value => value ? 1 : 0), width, height, 8);
  const all = components.map(() => new Float64Array(CLASSES)), sure = components.map(() => new Float64Array(CLASSES)), row = components.map(() => new Float64Array(CLASSES));
  for (let i = 0; i < labels.length; i++) {
    const one = labels[i]! - 1, value = kind[i]!;
    if (one < 0) continue;
    all[one]![value]!++; row[one]![value]! += Math.floor(i / width);
    if (share[value]![i]! > 0.9) sure[one]![value]!++;
  }
  const sx = crop.width / width, sy = crop.height / height;
  const people = components.flatMap((part, index): Person[] => {
    const count = all[index]!, certain = sure[index]!, rows = row[index]!, clothes = count[CLOTHES]!;
    if (part.pixels < 12 || clothes === 0) return [];
    const head = count[HAIR]! + count[FACE]!, isDressed = certain[CLOTHES]! >= Math.max(6, clothes * 0.2);
    const hasHead = certain[HAIR]! + certain[FACE]! >= 8 && (rows[HAIR]! + rows[FACE]!) / head < rows[CLOTHES]! / clothes;
    const isBare = certain[BODY]! >= Math.max(20, count[BODY]! * 0.25, part.pixels * 0.03) && certain[CLOTHES]! >= clothes * 0.4;
    return [{ label: index + 1, cells: part.pixels, sure: isDressed && (hasHead || isBare),
      box: { x: crop.x + part.box.x * sx, y: crop.y + part.box.y * sy, width: part.box.width * sx, height: part.box.height * sy } }];
  }).sort((a, b) => Number(b.sure) - Number(a.sure) || b.cells - a.cells);
  return { people, labels };
}

const holds = (box: Box, at: PiecePoint, room: number): boolean => at.x >= box.x - room && at.y >= box.y - room
  && at.x < box.x + box.width + room && at.y < box.y + box.height + room;

function around(photo: PeoplePhoto, box: Box, room: number): Box {
  const x = Math.max(0, Math.floor(box.x - room)), y = Math.max(0, Math.floor(box.y - room));
  return { x, y, width: Math.min(photo.width, Math.ceil(box.x + box.width + room)) - x, height: Math.min(photo.height, Math.ceil(box.y + box.height + room)) - y };
}

/**
 * Looks for the person at `point` (the largest one without a point), then once or twice more at a tight crop of them.
 * Null when there is nobody: things that are not people keep today's Recolor.
 */
export async function lookAtPerson(
  photo: PeoplePhoto, point: PiecePoint | null, run: (rgba256: Uint8Array, signal: AbortSignal) => Promise<Float32Array>, signal: AbortSignal,
): Promise<PersonView | null> {
  const look = async (box: Box): Promise<PeopleCrop> => ({ ...box, scores: await run(drawCrop(photo, box), signal) });
  const whole = { x: 0, y: 0, width: photo.width, height: photo.height }, edge = Math.max(photo.width, photo.height);
  const wanted = (people: readonly Person[]): Person | undefined => point ? people.find(person => holds(person.box, point, edge * 0.02)) : people[0];
  let crop = await look(whole), several = false;
  // Someone small may show as a few cells of anything, or not at all: then the place of the click is looked at closer.
  for (let pass = 0; pass < 3; pass++) {
    if (signal.aborted) return null;
    const { people } = findPeople(crop, readCells(crop)), person = wanted(people);
    if (pass === 0) several = people.length > 1 && people[1]!.sure && people[1]!.cells > people[0]!.cells * 0.45;
    if (!person && !point) return null;
    const next = person ? around(photo, person.box, Math.max(person.box.width, person.box.height) * 0.14)
      : around(photo, { ...point!, width: 1, height: 1 }, edge * (pass === 0 ? 0.2 : 0.1));
    if (pass === 2 || next.width * next.height > crop.width * crop.height * 0.7) break;
    const closer = await look(next);
    // A closer look in which cloth fills everything knows less than the one before.
    if (person?.sure && !wanted(findPeople(closer, readCells(closer)).people)?.sure) break;
    crop = closer;
  }
  return !signal.aborted && wanted(findPeople(crop, readCells(crop)).people)?.sure ? { crop, several, point } : null;
}

/** Mean color (Lab) of the wanted cells in a 5 × 5 neighbourhood: a print or a check reads as one cloth. */
function clothColors(rgba: Uint8Array, wanted: Uint8Array, width: number, height: number, reach = 2): Float32Array {
  const lab = new Float64Array(3), own = new Float32Array(width * height * 3), out = new Float32Array(own.length);
  for (let i = 0; i < wanted.length; i++) { srgb8ToLabInto(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!, lab); own.set(lab, i * 3); }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let n = 0, l = 0, a = 0, b = 0;
    for (let v = Math.max(0, y - reach); v <= Math.min(height - 1, y + reach); v++) for (let u = Math.max(0, x - reach); u <= Math.min(width - 1, x + reach); u++) {
      const j = v * width + u;
      if (!wanted[j]) continue;
      n++; l += own[j * 3]!; a += own[j * 3 + 1]!; b += own[j * 3 + 2]!;
    }
    if (n) out.set([l / n, a / n, b / n], (y * width + x) * 3);
  }
  return out;
}

/** The cloth at `seed` among the clothes of one person: cells of about its color. Light and shade count little, black and white do. */
function sameCloth(colors: Float32Array, clothes: Uint8Array, seed: number, width: number): Uint8Array {
  let mean = [colors[seed * 3]!, colors[seed * 3 + 1]!, colors[seed * 3 + 2]!];
  let piece: Uint8Array = clothes, total = 0, taken = 0;
  for (let pass = 0; pass < 4; pass++) {
    const light = Math.hypot(mean[1]!, mean[2]!) > 14 ? 0.3 : 0.55, sum = [0, 0, 0];
    piece = new Uint8Array(clothes.length); total = 0; taken = 0;
    for (let i = 0; i < clothes.length; i++) {
      if (!clothes[i]) continue;
      total++;
      if (Math.hypot((colors[i * 3]! - mean[0]!) * light, colors[i * 3 + 1]! - mean[1]!, colors[i * 3 + 2]! - mean[2]!) > 17) continue;
      piece[i] = 1; taken++;
      for (let c = 0; c < 3; c++) sum[c]! += colors[i * 3 + c]!;
    }
    if (!taken) return clothes;
    mean = sum.map(value => value / taken);
  }
  // Nearly all of it is all of it; a few cells are a button or a fold, not a garment.
  if (taken > total * 0.82 || taken < Math.max(12, total * 0.04)) return clothes;
  // Each cell goes with most of its neighbours, so a fold does not stay behind and a seam does not come along.
  for (let pass = 0; pass < 3; pass++) {
    const smooth = new Uint8Array(piece.length);
    for (let i = 0; i < piece.length; i++) {
      if (!clothes[i]) continue;
      let yes = 0, all = 0;
      for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) {
        const j = i + v * width + u;
        if (j >= 0 && j < piece.length && clothes[j]) { all++; yes += piece[j]!; }
      }
      smooth[i] = yes * 2 > all ? 1 : 0;
    }
    piece = smooth;
  }
  return piece;
}

/**
 * A bent sleeve is now and then taken for an arm. Cells called body that touch the clothes, look like that cloth and not
 * like the person's face go back to the clothes; without a face to compare with, only what is plainly a dyed cloth.
 * The same goes for a little of the dyed cloth that was taken for background. More than a little is a wall of its color.
 */
function giveBackSleeves(cells: Cells, small: Uint8Array): Cells {
  const { width, height } = cells, kind = cells.kind.slice(), share = cells.share.map(one => one.slice());
  const colorsOf = (wanted: number): Float32Array => clothColors(small, Uint8Array.from(kind, value => value === wanted ? 1 : 0), width, height);
  const cloth = colorsOf(CLOTHES), colors = clothColors(small, new Uint8Array(kind.length).fill(1), width, height, 1), face = colorsOf(FACE), skin = [0, 0, 0], queue: number[] = [];
  let n = 0;
  for (let i = 0; i < kind.length; i++) {
    if (kind[i] === CLOTHES) queue.push(i);
    if (kind[i] === FACE) { n++; for (let c = 0; c < 3; c++) skin[c]! += face[i * 3 + c]!; }
  }
  const bare = n > 8 ? skin.map(value => value / n) : null, first = queue.length, missed: number[] = [];
  const off = (i: number, to: ArrayLike<number>, at: number): number => Math.hypot((colors[i * 3]! - to[at]!) * 0.3, colors[i * 3 + 1]! - to[at + 1]!, colors[i * 3 + 2]! - to[at + 2]!);
  // In a fold a dyed cloth is darker, against the light it is paler, but it stays of the same hue.
  const isShade = (i: number, of: number): boolean => {
    const a = colors[i * 3 + 1]!, b = colors[i * 3 + 2]!, u = cloth[of * 3 + 1]!, v = cloth[of * 3 + 2]!, mine = Math.hypot(a, b), its = Math.hypot(u, v);
    return its > 25 && mine > Math.max(20, its * 0.5) && (a * u + b * v) / (mine * its) > 0.94;
  };
  const from = Int32Array.from(kind, (_, i) => i);
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!, x = i % width, y = Math.floor(i / width);
    // Three cells away still touches: a dark fold lies between a sleeve and its jacket.
    for (let v = Math.max(0, y - 3); v <= Math.min(height - 1, y + 3); v++) for (let u = Math.max(0, x - 3); u <= Math.min(width - 1, x + 3); u++) {
      const j = v * width + u;
      if (kind[j] !== BODY && kind[j] !== WORN && kind[j] !== 0 || off(j, cloth, from[i]! * 3) > 11 && (kind[j] === BODY || !isShade(j, from[i]!))) continue;
      const dye = Math.hypot(colors[j * 3 + 1]!, colors[j * 3 + 2]!);
      // What the model called an arm must look unlike the face; what it called nothing only more like the cloth.
      if (bare && off(j, bare, 0) < (kind[j] === BODY ? 22 : Math.min(22, off(j, cloth, from[i]! * 3))) || dye < (kind[j] === BODY && !bare ? 45 : 20)) continue;
      if (kind[j] === 0) missed.push(j);
      kind[j] = CLOTHES; from[j] = from[i]!; queue.push(j);
    }
  }
  if (missed.length > first * 0.2) for (const j of missed) kind[j] = 0;
  for (let i = 0; i < kind.length; i++) if (kind[i] === CLOTHES && cells.kind[i] !== CLOTHES) for (let c = 0; c < CLASSES; c++) share[c]![i] = c === CLOTHES ? 1 : 0;
  return { ...cells, kind, share, given: Int32Array.from(from, (cell, i) => cell === i ? -1 : cell) };
}

/** Shoes have no name in the model, it calls them body. On someone standing, the lowest cells that do not look like the leg above are worn. */
function nameShoes(cells: Cells, small: Uint8Array, box: { top: number; bottom: number; left: number; right: number }): void {
  const { width, height, kind, share } = cells, tall = box.bottom - box.top;
  if (tall < (box.right - box.left) * 1.6) return;
  const colors = clothColors(small, new Uint8Array(kind.length).fill(1), width, height, 1), leg = [0, 0, 0];
  const rows = (from: number, to: number, visit: (i: number) => void): void => {
    for (let y = Math.max(0, Math.floor(box.top + tall * from)); y <= Math.min(height - 1, box.top + tall * to); y++) for (let x = Math.max(0, Math.floor(box.left)); x <= Math.min(width - 1, box.right); x++) {
      if (kind[y * width + x] === BODY) visit(y * width + x);
    }
  };
  const face = [0, 0, 0, 0];
  for (let i = 0; i < kind.length; i++) if (kind[i] === FACE) { face[3]!++; for (let c = 0; c < 3; c++) face[c]! += colors[i * 3 + c]!; }
  const bare = (i: number): boolean => face[3]! > 8 && Math.hypot((colors[i * 3]! - face[0]! / face[3]!) * 0.3, colors[i * 3 + 1]! - face[1]! / face[3]!, colors[i * 3 + 2]! - face[2]! / face[3]!) < 11;
  let n = 0;
  rows(0.72, 0.88, i => { n++; for (let c = 0; c < 3; c++) leg[c]! += colors[i * 3 + c]!; });
  if (n < 12) return;
  // Toes in an open shoe are skin: they look like the face, however the light on the leg is.
  rows(0.88, 1, i => {
    if (bare(i)) return;
    if (Math.hypot((colors[i * 3]! - leg[0]! / n) * 0.3, colors[i * 3 + 1]! - leg[1]! / n, colors[i * 3 + 2]! - leg[2]! / n) < 9) return;
    kind[i] = WORN;
    for (let c = 0; c < CLASSES; c++) share[c]![i] = c === WORN ? 1 : 0;
  });
}

/** Which cells of the person the wish means, or null when they have no such piece. */
function choosePiece(photo: PeoplePhoto, view: PersonView, wish: PersonWish, cells: Cells): Uint8Array | null {
  const { width, height, kind } = cells, { crop, point } = view, { people, labels } = findPeople(crop, cells);
  const person = (point ? people.find(one => holds(one.box, point, crop.width * 0.05)) : undefined) ?? people[0];
  if (!person) return null;
  const of = (...kinds: number[]): Uint8Array => Uint8Array.from(kind, (value, i) => (labels[i] === person.label || (cells.given?.[i] ?? -1) >= 0) && kinds.includes(value) ? 1 : 0);
  const some = (cellsOf: Uint8Array, least: number): Uint8Array | null => cellsOf.reduce((sum, one) => sum + one, 0) >= least ? cellsOf : null;
  if (wish === 'hair') return some(of(HAIR), 12);
  const clothes = of(CLOTHES), small = resample(photo, crop, width, height);
  if (wish === 'any') return some(clothes, 12);
  if (wish === 'feet') return null;
  if (wish === 'head') {
    const face = of(FACE), worn = of(WORN), lowest = face.lastIndexOf(1), highest = face.indexOf(1);
    if (highest < 0) return null;
    const middle = (Math.floor(lowest / width) + Math.floor(highest / width)) / 2;
    return some(worn.map((one, i) => Math.floor(i / width) < middle ? one : 0), 20);
  }
  /** Cells given back to the clothes go where the cloth beside them goes. */
  const cut = (seed: number, of: Uint8Array): Uint8Array => {
    const home = (cells.given?.[seed] ?? -1) >= 0 ? cells.given![seed]! : seed, piece = sameCloth(clothColors(small, of, width, height), of, home, width);
    return piece === of ? of : piece.map((one, i) => of[i] && (cells.given?.[i] ?? -1) >= 0 ? piece[cells.given![i]!]! : one);
  };
  if (wish === 'pointed') {
    if (!point) return null;
    const cx = Math.floor((point.x - crop.x) / crop.width * width), cy = Math.floor((point.y - crop.y) / crop.height * height);
    // The nearest named cell within two: a click on a seam or a strap means the cloth beside it.
    let seed = -1, near = 9;
    for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) {
      const x = cx + u, y = cy + v, away = u * u + v * v;
      if (x < 0 || y < 0 || x >= width || y >= height || away >= near) continue;
      const value = kind[y * width + x]!;
      if (value === CLOTHES || value === WORN) { seed = y * width + x; near = away; }
    }
    if (seed >= 0) {
      const same = kind[seed]!, group = labelComponents(Uint8Array.from(kind, value => value === same ? 1 : 0), width, height, 8);
      const mine = Uint8Array.from(group.labels, label => label === group.labels[seed] ? 1 : 0);
      // A strap, a bag or an arm across the body parts one garment: all of the person's clothes are asked about its color.
      return same === WORN ? mine : cut(seed, clothes[seed] ? clothes : mine);
    }
    return null;
  }
  // “Shirt” or “skirt” without a mark: the cloth in the middle of the upper or the lower part.
  const rows = [clothes.indexOf(1), clothes.lastIndexOf(1)].map(i => Math.floor(i / width));
  if (rows[1]! < rows[0]!) return null;
  const line = Math.round(rows[0]! + (rows[1]! - rows[0]!) * (wish === 'upper' ? 0.3 : 0.8));
  const across: number[] = [];
  for (let x = 0; x < width; x++) if (clothes[line * width + x]) across.push(line * width + x);
  return across.length ? cut(across[across.length >> 1]!, clothes) : null;
}

/**
 * Cloth shows between the tips of loose hair, finer than the model's cells. Beside the garment each pixel that is not
 * skin goes to hair or cloth by its own color, where the two differ plainly nearby.
 */
function partHairFromCloth({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array }, cloth: Uint8Array, hair: Uint8Array, skin: Uint8Array, reach: number): void {
  const lab = new Float64Array(3), near = dilate(Uint8Array.from(cloth, value => value > 200 ? 1 : 0), width, height, reach);
  const band: number[] = [], sums = [new Float64Array(4), new Float64Array(4)];
  for (let i = 0; i < near.length; i++) {
    if (!near[i] || skin[i]! > 24) continue;
    const side = cloth[i]! > 250 ? 0 : hair[i]! > 250 ? 1 : -1;
    if (side !== 0 && (hair[i]! > 0 || cloth[i]! > 0)) band.push(i);
    if (side < 0 || i % 3) continue;
    srgb8ToLabInto(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!, lab);
    sums[side]![3]!++; for (let c = 0; c < 3; c++) sums[side]![c]! += lab[c]!;
  }
  const [a, b] = sums as [Float64Array, Float64Array];
  if (a[3]! < 50 || b[3]! < 50) return;
  let apart = 0;
  for (let c = 0; c < 3; c++) apart += (a[c]! / a[3]! - b[c]! / b[3]!) ** 2;
  if (apart < 30 * 30) return;
  for (const i of band) {
    srgb8ToLabInto(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!, lab);
    let along = 0, off = 0;
    for (let c = 0; c < 3; c++) { const of = a[c]! / a[3]!, from = b[c]! / b[3]!; along += (lab[c]! - from) * (of - from); off += (lab[c]! - of) ** 2; }
    const share = Math.max(0, Math.min(1, (along / apart - 0.3) / 0.35)) * Math.max(0, Math.min(1, (45 - Math.sqrt(off)) / 15));
    if (share * 255 > cloth[i]!) { cloth[i] = Math.round(share * 255); hair[i] = Math.min(hair[i]!, 255 - cloth[i]!); }
  }
}

/** Small islands left inside a garment join it when they look like it and not like the skin beside it (a gap between buttons does). */
function closeIslands({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array }, cloth: Uint8Array, others: Uint8Array, most: number): void {
  const { labels, components } = labelComponents(Uint8Array.from(cloth, value => value < 200 ? 1 : 0), width, height, 4), lab = new Float64Array(3);
  // The islands by their label, then all cloth, then all skin and hair.
  const last = components.length, sums = new Float64Array((last + 3) * 4);
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i]!, small = label > 0 && components[label - 1]!.pixels <= most && !components[label - 1]!.touchesFrame;
    const at = small ? label : label === 0 && i % 5 === 0 ? last + 1 : others[i]! > 250 && i % 5 === 0 ? last + 2 : -1;
    if (at < 0) continue;
    srgb8ToLabInto(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!, lab);
    sums[at * 4 + 3]! += 1; for (let c = 0; c < 3; c++) sums[at * 4 + c]! += lab[c]!;
  }
  const off = (a: number, b: number): number => Math.hypot(...[0.3, 1, 1].map((weight, c) => weight * (sums[a * 4 + c]! / sums[a * 4 + 3]! - sums[b * 4 + c]! / sums[b * 4 + 3]!)));
  const joins = components.map((_, index) => sums[(index + 1) * 4 + 3]! > 0 && off(index + 1, last + 1) < 16 && !(off(index + 1, last + 2) < 2 * off(index + 1, last + 1)));
  for (let i = 0; i < labels.length; i++) if (labels[i] && joins[labels[i]! - 1]) { cloth[i] = 255; others[i] = 0; }
}

/** Cuts one piece out at the size of the photo, along the photo's own edges. `piece` is null when there is none. */
export function cutPersonPiece(photo: PeoplePhoto, view: PersonView, wish: PersonWish): PersonPieces {
  const { crop } = view, seen = readCells(crop), small = resample(photo, crop, seen.width, seen.height);
  for (const { sure, box } of findPeople(crop, seen).people) {
    const left = (box.x - crop.x) / crop.width * seen.width, top = (box.y - crop.y) / crop.height * seen.height;
    if (sure) nameShoes(seen, small, { left, top, right: left + box.width / crop.width * seen.width, bottom: top + box.height / crop.height * seen.height });
  }
  const cells = giveBackSleeves(seen, small), { width: cw, height: ch, share } = cells;
  const chosen = choosePiece(photo, view, wish, cells);
  const long = Math.max(crop.width, crop.height), scale = Math.max(SIDE * 2, Math.min(WORK_EDGE, long)) / long;
  const width = Math.max(cw, Math.round(crop.width * scale)), height = Math.max(ch, Math.round(crop.height * scale));
  const source = { width, height, rgba: resample(photo, crop, width, height) }, grid = { width: cw, height: ch };
  const byte = (value: number): number => Math.round(255 * Math.max(0, Math.min(1, value)));
  // The model never says quite nothing or quite all, and beside a hand it is torn: the likelier class takes more of the cell.
  for (let i = 0; i < cw * ch; i++) {
    let sum = 0;
    for (let c = 0; c < CLASSES; c++) sum += share[c]![i] = share[c]![i]! ** 3;
    for (let c = 0; c < CLASSES; c++) share[c]![i]! /= sum;
  }
  const refine = (cell: (i: number) => number): Uint8Array => refineSubjectCutout(source, Uint8Array.from({ length: cw * ch }, (_, i) => byte(cell(i))), grid);
  const hairWish = wish === 'hair';
  // Skin is held back a little beyond an even split; hair beside cloth and cloth beside hair by an even one.
  const others = refine(i => hairWish ? share[BODY]![i]! + share[FACE]![i]! + share[CLOTHES]![i]! : share[BODY]![i]! + share[FACE]![i]! + share[HAIR]![i]!);
  let mine: Uint8Array | null = null;
  if (chosen) {
    const touches = (i: number): boolean => {
      const x = i % cw;
      return chosen[i] === 1 || x > 0 && chosen[i - 1] === 1 || x < cw - 1 && chosen[i + 1] === 1 || chosen[i - cw] === 1 || chosen[i + cw] === 1;
    };
    mine = refine(i => chosen[i] ? Math.max(0.5, 1 - share[0]![i]! - (hairWish ? share[BODY]![i]! + share[FACE]![i]! + share[CLOTHES]![i]! : share[BODY]![i]! + share[FACE]![i]! + share[HAIR]![i]!))
      : touches(i) && cells.kind[i] !== CLOTHES ? share[hairWish ? HAIR : CLOTHES]![i]! : 0);
    for (let i = 0; i < others.length; i++) {
      // Where both claim a pixel the stronger claim takes it: a border shared by halves would leave a rim of the old color.
      const both = Math.min(255, mine[i]! + others[i]!), held = Math.max(0, Math.min(1, (others[i]! / Math.max(1, mine[i]! + others[i]!) - 0.35) / 0.3));
      mine[i] = Math.round(both * (1 - held)); others[i] = Math.round(both * held);
    }
    if (!hairWish) partHairFromCloth(source, mine, others, refine(i => share[BODY]![i]! + share[FACE]![i]!), Math.ceil(width / cw * 3));
    if (!hairWish) closeIslands(source, mine, others, (width / cw) ** 2 * 40);
  }
  const full = (work: Uint8Array): Uint8Array => {
    const out = new Uint8Array(photo.width * photo.height);
    for (let y = 0; y < crop.height; y++) {
      const gy = Math.max(0, Math.min(height - 1, (y + 0.5) * height / crop.height - 0.5)), y0 = Math.floor(gy), y1 = Math.min(height - 1, y0 + 1), fy = gy - y0;
      for (let x = 0; x < crop.width; x++) {
        const gx = Math.max(0, Math.min(width - 1, (x + 0.5) * width / crop.width - 0.5)), x0 = Math.floor(gx), x1 = Math.min(width - 1, x0 + 1), fx = gx - x0;
        const value = (work[y0 * width + x0]! * (1 - fx) + work[y0 * width + x1]! * fx) * (1 - fy) + (work[y1 * width + x0]! * (1 - fx) + work[y1 * width + x1]! * fx) * fy;
        out[(crop.y + y) * photo.width + crop.x + x] = Math.round(value);
      }
    }
    return out;
  };
  return { piece: mine && full(mine), keepOut: full(others) };
}
