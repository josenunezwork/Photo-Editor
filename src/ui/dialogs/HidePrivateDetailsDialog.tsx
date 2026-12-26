/**
 * Edit ▸ Hide Private Details: click a thing or drag a box to hide it, or let it find faces, number plates and writing.
 * The lines around them show in this window only. Keep hides everything in one step of Undo.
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
import { askForModel, useAsksForModel, type ModelQuestion } from '@/lib/shell/modelQuestion';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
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

/** Large enough to look for small print, and to see it, in a photo of 24 megapixels. */
const PREVIEW_MAX_EDGE = 3200;
const PROGRESS_DELAY_MS = 1000;
const DRAG_THRESHOLD_PX = 6;
const ZOOM_MIN_PREVIEW_W = 580;
const ZOOM_MIN_PREVIEW_H = 440;

type ZoomMode = 'fit' | 'actual';

interface BusyProgress {
  readonly kind: 'find' | 'keep';
  readonly fraction: number;
  readonly showBar: boolean;
}

interface FindSummary {
  readonly faces: number;
  readonly plates: number;
  readonly lines: number;
  readonly faceUnavailable?: boolean;
}

/** The person wants no object finder: clicks go by what is round them until the app is opened again. */
let finderDeclined = false;
/** Remembered choices for this session so hiding details on the next photo starts the same way. */
let lastHideStyle: HidePrivateStyle = 'blocks';
let lastKeepBelow = false;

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

const contoursToPathD = (contours: HidePrivateContours): string => (
  contours.map((loop) => `M${loop.map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`).join('')
);

const boxPath = ({ x, y, w, h }: HidePrivateRect): string => `M${x.toString()} ${y.toString()}h${w.toString()}v${h.toString()}h${(-w).toString()}Z`;
const ringPath = (x: number, y: number, r: number): string => (
  `M${(x - r).toString()} ${y.toString()}a${r.toString()} ${r.toString()} 0 1 0 ${(2 * r).toString()} 0a${r.toString()} ${r.toString()} 0 1 0 ${(-2 * r).toString()} 0Z`
);
const regionPath = ({ contours, rect }: HidePrivateRegion): string => (contours && contours.length > 0 ? contoursToPathD(contours) : boxPath(rect));

