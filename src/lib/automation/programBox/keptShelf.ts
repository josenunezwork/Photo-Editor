/**
 * The shelf of one request: what its programs keep for each other (kit/keep.ts, kit/lineKept.ts), and what whoever runs them lays beside it.
 * Pictures, values and the states of lines lie here under names. The box reads them as files that no given file is called like, and what a
 * program keeps is taken in as it leaves the box, so it is no result a person gets. In memory, or in a folder that outlives the run.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';
import { dimensionText } from '@/lib/shell/copyFormat';

import { heldName, isKeptName, KEPT, KEPT_LIST, lineFile, lineKeyIn, nameOfOut, outName, weighs, type KeptFacts, type KeptSaid } from './keptNames';
import type { ProgramBoxGiven, ProgramBoxLaid, ProgramBoxPlace, ProgramBoxResult } from './programBox';

export interface KeptPicture { readonly pixels: Pixels; readonly facts: KeptFacts; readonly laid?: readonly ProgramBoxLaid[]; /** Shown since it is as it is. */ isSeen: boolean; /** What it holds in memory, where that is not all its pixels. */ readonly held?: () => number }
/** What the lines of one program left for the next, as whoever holds them lends them to a shelf (askDesk/linesLeft.ts). */
export interface LineStates { readonly names: readonly string[]; take(result: ProgramBoxResult): boolean; read(name: string): Uint8Array | null; clear(): void }
/** What the box may read of a shelf besides the given files, and who hears of each result as it leaves the box. `onResult` says true of what the shelf takes: that is no result a person gets. */
export interface ShelfFiles { readonly names: readonly string[]; readonly read: (name: string) => ProgramBoxGiven | null; readonly onResult: (result: ProgramBoxResult) => boolean }
/** A kept cut-out as the photo tools take a thing (askRoad/contract.ts). */
export interface KeptThing { readonly box: ProgramBoxPlace; readonly pixels: Pixels; readonly foot: number; readonly cutOff: readonly ('left' | 'top' | 'right' | 'bottom')[]; readonly exact: false }
type Outside = Exclude<ProgramBoxResult, { kind: 'layer' | 'move' | 'picture' }>;
interface Size { readonly width: number; readonly height: number }

