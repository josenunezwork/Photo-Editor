/** A pasted table or a CSV/TSV text as rows and cells. It knows nothing of products and imports nothing: the closed box reads lists with it, too. */
const MAX_ROWS = 20_000;
const MAX_COLUMNS = 60;

export interface ListTable {
  /** Every row has the same number of cells. Blank rows are left out. */
  readonly rows: readonly (readonly string[])[];
  /** The 1-based line of the row in the list, counting rows, as a spreadsheet numbers them. */
  readonly lines: readonly number[];
  readonly cut: boolean;
  /** So many cells the first row has by itself. */
  readonly across: number;
  /** Amounts that a comma without quotes had parted, and that are one cell again. */
  readonly joined: readonly { readonly row: number; readonly at: number; readonly text: string }[];
  /** Rows that still have more cells than the first: somebody left out quotes, and nobody can tell for certain what belongs together. */
  readonly longer: readonly number[];
}

function parseWith(text: string, delimiter: string): { rows: string[][]; cut: boolean } {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, closed = false;
  const endCell = () => { if (row.length < MAX_COLUMNS) row.push(cell.trim()); cell = ''; closed = false; };
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') { cell += '"'; at += 1; }
      else { quoted = false; closed = true; }
      continue;
    }
    // A quote inside a cell is an inch mark; only one that opens the cell quotes it.
    if (char === '"' && !closed && cell.trim() === '') { quoted = true; cell = ''; continue; }
    if (char === delimiter) { endCell(); continue; }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && text[at + 1] === '\n') at += 1;
      endCell(); rows.push(row); row = [];
      if (rows.length >= MAX_ROWS) return { rows, cut: at < text.length - 1 };
      continue;
    }
    cell += char;
  }
  if (cell !== '' || row.length > 0 || closed) { endCell(); rows.push(row); }
  return { rows, cut: false };
}

/** An unclosed quote swallows the rest of the list, so such a text is read again with quotes as plain characters. */
function closesItsQuotes(text: string): boolean {
  let count = 0;
  for (let at = text.indexOf('"'); at >= 0; at = text.indexOf('"', at + 1)) count += 1;
  return count % 2 === 0;
}

