/** A program's results that are no layers: named so that none has the name of a file that was handed in, and saved by a press. */
import { NO_ROOM_LEFT, PROGRAM_BOX_LIMITS, ProgramBoxError, type ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';
import { encodeExactPngInWorker } from '@/lib/export/encoderWorker';
import { saveToDownloads } from '@/lib/export/saveToDownloads';
import { csvCell } from '@/lib/library/products-lazy/productListTable';

/** The disk holds "Photo.psd", "photo.psd" and another Unicode form of it to be one file. */
const nameKey = (name: string): string => name.normalize('NFC').toLowerCase();
/** The name itself, or the first of "name 2", "name 3" … that nobody has. `next` keeps two hundred equal names from being counted again and again. */
function freeName(name: string, taken: Set<string>, next: Map<string, number>): string {
  const [, stem = name, ending = ''] = /^(.*?)(\.[^.]*)?$/u.exec(name) ?? [], key = nameKey(name);
  let free = name;
  for (let at = next.get(key) ?? 2; taken.has(nameKey(free)); at++) { free = `${stem} ${String(at)}${ending}`; next.set(key, at + 1); }
  taken.add(nameKey(free));
  return free;
}

/** What a result weighs in memory. A table has no bytes of its own, but its words are held all the same. */
const weightOf = (result: ProgramBoxResult): number => result.bytes.byteLength + (result.kind === 'table' ? result.rows.reduce((sum, row) => sum + row.reduce<number>((all, cell) => all + 16 + (typeof cell === 'string' ? 2 * cell.length : 0), 32), 0) : 0);

/** Adds one file's results to those of the files before it: tables with the same columns become one, with the file's name in front. */
export function gatherResults(all: ProgramBoxResult[], own: readonly ProgramBoxResult[], fileName: string, handedIn: readonly string[], next = new Map<string, number>()): void {
  const taken = new Set([...handedIn, ...all.map(one => ('name' in one ? one.name : ''))].map(nameKey));
  for (const result of own) {
    if (result.kind === 'table') {
      const columns = ['File', ...result.columns], rows = result.rows.map(row => [fileName, ...row]);
      const at = all.findIndex(one => one.kind === 'table' && one.columns.join('\n') === columns.join('\n'));
      if (at < 0) all.push({ ...result, columns, rows });
      else (all[at] as unknown as { readonly rows: unknown[] }).rows.push(...rows);
      continue;
    }
    const name = result.kind === 'photoshop' && !/\.ps[db]$/iu.test(result.name) ? `${result.name}.psd` : result.name;
    all.push({ ...result, name: freeName(name, taken, next) });
  }
}

/** A layer has no photo to go on when the program ran on a Photoshop file; as a picture it can be saved. */
const asSavable = (result: ProgramBoxResult): ProgramBoxResult => (result.kind === 'layer' ? { kind: 'picture', name: result.name, width: result.width, height: result.height, bytes: result.bytes } : result);

export interface FilesOutcome {
  readonly skipped: readonly { readonly name: string; readonly error: ProgramBoxError }[];
  /** The last file that ran, when the ones after it did not because one run holds no more. */
  readonly fullAfter: { readonly name: string; readonly done: number } | null;
}

/** What a run may hold: memory, and so many rows and saves as a person can still look at. */
const MOST = { bytes: PROGRAM_BOX_LIMITS.resultBytes, results: 2_000, files: 200 } as const;
/** Of files that fail before any was right, so many are tried: then it is the program, not the files. */
const TRIES = 3;

/**
 * Runs the program on one file after the other and gathers in `found`. A file that fails is left out and named, and the
 * others still run. Throws when the person stopped, the box cannot be opened, or the first files all failed.
 */
export async function runOnFiles(port: ProgramBoxPort, files: readonly File[], program: string, found: ProgramBoxResult[], signal: AbortSignal, onFile: (at: number) => void, most: { readonly bytes: number; readonly results: number; readonly files: number } = MOST): Promise<FilesOutcome> {
  const names = files.map(({ name }) => name), skipped: { name: string; error: ProgramBoxError }[] = [], next = new Map<string, number>();
  let held = 0;
  for (const [at, file] of files.entries()) {
    onFile(at);
    try {
      if (file.size > PROGRAM_BOX_LIMITS.itemBytes) throw new ProgramBoxError('input');
      const bytes = await file.arrayBuffer().catch(() => { throw new ProgramBoxError('input'); });
      const own = (await runProgramInBox(port, {
        file: { name: file.name, kind: 'photoshop', width: 0, height: 0, layers: [] }, bytes: new Uint8Array(bytes), program, readLayer: () => Promise.resolve(null), room: most.bytes - held,
      }, signal)).map(asSavable);
      held += own.reduce((sum, one) => sum + weightOf(one), 0);
      gatherResults(found, own, file.name, names, next);
    } catch (thrown) {
      const error = thrown instanceof ProgramBoxError ? thrown : new ProgramBoxError('crashed');
      if (signal.aborted || error.code === 'cancelled' || error.code === 'busy' || error.code === 'unavailable') throw error;
      if (error.code === 'result' && error.detail === NO_ROOM_LEFT && held > 0) return { skipped, fullAfter: { name: files[at - 1]!.name, done: at } };
      skipped.push({ name: file.name, error });
      if (skipped.length > at && (at + 1 >= TRIES || at + 1 === files.length)) throw error;
    }
    if (at + 1 < files.length && (held >= most.bytes || found.length >= most.results || at + 1 >= most.files)) return { skipped, fullAfter: { name: file.name, done: at + 1 } };
  }
  return { skipped, fullAfter: null };
}

export function nameOfResult(result: ProgramBoxResult): string {
  if (result.kind === 'table') return `Table, ${String(result.rows.length)} ${result.rows.length === 1 ? 'row' : 'rows'}`;
  return result.kind === 'photoshop' ? result.name : `${result.name}, ${String(result.width)} × ${String(result.height)}`;
}

/** Words out of a file are never a formula (`csvCell`); a number stays a number, a negative one, too. */
const cellText = (cell: string | number): string => (typeof cell === 'number' ? String(cell) : csvCell(cell));

/** Settles when the file lies in Downloads; throws words for the person when it does not. */
export async function saveResult(result: ProgramBoxResult): Promise<void> {
  if (result.kind === 'layer') return;
  if (result.kind === 'table') {
    const lines = [result.columns, ...result.rows].map(row => row.map(cellText).join(','));
    await saveToDownloads(new Blob([`\ufeff${lines.join('\r\n')}\r\n`], { type: 'text/csv' }), 'Table.csv');
  } else if (result.kind === 'photoshop') await saveToDownloads(new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: 'image/vnd.adobe.photoshop' }), result.name);
  else await savePicture(result);
}

async function savePicture({ name, width, height, bytes }: Extract<ProgramBoxResult, { readonly kind: 'picture' }>): Promise<void> {
  await saveToDownloads(new Blob([await encodeExactPngInWorker({ width, height, data: bytes }) as Uint8Array<ArrayBuffer>], { type: 'image/png' }), `${name.replace(/\.(?:png|jpe?g|webp)$/iu, '')}.png`);
}

/** One after the other, so that two hundred files are never encoded and held at once. */
export async function saveResults(results: readonly ProgramBoxResult[], onFile: (at: number) => void): Promise<void> {
  for (const [at, result] of results.entries()) { onFile(at); await saveResult(result); }
}