const MOST_HELD = 1_500_000_000;
const plain = (name: string): string => name.replace(/\.(?:png|jpe?g|webp|tiff?|json)$/iu, '');
const isFound = (name: string): boolean => /^found\d+$/u.test(name), isResult = (name: string): boolean => /^result/iu.test(name);
const isPlace = (facts: unknown): facts is KeptFacts => isRecord(facts) && typeof facts.left === 'number' && typeof facts.top === 'number';
/** What stands beside a kept thing, as its program wrote it. A program may write anything there: null for what is none. */
function saidIn(bytes: Uint8Array): KeptSaid | null {
  let said: unknown;
  try { said = JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  return isRecord(said) && (said.is === 'gone' || said.is === 'value' || (said.is === 'picture' && isPlace(said.facts))) ? said as KeptSaid : null;
}

/** An answer of a photo tool that is neither made nor refused: it stands in for what is not there yet (askRoad/passes.ts), and what a program keeps from then on may hold it. */
export const isStandInAnswer = ({ header }: { readonly header: Readonly<Record<string, unknown>> }): boolean => typeof header.refused !== 'string' && typeof header.step !== 'string';
/** What a person gets of what a program made: nothing that it kept, and nothing else that is called like it. */
export const withoutKeptNames = <T extends { readonly name: string }>(results: readonly T[]): T[] => results.filter(({ name }) => !isKeptName(name));
/** Before each program: a kept name may hold another picture by now, so whoever remembers pictures by the names of their files (askRoad/passes.ts) forgets these. */
export const forgetKeptNames = (byName: Map<string, unknown>): void => { for (const name of [...byName.keys()]) if (isKeptName(name)) byName.delete(name); };

export class KeptShelf {
  /** By name, the last one kept under it; the oldest first. */
  readonly pictures = new Map<string, KeptPicture>();
  readonly values = new Map<string, unknown>();
  /** Photoshop files, lists and the like, as a program saved them: only where all of its results are handed to `take`, and none to a person. */
  readonly others = new Map<string, Outside>();
  /** `most`: so many bytes of pictures may be held before the oldest go. */
  constructor(readonly lines: LineStates, before?: { readonly pictures: ReadonlyMap<string, KeptPicture>; readonly values: ReadonlyMap<string, unknown> }, private readonly most = MOST_HELD) {
    for (const [name, one] of before?.pictures ?? []) this.pictures.set(name, one);
    for (const [name, value] of before?.values ?? []) this.values.set(name, value);
  }

  /**
   * For one run of a program. `hears`: of each result that is called like a kept thing, as it leaves the box; the states of lines are taken in at
   * once. `takesAll`: at a desk no result is a person's, so all of them are heard, and what is no picture is kept among `others`.
   */
  files(hears: (result: ProgramBoxResult) => void, takesAll = false): ShelfFiles {
    const said = new Map<string, KeptSaid>([...[...this.values].map(([name, value]) => [name, { is: 'value', value }] as const), ...[...this.pictures].map(([name, { facts }]) => [name, { is: 'picture', facts }] as const)]);
    const held = new Map([...[...this.values].map(([name, value]) => [name, weighs.value(JSON.stringify(value) ?? '')] as const), ...[...this.pictures].map(([name, { facts, pixels }]) => [name, facts.isMask ? weighs.mask(pixels) : weighs.picture(pixels)] as const)]);
    return {
      names: [KEPT_LIST, ...(held.size ? [heldName(held)] : []), ...[...said.keys()].map((name) => `${KEPT}${name}.json`), ...[...this.pictures.keys()].map((name) => `${KEPT}${name}.png`), ...this.lines.names],
      onResult: (one) => { const isTaken = takesAll || isKeptName(one.name); if (isTaken && !this.lines.take(one)) hears(one); return isTaken; },
      read: (name) => {
        // A given file whose name ends like a kept one is that file.
        if (!isKeptName(name)) return null;
        if (name === KEPT_LIST) return { bytes: new TextEncoder().encode(JSON.stringify(Object.fromEntries([...this.pictures].flatMap(([own, { facts: { line } }]) => (line === undefined ? [] : [[line, own]]))))) };
        const line = this.lines.read(name);
        if (line) return { bytes: line };
        const own = plain(name.slice(KEPT.length)), picture = name.endsWith('.png') ? this.pictures.get(own)?.pixels : undefined;
        if (picture) { const { data } = picture; return { width: picture.width, height: picture.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }; }
        const one = name.endsWith('.json') ? said.get(own) : undefined;
        return one ? { bytes: new TextEncoder().encode(JSON.stringify(one)) } : null;
      },
    };
  }

  /** The picture that the box knows by this name, `~kept/NAME.png`. */
  under(file: string): KeptPicture | undefined { return isKeptName(file) ? this.pictures.get(plain(file.slice(KEPT.length))) : undefined; }
  /** A thing that a program made and kept, at its place in a photo of that size; null for a mask, for what has nothing clear around it, and for what does not lie in such a photo. */
  madeThing(file: string, on: Size): KeptThing | null {
    const one = this.under(file);
    if (!one || one.facts.isMask) return null;
    const { facts: { cutOff = [], foot, left, top }, pixels } = one, { data } = pixels, box = { left, top, right: left + pixels.width, bottom: top + pixels.height };
    if (left < 0 || top < 0 || box.right > on.width || box.bottom > on.height) return null;
    let isClear = false;
    for (let at = 3; at < data.length && !isClear; at += 4) isClear = data[at]! < 128;
    return isClear ? { box, pixels, foot: foot ?? box.bottom, cutOff: cutOff as KeptThing['cutOff'], exact: false } : null;
  }

  /** Without what was kept once a stand-in was in hand: that is worth nothing when the run does not come to its end. */
  static sure(results: readonly ProgramBoxResult[]): ProgramBoxResult[] {
    const keptAs = ({ name }: ProgramBoxResult): string | null => nameOfOut(name), stem = ({ name }: ProgramBoxResult): string => name.replace(/\.(?:json|png)$/u, '');
    const doubtful = new Set(results.flatMap((one) => {
      const name = keptAs(one), said = one.kind === 'file' && name !== null && lineKeyIn(name) === null ? saidIn(one.bytes) : null;
      return said && (said.is === 'picture' ? said.facts.mayStandIn : said.is === 'value' && said.mayStandIn) ? [stem(one)] : [];
    }));
    return results.filter((one) => keptAs(one) !== null && !doubtful.has(stem(one)));
  }
  /** What came out of the box, taken in; and the names of it. */
  take(results: readonly ProgramBoxResult[]): string[] {
    const facts = new Map<string, KeptFacts>(), names: string[] = [], put = (name: string): void => { if (!names.includes(name)) names.push(name); };
    // The states of lines first, as when each was heard on its way out: a number that is kept anew forgets them all.
    for (const one of results.filter((each) => !this.lines.take(each))) {
      if (one.kind === 'layer' || one.kind === 'move') continue;
      const name = nameOfOut(one.name);
      if (name === null) { if (one.kind !== 'picture') { this.others.set(one.name, one); put(one.name); } continue; }
      if (isFound(name)) this.lines.clear();
      if (one.kind === 'picture') {
        this.values.delete(name); this.pictures.delete(name);
        this.pictures.set(name, { pixels: { width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes.buffer, one.bytes.byteOffset, one.bytes.byteLength) as Uint8ClampedArray<ArrayBuffer> }, facts: facts.get(one.name.slice(0, -4)) ?? { left: 0, top: 0 }, ...(one.laid ? { laid: one.laid } : {}), isSeen: false });
        put(name);
        continue;
      }
      const said = saidIn(one.bytes);
      if (!said) continue;
      if (said.is === 'picture') { facts.set(one.name.slice(0, -5), said.facts); continue; }
      this.pictures.delete(name); this.values.delete(name);
      if (said.is === 'value') { this.values.set(name, said.value); put(name); } else names.splice(0, names.length, ...names.filter((other) => other !== name));
    }
    return names;
  }
  /** The oldest go when too much is held; their names. */
  makeRoom(fresh: readonly string[]): string[] {
    // Results stay whatever they weigh, and so does what the last program made: only what may go is counted.
    const old = [...this.pictures].filter(([name]) => !isResult(name) && !fresh.includes(name)), weightOf = (one: KeptPicture): number => one.held?.() ?? one.pixels.data.byteLength, gone: string[] = [];
    let held = old.reduce((sum, [, one]) => sum + weightOf(one), 0);
    for (const [name, one] of old) { if (held <= this.most) break; held -= weightOf(one); this.pictures.delete(name); gone.push(name); }
    return gone;
  }
  /** After a program: what it kept is taken in, and the oldest go when too much is held. `isSpoilt`: it did not come to its end and had a stand-in in hand, so only what it kept before that counts. */
  takeIn(results: readonly ProgramBoxResult[], isSpoilt = false): { readonly names: string[]; readonly gone: string[] } {
    const names = this.take(isSpoilt ? KeptShelf.sure(results) : results);
    return { names, gone: this.makeRoom(names) };
  }

  protected put(name: string, one: KeptPicture): KeptPicture { this.values.delete(name); this.pictures.delete(name); this.pictures.set(name, one); return one; }
  /** A picture that no program here made: it lies on the shelf as if it had been kept. */
  lay(name: string, pixels: Pixels, known: Omit<KeptPicture, 'pixels'> = { facts: { left: 0, top: 0 }, isSeen: false }): KeptPicture { return this.put(name, { ...known, pixels }); }
  /** A mask that no program here made, one number for each pixel. As a picture a mask of a large photo is a hundred megabytes, and of several that are found one or two are used: it becomes one when its numbers are asked for. */
  layMask(name: string, cover: Uint8Array, { height, width }: Size, of: string, wrong: NonNullable<KeptFacts['wrong']> = []): KeptPicture {
    let made: Uint8ClampedArray<ArrayBuffer> | null = null;
    const gray = (): Uint8ClampedArray<ArrayBuffer> => { const data = new Uint8ClampedArray(cover.length * 4), all = new Uint32Array(data.buffer); for (let p = 0; p < cover.length; p += 1) all[p] = cover[p]! * 0x10101 + 0xff000000; return data; };
    return this.put(name, { pixels: { width, height, get data() { made ??= gray(); return made; } }, held: () => made?.byteLength ?? 0, facts: { left: 0, top: 0, isMask: true, of, ...(wrong.length ? { wrong } : {}) }, isSeen: true });
  }

  saysOf(name: string): string {
    const one = this.pictures.get(name);
    if (!one) return this.values.has(name) ? `${name} (a value)` : name;
    const { facts: { foot, isMask, left, top }, pixels: { height, width } } = one;
    return `${name} ${isMask ? 'a mask ' : ''}${dimensionText(width, height)}${left || top ? ` at ${left.toString()}, ${top.toString()}` : ''}${foot === undefined ? '' : `, foot ${foot.toString()}`}`;
  }
  /** All that is kept, in one line. */
  list(): string { return [...this.pictures.keys(), ...this.values.keys(), ...this.others.keys()].map((name) => this.saysOf(name)).join(' · ') || 'nothing'; }
  /**
   * A line for each value and each picture, as a mend is told of them (program/keptPart.ts). The pictures stand last and the newest of them at
   * the end, for where only the end is told that is what a mend goes on from. No place stands in a line: a writer counts places as it sees the
   * photo, and these lie in the picture's own pixels. What was found before anybody asked has its numbers, and is not told again.
   */
  told(): string[] {
    const kind = ({ facts: { foot, isMask, left, top, wrong = [] }, pixels: { height, width } }: KeptPicture): string => `${isMask ? `a mask${wrong.length ? `, not right yet in ${wrong.length.toString()} ${wrong.length === 1 ? 'place' : 'places'}` : ''}` : left || top || foot !== undefined ? 'a thing cut out' : 'a picture'}, ${dimensionText(width, height)}`;
    return [...[...this.values.keys()].map((name) => `${name}: a value`), ...[...this.pictures].flatMap(([name, one]) => (isFound(name) ? [] : [`${name}: ${kind(one)}`]))];
  }
}

