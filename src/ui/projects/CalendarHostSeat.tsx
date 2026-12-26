/**
 * Zero-boot-cost seats for the Calendar dialogs and the active Calendar page bar.
 * Nothing in `src/ui/calendar-lazy/` or `src/lib/calendar/` loads until a person
 * opens New Calendar or opens a Calendar page.
 */

import { Suspense, useMemo } from 'react';

import { findCalendarPageIdentity, useCalendarUiState } from '@/lib/shell/calendarState';
import { useEditorStore } from '@/state/editorStore';

import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const CalendarHost = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/calendar-lazy/CalendarHost')).CalendarHost }),
  'Calendar',
  'dialog',
  { widthClass: 'w-[min(940px,calc(100vw-24px))]', rows: 8, title: null },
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
  const identity = useMemo(() => findCalendarPageIdentity(document), [document]);
  if (!identity) return null;
  return (
    <Suspense fallback={null}>
      <CalendarWorkspaceBar identity={identity} />
    </Suspense>
  );
}
