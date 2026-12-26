import { FileImage, FileStack, Layers, Shapes } from 'lucide-react';
import { useId, useLayoutEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { AI_MARK_COPY, aiMadeInExport, aiMadeInLayers, aiMarkChoice, chooseAiMark } from '@/lib/layer/aiMark';
import { photoshopSupportCopy } from '@/lib/project/photoshopCopy';
import type { LayeredExportMode } from '@/lib/project/layeredExportWorkflow';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Checkbox, Dialog, Switch, Tooltip } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, type DialogTone } from '@/ui/primitives/dialogParts';
import { DialogChoiceCards, type DialogChoice } from '@/ui/primitives/dialogChoiceParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { LAYERED_EXPORT_DIALOG_COPY as COPY } from './layeredExportCopy';
import { LayeredExportReportComparison } from './LayeredExportReportComparison';
import { useLayeredExportWorkflow, type LayeredExportDialogRequest } from './useLayeredExportWorkflow';

const FIELD_CLASS = TEXT_FIELD_CLASS.dialog;

const QUIET_ACTION_CLASS =
  `${DIALOG_CANCEL_BUTTON_CLASS} aria-disabled:cursor-default aria-disabled:hover:bg-transparent aria-disabled:active:scale-100`;

const PRIMARY_ACTION_CLASS =
  `${DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100`;

const INLINE_ACTION_CLASS =
  'btn btn-ghost focus-ring mo-press inline-flex items-center rounded px-2 py-1 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary';

