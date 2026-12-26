/**
 * Full-bleed side-by-side comparison overlay for a stack of similar shots.
 *
 * Displays shots side by side (best guess first with its honest reason),
 * keeps all panes moving and zooming together (including slight shift
 * alignment so the exact same detail enlarges in every shot), and lets one
 * key (`K`) keep the outlined shot and set the others aside with one Undo.
 *
 * Previews reuse Cull's byte-bounded `CullPreviewCache`, serialized decode
 * queue (`withCullDecodeSlot`), and fitted/region snapshot loaders so 24 MP
 * photo stacks stay crisp at 100% / 200% without freezing or exhausting memory.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronLeft, ChevronRight, Undo2, X } from 'lucide-react';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { withCullDecodeSlot } from '@/lib/library/cull-preview-lazy/cullDecodeQueue';
import { isAnyLinkedSource } from '@/lib/library/linkedSource';
import {
  loadProjectDocumentCompositeRegion,
  loadProjectDocumentFittedComposite,
  type CompositeRegionResult,
} from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { isTextEntryTarget } from '@/lib/shell/keymap';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { Keyboard } from '@/ui/icons/moreIcons';
import { BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { IconButton } from '@/ui/primitives/IconButton';
import { trapModalTabKey } from '@/ui/primitives/modalFocusTrap';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { documentFlag, documentRating } from '@/ui/projects/browserModel';
import type { CullPreviewCache, CullPreviewPixels } from '@/ui/projects/cullPreviewCache';
import { ProjectUndoButton } from '@/ui/projects/ProjectUndoButton';
import { CULL_DISPLAY_MAX_EDGE, readPreview, useCullPreviewCache } from '@/ui/projects/useCullPreviewWorkflow';
import { useLibraryThumbnail } from '@/ui/projects/useLibraryThumbnailSource';
import { bestShotReasonLabel, runnerUpNoteLabel, SIMILAR_SHOT_COPY as COPY } from './similarShotCopy';
import type { RankedSimilarShot, SimilarShotStack } from './similarShotGrouping';

type ZoomMode = 'fit' | 1 | 2;

interface SharedFocusPoint {
  readonly normX: number;
  readonly normY: number;
}

interface FocusBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

const MAX_SIMULTANEOUS_PANES = 6;
const DETAIL_REGION_MAX_EDGE = 1200;
const DETAIL_REGION_DEBOUNCE_MS = 120;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function slicePixelRegion(
  source: PixelBuffer,
  region: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): CompositeRegionResult {
  const w = Math.max(1, Math.min(source.width, DETAIL_REGION_MAX_EDGE, Math.round(region.width)));
  const h = Math.max(1, Math.min(source.height, DETAIL_REGION_MAX_EDGE, Math.round(region.height)));
  const x = clamp(Math.round(region.x), 0, Math.max(0, source.width - w));
  const y = clamp(Math.round(region.y), 0, Math.max(0, source.height - h));
  const out = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) {
    const srcStart = ((y + row) * source.width + x) * 4;
    out.set(source.data.subarray(srcStart, srcStart + w * 4), row * w * 4);
  }
  return {
    pixels: { width: w, height: h, data: out },
    x,
    y,
    sourceWidth: source.width,
    sourceHeight: source.height,
  };
}

/**
 * Reads a display-resolution preview (`<= CULL_DISPLAY_MAX_EDGE`) through the
 * serialized decode queue without encoding snapshots to PNG or allocating 96 MB
 * full-size composites for every pane on mount.
 */
async function readStackDisplayPreview(
  photo: LibraryDocumentRef,
  signal: AbortSignal,
): Promise<CullPreviewPixels | null> {
  signal.throwIfAborted();
  if (photo.source.kind === 'snapshot') {
    const tileId = photo.source.tileDocumentId;
    const fitted = await withCullDecodeSlot(signal, () =>
      loadProjectDocumentFittedComposite(tileId, CULL_DISPLAY_MAX_EDGE),
    );
    signal.throwIfAborted();
    return fitted ? { ...fitted.pixels, previewKind: 'saved-composite' } : null;
  }
  if (isAnyLinkedSource(photo.source)) {
    return readPreview(photo, false, signal, false);
  }
  return null;
}

/**
 * Reads a bounded native-resolution crop (`<= 1200x1200`) for true 100%/200%
 * inspection on >1600px photos without pinning 6 x 96 MB full composites in memory.
 */
async function readStackDetailRegion(
  photo: LibraryDocumentRef,
  crop: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  cache: CullPreviewCache,
  signal: AbortSignal,
): Promise<CompositeRegionResult | null> {
  signal.throwIfAborted();
  if (photo.source.kind === 'snapshot') {
    const tileId = photo.source.tileDocumentId;
    const region = await withCullDecodeSlot(signal, () =>
      loadProjectDocumentCompositeRegion(tileId, crop),
    );
    signal.throwIfAborted();
    return region;
  }
  if (isAnyLinkedSource(photo.source)) {
    const baseKey = cache.keyFor(photo);
    if (!baseKey) return null;
    const full = await cache.load(`${baseKey}:full`, sig => readPreview(photo, true, sig, false));
    signal.throwIfAborted();
    return full ? slicePixelRegion(full, crop) : null;
  }
  return null;
}

