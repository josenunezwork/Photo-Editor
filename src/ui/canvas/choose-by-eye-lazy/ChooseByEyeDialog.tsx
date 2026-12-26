import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Eye, Grid3x3, Undo2 } from 'lucide-react';

import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { closeChooseByEye, useChooseByEyeDialog } from '@/lib/shell/chooseByEyeState';
import { dimensionText } from '@/lib/shell/copyFormat';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { openNewAdjustmentLayer } from '@/lib/shell/toneAdjustmentEntry';
import { flushPendingRasterCommit, hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { Dialog, Switch } from '@/ui/primitives';
import { BeforePill } from '@/ui/primitives/beforeCompare';
import { choiceCard } from '@/ui/primitives/choiceCard';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS,
  DIALOG_RESET_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBMIT_REASON_CLASS,
} from '@/ui/primitives/dialogLayout';

import { CHOOSE_BY_EYE_COPY as COPY } from './chooseByEyeCopy';
import {
  applyChooseByEyeToDocument,
  CHOOSE_BY_EYE_GRID,
  compileChooseByEyeLayers,
  downsampleChooseByEyeSample,
  isZeroChooseByEyeState,
  measureChooseByEyePhoto,
  measurePerceptualDelta,
  renderChooseByEyePreview,
  stepChooseByEyeState,
  sumChooseByEyeSteps,
  type ChooseByEyeDirection,
  type ChooseByEyePhotoProfile,
  type ChooseByEyeStep,
  type CompiledChooseByEyeLayer,
  type SmallRgba,
} from './chooseByEyeMath';

const LARGE_COPY_EDGE = 512;
const TILE_COPY_EDGE = 220;
const LOOK_TRIES = 40;
const LOOK_AGAIN_MS = 200;
/** Minimum subject RMS delta from center to stay clickable at thumbnail size (normal / finer steps). */
const MIN_VISIBLE_TILE_DELTA = 2.4;
const MIN_VISIBLE_FINE_TILE_DELTA = 1.3;

interface LoadedPhoto {
  readonly large: SmallRgba;
  readonly tile: SmallRgba;
  readonly profile: ChooseByEyePhotoProfile;
}

function paintRgbaToCanvas(canvas: HTMLCanvasElement | null, width: number, height: number, pixels: Uint8ClampedArray): void {
  if (!canvas || width < 1 || height < 1) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imageData = ctx.createImageData(width, height);
  imageData.data.set(pixels);
  ctx.putImageData(imageData, 0, 0);
}

interface BodyFooterState {
  readonly visit: number;
  readonly stepCount: number;
  readonly canApply: boolean;
}

const ZERO_FOOTER_STATE: BodyFooterState = Object.freeze({
  visit: -1,
  stepCount: 0,
  canApply: false,
});

export type CommitOutcome = 'ok' | 'busy' | 'changed' | 'failed';

export function commitChooseByEye(expectedDocumentId: string, layers: readonly CompiledChooseByEyeLayer[]): CommitOutcome {
  if (layers.length === 0) return 'failed';
  const port = shopReadyPort();
  if (port?.editIsActive() || hasPendingRasterCommit()) return 'busy';
  flushPendingRasterCommit();
  const { commitDocumentChange, document } = useEditorStore.getState();
  if (!document || document.id !== expectedDocumentId) return 'changed';
  const { after, addedLayerIds, topEffectId } = applyChooseByEyeToDocument(document, layers);
  if (addedLayerIds.length === 0) return 'failed';
  let committed = false;
  openNewAdjustmentLayer(() => {
    const topId = addedLayerIds.at(-1)!;
    committed = Boolean(commitDocumentChange(COPY.title, document, after, { selectedLayerIdsAfter: [topId] }));
    if (committed) {
      port?.markDirty();
      if (topEffectId) useEditorStore.getState().selectEffect(topEffectId);
    }
  });
  return committed ? 'ok' : 'failed';
}

