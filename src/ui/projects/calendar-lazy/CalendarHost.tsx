/**
 * Lazy-loaded host for the Calendar creation/design dialog and print export dialog.
 * Mounted by `CalendarHostSeat` only after the first Calendar interaction.
 */

import {
  closeCalendarDialog,
  closeCalendarExportDialog,
  useCalendarUiState,
} from '@/lib/shell/calendarState';

import { CalendarDialog } from './CalendarDialog';
import { CalendarExportDialog } from './CalendarExportDialog';

export function CalendarHost() {
  const { dialogOpen, dialogMode, editCalendarId, exportOpen, exportCalendarId } = useCalendarUiState();

  return (
    <>
      <CalendarDialog
        editCalendarId={editCalendarId}
        mode={dialogMode}
        onOpenChange={(open) => {
          if (!open) closeCalendarDialog();
        }}
        open={dialogOpen}
      />
      <CalendarExportDialog
        calendarId={exportCalendarId}
        onOpenChange={(open) => {
          if (!open) closeCalendarExportDialog();
        }}
        open={exportOpen}
      />
    </>
  );
}