/**
 * The folder a shelf lies in, as the command line lends it: whole files by their names alone, and how a picture lies there. A shelf asks for
 * `shelf.json` and for numbers that end in `.png` or `.line`, and for no other name.
 */
export interface KeptFolder {
  /** None while the folder is not there. */
  readonly names: () => readonly string[];
  readonly read: (name: string) => Uint8Array | null;
  /** Whole or not at all: what is half written must never be read as a file. */
  readonly write: (name: string, bytes: Uint8Array) => void;
  /** Of a file that is not there: nothing. */
  readonly remove: (name: string) => void;
  readonly png: { readonly encode: (picture: Pixels) => Uint8Array; readonly decode: (bytes: Uint8Array) => Pixels | null };
}
const LIST = 'shelf.json', SHELF = 'creative-gates-kept-shelf';
/** What lies in the folder, and under which name on the shelf: no name of a program is ever the name of a file. */
interface Lying {
  readonly is: typeof SHELF; readonly version: 1; readonly next: number; readonly kit: string;
  readonly pictures: readonly (Size & { readonly name: string; readonly file: string; readonly facts: KeptFacts; readonly laid?: readonly ProgramBoxLaid[] })[];
  readonly values: readonly { readonly name: string; readonly value: unknown }[];
  readonly lines: readonly { readonly key: string; readonly file: string }[];
}
const isOwnFile = (file: unknown): file is string => typeof file === 'string' && /^\d+\.(?:png|line)$/u.test(file), isLength = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) > 0;
/** A list of another kind, of a later version or a broken one is refused whole: nothing in such a folder is read, written or removed. */
function lyingIn(bytes: Uint8Array): Lying {
  let list: unknown;
  try { list = JSON.parse(new TextDecoder().decode(bytes)); } catch { list = null; }
  const rows = (given: unknown, isRow: (row: Record<string, unknown>) => boolean): boolean => Array.isArray(given) && given.every((row) => isRecord(row) && isRow(row));
  if (!isRecord(list) || list.is !== SHELF || list.version !== 1 || !isLength(list.next) || typeof list.kit !== 'string'
    || !rows(list.pictures, ({ facts, file, height, name, width }) => typeof name === 'string' && isOwnFile(file) && isLength(width) && isLength(height) && isPlace(facts))
    || !rows(list.values, ({ name }) => typeof name === 'string') || !rows(list.lines, ({ file, key }) => typeof key === 'string' && isOwnFile(file))) throw new Error(`This folder holds no shelf that can be read here: its list, ${LIST}, is of another kind or broken. Nothing in it was changed.`);
  return list as unknown as Lying;
}

