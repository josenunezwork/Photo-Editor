import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

import { loadOriginalVersionRegion } from './originalVersionPreview';
import type { VersionReviewSource } from './versionReviewModel';
import * as projectDocuments from '@/lib/library/projectDocuments';
import { pinchWheelFactor, useNativeWheelRef } from '@/ui/hooks/useNativeWheelRef';

import {
  fittedVersionReviewSize,
  isOriginalVersionSource,
  type VersionReviewMetadata,
  type VersionReviewPreview,
} from './versionReviewModel';

export type VersionCompareMode = 'side-by-side' | 'split';

export interface DetailPatchRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const DEFAULT_STAGE_SIZE = { width: 520, height: 420 };
const MIN_EXPLICIT_SCALE = 0.05;
const MAX_EXPLICIT_SCALE = 2;
const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computeFitScale(
  imageWidth: number,
  imageHeight: number,
  stageWidth: number,
  stageHeight: number,
): number {
  if (imageWidth <= 0 || imageHeight <= 0 || stageWidth <= 0 || stageHeight <= 0) return 1;
  return Math.min(1, (stageWidth - 16) / imageWidth, (stageHeight - 16) / imageHeight);
}

export function clampNormalizedCenter(
  centerU: number,
  centerV: number,
  imageWidth: number,
  imageHeight: number,
  scale: number,
  stageWidth: number,
  stageHeight: number,
): { u: number; v: number } {
  const scaledW = imageWidth * scale;
  const scaledH = imageHeight * scale;
  const halfVisibleU = scaledW > stageWidth ? stageWidth / (2 * scaledW) : 0.5;
  const halfVisibleV = scaledH > stageHeight ? stageHeight / (2 * scaledH) : 0.5;
  return {
    u: scaledW <= stageWidth ? 0.5 : clamp(centerU, halfVisibleU, 1 - halfVisibleU),
    v: scaledH <= stageHeight ? 0.5 : clamp(centerV, halfVisibleV, 1 - halfVisibleV),
  };
}

function toPatchImageData(pixels: { width: number; height: number; data: Uint8Array }): ImageData | null {
  try {
    const clamped = new Uint8ClampedArray(pixels.data);
    return typeof ImageData === 'function'
      ? new ImageData(clamped, pixels.width, pixels.height)
      : ({ data: clamped, width: pixels.width, height: pixels.height } as ImageData);
  } catch {
    return null;
  }
}

function paintPatchImage(canvas: HTMLCanvasElement | null, image: ImageData | null): boolean {
  if (!canvas || !image) return false;
  try {
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (!context) return false;
    context.putImageData(image, 0, 0);
    return true;
  } catch {
    return false;
  }
}

