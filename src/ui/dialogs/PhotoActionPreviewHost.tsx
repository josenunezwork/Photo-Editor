import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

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
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { Tooltip } from '@/ui/primitives';
import { BeforePill, BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { BusyMark } from '@/ui/primitives/BusyMark';

import { LOUPE_FILTERS, LOUPE_HEIGHT, LOUPE_WIDTH, loupeRegion, mostDetailedPoint, type PixelSize } from './photoActionLoupePlan';
import { PhotoActionLoupe } from './PhotoActionLoupe';
import {
  downsamplePreviewRgba,
  paintPreviewPixels,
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

interface LoupeAim {
  readonly center: { readonly x: number; readonly y: number };
  readonly photo: PixelSize;
}

/** How a photo action limits itself to the selection on the full-size layer, as Apply works it out. */
function fullSizeCoverage(method: string, photo: PixelSize): WholeLayerFilterCoverage {
  const current = useEditorStore.getState().document;
  const layer = activeLayerOf(current);
  return layer?.type === 'raster' ? wholeLayerFilterCoverage(method, 'selection', layer, photo, current?.selection ?? null) : 'whole';
}

/** The largest box of a picture's own shape inside a `container-type: size` parent. */
function fitPicture(ratio: number) {
  return { aspectRatio: ratio, width: `min(100cqw, ${String(100 * ratio)}cqh)` };
}

const AIM_KEYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1],
};

/** Lies over the small preview's picture: click, drag or arrow keys choose the area shown at 100%. */
function LoupeAreaPicker({ aim, onAim }: { readonly aim: LoupeAim; readonly onAim: (center: LoupeAim['center']) => void }) {
  const { center, photo } = aim;
  const dragging = useRef<number | null>(null);
  const region = loupeRegion(center, photo);
  const ratio = photo.width / photo.height;
  /** Aims at the middle of the area really shown, so a step back from an edge moves at once. */
  const aimAt = (x: number, y: number) => {
    const next = loupeRegion({ x, y }, photo);
    if (next.x !== region.x || next.y !== region.y) onAim({ x: next.x + next.w / 2, y: next.y + next.h / 2 });
  };
  const aimAtPointer = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    aimAt(((event.clientX - box.left) / box.width) * photo.width, ((event.clientY - box.top) / box.height) * photo.height);
  };
  const release = (event: PointerEvent<HTMLElement>) => { if (dragging.current === event.pointerId) dragging.current = null; };
  const nudge = (event: KeyboardEvent<HTMLElement>) => {
    const step = AIM_KEYS[event.key];
    // Alt and Cmd with an arrow are the browser's own.
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const share = event.shiftKey ? 1 : 0.25;
    aimAt(region.x + region.w / 2 + step[0] * region.w * share, region.y + region.h / 2 + step[1] * region.h * share);
  };
  return (
    // This box covers the picture exactly, so a point in it is a point in the photo.
    <div className="absolute inset-0 flex items-center justify-center" style={{ containerType: 'size' }}>
      <div
        aria-label="Area shown at 100%. Click, drag or use the arrow keys to move it."
        className="focus-ring relative cursor-crosshair touch-none"
        data-photo-action-loupe-picker="true"
        onKeyDown={nudge}
        onLostPointerCapture={release}
        onPointerCancel={release}
        onPointerDown={(event) => {
          if (event.button > 0 || dragging.current !== null) return;
          dragging.current = event.pointerId;
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* A synthetic pointer has no capture. */ }
          aimAtPointer(event);
        }}
        onPointerMove={(event) => { if (dragging.current === event.pointerId) aimAtPointer(event); }}
        onPointerUp={release}
        role="application"
        style={fitPicture(ratio)}
        tabIndex={0}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute min-h-2.5 min-w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-canvas-ink shadow-[0_0_0_1px_var(--canvas-ink-casing)]"
          data-photo-action-loupe-marker="true"
          style={{
            height: `${String((region.h / photo.height) * 100)}%`,
            left: `${String(((region.x + region.w / 2) / photo.width) * 100)}%`,
            top: `${String(((region.y + region.h / 2) / photo.height) * 100)}%`,
            width: `${String((region.w / photo.width) * 100)}%`,
          }}
        />
      </div>
    </div>
  );
}

