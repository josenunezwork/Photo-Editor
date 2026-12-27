/** Export dialog for Calendar projects: Print-shop PDF (bleed + crop marks) or PNG/JPEG pictures. */

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';

import { formatPaperSizeCaption } from '@/lib/document/calendar/calendarLayout';
import { supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { countNoun } from '@/lib/shell/copyFormat';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Checkbox, Dialog, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { exportCalendarPdf, exportCalendarPictures, loadCalendarRecord, type CalendarBuildProgress } from './calendarProject';

export function CalendarExportDialog({ open, calendarId, onOpenChange }: { readonly open: boolean; readonly calendarId: string | null; readonly onOpenChange: (open: boolean) => void }) {
  const formId = useId(), actions = useCanvasActions();
  const record = useMemo(() => (open && calendarId ? loadCalendarRecord(calendarId) : null), [calendarId, open]);
  const [kind, setKind] = useState<'pdf' | 'pictures'>('pdf');
  const [bleedMm, setBleedMm] = useState(3);
  const [cropMarks, setCropMarks] = useState(true);
  const [picFormat, setPicFormat] = useState<'png' | 'jpeg'>('png');
  const [dest, setDest] = useState<'zip' | 'folder'>('zip');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<CalendarBuildProgress | null>(null);
  const ctrlRef = useRef<AbortController | null>(null);
  useEffect(() => () => { ctrlRef.current?.abort(); }, []);

  const close = (next: boolean) => { if (!next) { ctrlRef.current?.abort(); ctrlRef.current = null; setBusy(false); setProgress(null); } onOpenChange(next); };
  const canFolder = supportsDirectoryPicker();
  const pageCount = record?.pages.length ?? 0;

  const submit = async () => {
    if (!record || busy) return;
    const ctrl = new AbortController(); ctrlRef.current = ctrl; setBusy(true);
    try {
      if (kind === 'pdf') {
        const res = await exportCalendarPdf({ record, options: { bleedMm, cropMarks }, actions, onProgress: setProgress, signal: ctrl.signal });
        actions?.showToast(`Saved ${res.fileName} (${countNoun(res.pageCount, 'page')}).`, 'info');
      } else {
        const res = await exportCalendarPictures({ record, options: { format: picFormat, destination: canFolder ? dest : 'zip' }, actions, onProgress: setProgress, signal: ctrl.signal });
        actions?.showToast(`Saved ${countNoun(res.count, 'picture')} to ${res.fileName}.`, 'info');
      }
      if (!ctrl.signal.aborted) onOpenChange(false);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) actions?.showToast(e instanceof Error ? e.message : 'Calendar export failed.', 'error');
    } finally { if (ctrlRef.current === ctrl) { ctrlRef.current = null; setBusy(false); setProgress(null); } }
  };

  return (
    <Dialog
      footer={(
        <div className="flex w-full items-center justify-between gap-3">
          <div aria-live="polite" className="min-w-0 flex-1 text-[11px] text-secondary">{progress ? `${progress.label} (${progress.completed}/${progress.total})` : null}</div>
          <div className="flex shrink-0 items-center gap-2">
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => close(false)} type="button">Cancel</button>
            <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-calendar-export-submit="true" disabled={!record} form={formId} type="submit" {...busyRefusal(busy)}><SteadyLabel busy={busy} rest="Export" working="Exporting…" /></button>
          </div>
        </div>
      )}
      icon={Download} onOpenChange={close} open={open}
      subtitle={record ? `${formatPaperSizeCaption(record.spec.paper, record.spec.orientation)} · ${countNoun(pageCount, 'page')}` : ''}
      surfaceWidthClass={DIALOG_WIDTH_MD} title="Export Calendar" tone="tool"
    >
      <form className="space-y-4" id={formId} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-2">
          <span className="text-[12px] text-secondary">Output</span>
          <ToggleGroup items={[{ label: 'Print-shop PDF', value: 'pdf' }, { label: 'Pictures', value: 'pictures' }]} label="Export type" onValueChange={(v) => setKind(v as 'pdf' | 'pictures')} value={kind} />
        </div>
        {kind === 'pdf' ? (
          <div className="space-y-3.5">
            <div className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-2">
              <span className="text-[12px] text-secondary">Bleed</span>
              <ToggleGroup items={[{ label: 'None', value: '0' }, { label: '3 mm', value: '3' }, { label: '5 mm', value: '5' }]} label="Bleed" onValueChange={(v) => setBleedMm(Number(v))} value={bleedMm.toString()} />
            </div>
            <Checkbox checked={cropMarks} description="Hairline cut marks outside the bleed edge" id={`${formId}-m`} label="Crop marks" onChange={(e) => setCropMarks(e.target.checked)} />
            <p className="text-[11px] leading-4 text-secondary">{bleedMm > 0 ? `Includes ${bleedMm} mm bleed and an sRGB color profile for a print shop.` : 'Trimmed pages at print resolution with an sRGB color profile.'}</p>
          </div>
        ) : (
          <div className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-y-3 gap-x-2">
            <span className="text-[12px] text-secondary">Format</span>
            <ToggleGroup items={[{ label: 'PNG', value: 'png' }, { label: 'JPEG', value: 'jpeg' }]} label="Format" onValueChange={(v) => setPicFormat(v as 'png' | 'jpeg')} value={picFormat} />
            {canFolder && pageCount > 1 ? (<><span className="text-[12px] text-secondary">Save as</span><ToggleGroup items={[{ label: 'ZIP archive', value: 'zip' }, { label: 'Folder…', value: 'folder' }]} label="Save as" onValueChange={(v) => setDest(v as 'zip' | 'folder')} value={dest} /></>) : null}
          </div>
        )}
      </form>
    </Dialog>
  );
}
