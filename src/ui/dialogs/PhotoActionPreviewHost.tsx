import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Eye } from 'lucide-react';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  wholeLayerFilterCoverage,
  type WholeLayerFilterCoverage,
} from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { BusyMark } from '@/ui/primitives/BusyMark';

import {
  downsamplePreviewRgba,
  scalePhotoActionPreviewParams,
} from './photoActionPreviewParams';

const REFINED_MAX_EDGE = 640;
const DRAFT_MAX_EDGE = 256;
const REFINE_DEBOUNCE_MS = 90;
/** How long the shown frame may lag the settings before the preview says it is working. */
const BUSY_NOTICE_DELAY_MS = 400;
const PREVIEW_UNAVAILABLE_NOTICE = 'Live preview unavailable — applying the filter still works.';

type PreviewTier = 'draft' | 'refined';

interface PreviewFrame {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array;
}

interface SampleTierBuffers {
  readonly sourceLongEdge: number;
  readonly draft: { readonly width: number; readonly height: number; readonly data: Uint8Array };
  readonly refined: { readonly width: number; readonly height: number; readonly data: Uint8Array };
  readonly draftCoverage: WholeLayerFilterCoverage;
  readonly refinedCoverage: WholeLayerFilterCoverage;
}

interface QueuedPreviewJob {
  readonly method: string;
  readonly tier: PreviewTier;
  readonly values: EditorCommandParameters;
}

function defaultCreateWorkerHost(): Promise<WholeLayerFilterWorkerHost> {
  return import('@/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory')
    .then((mod) => mod.createWholeLayerFilterWorkerHost());
}

function paintPreviewPixels(
  canvas: HTMLCanvasElement | null,
  width: number,
  height: number,
  bytes: Uint8ClampedArray | Uint8Array,
): void {
  if (!canvas || typeof ImageData !== 'function') return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext('2d');
  } catch {
    context = null;
  }
  if (!context) return;
  const clamped = bytes instanceof Uint8ClampedArray && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes
    : new Uint8ClampedArray(bytes);
  context.putImageData(new ImageData(new Uint8ClampedArray(clamped.buffer as ArrayBuffer, clamped.byteOffset, clamped.byteLength), width, height), 0, 0);
}

/**
 * Live draft + refined worker preview for parameterised whole-layer filters.
 *
 * Captures one bounded GPU-downsampled sRGB sample of the active raster layer
 * on open, streams 256 px draft worker updates while controls move, and refines
 * at 640 px once input pauses — mutating neither document state nor History.
 */
