/** The rows of a job of the Python desk as lines of a file. The shapes stand in `src/lib/deskWire.ts`, since the window may not import from here, and come through the bridge contract, the one way into `src/`. */
import { isAnyDeskRow, type AnyDeskRow } from '../../../src/lib/platform/host/desktopBridgeContract';

export { DESK_LIMITS, DESK_ROW_KINDS, DESK_ROWS_VERSION, DESK_SAME_NAMES, DESK_STEPS, isAnyDeskRow, isDeskFileName, isDeskJob, isDeskJobOver, isDeskRow, knownDeskRow, othersWordsIn, sameDeskNames } from '../../../src/lib/platform/host/desktopBridgeContract';
export type {
  AnyDeskRow, DeskDoubtRow, DeskEndedRow, DeskFile, DeskFolderJob, DeskJob, DeskLimit, DeskLimitRow, DeskMadeBy, DeskPhotoRow, DeskPlace, DeskProgramJob, DeskQuestionRow, DeskRow,
  DeskSpentRow, DeskStartedRow, DeskStep, DeskStepRow, DeskStoppedRow, DeskToolRow, DeskTryRow, DeskViewRow, DeskWishJob, OrLater, OtherDeskRow,
} from '../../../src/lib/platform/host/desktopBridgeContract';

export const lineOfRow = (row: AnyDeskRow): string => `${JSON.stringify(row)}\n`;

const parsed = (line: string): unknown => { try { return JSON.parse(line); } catch { return undefined; } };
/** Every row, also one of another version. `unread`: whole lines that are none. What stands after the last line break is still being written, or was cut off, and is left out. */
export function rowsOfLines(text: string): { readonly rows: readonly AnyDeskRow[]; readonly unread: number } {
  const all = text.split('\n').slice(0, -1).filter((line) => line.trim() !== '').map(parsed), rows = all.filter(isAnyDeskRow);
  return { rows, unread: all.length - rows.length };
}
