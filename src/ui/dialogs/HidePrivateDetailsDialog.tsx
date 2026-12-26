/**
 * Edit ▸ Hide Private Details…: interactive on-device redaction window for faces, number plates, writing, and any
 * clicked or boxed area. Hidden outlines show only in this window; Keep makes one "Hidden details" layer with one Undo.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from 'react';
import { EyeOff, Search } from 'lucide-react';

import { HidePrivateDetailsWorkerClient } from '@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient';
import type {
  HidePrivateContours,
  HidePrivateRect,
  HidePrivateRegion,
  HidePrivateStyle,
} from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import {
  extractMaskContours,
  freshRedactionSeed,
  type RgbaImageBuffer,
} from '@/lib/pixelOps/hidePrivate/redactPixels';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { PromptDownloadProgress } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';
import { Dialog, Switch, ToggleGroup, type ToggleGroupItem } from '@/ui/primitives';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_RESET_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBMIT_REASON_CLASS,
  DIALOG_WIDTH_XL,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { commitHiddenDetailsToDocument, findFacesOnDevice, pickThingAtClick } from './hidePrivateDetailsCommit';
import { HIDE_PRIVATE_COPY as COPY } from './hidePrivateDetailsCopy';
import { useDialogVisit } from './useDialogVisit';

const PREVIEW_MAX_EDGE = 1600;
const PROGRESS_DELAY_MS = 1000;
const DRAG_THRESHOLD_PX = 6;
const ZOOM_MIN_PREVIEW_W = 580;
const ZOOM_MIN_PREVIEW_H = 440;

type ZoomMode = 'fit' | 'actual';

interface BusyProgress {
  readonly kind: 'find' | 'keep';
  readonly step: string;
  readonly fraction: number;
  readonly showBar: boolean;
}

interface FindSummary {
  readonly faces: number;
  readonly plates: number;
  readonly lines: number;
  readonly faceUnavailable?: boolean;
}

interface DownloadProgressState {
  readonly loaded: number;
  readonly total: number;
  readonly cancel: () => void;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function drawRgbaToCanvas(canvas: HTMLCanvasElement, rgba: Uint8Array, width: number, height: number): void {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) return;
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(rgba.subarray(0, copy.length));
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
}

function contoursToPathD(contours: HidePrivateContours): string {
  const parts: string[] = [];
  for (const loop of contours) {
    if (loop.length < 3) continue;
    const first = loop[0]!;
    let seg = `M${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
    for (let i = 1; i < loop.length; i += 1) {
      const pt = loop[i]!;
      seg += ` L${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
    }
    seg += ' Z';
    parts.push(seg);
  }
  return parts.join(' ');
}

function pointHitsRegion(region: HidePrivateRegion, docX: number, docY: number): boolean {
  const { rect, mask } = region;
  if (docX < rect.x || docX > rect.x + rect.w || docY < rect.y || docY > rect.y + rect.h) return false;
  if (!mask || mask.width < 1 || mask.height < 1) return true;
  const mx = Math.max(0, Math.min(mask.width - 1, Math.floor(((docX - rect.x) / Math.max(1e-6, rect.w)) * mask.width)));
  const my = Math.max(0, Math.min(mask.height - 1, Math.floor(((docY - rect.y) / Math.max(1e-6, rect.h)) * mask.height)));
  return mask.alpha[my * mask.width + mx]! >= 64;
}

/** Picks the tightest matching region under `(docX, docY)` so small boxes inside larger ones stay clickable. */
function hitTestRegions(
  regions: readonly HidePrivateRegion[],
  status: HidePrivateRegion['status'],
  docX: number,
  docY: number,
): HidePrivateRegion | null {
  let best: HidePrivateRegion | null = null;
  let bestArea = Infinity;
  for (const region of regions) {
    if (region.status !== status) continue;
    if (!pointHitsRegion(region, docX, docY)) continue;
    const area = region.rect.w * region.rect.h;
    if (area <= bestArea) {
      bestArea = area;
      best = region;
    }
  }
  return best;
}

const STYLE_ITEMS: ToggleGroupItem[] = [
  { value: 'blocks', label: COPY.styleBlocks },
  { value: 'blur', label: COPY.styleBlur },
  { value: 'solid', label: COPY.styleSolid },
];