export function PhotoActionPreviewHost({
  createWorkerHost = defaultCreateWorkerHost,
  label,
  method,
  values,
}: {
  readonly createWorkerHost?: () => Promise<WholeLayerFilterWorkerHost>;
  readonly label: string;
  readonly method: string;
  readonly values: EditorCommandParameters;
}) {
  const actions = useOptionalCanvasActions();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buffersRef = useRef<SampleTierBuffers | null>(null);
  const filteredFrameRef = useRef<PreviewFrame | null>(null);
  const hostRef = useRef<WholeLayerFilterWorkerHost | null>(null);
  const hostPromiseRef = useRef<Promise<WholeLayerFilterWorkerHost | null> | null>(null);
  const pumpingRef = useRef(false);
  const disposedRef = useRef(false);
  const readyRef = useRef(false);
  const comparingOriginalRef = useRef(false);
  const refineTimerRef = useRef<number | null>(null);
  const queuedJobRef = useRef<QueuedPreviewJob | null>(null);
  // A refine whose timer fired while a draft of the same settings was still waiting; it runs after that draft.
  const deferredRefineRef = useRef<QueuedPreviewJob | null>(null);
  const inFlightTierRef = useRef<PreviewTier | null>(null);
  const latestValuesRef = useRef(values);

  const [hasSample, setHasSample] = useState(false);
  const [comparingOriginal, setComparingOriginal] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<{
    ready: boolean;
    seq: number;
    /** The settings the painted frame was made with; null before the first one. */
    shown: EditorCommandParameters | null;
    tier: PreviewTier | 'pending';
  }>({
    ready: false,
    seq: 0,
    shown: null,
    tier: 'pending',
  });

  const showOriginal = () => {
    if (comparingOriginalRef.current) return;
    const original = buffersRef.current?.refined ?? buffersRef.current?.draft;
    if (!original) return;
    comparingOriginalRef.current = true;
    setComparingOriginal(true);
    paintPreviewPixels(canvasRef.current, original.width, original.height, original.data);
  };

  const showFiltered = () => {
    if (!comparingOriginalRef.current) return;
    comparingOriginalRef.current = false;
    setComparingOriginal(false);
    const frame = filteredFrameRef.current ?? buffersRef.current?.refined ?? buffersRef.current?.draft;
    if (frame) {
      paintPreviewPixels(canvasRef.current, frame.width, frame.height, frame.data);
    }
  };

  const pumpQueueRef = useRef<() => void>(() => undefined);
  pumpQueueRef.current = () => {
    if (disposedRef.current || pumpingRef.current) return;
    const buffers = buffersRef.current;
    const nextJob = queuedJobRef.current;
    if (!buffers || !nextJob) return;

    pumpingRef.current = true;
    queuedJobRef.current = null;

    const ensureHost = (): Promise<WholeLayerFilterWorkerHost | null> => {
      if (hostRef.current) return Promise.resolve(hostRef.current);
      if (hostPromiseRef.current) return hostPromiseRef.current;
      const pending = createWorkerHost()
        .then((created) => {
          if (disposedRef.current) {
            created.dispose();
            return null;
          }
          hostRef.current = created;
          return created;
        })
        .catch(() => null)
        .finally(() => {
          hostPromiseRef.current = null;
        });
      hostPromiseRef.current = pending;
      return pending;
    };

    void ensureHost().then(async (host) => {
      if (!host || disposedRef.current) {
        pumpingRef.current = false;
        if (!disposedRef.current) {
          setPreviewError(PREVIEW_UNAVAILABLE_NOTICE);
        }
        return;
      }
      const latestBuffers = buffersRef.current;
      if (!latestBuffers) {
        pumpingRef.current = false;
        return;
      }
      const source = nextJob.tier === 'refined' ? latestBuffers.refined : latestBuffers.draft;
      const coverage = nextJob.tier === 'refined' ? latestBuffers.refinedCoverage : latestBuffers.draftCoverage;
      const previewEdge = Math.max(source.width, source.height);
      const scaledParams = scalePhotoActionPreviewParams(
        nextJob.method,
        nextJob.values,
        latestBuffers.sourceLongEdge,
        previewEdge,
      );
      const identity = host.nextIdentity('photo-action-preview', nextJob.method, 0);
      const copy = new Uint8ClampedArray(source.data.buffer.slice(
        source.data.byteOffset,
        source.data.byteOffset + source.data.byteLength,
      ));
      let outcome;
      inFlightTierRef.current = nextJob.tier;
      try {
        outcome = await host.run({
          coverage,
          identity,
          method: nextJob.method,
          params: scaledParams,
          width: source.width,
          height: source.height,
          pixels: copy,
        });
      } catch {
        inFlightTierRef.current = null;
        pumpingRef.current = false;
        if (!disposedRef.current) {
          setPreviewError(PREVIEW_UNAVAILABLE_NOTICE);
        }
        return;
      }
      inFlightTierRef.current = null;
      pumpingRef.current = false;
      if (disposedRef.current) return;

      // A slow refine of settings the person has since moved past never reaches the preview: the draft of the
      // newer settings is next, and the preview only moves forward.
      const supersededRefine = nextJob.tier === 'refined' && nextJob.values !== latestValuesRef.current;
      if (outcome.kind === 'ok' && !supersededRefine) {
        readyRef.current = true;
        filteredFrameRef.current = {
          width: outcome.width,
          height: outcome.height,
          data: outcome.data,
        };
        if (!comparingOriginalRef.current) {
          paintPreviewPixels(canvasRef.current, outcome.width, outcome.height, outcome.data);
        }
        setPreviewError(null);
        setPreviewState((prev) => ({
          ready: true,
          seq: prev.seq + 1,
          shown: nextJob.values,
          tier: nextJob.tier,
        }));
      } else if (outcome.kind === 'failed') {
        const reason = outcome.reason.trim();
        setPreviewError(reason || PREVIEW_UNAVAILABLE_NOTICE);
      }

      if (!queuedJobRef.current && deferredRefineRef.current) {
        queuedJobRef.current = deferredRefineRef.current;
        deferredRefineRef.current = null;
      }
      if (queuedJobRef.current) {
        pumpQueueRef.current();
      }
    });
  };

  // Capture the active layer sample once per open / filter method. Reading
  // `actionsRef` prevents unrelated CanvasView re-renders (viewport resize,
  // toast updates) from re-sampling and overwriting a finished preview frame.
  useEffect(() => {
    disposedRef.current = false;
    readyRef.current = false;
    filteredFrameRef.current = null;
    comparingOriginalRef.current = false;
    setComparingOriginal(false);
    setPreviewError(null);
    const sampled = actionsRef.current?.sampleActiveLayerPixels?.(REFINED_MAX_EDGE) ?? null;
    if (!sampled || sampled.pixels.width <= 0 || sampled.pixels.height <= 0) {
      buffersRef.current = null;
      setHasSample(false);
      return;
    }
    const refined = {
      width: sampled.pixels.width,
      height: sampled.pixels.height,
      data: sampled.pixels.data,
    };
    const draft = downsamplePreviewRgba(refined, DRAFT_MAX_EDGE);
    const currentDocument = useEditorStore.getState().document;
    const activeLayer = activeLayerOf(currentDocument);
    const selection = currentDocument?.selection ?? null;
    const coverageForTier = (tier: { readonly width: number; readonly height: number }): WholeLayerFilterCoverage => (
      activeLayer && activeLayer.type === 'raster'
        ? wholeLayerFilterCoverage(
            method,
            'selection',
            { ...activeLayer, sourceSize: { w: tier.width, h: tier.height } },
            tier,
            selection,
          )
        : 'whole'
    );
    buffersRef.current = {
      sourceLongEdge: Math.max(sampled.sourceWidth, sampled.sourceHeight),
      draft,
      refined,
      draftCoverage: coverageForTier(draft),
      refinedCoverage: coverageForTier(refined),
    };
    setHasSample(true);
    setPreviewState({ ready: false, seq: 0, shown: null, tier: 'pending' });
    if (!readyRef.current) {
      paintPreviewPixels(canvasRef.current, draft.width, draft.height, draft.data);
    }
  }, [method]);

  // The canvas only mounts once `hasSample` is true, so the sampling effect's
  // own paint finds no canvas on the first visit. Paint the unfiltered draft
  // here, right after the canvas mounts, unless a worker result already landed.
  useLayoutEffect(() => {
    if (!hasSample || readyRef.current) return;
    const draft = buffersRef.current?.draft;
    if (!draft) return;
    paintPreviewPixels(canvasRef.current, draft.width, draft.height, draft.data);
  }, [hasSample]);

  // Schedule immediate draft update + debounced 640 px refine whenever values change.
  useEffect(() => {
    if (!hasSample || !buffersRef.current || !method) return;

    if (refineTimerRef.current !== null) {
      window.clearTimeout(refineTimerRef.current);
      refineTimerRef.current = null;
    }

    latestValuesRef.current = values;
    deferredRefineRef.current = null;
    queuedJobRef.current = { method, tier: 'draft', values };
    // A slow refine of older settings would hold this draft back; stop it. Drafts are never cancelled, because
    // cancel() replaces the worker and drafts run on every slider tick.
    if (pumpingRef.current && inFlightTierRef.current === 'refined') {
      hostRef.current?.cancel('Superseded by newer preview settings.');
    }
    pumpQueueRef.current();

    const timer = window.setTimeout(() => {
      refineTimerRef.current = null;
      if (disposedRef.current || !buffersRef.current) return;
      const refine: QueuedPreviewJob = { method, tier: 'refined', values };
      // Never replace a draft that has not run yet: it waits for the running job, and the refine follows it.
      if (queuedJobRef.current?.tier === 'draft') {
        deferredRefineRef.current = refine;
        return;
      }
      queuedJobRef.current = refine;
      pumpQueueRef.current();
    }, REFINE_DEBOUNCE_MS);
    refineTimerRef.current = timer;

    return () => {
      if (refineTimerRef.current === timer) {
        window.clearTimeout(timer);
        refineTimerRef.current = null;
      }
    };
  }, [hasSample, method, values]);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      if (refineTimerRef.current !== null) {
        window.clearTimeout(refineTimerRef.current);
        refineTimerRef.current = null;
      }
      queuedJobRef.current = null;
      deferredRefineRef.current = null;
      hostRef.current?.dispose();
      hostRef.current = null;
    };
  }, []);

  // Every painted frame restarts the wait, so a drag whose frames keep arriving never shows the notice.
  const behind = hasSample && previewError === null && previewState.shown !== values;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!behind) return;
    const timer = window.setTimeout(() => setSlow(true), BUSY_NOTICE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [behind, previewState.seq]);

  if (!hasSample) return null;

  return (
    <div
      aria-busy={behind || undefined}
      className="checkerboard relative overflow-hidden rounded-floating ring-1 ring-inset ring-hairline"
      data-photo-action-preview-container="true"
    >
      <canvas
        aria-label={`${label} live preview`}
        className="block h-[clamp(176px,30vh,272px)] w-full object-contain"
        data-photo-action-preview="true"
        data-photo-action-preview-ready={previewState.ready ? 'true' : 'false'}
        data-photo-action-preview-seq={previewState.seq.toString()}
        data-photo-action-preview-tier={previewState.tier}
        ref={canvasRef}
      />
      {previewError ? (
        <p
          className="absolute inset-x-2 bottom-2 rounded bg-[color-mix(in_srgb,var(--bg-elevated)_92%,transparent)] px-2.5 py-1.5 text-[11px] leading-4 text-primary shadow-sm ring-1 ring-inset ring-hairline backdrop-blur-sm"
          data-photo-action-preview-error="true"
          role="status"
        >
          {previewError}
        </p>
      ) : null}
      {behind && slow ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 left-2 inline-flex h-6 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--bg-elevated)_88%,transparent)] px-2.5 text-[11px] font-medium text-secondary shadow-sm ring-1 ring-inset ring-hairline backdrop-blur-sm"
          data-photo-action-preview-busy="true"
        >
          <BusyMark size={12} />
          Updating…
        </span>
      ) : null}
      {previewState.ready && !previewError ? (
        <button
          aria-label="Hold for original"
          aria-pressed={comparingOriginal}
          className={
            'focus-ring absolute bottom-2 right-2 inline-flex h-6 select-none items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium backdrop-blur-sm transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro active:scale-[.98] ' +
            (comparingOriginal
              ? 'bg-action text-on-action shadow-sm'
              : 'bg-[color-mix(in_srgb,var(--bg-elevated)_88%,transparent)] text-primary shadow-sm ring-1 ring-inset ring-hairline hover:bg-elevated')
          }
          data-photo-action-preview-compare={comparingOriginal ? 'original' : 'filtered'}
          onBlur={showFiltered}
          onKeyDown={(event) => {
            if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
              event.preventDefault();
              showOriginal();
            }
          }}
          onKeyUp={(event) => {
            if (event.key === ' ' || event.key === 'Enter') {
              event.preventDefault();
              showFiltered();
            }
          }}
          onLostPointerCapture={showFiltered}
          onPointerCancel={showFiltered}
          onPointerDown={(event) => {
            if (event.button > 0) return;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            showOriginal();
          }}
          onPointerUp={showFiltered}
          type="button"
        >
          <Eye aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          <span>{comparingOriginal ? 'Original' : 'Hold for original'}</span>
        </button>
      ) : null}
    </div>
  );
}
