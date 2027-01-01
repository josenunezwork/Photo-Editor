/**
 * What code knows of each photo of a set before anybody is asked, kept under the print of the photo's bytes: an unchanged photo is not
 * read, measured or cut out again, in this run or in the next. In two tiers: what needs no mask of the thing never waits for one.
 */
import { scaled } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { hashOf } from '@/lib/automation/askRoad/passes';
import type { CheckedRow } from '@/lib/automation/programBox/kit/photoSet';
import type { SetGroups, SetSteps, SetTable, ToldRow } from '@/lib/automation/programBox/kit/setPlan';
import type { Front } from '@/lib/automation/programBox/programBox';
import { toSeen } from '@/lib/automation/programBox/seenUnit';
import { gistOf, type PhotoGist } from '@/lib/automation/projectGist/facts';
import { groupsOf } from '@/lib/automation/projectGist/groups';
import { isRecord } from '@/lib/guards';

import { coverAt } from './coverAt';
import { COVER_EDGE, type Cover } from './foundAhead';
import { MOST_LARGER } from './kit';
import { isOddSize, offIn, standsOut, usualOf } from './measure';
import { places } from './sideBySide';
import { rimColor } from './unlike';

/** Goes up when a row would come out otherwise for the same photo: then nothing that was kept counts. */
const ROWS_BY = 2;
/** Photos in hand at once: each is held whole while its thing is found. */
const READ_AT_ONCE = 3;
const RIM_EDGE = 480, COPY_BYTES = 32 * 32 * 4;

/** What needs no mask. */
export interface FirstRow extends Pick<PhotoGist, 'copy' | 'height' | 'isWritten' | 'light' | 'name' | 'sharp' | 'width'> {
  readonly print: string;
  /** The color all around the edge of the photo; null where that is not one color. */
  readonly rim: readonly number[] | null;
}
/** All of it. `isCut` false: nobody found its thing now, so nothing of that is kept and it is asked for again the next time. */
export interface TableRow extends FirstRow, Pick<PhotoGist, 'facts' | 'ground' | 'thing'> { readonly isCut: boolean }
export interface Tabled { readonly row: TableRow; /** The mask it was measured with, `COVER_EDGE` large. */ readonly cover: Cover | null }

export interface TableHands {
  /** Tells the bytes of this photo apart from those of any other. */
  readonly print: (name: string) => Promise<string>;
  /** Null where it cannot be read. */
  readonly load: (name: string) => Promise<Pixels | null>;
  /** The mask of its thing, as large as the photo; null when nobody answers now. */
  readonly find: (photo: Pixels, name: string) => Promise<Uint8Array | null>;
  /** Names the finder and its version: a mask of another one is not taken for one of this. */
  readonly cutter: string;
  /** Outlives the run. A key is a name that a file can have. What cannot be read from it is measured anew, so all of it may be deleted. */
  readonly kept: { readonly get: (key: string) => Promise<Uint8Array | null>; readonly put: (key: string, bytes: Uint8Array) => Promise<void> };
  readonly atOnce?: number;
}
export interface FactsTable {
  /** Null where the photo cannot be read. */
  readonly first: (name: string) => Promise<FirstRow | null>;
  readonly whole: (name: string) => Promise<Tabled | null>;
}

const text = (bytes: Uint8Array | null): string => (bytes ? new TextDecoder().decode(bytes) : '');
/** A mask as runs of one value: the value, then how many, seven bits at a time. */
function runsOf(alpha: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let from = 0, p = 1; p <= alpha.length; p += 1) if (p === alpha.length || alpha[p] !== alpha[from]) {
    out.push(alpha[from]!);
    for (let left = p - from; ; left = Math.floor(left / 128)) { if (left < 128) { out.push(left); break; } out.push(left % 128 + 128); }
    from = p;
  }
  return Uint8Array.from(out);
}
function inFull(runs: Uint8Array, size: number): Uint8Array | null {
  const all = new Uint8Array(size);
  let p = 0;
  for (let at = 0; at < runs.length;) {
    const value = runs[at]!;
    let length = 0;
    for (let by = 1, part = 128; part >= 128; by *= 128) { part = runs[at += 1] ?? -1; if (part < 0) return null; length += part % 128 * by; }
    at += 1;
    if (p + length > size) return null;
    all.fill(value, p, p + length); p += length;
  }
  return p === size ? all : null;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value), isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