/** White on a fine dark line, so it shows on any photo. Dashed: only suggested. */
function PhotoLine({ d, dashed = false }: { readonly d: string; readonly dashed?: boolean }) {
  return (
    <>
      <path d={d} fill="none" stroke="rgba(14, 14, 16, 0.72)" strokeLinejoin="round" strokeWidth={3} vectorEffect="non-scaling-stroke" />
      <path d={d} fill="none" stroke="#ffffff" strokeDasharray={dashed ? '5 4' : undefined} strokeLinejoin="round" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </>
  );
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

export interface HidePrivateDetailsDialogProps {
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}

export function HidePrivateDetailsDialog(props: HidePrivateDetailsDialogProps) {
  return <HidePrivateDetailsWindow key={useDialogVisit(props.open)} {...props} />;
}

function HidePrivateDetailsWindow({ onOpenChange, open }: HidePrivateDetailsDialogProps) {
  const actions = useCanvasActions();
  const doc = useEditorStore((state) => state.document);
  const resourceBridge = useEditorStore((state) => state.resourceBridge);

  const [preview, setPreview] = useState<RgbaImageBuffer | null>(null);
  const [regions, setRegions] = useState<readonly HidePrivateRegion[]>([]);
  const [style, setStyle] = useState<HidePrivateStyle>(() => lastHideStyle);
  const [keepBelow, setKeepBelow] = useState(() => lastKeepBelow);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [busy, setBusy] = useState<BusyProgress | null>(null);
  const [pickingPoint, setPickingPoint] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [nothingThere, setNothingThere] = useState(false);
  // The canvas asks the same question while this window is shut.
  const asking = useAsksForModel() && open;
  const [dragRect, setDragRect] = useState<HidePrivateRect | null>(null);
  const [findSummary, setFindSummary] = useState<FindSummary | null>(null);
  const [hoverStatus, setHoverStatus] = useState<'hidden' | 'suggested' | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const findButtonRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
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

  /** Ends the look round a click, and the question about the object finder with it. */
  const stopLooking = useCallback(() => {
    clickAbortRef.current?.abort();
    askForModel(null);
    setPickingPoint(null);
    setNothingThere(false);
  }, []);

  // Closing ends whatever still runs.
  useEffect(() => {
    if (!open) return undefined;
    return () => {
      clearProgressTimer();
      activeOpAbortRef.current?.abort();
      stopLooking();
      previewRenderAbortRef.current?.abort();
      workerRef.current?.dispose();
      workerRef.current = null;
    };
  }, [clearProgressTimer, open, stopLooking]);

  // The photo's pixels go once the closing window has faded.
  useEffect(() => {
    if (open) return undefined;
    const faded = window.setTimeout(() => setPreview(null), 400);
    return () => window.clearTimeout(faded);
  }, [open]);

  // Read a bounded preview sample of the current document immediately without blocking the window.
  useEffect(() => {
    if (!open || !doc || !actions) return undefined;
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
  }, [actions, doc, open, resourceBridge]);

  const hiddenRegions = useMemo(() => regions.filter((r) => r.status === 'hidden'), [regions]);
  const suggestedRegions = useMemo(() => regions.filter((r) => r.status === 'suggested'), [regions]);
  const hiddenCount = hiddenRegions.length;
  const suggestedCount = suggestedRegions.length;
  const inFlight = busy !== null || dragRect !== null || pickingPoint !== null || asking;

  const canZoom = Boolean(preview && (preview.width > ZOOM_MIN_PREVIEW_W || preview.height > ZOOM_MIN_PREVIEW_H));
  const zoomItems: ToggleGroupItem[] = useMemo(() => [
    { value: 'fit', label: COPY.fitView },
    { value: 'actual', label: preview && preview.width < docW ? COPY.zoomView : COPY.actualView },
  ], [docW, preview]);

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

  const startBusy = useCallback((kind: BusyProgress['kind']): AbortController => {
    clearProgressTimer();
    activeOpAbortRef.current?.abort();
    const controller = new AbortController();
    activeOpAbortRef.current = controller;
    setBusy({ kind, fraction: 0.05, showBar: false });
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
    stopLooking();
    const controller = startBusy('find');
    try {
      const faceResult = await findFacesOnDevice(preview, docW, docH, controller.signal, (f) => {
        setBusy((cur) => (cur ? { ...cur, fraction: Math.max(0.05, f * 0.65) } : cur));
      });
      if (controller.signal.aborted) return;

      setBusy((cur) => (cur ? { ...cur, fraction: 0.72 } : cur));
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
      if (!isAbortError(error)) setErrorText(COPY.findFailed);
    } finally {
      if (!controller.signal.aborted) stopBusy();
    }
  }, [busy, doc, docH, docW, getWorker, preview, startBusy, stopBusy, stopLooking]);

  const handleHideAll = useCallback(() => {
    setErrorText(null);
    setRegions((prev) => prev.map((item) => (
      item.status === 'suggested'
        ? { ...item, status: 'hidden', seed: freshRedactionSeed() }
        : item
    )));
  }, []);

  const handleClear = useCallback(() => {
    stopLooking();
    setErrorText(null);
    setRegions([]);
    setFindSummary(null);
  }, [stopLooking]);

  const handleKeep = useCallback(async () => {
    if (!doc || !actions || !preview || hiddenCount === 0 || busy) return;
    setErrorText(null);
    stopLooking();
    const controller = startBusy('keep');
    try {
      const committed = await commitHiddenDetailsToDocument({
        doc,
        actions,
        preview,
        regions,
        style,
        clearBelow: !keepBelow,
        worker: getWorker(),
        signal: controller.signal,
        onProgress: (fraction) => {
          setBusy((cur) => (cur ? { ...cur, fraction } : cur));
        },
      });
      if (controller.signal.aborted) return;
      stopBusy();
      if (committed) {
        actions.showToast(COPY.keptToast(hiddenCount), 'success');
        onOpenChange(false);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        stopBusy();
        setErrorText(error instanceof Error && error.message.trim() ? error.message.trim() : COPY.commitFailed);
      }
    }
  }, [actions, busy, doc, getWorker, hiddenCount, keepBelow, onOpenChange, preview, regions, startBusy, stopBusy, stopLooking, style]);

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
      } else if (pickingPoint || asking) {
        stopLooking();
      } else if (busy) {
        cancelActiveOp();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [asking, busy, cancelActiveOp, dragRect, inFlight, pickingPoint, stopLooking]);

  const clientToDoc = useCallback((clientX: number, clientY: number): { readonly x: number; readonly y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(docW, ((clientX - rect.left) / rect.width) * docW));
    const y = Math.max(0, Math.min(docH, ((clientY - rect.top) / rect.height) * docH));
    return { x, y };
  }, [docH, docW]);

  const hideThingAt = useCallback((point: { readonly x: number; readonly y: number }) => {
    const over = stageBoxRef.current;
    if (!actions || !doc || !preview || !over) return;
    stopLooking();
    const { signal } = clickAbortRef.current = new AbortController();
    setPickingPoint(point);
    const ask = (now: Pick<ModelQuestion, 'progress' | 'stage'>) => askForModel({
      ...now, model: 'finder', over,
      onDownload: () => { hideThingAt(point); },
      onStop: () => { finderDeclined = true; hideThingAt(point); },
    });
    const read = (longest: number) => actions.sampleMergedPixels(longest) ?? preview;
    // A finder that is on this device already reports every byte as loaded at once: nothing is downloaded then.
    let downloads = false;
    void pickThingAtClick({
      picture: { id: doc.id, sampleKey, width: docW, height: docH, read, readAsync: (longest) => Promise.resolve(read(longest)), refine: () => Promise.resolve(null) },
      point,
      worker: getWorker(),
      signal,
      guess: finderDeclined,
      onDownload: (progress) => {
        downloads ||= progress.loaded < progress.total;
        if (downloads && !signal.aborted) ask({ stage: 'downloading', progress });
      },
    }).catch(() => ({ finder: 'cannot-run', region: null } as const)).then(({ finder, region }) => {
      if (signal.aborted) return;
      stopLooking();
      if (region) { setErrorText(null); setRegions((now) => [...now, region]); return; }
      setNothingThere(true);
      if (finder !== 'used' && finder !== 'cannot-run' && !finderDeclined) ask({ stage: finder === 'not-here' ? 'ask' : finder });
    });
  }, [actions, doc, docH, docW, getWorker, preview, sampleKey, stopLooking]);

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
          setErrorText(null);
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
      setErrorText(null);
      setRegions((prev) => prev.map((item) => (
        item.id === hitSuggested.id
          ? { ...item, status: 'hidden', seed: freshRedactionSeed() }
          : item
      )));
      return;
    }

    // 3. Anywhere else, what stands there is found and hidden.
    hideThingAt(pt);
  }, [busy, clientToDoc, hideThingAt, preview, regions]);

  const handleStagePointerCancel = useCallback(() => {
    dragStateRef.current = null;
    setDragRect(null);
  }, []);

  const stageCursorClass = hoverStatus === 'hidden' || hoverStatus === 'suggested'
    ? 'cursor-pointer'
    : 'cursor-crosshair';

  const progressBanner = busy?.showBar
    ? {
      label: busy.kind === 'find' ? COPY.finding : COPY.hiding,
      percent: Math.max(4, Math.min(100, Math.round(busy.fraction * 100))),
      onCancel: cancelActiveOp,
    }
    : null;

  const body = (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_272px]">
      {/* Left: frameless toolbar above the rounded photo stage, matching Combine Group Photos and Print */}
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-h-7 items-center justify-between gap-2" data-hide-private-stage-bar="">
          <span className="truncate text-[12px] text-secondary">
            {nothingThere && !asking
              ? COPY.nothingThere
              : hiddenCount > 0
                ? COPY.stageHintHidden
                : suggestedCount > 0
                  ? COPY.stageHintSuggested
                  : COPY.stageHintIdle}
          </span>
          {canZoom ? (
            <ToggleGroup
              items={zoomItems}
              label={COPY.zoomLabel}
              onValueChange={(value) => { if (value === 'fit' || value === 'actual') setZoomMode(value); }}
              value={zoomMode}
            />
          ) : null}
        </div>

        <div className="relative flex h-[clamp(340px,calc(100vh-240px),520px)] w-full flex-col overflow-hidden rounded-floating bg-canvas" ref={stageBoxRef}>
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
                {regions.map((region) => (
                  <g data-hide-private-region={region.id} data-region-kind={region.kind} data-region-status={region.status} key={region.id}>
                    <PhotoLine d={regionPath(region)} dashed={region.status === 'suggested'} />
                  </g>
                ))}
                {dragRect ? <PhotoLine d={boxPath(dragRect)} /> : null}
                {pickingPoint ? <PhotoLine d={ringPath(pickingPoint.x, pickingPoint.y, Math.max(6, Math.min(docW, docH) * 0.012))} /> : null}
              </svg>
            </div>
          ) : (
            <div className="text-[12px] text-on-canvas">{COPY.loadingPhoto}</div>
          )}
        </div>

        {/* How far it is, once it takes longer than a second, with Cancel. */}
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
              {COPY.findButton}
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
              {COPY.found(findSummary.faces, findSummary.plates, findSummary.lines)}
              {findSummary.faceUnavailable ? ` ${COPY.noFaceFinder}` : ''}
              <span className="block text-primary">{COPY.checkYourself}</span>
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.styleSection}</div>
          <ToggleGroup
            coarse="floor"
            items={STYLE_ITEMS}
            label={COPY.styleSection}
            onValueChange={(value) => {
              if (value === 'blocks' || value === 'blur' || value === 'solid') {
                lastHideStyle = value;
                setStyle(value);
              }
            }}
            value={style}
          />
        </div>

        <div className="space-y-2">
          <Switch
            checked={keepBelow}
            data-hide-private-keep-below=""
            disabled={busy !== null}
            label={COPY.keepBelowLabel}
            onChange={(event) => {
              lastKeepBelow = event.target.checked;
              setKeepBelow(event.target.checked);
            }}
          />
          <p className="text-[12px] leading-4 text-secondary">{keepBelow ? COPY.keptBelowNote : COPY.goneNote}</p>
        </div>

        <p className="mt-auto text-[11px] leading-4 text-muted">
          {COPY.privacyFooter}
        </p>
      </div>
    </div>
  );

  // Clear on the far left, Cancel and the one filled Keep on the right.
  const needsSelection = hiddenCount === 0 && busy === null && preview !== null;
  const footer = (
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
          onClick={busy ? cancelActiveOp : () => onOpenChange(false)}
          type="button"
        >
          {COPY.cancel}
        </button>
        <button
          aria-disabled={needsSelection ? 'true' : undefined}
          className={needsSelection ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
          data-dialog-form-submit={needsSelection ? undefined : ''}
          data-hide-private-keep=""
          disabled={busy !== null || !preview}
          onClick={needsSelection
            ? (event) => {
                event.preventDefault();
                setErrorText(suggestedCount > 0 ? COPY.keepSuggestedReason : COPY.keepDisabledReason);
              }
            : () => void handleKeep()}
          title={needsSelection ? (suggestedCount > 0 ? COPY.keepSuggestedReason : COPY.keepDisabledReason) : undefined}
          type="button"
        >
          {COPY.keep}
        </button>
      </div>
    </div>
  );

  return (
    <Dialog
      dismissable={!inFlight}
      escapeDismissable={!inFlight}
      footer={footer}
      icon={EyeOff}
      initialFocusRef={findButtonRef as RefObject<HTMLElement>}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={regions.length > 0 || !doc
        ? COPY.subtitle(hiddenCount, suggestedCount)
        : `${doc.name.replace(/\.[^.]+$/, '') || doc.name} · ${docW.toString()} × ${docH.toString()}`}
      surfaceWidthClass={DIALOG_WIDTH_XL}
      title={COPY.title}
      tone="tool"
    >
      {body}
    </Dialog>
  );
}