function clearPatchCanvas(canvas: HTMLCanvasElement | null): void {
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function useVersionReviewViewport(input: {
  readonly headTileId: string;
  readonly versionTileId: string;
  readonly versionOriginal?: VersionReviewSource;
  readonly headPreview: VersionReviewPreview;
  readonly versionPreview: VersionReviewPreview;
  readonly current: () => boolean;
  readonly prepare: (task: () => Promise<void>) => void;
  readonly layoutKey?: string;
}) {
  const measuredStage = useRef<HTMLDivElement | null>(null);
  const headPatchCanvas = useRef<HTMLCanvasElement>(null);
  const versionPatchCanvas = useRef<HTMLCanvasElement>(null);
  const headPatchImageRef = useRef<ImageData | null>(null);
  const versionPatchImageRef = useRef<ImageData | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startU: number;
    startV: number;
    kind: 'pan' | 'split';
  } | null>(null);

  const [mode, setMode] = useState<VersionCompareMode>('side-by-side');
  const [zoomMode, setZoomMode] = useState<'fit' | 'scale'>('fit');
  const [explicitScale, setExplicitScale] = useState(1);
  const wheelScale = useRef<number | null>(null);
  const [center, setCenter] = useState({ u: 0.5, v: 0.5 });
  const [splitPercent, setSplitPercent] = useState(50);
  const [stageSize, setStageSize] = useState(DEFAULT_STAGE_SIZE);
  const [headPatch, setHeadPatch] = useState<DetailPatchRect | null>(null);
  const [versionPatch, setVersionPatch] = useState<DetailPatchRect | null>(null);
  const [detailState, setDetailState] = useState<'idle' | 'loading' | 'ready'>('idle');

  const headMeta: VersionReviewMetadata | undefined =
    'metadata' in input.headPreview ? input.headPreview.metadata : undefined;
  const versionMeta: VersionReviewMetadata | undefined =
    'metadata' in input.versionPreview ? input.versionPreview.metadata : undefined;
  const primaryMeta = headMeta ?? versionMeta;
  // Shared pan bounds span the larger dimension of either pane so explicit zoom can pan across the larger image while each pane clamps its own edges.
  const panBoundsMeta = useMemo(
    () =>
      headMeta && versionMeta
        ? {
            width: Math.max(headMeta.width, versionMeta.width),
            height: Math.max(headMeta.height, versionMeta.height),
          }
        : primaryMeta,
    [headMeta, primaryMeta, versionMeta],
  );

  useLayoutEffect(() => {
    const node = measuredStage.current;
    if (!node) return undefined;
    const measure = () => {
      const w = node.clientWidth;
      const h = node.clientHeight;
      if (w > 0 && h > 0) {
        setStageSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [input.layoutKey, mode]);

  const headFitScale = useMemo(
    () =>
      headMeta
        ? computeFitScale(headMeta.width, headMeta.height, stageSize.width, stageSize.height)
        : 1,
    [headMeta, stageSize.height, stageSize.width],
  );
  const versionFitScale = useMemo(
    () =>
      versionMeta
        ? computeFitScale(versionMeta.width, versionMeta.height, stageSize.width, stageSize.height)
        : 1,
    [stageSize.height, stageSize.width, versionMeta],
  );
  const fitScale = headMeta ? headFitScale : versionFitScale;
  const minFitScale = Math.min(headMeta ? headFitScale : 1, versionMeta ? versionFitScale : 1);

  const effectiveScale = zoomMode === 'fit' ? fitScale : explicitScale;

  const scaleFor = useCallback(
    (meta: VersionReviewMetadata, role?: 'head' | 'version'): number => {
      if (zoomMode !== 'fit') return explicitScale;
      if (role === 'head' && headMeta) return headFitScale;
      if (role === 'version' && versionMeta) return versionFitScale;
      return computeFitScale(meta.width, meta.height, stageSize.width, stageSize.height);
    },
    [
      explicitScale,
      headFitScale,
      headMeta,
      stageSize.height,
      stageSize.width,
      versionFitScale,
      versionMeta,
      zoomMode,
    ],
  );

  const clampedCenter = useMemo(() => {
    if (!panBoundsMeta || zoomMode === 'fit') return { u: 0.5, v: 0.5 };
    return clampNormalizedCenter(
      center.u,
      center.v,
      panBoundsMeta.width,
      panBoundsMeta.height,
      effectiveScale,
      stageSize.width,
      stageSize.height,
    );
  }, [center.u, center.v, effectiveScale, panBoundsMeta, stageSize.height, stageSize.width, zoomMode]);

  const centerFor = useCallback(
    (meta: VersionReviewMetadata, scale: number) => {
      if (zoomMode === 'fit') return { u: 0.5, v: 0.5 };
      return clampNormalizedCenter(
        clampedCenter.u,
        clampedCenter.v,
        meta.width,
        meta.height,
        scale,
        stageSize.width,
        stageSize.height,
      );
    },
    [clampedCenter.u, clampedCenter.v, stageSize.height, stageSize.width, zoomMode],
  );

  const setZoomToFit = useCallback(() => {
    wheelScale.current = null;
    setZoomMode('fit');
    setCenter({ u: 0.5, v: 0.5 });
  }, []);

  const setZoomScale = useCallback(
    (nextScale: number) => {
      const clamped = clamp(nextScale, Math.min(MIN_EXPLICIT_SCALE, minFitScale), MAX_EXPLICIT_SCALE);
      wheelScale.current = clamped;
      setZoomMode('scale');
      setExplicitScale(clamped);
    },
    [minFitScale],
  );

  const stepZoom = useCallback(
    (direction: -1 | 1) => {
      const current = effectiveScale;
      const candidates = [...ZOOM_STEPS, fitScale].sort((a, b) => a - b);
      if (direction > 0) {
        const next = candidates.find((step) => step > current + 0.01) ?? MAX_EXPLICIT_SCALE;
        setZoomScale(next);
      } else {
        const next = [...candidates].reverse().find((step) => step < current - 0.01) ?? fitScale;
        if (Math.abs(next - fitScale) < 0.005) setZoomToFit();
        else setZoomScale(next);
      }
    },
    [effectiveScale, fitScale, setZoomScale, setZoomToFit],
  );

  const panByPixels = useCallback(
    (dxCss: number, dyCss: number) => {
      if (!panBoundsMeta || zoomMode === 'fit') return;
      const du = -dxCss / (panBoundsMeta.width * effectiveScale);
      const dv = -dyCss / (panBoundsMeta.height * effectiveScale);
      setCenter((prev) =>
        clampNormalizedCenter(
          prev.u + du,
          prev.v + dv,
          panBoundsMeta.width,
          panBoundsMeta.height,
          effectiveScale,
          stageSize.width,
          stageSize.height,
        ),
      );
    },
    [effectiveScale, panBoundsMeta, stageSize.height, stageSize.width, zoomMode],
  );

  const handleStageWheel = (event: WheelEvent) => {
    if (!primaryMeta && !event.ctrlKey) return;
    event.preventDefault();
    if (!primaryMeta || (event.ctrlKey && event.deltaY === 0)) return;
    const wheelStep = event.deltaY < 0 ? 1.2 : 1 / 1.2;
    const factor = event.ctrlKey ? pinchWheelFactor(event.deltaY) : wheelStep;
    // Accumulate wheel events that land before React renders the new scale.
    const previous = wheelScale.current ?? fitScale;
    // Same floor as the zoom buttons, so zooming out below Fit keeps shrinking.
    const next = clamp(previous * factor, Math.min(MIN_EXPLICIT_SCALE, minFitScale), MAX_EXPLICIT_SCALE);
    // Snap to Fit only when zooming out crosses Fit from above.
    const fitTolerance = event.ctrlKey ? 0 : 0.005;
    const crossesFit = previous > fitScale && next <= fitScale + fitTolerance;
    if (crossesFit && event.deltaY > 0) {
      setZoomToFit();
    } else {
      setZoomScale(next);
    }
  };
  const setMeasuredWheelTarget = useNativeWheelRef(handleStageWheel);
  const secondaryStageRef = useNativeWheelRef(handleStageWheel);
  const stageRef = useCallback((element: HTMLDivElement | null) => {
    measuredStage.current = element;
    setMeasuredWheelTarget(element);
  }, [setMeasuredWheelTarget]);

  const handlePanPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || zoomMode === 'fit') return;
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // Synthetic pointer events have no browser-registered pointer id to capture.
      }
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startU: clampedCenter.u,
        startV: clampedCenter.v,
        kind: 'pan',
      };
    },
    [clampedCenter.u, clampedCenter.v, zoomMode],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (drag.kind === 'split') {
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width > 0) {
          setSplitPercent(clamp(((event.clientX - rect.left) / rect.width) * 100, 0, 100));
        }
        return;
      }
      if (!panBoundsMeta) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      const du = -dx / (panBoundsMeta.width * effectiveScale);
      const dv = -dy / (panBoundsMeta.height * effectiveScale);
      setCenter(
        clampNormalizedCenter(
          drag.startU + du,
          drag.startV + dv,
          panBoundsMeta.width,
          panBoundsMeta.height,
          effectiveScale,
          stageSize.width,
          stageSize.height,
        ),
      );
    },
    [effectiveScale, panBoundsMeta, stageSize.height, stageSize.width],
  );

  const handlePointerUp = useCallback((event: PointerEvent<HTMLElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  }, []);

  const handleSplitPointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const host = measuredStage.current;
    try {
      host?.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer events have no browser-registered pointer id to capture.
    }
    if (host) {
      const rect = host.getBoundingClientRect();
      if (rect.width > 0) {
        setSplitPercent(clamp(((event.clientX - rect.left) / rect.width) * 100, 0, 100));
      }
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startU: 0,
      startV: 0,
      kind: 'split',
    };
  }, []);

  const handleStageKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const step = event.shiftKey ? 120 : 36;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        panByPixels(step, 0);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        panByPixels(-step, 0);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        panByPixels(0, step);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        panByPixels(0, -step);
      } else if (event.key === '0') {
        event.preventDefault();
        setZoomToFit();
      } else if (event.key === '1') {
        event.preventDefault();
        setZoomScale(1);
      }
    },
    [panByPixels, setZoomScale, setZoomToFit],
  );

  // Stream native 1:1 pixels for the visible viewport window when zoomed past the 1024px fitted preview.
  useEffect(() => {
    const loadRegion = projectDocuments.loadProjectDocumentCompositeRegion;
    if (typeof loadRegion !== 'function') return undefined;

    const needsDetail = (meta: VersionReviewMetadata | undefined): boolean => {
      if (!meta || zoomMode === 'fit') return false;
      const fitted = fittedVersionReviewSize(meta.width, meta.height);
      const previewScale = fitted.width / meta.width;
      return effectiveScale > previewScale * 1.05;
    };

    const headNeeds = Boolean(input.headTileId) && input.headPreview.status === 'ready' && needsDetail(headMeta);
    const versionNeeds = Boolean(input.versionTileId || (input.versionOriginal && isOriginalVersionSource(input.versionOriginal))) && input.versionPreview.status === 'ready' && needsDetail(versionMeta);

    if (!headNeeds && !versionNeeds) {
      headPatchImageRef.current = null;
      versionPatchImageRef.current = null;
      setHeadPatch(null);
      setVersionPatch(null);
      setDetailState('idle');
      clearPatchCanvas(headPatchCanvas.current);
      clearPatchCanvas(versionPatchCanvas.current);
      return undefined;
    }

    setDetailState('loading');
    let cancelled = false;
    const timer = globalThis.setTimeout(() => {
      input.prepare(async () => {
        if (cancelled || !input.current()) return;
        const computeRegion = (meta: VersionReviewMetadata, role: 'head' | 'version') => {
          const paneScale = scaleFor(meta, role);
          const paneCenter = centerFor(meta, paneScale);
          const visibleW = Math.ceil(stageSize.width / paneScale) + 32;
          const visibleH = Math.ceil(stageSize.height / paneScale) + 32;
          const centerX = paneCenter.u * meta.width;
          const centerY = paneCenter.v * meta.height;
          return {
            x: Math.round(centerX - visibleW / 2),
            y: Math.round(centerY - visibleH / 2),
            width: visibleW,
            height: visibleH,
          };
        };

        const headLoaded =
          headNeeds && headMeta
            ? await loadRegion(input.headTileId, computeRegion(headMeta, 'head'))
            : null;
        if (cancelled || !input.current()) return;

        const versionLoaded =
          versionNeeds && versionMeta
            ? input.versionOriginal && isOriginalVersionSource(input.versionOriginal)
              ? await loadOriginalVersionRegion(input.versionOriginal, versionMeta, computeRegion(versionMeta, 'version')).catch(() => null)
              : await loadRegion(input.versionTileId, computeRegion(versionMeta, 'version'))
            : null;
        if (cancelled || !input.current()) return;

        // Commit both native-resolution crops in the same frame so one pane never sharpens before the other.
        const nextHeadImage = headLoaded ? toPatchImageData(headLoaded.pixels) : null;
        const nextVersionImage = versionLoaded ? toPatchImageData(versionLoaded.pixels) : null;

        if (headLoaded && nextHeadImage && paintPatchImage(headPatchCanvas.current, nextHeadImage)) {
          headPatchImageRef.current = nextHeadImage;
          setHeadPatch({
            x: headLoaded.x,
            y: headLoaded.y,
            width: headLoaded.pixels.width,
            height: headLoaded.pixels.height,
          });
        } else {
          headPatchImageRef.current = null;
          setHeadPatch(null);
          clearPatchCanvas(headPatchCanvas.current);
        }

        if (
          versionLoaded &&
          nextVersionImage &&
          paintPatchImage(versionPatchCanvas.current, nextVersionImage)
        ) {
          versionPatchImageRef.current = nextVersionImage;
          setVersionPatch({
            x: versionLoaded.x,
            y: versionLoaded.y,
            width: versionLoaded.pixels.width,
            height: versionLoaded.pixels.height,
          });
        } else {
          versionPatchImageRef.current = null;
          setVersionPatch(null);
          clearPatchCanvas(versionPatchCanvas.current);
        }

        setDetailState('ready');
      });
    }, 90);

    return () => {
      cancelled = true;
      globalThis.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `input.current` and `input.prepare` are visit-bound callbacks whose wrapper identities re-create on render; only viewport geometry and preview readiness restart region reads.
  }, [
    clampedCenter.u,
    clampedCenter.v,
    effectiveScale,
    headMeta?.height,
    headMeta?.width,
    input.headPreview.status,
    input.headTileId,
    input.versionPreview.status,
    input.versionTileId,
    input.versionOriginal,
    stageSize.height,
    stageSize.width,
    versionMeta?.height,
    versionMeta?.width,
    zoomMode,
  ]);

  const frameTransform = useCallback(
    (meta: VersionReviewMetadata | undefined, role?: 'head' | 'version') => {
      if (!meta) return undefined;
      const paneScale = scaleFor(meta, role);
      const paneCenter = centerFor(meta, paneScale);
      const offsetX = stageSize.width / 2 - paneCenter.u * meta.width * paneScale;
      const offsetY = stageSize.height / 2 - paneCenter.v * meta.height * paneScale;
      return {
        width: `${(meta.width * paneScale).toFixed(2)}px`,
        height: `${(meta.height * paneScale).toFixed(2)}px`,
        transform: `translate3d(${offsetX.toFixed(1)}px, ${offsetY.toFixed(1)}px, 0)`,
      };
    },
    [centerFor, scaleFor, stageSize.height, stageSize.width],
  );

  const repaintPatches = useCallback(() => {
    if (headPatchImageRef.current) paintPatchImage(headPatchCanvas.current, headPatchImageRef.current);
    if (versionPatchImageRef.current) paintPatchImage(versionPatchCanvas.current, versionPatchImageRef.current);
  }, []);

  return {
    mode,
    setMode,
    zoomMode,
    effectiveScale,
    fitScale,
    splitPercent,
    setSplitPercent,
    stageRef,
    secondaryStageRef,
    headPatchCanvas,
    versionPatchCanvas,
    headPatch,
    versionPatch,
    detailState,
    repaintPatches,
    setZoomToFit,
    setZoomScale,
    stepZoom,
    resetPan: () => setCenter({ u: 0.5, v: 0.5 }),
    isPanned: Math.abs(clampedCenter.u - 0.5) > 0.002 || Math.abs(clampedCenter.v - 0.5) > 0.002,
    frameTransform,
    handlePanPointerDown,
    handlePointerMove,
    handlePointerUp,
    handleSplitPointerDown,
    handleStageKeyDown,
  };
}