/** A kept row, under the name it is asked by now: two files of the same bytes are one row. Null where it is none of this photo, or of another version. */
function rowIn(kept: string, name: string, print: string): FirstRow | null {
  let said: unknown;
  try { said = JSON.parse(kept); } catch { return null; }
  if (!isRecord(said) || said.is !== 'creative-gates-set-row' || said.version !== ROWS_BY || said.print !== print || !isRecord(said.copy) || typeof said.copy.data !== 'string') return null;
  const { is: _is, version: _version, ...row } = said, { copy, height, isWritten, light, rim, sharp, width } = said, { pixels, shape } = copy;
  if (![height, light, sharp, width, pixels, shape].every(isNumber) || typeof isWritten !== 'boolean' || !(rim === null || (Array.isArray(rim) && rim.length === 3 && rim.every(isNumber)))) return null;
  let data: Uint8ClampedArray;
  try { data = Uint8ClampedArray.from(atob(copy.data as string), (sign) => sign.charCodeAt(0)); } catch { return null; }
  if (data.length !== COPY_BYTES) return null;
  return { ...row as unknown as FirstRow, name, copy: { name, pixels: pixels as number, shape: shape as number, data } };
}
const rowOut = (row: FirstRow): string => JSON.stringify({ is: 'creative-gates-set-row', version: ROWS_BY, ...row, copy: { ...row.copy, data: btoa(String.fromCharCode(...row.copy.data)) } });
/** A row with its mask as one piece, so that neither is ever kept without the other. */
function tabledOut(row: TableRow, { alpha, height, width }: Cover): Uint8Array {
  const words = new TextEncoder().encode(JSON.stringify({ row: rowOut(row), width, height })), runs = runsOf(alpha), all = new Uint8Array(4 + words.length + runs.length);
  new DataView(all.buffer).setUint32(0, words.length);
  all.set(words, 4); all.set(runs, 4 + words.length);
  return all;
}
function tabledIn(kept: Uint8Array | null, name: string, print: string): Tabled | null {
  if (!kept || kept.length < 4) return null;
  const length = new DataView(kept.buffer, kept.byteOffset, 4).getUint32(0);
  let said: unknown;
  try { said = JSON.parse(text(kept.subarray(4, 4 + length))); } catch { return null; }
  if (4 + length > kept.length || !isRecord(said) || typeof said.row !== 'string' || !isCount(said.width) || !isCount(said.height) || said.width * said.height > COVER_EDGE * COVER_EDGE) return null;
  const row = rowIn(said.row, name, print) as Partial<TableRow> & FirstRow | null, alpha = inFull(kept.subarray(4 + length), said.width * said.height), isOrNone = (one: unknown): boolean => one === null || isRecord(one);
  // A thing is only ever kept with all that was measured of it.
  return row?.isCut === true && alpha && [row.facts, row.ground, row.thing].every(isOrNone) ? { row: row as TableRow, cover: { width: said.width, height: said.height, alpha } } : null;
}

function firstOf(name: string, print: string, photo: Pixels): FirstRow {
  const shown = asSeen(photo), { copy, height, isWritten, light, sharp, width } = gistOf(name, shown, null);
  return { name, print, width, height, isWritten, light, sharp, copy, rim: rimColor(scaled(shown, RIM_EDGE)) };
}

