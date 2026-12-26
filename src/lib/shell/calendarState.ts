/**
 * Lightweight boot-safe shell state for the Calendar dialog and workspace bar.
 * Mirrors `anotherSizeState.ts`: zero heavy imports so cold boot pays nothing;
 * the calendar UI and rendering pipeline load on first open or when a calendar
 * page becomes active.
 */

import { create } from 'zustand';

import type { Document } from '@/model/Document';

export interface CalendarPageIdentity {
  readonly calendarId: string;
  readonly pageIndex: number;
}

const CALENDAR_BG_SHAPE_PATTERN = /^calendar-bg-([a-z0-9_-]+)-p(\d{2})$/u;

/** Shape id placed on each calendar page's paper background layer. */
export function calendarBackgroundShapeId(calendarId: string, pageIndex: number): string {
  return `calendar-bg-${calendarId}-p${pageIndex.toString().padStart(2, '0')}`;
}

/**
 * Detects whether an open document is a calendar page without touching the
 * saved document format (mirrors `photoFrame.ts`'s shape-id convention).
 */
export function findCalendarPageIdentity(document: Pick<Document, 'layers'> | null | undefined): CalendarPageIdentity | null {
  if (!document) return null;
  for (const layer of document.layers) {
    const id = layer.vector?.shapes[0]?.id;
    if (!id) continue;
    const match = CALENDAR_BG_SHAPE_PATTERN.exec(id);
    if (match) {
      return {
        calendarId: match[1]!,
        pageIndex: Number(match[2]),
      };
    }
  }
  return null;
}

export type CalendarDialogMode = 'create' | 'edit';

interface CalendarUiState {
  readonly mounted: boolean;
  readonly dialogOpen: boolean;
  readonly dialogMode: CalendarDialogMode;
  readonly editCalendarId: string | null;
  readonly exportOpen: boolean;
  readonly exportCalendarId: string | null;
  readonly revision: number;
}

export const useCalendarUiState = create<CalendarUiState>(() => ({
  mounted: false,
  dialogOpen: false,
  dialogMode: 'create',
  editCalendarId: null,
  exportOpen: false,
  exportCalendarId: null,
  revision: 0,
}));

export function bumpCalendarUiRevision(): void {
  useCalendarUiState.setState((state) => ({ revision: state.revision + 1 }));
}

export function openNewCalendarDialog(): void {
  useCalendarUiState.setState({
    mounted: true,
    dialogOpen: true,
    dialogMode: 'create',
    editCalendarId: null,
  });
}

export function openEditCalendarDialog(calendarId: string): void {
  useCalendarUiState.setState({
    mounted: true,
    dialogOpen: true,
    dialogMode: 'edit',
    editCalendarId: calendarId,
  });
}

export function openExportCalendarDialog(calendarId: string): void {
  useCalendarUiState.setState({
    mounted: true,
    exportOpen: true,
    exportCalendarId: calendarId,
  });
}

export function closeCalendarDialog(): void {
  useCalendarUiState.setState({ dialogOpen: false });
}

export function closeCalendarExportDialog(): void {
  useCalendarUiState.setState({ exportOpen: false });
}
