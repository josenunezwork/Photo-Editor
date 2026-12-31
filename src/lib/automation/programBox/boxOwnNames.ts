/**
 * Files by which the box tells its host what stays for the next program and what a set still needs: kept things (keptNames.ts) and the plan of a
 * set (kit/setPlan.ts). The kit lays them there itself and lets no program save under such a name (kit/folder.ts). A program that goes behind the
 * kit can write any name and any bytes, so the host holds each one to the few forms the kit gives them, before it reads a letter of it.
 */
import { isRecord } from '@/lib/guards';

import { nameKey } from './fileNames';

/** However it is written: on a Mac “~KEPT/x” is the same folder. */
export const isBoxOwnName = (name: string): boolean => /^~(?:kept|plan)(?:\/|$)/u.test(nameKey(name));

/** A name as `keep` takes it, or as it makes one of a file's; with a word before it a recipe or something learned. What the host lays there itself, such as `~brand` and `~project`, no program gives. */
const KEPT_FORM = /^~kept\/(?:~recipe |~learned )?[\p{L}\p{N}][\p{L}\p{N} _.-]{0,79}~\d+\.(?:json|png)$/u, LINE_FORM = /^~kept\/~line [\w+-]{1,80}~\d+\.json$/u, PLAN_FORM = '~plan/set.json';
/** The host reads these whole, in the app's own process: 300 MB of them held it up for over 20 seconds. The kit takes a value of 400,000 letters at most. */
const MOST_KEPT_BYTES = 2 * 1024 * 1024, MOST_PLAN_BYTES = 8 * 1024 * 1024;

/** Why a result with such a name is none of the kit's; null when it may be one. Asked before its bytes are taken in. */
export function whyNotBoxOwn({ kind, name }: { readonly kind: string; readonly name: string }, bytes: number): string | null {
  if (!isBoxOwnName(name)) return null;
  if (kind === 'picture' && name.endsWith('.png') && KEPT_FORM.test(name)) return null;
  if (kind !== 'file' || !name.endsWith('.json')) return 'a name that the box keeps for itself';
  if (LINE_FORM.test(name)) return null;
  const most = KEPT_FORM.test(name) ? MOST_KEPT_BYTES : name === PLAN_FORM ? MOST_PLAN_BYTES : null;
  return most === null ? 'a name that the box keeps for itself' : bytes > most ? 'too long to be kept' : null;
}

/** The state of a line (kit/lineKept.ts) begins with the length of its words, then the words. The host reads those, too, so one without them is refused. */
export function isLineState(bytes: Uint8Array): boolean {
  const long = bytes.byteLength > 4 ? new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0) : 0;
  if (long < 2 || long > MOST_KEPT_BYTES || 4 + long > bytes.byteLength) return false;
  try { return isRecord(JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + long)))); } catch { return false; }
}
export const isLineName = (name: string): boolean => LINE_FORM.test(name);
