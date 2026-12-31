/** What the kit needs of the place it runs in. The program box hands files over by name and takes results back; nothing here can reach a disk. */
import { PROGRAM_BOX_LIMITS, type ProgramBoxFacts, type ProgramBoxOpenPicture, type ProgramBoxResultHead } from '@/lib/automation/programBox/programBox';

import { nameKey, oneLine, resultName } from '@/lib/automation/programBox/fileNames';

import type { AskTool } from './photoTools';
import type { Picture } from './pictures';

export type KitResult = ProgramBoxResultHead & { readonly bytes: Uint8Array };
export interface Lettering { readonly size: number; readonly color: string; readonly font: string; readonly bold: boolean; readonly italic?: boolean; /** 400 to 800, in place of `bold`. */ readonly weight?: number; /** Pixels between letters. */ readonly spacing?: number; /** Pairs like “Te” stand as far apart as other letters. */ readonly unkerned?: boolean }

export interface KitFolder {
  /** Files handed in, as `name` or `folder/name`. */
  readonly names: readonly string[];
  readonly open: ProgramBoxOpenPicture | null;
  /** A photo as pixels, anything else as bytes; null when the app cannot read it. */
  read(name: string): Promise<Picture | Uint8Array<ArrayBuffer> | null>;
  /** What the app says of a file without opening it. */
  facts?(name: string): Promise<ProgramBoxFacts | null>;
  readLayer(id: number): Promise<Uint8Array<ArrayBuffer>>;
  /** Words as a picture, or null when this font is not on the Mac. */
  letters(text: string, how: Lettering): Picture | null;
  /** How far words reach until the next letter would begin, in pixels; null when this font is not on the Mac. */
  advance?(text: string, how: Lettering): number | null;
  /** Those of these letters that the font does not have; the browser takes them from another one without a word. */
  lacking?(text: string, font: string): string;
  print(line: string): void;
  /** What is finished leaves the box, so that there is room again. */
  makeRoom?(): Promise<void>;
  /** Asks the app for what works outside of the box (photoTools.ts). Absent where nothing may leave it. */
  readonly ask?: AskTool;
  readonly results: KitResult[];
}

export const quoted = (names: readonly string[]): string => (names.length ? `${names.slice(0, 40).map((name) => `“${oneLine(name)}”`).join(', ')}${names.length > 40 ? ` and ${(names.length - 40).toString()} more (print them to see all)` : ''}` : 'none');
export const findName = (names: readonly string[], wanted: string): string | undefined => {
  const plain = nameKey(wanted.replace(/^\.\//u, ''));
  // A name with a line break in it is told in one line, and asked for as it was told.
  return names.find((name) => nameKey(name) === plain) ?? names.find((name) => nameKey(oneLine(name)) === plain);
};

type Move = Extract<KitResult, { kind: 'move' }>;
export const movesOf = ({ results }: KitFolder): Move[] => results.filter((one): one is Move => one.kind === 'move');

/** Renames count together, so only the end of a program shows whether a name is free: its file has another one by then, or it stays. */
export function checkNames(folder: KitFolder): void {
  const moved = new Set(movesOf(folder).map(({ from }) => from)), stay = new Set(folder.names.filter((name) => !moved.has(name)).map(nameKey));
  const taken = folder.results.flatMap((one) => (one.kind !== 'layer' && stay.has(nameKey(one.name)) ? [one.name] : []));
  if (taken.length) throw new Error(`Nothing was renamed or saved: some of the new names belong to files that keep them. Give those files another name in the same program, or take other names. They are: ${quoted(taken)}.`);
}

/** Given files that a program has saved a result under, by the key of their name. */
const savedAs = new WeakMap<KitFolder, Set<string>>();
/** Nobody loses a try over a name: what is saved under the name of a given file is the result of that file, and lies beside it. */
function besideGiven(folder: KitFolder, name: string): string {
  const used = savedAs.get(folder) ?? new Set<string>(), dot = name.lastIndexOf('.'), at = name.lastIndexOf('/') + 1, taken = [...folder.names, ...folder.results.flatMap((one) => (one.kind === 'layer' ? [] : [one.name]))];
  if (used.has(nameKey(name))) throw new Error(`This program has made “${name}” before. Give each file a name of its own.`);
  savedAs.set(folder, used.add(nameKey(name)));
  for (let n = 1; ; n += 1) {
    const end = `-new${n > 1 ? `-${n.toString()}` : ''}${name.slice(dot)}`, free = `${name.slice(0, at)}${name.slice(at, dot).slice(0, 240 - end.length)}${end}`;
    if (!findName(taken, free)) return free;
  }
}

/** The one place where a result gets its name: files that were handed in stay as they are, and no two results share a name. */
/** Files by which the box tells its host what stays and what a set still needs: the kit lays them there itself, and no program writes one. */
const isBoxOwn = (name: string): boolean => /^~(?:kept|plan)\//u.test(nameKey(name));
export function giveResult(folder: KitFolder, given: KitResult, endings: RegExp, writes: string): void {
  let result = given;
  if (given.kind !== 'layer') {
    let name = resultName(given.name);
    if (name === null) throw new Error(`“${String(given.name).slice(0, 300)}” is no name for a file here. Write 'name.ending' or 'folder/name.ending', at most two folders deep and 240 letters for each part; none begins with a point.`);
    if (isBoxOwn(name)) throw new Error(`“${name}” begins with a name that the box keeps for itself. Take another folder.`);
    if (!endings.test(name)) throw new Error(`“${name}”: ${writes}`);
    const moved = new Set(movesOf(folder).map(({ from }) => from));
    if (given.kind !== 'move' && findName(folder.names.filter((own) => !moved.has(own)), name)) name = besideGiven(folder, name);
    result = { ...given, name };
    const other = movesOf(folder).find((one) => nameKey(one.name) === nameKey(name));
    if (other) throw new Error(`“${name}” is the new name of “${other.from}” already: two files cannot share it. Take another name for one of them.`);
    if (findName(folder.results.flatMap((one) => (one.kind === 'layer' ? [] : [one.name])), name)) throw new Error(`This program has made “${name}” before. Give each file a name of its own.`);
  }
  const held = folder.results.reduce((sum, { bytes }) => sum + bytes.byteLength, result.bytes.byteLength);
  if (held > PROGRAM_BOX_LIMITS.resultBytes) throw new Error(`Results that wait in the box may hold 2 GB together, and a picture counts as it lies in memory, four bytes a pixel: there was room for the first ${folder.results.filter(({ bytes }) => bytes.length > 0).length.toString()} at once. In a loop write \`await savePicture(…)\` and \`await doc.saveCopy(…)\`: waiting lets each finished one out of the box.`);
  folder.results.push(result);
}
/** What a saving command gives back can be waited for, and nobody has to: whoever waits lets what is finished out of the box, so that a loop over one open file never fills it. */
export function waitable<T extends object | undefined>(folder: KitFolder, value: T): T & object {
  const wait = (done: (value: T) => unknown, failed: (error: unknown) => unknown): Promise<unknown> => (folder.makeRoom?.() ?? Promise.resolve()).then(() => done(value), failed);
  return Object.defineProperty({ ...value } as T & object, 'then', { enumerable: false, value: wait });
}
