import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Focus } from 'lucide-react';

import type { Compositor } from '@/engine/Compositor';
import type { BlurToUndo } from '@/lib/pixelOps/photoBlurTrial';
import { useRecoverDetailRequests } from '@/lib/shell/recoverDetailState';
import { openToneAdjustmentOfType } from '@/lib/shell/toneAdjustmentEntry';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { busyWorkAnnouncement, cancelBusyWorkLabel } from '@/ui/canvas/busyOverlayCopy';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openFilterCanvasPreview, type FilterCanvasPreview } from '@/ui/dialogs/filterDialogCanvasPreview';
import { isOverCanvas, isPhotoSheetBackdrop, PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { PhotoSheetFooter, PhotoSheetTrouble, useFocusOnWhatWorks } from '@/ui/dialogs/PhotoSheetParts';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS, EditorNotice } from '@/ui/layout/EditorNoticeSeat';
import { Dialog, DraftNumberInput, Slider } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { WaitLine } from '@/ui/primitives/Waiting';
import { WAITING_COPY } from '@/ui/primitives/waitingCopy';

import { RECOVER_DETAIL_COPY as COPY } from './recoverDetailCopy';
import {
  RECOVER_DETAIL_DEFAULT_STRENGTH,
  RECOVER_DETAIL_MAX_STRENGTH,
  RECOVER_DETAIL_MIN_STRENGTH,
} from './recoverDetailMath';
import {
  commitRecoverDetailPixels,
  prepareRecoverDetailTarget,
  readActiveLayerBlur,
  recoverDetailCoverage,
  RecoverDetailEngine,
  type RecoverDetailComputed,
} from './recoverDetailSession';

/** Work finishing sooner than this does not flash a busy line under the slider. */
const SPOKEN_OF_MS = 250;
/** Coalesces rapid slider drags before terminating and restarting the worker. */
const SLIDER_DEBOUNCE_MS = 90;

interface OpenedSession {
  readonly compositor: Compositor;
  readonly document: Document;
  readonly layer: Layer;
  readonly found: BlurToUndo;
  readonly width: number;
  readonly height: number;
}

type ReadPhase =
  | { readonly kind: 'reading' }
  | { readonly kind: 'selection-misses' }
  | { readonly kind: 'no-blur' }
  | { readonly kind: 'ready'; readonly session: OpenedSession }
  | { readonly kind: 'refused'; readonly reason: string };

