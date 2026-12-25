import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { Eye } from 'lucide-react';

import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useOptionalCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  wholeLayerFilterCoverage,
  type WholeLayerFilterCoverage,
} from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { Tooltip } from '@/ui/primitives';
import { BeforePill, BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';

import { cropPixels, LOUPE_FILTERS, LOUPE_WIDTH, loupeHeightFor, loupeRegion, mostDetailedPoint, type PixelSize } from './filterDialogLoupePlan';
import { openFilterCanvasPreview, type FilterCanvasPreview } from './filterDialogCanvasPreview';
import { FilterLoupe } from './FilterLoupe';
import {
  downsamplePreviewRgba,
  drawsPixelMarks,
  isTooFineForPreview,
  leastPreviewEdge,
  paintPreviewPixels,
  scaleFilterPreviewParams,
  type PreviewFrame,
} from './filterDialogPreviewParams';
import { filterDialogPresets, filterDialogPresetValues, WHOLE_PICTURE_PRESETS, type FilterDialogPreset } from './filterDialogPresets';
import { whenFilterApplyEnds } from './filterDialogSessionMemory';
import { FilterDialogValuesContext } from './filterDialogSharedState';
import { markGrowth } from './filterPatternSize';
import { createPhotoVeil, type PhotoVeil } from './filterDialogVeil';
import { isOverCanvas, isPhotoSheetBackdrop } from './photoSheet';
import { usePhotoSheetPreviewHold } from './usePhotoSheetPreviewHold';

const REFINED_MAX_EDGE = 640;
const DRAFT_MAX_EDGE = 256;
const REFINE_DEBOUNCE_MS = 90;
/** How long the shown frame may lag the settings before the preview says it is working. */
const BUSY_NOTICE_DELAY_MS = 250;
/** The sharpest preview drawn on the photo; past it a closer zoom shows it softer and the 100% view is the judge. */
const PHOTO_MAX_EDGE = 2048;
/** Sizes a drag may preview at on the photo, sharpest first; the settled frame always has the photo's own size on screen. */
const PHOTO_DRAFT_EDGES = [1280, 960, 640, 448, 320] as const;
/** Sizes above the screen's own for a filter whose marks would not survive it; the photo's own drawing reduces the result. */
const PHOTO_MARK_EDGES = [1600, 2048, 3072] as const;
/** The largest picture of the layer read back at once. */
const READ_MAX_EDGE = 3072;
/** What one frame of a drag may cost the worker. */
const PHOTO_DRAFT_BUDGET_MS = 60;
/** The veil waits this long after Apply, so quick work shows none. */
const APPLY_SHEEN_DELAY_MS = 150;
const PREVIEW_UNAVAILABLE_NOTICE = 'Live preview unavailable — applying the filter still works.';
const PREVIEW_NO_ROOM_NOTICE = 'This device is out of graphics memory, so there is no preview. Close other photos, then open this again.';

type PreviewTier = 'draft' | 'refined';

interface SampleTier {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly coverage: WholeLayerFilterCoverage;
}

interface SampleTierBuffers {
  readonly sourceLongEdge: number;
  readonly refined: SampleTier;
  /** The same picture at a long edge of at most `edge`, larger than `refined` too; each size is made once. */
  readonly at: (edge: number) => SampleTier;
  /** The sharpest picture made so far. Reading a larger one stops the page for a moment, so a drag never does. */
  readonly sharpest: () => SampleTier;
}

/** The layer's longest side on screen, in device pixels: a preview with fewer would look soft beside the photo. */
function screenEdge(): number {
  const { document, viewport } = useEditorStore.getState();
  const layer = activeLayerOf(document);
  const shown = layer ? Math.max(layer.size.w, layer.size.h) * viewport.zoom * (window.devicePixelRatio || 1) : 0;
  return Math.min(PHOTO_MAX_EDGE, Math.max(REFINED_MAX_EDGE, Math.ceil(shown)));
}

type LayerSample = NonNullable<ReturnType<NonNullable<CanvasActions['sampleActiveLayerPixels']>>>;

function readLayer(actions: CanvasActions | null, edge: number): LayerSample | 'no room' | null {
  try {
    return actions?.sampleActiveLayerPixels?.(edge) ?? null;
  } catch (error) {
    if (error instanceof TextureRefusedError) return 'no room';
    throw error;
  }
}

/**
 * The layer reduced to `edge`; 'no room' when the graphics card refused the reduced picture. The card takes one point per
 * pixel it returns, so a large photo read straight at a small size turns to grit that no filter made: it is read at half
 * its size, where a point is the mean of the four pixels it covers, and averaged down from there.
 */
function sampleLayer(actions: CanvasActions | null, edge: number): LayerSample | 'no room' | null {
  const layer = activeLayerOf(useEditorStore.getState().document);
  const source = layer ? layerSourceSize(layer) : null;
  const half = source ? Math.min(READ_MAX_EDGE, Math.ceil(Math.max(source.w, source.h) / 2)) : 0;
  const larger = half > edge ? readLayer(actions, half) : null;
  if (larger && larger !== 'no room') return { ...larger, pixels: downsamplePreviewRgba(larger.pixels, edge) };
  return readLayer(actions, edge);
}

/** A sharper sample there is no room for leaves the one already shown. */
function sampleOrNull(actions: CanvasActions | null, edge: number): LayerSample | null {
  const sampled = sampleLayer(actions, edge);
  return sampled === 'no room' ? null : sampled;
}

function sampleTiers(
  method: string,
  sampled: LayerSample,
  resample: (edge: number) => LayerSample | null,
): SampleTierBuffers {
  const current = useEditorStore.getState().document;
  const layer = activeLayerOf(current);
  const withCoverage = (pixels: { readonly width: number; readonly height: number; readonly data: Uint8Array }): SampleTier => ({
    ...pixels,
    coverage: layer?.type === 'raster'
      ? wholeLayerFilterCoverage(method, 'selection', { ...layer, sourceSize: { w: pixels.width, h: pixels.height } }, pixels, current?.selection ?? null)
      : 'whole',
  });
  const refined = withCoverage({ width: sampled.pixels.width, height: sampled.pixels.height, data: sampled.pixels.data });
  const sourceLongEdge = Math.max(sampled.sourceWidth, sampled.sourceHeight);
  const made = new Map<number, SampleTier>();
  return {
    at: (edge) => {
      const have = Math.max(refined.width, refined.height);
      if (have === Math.min(edge, sourceLongEdge)) return refined;
      const known = made.get(edge);
      if (known) return known;
      const larger = edge > have ? resample(edge)?.pixels : null;
      if (edge > have && !larger) return refined;
      const tier = withCoverage(larger ?? downsamplePreviewRgba(refined, edge));
      made.set(edge, tier);
      return tier;
    },
    refined,
    sharpest: () => [...made.values()].reduce((best, tier) => (tier.width > best.width ? tier : best), refined),
    sourceLongEdge,
  };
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
  /** How tall the 100% view stands, settled when the dialog opens. */
  readonly height: number;
  readonly photo: PixelSize;
}

/** The longer side of the map over the 100% view. */
const MAP_SIDE = 84;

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
  const { center, height, photo } = aim;
  const dragging = useRef<number | null>(null);
  const region = loupeRegion(center, photo, height);
  const ratio = photo.width / photo.height;
  /** Aims at the middle of the area really shown, so a step back from an edge moves at once. */
  const aimAt = (x: number, y: number) => {
    const next = loupeRegion({ x, y }, photo, height);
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
 * Live draft + refined worker preview for parameterised whole-layer filters, drawn on the photo itself.
 * Where the photo cannot show it (the layer is hidden, a before/after view is on), a small picture in the dialog does.
 *
 * Captures one bounded GPU-downsampled sRGB sample of the active raster layer
 * on open, streams 256 px draft worker updates while controls move, and refines
 * at 640 px once input pauses — mutating neither document state nor History.
 *
 * A filter a crop can reproduce exactly also gets a 1:1 view beside it, because the small copy hides what a detail
 * filter does. The small preview then picks the area; one Before button switches both.
 */
export function FilterPreviewHost({
  createWorkerHost = defaultCreateWorkerHost,
  label,
  method,
  values: chosenValues,
}: {
  readonly createWorkerHost?: () => Promise<WholeLayerFilterWorkerHost>;
  readonly label: string;
  readonly method: string;
  readonly values: EditorCommandParameters;
}) {
  usePhotoSheetPreviewHold();
  const port = useContext(FilterDialogValuesContext);
  // The preset under the pointer, shown on the photo until the pointer leaves it.
  const [hovered, setHovered] = useState<EditorCommandParameters | null>(null);
  const values = hovered ?? chosenValues;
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
  /** Set while the preview is drawn on the photo; null while the dialog's own small picture shows it. */
  const onPhotoRef = useRef<FilterCanvasPreview | null>(null);
  const veilRef = useRef<PhotoVeil | null>(null);
  /** What the filter last cost per pixel, which picks the size a drag previews at. */
  const costRef = useRef<number | null>(null);
  /** The settings the last full-tier frame was made with: a drag of a cheap filter needs no second pass. */
  const sharpForRef = useRef<EditorCommandParameters | null>(null);

  const loupeGrab = useRef<{ readonly fromX: number; readonly fromY: number; readonly id: number } | null>(null);
  const [hasSample, setHasSample] = useState(false);
  const [onPhoto, setOnPhoto] = useState(false);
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
    const original = buffersRef.current?.refined;
    if (!original) return;
    comparingOriginalRef.current = true;
    setComparingOriginal(true);
    onPhotoRef.current?.hide();
    veilRef.current?.setBefore(true);
    paintPreviewPixels(canvasRef.current, original.width, original.height, original.data);
  };

  const showFiltered = () => {
    if (!comparingOriginalRef.current) return;
    comparingOriginalRef.current = false;
    setComparingOriginal(false);
    veilRef.current?.setBefore(false);
    paintFrame(filteredFrameRef.current ?? buffersRef.current?.refined ?? null);
  };

  /** Draws a filtered frame wherever the preview is; a photo that stops taking it hands over to the dialog's picture. */
  const paintFrame = (frame: PreviewFrame | null) => {
    if (!frame) return;
    if (onPhotoRef.current && filteredFrameRef.current && !onPhotoRef.current.show(frame)) {
      onPhotoRef.current.dispose();
      onPhotoRef.current = null;
      setOnPhoto(false);
    }
    if (!onPhotoRef.current) paintPreviewPixels(canvasRef.current, frame.width, frame.height, frame.data);
  };
  const paintFrameRef = useRef(paintFrame);
  paintFrameRef.current = paintFrame;

  const beforePress = useBeforePress({ showing: comparingOriginal, onChange: showing => { if (showing) showOriginal(); else showFiltered(); } });
  const showFilteredRef = useRef(showFiltered);
  showFilteredRef.current = showFiltered;
  const showOriginalRef = useRef(showOriginal);
  showOriginalRef.current = showOriginal;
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
      const source = !onPhotoRef.current
        ? nextJob.tier === 'refined' ? latestBuffers.refined : latestBuffers.at(DRAFT_MAX_EDGE)
        : photoTier(latestBuffers, nextJob, costRef.current);
      const { coverage } = source;
      const previewEdge = Math.max(source.width, source.height);
      const scaledParams = scaleFilterPreviewParams(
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
      const startedAt = performance.now();
      try {
        outcome = isTooFineForPreview(nextJob.method, nextJob.values, latestBuffers.sourceLongEdge, previewEdge)
          ? { data: copy, height: source.height, kind: 'ok' as const, width: source.width }
          : await host.run({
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
      if (outcome.kind === 'ok') costRef.current = (performance.now() - startedAt) / (source.width * source.height);
      if (outcome.kind === 'ok' && !supersededRefine) {
        readyRef.current = true;
        if (source === photoTier(latestBuffers, { ...nextJob, tier: 'refined' }, null)) sharpForRef.current = nextJob.values;
        filteredFrameRef.current = {
          width: outcome.width,
          height: outcome.height,
          data: outcome.data,
        };
        if (!comparingOriginalRef.current) paintFrameRef.current(filteredFrameRef.current);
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
    const lost = () => {
      onPhotoRef.current?.dispose();
      onPhotoRef.current = null;
      if (disposedRef.current) return;
      setOnPhoto(false);
      veilRef.current?.setWorking(false);
    };
    const canvasPreview = openFilterCanvasPreview(actionsRef.current?.previewTransientDocument, lost);
    const sampled = sampleLayer(actionsRef.current, canvasPreview ? screenEdge() : REFINED_MAX_EDGE);
    costRef.current = null;
    sharpForRef.current = null;
    if (sampled === 'no room' || !sampled || sampled.pixels.width <= 0 || sampled.pixels.height <= 0) {
      if (sampled === 'no room') setPreviewError(PREVIEW_NO_ROOM_NOTICE);
      canvasPreview?.dispose();
      buffersRef.current = null;
      setHasSample(false);
      setLoupe(null);
      return;
    }
    onPhotoRef.current = canvasPreview;
    setOnPhoto(canvasPreview !== null);
    const veil = canvasPreview ? createPhotoVeil() : null;
    veilRef.current = veil;
    const buffers = sampleTiers(method, sampled, (edge) => sampleOrNull(actionsRef.current, edge));
    const { refined } = buffers;
    const draft = buffers.at(DRAFT_MAX_EDGE);
    buffersRef.current = buffers;
    setRatio(refined.width / refined.height);
    setHasSample(true);
    const photo = { width: sampled.sourceWidth, height: sampled.sourceHeight };
    // A photo that fits the loupe whole gains nothing from a second view.
    const height = loupeHeightFor(window.innerHeight);
    const wantsLoupe = LOUPE_FILTERS[method] !== undefined && actionsRef.current?.readActiveLayerPixels !== undefined
      && Math.min(photo.width, photo.height) > 1 && (photo.width > LOUPE_WIDTH || photo.height > height);
    const covered = refined.coverage;
    setLoupe(wantsLoupe
      ? { center: mostDetailedPoint(refined, photo, typeof covered === 'string' ? null : covered.rect), height, photo }
      : null);
    setPreviewState({ ready: false, seq: 0, shown: null, tier: 'pending' });
    if (!readyRef.current) {
      paintPreviewPixels(canvasRef.current, draft.width, draft.height, draft.data);
    }
    return () => {
      const shown = onPhotoRef.current;
      onPhotoRef.current = null;
      veilRef.current = null;
      veil?.setBefore(false);
      const sheen = window.setTimeout(() => veil?.setWorking(true), APPLY_SHEEN_DELAY_MS);
      const end = () => { window.clearTimeout(sheen); shown?.dispose(); veil?.dispose(); };
      if (!shown || !whenFilterApplyEnds(end)) end();
    };
  }, [method]);

  // The canvas only mounts once `hasSample` is true, so the sampling effect's
  // own paint finds no canvas on the first visit. Paint the unfiltered draft
  // here, right after the canvas mounts, unless a worker result already landed.
  useLayoutEffect(() => {
    if (!hasSample || readyRef.current) return;
    const draft = buffersRef.current?.at(DRAFT_MAX_EDGE);
    if (!draft) return;
    paintPreviewPixels(canvasRef.current, draft.width, draft.height, draft.data);
  }, [hasSample]);

  // The dialog's picture has only just mounted when the photo hands the preview over.
  useLayoutEffect(() => {
    const frame = filteredFrameRef.current;
    if (!onPhoto && frame) paintPreviewPixels(canvasRef.current, frame.width, frame.height, frame.data);
  }, [onPhoto]);

  // A closer zoom asks for a sharper preview.
  useEffect(() => {
    if (!onPhoto) return;
    let timer = 0;
    const stop = useEditorStore.subscribe((next, before) => {
      if (next.viewport.zoom === before.viewport.zoom) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const buffers = buffersRef.current;
        if (!buffers || !onPhotoRef.current) return;
        const have = Math.max(buffers.refined.width, buffers.refined.height);
        const wanted = Math.min(screenEdge(), buffers.sourceLongEdge);
        if (wanted <= have * 1.2) return;
        const sampled = sampleOrNull(actionsRef.current, wanted);
        if (!sampled) return;
        buffersRef.current = sampleTiers(method, sampled, (edge) => sampleOrNull(actionsRef.current, edge));
        sharpForRef.current = null;
        queuedJobRef.current = { method, tier: 'refined', values: latestValuesRef.current };
        pumpQueueRef.current();
      }, 160);
    });
    return () => { window.clearTimeout(timer); stop(); };
  }, [method, onPhoto]);

  // While the sheet is open the photo behind it still zooms and pans, and a press held on it shows Before.
  useEffect(() => {
    if (!onPhoto) return;
    let holding = false;
    const onBackdrop = (event: MouseEvent) => isPhotoSheetBackdrop(event.target) && isOverCanvas(event.clientX, event.clientY);
    const press = (event: globalThis.PointerEvent) => {
      if (event.button !== 0 || comparingOriginalRef.current || !onBackdrop(event)) return;
      holding = true;
      showOriginalRef.current();
    };
    const release = () => { if (holding) { holding = false; showFilteredRef.current(); } };
    const wheel = (event: WheelEvent) => {
      if (!onBackdrop(event)) return;
      event.preventDefault();
      event.stopPropagation();
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
    window.addEventListener('wheel', wheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', release);
      window.removeEventListener('wheel', wheel, true);
    };
  }, [onPhoto]);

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
      if (disposedRef.current || !buffersRef.current || sharpForRef.current === values) return;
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
  useEffect(() => { veilRef.current?.setWorking(onPhoto && behind && slow); }, [behind, onPhoto, slow]);

  if (!hasSample) return previewError ? <p className="text-[12px] leading-4 text-secondary" role="status">{previewError}</p> : null;

  // With the filter on the photo itself, the small picture only says where the 100% view is.
  const inset = onPhoto && loupe !== null;
  const main = (
    <div
      aria-busy={behind || undefined}
      className="relative overflow-hidden rounded-floating bg-inset ring-1 ring-inset ring-hairline"
      data-photo-action-preview-container="true"
    >
      <div
        className={`flex items-center justify-center ${inset ? '' : 'h-[clamp(152px,24vh,204px)]'}`}
        style={{ containerType: 'size', ...(inset ? { height: MAP_SIDE / Math.max(1, ratio), width: MAP_SIDE * Math.min(1, ratio) } : {}) }}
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
      {loupe ? <LoupeAreaPicker aim={loupe} onAim={(center) => setLoupe({ ...loupe, center })} /> : null}
      {comparingOriginal && !inset ? <BeforePill className="left-2 top-2" /> : null}
      {previewError && !inset ? (
        <p
          className="absolute inset-x-2 bottom-2 rounded bg-[color-mix(in_srgb,var(--bg-elevated)_92%,transparent)] px-2.5 py-1.5 text-[11px] leading-4 text-primary shadow-sm ring-1 ring-inset ring-hairline backdrop-blur-sm"
          data-photo-action-preview-error="true"
          role="status"
        >
          {previewError}
        </p>
      ) : null}
      {behind && slow && !inset ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 left-2 inline-flex h-6 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--bg-elevated)_88%,transparent)] px-2.5 text-[11px] font-medium text-secondary shadow-sm ring-1 ring-inset ring-hairline backdrop-blur-sm"
          data-photo-action-preview-busy="true"
        >
          <BusyMark size={12} />
          Updating…
        </span>
      ) : null}
    </div>
  );

  const presets = port ? filterDialogPresets(method) : [];
  // One row whatever the filter, so Before stands in the same place in every dialog.
  const canCompare = previewState.ready && previewError === null;
  const heading = (
    <div className="flex h-7 items-center justify-between">
      <span className="text-[12px] leading-4 text-secondary">{presets.length > 0 ? 'Presets' : ''}</span>
      <Tooltip content={comparingOriginal ? BEFORE_COPY.backTip : onPhoto ? 'Click to compare. Or hold the photo' : BEFORE_COPY.tip} side="top"><button
        aria-pressed={comparingOriginal}
        className={
          'focus-ring mo-press inline-flex h-7 select-none items-center gap-1.5 rounded px-2 text-[12px] font-medium aria-disabled:opacity-dim '
          + (comparingOriginal ? 'bg-action text-on-action' : 'text-primary hover:bg-button-fill')
        }
        data-photo-action-preview-compare={comparingOriginal ? 'before' : 'after'}
        aria-disabled={!canCompare}
        {...(canCompare ? beforePress : {})}
        type="button"
      >
        <Eye aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
        <span>{BEFORE_COPY.before}</span>
      </button></Tooltip>
    </div>
  );
  const presetRow = port && presets.length > 0 ? (
    <FilterPresetRow
      createWorkerHost={createWorkerHost}
      method={method}
      onHover={setHovered}
      onPick={port.onValuesChange}
      presets={presets}
      ready={previewState.ready || previewError !== null}
      values={chosenValues}
    />
  ) : null;

  // The 100% view moves under the hand like the photo does.
  const loupeDrag = {
    onLostPointerCapture: () => { loupeGrab.current = null; },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button > 0 || !loupe || (event.target as Element).closest('[data-photo-action-loupe-map]')) return;
      const region = loupeRegion(loupe.center, loupe.photo, loupe.height);
      loupeGrab.current = { fromX: event.clientX + region.x + region.w / 2, fromY: event.clientY + region.y + region.h / 2, id: event.pointerId };
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* A synthetic pointer has no capture. */ }
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const grab = loupeGrab.current;
      if (!grab || !loupe || grab.id !== event.pointerId) return;
      const region = loupeRegion({ x: grab.fromX - event.clientX, y: grab.fromY - event.clientY }, loupe.photo, loupe.height);
      setLoupe({ ...loupe, center: { x: region.x + region.w / 2, y: region.y + region.h / 2 } });
    },
    onPointerUp: () => { loupeGrab.current = null; },
  };

  const read = actions?.readActiveLayerPixels;
  const detail = loupe && read ? (
    <div className="relative touch-none cursor-grab active:cursor-grabbing" {...loupeDrag}>
      <FilterLoupe
        before={comparingOriginal}
        center={loupe.center}
        coverage={() => fullSizeCoverage(method, loupe.photo)}
        createWorkerHost={createWorkerHost}
        height={loupe.height}
        label={label}
        method={method}
        photo={loupe.photo}
        read={read}
        values={values}
      />
      {inset ? <div className="absolute right-1.5 top-1.5 cursor-default rounded-floating shadow-md" data-photo-action-loupe-map="true">{main}</div> : null}
    </div>
  ) : null;
  return (
    <div className="space-y-2" data-photo-action-preview-on={onPhoto ? 'photo' : 'dialog'}>
      {onPhoto ? null : main}
      {detail}
      {onPhoto && previewError ? <p className="text-[12px] leading-4 text-secondary" role="status">{previewError}</p> : null}
      {heading}
      {presetRow}
    </div>
  );
}