export function LayeredExportDialog({ request, onClose }: { request: LayeredExportDialogRequest | null; onClose: () => void }) {
  const actions = useCanvasActions();
  const liveDocument = useEditorStore((state) => state.document);
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const selectedCount = selectedLayerIds.length;
  const aiMarkOn = useStore(aiMarkChoice, (choice) => choice.on);
  const workflow = useLayeredExportWorkflow(request, {
    openraster: actions?.exportOpenRaster ?? null,
    'flattened-openraster': actions?.exportFlattenedOpenRaster ?? null,
    photoshop: actions?.exportPhotoshop ?? null,
    svg: actions?.exportSvg ?? null,
  });
  const { state, reference, fileName, setFileName, mode, setMode, selectedLayersOnly, setSelectedLayersOnly, prepare, changeSettings, download, keepReference, clearReference, dismiss } = workflow;
  const inputRef = useRef<HTMLInputElement>(null);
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
  // Prepare and Download stay two steps on purpose: the prepared file's report
  // (format fidelity and the encoder's warnings) is read between them, and
  // useLayeredExportWorkflow waits for that separate decision. Each phase
  // shows only the step it can take, and that step is the one primary, last.
  const reviewing = phase === 'ready' || phase === 'requesting' || phase === 'releasing';
  // Each step swaps the footer's buttons, so the one just pressed unmounts.
  // Move focus to the next step only when it was lost with that button; focus
  // the person moved elsewhere (the name field, the format cards) stays put.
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
        : state.result?.status === 'discarded' ? COPY.discarded : phase === 'failed' && !state.error?.includes(COPY.notRequested) ? COPY.notRequested : '';

  const subtitle = (() => {
    if (details) {
      const sameDoc = liveDocument && liveDocument.id === details.documentId;
      return sameDoc
        ? `${details.documentName} · ${countNoun(liveDocument.layers.length, 'layer')} · ${dimensionText(details.width, details.height, '')}`
        : `${details.documentName} · ${dimensionText(details.width, details.height, '')}`;
    }
    if (liveDocument) {
      return `${liveDocument.name || 'Untitled'} · ${countNoun(liveDocument.layers.length, 'layer')} · ${dimensionText(liveDocument.width, liveDocument.height, '')}`;
    }
    return request ? COPY.formatName(mode) : undefined;
  })();

  const tone: DialogTone = state.result?.status === 'download-requested'
    ? 'success'
    : (details && details.warnings.length > 0) || state.result?.status === 'download-unconfirmed'
      ? 'warn'
      : 'tool';

  // Keep the chosen card active while settings are frozen; disabling only the
  // other cards preserves the accent highlight and blocks format switching.
  const formatChoices: readonly DialogChoice<LayeredExportMode>[] = [
    {
      disabled: frozen && mode !== 'openraster',
      hint: '.ora, editable layers',
      icon: Layers,
      label: 'OpenRaster',
      value: 'openraster',
    },
    {
      disabled: frozen && mode !== 'flattened-openraster',
      hint: '.ora, one merged layer',
      icon: FileImage,
      label: 'Flattened',
      value: 'flattened-openraster',
    },
    {
      disabled: frozen && mode !== 'photoshop',
      hint: '.psd, layers',
      icon: FileStack,
      label: 'Photoshop',
      value: 'photoshop',
    },
    {
      disabled: frozen && mode !== 'svg',
      hint: '.svg, sharp shapes and text',
      icon: Shapes,
      label: 'SVG',
      value: 'svg',
    },
  ];

  const aiMade = !liveDocument ? undefined
    : mode === 'svg' && selectedLayersOnly && selectedCount > 0 ? aiMadeInLayers(liveDocument, new Set(selectedLayerIds))
      : aiMadeInExport(liveDocument);

  const handleClearReference = () => {
    clearReference();
    // Both Replace Reference and Clear Reference unmount when the reference clears;
    // move focus to a persistent visible control in the dialog.
    (downloadRef.current ?? prepareRef.current ?? inputRef.current)?.focus();
  };

  const supportFooter = (
    <div className="space-y-2 border-t border-hairline pt-2.5">
      {phase === 'ready' || phase === 'releasing' ? <p>{COPY.reviseHelp}</p> : null}
      <p>{COPY.nativeProject}</p>
      {canDownload && !reference.details ? (
        <div>
          <Tooltip content={COPY.referenceHelp} side="top">
            <button
              className={`-ml-2 ${INLINE_ACTION_CLASS}`}
              onClick={keepReference}
              type="button"
            >
              {COPY.keepReference}
            </button>
          </Tooltip>
        </div>
      ) : null}
    </div>
  );

  const footer = (
    <div className="flex w-full flex-wrap items-center justify-between gap-2" ref={footerRef}>
      {phase !== 'finished' && reviewing ? (
        <button
          aria-disabled={!canChangeSettings}
          className={QUIET_ACTION_CLASS}
          onClick={() => { if (canChangeSettings) void changeSettings(); }}
          type="button"
        >
          {COPY.changeSettings}
        </button>
      ) : null}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <button
          className={phase === 'finished' ? PRIMARY_ACTION_CLASS : QUIET_ACTION_CLASS}
          onClick={close}
          ref={closeRef}
          type="button"
        >
          {phase === 'finished' ? COPY.done : phase === 'ready' ? COPY.discard : COPY.cancel}
        </button>
        {phase === 'finished' ? null : reviewing ? (
          <button
            aria-disabled={!canDownload}
            className={PRIMARY_ACTION_CLASS}
            onClick={downloadFromControl}
            ref={downloadRef}
            type="button"
          >
            {COPY.download}
          </button>
        ) : (
          <button
            aria-disabled={!canPrepare}
            className={PRIMARY_ACTION_CLASS}
            onClick={prepareFromControl}
            ref={prepareRef}
            type="button"
          >
            {retryPhotoshop ? photoshopSupportCopy.retry : COPY.prepare}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <Dialog
      footer={footer}
      icon={Layers}
      initialFocusRef={inputRef}
      onOpenChange={(open) => { if (!open) close(); }}
      open={request !== null}
      scrollHint
      subtitle={subtitle}
      surfaceWidthClass={reference.details ? 'w-[min(920px,calc(100vw-32px))]' : 'w-[min(560px,calc(100vw-32px))]'}
      title={COPY.title}
      tone={tone}
    >
      <form
        aria-busy={pending}
        className="space-y-4"
        onSubmit={(event) => { event.preventDefault(); if (!frozen) prepareFromControl(); }}
      >
        <div className="space-y-1.5">
          <label className={`block ${DIALOG_SECTION_LABEL_CLASS}`} htmlFor={nameId}>{COPY.fileName}</label>
          <input
            aria-describedby={nameHelpId}
            className={FIELD_CLASS}
            id={nameId}
            onChange={(event) => { if (!frozen) setFileName(event.currentTarget.value); }}
            onCompositionEnd={() => { composingRef.current = null; }}
            onCompositionStart={() => { if (!frozen) composingRef.current = request; }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (composingRef.current === request || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
            }}
            readOnly={frozen}
            ref={inputRef}
            value={fileName}
          />
          <p className="sr-only" id={nameHelpId}>{COPY.fileNameHelp}</p>
        </div>

        <DialogChoiceCards
          choices={formatChoices}
          label={COPY.format}
          onChange={(value) => { if (!frozen) setMode(value); }}
          value={mode}
        />

        {mode === 'svg' && liveDocument && selectedCount > 0 && liveDocument.layers.length > 1 ? (
          <Checkbox checked={selectedLayersOnly} disabled={frozen} label={COPY.selectedOnly(selectedCount)}
            onChange={(event) => setSelectedLayersOnly(event.currentTarget.checked)} />
        ) : null}

        {aiMade ? (
          <Switch
            checked={aiMarkOn}
            className="w-full"
            data-export-ai-mark={aiMade}
            disabled={frozen}
            label={<span className="text-secondary">{AI_MARK_COPY[aiMade]}</span>}
            onChange={(event) => { chooseAiMark(event.target.checked); }}
            rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11"
          />
        ) : null}

        {reference.details ? (
          <div className="flex flex-wrap items-center justify-end gap-1 border-t border-hairline pt-2">
            {canDownload ? (
              <Tooltip content={COPY.referenceHelp} side="top">
                <button
                  className={INLINE_ACTION_CLASS}
                  onClick={keepReference}
                  type="button"
                >
                  {COPY.replaceReference}
                </button>
              </Tooltip>
            ) : null}
            <button
              className={INLINE_ACTION_CLASS}
              onClick={handleClearReference}
              type="button"
            >
              {COPY.clearReference}
            </button>
          </div>
        ) : null}

        <LayeredExportReportComparison
          current={details}
          reference={reference.details}
          supportFooter={supportFooter}
        />

        <div
          aria-atomic="true"
          aria-live="polite"
          className={message || reference.message ? 'text-[11px] leading-4 text-muted' : 'sr-only'}
          role="status"
        >
          {message}
          {reference.message ? <span className="mt-1 block">{reference.message}</span> : null}
        </div>

        {state.error ? (
          <p className="rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-5 text-primary" role="alert">
            {state.error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