/** A state of a line (kit/lineKept.ts) as another run finds it: its pictures are no steps of a photo tool any more. Null for what cannot be read as one. */
function inAnotherRun(state: Uint8Array): Uint8Array | null {
  try {
    const long = new DataView(state.buffer, state.byteOffset, 4).getUint32(0), head: unknown = JSON.parse(new TextDecoder().decode(state.subarray(4, 4 + long)));
    if (!isRecord(head)) return null;
    const { on, photo } = head, text = new TextEncoder().encode(JSON.stringify({ ...head, on: isRecord(on) && 'step' in on ? { ...on, step: null } : on, photo: isRecord(photo) ? { ...photo, step: null } : photo }));
    const rest = state.subarray(4 + long), out = new Uint8Array(4 + text.length + rest.length);
    new DataView(out.buffer).setUint32(0, text.length); out.set(text, 4); out.set(rest, 4 + text.length);
    return out;
  } catch { return null; }
}

/**
 * A shelf that lies in a folder too, for a run that ends and goes on later. Each picture is a PNG under a number, and one list says which name
 * each has: it is written after the files it names, and what it no longer names goes after it. So a stop in the middle leaves the shelf as its
 * last list says. Nothing is written over, and only what this shelf wrote is removed.
 *
 * What the photo tools remember does not lie there, so a picture that is read back is no step of theirs any more: it is the file that lies
 * there. Of the states of lines those lie there that a kept picture goes on from, and only the kit that wrote them reads them back: a later
 * one may count and pack otherwise. The others only save time.
 */