/** The size one job on the photo runs at: never under what its marks need, whatever the drag would like. */
function photoTier(buffers: SampleTierBuffers, job: QueuedPreviewJob, cost: number | null): SampleTier {
  const { refined, sourceLongEdge } = buffers;
  const full = Math.max(refined.width, refined.height);
  const least = leastPreviewEdge(job.method, job.values, sourceLongEdge);
  const sharpest = buffers.sharpest();
  if (least > full && job.tier === 'draft' && Math.max(sharpest.width, sharpest.height) < least) return sharpest;
  if (least > full) return buffers.at(Math.min(sourceLongEdge, PHOTO_MARK_EDGES.find((edge) => edge >= least) ?? 3072));
  return job.tier === 'refined' ? refined : buffers.at(Math.min(full, Math.max(least, photoDraftEdge(refined, cost))));
}

/** The sharpest size whose last known cost fits a frame of a drag; a filter not yet timed starts in the middle. */
function photoDraftEdge(refined: SampleTier, cost: number | null): number {
  const full = Math.max(refined.width, refined.height);
  if (cost === null) return 640;
  const pixels = (edge: number) => refined.width * refined.height * Math.min(1, edge / full) ** 2;
  return [full, ...PHOTO_DRAFT_EDGES].find((edge) => pixels(edge) * cost <= PHOTO_DRAFT_BUDGET_MS) ?? 320;
}

