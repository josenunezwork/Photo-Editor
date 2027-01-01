/**
 * Whether a layered file was made from nothing by a program here, and nobody laid it out by hand since. Such a file may be laid out anew in another
 * shape; that of a person keeps what they did. The file carries where its layers lay when it was saved: once one is moved, it is a person's.
 */
import type { LayerRecord, Resource } from './container';

/** Among the numbers that the format leaves to other programs. */
const ID = 4870;
interface Lies { readonly width: number; readonly height: number }
/** Four bytes: what is longer is blanked before a file goes into the box (hiddenNotes.ts). */
function printOf({ height, width }: Lies, records: readonly LayerRecord[]): Uint8Array {
  let print = 0x811c9dc5;
  for (const value of [width, height, ...records.flatMap(({ rect: { bottom, left, right, top } }) => [left, top, right, bottom])]) for (let shift = 0; shift < 32; shift += 8) print = Math.imul(print ^ ((value >> shift) & 255), 0x01000193);
  return Uint8Array.of(print >>> 24, print >>> 16, print >>> 8, print);
}

export const markOfMade = (size: Lies, records: readonly LayerRecord[]): Resource => ({ sig: '8BIM', id: ID, name: Uint8Array.of(0, 0), data: printOf(size, records) });
export const isMadeHere = (file: Lies & { readonly resources: readonly Resource[]; readonly records: readonly LayerRecord[] }): boolean => { const own = file.resources.find(({ id }) => id === ID)?.data; return own?.length === 4 && printOf(file, file.records).every((byte, at) => byte === own[at]); };