export class KeptShelfInFolder extends KeptShelf {
  private readonly lying = new Map<KeptPicture, string>();
  private readonly states = new Map<string, { readonly file: string; readonly length: number }>();
  private readonly own = new Set<string>();
  private readonly taken: Set<string>;
  private next = 1;
  private written = '';
  /** `kit`: a word for the kit that runs the programs now, such as its version. */
  constructor(private readonly folder: KeptFolder, lines: LineStates, private readonly kit: string, most?: number) {
    super(lines, undefined, most);
    this.taken = new Set(folder.names());
    const bytes = folder.read(LIST);
    if (!bytes) return;
    const list = lyingIn(bytes);
    this.next = list.next; this.written = new TextDecoder().decode(bytes);
    for (const { facts: { step: _, ...facts }, file, height, laid, name, width } of list.pictures) {
      if (!this.taken.has(file)) continue;
      const one = this.lyingAs(file, { width, height }, facts, laid);
      this.pictures.set(name, one); this.lying.set(one, file); this.own.add(file);
    }
    for (const { name, value } of list.values) this.values.set(name, value);
    for (const { file, key } of list.lines) {
      if (!this.taken.has(file)) continue;
      this.own.add(file);
      const lies = list.kit === kit ? folder.read(file) : null, state = lies && inAnotherRun(lies);
      if (state && lines.take({ kind: 'file', name: outName(lineFile(key), 0, 'json'), bytes: state })) this.states.set(key, { file, length: state.length });
    }
  }
  private lyingAs(file: string, { height, width }: Size, facts: KeptFacts, laid?: readonly ProgramBoxLaid[]): KeptPicture {
    const { folder } = this;
    let made: Uint8ClampedArray<ArrayBuffer> | null = null;
    const read = (): Uint8ClampedArray<ArrayBuffer> => {
      const bytes = folder.read(file), picture = bytes && folder.png.decode(bytes);
      if (!picture || picture.width !== width || picture.height !== height) throw new Error(`A kept picture cannot be read from its folder any more (${file}).`);
      return picture.data;
    };
    return { pixels: { width, height, get data() { made ??= read(); return made; } }, held: () => made?.byteLength ?? 0, facts, ...(laid ? { laid } : {}), isSeen: false };
  }