/** The reduced photo a detail is cut from. */
const SAMPLE_EDGE = 640;
/** Twice a tile's size on screen, for a 2x display. */
const TILE = { w: 144, h: 104 } as const;

interface TileSource { readonly frame: PreviewFrame; readonly longEdge: number; readonly sourceLongEdge: number }

/** The most telling part of the photo for a detail filter, all of it for one that reads the whole picture. */
async function tileSource(
  method: string,
  sampled: NonNullable<ReturnType<NonNullable<CanvasActions['sampleActiveLayerPixels']>>>,
  read: CanvasActions['readActiveLayerPixels'],
  growth: number,
): Promise<TileSource> {
  const { pixels } = sampled;
  const sourceLongEdge = Math.max(sampled.sourceWidth, sampled.sourceHeight);
  if (WHOLE_PICTURE_PRESETS.has(method)) {
    const frame = downsamplePreviewRgba(pixels, 256);
    return { frame, longEdge: Math.max(frame.width, frame.height), sourceLongEdge };
  }
  if (drawsPixelMarks(method) && read) {
    // Marks of a set size only read at the photo's own pixels.
    const photo = { height: sampled.sourceHeight, width: sampled.sourceWidth };
    const middle = mostDetailedPoint(pixels, photo, null);
    const cut = { h: Math.min(Math.round(TILE.h * growth), photo.height), w: Math.min(Math.round(TILE.w * growth), photo.width) };
    const exact = await read({
      ...cut,
      x: Math.round(Math.max(0, Math.min(photo.width - cut.w, middle.x - cut.w / 2))),
      y: Math.round(Math.max(0, Math.min(photo.height - cut.h, middle.y - cut.h / 2))),
    });
    // Marks that grew with the photo need as much more of it, drawn smaller.
    if (exact) {
      const frame = downsamplePreviewRgba({ ...exact, data: new Uint8Array(exact.data) }, Math.round(Math.max(cut.w, cut.h) / growth));
      return { frame, longEdge: sourceLongEdge / growth, sourceLongEdge };
    }
  }
  const w = Math.min(TILE.w, pixels.width), h = Math.min(TILE.h, pixels.height);
  const at = mostDetailedPoint(pixels, pixels, null);
  const rect = {
    h, w,
    x: Math.round(Math.max(0, Math.min(pixels.width - w, at.x - w / 2))),
    y: Math.round(Math.max(0, Math.min(pixels.height - h, at.y - h / 2))),
  };
  const bytes = new Uint8ClampedArray(pixels.data.buffer as ArrayBuffer, pixels.data.byteOffset, pixels.data.byteLength);
  return {
    frame: { data: cropPixels(bytes, { h: pixels.height, w: pixels.width, x: 0, y: 0 }, rect), height: h, width: w },
    longEdge: Math.max(pixels.width, pixels.height),
    sourceLongEdge,
  };
}