/** What a comma between thousands parts into cells: "$1" and "299.00", or "1", "299" and "000 €". */
const BEGINS = /^(?:\p{L}{0,4}\p{Sc}\s?|\p{L}{2,4}\.?\s)?\d{1,3}$/u, GOES_ON = /^\d{3}$/u, ENDS = /^\d{3}(?:\.\d{1,2})?(?:\s?[\p{L}\p{Sc}.-]{1,4})?$/u;
/** A cell of a column for amounts; and the last part of one that can be nothing but money. */
const AMOUNT = /^(?:\p{L}{0,4}\.?\s?\p{Sc}?\s?)\d[\d.,'’\s]*(?:\s?[\p{L}\p{Sc}.-]{1,4})?$/u, IS_MONEY = /\.\d{1,2}|[\p{L}\p{Sc}]/u;
/** An amount so many times the largest of the others is more likely a price and another number. And with more cells too many nobody knows what belongs together. */
const TOO_LARGE = 300, MOST_EXTRA = 6;
const valueOf = (amount: string): number => Number(amount.replaceAll(/[^\d.]/gu, '').replace(/\.(?=.*\.)/gu, '')) || 0;

interface Way { readonly cells: readonly string[]; /** Which of them were joined, and the last part of each. */ readonly joined: readonly { readonly at: number; readonly last: string }[] }
/** Every way to read a row with so many cells fewer by taking the parts of amounts together. */
function waysToJoin(cells: readonly string[], extra: number): readonly Way[] {
  const [first, ...rest] = cells;
  if (first === undefined) return extra ? [] : [{ cells: [], joined: [] }];
  const behind = (own: string, last: string | null, ways: readonly Way[]): Way[] => ways.map((way) => ({ cells: [own, ...way.cells], joined: [...(last === null ? [] : [{ at: 0, last }]), ...way.joined.map((one) => ({ ...one, at: one.at + 1 }))] }));
  const ways = behind(first, null, waysToJoin(rest, extra));
  for (let more = 1; more <= Math.min(extra, rest.length) && BEGINS.test(first); more += 1) {
    const last = rest[more - 1]!;
    if (ENDS.test(last)) ways.push(...behind([first, ...rest.slice(0, more)].join(','), last, waysToJoin(rest.slice(more), extra - more)));
    if (!GOES_ON.test(last)) break;
  }
  return ways;
}

/** A price such as 1,299 that nobody put into quotes: it is one again where nothing else can be meant, and `longer` has the rows where something can. */
function withWholeAmounts(rows: readonly string[][], hasCommas: boolean): Pick<ListTable, 'across' | 'joined' | 'longer'> & { readonly rows: readonly (readonly string[])[] } {
  const across = rows[0]?.length ?? 0, joined: { row: number; at: number; text: string }[] = [], longer: number[] = [], own = rows.map((cells) => { let many = cells.length; while (many > across && !cells[many - 1]) many -= 1; return cells.slice(0, many); });
  const sound = own.slice(1).filter((cells) => cells.length === across);
  // A column holds amounts when each of its cells does, in all rows that have as many cells as the first, which may only name them.
  const largest = Array.from({ length: across }, (_, at) => { const filled = sound.map((cells) => cells[at]!).filter(Boolean); return filled.length > 0 && filled.every((cell) => AMOUNT.test(cell)) ? filled.reduce((most, cell) => Math.max(most, valueOf(cell)), 0) : null; });
  const fits = (way: Way): boolean => way.joined.every(({ at, last }) => { const most = largest[at]!; return most === null ? !sound.length && IS_MONEY.test(last) : valueOf(way.cells[at]!) <= most * TOO_LARGE; });
  const made = own.map((cells, row) => {
    const extra = cells.length - across, ways = hasCommas && extra > 0 && extra <= MOST_EXTRA ? waysToJoin(cells, extra).filter(fits) : [], [way] = ways.length === 1 ? ways : [];
    if (extra > 0 && !way) longer.push(row);
    for (const { at } of way?.joined ?? []) joined.push({ row, at, text: way!.cells[at]! });
    return way?.cells ?? cells;
  });
  return { across, joined, longer, rows: made };
}

export function parseListTable(raw: string): ListTable {
  const text = raw.replace(/^\ufeff/u, '');
  const usable = closesItsQuotes(text) ? text : text.replaceAll('"', '\u201d');
  // The separator that splits the first lines into the same number of cells most often.
  const sample = usable.slice(0, 20_000);
  let best = { delimiter: ',', score: 0 };
  for (const delimiter of ['\t', ',', ';', '|']) {
    const widths = parseWith(sample, delimiter).rows.filter(cells => cells.some(Boolean)).slice(0, 20).map(cells => cells.length);
    const width = Math.max(1, ...widths);
    const score = width === 1 ? 0 : widths.filter(count => count === widths[0]).length / widths.length + Math.min(width, 10) / 100;
    if (score > best.score) best = { delimiter, score };
  }
  const { rows, cut } = parseWith(usable, best.delimiter);
  const kept: string[][] = [], lines: number[] = [];
  rows.forEach((cells, index) => { if (cells.some(Boolean)) { kept.push(cells); lines.push(index + 1); } });
  const whole = withWholeAmounts(kept, best.delimiter === ','), width = whole.rows.reduce((most, cells) => Math.max(most, cells.length), 0);
  return { ...whole, rows: whole.rows.map(cells => [...cells, ...Array<string>(width - cells.length).fill('')]), lines, cut };
}

/** Why one of the `longer` rows is not taken, for the person whose list it is. */
export function tooManyCells({ across, rows }: Pick<ListTable, 'across' | 'rows'>, row: number): string {
  const cells = [...rows[row]!];
  while (cells.length > across && !cells.at(-1)) cells.pop();
  return `its line has ${cells.length.toString()} cells, and the first line has only ${across.toString()}: ${cells.map((cell) => `“${cell}”`).join(', ')}. A cell with a comma in it needs quotes around it`;
}