export function factsTable(hands: TableHands): FactsTable {
  const inTurn = places(hands.atOnce ?? READ_AT_ONCE), firsts = new Map<string, Promise<FirstRow | null>>(), wholes = new Map<string, Promise<Tabled | null>>(), /** By print. */ cutting = new Map<string, Promise<Tabled | null>>();
  const kept = (key: string): Promise<Uint8Array | null> => hands.kept.get(key).catch(() => null), keep = (key: string, bytes: Uint8Array): void => { hands.kept.put(key, bytes).catch(() => undefined); };
  const printOf = (name: string): Promise<string | null> => hands.print(name).catch(() => null), firstKey = async (print: string): Promise<string> => `${await hashOf(`row ${ROWS_BY.toString()}`, print)}.row`;
  /** The row without a mask: kept, or measured of the photo that is in hand. */
  const quick = async (name: string, print: string, photo: () => Promise<Pixels | null>): Promise<FirstRow | null> => {
    const key = await firstKey(print), before = rowIn(text(await kept(key)), name, print), own = before ? null : await photo();
    if (before || !own) return before;
    const row = firstOf(name, print, own);
    keep(key, new TextEncoder().encode(rowOut(row)));
    return row;
  };
  const first = (name: string): Promise<FirstRow | null> => {
    const known = firsts.get(name) ?? inTurn(async () => { const print = await printOf(name); return print === null ? null : quick(name, print, () => hands.load(name)); });
    firsts.set(name, known);
    return known;
  };
  const whole = (name: string): Promise<Tabled | null> => {
    const known = wholes.get(name);
    if (known) return known;
    // Whoever asks for the first tier meanwhile gets it as soon as the photo is read, and not when its thing is found.
    let early: (row: FirstRow | null) => void = () => undefined, never: (error: unknown) => void = () => undefined;
    if (!firsts.has(name)) { const soon = new Promise<FirstRow | null>((resolve, reject) => { early = resolve; never = reject; }); soon.catch(() => undefined); firsts.set(name, soon); }
    const all = inTurn(async (): Promise<Tabled | null> => {
      const print = await printOf(name), same = print === null ? undefined : cutting.get(print);
      if (print === null) { early(null); return null; }
      // Two files of the same bytes are one photo under two names, and one cut.
      if (same) { const one = await same, own = one && { row: { ...one.row, name, copy: { ...one.row.copy, name } }, cover: one.cover }; early(own && own.row); return own; }
      const mine = (async (): Promise<Tabled | null> => {
        const key = `${await hashOf(`cut ${ROWS_BY.toString()}`, print, hands.cutter)}.cut`, before = tabledIn(await kept(key), name, print);
        if (before) { early(before.row); return before; }
        const photo = await hands.load(name), row = photo && await quick(name, print, () => Promise.resolve(photo));
        early(row);
        if (!photo || !row) return null;
        const found = await hands.find(photo, name);
        if (found?.length !== photo.width * photo.height) return { row: { ...row, facts: null, ground: null, thing: null, isCut: false }, cover: null };
        const mask = { width: photo.width, height: photo.height, alpha: found }, by = Math.min(1, COVER_EDGE / Math.max(photo.width, photo.height)), size = { width: Math.round(photo.width * by), height: Math.round(photo.height * by) };
        const { facts, ground, thing } = gistOf(name, asSeen(photo), (small) => coverAt(mask, small)), made = { row: { ...row, facts, ground, thing, isCut: true }, cover: { ...size, alpha: coverAt(mask, size) } };
        keep(key, tabledOut(made.row, made.cover));
        return made;
      })();
      cutting.set(print, mine);
      return mine;
    });
    all.catch(never);
    wholes.set(name, all);
    return all;
  };
  return { first, whole };
}