/** The filter's starting points as small pictures of this photo. Under the pointer one shows on the photo; a click keeps it. */
function FilterPresetRow({ createWorkerHost, method, onHover, onPick, presets, ready, values }: {
  readonly createWorkerHost: () => Promise<WholeLayerFilterWorkerHost>;
  readonly method: string;
  readonly onHover: (values: EditorCommandParameters | null) => void;
  readonly onPick: (values: EditorCommandParameters) => void;
  readonly presets: readonly FilterDialogPreset[];
  /** The main preview has its first frame, so the pictures no longer hold it up. */
  readonly ready: boolean;
  readonly values: EditorCommandParameters;
}) {
  const actions = useOptionalCanvasActions();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const createRef = useRef(createWorkerHost);
  createRef.current = createWorkerHost;
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const [drawn, setDrawn] = useState(0);
  const growth = useEditorStore((state) => markGrowth(state.document));

  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let host: WholeLayerFilterWorkerHost | null = null;
    const draw = async () => {
      const sampled = sampleOrNull(actionsRef.current, SAMPLE_EDGE);
      if (!sampled) return;
      const source = await tileSource(method, sampled, actionsRef.current?.readActiveLayerPixels, growth);
      if (stopped) return;
      host = await createRef.current();
      for (const [index, preset] of presets.entries()) {
        if (stopped) break;
        const { frame } = source;
        const params = scaleFilterPreviewParams(method, filterDialogPresetValues(method, preset, {}, growth), source.sourceLongEdge, source.longEdge);
        // Stipple's density counts the dots of a whole photo; a detail holds its share of them.
        const share = (Math.max(frame.width, frame.height) / source.longEdge) ** 2;
        const outcome = await host.run({
          coverage: 'whole', height: frame.height, identity: host.nextIdentity('photo-action-preset', method, 0),
          method, params: typeof params.density === 'number' ? { ...params, density: params.density * share } : params,
          pixels: new Uint8ClampedArray(frame.data), width: frame.width,
        });
        if (stopped) break;
        const shown = outcome.kind === 'ok' ? outcome : frame;
        paintPreviewPixels(canvases.current.get(preset.label) ?? null, shown.width, shown.height, shown.data);
        setDrawn(index + 1);
      }
      host.dispose();
      host = null;
    };
    setDrawn(0);
    void draw().catch(() => undefined);
    return () => { stopped = true; host?.dispose(); };
  }, [growth, method, presets, ready]);

  return (
    <div className="grid grid-cols-4 gap-1.5" onPointerLeave={() => onHover(null)} role="group" aria-label="Presets">
      {presets.map((preset, index) => {
        const own = filterDialogPresetValues(method, preset, values, growth);
        const chosen = Object.keys(own).every((name) => own[name] === values[name]);
        return (
          <button
            aria-pressed={chosen}
            className={`${choiceCard(chosen)} min-w-0 rounded p-1 pb-0.5`}
            key={preset.label}
            onClick={() => { onHover(null); onPick(own); }}
            onPointerEnter={(event) => { if (event.pointerType !== 'touch') onHover(own); }}
            type="button"
          >
            <span className="relative block aspect-[18/13] overflow-hidden rounded-[3px] bg-inset">
              <canvas
                aria-hidden="true"
                className={`block h-full w-full object-cover transition-opacity duration-[var(--mo-swap)] ease-pro ${index < drawn ? 'opacity-100' : 'opacity-0'}`}
                ref={(node) => { if (node) canvases.current.set(preset.label, node); else canvases.current.delete(preset.label); }}
              />
              {index < drawn ? null : <SkeletonSheen index={index} />}
            </span>
            <span className={`block truncate pt-1 text-center text-[11px] leading-4 ${chosen ? 'text-primary' : 'text-secondary'}`}>{preset.label}</span>
          </button>
        );
      })}
    </div>
  );
}
