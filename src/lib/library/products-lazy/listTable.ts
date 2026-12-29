/** A pasted table or a CSV/TSV text as rows and cells. It knows nothing of products and imports nothing: the closed box reads lists with it, too. */
const MAX_ROWS = 20_000;
const MAX_COLUMNS = 60;

export interface ListTable {
  /** Every row has the same number of cells. Blank rows are left out. */
  readonly rows: readonly (readonly string[])[];
  /** The 1-based line of the row in the list, counting rows, as a spreadsheet numbers them. */
  readonly lines: readonly number[];
  readonly cut: boolean;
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
  const width = Math.max(0, ...kept.map(cells => cells.length));
  return { rows: kept.map(cells => [...cells, ...Array<string>(width - cells.length).fill('')]), lines, cut };
}