function RecoverDetailSheet({ onClose }: Readonly<{ onClose: () => void }>) {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions();
  const surfaceStyle = usePhotoSheetOverPanels(true);
  const firstRef = useRef<HTMLSpanElement>(null);
  const [openedDocId] = useState<string | null>(() => useEditorStore.getState().document?.id ?? null);

  const [phase, setPhase] = useState<ReadPhase>({ kind: 'reading' });
  const [strength, setStrength] = useState(RECOVER_DETAIL_DEFAULT_STRENGTH);
  const [showsBefore, setShowsBefore] = useState(false);
  const [backdropBefore, setBackdropBefore] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [notice, setNotice] = useState<HeldClampNotice | null>(null);
  const [readyFor, setReadyFor] = useState<{ readonly strength: number; readonly computed: RecoverDetailComputed } | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const [saysWorking, setSaysWorking] = useState(false);

  const engineRef = useRef<RecoverDetailEngine | null>(null);
  const previewRef = useRef<FilterCanvasPreview | null>(null);
  const computeAbortRef = useRef<AbortController | null>(null);
  const applyAbortRef = useRef<AbortController | null>(null);

  const liveSelection = useEditorStore((state) => state.document?.selection ?? null);
  const documentLeft = useEditorStore((state) => state.hubOpen || (openedDocId !== null && state.document?.id !== openedDocId));

  const session = phase.kind === 'ready' ? phase.session : null;
  const coverage = useMemo(() => {
    if (!session) return 'whole' as const;
    return recoverDetailCoverage(
      session.layer,
      { width: session.width, height: session.height },
      session.document.selection,
      'selection',
    );
  }, [session]);
  const selectionMissesLayer = phase.kind === 'selection-misses' || coverage === 'none';

  // Phase 1: open session, short-circuit non-overlapping selections, read blur in worker, then load source pixels once.
  useEffect(() => {
    const stop = new AbortController();
    const engine = new RecoverDetailEngine();
    engineRef.current = engine;

    void (async () => {
      const target = await prepareRecoverDetailTarget(stop.signal);
      if (stop.signal.aborted) return;
      if (!target.ok) {
        setPhase({ kind: 'refused', reason: target.reason });
        return;
      }
      const { compositor, document, layer } = target;
      const { w: width, h: height } = layerSourceSize(layer);
      const initialCoverage = recoverDetailCoverage(layer, { width, height }, document.selection, 'selection');
      if (initialCoverage === 'none') {
        setPhase({ kind: 'selection-misses' });
        return;
      }
      const found = await readActiveLayerBlur(compositor, document, layer, engine, stop.signal, initialCoverage);
      if (stop.signal.aborted) return;
      if (!found) {
        setPhase({ kind: 'refused', reason: COPY.unread });
        return;
      }
      if (found === 'sharp' || found === 'rims') {
        setPhase({ kind: 'no-blur' });
        return;
      }
      const sourcePixels = await compositor.readLayerPixelsSrgbAsync(layer, stop.signal);
      if (stop.signal.aborted) return;
      if (!sourcePixels) {
        setPhase({ kind: 'refused', reason: COPY.unread });
        return;
      }
      const loaded = await engine.loadSource(sourcePixels.data, sourcePixels.width, sourcePixels.height, stop.signal);
      if (stop.signal.aborted) return;
      if (!loaded) {
        setPhase({ kind: 'refused', reason: COPY.unread });
        return;
      }
      setPhase({
        kind: 'ready',
        session: { compositor, document, layer, found, width, height },
      });
    })().catch(() => {
      if (!stop.signal.aborted) setPhase({ kind: 'refused', reason: COPY.failed });
    });

    return () => {
      stop.abort();
      computeAbortRef.current?.abort();
      applyAbortRef.current?.abort();
      previewRef.current?.dispose();
      previewRef.current = null;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Open on-canvas preview lease once ready.
  useEffect(() => {
    if (!session || !actions || selectionMissesLayer) return undefined;
    const preview = openFilterCanvasPreview(actions.previewTransientDocument, () => {
      if (useEditorStore.getState().compareEffectsEnabled) setTrouble(COPY.occupied);
    });
    previewRef.current = preview;
    return () => {
      preview?.dispose();
      if (previewRef.current === preview) previewRef.current = null;
    };
  }, [actions, selectionMissesLayer, session]);

  // Compute full-res + preview pixels whenever strength changes (debounced after initial 100%).
  const initialRunDoneRef = useRef(false);
  useEffect(() => {
    if (!session || selectionMissesLayer) return undefined;
    if (strength === 0) {
      computeAbortRef.current?.abort();
      setTrouble(null);
      previewRef.current?.hide();
      return undefined;
    }

    const delay = initialRunDoneRef.current ? SLIDER_DEBOUNCE_MS : 0;
    initialRunDoneRef.current = true;
    const stop = new AbortController();
    computeAbortRef.current?.abort();
    computeAbortRef.current = stop;

    const timer = window.setTimeout(() => {
      const engine = engineRef.current;
      if (!engine || stop.signal.aborted) return;
      void engine.compute({
        blur: session.found.blur,
        baseAmount: session.found.amount,
        strength,
        coverage,
        preserveAlpha: session.layer.transparencyLocked === true,
        wantPreview: true,
        signal: stop.signal,
      }).then((computed) => {
        if (stop.signal.aborted) return;
        if (!computed) {
          setTrouble(COPY.failed);
          return;
        }
        setTrouble(null);
        setReadyFor({ strength, computed });
      }, () => {
        if (!stop.signal.aborted) setTrouble(COPY.failed);
      });
    }, delay);

    return () => {
      window.clearTimeout(timer);
      stop.abort();
    };
  }, [coverage, selectionMissesLayer, session, strength]);

  // Keep the photo behind the window in sync with readyFor & Before/After state.
  const effectiveBefore = showsBefore || backdropBefore;
  const effectiveBeforeRef = useRef(effectiveBefore);
  effectiveBeforeRef.current = effectiveBefore;
  useEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;
    if (effectiveBefore || strength === 0 || !readyFor) {
      preview.hide();
      return;
    }
    const ok = preview.show(readyFor.computed.preview);
    if (!ok && useEditorStore.getState().compareEffectsEnabled) setTrouble(COPY.occupied);
  }, [effectiveBefore, readyFor, strength]);

  // Hold pointer down on the photo behind the sheet to peek Before.
  useEffect(() => {
    if (!session || selectionMissesLayer) return undefined;
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !isPhotoSheetBackdrop(event.target) || !isOverCanvas(event.clientX, event.clientY)) return;
      setBackdropBefore(true);
    };
    const onUp = () => setBackdropBefore(false);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    };
  }, [selectionMissesLayer, session]);

  const isReading = phase.kind === 'reading';
  const isUpdating = session !== null && !selectionMissesLayer && strength > 0 && readyFor?.strength !== strength && trouble === null;
  const isBusy = isReading || isUpdating || isApplying;

  useEffect(() => {
    if (!isUpdating && !isApplying) { setSaysWorking(false); return undefined; }
    const timer = window.setTimeout(() => setSaysWorking(true), SPOKEN_OF_MS);
    return () => window.clearTimeout(timer);
  }, [isApplying, isUpdating]);

  useFocusOnWhatWorks(!isReading, firstRef);

  const handleClose = useCallback(() => {
    computeAbortRef.current?.abort();
    applyAbortRef.current?.abort();
    engineRef.current?.cancelWork();
    previewRef.current?.dispose();
    previewRef.current = null;
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (documentLeft) handleClose();
  }, [documentLeft, handleClose]);

  const handleUseSharpen = useCallback(() => {
    handleClose();
    openToneAdjustmentOfType('sharpen', () => useEditorStore.getState().addEffectToActiveLayer('sharpen'), true);
  }, [handleClose]);

  const canApply = session !== null
    && trouble === null
    && !selectionMissesLayer
    && !isApplying
    && strength > 0
    && readyFor?.strength === strength;

  const handleApply = useCallback(() => {
    if (!session || !readyFor || readyFor.strength !== strength || strength <= 0 || isApplying || selectionMissesLayer) return;
    const stop = new AbortController();
    applyAbortRef.current?.abort();
    applyAbortRef.current = stop;
    setIsApplying(true);
    setTrouble(null);
    const restorePreview = () => {
      if (!effectiveBeforeRef.current && strength > 0) {
        previewRef.current?.show(readyFor.computed.preview);
      }
    };

    void commitRecoverDetailPixels({
      compositor: session.compositor,
      document: session.document,
      layer: session.layer,
      width: session.width,
      height: session.height,
      output: readyFor.computed.output,
      coverage,
      blur: session.found.blur,
      amount: session.found.amount,
      strength,
      signal: stop.signal,
      beforeCommit: () => previewRef.current?.hide(),
      showToast: actions?.showToast,
    }).then((result) => {
      if (stop.signal.aborted) return;
      setIsApplying(false);
      if (!result.ok) {
        setTrouble(result.reason);
        restorePreview();
        return;
      }
      previewRef.current?.dispose();
      previewRef.current = null;
      onClose();
    }, () => {
      if (stop.signal.aborted) return;
      setIsApplying(false);
      setTrouble(COPY.failed);
      restorePreview();
    });
  }, [actions?.showToast, coverage, isApplying, onClose, readyFor, selectionMissesLayer, session, strength]);

  const handleStrengthChange = (next: number) => {
    setShowsBefore(false);
    setTrouble(null);
    setNotice(null);
    setStrength(Math.max(RECOVER_DETAIL_MIN_STRENGTH, Math.min(RECOVER_DETAIL_MAX_STRENGTH, Math.round(next))));
  };

  const sliderOff = session === null || selectionMissesLayer || isApplying;
  const showsSpinner = isReading || (isApplying && saysWorking) || (isUpdating && saysWorking);
  const shownNote = isReading
    ? COPY.reading
    : isApplying && saysWorking
      ? COPY.applying
      : isUpdating && saysWorking
        ? COPY.working
        : session
          ? strength === 0
            ? COPY.unchanged
            : session.found.blur.kind === 'smear'
              ? COPY.foundShake
              : COPY.foundFocus
          : '';

  const footer = phase.kind === 'no-blur' ? (
    <>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} data-photo-sheet-cancel="" onClick={handleClose} type="button">{COPY.cancel}</button>
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={handleUseSharpen} type="button">{COPY.trySharpen}</button>
    </>
  ) : phase.kind === 'refused' ? (
    <button className={DIALOG_CANCEL_BUTTON_CLASS} data-photo-sheet-cancel="" onClick={handleClose} type="button">{COPY.cancel}</button>
  ) : (
    <PhotoSheetFooter
      canKeep={canApply}
      copy={{ cancel: COPY.cancel, keep: COPY.apply }}
      onBefore={setShowsBefore}
      onCancel={handleClose}
      onKeep={handleApply}
      showsBefore={showsBefore}
    />
  );

  return (
    <Dialog
      dismissable={false}
      escapeDismissable
      footer={footer}
      icon={Focus}
      initialFocusRef={firstRef}
      onOpenChange={(next) => { if (!next) handleClose(); }}
      open
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceClassName="!z-[51]"
      surfaceStyle={surfaceStyle}
      surfaceWidthClass="w-[min(372px,calc(100vw-24px))]"
      title={COPY.title}
      tone="tool"
    >
      <div
        aria-busy={isBusy}
        className="flex flex-col gap-4"
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.repeat || event.defaultPrevented || event.nativeEvent.isComposing
            || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
            || !(event.target as HTMLElement).matches('[role="slider"]')) return;
          if (!canApply) return;
          event.preventDefault();
          handleApply();
        }}
      >
        {phase.kind === 'no-blur' ? (
          <p className="text-[13px] leading-5 text-primary" role="status">{COPY.noBlur}</p>
        ) : phase.kind === 'refused' ? (
          <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary" role="alert">
            {phase.reason}
          </p>
        ) : (
          <>
            {selectionMissesLayer ? (
              <p
                className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary"
                role="status"
              >
                {COPY.selectionMisses}
              </p>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] leading-4 text-primary">{COPY.strength}</span>
                <DraftNumberInput
                  aria-label={`${COPY.strength} value`}
                  disabled={sliderOff}
                  flush
                  label=""
                  math
                  max={RECOVER_DETAIL_MAX_STRENGTH}
                  min={RECOVER_DETAIL_MIN_STRENGTH}
                  onClamp={(typed, kept) => setNotice(heldClampNotice(COPY.strength, typed, kept, '%'))}
                  onCommit={handleStrengthChange}
                  step={1}
                  unit="%"
                  value={strength}
                  variant="inline"
                />
              </div>
              <Slider
                defaultValue={RECOVER_DETAIL_DEFAULT_STRENGTH}
                disabled={sliderOff}
                disabledTooltip={isReading ? COPY.reading : undefined}
                label={COPY.strength}
                max={RECOVER_DETAIL_MAX_STRENGTH}
                min={RECOVER_DETAIL_MIN_STRENGTH}
                onChange={handleStrengthChange}
                step={1}
                thumbRef={firstRef}
                value={strength}
                valueText={`${String(strength)}%`}
              />
              {!selectionMissesLayer ? (
                <div className="flex h-4 items-center gap-1.5 text-[12px] leading-4 text-secondary">
                  <p aria-live="polite" className="flex items-center gap-1.5" role="status">
                    {showsSpinner ? <BusyMark size={12} /> : null}
                    {shownNote}
                  </p>
                </div>
              ) : null}
            </div>
            <ClampNotice text={heldClampText(notice, { [COPY.strength]: strength })} />
            {liveSelection && !selectionMissesLayer ? (
              <p className="text-[11px] leading-4 text-secondary">{COPY.selectionOnly}</p>
            ) : null}
          </>
        )}
        <PhotoSheetTrouble
          copy={{ occupied: COPY.occupied, turnOffCompare: COPY.turnOffCompare }}
          onCompareOff={() => {
            setTrouble(null);
            if (readyFor && !effectiveBefore && strength > 0) {
              previewRef.current?.show(readyFor.computed.preview);
            }
          }}
          trouble={trouble}
        />
      </div>
    </Dialog>
  );
}

