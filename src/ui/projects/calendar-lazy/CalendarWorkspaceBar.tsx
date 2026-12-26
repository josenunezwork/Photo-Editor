/**
 * Quiet, slim workspace bar shown ONLY when the active open document belongs
 * to a Calendar project. Lets the person step across all 13 pages, undo the
 * last cross-page design change, open Design… to change every page, or export
 * a print-shop PDF / pictures.
 */

import { useMemo, useState } from 'react';
import { Calendar, Download, SlidersHorizontal, Undo2 } from 'lucide-react';

import { calendarPageLabels } from '@/lib/document/calendar/calendarLayout';
import {
  loadCalendarRecord,
  openCalendarPage,
  undoCalendarDesignChange,
} from './calendarProject';
import {
  openEditCalendarDialog,
  openExportCalendarDialog,
  useCalendarUiState,
  type CalendarPageIdentity,
} from '@/lib/shell/calendarState';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_FILL } from '@/ui/primitives/buttonStyles';

import { CALENDAR_COPY as COPY } from './calendarCopy';

export function CalendarWorkspaceBar({ identity }: { readonly identity: CalendarPageIdentity }) {
  const actions = useCanvasActions();
  const [switchingTo, setSwitchingTo] = useState<number | null>(null);
  const [undoing, setUndoing] = useState(false);
  const revision = useCalendarUiState((state) => state.revision);
  const record = useMemo(() => {
    void revision;
    return loadCalendarRecord(identity.calendarId);
  }, [identity.calendarId, revision]);
  const labels = useMemo(() => (record ? calendarPageLabels(record.spec) : []), [record]);

  if (!record) return null;

  const handleSelectPage = async (pageIndex: number) => {
    if (switchingTo !== null || undoing || pageIndex === identity.pageIndex) return;
    setSwitchingTo(pageIndex);
    try {
      await openCalendarPage(record, pageIndex, actions);
    } finally {
      setSwitchingTo(null);
    }
  };

  const handleUndoDesign = async () => {
    if (undoing || switchingTo !== null || !record.previousDesign) return;
    setUndoing(true);
    try {
      const restored = await undoCalendarDesignChange(record, actions);
      if (restored) {
        actions?.showToast('Restored previous calendar design.', 'info');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not undo the calendar design change.';
      actions?.showToast(message, 'error');
    } finally {
      setUndoing(false);
    }
  };

  return (
    <div
      aria-label="Calendar pages and actions"
      className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-strong bg-panel px-2.5 text-[12px]"
      data-calendar-workspace-bar="true"
      role="region"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Calendar aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--door)]" />
        <div
          aria-label="Calendar pages"
          className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="tablist"
        >
          {labels.map((entry) => {
            const active = entry.pageIndex === identity.pageIndex;
            const pending = switchingTo === entry.pageIndex;
            return (
              <button
                aria-selected={active}
                className={
                  'focus-ring h-6 shrink-0 rounded px-1.5 text-[11px] font-medium transition-colors duration-[var(--motion-fast)] '
                  + (active
                    ? 'bg-accent-surface-strong text-primary'
                    : 'text-secondary hover:bg-button-fill hover:text-primary')
                }
                data-calendar-bar-page={entry.pageIndex}
                key={entry.pageIndex}
                role="tab"
                title={entry.title}
                type="button"
                {...busyRefusal((switchingTo !== null && !active) || undoing, () => { void handleSelectPage(entry.pageIndex); })}
              >
                {pending ? '…' : entry.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {record.previousDesign ? (
          <button
            aria-label="Undo last calendar design change"
            className={`btn focus-ring mo-press inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors duration-[var(--motion-fast)] ${BUTTON_FILL.secondary}`}
            data-calendar-bar-undo="true"
            title="Undo last design change"
            type="button"
            {...busyRefusal(undoing || switchingTo !== null, () => { void handleUndoDesign(); })}
          >
            <Undo2 aria-hidden="true" className="h-3 w-3" />
            {undoing ? 'Undoing…' : COPY.barUndoDesign}
          </button>
        ) : null}
        <button
          className={`btn focus-ring mo-press inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors duration-[var(--motion-fast)] ${BUTTON_FILL.secondary}`}
          data-calendar-bar-design="true"
          type="button"
          {...busyRefusal(undoing, () => openEditCalendarDialog(record.calendarId))}
        >
          <SlidersHorizontal aria-hidden="true" className="h-3 w-3" />
          {COPY.barDesign}
        </button>
        <button
          className={`btn focus-ring mo-press inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors duration-[var(--motion-fast)] ${BUTTON_FILL.secondary}`}
          data-calendar-bar-export="true"
          type="button"
          {...busyRefusal(undoing, () => openExportCalendarDialog(record.calendarId))}
        >
          <Download aria-hidden="true" className="h-3 w-3" />
          {COPY.barExport}
        </button>
      </div>
    </div>
  );
}