function drawPixelsToCanvas(canvas: HTMLCanvasElement, pixels: PixelBuffer): void {
  if (canvas.width !== pixels.width || canvas.height !== pixels.height) {
    canvas.width = pixels.width;
    canvas.height = pixels.height;
  }
  const { buffer, byteOffset, byteLength } = pixels.data;
  const bytes = buffer instanceof ArrayBuffer
    ? new Uint8ClampedArray(buffer, byteOffset, byteLength)
    : new Uint8ClampedArray(pixels.data);
  canvas.getContext('2d')?.putImageData(new ImageData(bytes, pixels.width, pixels.height), 0, 0);
}

function useStackDisplayPreview(
  photo: LibraryDocumentRef,
  cacheRef: RefObject<CullPreviewCache | null>,
): PixelBuffer | null {
  const [pixels, setPixels] = useState<PixelBuffer | null>(null);
  const photoRef = useRef(photo);
  photoRef.current = photo;
  const sourceKind = photo.source.kind;
  const tileId = photo.source.kind === 'snapshot' ? photo.source.tileDocumentId : null;
  const folderGrantId = photo.source.kind === 'folder' ? photo.source.grantId : null;
  const folderPath = photo.source.kind === 'folder' ? photo.source.path : null;
  const handle = photo.source.kind === 'handle' ? photo.source.handle : null;

  useEffect(() => {
    const cache = cacheRef.current;
    const key = cache?.keyFor(photoRef.current) ?? null;
    if (!cache || !key) {
      setPixels(null);
      return;
    }
    const cached = cache.get(key);
    if (cached) {
      setPixels(cached);
      return;
    }
    setPixels(null);
    let active = true;
    void cache.load(key, signal => readStackDisplayPreview(photoRef.current, signal))
      .then(result => {
        if (active && result) setPixels(result);
      })
      .catch(() => {
        // Stored thumbnail remains visible if a linked file cannot be decoded silently.
      });
    return () => { active = false; };
  }, [cacheRef, folderGrantId, folderPath, handle, sourceKind, tileId]);

  return pixels;
}

interface PaneProps {
  readonly shot: RankedSimilarShot;
  readonly rank: number;
  readonly photo: LibraryDocumentRef;
  readonly focused: boolean;
  readonly zoomMode: ZoomMode;
  readonly focusPoint: SharedFocusPoint;
  readonly previewCacheRef: RefObject<CullPreviewCache | null>;
  readonly onFocus: () => void;
  readonly onZoomToPoint: (sceneNormX: number, sceneNormY: number, targetZoom: 1 | 2, bounds?: FocusBounds) => void;
  readonly onPanByNorm: (deltaNormX: number, deltaNormY: number, bounds: FocusBounds) => void;
  readonly onStepZoom: (direction: 1 | -1) => void;
}

