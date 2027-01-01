/** The rows of a job of the Python desk as lines of a file. The shapes stand in `src/lib/deskWire.ts`, since the window may not import from here, and come through the bridge contract, the one way into `src/`. */
import { isDeskRow, type AnyDeskRow } from '../../../src/lib/platform/host/desktopBridgeContract';

export { DESK_LIMITS, DESK_ROW_KINDS, DESK_ROWS_VERSION, DESK_STEPS, isDeskJob, isDeskJobOver, isDeskRow, knownDeskRow } from '../../../src/lib/platform/host/desktopBridgeContract';
export type {
  AnyDeskRow, DeskDoubtRow, DeskEndedRow, DeskFile, DeskFolderJob, DeskJob, DeskLimit, DeskLimitRow, DeskPhotoRow, DeskPlace, DeskProgramJob, DeskQuestionRow, DeskRow,
  DeskSpentRow, DeskStartedRow, DeskStep, DeskStepRow, DeskStoppedRow, DeskToolRow, DeskTryRow, DeskViewRow, DeskWishJob, OtherDeskRow,
} from '../../../src/lib/platform/host/desktopBridgeContract';

export const lineOfRow = (row: AnyDeskRow): string => `${JSON.stringify(row)}\n`;

const parsed = (line: string): unknown => { try { return JSON.parse(line); } catch { return undefined; } };
/** `unread`: whole lines that are no row. What stands after the last line break is still being written, or was cut off, and is left out. */
export function rowsOfLines(text: string): { readonly rows: readonly AnyDeskRow[]; readonly unread: number } {
  const all = text.split('\n').slice(0, -1).filter((line) => line.trim() !== '').map(parsed), rows = all.filter(isDeskRow);
  return { rows, unread: all.length - rows.length };
}