  override take(results: readonly ProgramBoxResult[]): string[] { const names = super.take(results); this.save(); return names; }
  override makeRoom(fresh: readonly string[]): string[] { const gone = super.makeRoom(fresh); if (gone.length) this.save(); return gone; }
  protected override put(name: string, one: KeptPicture): KeptPicture { const laid = super.put(name, one); this.save(); return laid; }

  /** Brings the folder to what stands on the shelf. `take`, `makeRoom`, `lay` and `layMask` call it; whoever changes `pictures` or `values` by hand calls it then. A picture is written once: its pixels must not change afterwards. */
  save(): void {
    const { folder } = this, free = (ending: 'png' | 'line'): string => {
      for (;;) { const file = `${this.next.toString()}.${ending}`; this.next += 1; if (!this.taken.has(file)) { this.taken.add(file); this.own.add(file); return file; } }
    };
    for (const one of this.pictures.values()) if (!this.lying.has(one)) { const file = free('png'); folder.write(file, folder.png.encode(one.pixels)); this.lying.set(one, file); }
    const lines = new Map<string, string>();
    for (const { facts: { line } } of this.pictures.values()) {
      const state = line === undefined || lines.has(line) ? null : this.lines.read(`${KEPT}${lineFile(line)}.json`);
      if (!state || line === undefined) continue;
      let lies = this.states.get(line);
      if (lies?.length !== state.length) { lies = { file: free('line'), length: state.length }; folder.write(lies.file, state); this.states.set(line, lies); }
      lines.set(line, lies.file);
    }
    const list: Lying = {
      is: SHELF, version: 1, next: this.next, kit: this.kit,
      pictures: [...this.pictures].map(([name, one]) => ({ name, file: this.lying.get(one)!, width: one.pixels.width, height: one.pixels.height, facts: one.facts, ...(one.laid ? { laid: one.laid } : {}) })),
      values: [...this.values].map(([name, value]) => ({ name, value })), lines: [...lines].map(([key, file]) => ({ key, file })),
    }, text = JSON.stringify(list), named = new Set([...list.pictures.map(({ file }) => file), ...lines.values()]);
    if (text !== this.written && (this.written || named.size || list.values.length)) { folder.write(LIST, new TextEncoder().encode(text)); this.written = text; }
    for (const file of this.own) if (!named.has(file)) { folder.remove(file); this.own.delete(file); }
    for (const [one, file] of this.lying) if (!named.has(file)) this.lying.delete(one);
    for (const [key, { file }] of this.states) if (!named.has(file)) this.states.delete(key);
  }
}
