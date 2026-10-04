import { useId, useRef } from 'react';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, Select } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';
import { LayeredExportReportComparison } from './LayeredExportReportComparison';
import { useLayeredExportWorkflow, type LayeredExportDialogRequest } from './useLayeredExportWorkflow';

export function LayeredExportDialog({ request, onClose }: { request: LayeredExportDialogRequest | null; onClose: () => void }) {
  const actions = useCanvasActions();
  const workflow = useLayeredExportWorkflow(request, {
    openraster: actions?.exportOpenRaster ?? null,
    'flattened-openraster': actions?.exportFlattenedOpenRaster ?? null,
    photoshop: actions?.exportPhotoshop ?? null,
  });
  const { state, reference, fileName, setFileName, mode, setMode, prepare, changeSettings, download, keepReference, clearReference, dismiss } = workflow;
  const inputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef<LayeredExportDialogRequest | null>(null);
  const nameId = useId();
  const nameHelpId = useId();
  const { details, phase } = state;
  const pending = phase === 'preparing' || phase === 'requesting' || phase === 'releasing';
  const frozen = phase !== 'editing' && phase !== 'failed';
  const canPrepare = request !== null && !frozen;
  const canChangeSettings = request !== null && phase === 'ready';
  const canDownload = request !== null && phase === 'ready';
  const prepareFromControl = () => { if (canPrepare && composingRef.current !== request) prepare(); };
  const downloadFromControl = () => { if (canDownload) download(); };
  const close = () => { composingRef.current = null; dismiss(); onClose(); };
  const buttonClass = `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border px-3 text-[12px] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-[44px]`;
  const secondaryButtonClass = `${buttonClass} border-control bg-input text-primary hover:bg-hover`;
  const message = phase === 'preparing' ? COPY.preparing : phase === 'releasing' ? COPY.releasing : phase === 'requesting' ? COPY.requesting
    : phase === 'ready' ? COPY.ready : state.result?.status === 'download-requested' ? COPY.requested
      : state.result?.status === 'download-unconfirmed' ? COPY.unconfirmed
        : state.result?.status === 'discarded' ? COPY.discarded : phase === 'failed' ? COPY.notRequested : '';
  return <Dialog open={request !== null} onOpenChange={(open) => { if (!open) close(); }}
    title={COPY.title} description={COPY.description} initialFocusRef={inputRef}
    surfaceWidthClass={reference.details ? 'w-[min(920px,calc(100vw-32px))]' : 'w-[min(560px,calc(100vw-32px))]'}>
    <form className="space-y-4" aria-busy={pending} onSubmit={(event) => { event.preventDefault(); if (!frozen) prepareFromControl(); }}>
      <div className="space-y-1.5">
        <label className="block text-[12px] text-secondary" htmlFor={nameId}>{COPY.fileName}</label>
        <input ref={inputRef} id={nameId} className="focus-ring min-h-9 w-full rounded border border-control bg-input px-2 text-[12px] text-primary [@media(pointer:coarse)]:min-h-[44px]"
          value={fileName} readOnly={frozen} aria-describedby={nameHelpId}
          onCompositionStart={() => { if (!frozen) composingRef.current = request; }} onCompositionEnd={() => { composingRef.current = null; }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (composingRef.current === request || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
          }}
          onChange={(event) => { if (!frozen) setFileName(event.currentTarget.value); }} />
        <p id={nameHelpId} className="text-[11px] text-secondary">{COPY.fileNameHelp}</p>
      </div>
      <div className="space-y-1.5">
        <p className="text-[12px] text-secondary">{COPY.format}</p>
        <Select value={mode} label={COPY.format} disabled={frozen}
          className="min-h-9 w-full [@media(pointer:coarse)]:min-h-[44px]"
          options={(['openraster', 'flattened-openraster', 'photoshop'] as const).map(value => ({ value, label: COPY.formatName(value) }))}
          onChange={(value) => {
            if (!frozen && (value === 'openraster' || value === 'flattened-openraster' || value === 'photoshop')) setMode(value);
          }} />
        <p className="text-[12px] leading-5 text-secondary">{COPY.formatHelp(mode)}</p>
        <p className="text-[11px] text-secondary">{COPY.nativeProject}</p>
      </div>
      <div className="space-y-3">
        <p className="text-[11px] leading-5 text-secondary">{COPY.referenceHelp}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-disabled={!canDownload} className={secondaryButtonClass}
            onClick={() => { if (canDownload) keepReference(); }}>{reference.details ? COPY.replaceReference : COPY.keepReference}</button>
          <button type="button" aria-disabled={!reference.details} className={secondaryButtonClass}
            onClick={() => { if (reference.details) clearReference(); }}>{COPY.clearReference}</button>
        </div>
        <LayeredExportReportComparison current={details} reference={reference.details} />
      </div>
      {phase !== 'finished' ? <p className="text-[12px] leading-5 text-secondary">{phase === 'ready' || phase === 'releasing' ? COPY.reviseHelp : COPY.settingsHelp}</p> : null}
      <div role="status" aria-live="polite" aria-atomic="true" className="text-[12px] leading-5 text-secondary">
        {message}{reference.message ? <span className="mt-1 block">{reference.message}</span> : null}
      </div>
      {state.error ? <p role="alert" className="rounded border border-danger bg-danger-surface p-3 text-[12px] text-primary">{state.error}</p> : null}
      <div className={`${DIALOG_FOOTER_CLASS} flex-wrap`}>
        <button type="button" className={secondaryButtonClass} onClick={close}>{phase === 'finished' ? COPY.done : phase === 'ready' ? COPY.discard : COPY.cancel}</button>
        <button type="button" aria-disabled={phase === 'ready' || phase === 'releasing' ? !canChangeSettings : !canPrepare} className={secondaryButtonClass}
          onClick={() => { if (canChangeSettings) void changeSettings(); else prepareFromControl(); }}>{phase === 'ready' || phase === 'releasing' ? COPY.changeSettings : COPY.prepare}</button>
        <button type="button" aria-disabled={!canDownload} className={`${buttonClass} border-action-border bg-action text-white hover:bg-action-hover`} onClick={downloadFromControl}>{COPY.download}</button>
      </div>
    </form>
  </Dialog>;
}
