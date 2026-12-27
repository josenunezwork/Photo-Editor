/** What Select Subject finds in a photo before it is asked, kept small until it is. It belongs to one state of one photo. */

/** All that a photo alone decides about its subject. */
export interface SubjectLook {
  /** The subject at the photo's own size, 0 to 255; null where there is none. */
  readonly alpha: Uint8Array | null;
  /** The same before its edge was fitted and looked over: Ask takes this one after a selection. */
  readonly refined: Uint8Array | null;
  /** What a person is told where there is none. */
  readonly refusal: string | null;
  readonly unsure: boolean;
  readonly finderUnavailable: boolean;
  readonly doubtfulForFinder: boolean;
  readonly realPortrait: boolean;
}

/** Runs of one value: the value, then how often, seven bits a byte with the low ones first. */
interface PackedMask { readonly length: number; readonly runs: Uint8Array }
type PackedLook = Omit<SubjectLook, 'alpha' | 'refined'> & { readonly alpha: PackedMask | null; readonly refined: PackedMask | null };

/** Pixels packed before the page gets a turn: about two milliseconds. */
const SLICE = 1_000_000;
/** A mask of nothing but soft hair would not get smaller; such a look is not kept, and the press looks for itself. */
const MOST_BYTES = 3_000_000;
/** States of photos kept for one canvas. */
const MOST_KEPT = 3;

/** Null where the mask stays large, or `signal` has stopped it. */
export async function packMask(mask: Uint8Array, signal: AbortSignal, breathe: () => Promise<void>): Promise<PackedMask | null> {
  let runs = new Uint8Array(65_536), size = 0, from = 0;
  for (let end = Math.min(SLICE, mask.length); from < mask.length; end = Math.min(end + SLICE, mask.length)) {
    while (from < end) {
      const value = mask[from]!;
      let to = from + 1;
      while (to < end && mask[to] === value) to += 1;
      if (size + 6 > runs.length) {
        if (size > MOST_BYTES) return null;
        const larger = new Uint8Array(runs.length * 2);
        larger.set(runs);
        runs = larger;
      }
      runs[size++] = value;
      let count = to - from;
      for (; count > 127; count >>>= 7) runs[size++] = (count & 127) | 128;
      runs[size++] = count;
      from = to;
    }
    if (from < mask.length) await breathe();
    if (signal.aborted) return null;
  }
  return { length: mask.length, runs: runs.slice(0, size) };
}

export function unpackMask({ length, runs }: PackedMask): Uint8Array {
  const mask = new Uint8Array(length);
  for (let i = 0, at = 0; i < runs.length;) {
    const value = runs[i++]!;
    let count = 0, shift = 0, byte = 0;
    do { byte = runs[i++]!; count |= (byte & 127) << shift; shift += 7; } while (byte > 127);
    if (value) mask.fill(value, at, at + count);
    at += count;
  }
  return mask;
}

/** By canvas, then by the photo's content key; `null` says that this state was looked at and is too large to keep. */
const kept = new WeakMap<object, Map<string, PackedLook | null>>();

export async function keepPreparedLook(scope: object, key: string, look: SubjectLook, signal: AbortSignal, breathe: () => Promise<void>): Promise<void> {
  const refined = look.refined && await packMask(look.refined, signal, breathe);
  const alpha = look.alpha === look.refined ? refined : look.alpha && await packMask(look.alpha, signal, breathe);
  if (signal.aborted) return;
  const looks = kept.get(scope) ?? new Map<string, PackedLook | null>();
  kept.set(scope, looks);
  looks.delete(key);
  looks.set(key, (look.alpha && !alpha) || (look.refined && !refined) ? null : { ...look, alpha, refined });
  while (looks.size > MOST_KEPT) looks.delete(looks.keys().next().value!);
}

export const hasPreparedLook = (scope: object, key: string): boolean => kept.get(scope)?.has(key) ?? false;

export function readPreparedLook(scope: object, key: string): SubjectLook | null {
  const look = kept.get(scope)?.get(key);
  if (!look) return null;
  const alpha = look.alpha && unpackMask(look.alpha);
  return { ...look, alpha, refined: look.refined === look.alpha ? alpha : look.refined && unpackMask(look.refined) };
}

/** Lets go of every look whose key `belongs` does not claim: those of photos that were closed. */
export function dropPreparedLooks(scope: object, belongs: (key: string) => boolean): void {
  const looks = kept.get(scope);
  for (const key of looks ? [...looks.keys()] : []) if (!belongs(key)) looks!.delete(key);
}
