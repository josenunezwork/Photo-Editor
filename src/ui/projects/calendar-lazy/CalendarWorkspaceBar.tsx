/** Slim workspace bar shown only while an active tab belongs to a Calendar project. */

import { useMemo, useState } from 'react';
import { Calendar, Download, SlidersHorizontal, Undo2 } from 'lucide-react';

import { calendarPageLabels } from '@/lib/document/calendar/calendarLayout';
import { useCalendarUiState, type CalendarPageIdentity } from '@/lib/shell/calendarState';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { BUTTON_FILL } from '@/ui/primitives/buttonStyles';

import { loadCalendarRecord, openCalendarPage, undoCalendarDesignChange } from './calendarProject';
import { openEditCalendarDialog, openExportCalendarDialog } from './calendarUiActions';

export function CalendarWorkspaceBar({ identity }: { readonly identity: CalendarPageIdentity }) {
  const actions = useCanvasActions();
  const [switchingTo, setSwitchingTo] = useState<number | null>(null);
  const [undoing, setUndoing] = useState(false);
  const revision = useCalendarUiState((s) => s.revision);
  const record = useMemo(() => { void revision; return loadCalendarRecord(identity.calendarId); }, [identity.calendarId, revision]);
  const labels = useMemo(() => (record ? calendarPageLabels(record.spec) : []), [record]);
  if (!record) return null;

  const btn = `btn focus-ring mo-press inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors duration-[var(--motion-fast)] ${BUTTON_FILL.secondary}`;
  const selectPage = async (idx: number) => {
    if (switchingTo !== null || undoing || idx === identity.pageIndex) return;
    setSwitchingTo(idx);
    try { await openCalendarPage(record, idx, actions); } finally { setSwitchingTo(null); }
  };
  const undoDesign = async () => {
    if (undoing || switchingTo !== null || !record.previousDesign) return;
    setUndoing(true);
    try { if (await undoCalendarDesignChange(record, actions)) actions?.showToast('Restored previous calendar design.', 'info'); }
    catch (e) { actions?.showToast(e instanceof Error ? e.message : 'Could not undo design change.', 'error'); }
    finally { setUndoing(false); }
  };

  return (
    <div aria-label="Calendar pages and actions" className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-strong bg-panel px-2.5 text-[12px]" data-calendar-workspace-bar="true" role="region">
      <div className="flex min-w-0 items-center gap-1.5">
        <Calendar aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--door)]" />
        <div aria-label="Calendar pages" className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist">
          {labels.map((e) => {
            const active = e.pageIndex === identity.pageIndex;
            return (
              <button
                aria-selected={active}
                className={'focus-ring h-6 shrink-0 rounded px-1.5 text-[11px] font-medium transition-colors duration-[var(--motion-fast)] ' + (active ? 'bg-accent-surface-strong text-primary' : 'text-secondary hover:bg-button-fill hover:text-primary')}
                data-calendar-bar-page={e.pageIndex}
                key={e.pageIndex}
                role="tab"
                title={e.title}
                type="button"
                {...busyRefusal((switchingTo !== null && !active) || undoing, () => { void selectPage(e.pageIndex); })}
              >
                {switchingTo === e.pageIndex ? '…' : e.label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {record.previousDesign ? (
          <button aria-label="Undo last calendar design change" className={btn} data-calendar-bar-undo="true" type="button" {...busyRefusal(undoing || switchingTo !== null, () => { void undoDesign(); })}>
            <Undo2 aria-hidden="true" className="h-3 w-3" />{undoing ? 'Undoing…' : 'Undo'}
          </button>
        ) : null}
        <button className={btn} data-calendar-bar-design="true" type="button" {...busyRefusal(undoing, () => openEditCalendarDialog(record.calendarId))}>
          <SlidersHorizontal aria-hidden="true" className="h-3 w-3" />Design…
        </button>
        <button className={btn} data-calendar-bar-export="true" type="button" {...busyRefusal(undoing, () => openExportCalendarDialog(record.calendarId))}>
          <Download aria-hidden="true" className="h-3 w-3" />Export…
        </button>
      </div>
    </div>
  );
}
