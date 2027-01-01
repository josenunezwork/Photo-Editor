/**
 * What a program keeps for the next one lies among its files, under names no given file has: `~kept/NAME.png` with its facts beside it, or
 * `~kept/NAME.json` alone. Only the free way of working hands these in (askDesk/desk.ts); its list is always there, also when it is empty.
 */
import { PROGRAM_BOX_LIMITS } from './programBox';

export const KEPT = '~kept/';
export const KEPT_LIST = `${KEPT}~list.json`;
/** Which picture lies under which name, by the key of the line that made it: what `KEPT_LIST` holds. */
export type KeptLines = Readonly<Record<string, string>>;
/** What a line knows besides its picture (kit/lineKept.ts), by its key. No name a program can give begins so. */
const LINE = '~line ';
export const lineFile = (key: string): string => `${LINE}${key}`;
export const lineKeyIn = (name: string): string | null => (name.startsWith(LINE) ? name.slice(LINE.length) : null);
/**
 * How heavy the things on the shelf are, by their names: a program that keeps more counts on from there. It stands among the names of the
 * shelf's files as one that no program can give, for `keep` waits for nothing and so can read no file.
 */
const HELD = `${KEPT}~held `;
export const heldName = (held: ReadonlyMap<string, number>): string => `${HELD}${JSON.stringify([...held])}`;
export const heldIn = (names: readonly string[]): Map<string, number> => {
  const told = names.find((name) => name.startsWith(HELD));
  return new Map(told === undefined ? [] : JSON.parse(told.slice(HELD.length)) as [string, number][]);
};
/** A picture weighs four bytes for each pixel in a box, a mask one, and a value about eight for each letter it is written with. */
export const weighs = { picture: ({ height, width }: { readonly height: number; readonly width: number }): number => width * height * 4, mask: ({ height, width }: { readonly height: number; readonly width: number }): number => width * height, value: (written: string): number => written.length * 8 } as const;
/** Of what a box can hold, half may be kept things: a program works in the other half. */
export const MOST_KEPT = PROGRAM_BOX_LIMITS.memoryBytes / 2;
export const isKeptName = (name: string): boolean => name.startsWith(KEPT);
/** Kept twice in one program, the later one counts: each gets a number of its own on the way out. */
export const outName = (name: string, n: number, ending: 'png' | 'json'): string => `${KEPT}${name}~${n.toString()}.${ending}`;
export const nameOfOut = (path: string): string | null => /^~kept\/(.+)~\d+\.(?:png|json)$/u.exec(path)?.[1] ?? null;
/** The name under which a picture that is saved as this file lies on the shelf: `kept('mug')` is what was saved as "shop/mug.jpg". One that was found has its number, and no file takes that. */
export const savedName = (file: string): string => {
  const plain = (file.split('/').at(-1) ?? '').trim().replace(/\.(?:png|jpe?g|webp|tiff?)$/iu, '').replace(/[^\p{L}\p{N} _.-]+/gu, '-').replace(/^[^\p{L}\p{N}]+/u, '').slice(0, 56).trim();
  return !plain ? 'picture' : /^found\d+$/iu.test(plain) ? `file ${plain}` : plain;
};
/** What came out of one photo of several, at the desk: `result-mug` of "shop/mug.jpg". */
export const resultOfPhoto = (photo: string): string => savedName(`result-${photo.split('/').at(-1)!}`);
/** Beside a picture: where it lay, on what it stands, and which step of a photo tool it still is. */
export interface KeptFacts { /** The line that made it, by its key. */ readonly line?: string; /** Of a rough cut: where it is not right yet. */ readonly wrong?: readonly { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly what: string; readonly say: string }[]; /** Kept after a stand-in was handed out, so it may hold one. */ readonly mayStandIn?: true; readonly left: number; readonly top: number; readonly foot?: number; readonly cutOff?: readonly string[]; readonly name?: string; /** The file it is for, where a program saved it for the owner and did not only keep it. */ readonly savedAs?: string; /** What its file is pressed with, from 1 to 100, where it was asked to be light. */ readonly quality?: number; readonly step?: string; /** One number for each pixel, kept as a gray picture. */ readonly isMask?: true; /** Of a mask: how large its picture was, and a print of it, for that may be another one by now. */ readonly was?: { readonly width: number; readonly height: number; readonly print: number }; /** The file a mask is of. */ readonly of?: string }
export type KeptSaid = { readonly is: 'picture'; readonly facts: KeptFacts } | { readonly is: 'value'; readonly value: unknown; readonly mayStandIn?: true } | { readonly is: 'gone' };