/** Just around the thing, in the unit of a table without a word of it; rounded outward. */
const seenBox = ({ height, width }: Pick<PhotoGist, 'height' | 'width'>, { box: { bottom, left, right, top } }: NonNullable<PhotoGist['facts']>, front: Front): ToldRow['box'] => { const [l, t, r, b] = toSeen([left * width, top * height, right * width, bottom * height], { width, height }, front) as [number, number, number, number]; return [Math.floor(l + 1e-6), Math.floor(t + 1e-6), Math.ceil(r - 1e-6), Math.ceil(b - 1e-6)]; };
const hex = (color: readonly number[]): string => `#${color.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
/** A row as a program is told of it. */
export function toldOf(row: FirstRow | TableRow, front: Front = 3): ToldRow {
  const { height, isWritten, light, name, rim, sharp, width } = row, cut = 'isCut' in row && row.isCut ? row : null, facts = cut?.facts ?? null;
  return {
    name, width, height, box: facts && seenBox(row, facts, front), fills: facts?.size ?? null, foot: facts?.foot ?? null, ground: facts ? hex(facts.ground) : rim && hex(rim),
    brightness: light / 255, sharpness: sharp, colors: cut?.thing?.colors ?? [],
    kind: isWritten ? 'writing' : !cut ? null : !cut.thing ? 'nothing' : cut.ground?.kind === 'even' ? 'plain' : cut.ground?.kind === 'soft' ? 'soft' : 'scene',
  };
}

/** The colors as they are seen on white: under clear pixels lies whatever the program left there. */
function onWhite({ data, height, width }: Pixels): Pixels {
  const out = new Uint8ClampedArray(data.length).fill(255);
  for (let at = 0; at < data.length; at += 4) { const share = data[at + 3]! / 255; for (let c = 0; c < 3; c += 1) out[at + c] = 255 + (data[at + c]! - 255) * share; }
  return { width, height, data: out };
}
/** So much of the edge of a picture is clear where it has no ground. */
const CLEAR = 0.5;
function isBare({ data, height, width }: Pixels): boolean {
  let clear = 0, all = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += y === 0 || y === height - 1 ? 1 : Math.max(1, width - 1)) { all += 1; if (data[(y * width + x) * 4 + 3]! < 128) clear += 1; }
  return clear > all * CLEAR;
}
/** A photo without a ground is measured as it is seen, on white: else it would be a dark one on black. */
export const asSeen = (photo: Pixels): Pixels => (isBare(photo) ? onWhite(photo) : photo);
/** A finished picture as `check` reads one (photoSet.ts), measured anew: nothing of the photo it was made from holds for it. Without `find` its thing is not looked for, and `box` and `fills` are left out; one without a ground shows by itself what its thing is. */
export async function factsOfResult(name: string, picture: Pixels, find: TableHands['find'] | null): Promise<CheckedRow> {
  const isClear = isBare(picture), photo = isClear ? onWhite(picture) : picture, { height, width } = picture;
  const alpha = isClear ? Uint8Array.from({ length: width * height }, (_, p) => picture.data[p * 4 + 3]!) : await find?.(photo, name) ?? null, first = firstOf(name, '', photo);
  if (alpha?.length !== width * height) { const { brightness, ground, sharpness } = toldOf(first); return { name, width, height, brightness, ground, sharpness }; }
  const { facts, ground, thing } = gistOf(name, photo, (small) => coverAt({ width, height, alpha }, small)), row = toldOf({ ...first, facts, ground, thing, isCut: true });
  return { ...row, ...(isClear ? { ground: null, isClear: true as const } : {}) };
}

/** The set's own maths for the photos that a verb was said of, in their order: the set in the box may not reckon it itself. */
export function stepsOf(all: readonly (Pick<PhotoGist, 'facts' | 'height' | 'width'> & Partial<Pick<PhotoGist, 'ground'>> | null)[]): SetSteps {
  // Said here and not in the facts themselves: they lie in saved notes and recipes, whose readers take no field that they do not know.
  const rows = all.map((row) => (row?.facts && row.ground?.kind === 'busy' ? { ...row, facts: { ...row.facts, isShadowRead: false } } : row)), known = rows.flatMap((row) => row?.facts ?? []), usual = usualOf(known), sizes = new Map<string, number>();
  for (const row of rows) if (row) { const size = `${row.width.toString()} ${row.height.toString()}`; sizes.set(size, (sizes.get(size) ?? 0) + 1); }
  const [width = 0, height = 0] = ([...sizes].reduce<readonly [string, number] | null>((best, now) => (best && best[1] >= now[1] ? best : now), null)?.[0] ?? '').split(' ').map(Number);
  return { usual: { ...usual, width, height }, each: rows.map((row) => (row?.facts ? { off: offIn(row.facts, usual), isOddSize: isOddSize(row.facts, known), words: standsOut(row.facts, usual) } : null)) };
}
/** What the set in the box asks of the host, answered from the table by the names of the photos that a verb was said of. */
export interface SetAnswers { readonly stepsOf: (names: readonly string[]) => Promise<SetSteps>; readonly groupsOf: (names: readonly string[]) => Promise<SetGroups>; readonly mostLarger: number }
export function setAnswers({ whole }: Pick<FactsTable, 'whole'>): SetAnswers {
  const rowsOf = async (names: readonly string[]): Promise<(TableRow | null)[]> => (await Promise.all(names.map(whole))).map((one) => one?.row ?? null);
  return { mostLarger: MOST_LARGER, stepsOf: async (names) => stepsOf(await rowsOf(names)), groupsOf: async (names) => groupsOf((await rowsOf(names)).flatMap((row) => row ?? [])) };
}
/** What the host hands into the box with the photos (`TABLE_FILE`). */
export const tableOf = (rows: readonly TableRow[], front: Front = 3): SetTable => ({ ...(front === 3 ? {} : { counted: front }), rows: rows.map((row) => toldOf(row, front)), steps: stepsOf(rows), groups: groupsOf(rows), mostLarger: MOST_LARGER });
/** The photos that are made and shown before the rest: of each group the one most like the others and the one a line will stumble over, the largest group first. */
export const samplesOf = (rows: readonly PhotoGist[], most = 6): string[] => [...new Set(groupsOf(rows).groups.flatMap(({ hardest, middle }) => [middle, hardest]))].slice(0, most);
