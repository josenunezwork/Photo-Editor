/**
 * Zero-boot-cost seats for the Calendar dialogs and the active Calendar page bar.
 * Nothing in `src/ui/calendar-lazy/` or `src/lib/calendar/` loads until a person
 * opens New Calendar or opens a Calendar page.
 */

import { Suspense, useMemo } from 'react';

import { findCalendarPageIdentity, useCalendarUiState } from '@/lib/shell/calendarState';
import { tabInFront, useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';

const CalendarHost = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/calendar-lazy/CalendarHost')).CalendarHost }),
  'Calendar',
  'dialog',
  { widthClass: DIALOG_WIDTH_XL, rows: 8, title: null },
);

const CalendarWorkspaceBar = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/calendar-lazy/CalendarWorkspaceBar')).CalendarWorkspaceBar }),
  'Calendar Pages',
  'inline',
);

export function CalendarHostSeat() {
  const mounted = useCalendarUiState((state) => state.mounted);
  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <CalendarHost />
    </Suspense>
  );
}

export function CalendarBarSeat() {
  const document = useEditorStore((state) => state.document);
  const frontTabId = useDocumentTabsStore(tabInFront);
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId);
  const identity = useMemo(() => {
    if (frontTabId && frontTabId !== activeTabId) {
      const targetTab = useDocumentTabsStore.getState().tabs.find((tab) => tab.id === frontTabId);
      return findCalendarPageIdentity(targetTab?.session?.document);
    }
    return findCalendarPageIdentity(document);
  }, [activeTabId, document, frontTabId]);
  if (!identity) return null;
  return (
    <Suspense fallback={null}>
      <CalendarWorkspaceBar identity={identity} />
    </Suspense>
  );
}
