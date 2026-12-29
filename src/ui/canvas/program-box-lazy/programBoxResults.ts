/** A program's results that are no layers: named so that none has the name of a file that was handed in, and saved by a press. */
import type { ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';
import { downloadBlob } from '@/lib/export/exportFormats';
import { encodeExactPngInWorker } from '@/lib/export/encoderWorker';
import { csvCell } from '@/lib/library/products-lazy/productListTable';

type Table = Extract<ProgramBoxResult, { readonly kind: 'table' }>;

const withCopy = (name: string): string => name.replace(/(\.[^.]*)?$/u, end => ` copy${end}`);

/** Adds one file's results to those of the files before it: tables with the same columns become one, with the file's name in front. */
export function gatherResults(all: ProgramBoxResult[], own: readonly ProgramBoxResult[], fileName: string, handedIn: readonly string[]): void {
  const taken = new Set([...handedIn, ...all.map(one => ('name' in one ? one.name : ''))].map(name => name.toLowerCase()));
  for (const result of own) {
    if (result.kind === 'table') {
      const columns = ['File', ...result.columns], rows = result.rows.map(row => [fileName, ...row]);
      const at = all.findIndex(one => one.kind === 'table' && one.columns.join('\n') === columns.join('\n'));
      if (at < 0) all.push({ ...result, columns, rows });
      else all[at] = { ...all[at] as Table, rows: [...(all[at] as Table).rows, ...rows] };
      continue;
    }
    let { name } = result;
    if (result.kind === 'photoshop' && !/\.ps[db]$/iu.test(name)) name += '.psd';
    while (taken.has(name.toLowerCase())) name = withCopy(name);
    taken.add(name.toLowerCase());
    all.push({ ...result, name });
  }
}

export function nameOfResult(result: ProgramBoxResult): string {
  if (result.kind === 'table') return `Table, ${String(result.rows.length)} ${result.rows.length === 1 ? 'row' : 'rows'}`;
  return result.kind === 'photoshop' ? result.name : `${result.name}, ${String(result.width)} × ${String(result.height)}`;
}

/** Words out of a file are never a formula (`csvCell`); a number stays a number, a negative one, too. */
const cellText = (cell: string | number): string => (typeof cell === 'number' ? String(cell) : csvCell(cell));

export function saveResult(result: ProgramBoxResult): void {
  if (result.kind === 'layer') return;
  if (result.kind === 'table') {
    const lines = [result.columns, ...result.rows].map(row => row.map(cellText).join(','));
    void downloadBlob(new Blob([`\ufeff${lines.join('\r\n')}\r\n`], { type: 'text/csv' }), 'Table.csv');
  } else if (result.kind === 'photoshop') void downloadBlob(new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: 'image/vnd.adobe.photoshop' }), result.name);
  else void savePicture(result);
}

async function savePicture({ name, width, height, bytes }: Extract<ProgramBoxResult, { readonly kind: 'picture' }>): Promise<void> {
  void downloadBlob(new Blob([await encodeExactPngInWorker({ width, height, data: bytes }) as Uint8Array<ArrayBuffer>], { type: 'image/png' }), `${name.replace(/\.(?:png|jpe?g|webp)$/iu, '')}.png`);
}