interface HidePrivateBodyProps {
  readonly findButtonRef: RefObject<HTMLButtonElement>;
  readonly onInFlightChange: (inFlight: boolean) => void;
  readonly onCancel: () => void;
  readonly onDone: () => void;
  readonly onSubtitle: (text: string) => void;
  readonly registerFooter: (footer: React.ReactNode) => void;
}

function HidePrivateBody({
  findButtonRef,
  onInFlightChange,
  onCancel,
  onDone,
  onSubtitle,
  registerFooter,
}: HidePrivateBodyProps) {
  const actions = useCanvasActions();
  const doc = useEditorStore((state) => state.document);
  const resourceBridge = useEditorStore((state) => state.resourceBridge);

  const [preview, setPreview] = useState<RgbaImageBuffer | null>(null);
  const [regions, setRegions] = useState<readonly HidePrivateRegion[]>([]);
  const [style, setStyle] = useState<HidePrivateStyle>('blocks');
  const [removeFromProject, setRemoveFromProject] = useState(false);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [busy, setBusy] = useState<BusyProgress | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgressState | null>(null);
  const [pickingPoint, setPickingPoint] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [dragRect, setDragRect] = useState<HidePrivateRect | null>(null);
  const [findSummary, setFindSummary] = useState<FindSummary | null>(null);
  const [hoverStatus, setHoverStatus] = useState<'hidden' | 'suggested' | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageFrameRef = useRef<HTMLDivElement | null>(null);
  const workerRef = useRef<HidePrivateDetailsWorkerClient | null>(null);
  const activeOpAbortRef = useRef<AbortController | null>(null);
  const clickAbortRef = useRef<AbortController | null>(null);
  const previewRenderAbortRef = useRef<AbortController | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    readonly pointerId: number;
    readonly startClientX: number;
    readonly startClientY: number;
    readonly startDocX: number;
    readonly startDocY: number;
    moved: boolean;
  } | null>(null);

  const docW = doc?.width ?? 1;
  const docH = doc?.height ?? 1;
  const sampleKey = doc ? `hide-private:${doc.id}:${doc.revision.toString()}` : 'hide-private:none';

  const getWorker = useCallback(() => {
    workerRef.current ??= new HidePrivateDetailsWorkerClient();
    return workerRef.current;
  }, []);

  const clearProgressTimer = useCallback(() => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  }, []);

  // Clean up worker and abort any running tasks when the dialog unmounts.
  useEffect(() => () => {
    clearProgressTimer();
    activeOpAbortRef.current?.abort();
    clickAbortRef.current?.abort();
    previewRenderAbortRef.current?.abort();
    workerRef.current?.dispose();
    workerRef.current = null;
  }, [clearProgressTimer]);

  // Read a bounded preview sample of the current document immediately without blocking the window.
  useEffect(() => {
    if (!doc || !actions) return undefined;
    const controller = new AbortController();
    let active = true;
    const load = async () => {
      try {
        let sampled: RgbaImageBuffer | null = null;
        if (resourceBridge?.captureCompositeSampleAsync) {
          sampled = await resourceBridge.captureCompositeSampleAsync(PREVIEW_MAX_EDGE, controller.signal);
        } else {
          sampled = actions.sampleMergedPixels(PREVIEW_MAX_EDGE);
        }
        if (!active || controller.signal.aborted) return;
        if (sampled) {
          setPreview({ width: sampled.width, height: sampled.height, data: new Uint8Array(sampled.data) });
        } else {
          setErrorText(COPY.noPhoto);
        }
      } catch (error) {
        if (active && !isAbortError(error)) setErrorText(COPY.noPhoto);
      }
    };
    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [actions, doc, resourceBridge]);

  const hiddenRegions = useMemo(() => regions.filter((r) => r.status === 'hidden'), [regions]);
  const suggestedRegions = useMemo(() => regions.filter((r) => r.status === 'suggested'), [regions]);
  const hiddenCount = hiddenRegions.length;
  const suggestedCount = suggestedRegions.length;
  const inFlight = busy !== null || dragRect !== null || pickingPoint !== null || downloadProgress !== null;

  const canZoom = Boolean(preview && (preview.width > ZOOM_MIN_PREVIEW_W || preview.height > ZOOM_MIN_PREVIEW_H));
  const zoomItems: ToggleGroupItem[] = useMemo(() => [
    { value: 'fit', label: COPY.fitView },
    { value: 'actual', label: preview && preview.width < docW ? COPY.zoomView : COPY.actualView },
  ], [docW, preview]);

  useEffect(() => {
    if (hiddenCount === 0 && suggestedCount === 0 && doc) {
      const label = doc.name.replace(/\.[^.]+$/, '') || doc.name;
      onSubtitle(`${label} · ${docW.toString()} × ${docH.toString()}`);
    } else {
      onSubtitle(COPY.subtitle(hiddenCount, suggestedCount));
    }
  }, [doc, docH, docW, hiddenCount, onSubtitle, suggestedCount]);

  useEffect(() => {
    onInFlightChange(inFlight);
  }, [inFlight, onInFlightChange]);

  // Center the scroll viewport on the middle of the photo when switching into zoomed view.
  useEffect(() => {
    if (zoomMode !== 'actual') return undefined;
    const frame = window.requestAnimationFrame(() => {
      const el = stageFrameRef.current;
      if (!el) return;
      el.scrollLeft = Math.max(0, Math.round((el.scrollWidth - el.clientWidth) / 2));
      el.scrollTop = Math.max(0, Math.round((el.scrollHeight - el.clientHeight) / 2));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [zoomMode]);

  // Re-render the live preview canvas off-main-thread whenever hidden regions or style change.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!preview || !canvas) return undefined;
    if (hiddenRegions.length === 0) {
      drawRgbaToCanvas(canvas, preview.data, preview.width, preview.height);
      return undefined;
    }

    previewRenderAbortRef.current?.abort();
    const controller = new AbortController();
    previewRenderAbortRef.current = controller;
    let active = true;

    void getWorker()
      .renderPreview(preview.data, preview.width, preview.height, docW, docH, hiddenRegions, style, controller.signal)
      .then((rendered) => {
        if (!active || controller.signal.aborted || !canvasRef.current) return;
        drawRgbaToCanvas(canvasRef.current, rendered, preview.width, preview.height);
      })
      .catch(() => {
        // Ignore aborts from rapid clicks or style toggles.
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [docH, docW, getWorker, hiddenRegions, preview, style]);

  const startBusy = useCallback((kind: BusyProgress['kind'], step: string): AbortController => {
    clearProgressTimer();
    activeOpAbortRef.current?.abort();
    const controller = new AbortController();
    activeOpAbortRef.current = controller;
    setBusy({ kind, step, fraction: 0.05, showBar: false });
    progressTimerRef.current = window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setBusy((cur) => (cur ? { ...cur, showBar: true } : cur));
      }
    }, PROGRESS_DELAY_MS);
    return controller;
  }, [clearProgressTimer]);

  const stopBusy = useCallback(() => {
    clearProgressTimer();
    activeOpAbortRef.current = null;
    setBusy(null);
  }, [clearProgressTimer]);

  const cancelActiveOp = useCallback(() => {
    activeOpAbortRef.current?.abort();
    stopBusy();
  }, [stopBusy]);

  const handleFind = useCallback(async () => {
    if (!preview || !doc || busy) return;
    setErrorText(null);
    clickAbortRef.current?.abort();
    setPickingPoint(null);
    const controller = startBusy('find', COPY.findingFaces);
    try {
      const faceResult = await findFacesOnDevice(preview, docW, docH, controller.signal, (f) => {
        setBusy((cur) => (cur ? { ...cur, step: COPY.findingFaces, fraction: Math.max(0.05, f * 0.65) } : cur));
      });
      if (controller.signal.aborted) return;

      setBusy((cur) => (cur ? { ...cur, step: COPY.findingWriting, fraction: 0.72 } : cur));
      const faceRects = faceResult.faces.map((item) => item.rect);
      const writingAndPlates = await getWorker().findTextAndPlates(
        preview.data,
        preview.width,
        preview.height,
        docW,
        docH,
        faceRects,
        controller.signal,
      );
      if (controller.signal.aborted) return;

      const foundFaces: HidePrivateRegion[] = faceResult.faces.map((face) => ({
        id: createId('hide-face'),
        kind: 'face',
        status: 'suggested',
        rect: face.rect,
        mask: face.mask,
        contours: extractMaskContours(face.mask.alpha, face.mask.width, face.mask.height, face.rect),
        seed: freshRedactionSeed(),
      }));
      const foundOthers: HidePrivateRegion[] = writingAndPlates.map((item) => ({
        id: createId(item.kind === 'plate' ? 'hide-plate' : 'hide-text'),
        kind: item.kind,
        status: 'suggested',
        rect: item.rect,
        seed: freshRedactionSeed(),
      }));

      const plates = foundOthers.filter((item) => item.kind === 'plate').length;
      const lines = foundOthers.filter((item) => item.kind === 'text').length;
      setFindSummary({
        faces: foundFaces.length,
        plates,
        lines,
        ...(faceResult.unavailable ? { faceUnavailable: true } : {}),
      });

      // Replace prior unaccepted suggestions while preserving everything the person already hid.
      setRegions((prev) => {
        const keptHidden = prev.filter((item) => item.status === 'hidden');
        const nextSuggested = [...foundFaces, ...foundOthers].filter((cand) => {
          const cx = cand.rect.x + cand.rect.w * 0.5;
          const cy = cand.rect.y + cand.rect.h * 0.5;
          return !keptHidden.some((existing) => pointHitsRegion(existing, cx, cy));
        });
        return [...keptHidden, ...nextSuggested];
      });
    } catch (error) {
      if (!isAbortError(error)) {
        setErrorText(error instanceof Error && error.message.trim() ? error.message.trim() : COPY.commitFailed);
      }
    } finally {
      if (!controller.signal.aborted) stopBusy();
    }
  }, [busy, doc, docH, docW, getWorker, preview, startBusy, stopBusy]);

  const handleHideAll = useCallback(() => {
    setRegions((prev) => prev.map((item) => (
      item.status === 'suggested'
        ? { ...item, status: 'hidden', seed: freshRedactionSeed() }
        : item
    )));
  }, []);

  const handleClear = useCallback(() => {
    clickAbortRef.current?.abort();
    setPickingPoint(null);
    setRegions([]);
    setFindSummary(null);
  }, []);

  const handleKeep = useCallback(async () => {
    if (!doc || !actions || !preview || hiddenCount === 0 || busy) return;
    setErrorText(null);
    clickAbortRef.current?.abort();
    setPickingPoint(null);
    const controller = startBusy('keep', COPY.buildingFull);
    try {
      const committed = await commitHiddenDetailsToDocument({
        doc,
        actions,
        preview,
        regions,
        style,
        removeFromProject,
        worker: getWorker(),
        signal: controller.signal,
        onProgress: (fraction, step) => {
          setBusy((cur) => (cur ? { ...cur, fraction, step } : cur));
        },
      });
      if (controller.signal.aborted) return;
      stopBusy();
      if (committed) {
        actions.showToast(COPY.keptToast(hiddenCount, removeFromProject), 'success');
        onDone();
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        stopBusy();
        setErrorText(error instanceof Error && error.message.trim() ? error.message.trim() : COPY.commitFailed);
      }
    }
  }, [actions, busy, doc, getWorker, hiddenCount, onDone, preview, regions, removeFromProject, startBusy, stopBusy, style]);

  // Keyboard Escape during active work, box dragging, or click-picking cancels that action without closing the dialog.
  useEffect(() => {
    if (!inFlight) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (dragStateRef.current || dragRect) {
        dragStateRef.current = null;
        setDragRect(null);
      } else if (downloadProgress) {
        downloadProgress.cancel();
        setDownloadProgress(null);
        clickAbortRef.current?.abort();
        setPickingPoint(null);
      } else if (pickingPoint) {
        clickAbortRef.current?.abort();
        setPickingPoint(null);
      } else if (busy) {
        cancelActiveOp();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, cancelActiveOp, downloadProgress, dragRect, inFlight, pickingPoint]);

  // Register pinned dialog footer actions: Clear on the far left, Cancel + one filled Keep on the right.
  useEffect(() => {
    const busyKeeping = busy?.kind === 'keep';
    const needsSelection = hiddenCount === 0 && busy === null && Boolean(preview);
    registerFooter(
      <div className="flex w-full items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {regions.length > 0 ? (
            <button
              className={DIALOG_RESET_BUTTON_CLASS}
              data-hide-private-clear=""
              disabled={busy !== null}
              onClick={handleClear}
              type="button"
            >
              {COPY.clearButton}
            </button>
          ) : null}
          {errorText ? (
            <div className="min-w-0 truncate text-[12px] text-danger" role="alert">
              {errorText}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={busy ? cancelActiveOp : onCancel}
            type="button"
          >
            {COPY.cancel}
          </button>
          <button
            aria-disabled={needsSelection ? 'true' : undefined}
            className={needsSelection ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
            data-hide-private-keep=""
            disabled={busy !== null || !preview}
            onClick={needsSelection ? (event) => event.preventDefault() : () => void handleKeep()}
            title={needsSelection ? COPY.keepDisabledReason : undefined}
            type="button"
          >
            {busyKeeping ? COPY.keeping : COPY.keep}
          </button>
        </div>
      </div>,
    );
  }, [busy, cancelActiveOp, errorText, handleClear, handleKeep, hiddenCount, onCancel, preview, regions.length, registerFooter]);

  const clientToDoc = useCallback((clientX: number, clientY: number): { readonly x: number; readonly y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(docW, ((clientX - rect.left) / rect.width) * docW));
    const y = Math.max(0, Math.min(docH, ((clientY - rect.top) / rect.height) * docH));
    return { x, y };
  }, [docH, docW]);

  const handleStagePointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || busy || !preview) return;
    const pt = clientToDoc(event.clientX, event.clientY);
    if (!pt) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStateRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startDocX: pt.x,
      startDocY: pt.y,
      moved: false,
    };
  }, [busy, clientToDoc, preview]);

  const handleStagePointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const pt = clientToDoc(event.clientX, event.clientY);
    if (!pt) {
      setHoverStatus(null);
      return;
    }
    const drag = dragStateRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      const dist = Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY);
      if (drag.moved || dist >= DRAG_THRESHOLD_PX) {
        drag.moved = true;
        const x = Math.min(drag.startDocX, pt.x);
        const y = Math.min(drag.startDocY, pt.y);
        const w = Math.abs(pt.x - drag.startDocX);
        const h = Math.abs(pt.y - drag.startDocY);
        setDragRect({ x, y, w, h });
      }
      return;
    }
    if (hitTestRegions(regions, 'hidden', pt.x, pt.y)) setHoverStatus('hidden');
    else if (hitTestRegions(regions, 'suggested', pt.x, pt.y)) setHoverStatus('suggested');
    else setHoverStatus(null);
  }, [clientToDoc, regions]);

  const handleStagePointerUp = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragStateRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const pt = clientToDoc(event.clientX, event.clientY);
    if (drag.moved) {
      setDragRect(null);
      if (pt) {
        const x = Math.min(drag.startDocX, pt.x);
        const y = Math.min(drag.startDocY, pt.y);
        const w = Math.abs(pt.x - drag.startDocX);
        const h = Math.abs(pt.y - drag.startDocY);
        if (w >= 4 && h >= 4) {
          setRegions((prev) => [
            ...prev,
            { id: createId('hide-box'), kind: 'box', status: 'hidden', rect: { x, y, w, h }, seed: freshRedactionSeed() },
          ]);
        }
      }
      return;
    }

    if (!pt || !preview || busy) return;

    // 1. Clicking an already-hidden thing shows it again.
    const hitHidden = hitTestRegions(regions, 'hidden', pt.x, pt.y);
    if (hitHidden) {
      setRegions((prev) => prev.filter((item) => item.id !== hitHidden.id));
      return;
    }

    // 2. Clicking a suggested thing hides it.
    const hitSuggested = hitTestRegions(regions, 'suggested', pt.x, pt.y);
    if (hitSuggested) {
      setRegions((prev) => prev.map((item) => (
        item.id === hitSuggested.id
          ? { ...item, status: 'hidden', seed: freshRedactionSeed() }
          : item
      )));
      return;
    }

    // 3. Clicking anywhere else asks the tapped-object finder for its edge and hides it.
    if (!actions) return;
    clickAbortRef.current?.abort();
    const controller = new AbortController();
    clickAbortRef.current = controller;
    setPickingPoint(pt);
    setDownloadProgress(null);
    void pickThingAtClick({
      sampleKey,
      actions,
      preview,
      docWidth: docW,
      docHeight: docH,
      docX: pt.x,
      docY: pt.y,
      worker: getWorker(),
      signal: controller.signal,
      onDownloadProgress: (progress: PromptDownloadProgress, cancel: () => void) => {
        if (!controller.signal.aborted) {
          setDownloadProgress({ loaded: progress.loaded, total: progress.total, cancel });
        }
      },
    }).then((found) => {
      if (controller.signal.aborted) return;
      setPickingPoint(null);
      setDownloadProgress(null);
      if (found) setRegions((prev) => [...prev, found]);
    }).catch(() => {
      if (!controller.signal.aborted) {
        setPickingPoint(null);
        setDownloadProgress(null);
      }
    });
  }, [actions, busy, clientToDoc, docH, docW, getWorker, preview, regions, sampleKey]);

  const handleStagePointerCancel = useCallback(() => {
    dragStateRef.current = null;
    setDragRect(null);
  }, []);

  const stageCursorClass = hoverStatus === 'hidden' || hoverStatus === 'suggested'
    ? 'cursor-pointer'
    : 'cursor-crosshair';

  const progressBanner = downloadProgress
    ? {
      label: COPY.downloadingObjectFinder(
        (downloadProgress.loaded / (1024 * 1024)).toFixed(1),
        downloadProgress.total > 0 ? (downloadProgress.total / (1024 * 1024)).toFixed(0) : '',
      ),
      percent: Math.round(Math.max(0.04, Math.min(1, downloadProgress.total > 0 ? downloadProgress.loaded / downloadProgress.total : 0.1)) * 100),
      onCancel: () => { downloadProgress.cancel(); setDownloadProgress(null); },
    }
    : busy?.showBar
      ? {
        label: busy.step,
        percent: Math.max(4, Math.min(100, Math.round(busy.fraction * 100))),
        onCancel: cancelActiveOp,
      }
      : null;

  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_272px]">
      {/* Left: frameless toolbar above the rounded photo stage, matching Combine Group Photos and Print */}
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-h-7 items-center justify-between gap-2" data-hide-private-stage-bar="">
          <span className="truncate text-[12px] text-secondary">
            {hiddenCount > 0 ? COPY.stageHintHidden : COPY.stageHintIdle}
          </span>
          {canZoom ? (
            <ToggleGroup
              items={zoomItems}
              label="Preview zoom"
              onValueChange={(value) => { if (value === 'fit' || value === 'actual') setZoomMode(value); }}
              value={zoomMode}
            />
          ) : null}
        </div>

        <div className="relative flex h-[clamp(340px,calc(100vh-240px),520px)] w-full flex-col overflow-hidden rounded-floating bg-canvas">
          <div
            className={`relative flex min-h-0 flex-1 w-full select-none p-3 ${zoomMode === 'actual' ? 'overflow-auto' : 'items-center justify-center overflow-hidden'}`}
            ref={stageFrameRef}
          >
            {preview ? (
              <div
                className={`relative inline-block touch-none leading-none ${zoomMode === 'actual' ? 'm-auto shrink-0' : ''} ${stageCursorClass}`}
                data-hide-private-stage=""
                onPointerCancel={handleStagePointerCancel}
                onPointerDown={handleStagePointerDown}
                onPointerLeave={() => setHoverStatus(null)}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                style={zoomMode === 'actual'
                  ? { width: preview.width, height: preview.height }
                  : { maxWidth: '100%', maxHeight: '100%', aspectRatio: `${docW.toString()} / ${docH.toString()}` }}
              >
              <canvas
                className="block h-full w-full rounded-[2px]"
                data-hide-private-canvas=""
                height={preview.height}
                ref={canvasRef}
                width={preview.width}
              />
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 block h-full w-full overflow-visible"
                data-hide-private-overlay=""
                preserveAspectRatio="none"
                viewBox={`0 0 ${docW.toString()} ${docH.toString()}`}
              >
                {/* Suggested regions: show ONLY their edge until hidden */}
                {suggestedRegions.map((region) => {
                  const pathD = region.contours && region.contours.length > 0 ? contoursToPathD(region.contours) : null;
                  return (
                    <g data-hide-private-region={region.id} data-region-kind={region.kind} data-region-status="suggested" key={region.id}>
                      {pathD ? (
                        <>
                          <path d={pathD} fill="none" stroke="rgba(14, 14, 16, 0.72)" strokeDasharray="5 4" strokeLinejoin="round" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                          <path d={pathD} fill="none" stroke="var(--door)" strokeDasharray="5 4" strokeLinejoin="round" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                        </>
                      ) : (
                        <>
                          <rect fill="none" height={region.rect.h} rx={1} stroke="rgba(14, 14, 16, 0.72)" strokeDasharray="5 4" strokeWidth={2.5} vectorEffect="non-scaling-stroke" width={region.rect.w} x={region.rect.x} y={region.rect.y} />
                          <rect fill="none" height={region.rect.h} rx={1} stroke="var(--door)" strokeDasharray="5 4" strokeWidth={1.5} vectorEffect="non-scaling-stroke" width={region.rect.w} x={region.rect.x} y={region.rect.y} />
                        </>
                      )}
                    </g>
                  );
                })}

                {/* Hidden regions: thin white edge with a fine dark line, only in this window */}
                {hiddenRegions.map((region) => {
                  const pathD = region.contours && region.contours.length > 0 ? contoursToPathD(region.contours) : null;
                  return (
                    <g data-hide-private-region={region.id} data-region-kind={region.kind} data-region-status="hidden" key={region.id}>
                      {pathD ? (
                        <>
                          <path d={pathD} fill="none" stroke="rgba(14, 14, 16, 0.78)" strokeLinejoin="round" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                          <path d={pathD} fill="none" stroke="#ffffff" strokeLinejoin="round" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
                        </>
                      ) : (
                        <>
                          <rect fill="none" height={region.rect.h} stroke="rgba(14, 14, 16, 0.78)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" width={region.rect.w} x={region.rect.x} y={region.rect.y} />
                          <rect fill="none" height={region.rect.h} stroke="#ffffff" strokeWidth={1.25} vectorEffect="non-scaling-stroke" width={region.rect.w} x={region.rect.x} y={region.rect.y} />
                        </>
                      )}
                    </g>
                  );
                })}

                {/* Live box while dragging */}
                {dragRect ? (
                  <g>
                    <rect fill="none" height={dragRect.h} stroke="rgba(14, 14, 16, 0.78)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" width={dragRect.w} x={dragRect.x} y={dragRect.y} />
                    <rect fill="none" height={dragRect.h} stroke="#ffffff" strokeWidth={1.25} vectorEffect="non-scaling-stroke" width={dragRect.w} x={dragRect.x} y={dragRect.y} />
                  </g>
                ) : null}

                {/* Subtle marker while the tapped-object finder locates an edge */}
                {pickingPoint ? (
                  <g>
                    <circle cx={pickingPoint.x} cy={pickingPoint.y} fill="none" r={Math.max(6, Math.min(docW, docH) * 0.012)} stroke="rgba(14, 14, 16, 0.78)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                    <circle cx={pickingPoint.x} cy={pickingPoint.y} fill="none" r={Math.max(6, Math.min(docW, docH) * 0.012)} stroke="#ffffff" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
                  </g>
                ) : null}
              </svg>
            </div>
          ) : (
            <div className="text-[12px] text-on-canvas">{COPY.loadingPhoto}</div>
          )}
        </div>

        {/* Calm progress strip for long operations (after 1 s) or consented object-finder model downloads, with Cancel */}
        {progressBanner ? (
          <div className="absolute inset-x-3 bottom-3 z-20 rounded-inner border border-hairline bg-elevated px-3.5 py-2.5 shadow-floating">
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-primary">{progressBanner.label}</span>
              <div className="flex items-center gap-2.5">
                <span className="numeric text-secondary">{progressBanner.percent}%</span>
                <button
                  className="rounded-inner bg-button-fill px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-button-fill-hover"
                  onClick={progressBanner.onCancel}
                  type="button"
                >
                  {COPY.cancel}
                </button>
              </div>
            </div>
            <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-control-track" role="progressbar" aria-valuenow={progressBanner.percent} aria-valuemin={0} aria-valuemax={100}>
              <div
                className="h-full rounded-full bg-action transition-[width] duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none"
                style={{ width: `${progressBanner.percent.toString()}%` }}
              />
            </div>
          </div>
        ) : null}
        </div>
      </div>

      {/* Right: calm, uncluttered controls matching Print and Combine Group Photos */}
      <div className="flex min-w-0 flex-col gap-5">
        <div className="space-y-2.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.findSection}</div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={BUTTON_SECONDARY}
              data-hide-private-find=""
              disabled={busy !== null || !preview}
              onClick={() => void handleFind()}
              ref={findButtonRef}
              type="button"
            >
              <Search className="h-3.5 w-3.5" />
              {busy?.kind === 'find' ? COPY.findingButton : COPY.findButton}
            </button>
            {suggestedCount > 0 ? (
              <button
                className={BUTTON_SECONDARY}
                data-hide-private-hide-all=""
                disabled={busy !== null}
                onClick={handleHideAll}
                type="button"
              >
                {COPY.hideAllButton}
              </button>
            ) : null}
          </div>
          {findSummary ? (
            <p className="text-[12px] leading-4 text-secondary" data-hide-private-find-summary="">
              {findSummary.faces + findSummary.plates + findSummary.lines > 0
                ? `${COPY.foundCounts(findSummary.faces, findSummary.plates, findSummary.lines)}${findSummary.faceUnavailable ? ` ${COPY.faceFinderUnavailablePartial}` : ''}`
                : findSummary.faceUnavailable
                  ? COPY.faceFinderUnavailable
                  : COPY.nothingFound}
            </p>
          ) : null}
          <p className="text-[12px] leading-4 text-primary" data-hide-private-disclaimer="">
            {COPY.checkYourself}
          </p>
        </div>

        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.styleSection}</div>
          <ToggleGroup
            coarse="floor"
            items={STYLE_ITEMS}
            label={COPY.styleSection}
            onValueChange={(value) => {
              if (value === 'blocks' || value === 'blur' || value === 'solid') setStyle(value);
            }}
            value={style}
          />
        </div>

        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.projectSection}</div>
          <p className="text-[12px] leading-4 text-secondary">
            {COPY.projectBelowNote}
          </p>
          <Switch
            checked={removeFromProject}
            data-hide-private-remove-project=""
            disabled={busy !== null}
            label={COPY.removeFromProjectLabel}
            onChange={(event) => setRemoveFromProject(event.target.checked)}
          />
        </div>

        <p className="mt-auto text-[11px] leading-4 text-muted">
          {COPY.privacyFooter}
        </p>
      </div>
    </div>
  );
}

/** Edit ▸ Hide Private Details… dialog host. */
export function HidePrivateDetailsDialog({
  onOpenChange,
  open,
}: {
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) {
  const visit = useDialogVisit(open);
  const findButtonRef = useRef<HTMLButtonElement>(null);
  const [subtitle, setSubtitle] = useState<string>('');
  const [inFlight, setInFlight] = useState(false);
  const [footer, setFooter] = useState<React.ReactNode>(null);

  return (
    <Dialog
      dismissable={!inFlight}
      escapeDismissable={!inFlight}
      footer={footer}
      icon={EyeOff}
      initialFocusRef={findButtonRef as RefObject<HTMLElement>}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_XL}
      title={COPY.title}
      tone="tool"
    >
      {open ? (
        <HidePrivateBody
          findButtonRef={findButtonRef}
          key={visit}
          onCancel={() => onOpenChange(false)}
          onDone={() => onOpenChange(false)}
          onInFlightChange={setInFlight}
          onSubtitle={setSubtitle}
          registerFooter={setFooter}
        />
      ) : null}
    </Dialog>
  );
}
