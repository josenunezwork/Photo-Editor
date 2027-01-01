/** The rows of one job: lines of `rows.jsonl` in its folder, told to whoever waits once they are written. */
import { appendFileSync, readFileSync, truncateSync } from 'node:fs';
import { join } from 'node:path';

import { isDeskJobOver, isDeskRow, lineOfRow, rowsOfLines, type AnyDeskRow } from '../../desktop/scripts/pydesk/deskRows';
import { DESKTOP_MOST_DESK_ROWS, type DesktopDeskRows } from '../../src/lib/platform/host/desktopBridgeContract';

export interface JobRows {
  readonly all: () => readonly AnyDeskRow[];
  readonly isOver: () => boolean;
  /** After the last row of a job nothing is written: a tool may come back long after it was stopped. */
  readonly tell: (row: AnyDeskRow) => void;
  /** The rows from there on, or after `waitMs` none. */
  readonly from: (from: number, waitMs: number) => Promise<DesktopDeskRows>;
  /** Where its last row could not be written, such as on a full disk: nobody waits for more. */
  readonly giveUp: () => void;
}

export function jobRows(folder: string, onRow: (row: AnyDeskRow, at: number) => void = () => undefined): JobRows {
  const path = join(folder, 'rows.jsonl'), waiting = new Set<() => void>();
  let text = '';
  try { text = readFileSync(path, 'utf8'); } catch { /* It has told nothing yet. */ }
  const rows = [...rowsOfLines(text).rows], whole = text.slice(0, text.lastIndexOf('\n') + 1);
  let isGivenUp = false, isTorn = whole !== text;
  const wake = (): void => { for (const one of [...waiting]) one(); }, isOver = (): boolean => isGivenUp || isDeskJobOver(rows);
  return {
    all: () => rows, isOver,
    tell: (row) => {
      if (isOver()) return;
      if (!isDeskRow(row)) throw new Error(`This is no row of a job: ${JSON.stringify(row).slice(0, 300)}`);
      // Half a line of a host that went down would swallow the next one.
      if (isTorn) { truncateSync(path, Buffer.byteLength(whole)); isTorn = false; }
      appendFileSync(path, lineOfRow(row));
      rows.push(row);
      onRow(row, rows.length - 1);
      wake();
    },
    giveUp: () => { isGivenUp = true; wake(); },
    from: async (from, waitMs) => {
      if (rows.length <= from && !isOver() && waitMs > 0) {
        await new Promise<void>((done) => { const come = (): void => { clearTimeout(timer); waiting.delete(come); done(); }, timer = setTimeout(come, waitMs); waiting.add(come); });
      }
      const some = rows.slice(from, from + DESKTOP_MOST_DESK_ROWS), next = Math.min(from, rows.length) + some.length;
      return { rows: some, next, isOver: isOver() && next === rows.length };
    },
  };
}
