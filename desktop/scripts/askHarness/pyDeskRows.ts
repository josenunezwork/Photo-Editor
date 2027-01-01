/** A list as a person saved it, for cg.variants. It is read as everywhere in the app (kit/variants.ts), and no cell of it is lost without a word. */
import type { ListRow } from '@/lib/automation/programBox/kit/filledPattern';
import { readRows } from '@/lib/automation/programBox/kit/variants';
import { parseListTable } from '@/lib/library/products-lazy/listTable';

import { ToldFailure, type NamedTool } from '../pydesk/deskToolsPort';

/** Goes into the print of the call: raise it when a list is read in another way. */
const MADE = 2;
/** The app's reader takes so many cells of a line and no more; cg.variants takes no longer list; and with more cells too many in one line nobody knows what belongs together. */
const MOST_COLUMNS = 60, MOST_ROWS = 1000, MOST_EXTRA = 6;
/** What a comma between thousands parts into cells where nobody put quotes around it: "$1" and "299.00", or "1", "299" and "000 €". */
const BEGINS = /^(?:\p{L}{0,4}\p{Sc}\s?|\p{L}{2,4}\.?\s)?\d{1,3}$/u, GOES_ON = /^\d{3}$/u, ENDS = /^\d{3}(?:\.\d{1,2})?(?:\s?[\p{L}\p{Sc}.-]{1,4})?$/u;
/** A cell of a column for amounts; and the last part of one that can be nothing but money. */
const AMOUNT = /^(?:\p{L}{0,4}\.?\s?\p{Sc}?\s?)\d[\d.,'’\s]*(?:\s?[\p{L}\p{Sc}.-]{1,4})?$/u, IS_MONEY = /\.\d{1,2}|[\p{L}\p{Sc}]/u;
/** One that is so many times the largest of the others is more likely two cells: a price and a number without a head. */
const TOO_LARGE = 300;
const valueOf = (amount: string): number => Number(amount.replaceAll(/[^\d.]/gu, '').replace(/\.(?=.*\.)/gu, '')) || 0;

interface Way { readonly cells: readonly string[]; /** Which of them were joined, and the last part of each. */ readonly joined: readonly { readonly at: number; readonly last: string }[] }
/** Every way to read a line with so many cells fewer, by taking amounts together that lie in the text with a comma between their parts. */
function waysToJoin(cells: readonly string[], extra: number, text: string): readonly Way[] {
  const [first, ...rest] = cells;
  if (first === undefined) return extra ? [] : [{ cells: [], joined: [] }];
  const behind = (own: string, last: string | null, ways: readonly Way[]): Way[] => ways.map((way) => ({ cells: [own, ...way.cells], joined: [...(last === null ? [] : [{ at: 0, last }]), ...way.joined.map((one) => ({ ...one, at: one.at + 1 }))] }));
  const ways = behind(first, null, waysToJoin(rest, extra, text));
  for (let more = 1; more <= Math.min(extra, rest.length) && BEGINS.test(first); more += 1) {
    const last = rest[more - 1]!, own = [first, ...rest.slice(0, more)].join(',');
    if (ENDS.test(last) && text.includes(own)) ways.push(...behind(own, last, waysToJoin(rest.slice(more), extra - more, text)));
    if (!GOES_ON.test(last)) break;
  }
  return ways;
}

/** How many cells the first line has by itself: the app's reader makes every line as long as the longest. */
function cellsInHead(text: string, columns: readonly string[]): number {
  for (const { index } of text.matchAll(/\r\n?|\n|$/gu)) {
    const line = text.slice(0, index), isWhole = (line.split('"').length - 1) % 2 === 0, [heads] = isWhole ? parseListTable(line).rows : [];
    if (heads) return heads.every((head, at) => !head.trim() || head.trim() === columns[at]) ? heads.length : columns.length;
  }
  return columns.length;
}

export interface ListRead {
  readonly columns: readonly string[];
  readonly rows: readonly ListRow[];
  /** Amounts that lay in several cells and are one again, by the number of their row. */
  readonly joined: readonly { readonly row: number; readonly column: string; readonly text: string }[];
  /** Rows with more cells than the first line names, which nobody can read for certain. */
  readonly wrong: readonly { readonly row: number; readonly why: string }[];
  readonly isCut: boolean;
}
export async function listRead(name: string, text: string): Promise<ListRead> {
  const { columns: all, rows } = await readRows({ readText: () => Promise.resolve(text) }, name, 'cg.variants'), many = cellsInHead(text, all), columns = all.slice(0, many), isCut = all.length >= MOST_COLUMNS;
  const lines = rows.map((row) => { const cells = all.map((column) => row[column] ?? ''); while (cells.length > many && !cells.at(-1)) cells.pop(); return cells; }), sound = lines.filter(({ length }) => length === many);
  // A column holds amounts when each of its cells does, in all lines that have as many cells as the first.
  const largest = columns.map((_, at) => { const filled = sound.map((cells) => cells[at]!).filter(Boolean); return filled.length > 0 && filled.every((cell) => AMOUNT.test(cell)) ? Math.max(...filled.map(valueOf)) : null; });
  const fits = ({ cells, joined }: Way): boolean => joined.every(({ at, last }) => { const most = largest[at]!; return most === null ? !sound.length && IS_MONEY.test(last) : valueOf(cells[at]!) <= most * TOO_LARGE; });
  const made: ListRow[] = [], together: { row: number; column: string; text: string }[] = [], wrong: { row: number; why: string }[] = [], asRow = (cells: readonly string[]): ListRow => Object.fromEntries(columns.map((column, at) => [column, cells[at] ?? '']));
  for (const [row, cells] of lines.entries()) {
    const extra = cells.length - many, ways = extra > 0 && extra <= MOST_EXTRA && lines.length <= MOST_ROWS ? waysToJoin(cells, extra, text).filter(fits) : [], [way] = ways.length === 1 ? ways : [];
    if (extra > 0 && !way) wrong.push({ row, why: `its line has ${cells.length.toString()} cells, and the first line names only ${many.toString()} columns: ${cells.map((cell) => `“${cell}”`).join(', ')}. A cell with a comma in it needs quotes around it` });
    for (const { at } of way?.joined ?? []) together.push({ row, column: columns[at]!, text: way!.cells[at]! });
    made.push(asRow(way?.cells ?? cells));
  }
  return { columns, rows: made, joined: together, wrong, isCut };
}

export const rowsTool: NamedTool = ({ name, text }, [...none]) => (none.length || typeof text !== 'string' || text.length > 3_000_000 || typeof name !== 'string' || !name || name.length > 200 ? null : {
  args: { made: MADE, name, text }, sizes: () => [],
  make: async () => { try { return { value: { ...await listRead(name, text) }, blocks: [] }; } catch (error) { throw new ToldFailure((error as Error).message.replace(/ Read it with readText.*$/u, ' Give each column a name of its own.')); } },
});
