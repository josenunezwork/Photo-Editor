/**
 * A long list of variants made in several boxes: which rows go into which program, so that the clock, the count and the weight of one box
 * hold, every core works, and a row that is made already is not made again. Each file is the one that a single program would give
 * (`variants` with its `part`, variants.ts).
 */
import type { ListRow } from './filledPattern';
import { photosFor } from './intoPlace';
import { PLAN } from './setPlan';

/** The rows that one box is to make, by their place in the list: a file of the host among the given ones, which only the kit reads. */
export const PART_FILE = `${PLAN}part.json`;
/** Variants that one program makes, a row counting once for each of its sizes: words alone take about a fifth of a second each, and a box has a minute after its last new file. */
export const MOST_A_PROGRAM = 100;
export const rowsAProgram = (sizes: number): number => Math.max(1, Math.floor(MOST_A_PROGRAM / Math.max(1, sizes)));

export function partIn(bytes: Uint8Array): number[] | null {
  let said: unknown;
  try { said = JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  const rows: unknown = typeof said === 'object' && said !== null && 'rows' in said ? said.rows : null;
  return Array.isArray(rows) && rows.every((one): one is number => Number.isInteger(one) && one >= 0) ? rows : null;
}
export const partBytes = (rows: readonly number[]): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify({ rows }));

/** The photos that a row names among the given files, as one word: rows with the same word read the same photos. */
export const photosOfRow = (names: readonly string[], row: ListRow): string => [...new Set(Object.values(row).flatMap((cell) => photosFor(names, cell)))].sort().join('\n');

/**
 * The rows that are still to be made, in parts of one program each. They are sorted by their photos, so that each photo is read and cut
 * out once, and the rows of one photo stay in one part where they fit.
 */
export function chunksOf(photos: readonly string[], todo: readonly number[], most: number): number[][] {
  const sorted = [...todo].sort((a, b) => (photos[a]! < photos[b]! ? -1 : photos[a]! > photos[b]! ? 1 : a - b)), parts: number[][] = [];
  let part: number[] = [];
  for (let from = 0, to = 1; from < sorted.length; from = to, to += 1) {
    while (to < sorted.length && photos[sorted[to]!] === photos[sorted[from]!]) to += 1;
    if (part.length && part.length + to - from > most) { parts.push(part); part = []; }
    for (const row of sorted.slice(from, to)) { if (part.length === most) { parts.push(part); part = []; } part.push(row); }
  }
  return part.length ? [...parts, part] : parts;
}

/** The rows that show most of what can go wrong, made before the rest: the first, the one with the longest words, and the one whose photo is widest for its height. */
export function sampleRows(rows: readonly ListRow[], shapeOf: (row: ListRow) => number | null = () => null): number[] {
  const most = (of: (row: ListRow) => number | null): number[] => { let at = -1, best = -Infinity; for (const [n, row] of rows.entries()) { const own = of(row); if (own !== null && own > best) { best = own; at = n; } } return at < 0 ? [] : [at]; };
  return rows.length ? [...new Set([0, ...most((row) => Math.max(0, ...Object.values(row).map(({ length }) => length))), ...most(shapeOf)])] : [];
}

/**
 * All that decides one file, as one word for the record of what is made: one changed price makes one file anew. `put`: which layer took
 * which column, as `variants` says it; that is reckoned from the whole list, so a list that pairs otherwise makes every file anew.
 */
export const variantKey = (of: { readonly pattern: string; readonly put: string; readonly row: ListRow; readonly size: string; readonly name: string; /** The prints of the photos that the row names. */ readonly photos: readonly string[] }): string => JSON.stringify([of.pattern, of.put, Object.entries(of.row).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), of.size, of.name, of.photos]);