/**
 * Live draft + refined worker preview for parameterised whole-layer filters.
 *
 * Captures one bounded GPU-downsampled sRGB sample of the active raster layer
 * on open, streams 256 px draft worker updates while controls move, and refines
 * at 640 px once input pauses — mutating neither document state nor History.
 *
 * A filter a crop can reproduce exactly also gets a 1:1 view beside it, because the small copy hides what a detail
 * filter does. The small preview then picks the area; one Before button switches both.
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
  const [ratio, setRatio] = useState(1);
  const [loupe, setLoupe] = useState<LoupeAim | null>(null);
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

  const beforePress = useBeforePress({ showing: comparingOriginal, onChange: showing => { if (showing) showOriginal(); else showFiltered(); } });
  const showFilteredRef = useRef(showFiltered);
  showFilteredRef.current = showFiltered;
  // A changed setting is a wish to see its effect, so it ends a Before left on by a click.
  useEffect(() => { showFilteredRef.current(); }, [values]);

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
      setLoupe(null);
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
    setRatio(refined.width / refined.height);
    setHasSample(true);
    const photo = { width: sampled.sourceWidth, height: sampled.sourceHeight };
    // A photo that fits the loupe whole gains nothing from a second view.
    const wantsLoupe = LOUPE_FILTERS[method] !== undefined && actionsRef.current?.readActiveLayerPixels !== undefined
      && Math.min(photo.width, photo.height) > 1 && (photo.width > LOUPE_WIDTH || photo.height > LOUPE_HEIGHT);
    const covered = buffersRef.current.refinedCoverage;
    setLoupe(wantsLoupe
      ? { center: mostDetailedPoint(refined, photo, typeof covered === 'string' ? null : covered.rect), photo }
      : null);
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

  const main = (
    <div
      aria-busy={behind || undefined}
      className="relative min-w-0 flex-1 overflow-hidden rounded-floating bg-inset ring-1 ring-inset ring-hairline"
      data-photo-action-preview-container="true"
    >
      <div
        className={`flex items-center justify-center ${loupe ? '' : 'h-[clamp(176px,30vh,272px)]'}`}
        style={{ containerType: 'size', ...(loupe ? { height: LOUPE_HEIGHT } : {}) }}
      ><canvas
        aria-label={`${label} live preview`}
        // The picture's own shape, so the transparency pattern shows through the picture and never beside it.
        className="checkerboard block"
        data-photo-action-preview="true"
        data-photo-action-preview-ready={previewState.ready ? 'true' : 'false'}
        data-photo-action-preview-seq={previewState.seq.toString()}
        data-photo-action-preview-tier={previewState.tier}
        ref={canvasRef}
        style={fitPicture(ratio)}
      /></div>
      {loupe ? <LoupeAreaPicker aim={loupe} onAim={(center) => setLoupe({ center, photo: loupe.photo })} /> : null}
      {comparingOriginal ? <BeforePill className="left-2 top-2" /> : null}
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
        <Tooltip content={comparingOriginal ? BEFORE_COPY.backTip : BEFORE_COPY.tip} side="top"><button
          aria-pressed={comparingOriginal}
          className={
            'focus-ring absolute bottom-2 right-2 inline-flex h-6 select-none items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium backdrop-blur-sm transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro active:scale-[.98] ' +
            (comparingOriginal
              ? 'bg-action text-on-action shadow-sm'
              : 'bg-[color-mix(in_srgb,var(--bg-elevated)_88%,transparent)] text-primary shadow-sm ring-1 ring-inset ring-hairline hover:bg-elevated')
          }
          data-photo-action-preview-compare={comparingOriginal ? 'before' : 'after'}
          {...beforePress}
          type="button"
        >
          <Eye aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          <span>{BEFORE_COPY.before}</span>
        </button></Tooltip>
      ) : null}
    </div>
  );

  const read = actions?.readActiveLayerPixels;
  if (!loupe || !read) return main;
  return (
    <div className="flex gap-2">
      {main}
      <PhotoActionLoupe
        before={comparingOriginal}
        center={loupe.center}
        coverage={() => fullSizeCoverage(method, loupe.photo)}
        createWorkerHost={createWorkerHost}
        label={label}
        method={method}
        photo={loupe.photo}
        read={read}
        values={values}
      />
    </div>
  );
}
