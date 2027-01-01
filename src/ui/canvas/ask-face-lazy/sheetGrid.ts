/** Under a picture of the sheet stands its name. */
export const SHEET_GAP = 24, SHEET_NAME = 36, SHEET_LEAST = 200;

/** As large as they can be with all of them in sight; where they would get too small to judge, the sheet scrolls. */
export function sheetGrid(count: number, width: number, height: number): { readonly columns: number; readonly cell: number } {
  const wide = (columns: number): number => (width - (columns - 1) * SHEET_GAP) / columns;
  let best = { columns: 1, cell: 0 };
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns), cell = Math.floor(Math.min(wide(columns), (height - (rows - 1) * 2) / rows - SHEET_NAME));
    if (cell > best.cell) best = { columns, cell };
  }
  if (best.cell >= SHEET_LEAST) return best;
  const columns = Math.max(1, Math.min(count, Math.floor((width + SHEET_GAP) / (SHEET_LEAST + SHEET_GAP))));
  return { columns, cell: Math.max(1, Math.floor(wide(columns))) };
}