function SyncedShotPane({
  shot,
  rank,
  photo,
  focused,
  zoomMode,
  focusPoint,
  previewCacheRef,
  onFocus,
  onZoomToPoint,
  onPanByNorm,
  onStepZoom,
}: PaneProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const detailCanvasRef = useRef<HTMLCanvasElement>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [detailRegion, setDetailRegion] = useState<CompositeRegionResult | null>(null);
  const dragRef = useRef<{ pointerId: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  const wasFocusedOnDownRef = useRef(false);
  const photoRef = useRef(photo);
  photoRef.current = photo;

  const { source: thumbUrl } = useLibraryThumbnail(photo.thumbnail);
  const displayPixels = useStackDisplayPreview(photo, previewCacheRef);
  const sourceIdentity = photo.source.kind === 'snapshot'
    ? `snapshot:${photo.source.tileDocumentId}`
    : photo.source.kind === 'folder'
      ? `folder:${photo.source.grantId}:${photo.source.path}`
      : photo.id;

  useLayoutEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      setStageSize(prev =>
        Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
          ? prev
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Paint display canvas and explicitly zero its backing store on unmount to release GPU/CPU memory.
  useLayoutEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas || !displayPixels) return;
    drawPixelsToCanvas(canvas, displayPixels);
  }, [displayPixels]);

  useLayoutEffect(() => () => {
    const base = baseCanvasRef.current;
    if (base) { base.width = 0; base.height = 0; }
    const detail = detailCanvasRef.current;
    if (detail) { detail.width = 0; detail.height = 0; }
  }, []);

  useLayoutEffect(() => {
    const canvas = detailCanvasRef.current;
    if (!canvas) return;
    if (!detailRegion) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    drawPixelsToCanvas(canvas, detailRegion.pixels);
  }, [detailRegion]);

  // Anchor zoom geometry strictly to the photo's native dimensions (like CullPreviewCanvas's fullSize)
  // so 100%/200% never jumps mid-view when display or native-detail pixels arrive asynchronously.
  const natW = Math.max(1, photo.width || displayPixels?.width || 1);
  const natH = Math.max(1, photo.height || displayPixels?.height || 1);
  const paneW = stageSize.width;
  const paneH = stageSize.height;

  const geometry = useMemo(() => {
    if (paneW <= 0 || paneH <= 0) {
      return { left: 0, top: 0, width: paneW, height: paneH, scale: 1 };
    }
    // Never blur tiny photos (e.g. 300px) by stretching them past 1:1 in Fit; 100% and 200% are true native zoom.
    const fitScale = Math.min(1, paneW / natW, paneH / natH);
    if (zoomMode === 'fit') {
      const width = natW * fitScale;
      const height = natH * fitScale;
      return {
        left: (paneW - width) / 2,
        top: (paneH - height) / 2,
        width,
        height,
        scale: fitScale,
      };
    }

    const scale = zoomMode;
    const width = natW * scale;
    const height = natH * scale;
    const targetNormX = clamp(focusPoint.normX + shot.shiftX, 0, 1);
    const targetNormY = clamp(focusPoint.normY + shot.shiftY, 0, 1);
    const minLeft = Math.min(0, paneW - width);
    const maxLeft = width < paneW ? (paneW - width) / 2 : 0;
    const minTop = Math.min(0, paneH - height);
    const maxTop = height < paneH ? (paneH - height) / 2 : 0;
    return {
      left: clamp(paneW / 2 - targetNormX * width, minLeft, maxLeft),
      top: clamp(paneH / 2 - targetNormY * height, minTop, maxTop),
      width,
      height,
      scale,
    };
  }, [focusPoint.normX, focusPoint.normY, natH, natW, paneH, paneW, shot.shiftX, shot.shiftY, zoomMode]);

  // Pannable bounds for this pane at the current zoom so dragging into an edge builds zero dead zone.
  const panBounds = useMemo<FocusBounds>(() => {
    if (paneW <= 0 || paneH <= 0 || geometry.width <= 0 || geometry.height <= 0) {
      return { minX: 0, maxX: 1, minY: 0, maxY: 1 };
    }
    const halfSpanX = geometry.width > paneW ? paneW / (2 * geometry.width) : 0.5;
    const halfSpanY = geometry.height > paneH ? paneH / (2 * geometry.height) : 0.5;
    const minX = clamp(halfSpanX - shot.shiftX, 0, 1);
    const maxX = clamp(1 - halfSpanX - shot.shiftX, minX, 1);
    const minY = clamp(halfSpanY - shot.shiftY, 0, 1);
    const maxY = clamp(1 - halfSpanY - shot.shiftY, minY, 1);
    return { minX, maxX, minY, maxY };
  }, [geometry.height, geometry.width, paneH, paneW, shot.shiftX, shot.shiftY]);

  // Load a bounded native-resolution crop when zoomed in on >1600px photos for true 100%/200% sharpness.
  const needsNativeDetail = zoomMode !== 'fit' && Math.max(natW, natH) > CULL_DISPLAY_MAX_EDGE;
  const visibleNativeRect = useMemo(() => {
    if (!needsNativeDetail || paneW <= 0 || paneH <= 0 || geometry.scale <= 0) return null;
    const visX0 = clamp(Math.floor(-geometry.left / geometry.scale), 0, natW - 1);
    const visY0 = clamp(Math.floor(-geometry.top / geometry.scale), 0, natH - 1);
    const visW = clamp(Math.ceil(paneW / geometry.scale), 1, natW);
    const visH = clamp(Math.ceil(paneH / geometry.scale), 1, natH);
    return { x: visX0, y: visY0, width: visW, height: visH };
  }, [geometry.left, geometry.scale, geometry.top, natH, natW, needsNativeDetail, paneH, paneW]);

  const detailRegionRef = useRef(detailRegion);
  detailRegionRef.current = detailRegion;

  useEffect(() => {
    setDetailRegion(null);
  }, [sourceIdentity]);

  useEffect(() => {
    const cache = previewCacheRef.current;
    if (!needsNativeDetail || !visibleNativeRect || !cache) {
      if (detailRegionRef.current !== null) setDetailRegion(null);
      return;
    }
    // Keep the already-loaded native crop while panning stays inside its covered bounds.
    const existing = detailRegionRef.current;
    if (
      existing
      && existing.sourceWidth === natW
      && existing.sourceHeight === natH
      && visibleNativeRect.x >= existing.x
      && visibleNativeRect.y >= existing.y
      && visibleNativeRect.x + visibleNativeRect.width <= existing.x + existing.pixels.width
      && visibleNativeRect.y + visibleNativeRect.height <= existing.y + existing.pixels.height
    ) {
      return;
    }

    const cropW = Math.min(natW, DETAIL_REGION_MAX_EDGE, Math.max(visibleNativeRect.width + 256, 768));
    const cropH = Math.min(natH, DETAIL_REGION_MAX_EDGE, Math.max(visibleNativeRect.height + 256, 768));
    const centerX = visibleNativeRect.x + visibleNativeRect.width / 2;
    const centerY = visibleNativeRect.y + visibleNativeRect.height / 2;
    const crop = {
      x: clamp(Math.round(centerX - cropW / 2), 0, Math.max(0, natW - cropW)),
      y: clamp(Math.round(centerY - cropH / 2), 0, Math.max(0, natH - cropH)),
      width: cropW,
      height: cropH,
    };

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void readStackDetailRegion(photoRef.current, crop, cache, controller.signal)
        .then(result => {
          if (!controller.signal.aborted && result) setDetailRegion(result);
        })
        .catch(() => {
          // Base display preview stays visible if native detail cannot be read silently.
        });
    }, existing ? DETAIL_REGION_DEBOUNCE_MS : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [natH, natW, needsNativeDetail, previewCacheRef, sourceIdentity, visibleNativeRect]);

  const zoomToClientPoint = (clientX: number, clientY: number) => {
    if (!stageRef.current || geometry.width <= 0 || geometry.height <= 0) return;
    const rect = stageRef.current.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const shotNormX = clamp((localX - geometry.left) / geometry.width, 0, 1);
    const shotNormY = clamp((localY - geometry.top) / geometry.height, 0, 1);
    // If the photo already fits at 100% (e.g. a 300px image), clicking enlarges to 200%.
    const targetZoom: 1 | 2 = natW <= paneW && natH <= paneH ? 2 : 1;
    const zoomW = natW * targetZoom;
    const zoomH = natH * targetZoom;
    const halfX = zoomW > paneW ? paneW / (2 * zoomW) : 0.5;
    const halfY = zoomH > paneH ? paneH / (2 * zoomH) : 0.5;
    const bounds: FocusBounds = {
      minX: clamp(halfX - shot.shiftX, 0, 1),
      maxX: clamp(1 - halfX - shot.shiftX, clamp(halfX - shot.shiftX, 0, 1), 1),
      minY: clamp(halfY - shot.shiftY, 0, 1),
      maxY: clamp(1 - halfY - shot.shiftY, clamp(halfY - shot.shiftY, 0, 1), 1),
    };
    onZoomToPoint(clamp(shotNormX - shot.shiftX, 0, 1), clamp(shotNormY - shot.shiftY, 0, 1), targetZoom, bounds);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    wasFocusedOnDownRef.current = focused;
    onFocus();
    if (zoomMode === 'fit') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.lastX;
    const dy = event.clientY - drag.lastY;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (geometry.width > 0 && geometry.height > 0) {
      onPanByNorm(-dx / geometry.width, -dy / geometry.height, panBounds);
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      dragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      if (drag.moved) return;
    }

    // In Fit mode, clicking an unfocused shot outlines it without zooming; clicking the
    // already-outlined shot zooms all panes simultaneously to that exact spot.
    if (zoomMode === 'fit' && wasFocusedOnDownRef.current) {
      zoomToClientPoint(event.clientX, event.clientY);
    }
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (zoomMode !== 'fit') return;
    onFocus();
    zoomToClientPoint(event.clientX, event.clientY);
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      onStepZoom(event.deltaY < 0 ? 1 : -1);
      return;
    }
    if (zoomMode !== 'fit' && geometry.width > 0 && geometry.height > 0) {
      event.preventDefault();
      onPanByNorm(event.deltaX / geometry.width, event.deltaY / geometry.height, panBounds);
    }
  };

  const flag = documentFlag(photo);
  const rating = documentRating(photo);
  const reasonText = shot.isBest && shot.bestReason ? bestShotReasonLabel(shot.bestReason) : null;
  const noteText = runnerUpNoteLabel(shot.runnerUpNote);

  return (
    <section
      aria-label={`${rank + 1}. ${photo.title}${reasonText ? `, ${reasonText}` : ''}`}
      className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-canvas transition-colors duration-150 ease-pro ${
        focused ? 'border-[var(--door)] ring-1 ring-[var(--door)]' : 'border-hairline'
      }`}
      data-similar-pane={photo.id}
      data-similar-pane-best={shot.isBest ? 'true' : undefined}
      data-similar-pane-focused={focused ? 'true' : undefined}
      data-similar-pane-flag={flag ?? 'none'}
    >
      <header
        className="flex h-8 shrink-0 cursor-pointer items-center gap-2 border-b border-hairline bg-elevated px-2.5 text-[11px]"
        onClick={onFocus}
      >
        <span className="numeric inline-flex h-4 min-w-4 items-center justify-center rounded bg-control-fill px-1 font-medium text-secondary">
          {rank + 1}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-primary" title={photo.title}>
          {photo.title}
        </span>
        {reasonText ? (
          <span
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-control-fill px-2 py-0.5 font-medium text-primary"
            data-similar-best-reason={shot.bestReason ?? undefined}
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: 'var(--door)' }}
            />
            {reasonText}
          </span>
        ) : noteText ? (
          <span className="shrink-0 text-muted" data-similar-runner-note={shot.runnerUpNote ?? undefined}>
            {noteText}
          </span>
        ) : null}
        {flag === 'pick' ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-action px-2 py-0.5 font-medium text-on-action" data-similar-pane-picked="true">
            <Check aria-hidden="true" className="h-3 w-3" />
            {COPY.picked}
          </span>
        ) : flag === 'reject' ? (
          <span className="inline-flex shrink-0 items-center rounded-full bg-control-fill px-2 py-0.5 text-muted" data-similar-pane-rejected="true">
            {COPY.rejected}
          </span>
        ) : null}
        {rating !== null ? (
          <span className="numeric shrink-0 text-secondary">
            {rating}★
          </span>
        ) : null}
      </header>

      <div
        className={`relative min-h-0 flex-1 overflow-hidden select-none ${
          zoomMode === 'fit'
            ? focused ? 'cursor-zoom-in' : 'cursor-pointer'
            : 'cursor-grab active:cursor-grabbing'
        } ${flag === 'reject' ? 'opacity-55' : ''}`}
        data-similar-pane-stage={photo.id}
        data-similar-pane-zoom={String(zoomMode)}
        onDoubleClick={handleDoubleClick}
        onPointerCancel={() => { dragRef.current = null; }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        ref={stageRef}
      >
        <div
          className="pointer-events-none absolute will-change-transform"
          data-similar-pane-transform={photo.id}
          style={{
            left: 0,
            top: 0,
            width: geometry.width,
            height: geometry.height,
            transform: `translate3d(${geometry.left}px, ${geometry.top}px, 0)`,
          }}
        >
          {displayPixels ? (
            <canvas
              className="block h-full w-full"
              data-similar-pane-canvas={photo.id}
              ref={baseCanvasRef}
            />
          ) : thumbUrl ? (
            <img
              alt=""
              className="block h-full w-full object-contain"
              draggable={false}
              src={thumbUrl}
            />
          ) : (
            <div className="h-full w-full bg-panel" />
          )}
          {detailRegion && zoomMode !== 'fit' ? (
            <canvas
              className="pointer-events-none absolute block"
              data-similar-pane-detail={photo.id}
              ref={detailCanvasRef}
              style={{
                left: `${(detailRegion.x / detailRegion.sourceWidth) * 100}%`,
                top: `${(detailRegion.y / detailRegion.sourceHeight) * 100}%`,
                width: `${(detailRegion.pixels.width / detailRegion.sourceWidth) * 100}%`,
                height: `${(detailRegion.pixels.height / detailRegion.sourceHeight) * 100}%`,
              }}
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}

export interface SimilarStackReviewProps {
  readonly stacks: readonly SimilarShotStack[];
  readonly stackIndex: number;
  readonly documentsById: ReadonlyMap<string, LibraryDocumentRef>;
  readonly busy: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly statusMessage: string | null;
  readonly onChangeStackIndex: (index: number) => void;
  readonly onClose: () => void;
  readonly onKeepOne: (stack: SimilarShotStack, keepId: string) => Promise<void>;
  readonly onSingleFlag: (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => Promise<void>;
  readonly onUndo: () => Promise<void>;
  readonly onRedo: () => Promise<void>;
}

export function SimilarStackReview({
  stacks,
  stackIndex,
  documentsById,
  busy,
  canUndo,
  canRedo,
  statusMessage,
  onChangeStackIndex,
  onClose,
  onKeepOne,
  onSingleFlag,
  onUndo,
  onRedo,
}: SimilarStackReviewProps) {
  const safeStackIndex = clamp(stackIndex, 0, Math.max(0, stacks.length - 1));
  const stack = stacks[safeStackIndex];
  const rootRef = useRef<HTMLDivElement>(null);
  const previewCacheRef = useCullPreviewCache();
  const [focusedShotId, setFocusedShotId] = useState<string>(() => stack?.bestId ?? '');
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [focusPoint, setFocusPoint] = useState<SharedFocusPoint>(() => ({
    normX: stack?.shots[0]?.subjectX ?? 0.5,
    normY: stack?.shots[0]?.subjectY ?? 0.5,
  }));
  const [windowOffset, setWindowOffset] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Reset focus & zoom center cleanly whenever stepping to another stack.
  useEffect(() => {
    if (!stack) return;
    setFocusedShotId(stack.bestId);
    setZoomMode('fit');
    setFocusPoint({
      normX: stack.shots[0]?.subjectX ?? 0.5,
      normY: stack.shots[0]?.subjectY ?? 0.5,
    });
    setWindowOffset(0);
  }, [stack?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- reset only when stack identity changes

  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  const validShots = useMemo(() => {
    if (!stack) return [];
    return stack.shots
      .map((shot, rank) => {
        const photo = documentsById.get(shot.id);
        return photo ? { shot, rank, photo } : null;
      })
      .filter((entry): entry is { readonly shot: RankedSimilarShot; readonly rank: number; readonly photo: LibraryDocumentRef } => entry !== null);
  }, [documentsById, stack]);

  const focusedIdx = Math.max(0, validShots.findIndex(entry => entry.shot.id === focusedShotId));
  const focusedEntry = validShots[focusedIdx] ?? validShots[0];

  // Keep up to 6 panes visible at once; for larger stacks, show a sliding window containing the focused shot.
  const visibleEntries = useMemo(() => {
    if (validShots.length <= MAX_SIMULTANEOUS_PANES) return validShots;
    const maxStart = Math.max(0, validShots.length - MAX_SIMULTANEOUS_PANES);
    const start = clamp(windowOffset, 0, maxStart);
    return validShots.slice(start, start + MAX_SIMULTANEOUS_PANES);
  }, [validShots, windowOffset]);

  // Cancel out-of-window decodes and prioritize the current stack inside CullPreviewCache.
  useEffect(() => {
    const cache = previewCacheRef.current;
    if (!cache) return;
    const activeKeys = new Set<string>();
    for (const { photo } of visibleEntries) {
      const key = cache.keyFor(photo);
      if (!key) continue;
      activeKeys.add(key);
      if (zoomMode !== 'fit') activeKeys.add(`${key}:full`);
    }
    cache.cancelOutside(activeKeys);
  }, [previewCacheRef, visibleEntries, zoomMode]);

  const focusShotAt = useCallback((index: number) => {
    const target = validShots[clamp(index, 0, validShots.length - 1)];
    if (!target) return;
    setFocusedShotId(target.shot.id);
    if (validShots.length > MAX_SIMULTANEOUS_PANES) {
      setWindowOffset(prev => {
        if (index < prev) return index;
        if (index >= prev + MAX_SIMULTANEOUS_PANES) return index - MAX_SIMULTANEOUS_PANES + 1;
        return prev;
      });
    }
  }, [validShots]);

  const handleZoomToPoint = useCallback((normX: number, normY: number, targetZoom: 1 | 2, bounds?: FocusBounds) => {
    setFocusPoint({
      normX: clamp(normX, bounds?.minX ?? 0, bounds?.maxX ?? 1),
      normY: clamp(normY, bounds?.minY ?? 0, bounds?.maxY ?? 1),
    });
    setZoomMode(targetZoom);
  }, []);

  const handlePanByNorm = useCallback((deltaNormX: number, deltaNormY: number, bounds: FocusBounds) => {
    setFocusPoint(prev => ({
      normX: clamp(prev.normX + deltaNormX, bounds.minX, bounds.maxX),
      normY: clamp(prev.normY + deltaNormY, bounds.minY, bounds.maxY),
    }));
  }, []);

  const handleStepZoom = useCallback((direction: 1 | -1) => {
    setZoomMode(prev => {
      if (direction > 0) return prev === 'fit' ? 1 : 2;
      return prev === 2 ? 1 : 'fit';
    });
  }, []);

  const toggleZoom = useCallback(() => {
    const photo = focusedEntry?.photo;
    const target: 1 | 2 = photo && photo.width <= 500 && photo.height <= 500 ? 2 : 1;
    setZoomMode(prev => (prev === 'fit' ? target : 'fit'));
  }, [focusedEntry]);

  const columns = visibleEntries.length <= 2 ? 2 : visibleEntries.length === 4 ? 2 : 3;
  const rows = visibleEntries.length <= 3 ? 1 : 2;

  // Keyboard navigation, Undo/Redo, and one-key Keep inside the stack review overlay.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root) return;
      if (event.key === 'Tab') {
        trapModalTabKey(event, root);
        return;
      }
      if (isTextEntryTarget(event.target)) return;

      const history = documentHistoryShortcut(event);
      if (history === 'undo') {
        if (canUndo && !busy) {
          event.preventDefault();
          event.stopPropagation();
          void onUndo();
        }
        return;
      }
      if (history === 'redo') {
        if (canRedo && !busy) {
          event.preventDefault();
          event.stopPropagation();
          void onRedo();
        }
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const lower = event.key.toLowerCase();
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (shortcutsOpen) setShortcutsOpen(false);
        else onClose();
        return;
      }
      if (event.key === '?') {
        event.preventDefault();
        setShortcutsOpen(prev => !prev);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        focusShotAt(focusedIdx + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        focusShotAt(focusedIdx - 1);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        focusShotAt(focusedIdx + columns);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        focusShotAt(focusedIdx - columns);
      } else if (lower === 'z') {
        event.preventDefault();
        toggleZoom();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        handleStepZoom(1);
      } else if (event.key === '-') {
        event.preventDefault();
        handleStepZoom(-1);
      } else if (event.key === '[') {
        if (safeStackIndex > 0) {
          event.preventDefault();
          onChangeStackIndex(safeStackIndex - 1);
        }
      } else if (event.key === ']') {
        if (safeStackIndex < stacks.length - 1) {
          event.preventDefault();
          onChangeStackIndex(safeStackIndex + 1);
        }
      } else if (lower === 'k') {
        if (!busy && stack && focusedEntry) {
          event.preventDefault();
          void onKeepOne(stack, focusedEntry.shot.id);
        }
      } else if (lower === 'p' || lower === 'x' || lower === 'u') {
        if (!busy && focusedEntry) {
          event.preventDefault();
          const flag = lower === 'p' ? 'pick' : lower === 'x' ? 'reject' : null;
          void onSingleFlag(focusedEntry.photo, flag);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, canRedo, canUndo, columns, focusShotAt, focusedEntry, focusedIdx, handleStepZoom, onChangeStackIndex, onClose, onKeepOne, onRedo, onSingleFlag, onUndo, safeStackIndex, shortcutsOpen, stack, stacks.length, toggleZoom]);

  if (!stack || validShots.length === 0) return null;

  const overlay = (
    <div
      aria-label={COPY.reviewDialogLabel}
      aria-modal="true"
      className="fixed inset-0 z-over-studio flex flex-col bg-canvas text-primary outline-none"
      data-similar-stack-review="true"
      onPointerDown={event => event.stopPropagation()}
      ref={rootRef}
      role="dialog"
      tabIndex={-1}
    >
      {/* Calm top control bar (sister to CullMode's bg-panel header) */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-hairline bg-panel px-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex items-center gap-1">
            <Tooltip content={`${COPY.prevStack} ([)`} side="bottom">
              <button
                aria-label={COPY.prevStack}
                className="btn btn-ghost focus-ring inline-flex h-7 w-7 items-center justify-center rounded text-secondary hover:bg-control-fill-hover hover:text-primary disabled:opacity-dim"
                data-similar-prev-stack="true"
                disabled={safeStackIndex <= 0}
                onClick={() => onChangeStackIndex(safeStackIndex - 1)}
                type="button"
              >
                <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip>
            <Tooltip content={`${COPY.nextStack} (])`} side="bottom">
              <button
                aria-label={COPY.nextStack}
                className="btn btn-ghost focus-ring inline-flex h-7 w-7 items-center justify-center rounded text-secondary hover:bg-control-fill-hover hover:text-primary disabled:opacity-dim"
                data-similar-next-stack="true"
                disabled={safeStackIndex >= stacks.length - 1}
                onClick={() => onChangeStackIndex(safeStackIndex + 1)}
                type="button"
              >
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>
          <span className="numeric truncate text-[12px] font-medium text-primary" data-similar-stack-position="true">
            {COPY.reviewPosition(safeStackIndex + 1, stacks.length, validShots.length)}
          </span>
          <span className="hidden text-[11px] text-muted md:inline">· {COPY.zoomLockedNote}</span>
        </div>

        {/* Synchronized zoom controls */}
        <div aria-label={COPY.zoomGroupLabel} className={SEGMENT_TRACK} role="group">
          <button
            aria-pressed={zoomMode === 'fit'}
            className={BUTTON_SEGMENT}
            data-similar-zoom-fit="true"
            onClick={() => setZoomMode('fit')}
            type="button"
          >
            {COPY.zoomFit}
          </button>
          <button
            aria-pressed={zoomMode === 1}
            className={BUTTON_SEGMENT}
            data-similar-zoom-100="true"
            onClick={() => setZoomMode(1)}
            type="button"
          >
            {COPY.zoom100}
          </button>
          <button
            aria-pressed={zoomMode === 2}
            className={BUTTON_SEGMENT}
            data-similar-zoom-200="true"
            onClick={() => setZoomMode(2)}
            type="button"
          >
            {COPY.zoom200}
          </button>
        </div>

        {/* Primary decision & close controls */}
        <div className="flex shrink-0 items-center gap-2">
          {canUndo ? (
            <ProjectUndoButton
              busy={busy}
              className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
              data-similar-review-undo="true"
              onFocusLost={() => rootRef.current?.focus({ preventScroll: true })}
              onUndo={() => { void onUndo(); }}
            >
              <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />
              {COPY.undo}
            </ProjectUndoButton>
          ) : null}
          <Tooltip content={COPY.keepThisOneTooltip} side="bottom">
            <button
              aria-disabled={busy || !focusedEntry || undefined}
              className="btn focus-ring mo-press inline-flex h-7 items-center gap-1.5 rounded bg-action px-3 text-[12px] font-medium text-on-action hover:bg-action-hover"
              data-similar-keep-one="true"
              onClick={() => {
                if (!busy && focusedEntry) void onKeepOne(stack, focusedEntry.shot.id);
              }}
              type="button"
            >
              <Check aria-hidden="true" className="h-3.5 w-3.5" />
              {COPY.keepThisOne}
              <kbd
                className="ml-0.5 rounded px-1 text-[10px] font-semibold"
                style={{ backgroundColor: 'color-mix(in srgb, currentColor 18%, transparent)' }}
              >
                {COPY.keepThisOneShortcut}
              </kbd>
            </button>
          </Tooltip>
          <Popover.Root onOpenChange={setShortcutsOpen} open={shortcutsOpen}>
            <Tooltip content={COPY.shortcutsTip} open={shortcutsOpen ? false : undefined} side="bottom">
              <Popover.Trigger asChild>
                <IconButton
                  aria-keyshortcuts="?"
                  className="hover:bg-control-fill-hover aria-expanded:bg-control-fill-hover aria-expanded:text-primary"
                  data-state={shortcutsOpen ? 'open' : 'closed'}
                  label={COPY.shortcutsLabel}
                  size="sm"
                >
                  <Keyboard aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </Popover.Trigger>
            </Tooltip>
            <Popover.Portal container={rootRef.current ?? undefined}>
              <Popover.Content
                align="end"
                aria-label={COPY.shortcutsLabel}
                className="z-dialog w-[min(300px,calc(100vw-24px))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-floating border border-hairline bg-elevated p-3.5 text-primary shadow-floating focus:outline-none"
                collisionPadding={8}
                onPointerDown={event => event.stopPropagation()}
                sideOffset={8}
              >
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.shortcutsLabel}</span>
                </div>
                <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
                  {COPY.shortcutsRows.map(([key, desc]) => (
                    <div className="contents" key={key}>
                      <dt>
                        <kbd className="inline-flex min-w-6 justify-center rounded bg-control-fill px-1.5 py-0.5 font-sans text-[11px] font-medium tabular-nums text-primary shadow-[inset_0_0_0_1px_var(--hairline)]">
                          {key}
                        </kbd>
                      </dt>
                      <dd className="text-[12px] text-secondary">{desc}</dd>
                    </div>
                  ))}
                </dl>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-hairline" />
          <Tooltip content={COPY.closeReview} shortcut="Esc" side="bottom">
            <IconButton
              className="hover:bg-control-fill-hover"
              data-similar-review-close="true"
              label={COPY.closeReview}
              onClick={onClose}
              size="sm"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Tooltip>
        </div>
      </header>

      {/* Side-by-side synchronized panes */}
      <div
        className="grid min-h-0 flex-1 gap-2 p-2.5"
        data-similar-panes-grid="true"
        style={{
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        }}
      >
        {visibleEntries.map(({ shot, rank, photo }) => (
          <SyncedShotPane
            focusPoint={focusPoint}
            focused={focusedEntry?.shot.id === shot.id}
            key={shot.id}
            onFocus={() => setFocusedShotId(shot.id)}
            onPanByNorm={handlePanByNorm}
            onStepZoom={handleStepZoom}
            onZoomToPoint={handleZoomToPoint}
            photo={photo}
            previewCacheRef={previewCacheRef}
            rank={rank}
            shot={shot}
            zoomMode={zoomMode}
          />
        ))}
      </div>

      {/* Filmstrip when stack has more than 6 shots, plus quiet status bar */}
      <footer className="flex shrink-0 flex-col border-t border-hairline bg-panel px-4 py-2">
        {validShots.length > MAX_SIMULTANEOUS_PANES ? (
          <div aria-label={COPY.moreShotsLabel} className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-1" role="group">
            {validShots.map(({ shot, rank, photo }) => {
              const isFocused = focusedEntry?.shot.id === shot.id;
              const flag = documentFlag(photo);
              const shotRating = documentRating(photo);
              return (
                <button
                  className={`focus-ring numeric flex h-7 shrink-0 items-center gap-1.5 rounded px-2 text-[11px] font-medium transition-colors duration-150 ${
                    isFocused
                      ? 'bg-action text-on-action'
                      : 'bg-control-fill text-secondary hover:bg-control-fill-hover hover:text-primary'
                  }`}
                  key={shot.id}
                  onClick={() => focusShotAt(rank)}
                  type="button"
                >
                  <span>{rank + 1}</span>
                  <span className="max-w-[90px] truncate">{photo.title}</span>
                  {shot.isBest ? (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--door)' }}
                    />
                  ) : null}
                  {shotRating !== null ? <span>{shotRating}★</span> : null}
                  {flag === 'pick' ? <Check aria-hidden="true" className="h-3 w-3" /> : null}
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-4 text-[11px] text-secondary">
          <span aria-live="polite" className="truncate" data-similar-review-status="true" role="status">
            {statusMessage ?? (focusedEntry ? focusedEntry.photo.title : '')}
          </span>
          <span className="shrink-0 text-muted">{COPY.reviewKeysHint}</span>
        </div>
      </footer>
    </div>
  );

  return typeof document === 'undefined' ? overlay : createPortal(overlay, document.body);
}
