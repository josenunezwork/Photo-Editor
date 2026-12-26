/** Boot-safe shell state and page-identity detector for Calendar projects. */

import { create } from 'zustand';

import type { Document } from '@/model/Document';

export interface CalendarPageIdentity {
  readonly calendarId: string;
  readonly pageIndex: number;
}

const BG_SHAPE_RE = /^calendar-bg-([a-z0-9_-]+)-p(\d{2})$/u;

export function calendarBackgroundShapeId(calendarId: string, pageIndex: number): string {
  return `calendar-bg-${calendarId}-p${pageIndex.toString().padStart(2, '0')}`;
}

export function findCalendarPageIdentity(document: Pick<Document, 'layers'> | null | undefined): CalendarPageIdentity | null {
  if (!document) return null;
  for (const layer of document.layers) {
    const match = BG_SHAPE_RE.exec(layer.vector?.shapes[0]?.id ?? '');
    if (match) return { calendarId: match[1]!, pageIndex: Number(match[2]) };
  }
  return null;
}

interface CalendarUiState {
  readonly mounted: boolean;
  readonly dialogOpen: boolean;
  readonly dialogMode: 'create' | 'edit';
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

export const bumpCalendarUiRevision = () => useCalendarUiState.setState((s) => ({ revision: s.revision + 1 }));
export const openNewCalendarDialog = () => useCalendarUiState.setState({ mounted: true, dialogOpen: true, dialogMode: 'create', editCalendarId: null });
export const openEditCalendarDialog = (calendarId: string) => useCalendarUiState.setState({ mounted: true, dialogOpen: true, dialogMode: 'edit', editCalendarId: calendarId });
export const openExportCalendarDialog = (calendarId: string) => useCalendarUiState.setState({ mounted: true, exportOpen: true, exportCalendarId: calendarId });
export const closeCalendarDialog = () => useCalendarUiState.setState({ dialogOpen: false });
export const closeCalendarExportDialog = () => useCalendarUiState.setState({ exportOpen: false });