/** Filter ▸ Sharp and Soft ▸ Recover Detail…: mounts on demand, resets on each open, and shows progress while Repeat runs. */
export function RecoverDetailDialog() {
  const requests = useRecoverDetailRequests((state) => state.requests);
  const repeating = useRecoverDetailRequests((state) => state.repeating);
  const [openVisit, setOpenVisit] = useState(0);

  useEffect(() => {
    if (requests > 0) setOpenVisit(requests);
  }, [requests]);

  return (
    <>
      {openVisit > 0 ? <RecoverDetailSheet key={openVisit} onClose={() => setOpenVisit(0)} /> : null}
      {repeating ? (
        <EditorNotice>
          <div className={EDITOR_NOTICE_CLASS + ' wait-quiet border-border bg-panel font-medium'} role="status">
            <span aria-hidden="true" className="inline-flex shrink-0"><BusyMark size={14} /></span>
            <span className={EDITOR_NOTICE_MESSAGE_CLASS}>{busyWorkAnnouncement(COPY.title)}</span>
            <WaitLine long={WAITING_COPY.longWork} />
            <button
              aria-keyshortcuts="Escape"
              aria-label={cancelBusyWorkLabel(COPY.title)}
              className="btn btn-quiet focus-ring mo-press pointer-events-auto h-8 rounded shrink-0 bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
              onClick={repeating.cancel}
              type="button"
            >
              {COPY.cancel}
            </button>
          </div>
        </EditorNotice>
      ) : null}
    </>
  );
}
