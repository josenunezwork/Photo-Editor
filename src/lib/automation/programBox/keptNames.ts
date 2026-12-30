/**
 * What a program keeps for the next one lies among its files, under names no given file has: `~kept/NAME.png` with its facts beside it, or
 * `~kept/NAME.json` alone. Only the free way of working hands these in (askDesk/desk.ts); its list is always there, also when it is empty.
 */
export const KEPT = '~kept/';
export const KEPT_LIST = `${KEPT}~list.json`;
export const isKeptName = (name: string): boolean => name.startsWith(KEPT);
/** Kept twice in one program, the later one counts: each gets a number of its own on the way out. */
export const outName = (name: string, n: number, ending: 'png' | 'json'): string => `${KEPT}${name}~${n.toString()}.${ending}`;
export const nameOfOut = (path: string): string | null => /^~kept\/(.+)~\d+\.(?:png|json)$/u.exec(path)?.[1] ?? null;
/** Beside a picture: where it lay, on what it stands, and which step of a photo tool it still is. */
export interface KeptFacts { /** Of a rough cut: where it is not right yet. */ readonly wrong?: readonly { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly what: string; readonly say: string }[]; /** Kept after a stand-in was handed out, so it may hold one. */ readonly mayStandIn?: true; readonly left: number; readonly top: number; readonly foot?: number; readonly cutOff?: readonly string[]; readonly name?: string; readonly step?: string; /** One number for each pixel, kept as a gray picture. */ readonly isMask?: true; /** Of a mask: how large its picture was, and a print of it, for that may be another one by now. */ readonly was?: { readonly width: number; readonly height: number; readonly print: number }; /** The file a mask is of. */ readonly of?: string }
export type KeptSaid = { readonly is: 'picture'; readonly facts: KeptFacts } | { readonly is: 'value'; readonly value: unknown; readonly mayStandIn?: true } | { readonly is: 'gone' };
