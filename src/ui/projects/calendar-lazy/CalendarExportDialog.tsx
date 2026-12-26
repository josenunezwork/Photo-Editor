/**
 * Focused export modal for a Calendar project:
 *   - Print-shop PDF (multi-page, real bleed pixels, MediaBox/BleedBox/TrimBox/ArtBox, hairline crop marks)
 *   - Pictures (PNG or JPEG, saved into a folder or bundled in one ZIP)
 */

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';

import { formatPaperSizeCaption } from '@/lib/document/calendar/calendarPaper';
import {
  exportCalendarPdf,
  exportCalendarPictures,
  loadCalendarRecord,
  type CalendarBuildProgress,
} from './calendarProject';
import { supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { countNoun } from '@/lib/shell/copyFormat';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Checkbox, Dialog, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { CALENDAR_COPY as COPY } from './calendarCopy';

export interface CalendarExportDialogProps {
  readonly open: boolean;
  readonly calendarId: string | null;
  readonly onOpenChange: (open: boolean) => void;
}

export function CalendarExportDialog({ open, calendarId, onOpenChange }: CalendarExportDialogProps) {
  const formId = useId();
  const actions = useCanvasActions();
  const record = useMemo(() => (open && calendarId ? loadCalendarRecord(calendarId) : null), [calendarId, open]);

  const [kind, setKind] = useState<'pdf' | 'pictures'>('pdf');
  const [bleedMm, setBleedMm] = useState<number>(3);
  const [cropMarks, setCropMarks] = useState<boolean>(true);
  const [picFormat, setPicFormat] = useState<'png' | 'jpeg'>('png');
  const [destination, setDestination] = useState<'zip' | 'folder'>('zip');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<CalendarBuildProgress | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => { controllerRef.current?.abort(); }, []);

  const handleOpenChange = (next: boolean) => {
    if (!next && controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
      setBusy(false);
      setProgress(null);
    }
    onOpenChange(next);
  };

  const canPickFolder = supportsDirectoryPicker();
  const pageCount = record?.pages.length ?? 0;
  const sizeSummary = record
    ? `${formatPaperSizeCaption(record.spec.paper, record.spec.orientation)} · ${countNoun(pageCount, 'page')}`
    : '';

  const handleExport = async () => {
    if (!record || busy) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    try {
      if (kind === 'pdf') {
        const result = await exportCalendarPdf({
          record,
          options: { bleedMm, cropMarks },
          actions,
          onProgress: setProgress,
          signal: controller.signal,
        });
        actions?.showToast(`Saved ${result.fileName} (${countNoun(result.pageCount, 'page')}).`, 'info');
      } else {
        const result = await exportCalendarPictures({
          record,
          options: { format: picFormat, destination: canPickFolder ? destination : 'zip' },
          actions,
          onProgress: setProgress,
          signal: controller.signal,
        });
        actions?.showToast(`Saved ${countNoun(result.count, 'picture')} to ${result.fileName}.`, 'info');
      }
      if (!controller.signal.aborted) onOpenChange(false);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      const message = error instanceof Error ? error.message : 'Calendar export failed.';
      actions?.showToast(message, 'error');
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <Dialog
      footer={(
        <div className="flex w-full items-center justify-between gap-3">
          <div aria-live="polite" className="min-w-0 flex-1 text-[11px] text-secondary">
            {progress ? `${progress.label} (${progress.completed}/${progress.total})` : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => handleOpenChange(false)} type="button">
              {COPY.cancel}
            </button>
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              data-calendar-export-submit="true"
              disabled={!record}
              form={formId}
              type="submit"
              {...busyRefusal(busy)}
            >
              <SteadyLabel busy={busy} rest={COPY.exportNow} working={COPY.exporting} />
            </button>
          </div>
        </div>
      )}
      icon={Download}
      onOpenChange={handleOpenChange}
      open={open}
      subtitle={sizeSummary}
      surfaceWidthClass={DIALOG_WIDTH_MD}
      title={COPY.exportTitle}
      tone="tool"
    >
      <form
        className="space-y-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          void handleExport();
        }}
      >
        <div className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-2">
          <span className="text-[12px] text-secondary">Output</span>
          <ToggleGroup
            items={[
              { label: COPY.exportPdf, value: 'pdf' },
              { label: COPY.exportPictures, value: 'pictures' },
            ]}
            label="Export type"
            onValueChange={(value) => setKind(value as 'pdf' | 'pictures')}
            value={kind}
          />
        </div>

        {kind === 'pdf' ? (
          <div className="space-y-3.5">
            <div className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-2">
              <span className="text-[12px] text-secondary">{COPY.bleed}</span>
              <ToggleGroup
                items={[
                  { label: COPY.bleedNone, value: '0' },
                  { label: COPY.bleed3, value: '3' },
                  { label: COPY.bleed5, value: '5' },
                ]}
                label={COPY.bleed}
                onValueChange={(value) => setBleedMm(Number(value))}
                value={bleedMm.toString()}
              />
            </div>

            <div className="pt-0.5">
              <Checkbox
                checked={cropMarks}
                description={COPY.cropMarksHint}
                id={`${formId}-marks`}
                label={COPY.cropMarks}
                onChange={(event) => setCropMarks(event.target.checked)}
              />
            </div>

            <p className="text-[11px] leading-4 text-secondary">
              {bleedMm > 0
                ? `Includes ${bleedMm.toString()} mm bleed and an sRGB color profile for a print shop.`
                : 'Trimmed pages at print resolution with an sRGB color profile.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-2">
              <span className="text-[12px] text-secondary">{COPY.format}</span>
              <ToggleGroup
                items={[
                  { label: 'PNG', value: 'png' },
                  { label: 'JPEG', value: 'jpeg' },
                ]}
                label={COPY.format}
                onValueChange={(value) => setPicFormat(value as 'png' | 'jpeg')}
                value={picFormat}
              />

              {canPickFolder && pageCount > 1 ? (
                <>
                  <span className={DIALOG_SECTION_LABEL_CLASS + ' !normal-case !tracking-normal text-[12px] font-normal text-secondary'}>
                    {COPY.destination}
                  </span>
                  <ToggleGroup
                    items={[
                      { label: COPY.destinationZip, value: 'zip' },
                      { label: COPY.destinationFolder, value: 'folder' },
                    ]}
                    label={COPY.destination}
                    onValueChange={(value) => setDestination(value as 'zip' | 'folder')}
                    value={destination}
                  />
                </>
              ) : null}
            </div>
          </div>
        )}
      </form>
    </Dialog>
  );
}
