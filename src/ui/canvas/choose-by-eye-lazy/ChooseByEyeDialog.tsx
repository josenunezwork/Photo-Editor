import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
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
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { choiceCard } from '@/ui/primitives/choiceCard';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RESET_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBMIT_REASON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';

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
const TILE_COPY_EDGE = 280;
const LOOK_TRIES = 40;
const LOOK_AGAIN_MS = 200;
/** Minimum subject RMS delta from center to stay clickable at thumbnail size (normal / finer steps). */
const MIN_VISIBLE_TILE_DELTA = 2.4;
const MIN_VISIBLE_FINE_TILE_DELTA = 1.3;
const STAGE_HEIGHT_EXPR = 'clamp(236px, 44vh, 412px)';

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
  gridRef,
  onResetBind,
  onApplyBind,
  onStateChange,
}: {
  visit: number;
  gridRef: RefObject<HTMLDivElement>;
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

  // Allow Backspace and Cmd/Ctrl+Z to step back from anywhere in the dialog without leaking undo to the photo behind it.
  useEffect(() => {
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const isCmdUndo = (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z';
      const isBackspace = !event.metaKey && !event.ctrlKey && !event.altKey && event.key === 'Backspace';
      if (!isCmdUndo && !isBackspace) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        if ((target as HTMLInputElement).type !== 'checkbox') return;
      }
      event.preventDefault();
      event.stopPropagation();
      stepBack();
    };
    window.addEventListener('keydown', onWindowKeyDown, true);
    return () => window.removeEventListener('keydown', onWindowKeyDown, true);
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

    if (event.key === '\\' && hasChanges) {
      event.preventDefault();
      setHoldingBefore(true);
    }
  }, [applyAndClose, compiledLayers.length, hasChanges]);

  const handleGridKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
    const onWall = event.target === event.currentTarget;
    const onTile = event.target instanceof Element && Boolean(event.target.closest('[data-choose-tile]'));
    if (!onWall && !onTile) return;

    const baseIndex = onWall ? 4 : focusedIndex;
    const row = Math.floor(baseIndex / 3);
    const col = baseIndex % 3;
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
  const photoW = loaded?.large.width ?? sourceDoc?.width ?? 3;
  const photoH = loaded?.large.height ?? sourceDoc?.height ?? 2;
  const aspect = photoW / Math.max(1, photoH);
  const isPortrait = aspect < 0.95;
  const hasTransparency = Boolean(loaded?.profile.hasTransparency);
  const tileCanvasStyle: CSSProperties = aspect >= 1.48
    ? { width: '100%', height: 'auto', maxHeight: '100%', aspectRatio: `${photoW} / ${photoH}` }
    : { height: '100%', width: 'auto', maxWidth: '100%', aspectRatio: `${photoW} / ${photoH}` };
  const largeFrameStyle: CSSProperties = {
    aspectRatio: `${photoW} / ${photoH}`,
    width: `min(100%, calc(${STAGE_HEIGHT_EXPR} * ${aspect.toFixed(4)}))`,
    maxHeight: '100%',
  };

  return (
    <div
      className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1.16fr)_minmax(360px,1fr)]"
      onKeyDown={handleContainerKeyDown}
      ref={containerRef}
    >
      {/* Left: 3x3 ring of eight versions around the current photo */}
      <div className="flex min-w-0 flex-col justify-between gap-2.5">
        <div
          aria-label={COPY.title}
          className="grid grid-cols-3 gap-2 outline-none"
          onKeyDown={handleGridKeyDown}
          ref={gridRef}
          role="group"
          tabIndex={-1}
        >
          {CHOOSE_BY_EYE_GRID.map((cell, index) => {
            const isCenter = cell === 'center';
            const isUnavailable = !isCenter && Boolean(limitFlags[cell]);
            const isMonoDisabled = !isCenter
              && Boolean(loaded?.profile.isMonochrome)
              && (cell === 'more-color' || cell === 'less-color');
            const label = isCenter
              ? (hasChanges ? COPY.current : COPY.original)
              : COPY.directions[cell];
            const disabledReason = isUnavailable
              ? (isMonoDisabled ? COPY.monochromeTileTip : COPY.limitTileTip)
              : undefined;
            return (
              <button
                aria-disabled={isUnavailable ? 'true' : undefined}
                aria-label={isCenter ? `${label}${steps.length > 0 ? `, ${COPY.stepCount(steps.length)}` : ''}` : label}
                className={
                  isCenter
                    ? `relative flex min-w-0 flex-col items-center rounded-floating p-1.5 pb-2 ${choiceCard(true)}`
                    : `relative flex min-w-0 flex-col items-center rounded-floating p-1.5 pb-2 ${choiceCard(false)}${isUnavailable ? ' opacity-dim cursor-default' : ''}`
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
                ref={(node) => { cellRefs.current[index] = node; }}
                tabIndex={focusedIndex === index ? 0 : -1}
                title={disabledReason}
                type="button"
              >
                <span
                  className={
                    'relative flex w-full items-center justify-center overflow-hidden rounded-[6px] bg-[var(--bg-inset-on-raised)] shadow-[inset_0_0_0_1px_var(--tile-edge)] '
                    + (isPortrait ? 'h-[clamp(112px,15.5vh,136px)]' : 'aspect-[3/2]')
                  }
                >
                  {loaded ? (
                    <canvas
                      className={'block rounded-[2px] ' + (hasTransparency ? 'checkerboard' : '')}
                      data-choose-canvas={cell}
                      ref={(node) => { tileCanvasRefs.current[index] = node; }}
                      style={tileCanvasStyle}
                    />
                  ) : (
                    <span className="wait-quiet absolute inset-0">
                      <SkeletonSheen index={index} />
                    </span>
                  )}
                </span>
                <span className="mt-1.5 flex max-w-full items-center gap-1 text-[12px] font-medium leading-4 text-primary">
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

      {/* Right: One larger picture with hold-for-original and step controls */}
      <div className="flex min-w-0 flex-col justify-between gap-2.5">
        <div
          className="relative flex flex-1 items-center justify-center overflow-hidden rounded-floating bg-[var(--bg-inset-on-raised)] p-3 shadow-[inset_0_0_0_1px_var(--tile-edge)]"
          style={{ minHeight: `calc(${STAGE_HEIGHT_EXPR} + 24px)` }}
        >
          {loaded ? (
            <div className="relative flex items-center justify-center" style={largeFrameStyle}>
              <canvas
                aria-label={holdingBefore && hasChanges ? COPY.beforeLabel : COPY.afterLabel}
                className={'block h-full w-full rounded-[4px] shadow-[0_0_0_1px_var(--tile-edge)] ' + (hasTransparency ? 'checkerboard' : '')}
                data-choose-large-preview={holdingBefore && hasChanges ? 'before' : 'after'}
                ref={largeCanvasRef}
              />
              {holdingBefore && hasChanges ? (
                <BeforePill className="left-2 top-2" side="before" />
              ) : null}
            </div>
          ) : (
            <span className="wait-quiet absolute inset-0">
              <SkeletonSheen index={4} />
            </span>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                aria-disabled={!hasChanges ? 'true' : undefined}
                aria-pressed={holdingBefore && hasChanges}
                className={`${BUTTON_SECONDARY}${holdingBefore && hasChanges ? ' bg-[var(--button-fill-pressed)]' : ''}`}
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
                title={hasChanges ? COPY.beforeTip : undefined}
                type="button"
              >
                <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                <span>{COPY.beforeButton}</span>
              </button>

              <button
                aria-disabled={steps.length === 0 ? 'true' : undefined}
                className={BUTTON_GHOST}
                data-choose-back-btn=""
                onClick={() => { if (steps.length > 0) stepBack(); }}
                title={steps.length > 0 ? COPY.stepBackTip : undefined}
                type="button"
              >
                <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />
                <span>{COPY.stepBack}</span>
              </button>
            </div>

            <div className="flex min-h-7 items-center">
              <Switch
                checked={fine}
                data-choose-finer-switch=""
                label={COPY.finerSteps}
                onChange={(event) => setFine(event.target.checked)}
              />
            </div>
          </div>

          <div className="min-h-4 text-[11px] leading-4 text-secondary" data-choose-summary="">
            {layerNames.length > 0 ? (
              <p className="truncate">{COPY.willAddLayers(layerNames)}</p>
            ) : (
              <p>{COPY.noChanges}</p>
            )}
            {problem ? (
              <p className="mt-1 text-[12px] text-ai-error-raised" data-choose-problem="" role="alert">{problem}</p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ChooseByEyeDialog() {
  const open = useChooseByEyeDialog((state) => state.open);
  const visit = useDialogVisit(open);
  const gridRef = useRef<HTMLDivElement>(null);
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
      initialFocusRef={gridRef as RefObject<HTMLElement>}
      onOpenChange={(next) => { if (!next) closeChooseByEye(); }}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass="w-[min(1120px,calc(100vw-24px))]"
      title={COPY.title}
      tone="tool"
    >
      {open ? (
        <ChooseByEyeBody
          gridRef={gridRef}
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
