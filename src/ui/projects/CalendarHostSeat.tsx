/** Zero-boot-cost seats for the Calendar dialogs and active Calendar page bar. */

import { Suspense, useMemo } from 'react';

import { closeCalendarDialog, closeCalendarExportDialog, findCalendarPageIdentity, useCalendarUiState } from '@/lib/shell/calendarState';
import { tabInFront, useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { DIALOG_WIDTH_MD, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';

const CalendarDialog = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/calendar-lazy/CalendarDialog')).CalendarDialog }),
  'Calendar', 'dialog', { widthClass: DIALOG_WIDTH_XL, rows: 8, title: null },
);
const CalendarExportDialog = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/calendar-lazy/CalendarExportDialog')).CalendarExportDialog }),
  'Export Calendar', 'dialog', { widthClass: DIALOG_WIDTH_MD, rows: 5, title: null },
);
const CalendarWorkspaceBar = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/calendar-lazy/CalendarWorkspaceBar')).CalendarWorkspaceBar }),
  'Calendar Pages', 'inline',
);

export function CalendarHostSeat() {
  const { mounted, dialogOpen, dialogMode, editCalendarId, exportOpen, exportCalendarId } = useCalendarUiState();
  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <CalendarDialog editCalendarId={editCalendarId} mode={dialogMode} onOpenChange={(o) => { if (!o) closeCalendarDialog(); }} open={dialogOpen} />
      <CalendarExportDialog calendarId={exportCalendarId} onOpenChange={(o) => { if (!o) closeCalendarExportDialog(); }} open={exportOpen} />
    </Suspense>
  );
}

export function CalendarBarSeat() {
  const document = useEditorStore((s) => s.document);
  const frontTabId = useDocumentTabsStore(tabInFront);
  const activeTabId = useDocumentTabsStore((s) => s.activeTabId);
  const identity = useMemo(() => {
    if (frontTabId && frontTabId !== activeTabId) {
      return findCalendarPageIdentity(useDocumentTabsStore.getState().tabs.find((t) => t.id === frontTabId)?.session?.document);
    }
    return findCalendarPageIdentity(document);
  }, [activeTabId, document, frontTabId]);
  return identity ? <Suspense fallback={null}><CalendarWorkspaceBar identity={identity} /></Suspense> : null;
}
