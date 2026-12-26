import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { ScreenshotLayout } from '@/lib/screenshot/screenshotPlan';
import {
  findFeltUiBox,
  snapDragRectToUiBoxes,
  snapPointToBoxEdge,
  type NormalizedUiBox,
  type SnapGuide,
} from '@/lib/screenshot/screenshotSnap';
import type {
  ArrowAnnotation,
  HideAnnotation,
  HighlightAnnotation,
  MagnifyAnnotation,
  ScreenshotAnnotation,
  ScreenshotExplainTool,
  ScreenshotHideStyle,
  StepAnnotation,
} from '@/lib/screenshot/screenshotTypes';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { isOverCanvas, isPhotoSheetBackdrop } from '@/ui/dialogs/photoSheet';

interface ScreenshotCanvasOverlayProps {
  readonly layout: ScreenshotLayout;
  readonly sourceDocSize: { readonly width: number; readonly height: number };
  readonly uiBoxes: readonly NormalizedUiBox[];
  readonly activeTool: ScreenshotExplainTool;
  readonly accentColor: string;
  readonly hideStyle: ScreenshotHideStyle;
  readonly magnifyZoom: number;
  readonly annotations: readonly ScreenshotAnnotation[];
  readonly selectedId: string | null;
  readonly disabled: boolean;
  readonly onSelect: (id: string | null) => void;
  readonly onCancelTool: () => void;
  readonly onAddAnnotation: (annotation: ScreenshotAnnotation) => void;
  readonly onUpdateAnnotation: (id: string, next: ScreenshotAnnotation) => void;
  readonly onDeleteAnnotation: (id: string) => void;
}

interface ScreenViewport {
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}

