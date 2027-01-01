/** The rows of one job: lines of `rows.jsonl` in its folder, told to whoever waits once they are written. */
import { closeSync, constants, existsSync, fstatSync, ftruncateSync, openSync, readSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';

import { DESKTOP_MOST_DESK_ROWS, type DesktopDeskRows } from '@/lib/platform/host/desktopBridgeContract';

import { isDeskJobOver, isDeskRow, lineOfRow, rowsOfLines, type AnyDeskRow, type DeskStoppedRow } from '../../desktop/scripts/pydesk/deskRows';
import { ROWS_MOST } from './jobLimits';

/** A program can have as much told as it likes: past the limit the job ends. Its words are for the person. */
export class TooMuchTold extends Error {}

export interface JobRows {
  readonly all: () => readonly AnyDeskRow[];
  readonly isOver: () => boolean;
  /** After the last row of a job nothing is written: a tool may come back long after it was stopped. */
  readonly tell: (row: AnyDeskRow) => void;
  /** The rows from there on, as many as go into one reply, or after `waitMs` none. */
  readonly from: (from: number, waitMs: number) => Promise<DesktopDeskRows>;
  /** Where its last row could not be written, such as on a full disk. It is told to whoever reads now, and the job bears another mark, which takes no room: so it is over the next time, too. */
  readonly tellUnwritten: (last: AnyDeskRow) => void;
}

/** What the job was started with (deskJobs.ts). Under the other name it is over, whatever its rows say. */
export const JOB_FILE = 'job.json', JOB_OVER_FILE = 'job.over.json';

/** The file itself, never what a link in its place leads to. Null where there is none yet. */
function textIn(path: string): { readonly text: string; readonly isWhole: boolean } | null {
  let file: number;
  try { file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  try {
    // The last row goes in also where the others have filled the file.
    const { size } = fstatSync(file), most = ROWS_MOST.job + ROWS_MOST.row, bytes = Buffer.alloc(Math.min(size, most));
    let read = 0;
    for (let more = -1; more !== 0 && read < bytes.length; read += more) more = readSync(file, bytes, read, bytes.length - read, read);
    return { text: bytes.toString('utf8', 0, read), isWhole: size <= most };
  } finally { closeSync(file); }
}

/** Throws where the file of a job's rows is there and cannot be read: that it has told nothing would have it run again. */
export function jobRows(folder: string, onRow: (row: AnyDeskRow, at: number) => void = () => undefined): JobRows {
  const path = join(folder, 'rows.jsonl'), waiting = new Set<() => void>(), { isWhole, text } = textIn(path) ?? { isWhole: true, text: '' };
  const rows = [...rowsOfLines(text).rows], sizes = rows.map((row) => Buffer.byteLength(lineOfRow(row))), whole = text.slice(0, text.lastIndexOf('\n') + 1);
  let hasEnd = isDeskJobOver(rows), isTorn = whole !== text, filled = Buffer.byteLength(whole);
  const keep = (row: AnyDeskRow, size: number): void => { rows.push(row); sizes.push(size); hasEnd = isDeskJobOver([row]); };
  // Whoever reads finds a last row in every job that is over. A file beyond every limit is not ours to go on with.
  if (!hasEnd && (!isWhole || existsSync(join(folder, JOB_OVER_FILE)))) {
    const last: DeskStoppedRow = { is: 'stopped', at: Date.now(), by: 'trouble', why: isWhole ? 'It ended, and why could not be written down.' : 'It told more than a job may tell.' };
    keep(last, Buffer.byteLength(lineOfRow(last)));
  }
  const wake = (): void => { for (const one of [...waiting]) one(); }, isOver = (): boolean => hasEnd;
  return {
    all: () => rows, isOver,
    tell: (row) => {
      if (isOver()) return;
      if (!isDeskRow(row)) throw new Error(`This is no row of a job: ${JSON.stringify(row).slice(0, 300)}`);
      const line = lineOfRow(row), size = Buffer.byteLength(line);
      if (size > ROWS_MOST.row) throw new TooMuchTold('The program told more at once than a job may tell, so it was ended.');
      if (filled + size > ROWS_MOST.job && !isDeskJobOver([row])) throw new TooMuchTold('The program told more than a job may tell, so it was ended.');
      // Half a line of a host that went down would swallow the next one.
      const file = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW);
      try {
        if (isTorn) ftruncateSync(file, filled);
        isTorn = true;
        if (writeSync(file, line) < size) throw new Error('There was no room for all of a row.');
        isTorn = false;
      } finally { closeSync(file); }
      filled += size;
      keep(row, size);
      onRow(row, rows.length - 1);
      wake();
    },
    tellUnwritten: (last) => {
      if (isOver()) return;
      keep(last, Buffer.byteLength(lineOfRow(last)));
      onRow(last, rows.length - 1);
      wake();
      renameSync(join(folder, JOB_FILE), join(folder, JOB_OVER_FILE));
    },
    from: async (from, waitMs) => {
      if (rows.length <= from && !isOver() && waitMs > 0) {
        await new Promise<void>((done) => { const come = (): void => { clearTimeout(timer); waiting.delete(come); done(); }, timer = setTimeout(come, waitMs); waiting.add(come); });
      }
      let next = Math.min(from, rows.length), bytes = 0;
      const first = next;
      while (next < rows.length && next - first < DESKTOP_MOST_DESK_ROWS && (next === first || bytes + sizes[next]! <= ROWS_MOST.reply)) { bytes += sizes[next]!; next += 1; }
      return { rows: rows.slice(first, next), next, isOver: isOver() && next === rows.length };
    },
  };
}
