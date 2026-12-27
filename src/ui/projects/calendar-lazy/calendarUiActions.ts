/** What only the calendar's own windows ask of its shell state. It loads with them, so the installed app does not hold it. */

import { useCalendarUiState } from '@/lib/shell/calendarState';

export const bumpCalendarUiRevision = () => useCalendarUiState.setState((s) => ({ revision: s.revision + 1 }));
export const openEditCalendarDialog = (calendarId: string) => useCalendarUiState.setState({ mounted: true, dialogOpen: true, dialogMode: 'edit', editCalendarId: calendarId });
export const openExportCalendarDialog = (calendarId: string) => useCalendarUiState.setState({ mounted: true, exportOpen: true, exportCalendarId: calendarId });
