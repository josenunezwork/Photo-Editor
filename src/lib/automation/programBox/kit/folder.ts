/** What the kit needs of the place it runs in. The program box hands files over by name and takes results back; nothing here can reach a disk. */
import { PROGRAM_BOX_LIMITS, type ProgramBoxFacts, type ProgramBoxOpenPicture, type ProgramBoxResultHead } from '@/lib/automation/programBox/programBox';

import type { AskTool } from './photoTools';
import type { Picture } from './pictures';

export type KitResult = ProgramBoxResultHead & { readonly bytes: Uint8Array };
export interface Lettering { readonly size: number; readonly color: string; readonly font: string; readonly bold: boolean }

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
  print(line: string): void;
  /** Asks the app for what works outside of the box (photoTools.ts). Absent where nothing may leave it. */
  readonly ask?: AskTool;
  readonly results: KitResult[];
}

export const quoted = (names: readonly string[]): string => (names.length ? `${names.slice(0, 40).map((name) => `“${name}”`).join(', ')}${names.length > 40 ? ` and ${(names.length - 40).toString()} more (print them to see all)` : ''}` : 'none');
const key = (name: string): string => name.normalize('NFC').toLowerCase();
export const findName = (names: readonly string[], wanted: string): string | undefined => {
  const plain = key(wanted.replace(/^\.\//u, ''));
  return names.find((name) => key(name) === plain);
};

const isWellNamed = (path: string): boolean => path.split('/').length <= 3 && path.split('/').every((part) => part !== '' && part.length <= 120 && !/^[.\s]|[\\:<>|?*"\p{Cc}\p{Cf}]|[.\s]$/u.test(part));

type Move = Extract<KitResult, { kind: 'move' }>;
export const movesOf = ({ results }: KitFolder): Move[] => results.filter((one): one is Move => one.kind === 'move');

/** Renames count together, so only the end of a program shows whether a name is free: its file has another one by then, or it stays. */
export function checkNames(folder: KitFolder): void {
  const moved = new Set(movesOf(folder).map(({ from }) => from)), stay = new Set(folder.names.filter((name) => !moved.has(name)).map(key));
  const taken = folder.results.flatMap((one) => (one.kind !== 'layer' && stay.has(key(one.name)) ? [one.name] : []));
  if (taken.length) throw new Error(`Nothing was renamed or saved: some of the new names belong to files that keep them. Give those files another name in the same program, or take other names. They are: ${quoted(taken)}.`);
}

/** The one place where a result gets its name: files that were handed in stay as they are, and no two results share a name. */
export function giveResult(folder: KitFolder, result: KitResult, endings: RegExp, writes: string): void {
  if (result.kind !== 'layer') {
    const { name } = result, dot = name.lastIndexOf('.');
    if (typeof name !== 'string' || !isWellNamed(name)) throw new Error(`“${String(name)}” is no name for a file here. Write 'name.ending' or 'folder/name.ending', at most two folders deep and 120 letters for each part, without \\ : < > | ? * ".`);
    if (!endings.test(name)) throw new Error(`“${name}”: ${writes}`);
    const moved = new Set(movesOf(folder).map(({ from }) => from)), other = movesOf(folder).find((one) => key(one.name) === key(name));
    if (result.kind !== 'move' && findName(folder.names.filter((own) => !moved.has(own)), name)) throw new Error(`“${name}” was handed in and stays as it is. Save under another name, like “${name.slice(0, dot)}-new${name.slice(dot)}”.`);
    if (other) throw new Error(`“${name}” is the new name of “${other.from}” already: two files cannot share it. Take another name for one of them.`);
    if (findName(folder.results.flatMap((one) => (one.kind === 'layer' ? [] : [one.name])), name)) throw new Error(`This program has made “${name}” before. Give each file a name of its own.`);
  }
  const held = folder.results.reduce((sum, { bytes }) => sum + bytes.byteLength, result.bytes.byteLength);
  if (held > PROGRAM_BOX_LIMITS.resultBytes) throw new Error(`Results that wait in the box may hold 2 GB together, and a picture counts as it lies in memory, four bytes a pixel: there is room for ${folder.results.filter(({ bytes }) => bytes.length > 0).length.toString()} like these at once. Read one file, save its result, then read the next: what is saved leaves the box before a file is read. Or make them smaller.`);
  folder.results.push(result);
}