interface DragRubberBand {
  readonly kind: 'arrow' | 'highlight' | 'magnify' | 'hide';
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

const workspaceBox = (): DOMRect | undefined => globalThis.document.getElementById('canvas-workspace')?.getBoundingClientRect();

/** Mirrors `CanvasView.tsx`'s exact previewViewport math for dimension-changed transient previews. */
function computePreviewViewport(
  sourceSize: { readonly width: number; readonly height: number },
  previewSize: { readonly width: number; readonly height: number },
): ScreenViewport {
  const { canvasSize, viewport } = useEditorStore.getState();
  const changed = previewSize.width !== sourceSize.width || previewSize.height !== sourceSize.height;
  if (!changed) return viewport;
  const fitZoom = Math.min(
    viewport.zoom,
    Math.max(0.05, (canvasSize.width - 48) / Math.max(1, previewSize.width)),
    Math.max(0.05, (canvasSize.height - 48) / Math.max(1, previewSize.height)),
  );
  return {
    zoom: fitZoom,
    panX: viewport.panX + (sourceSize.width * viewport.zoom - previewSize.width * fitZoom) / 2,
    panY: viewport.panY + (sourceSize.height * viewport.zoom - previewSize.height * fitZoom) / 2,
  };
}

function nextStepNumber(annotations: readonly ScreenshotAnnotation[]): number {
  const used = new Set(
    annotations.filter((a): a is StepAnnotation => a.kind === 'step').map((a) => a.number),
  );
  let n = 1;
  while (used.has(n)) n += 1;
  return n;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

type ShotHandleKind = 'body' | 'from' | 'to' | 'target' | 'loupe' | 'se';

/**
 * Only Select (`move`) lets body/loupe hits start a move drag; creation tools stay free to place
 * overlapping callouts anywhere on top of existing Highlights, Hides, or Magnify circles,
 * while still allowing fine endpoint/corner adjustments on the currently selected callout of the same tool.
 */
function canEditShotHandle(
  activeTool: ScreenshotExplainTool,
  selectedId: string | null,
  ann: ScreenshotAnnotation,
  handle: ShotHandleKind,
): boolean {
  if (activeTool === 'move') return true;
  if (ann.id !== selectedId || ann.kind !== activeTool) return false;
  return handle === 'from' || handle === 'to' || handle === 'se';
}
function defaultLoupePlace(u: number, v: number): { readonly loupeX: number; readonly loupeY: number } {
  const dx = u > 0.55 ? -0.24 : 0.24;
  const dy = v > 0.55 ? -0.22 : 0.22;
  return {
    loupeX: Math.max(-0.08, Math.min(1.08, u + dx)),
    loupeY: Math.max(-0.08, Math.min(1.08, v + dy)),
  };
}

/**
 * Interactive canvas overlay for Screenshot Explain tools (Step, Arrow, Highlight, Magnify, Hide).
 * Feels for detected button/field/text edges near the pointer and renders crisp monochrome/coral
 * snap feedback and draggable handles aligned to the WebGL2 preview viewport.
 */
export function ScreenshotCanvasOverlay(props: ScreenshotCanvasOverlayProps) {
  const { activeTool, annotations, disabled, layout, selectedId, sourceDocSize } = props;
  const viewport = useEditorStore((state) => state.viewport);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const [box, setBox] = useState(workspaceBox);
  const [feltBox, setFeltBox] = useState<NormalizedUiBox | null>(null);
  const [guides, setGuides] = useState<readonly SnapGuide[]>([]);
  const [rubberBand, setRubberBand] = useState<DragRubberBand | null>(null);
  const live = useRef(props);
  useLayoutEffect(() => { live.current = props; });

  useEffect(() => {
    const update = () => setBox(workspaceBox());
    update();
    const workspace = globalThis.document.getElementById('canvas-workspace');
    const observer = workspace && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (workspace) observer?.observe(workspace);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  // Coordinate helpers reading live refs so pointer listeners stay stable.
  const screenToUv = (clientX: number, clientY: number): { u: number; v: number } | null => {
    const rect = workspaceBox();
    if (!rect) return null;
    const pv = computePreviewViewport(
      live.current.sourceDocSize,
      { width: live.current.layout.canvasWidth, height: live.current.layout.canvasHeight },
    );
    const docX = (clientX - rect.left - pv.panX) / pv.zoom;
    const docY = (clientY - rect.top - pv.panY) / pv.zoom;
    const { screenRect } = live.current.layout;
    return {
      u: (docX - screenRect.x) / Math.max(1, screenRect.w),
      v: (docY - screenRect.y) / Math.max(1, screenRect.h),
    };
  };

  const snapReach = (): { reachU: number; reachV: number } => {
    const pv = computePreviewViewport(
      live.current.sourceDocSize,
      { width: live.current.layout.canvasWidth, height: live.current.layout.canvasHeight },
    );
    const screenPx = 14;
    return {
      reachU: screenPx / Math.max(1, live.current.layout.screenRect.w * pv.zoom),
      reachV: screenPx / Math.max(1, live.current.layout.screenRect.h * pv.zoom),
    };
  };

  useEffect(() => {
    type ActiveDrag =
      | {
        readonly mode: 'create';
        readonly tool: Exclude<ScreenshotExplainTool, 'move' | 'step'>;
        readonly startU: number;
        readonly startV: number;
        readonly startClientX: number;
        readonly startClientY: number;
        readonly startFelt: NormalizedUiBox | null;
        readonly pointerId: number;
      }
      | {
        readonly mode: 'edit-handle';
        readonly annotationId: string;
        readonly handle: 'body' | 'from' | 'to' | 'target' | 'loupe' | 'se';
        readonly origin: ScreenshotAnnotation;
        readonly startU: number;
        readonly startV: number;
        readonly pointerId: number;
      };

    let drag: ActiveDrag | null = null;

    const onHandle = (target: EventTarget | null): HTMLElement | null =>
      target instanceof Element ? (target.closest('[data-shot-handle]') as HTMLElement | null) : null;
    const onCanvas = (event: MouseEvent) => isPhotoSheetBackdrop(event.target) && isOverCanvas(event.clientX, event.clientY);

    const onPointerMove = (event: PointerEvent) => {
      if (live.current.disabled) return;
      const uv = screenToUv(event.clientX, event.clientY);
      if (!uv) return;
      const { reachU, reachV } = snapReach();
      const bypassSnap = event.altKey;

      if (!drag) {
        if (live.current.activeTool !== 'move' && !bypassSnap && uv.u >= -0.05 && uv.u <= 1.05 && uv.v >= -0.05 && uv.v <= 1.05) {
          setFeltBox(findFeltUiBox(uv.u, uv.v, live.current.uiBoxes, reachU, reachV));
        } else {
          setFeltBox(null);
        }
        return;
      }

      if (event.pointerId !== drag.pointerId) return;
      event.preventDefault();

      if (drag.mode === 'create') {
        if (drag.tool === 'arrow') {
          let toU = uv.u;
          let toV = uv.v;
          if (!bypassSnap) {
            const boxNear = findFeltUiBox(uv.u, uv.v, live.current.uiBoxes, reachU, reachV);
            setFeltBox(boxNear);
            if (boxNear) {
              const snapped = snapPointToBoxEdge(uv.u, uv.v, boxNear, reachU, reachV);
              toU = snapped.u;
              toV = snapped.v;
            }
          }
          setRubberBand({ kind: 'arrow', x1: drag.startU, y1: drag.startV, x2: toU, y2: toV });
          return;
        }
        if (drag.tool === 'magnify') {
          setRubberBand({ kind: 'magnify', x1: drag.startU, y1: drag.startV, x2: uv.u, y2: uv.v });
          return;
        }
        // Highlight or Hide rectangle drag with magnetic edge snapping.
        const raw = {
          x: clamp01(Math.min(drag.startU, uv.u)),
          y: clamp01(Math.min(drag.startV, uv.v)),
          w: Math.abs(clamp01(uv.u) - clamp01(drag.startU)),
          h: Math.abs(clamp01(uv.v) - clamp01(drag.startV)),
        };
        if (!bypassSnap && raw.w > 0.006 && raw.h > 0.006) {
          const snapped = snapDragRectToUiBoxes(raw, live.current.uiBoxes, reachU, reachV);
          setGuides(snapped.guides);
          setRubberBand({
            kind: drag.tool,
            x1: snapped.rect.x,
            y1: snapped.rect.y,
            x2: snapped.rect.x + snapped.rect.w,
            y2: snapped.rect.y + snapped.rect.h,
          });
        } else {
          setGuides([]);
          setRubberBand({ kind: drag.tool, x1: raw.x, y1: raw.y, x2: raw.x + raw.w, y2: raw.y + raw.h });
        }
        return;
      }

      // Moving or adjusting an existing annotation handle.
      const du = uv.u - drag.startU;
      const dv = uv.v - drag.startV;
      const orig = drag.origin;
      if (orig.kind === 'step') {
        live.current.onUpdateAnnotation(orig.id, { ...orig, x: clamp01(orig.x + du), y: clamp01(orig.y + dv) });
      } else if (orig.kind === 'arrow') {
        if (drag.handle === 'from') {
          live.current.onUpdateAnnotation(orig.id, { ...orig, fromX: orig.fromX + du, fromY: orig.fromY + dv });
        } else if (drag.handle === 'to') {
          let toX = orig.toX + du;
          let toY = orig.toY + dv;
          if (!bypassSnap) {
            const boxNear = findFeltUiBox(toX, toY, live.current.uiBoxes, reachU, reachV);
            setFeltBox(boxNear);
            if (boxNear) {
              const s = snapPointToBoxEdge(toX, toY, boxNear, reachU, reachV);
              toX = s.u;
              toY = s.v;
            }
          }
          live.current.onUpdateAnnotation(orig.id, { ...orig, toX, toY });
        } else {
          live.current.onUpdateAnnotation(orig.id, {
            ...orig,
            fromX: orig.fromX + du,
            fromY: orig.fromY + dv,
            toX: orig.toX + du,
            toY: orig.toY + dv,
          });
        }
      } else if (orig.kind === 'magnify') {
        if (drag.handle === 'target') {
          live.current.onUpdateAnnotation(orig.id, { ...orig, targetX: clamp01(orig.targetX + du), targetY: clamp01(orig.targetY + dv) });
        } else {
          live.current.onUpdateAnnotation(orig.id, {
            ...orig,
            loupeX: Math.max(-0.2, Math.min(1.2, orig.loupeX + du)),
            loupeY: Math.max(-0.2, Math.min(1.2, orig.loupeY + dv)),
          });
        }
      } else if (orig.kind === 'highlight' || orig.kind === 'hide') {
        if (drag.handle === 'se') {
          const nw = Math.max(0.015, Math.min(1 - orig.x, orig.w + du));
          const nh = Math.max(0.012, Math.min(1 - orig.y, orig.h + dv));
          live.current.onUpdateAnnotation(orig.id, { ...orig, w: nw, h: nh });
        } else {
          const nx = Math.max(0, Math.min(1 - orig.w, orig.x + du));
          const ny = Math.max(0, Math.min(1 - orig.h, orig.y + dv));
          live.current.onUpdateAnnotation(orig.id, { ...orig, x: nx, y: ny });
        }
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (live.current.disabled || event.button !== 0 || !event.isPrimary) return;
      const handleEl = onHandle(event.target);
      if (handleEl) {
        const annId = handleEl.dataset.shotId;
        const handle = (handleEl.dataset.shotHandle ?? 'body') as ShotHandleKind;
        const origin = live.current.annotations.find((a) => a.id === annId);
        if (origin && canEditShotHandle(live.current.activeTool, live.current.selectedId, origin, handle)) {
          const uv = screenToUv(event.clientX, event.clientY);
          if (uv) {
            event.preventDefault();
            event.stopPropagation();
            live.current.onSelect(origin.id);
            drag = { mode: 'edit-handle', annotationId: origin.id, handle, origin, startU: uv.u, startV: uv.v, pointerId: event.pointerId };
            return;
          }
        }
      }

      if (!onCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const uv = screenToUv(event.clientX, event.clientY);
      if (!uv) return;

      const tool = live.current.activeTool;
      if (tool === 'move') {
        live.current.onSelect(null);
        return;
      }

      const { reachU, reachV } = snapReach();
      const bypassSnap = event.altKey;
      const felt = !bypassSnap ? findFeltUiBox(uv.u, uv.v, live.current.uiBoxes, reachU, reachV) : null;

      if (tool === 'step') {
        let sx = clamp01(uv.u);
        let sy = clamp01(uv.v);
        if (felt) {
          // Gently snap to the nearest corner/edge midpoint when close; never hijack a deliberate click inside a large card.
          const snapped = snapPointToBoxEdge(uv.u, uv.v, felt, reachU, reachV);
          if (snapped.snapped) {
            sx = clamp01(snapped.u);
            sy = clamp01(snapped.v);
          }
        }
        const step: StepAnnotation = {
          id: createId('step'),
          kind: 'step',
          number: nextStepNumber(live.current.annotations),
          x: sx,
          y: sy,
          color: live.current.accentColor,
        };
        live.current.onAddAnnotation(step);
        live.current.onSelect(step.id);
        return;
      }

      drag = {
        mode: 'create',
        tool,
        startU: uv.u,
        startV: uv.v,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startFelt: felt,
        pointerId: event.pointerId,
      };
    };

    const finishDrag = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const ended = drag;
      drag = null;
      setRubberBand(null);
      setGuides([]);
      setFeltBox(null);

      if (ended.mode !== 'create') return;
      const uv = screenToUv(event.clientX, event.clientY);
      if (!uv) return;
      const movedPx = Math.hypot(event.clientX - ended.startClientX, event.clientY - ended.startClientY);
      const { reachU, reachV } = snapReach();

      if (ended.tool === 'arrow') {
        if (movedPx < 8) {
          // Short click on a felt button creates a clean short arrow pointing right at it.
          const target = ended.startFelt
            ? { u: ended.startFelt.x, v: ended.startFelt.y + ended.startFelt.h / 2 }
            : { u: clamp01(ended.startU), v: clamp01(ended.startV) };
          const arrow: ArrowAnnotation = {
            id: createId('arrow'),
            kind: 'arrow',
            fromX: target.u > 0.25 ? target.u - 0.12 : target.u + 0.12,
            fromY: target.v > 0.25 ? target.v - 0.1 : target.v + 0.1,
            toX: target.u,
            toY: target.v,
            color: live.current.accentColor,
          };
          live.current.onAddAnnotation(arrow);
          live.current.onSelect(arrow.id);
          return;
        }
        let toX = uv.u;
        let toY = uv.v;
        if (!event.altKey) {
          const boxNear = findFeltUiBox(uv.u, uv.v, live.current.uiBoxes, reachU, reachV);
          if (boxNear) {
            const s = snapPointToBoxEdge(uv.u, uv.v, boxNear, reachU, reachV);
            toX = s.u;
            toY = s.v;
          }
        }
        const arrow: ArrowAnnotation = {
          id: createId('arrow'),
          kind: 'arrow',
          fromX: ended.startU,
          fromY: ended.startV,
          toX,
          toY,
          color: live.current.accentColor,
        };
        live.current.onAddAnnotation(arrow);
        live.current.onSelect(arrow.id);
        return;
      }

      if (ended.tool === 'magnify') {
        const targetX = ended.startFelt ? clamp01(ended.startFelt.x + ended.startFelt.w / 2) : clamp01(ended.startU);
        const targetY = ended.startFelt ? clamp01(ended.startFelt.y + ended.startFelt.h / 2) : clamp01(ended.startV);
        const loupe = movedPx >= 14
          ? { loupeX: Math.max(-0.15, Math.min(1.15, uv.u)), loupeY: Math.max(-0.15, Math.min(1.15, uv.v)) }
          : defaultLoupePlace(targetX, targetY);
        const radius = ended.startFelt
          ? Math.max(0.045, Math.min(0.12, Math.max(ended.startFelt.w, ended.startFelt.h) * 0.55))
          : 0.065;
        const mag: MagnifyAnnotation = {
          id: createId('mag'),
          kind: 'magnify',
          targetX,
          targetY,
          loupeX: loupe.loupeX,
          loupeY: loupe.loupeY,
          radius,
          zoom: live.current.magnifyZoom,
        };
        live.current.onAddAnnotation(mag);
        live.current.onSelect(mag.id);
        return;
      }

      // Highlight or Hide: single click on a felt button/field wraps it cleanly; drag uses snapped rect.
      let rect: { x: number; y: number; w: number; h: number };
      if (movedPx < 8 && ended.startFelt) {
        rect = { x: ended.startFelt.x, y: ended.startFelt.y, w: ended.startFelt.w, h: ended.startFelt.h };
      } else if (movedPx < 8) {
        rect = {
          x: clamp01(ended.startU - 0.06),
          y: clamp01(ended.startV - 0.025),
          w: Math.min(0.14, 1 - clamp01(ended.startU - 0.06)),
          h: Math.min(0.055, 1 - clamp01(ended.startV - 0.025)),
        };
      } else {
        const raw = {
          x: clamp01(Math.min(ended.startU, uv.u)),
          y: clamp01(Math.min(ended.startV, uv.v)),
          w: Math.max(0.015, Math.abs(clamp01(uv.u) - clamp01(ended.startU))),
          h: Math.max(0.012, Math.abs(clamp01(uv.v) - clamp01(ended.startV))),
        };
        rect = event.altKey ? raw : snapDragRectToUiBoxes(raw, live.current.uiBoxes, reachU, reachV).rect;
      }

      if (ended.tool === 'highlight') {
        const hl: HighlightAnnotation = {
          id: createId('hl'),
          kind: 'highlight',
          ...rect,
          color: live.current.accentColor,
        };
        live.current.onAddAnnotation(hl);
        live.current.onSelect(hl.id);
      } else {
        const hide: HideAnnotation = {
          id: createId('hide'),
          kind: 'hide',
          ...rect,
          style: live.current.hideStyle,
          color: live.current.layout.chromeTone === 'dark' ? '#141416' : '#1c1c1e',
        };
        live.current.onAddAnnotation(hide);
        live.current.onSelect(hide.id);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === 'Escape') {
        if (drag) {
          event.preventDefault();
          event.stopImmediatePropagation();
          drag = null;
          setRubberBand(null);
          setGuides([]);
          return;
        }
        if (live.current.activeTool !== 'move') {
          event.preventDefault();
          event.stopImmediatePropagation();
          live.current.onCancelTool();
          return;
        }
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && live.current.selectedId) {
        event.preventDefault();
        event.stopImmediatePropagation();
        live.current.onDeleteAnnotation(live.current.selectedId);
      }
    };

    const onWheel = (event: WheelEvent) => {
      if ((event.target instanceof Element && event.target.closest('[role="dialog"]')) || !isOverCanvas(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };

    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', finishDrag, true);
    window.addEventListener('pointercancel', finishDrag, true);
    const stopKey = addCanvasKeyListener(window, 'keydown', onKeyDown, { capture: true });
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', finishDrag, true);
      window.removeEventListener('pointercancel', finishDrag, true);
      stopKey();
      window.removeEventListener('wheel', onWheel, true);
    };
  }, []);

  if (!box || box.width <= 0 || box.height <= 0 || canvasSize.width <= 0) return null;
  const pv = computePreviewViewport(sourceDocSize, { width: layout.canvasWidth, height: layout.canvasHeight });
  const { screenRect } = layout;

  // Map normalized screenshot coordinates (0..1) into overlay pixels inside `#canvas-workspace`.
  const sx = (u: number) => (screenRect.x + u * screenRect.w) * pv.zoom + pv.panX;
  const sy = (v: number) => (screenRect.y + v * screenRect.h) * pv.zoom + pv.panY;
  const sw = (w: number) => w * screenRect.w * pv.zoom;
  const sh = (h: number) => h * screenRect.h * pv.zoom;
  const shortPx = Math.min(screenRect.w, screenRect.h) * pv.zoom;

  const cursorClass = activeTool === 'move' ? 'cursor-default' : 'cursor-crosshair';

  return createPortal(
    <div
      aria-hidden="true"
      /* z-[49] sits above the transparent photo-sheet backdrop (z-[48]) so handles receive clicks,
         and below Dialog content and Radix Tooltips (both z-dialog = 50). */
      className={`pointer-events-none fixed z-[49] overflow-hidden ${cursorClass}`}
      data-screenshot-overlay="true"
      data-screenshot-screen-rect={`${Math.round(box.left + sx(0))},${Math.round(box.top + sy(0))},${Math.round(sw(1))},${Math.round(sh(1))}`}
      data-viewport-zoom={viewport.zoom}
      style={{ height: box.height, left: box.left, top: box.top, width: box.width }}
    >
      <svg className="absolute inset-0 h-full w-full" fill="none">
        {/* Felt UI element magnetic outline */}
        {feltBox && !disabled ? (
          <g data-screenshot-snap-box={feltBox.kind}>
            <rect
              height={Math.max(4, sh(feltBox.h))}
              rx={4}
              stroke="var(--canvas-ink-casing)"
              strokeWidth={3}
              width={Math.max(4, sw(feltBox.w))}
              x={sx(feltBox.x)}
              y={sy(feltBox.y)}
            />
            <rect
              height={Math.max(4, sh(feltBox.h))}
              rx={4}
              stroke="var(--door)"
              strokeDasharray="4 3"
              strokeWidth={1.5}
              width={Math.max(4, sw(feltBox.w))}
              x={sx(feltBox.x)}
              y={sy(feltBox.y)}
            />
          </g>
        ) : null}

        {/* Magnetic edge snap guides while dragging */}
        {guides.map((guide, i) => (
          guide.axis === 'x' ? (
            <line
              key={`gx-${i}`}
              stroke="var(--door)"
              strokeDasharray="3 3"
              strokeWidth={1}
              x1={sx(guide.value)}
              x2={sx(guide.value)}
              y1={sy(0)}
              y2={sy(1)}
            />
          ) : (
            <line
              key={`gy-${i}`}
              stroke="var(--door)"
              strokeDasharray="3 3"
              strokeWidth={1}
              x1={sx(0)}
              x2={sx(1)}
              y1={sy(guide.value)}
              y2={sy(guide.value)}
            />
          )
        ))}

        {/* Live rubber band while dragging a new annotation */}
        {rubberBand ? (
          rubberBand.kind === 'arrow' || rubberBand.kind === 'magnify' ? (
            <g>
              <line
                stroke="var(--canvas-ink-casing)"
                strokeWidth={4}
                x1={sx(rubberBand.x1)}
                x2={sx(rubberBand.x2)}
                y1={sy(rubberBand.y1)}
                y2={sy(rubberBand.y2)}
              />
              <line
                stroke="var(--door)"
                strokeDasharray="5 3"
                strokeWidth={2}
                x1={sx(rubberBand.x1)}
                x2={sx(rubberBand.x2)}
                y1={sy(rubberBand.y1)}
                y2={sy(rubberBand.y2)}
              />
            </g>
          ) : (
            <g>
              <rect
                height={Math.max(2, Math.abs(sy(rubberBand.y2) - sy(rubberBand.y1)))}
                rx={4}
                stroke="var(--canvas-ink-casing)"
                strokeWidth={3}
                width={Math.max(2, Math.abs(sx(rubberBand.x2) - sx(rubberBand.x1)))}
                x={Math.min(sx(rubberBand.x1), sx(rubberBand.x2))}
                y={Math.min(sy(rubberBand.y1), sy(rubberBand.y2))}
              />
              <rect
                height={Math.max(2, Math.abs(sy(rubberBand.y2) - sy(rubberBand.y1)))}
                rx={4}
                stroke="var(--canvas-ink)"
                strokeWidth={1.5}
                width={Math.max(2, Math.abs(sx(rubberBand.x2) - sx(rubberBand.x1)))}
                x={Math.min(sx(rubberBand.x1), sx(rubberBand.x2))}
                y={Math.min(sy(rubberBand.y1), sy(rubberBand.y2))}
              />
            </g>
          )
        ) : null}
      </svg>

      {/* Interactive handles for existing annotations */}
      {!disabled && annotations.map((ann) => {
        const isSel = ann.id === selectedId;
        const bodyInteractive = canEditShotHandle(activeTool, selectedId, ann, 'body');
        if (ann.kind === 'step') {
          return (
            <div
              className={`${bodyInteractive ? 'pointer-events-auto cursor-grab' : 'pointer-events-none'} absolute h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full`}
              data-shot-handle="body"
              data-shot-id={ann.id}
              key={ann.id}
              style={{
                left: sx(ann.x),
                top: sy(ann.y),
                boxShadow: isSel ? '0 0 0 2px var(--canvas-ink), 0 0 0 3.5px var(--door)' : undefined,
              }}
            />
          );
        }
        if (ann.kind === 'arrow') {
          const endInteractive = canEditShotHandle(activeTool, selectedId, ann, 'from');
          const endClass = endInteractive ? 'pointer-events-auto cursor-grab' : 'pointer-events-none';
          const handleLook = isSel
            ? 'h-2.5 w-2.5 rounded-full border border-hairline bg-elevated'
            : 'h-5 w-5 rounded-full bg-transparent';
          return (
            <div key={ann.id}>
              <div
                className={`${endClass} absolute -translate-x-1/2 -translate-y-1/2 ${handleLook}`}
                data-shot-handle="from"
                data-shot-id={ann.id}
                style={{
                  left: sx(ann.fromX),
                  top: sy(ann.fromY),
                  boxShadow: isSel ? '0 0 0 1.5px var(--door)' : undefined,
                }}
              />
              <div
                className={`${endClass} absolute -translate-x-1/2 -translate-y-1/2 ${handleLook}`}
                data-shot-handle="to"
                data-shot-id={ann.id}
                style={{
                  left: sx(ann.toX),
                  top: sy(ann.toY),
                  boxShadow: isSel ? '0 0 0 1.5px var(--door)' : undefined,
                }}
              />
            </div>
          );
        }
        if (ann.kind === 'magnify') {
          const targetInteractive = canEditShotHandle(activeTool, selectedId, ann, 'target');
          const loupeInteractive = canEditShotHandle(activeTool, selectedId, ann, 'loupe');
          const targetD = Math.max(20, shortPx * ann.radius * 2);
          const loupeD = Math.max(44, targetD * ann.zoom);
          return (
            <div key={ann.id}>
              <div
                className={`${targetInteractive ? 'pointer-events-auto cursor-grab' : 'pointer-events-none'} absolute -translate-x-1/2 -translate-y-1/2 rounded-full`}
                data-shot-handle="target"
                data-shot-id={ann.id}
                style={{
                  left: sx(ann.targetX),
                  top: sy(ann.targetY),
                  width: targetD,
                  height: targetD,
                  boxShadow: isSel ? '0 0 0 2px var(--door)' : undefined,
                }}
              />
              <div
                className={`${loupeInteractive ? 'pointer-events-auto cursor-grab' : 'pointer-events-none'} absolute -translate-x-1/2 -translate-y-1/2 rounded-full`}
                data-shot-handle="loupe"
                data-shot-id={ann.id}
                style={{
                  left: sx(ann.loupeX),
                  top: sy(ann.loupeY),
                  width: loupeD,
                  height: loupeD,
                  boxShadow: isSel ? '0 0 0 2px var(--door)' : undefined,
                }}
              />
            </div>
          );
        }
        const seInteractive = canEditShotHandle(activeTool, selectedId, ann, 'se');
        return (
          <div key={ann.id}>
            <div
              className={`${bodyInteractive ? 'pointer-events-auto cursor-move' : 'pointer-events-none'} absolute rounded`}
              data-shot-handle="body"
              data-shot-id={ann.id}
              style={{
                left: sx(ann.x),
                top: sy(ann.y),
                width: Math.max(12, sw(ann.w)),
                height: Math.max(12, sh(ann.h)),
                boxShadow: isSel ? '0 0 0 2px var(--door)' : undefined,
              }}
            />
            {isSel ? (
              <div
                className={`${seInteractive ? 'pointer-events-auto cursor-nwse-resize' : 'pointer-events-none'} absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-hairline bg-elevated`}
                data-shot-handle="se"
                data-shot-id={ann.id}
                style={{
                  left: sx(ann.x + ann.w),
                  top: sy(ann.y + ann.h),
                  boxShadow: '0 0 0 1.5px var(--door)',
                }}
              />
            ) : null}
          </div>
        );
      })}
    </div>,
    globalThis.document.body,
  );
}
