/** A list as a person saved it, for cg.variants. It is read as everywhere in the app (kit/variants.ts), and no cell of it is lost without a word. */
import type { ListRow } from '@/lib/automation/programBox/kit/filledPattern';
import { readRows } from '@/lib/automation/programBox/kit/variants';
import { parseListTable } from '@/lib/library/products-lazy/listTable';

import { ToldFailure, type NamedTool } from '../pydesk/deskToolsPort';

/** Goes into the print of the call: raise it when a list is read in another way. */
const MADE = 2;
/** The app's reader takes so many cells of a line and no more. */
const MOST_COLUMNS = 60;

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
  const { columns, rows, unread } = await readRows({ readText: () => Promise.resolve(text) }, name, 'cg.variants'), { joined } = parseListTable(text);
  const first = text.trimStart().split(/[\r\n]/u, 1)[0]!, isCut = ['\t', ',', ';', '|'].some((one) => first.split(one).length > MOST_COLUMNS);
  return { columns, isCut, rows, joined: joined.map(({ at, row, text: own }) => ({ row: row - 1, column: columns[at]!, text: own })), wrong: [...unread].map(([row, why]) => ({ row, why })) };
}

export const rowsTool: NamedTool = ({ name, text }, [...none]) => (none.length || typeof text !== 'string' || text.length > 3_000_000 || typeof name !== 'string' || !name || name.length > 200 ? null : {
  args: { made: MADE, name, text }, sizes: () => [],
  make: async () => { try { return { value: { ...await listRead(name, text) }, blocks: [] }; } catch (error) { throw new ToldFailure((error as Error).message.replace(/ Read it with readText.*$/u, ' Give each column a name of its own.')); } },
});
