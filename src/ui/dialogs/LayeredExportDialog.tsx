import { photoshopSupportCopy } from '@/lib/project/photoshopCopy';
import { Layers } from 'lucide-react';
import { useId, useLayoutEffect, useRef } from 'react';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog, Select, Tooltip } from '@/ui/primitives';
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
  const keepRef = useRef<HTMLButtonElement>(null);
  const composingRef = useRef<LayeredExportDialogRequest | null>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const prepareRef = useRef<HTMLButtonElement>(null);
  const downloadRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const lastPhaseRef = useRef<typeof state.phase | null>(null);
  const nameId = useId();
  const nameHelpId = useId();
  const { details, phase } = state;
  const pending = phase === 'preparing' || phase === 'requesting' || phase === 'releasing';
  const frozen = phase !== 'editing' && phase !== 'failed';
  const canPrepare = request !== null && !frozen;
  const retryPhotoshop = phase === 'failed' && state.error === photoshopSupportCopy.unavailable;
  const canChangeSettings = request !== null && phase === 'ready';
  const canDownload = request !== null && phase === 'ready';
  const prepareFromControl = () => { if (canPrepare && composingRef.current !== request) prepare(); };
  const downloadFromControl = () => { if (canDownload) download(); };
  const close = () => { composingRef.current = null; dismiss(); onClose(); };
  const buttonClass = `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border px-3 text-[12px] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(pointer:coarse)]:min-h-[44px]`;
  const secondaryButtonClass = `${buttonClass} border-control bg-input text-primary hover:bg-hover`;
  const primaryButtonClass = `${buttonClass} border-action-border bg-action text-white hover:bg-action-hover`;
  // Prepare and Download stay two steps on purpose: the prepared file's report
  // (format fidelity and the encoder's warnings) is read between them, and
  // useLayeredExportWorkflow waits for that separate decision. Each phase
  // shows only the step it can take, and that step is the one primary, last.
  const reviewing = phase === 'ready' || phase === 'requesting' || phase === 'releasing';
  // Each step swaps the footer's buttons, so the one just pressed unmounts.
  // Move focus to the next step only when it was lost with that button; focus
  // the person moved elsewhere (the name field, the format menu) stays put.
  useLayoutEffect(() => {
    const previous = lastPhaseRef.current;
    lastPhaseRef.current = phase;
    const footer = footerRef.current;
    if (previous === null || previous === phase || !footer) return;
    const target = phase === 'ready' ? downloadRef.current : phase === 'finished' ? closeRef.current
      : phase === 'editing' || phase === 'failed' ? prepareRef.current : null;
    if (!target) return;
    const active = footer.ownerDocument.activeElement;
    const lost = active === null || active === footer.ownerDocument.body
      || active === footer.closest('[role="dialog"]') || !active.isConnected;
    if (lost) target.focus();
  }, [phase]);
  const message = phase === 'preparing' ? COPY.preparing : phase === 'releasing' ? COPY.releasing : phase === 'requesting' ? COPY.requesting
    : phase === 'ready' ? COPY.ready : state.result?.status === 'download-requested' ? COPY.requested
      : state.result?.status === 'download-unconfirmed' ? COPY.unconfirmed
        : state.result?.status === 'discarded' ? COPY.discarded : phase === 'failed' ? COPY.notRequested : '';
  return <Dialog open={request !== null} onOpenChange={(open) => { if (!open) close(); }}
    title={COPY.title} description={COPY.description} icon={Layers} initialFocusRef={inputRef}
    surfaceWidthClass={reference.details ? 'w-[min(920px,calc(100vw-32px))]' : 'w-[min(560px,calc(100vw-32px))]'}>
    <form className="mt-4 space-y-4" aria-busy={pending} onSubmit={(event) => { event.preventDefault(); if (!frozen) prepareFromControl(); }}>
      <div className="space-y-1.5">
        <label className="block text-[12px] text-secondary" htmlFor={nameId}>{COPY.fileName}</label>
        <input ref={inputRef} id={nameId} className="focus-ring min-h-9 w-full rounded border border-control bg-input px-2 text-[12px] text-primary [@media(pointer:coarse)]:min-h-[44px]"
          value={fileName} readOnly={frozen} aria-describedby={nameHelpId}
          onCompositionStart={() => { if (!frozen) composingRef.current = request; }} onCompositionEnd={() => { composingRef.current = null; }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (composingRef.current === request || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
          }}
          onChange={(event) => { if (!frozen) setFileName(event.currentTarget.value); }} />
        <p id={nameHelpId} className="sr-only">{COPY.fileNameHelp}</p>
      </div>
      <div className="space-y-1.5">
        <p className="text-[12px] text-secondary">{COPY.format}</p>
        <Select value={mode} label={COPY.format} disabled={frozen}
          className="min-h-9 w-full [@media(pointer:coarse)]:min-h-[44px]"
          options={(['openraster', 'flattened-openraster', 'photoshop'] as const).map(value => ({ value, label: COPY.formatName(value) }))}
          tooltip={`${COPY.formatHelp(mode)} ${COPY.nativeProject}`}
          onChange={(value) => {
            if (!frozen && (value === 'openraster' || value === 'flattened-openraster' || value === 'photoshop')) setMode(value);
          }} />
      </div>
      {canDownload || reference.details ? <div className="flex flex-wrap gap-2">
        {canDownload ? <Tooltip content={COPY.referenceHelp} side="top">
          <button type="button" className={secondaryButtonClass} onClick={keepReference} ref={keepRef}>
            {reference.details ? COPY.replaceReference : COPY.keepReference}
          </button>
        </Tooltip> : null}
        {reference.details ? <button type="button" className={secondaryButtonClass} onClick={() => {
          clearReference();
          // Clear Reference unmounts with the reference; keep focus in the dialog.
          (keepRef.current ?? inputRef.current)?.focus();
        }}>{COPY.clearReference}</button> : null}
      </div> : null}
      <LayeredExportReportComparison current={details} reference={reference.details} />
      {phase === 'ready' || phase === 'releasing' ? <p className="text-[12px] leading-5 text-secondary">{COPY.reviseHelp}</p> : null}
      <div role="status" aria-live="polite" aria-atomic="true" className="text-[12px] leading-5 text-secondary">
        {message}{reference.message ? <span className="mt-1 block">{reference.message}</span> : null}
      </div>
      {state.error ? <p role="alert" className="rounded border border-danger bg-danger-surface p-3 text-[12px] text-primary">{state.error}</p> : null}
      <div ref={footerRef} className={`${DIALOG_FOOTER_CLASS} flex-wrap`}>
        <button ref={closeRef} type="button" className={phase === 'finished' ? primaryButtonClass : secondaryButtonClass} onClick={close}>{phase === 'finished' ? COPY.done : phase === 'ready' ? COPY.discard : COPY.cancel}</button>
        {phase === 'finished' ? null : reviewing ? <>
          <button type="button" aria-disabled={!canChangeSettings} className={secondaryButtonClass}
            onClick={() => { if (canChangeSettings) void changeSettings(); }}>{COPY.changeSettings}</button>
          <button ref={downloadRef} type="button" aria-disabled={!canDownload} className={primaryButtonClass} onClick={downloadFromControl}>{COPY.download}</button>
        </> : <button ref={prepareRef} type="button" aria-disabled={!canPrepare} className={primaryButtonClass} onClick={prepareFromControl}>{retryPhotoshop ? photoshopSupportCopy.retry : COPY.prepare}</button>}
      </div>
    </form>
  </Dialog>;
}