function ChooseByEyeBody({
  visit,
  centerRef,
  onResetBind,
  onApplyBind,
  onStateChange,
}: {
  visit: number;
  centerRef: RefObject<HTMLButtonElement>;
  onResetBind: (fn: () => void) => void;
  onApplyBind: (fn: () => void) => void;
  onStateChange: (state: BodyFooterState) => void;
}) {
  const [sourceDoc] = useState(() => useEditorStore.getState().document);
  const [loaded, setLoaded] = useState<LoadedPhoto | null>(null);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [steps, setSteps] = useState<readonly ChooseByEyeStep[]>([]);
  const [fine, setFine] = useState(false);
  const [holdingBefore, setHoldingBefore] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(4);
  const [limitFlags, setLimitFlags] = useState<Readonly<Partial<Record<ChooseByEyeDirection, boolean>>>>({});

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tileCanvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const largeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const tileScratchRef = useRef<Uint8ClampedArray[]>([]);
  const largeAfterRef = useRef<Uint8ClampedArray | null>(null);
  const largeBeforeRef = useRef<Uint8ClampedArray | null>(null);
  const holdingBeforeRef = useRef(false);
  holdingBeforeRef.current = holdingBefore;

  // Capture ONE small averaged composite copy asynchronously after any full-res upgrade and GPU idle,
  // never falling back to synchronous gl.readPixels so 24 MP photos cannot stall the window.
  useEffect(() => {
    if (!sourceDoc) {
      setFailed(true);
      return undefined;
    }
    const abort = new AbortController();
    void (async () => {
      try {
        await awaitPendingFullResolutionUpgrade(sourceDoc.id);
      } catch {
        if (!abort.signal.aborted) setFailed(true);
        return;
      }
      if (abort.signal.aborted) return;
      for (let attempt = 0; attempt < LOOK_TRIES && !abort.signal.aborted; attempt += 1) {
        const currentDoc = useEditorStore.getState().document;
        if (!currentDoc || currentDoc.id !== sourceDoc.id) {
          if (!abort.signal.aborted) setFailed(true);
          return;
        }
        const compositor = shopReadyPort()?.renderer() ?? null;
        let sample: SmallRgba | null = null;
        if (compositor) {
          await compositor.whenGpuIdle(abort.signal).catch(() => undefined);
          if (abort.signal.aborted) return;
          const liveDoc = useEditorStore.getState().document;
          if (!liveDoc || liveDoc.id !== sourceDoc.id) {
            if (!abort.signal.aborted) setFailed(true);
            return;
          }
          sample = await compositor
            .captureCompositeSampleAsync(liveDoc, LARGE_COPY_EDGE, abort.signal, undefined, true)
            .catch(() => null);
        }
        if (abort.signal.aborted) return;
        if (sample && sample.width > 0 && sample.height > 0) {
          const large: SmallRgba = {
            width: sample.width,
            height: sample.height,
            data: sample.data instanceof Uint8Array ? sample.data : new Uint8Array(sample.data),
          };
          const tile = downsampleChooseByEyeSample(large, TILE_COPY_EDGE);
          const profile = measureChooseByEyePhoto(large);
          largeBeforeRef.current = new Uint8ClampedArray(large.data);
          largeAfterRef.current = new Uint8ClampedArray(large.data.length);
          tileScratchRef.current = CHOOSE_BY_EYE_GRID.map(() => new Uint8ClampedArray(tile.data.length));
          setLoaded({ large, tile, profile });
          return;
        }
        await new Promise((resolve) => { setTimeout(resolve, LOOK_AGAIN_MS); });
      }
      if (!abort.signal.aborted) setFailed(true);
    })();
    return () => abort.abort();
  }, [sourceDoc]);

  const currentState = useMemo(() => sumChooseByEyeSteps(steps), [steps]);
  const hasChanges = !isZeroChooseByEyeState(currentState);
  const compiledLayers = useMemo(
    () => (loaded ? compileChooseByEyeLayers(currentState, loaded.profile) : []),
    [currentState, loaded],
  );

  const stepBack = useCallback(() => {
    setProblem(null);
    setSteps((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
  }, []);

  const resetAll = useCallback(() => {
    setProblem(null);
    setSteps([]);
    setHoldingBefore(false);
  }, []);

  const chooseDirection = useCallback((direction: ChooseByEyeDirection) => {
    if (!loaded) return;
    if (loaded.profile.isMonochrome && (direction === 'more-color' || direction === 'less-color')) return;
    if (limitFlags[direction]) return;
    setProblem(null);
    setSteps((prev) => [...prev, { direction, fine }]);
  }, [fine, limitFlags, loaded]);

  const applyAndClose = useCallback(() => {
    if (compiledLayers.length === 0) return;
    if (!sourceDoc) {
      setProblem(COPY.changedDocument);
      return;
    }
    const outcome = commitChooseByEye(sourceDoc.id, compiledLayers);
    if (outcome === 'ok') {
      closeChooseByEye();
      return;
    }
    setProblem(
      outcome === 'busy'
        ? COPY.busy
        : outcome === 'changed'
          ? COPY.changedDocument
          : COPY.applyFailed,
    );
  }, [compiledLayers, sourceDoc]);

  useEffect(() => {
    onResetBind(resetAll);
    onApplyBind(applyAndClose);
  }, [applyAndClose, onApplyBind, onResetBind, resetAll]);

  useLayoutEffect(() => {
    onStateChange({ visit, stepCount: steps.length, canApply: compiledLayers.length > 0 });
  }, [compiledLayers.length, onStateChange, steps.length, visit]);

  // Render the 9 tiles and the large preview synchronously from the one small copy (< 25 ms).
  useLayoutEffect(() => {
    if (!loaded) return;
    const t0 = performance.now();
    const { large, tile, profile } = loaded;
    const scratches = tileScratchRef.current;
    const minDelta = fine ? MIN_VISIBLE_FINE_TILE_DELTA : MIN_VISIBLE_TILE_DELTA;

    const centerBuf = renderChooseByEyePreview(tile, compiledLayers, scratches[4]);
    paintRgbaToCanvas(tileCanvasRefs.current[4] ?? null, tile.width, tile.height, centerBuf);

    const nextLimits: Partial<Record<ChooseByEyeDirection, boolean>> = {};
    for (let index = 0; index < CHOOSE_BY_EYE_GRID.length; index += 1) {
      const cell = CHOOSE_BY_EYE_GRID[index]!;
      if (cell === 'center') continue;
      const candidateState = stepChooseByEyeState(currentState, cell, fine);
      const candidateLayers = compileChooseByEyeLayers(candidateState, profile);
      const buf = renderChooseByEyePreview(tile, candidateLayers, scratches[index]);
      paintRgbaToCanvas(tileCanvasRefs.current[index] ?? null, tile.width, tile.height, buf);
      const isMonoColor = profile.isMonochrome && (cell === 'more-color' || cell === 'less-color');
      const delta = isMonoColor ? 0 : measurePerceptualDelta(centerBuf, buf, 2, profile.isStudioHighKey);
      if (isMonoColor || delta < minDelta) {
        nextLimits[cell] = true;
      }
    }

    const largeAfter = renderChooseByEyePreview(large, compiledLayers, largeAfterRef.current ?? undefined);
    largeAfterRef.current = largeAfter;
    const shownLarge = holdingBeforeRef.current && hasChanges && largeBeforeRef.current ? largeBeforeRef.current : largeAfter;
    paintRgbaToCanvas(largeCanvasRef.current, large.width, large.height, shownLarge);

    const elapsed = Math.round((performance.now() - t0) * 10) / 10;
    containerRef.current?.setAttribute('data-choose-by-eye-render-ms', String(elapsed));
    setLimitFlags((prev) => {
      const same = CHOOSE_BY_EYE_GRID.every((c) => c === 'center' || Boolean(prev[c]) === Boolean(nextLimits[c]));
      return same ? prev : nextLimits;
    });
  }, [compiledLayers, currentState, fine, hasChanges, loaded]);

  // Fast toggle of Before/After on the large preview without re-running the 9 tiles.
  useLayoutEffect(() => {
    if (!loaded) return;
    const { large } = loaded;
    const pixels = holdingBefore && hasChanges ? largeBeforeRef.current : largeAfterRef.current;
    if (pixels) paintRgbaToCanvas(largeCanvasRef.current, large.width, large.height, pixels);
  }, [hasChanges, holdingBefore, loaded]);

  // Reset Before hold whenever all changes are cleared.
  useEffect(() => {
    if (!hasChanges && holdingBefore) setHoldingBefore(false);
  }, [hasChanges, holdingBefore]);

  // Release Before hold on blur, pointer release, or window keyup (even after Tab moves focus away).
  useEffect(() => {
    if (!holdingBefore) return undefined;
    const stop = () => setHoldingBefore(false);
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (event.key === '\\' || event.key === ' ' || event.key === 'Enter') {
        setHoldingBefore(false);
      }
    };
    window.addEventListener('blur', stop);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('blur', stop);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [holdingBefore]);

  // Allow Backspace to step back even when focus sits on a footer action (Reset, Cancel, Apply).
  useEffect(() => {
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== 'Backspace') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        if ((target as HTMLInputElement).type !== 'checkbox') return;
      }
      event.preventDefault();
      stepBack();
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [stepBack]);

  const moveFocus = useCallback((nextIndex: number) => {
    setFocusedIndex(nextIndex);
    cellRefs.current[nextIndex]?.focus();
  }, []);

  const handleContainerKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      if (compiledLayers.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        applyAndClose();
      }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      stepBack();
      return;
    }
    if (event.key === '\\' && hasChanges) {
      event.preventDefault();
      setHoldingBefore(true);
    }
  }, [applyAndClose, compiledLayers.length, hasChanges, stepBack]);

  const handleGridKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
    if (!(event.target instanceof Element) || !event.target.closest('[data-choose-tile]')) return;

    const row = Math.floor(focusedIndex / 3);
    const col = focusedIndex % 3;
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocus(Math.max(0, row - 1) * 3 + col);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveFocus(Math.min(2, row + 1) * 3 + col);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      moveFocus(row * 3 + Math.max(0, col - 1));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      moveFocus(row * 3 + Math.min(2, col + 1));
    }
  }, [focusedIndex, moveFocus]);

  if (failed) {
    return (
      <div className="flex min-h-[280px] items-center justify-center text-[13px] text-secondary">
        {COPY.unavailable}
      </div>
    );
  }

  const layerNames = compiledLayers.map((layer) => layer.name);

  return (
    <div
      className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1.16fr)_minmax(360px,1fr)]"
      onKeyDown={handleContainerKeyDown}
      ref={containerRef}
    >
      {/* Left: 3x3 ring of eight versions around the current photo */}
      <div className="flex min-w-0 flex-col gap-2">
        <div
          aria-label={COPY.title}
          className="grid grid-cols-3 gap-2"
          onKeyDown={handleGridKeyDown}
          role="group"
        >
          {CHOOSE_BY_EYE_GRID.map((cell, index) => {
            const isCenter = cell === 'center';
            const isUnavailable = !isCenter && Boolean(limitFlags[cell]);
            const label = isCenter
              ? (hasChanges ? COPY.current : COPY.original)
              : COPY.directions[cell];
            return (
              <button
                aria-disabled={isUnavailable ? 'true' : undefined}
                aria-label={isCenter ? `${label}${steps.length > 0 ? `, ${COPY.stepCount(steps.length)}` : ''}` : label}
                className={
                  isCenter
                    ? 'focus-ring focus-visible:!outline-offset-2 relative flex min-w-0 flex-col items-center rounded-floating bg-panel-raised p-1.5 pb-2 shadow-[inset_0_0_0_1.5px_var(--door)] transition-[background-color,box-shadow] duration-[var(--motion-fast)] ease-pro'
                    : `relative flex min-w-0 flex-col items-center rounded-floating p-1.5 pb-2 ${choiceCard(false)}${isUnavailable ? ' opacity-[var(--dim-opacity)] cursor-default' : ''}`
                }
                data-choose-tile={cell}
                key={cell}
                onClick={() => {
                  setFocusedIndex(index);
                  if (!isCenter && !isUnavailable) chooseDirection(cell);
                }}
                onFocus={() => setFocusedIndex(index)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!isCenter && !isUnavailable) chooseDirection(cell);
                  }
                }}
                ref={(node) => {
                  cellRefs.current[index] = node;
                  if (isCenter) {
                    (centerRef as { current: HTMLButtonElement | null }).current = node;
                  }
                }}
                tabIndex={focusedIndex === index ? 0 : -1}
                type="button"
              >
                <span className="flex h-[clamp(96px,15.5vh,144px)] w-full items-center justify-center overflow-hidden rounded-[6px] bg-[var(--bg-inset-on-raised)] shadow-[inset_0_0_0_1px_var(--tile-edge)]">
                  {loaded ? (
                    <canvas
                      className="block max-h-full max-w-full object-contain"
                      data-choose-canvas={cell}
                      ref={(node) => { tileCanvasRefs.current[index] = node; }}
                    />
                  ) : (
                    <span className="text-[11px] text-secondary">{isCenter ? COPY.loading : ''}</span>
                  )}
                </span>
                <span className="mt-1.5 flex max-w-full items-center gap-1.5 text-[12px] font-medium leading-4 text-primary">
                  {isCenter ? (
                    <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--door)]" />
                  ) : null}
                  <span className="truncate">{label}</span>
                  {isCenter && steps.length > 0 ? (
                    <span className="numeric shrink-0 text-[11px] font-normal text-secondary">
                      · {steps.length}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px] leading-4 text-secondary">
          {COPY.keyboardHint}
        </p>
      </div>

      {/* Right: One larger picture with hold-for-before and step controls */}
      <div className="flex min-w-0 flex-col gap-3">
        <div className="relative flex min-h-[clamp(240px,38vh,420px)] flex-1 items-center justify-center overflow-hidden rounded-floating bg-[var(--bg-inset-on-raised)] p-3 shadow-[inset_0_0_0_1px_var(--tile-edge)]">
          {loaded ? (
            <canvas
              aria-label={holdingBefore && hasChanges ? COPY.beforeLabel : COPY.afterLabel}
              className="block max-h-[clamp(220px,44vh,430px)] max-w-full rounded-[4px] object-contain"
              data-choose-large-preview={holdingBefore && hasChanges ? 'before' : 'after'}
              ref={largeCanvasRef}
            />
          ) : (
            <span className="text-[12px] text-secondary">{COPY.loading}</span>
          )}
          {holdingBefore && hasChanges ? (
            <BeforePill className="left-3 top-3" side="before" />
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              aria-disabled={!hasChanges ? 'true' : undefined}
              aria-pressed={holdingBefore && hasChanges}
              className={`${DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} inline-flex items-center gap-1.5 bg-button-fill px-2.5 text-[12px] text-primary hover:bg-button-fill-hover${holdingBefore && hasChanges ? ' bg-[var(--button-fill-pressed)]' : ''}`}
              data-choose-before-btn=""
              onBlur={() => setHoldingBefore(false)}
              onKeyDown={(event) => {
                if (!hasChanges) return;
                if (event.key === ' ' || event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  setHoldingBefore(true);
                }
              }}
              onKeyUp={(event) => {
                if (event.key === ' ' || event.key === 'Enter') setHoldingBefore(false);
              }}
              onPointerDown={(event) => {
                if (!hasChanges) return;
                event.preventDefault();
                setHoldingBefore(true);
              }}
              onPointerLeave={() => setHoldingBefore(false)}
              onPointerUp={() => setHoldingBefore(false)}
              type="button"
            >
              <Eye aria-hidden="true" className="h-3.5 w-3.5" />
              <span>{COPY.beforeButton}</span>
            </button>

            <button
              aria-disabled={steps.length === 0 ? 'true' : undefined}
              className={`${DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} inline-flex items-center gap-1.5 px-2.5 text-[12px]`}
              data-choose-back-btn=""
              onClick={() => { if (steps.length > 0) stepBack(); }}
              title="Backspace"
              type="button"
            >
              <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />
              <span>{COPY.stepBack}</span>
            </button>
          </div>

          <div className={`flex items-center ${DIALOG_ACTION_HEIGHT_CLASS}`}>
            <Switch
              checked={fine}
              data-choose-finer-switch=""
              label={COPY.finerSteps}
              onChange={(event) => setFine(event.target.checked)}
            />
          </div>
        </div>

        <div className="min-h-[32px] text-[12px] leading-4 text-secondary" data-choose-summary="">
          {layerNames.length > 0 ? (
            <p>
              <span className="font-medium text-primary">{COPY.stepCount(steps.length)}</span>
              <span> · {COPY.willAddLayers(layerNames)}</span>
            </p>
          ) : (
            <p>{loaded?.profile.isMonochrome ? COPY.monochromeNotice : COPY.noChanges}</p>
          )}
          {problem ? (
            <p className="mt-1 text-danger" data-choose-problem="" role="alert">{problem}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function ChooseByEyeDialog() {
  const open = useChooseByEyeDialog((state) => state.open);
  const visit = useDialogVisit(open);
  const centerRef = useRef<HTMLButtonElement>(null);
  const resetFnRef = useRef<() => void>(() => undefined);
  const applyFnRef = useRef<() => void>(() => undefined);
  const [footerState, setFooterState] = useState<BodyFooterState>(ZERO_FOOTER_STATE);

  useLayoutEffect(() => {
    if (!open) {
      resetFnRef.current = () => undefined;
      applyFnRef.current = () => undefined;
      setFooterState(ZERO_FOOTER_STATE);
    }
  }, [open]);

  const subtitle = useEditorStore((state) => {
    const doc = state.document;
    if (!doc) return COPY.subtitle;
    return `${doc.name} · ${dimensionText(doc.width, doc.height)}`;
  });

  const bindReset = useCallback((fn: () => void) => { resetFnRef.current = fn; }, []);
  const bindApply = useCallback((fn: () => void) => { applyFnRef.current = fn; }, []);

  // Derive the active visit's footer synchronously so reopening never flashes stale enabled buttons.
  const activeFooter = footerState.visit === visit ? footerState : ZERO_FOOTER_STATE;

  return (
    <Dialog
      footer={(
        <>
          <button
            aria-disabled={activeFooter.stepCount === 0 ? 'true' : undefined}
            className={DIALOG_RESET_BUTTON_CLASS}
            data-choose-reset-btn=""
            onClick={() => { if (activeFooter.stepCount > 0) resetFnRef.current(); }}
            type="button"
          >
            {COPY.reset}
          </button>
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={closeChooseByEye}
            type="button"
          >
            {COPY.cancel}
          </button>
          <button
            aria-disabled={!activeFooter.canApply ? 'true' : undefined}
            className={activeFooter.canApply
              ? DIALOG_SUBMIT_BUTTON_CLASS
              : `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`}
            data-choose-apply-btn=""
            onClick={() => { if (activeFooter.canApply) applyFnRef.current(); }}
            title={!activeFooter.canApply ? COPY.noChangesTip : undefined}
            type="button"
          >
            {COPY.apply}
          </button>
        </>
      )}
      icon={Grid3x3}
      initialFocusRef={centerRef as RefObject<HTMLElement>}
      onOpenChange={(next) => { if (!next) closeChooseByEye(); }}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass="w-[min(1120px,calc(100vw-24px))]"
      title="Choose by Eye"
      tone="tool"
    >
      {open ? (
        <ChooseByEyeBody
          centerRef={centerRef}
          key={visit}
          onApplyBind={bindApply}
          onResetBind={bindReset}
          onStateChange={setFooterState}
          visit={visit}
        />
      ) : null}
    </Dialog>
  );
}
