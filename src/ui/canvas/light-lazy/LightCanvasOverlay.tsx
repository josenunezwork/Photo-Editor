import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

import { ADDED_LIGHT_BOUNDS, type AddedLightLamp } from '@/model/AddedLight';
import { useEditorStore } from '@/state/editorStore';
import { isOverCanvas, isPhotoSheetBackdrop } from '@/ui/dialogs/photoSheet';

import { ADD_LIGHT_COPY as COPY } from './addLightCopy';

interface LightCanvasOverlayProps {
  readonly lamps: readonly AddedLightLamp[];
  readonly activeLampId: string;
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly disabled?: boolean;
  readonly onSelectLamp: (id: string) => void;
  readonly onMoveLamp: (id: string, x: number, y: number) => void;
}

interface WorkspaceRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const LAMP_HIT_RADIUS_PX = 20;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function readWorkspaceRect(): WorkspaceRect | null {
  const el = globalThis.document.getElementById('canvas-workspace');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
}

/**
 * Interactive draggable lamp pins over the live photo.
 *
 * Keeps visual chrome quiet: monochrome white/dark rings with the single coral token on the active
 * lamp, no blue, no yellow, and no glow. The soft size-guide ring shows only while a lamp is
 * hovered or dragged so the photo stays unobstructed.
 */
export function LightCanvasOverlay({
  lamps,
  activeLampId,
  documentWidth,
  documentHeight,
  disabled = false,
  onSelectLamp,
  onMoveLamp,
}: LightCanvasOverlayProps) {
  const viewport = useEditorStore((state) => state.viewport);
  const [rect, setRect] = useState<WorkspaceRect | null>(readWorkspaceRect);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const latestRef = useRef({
    lamps,
    activeLampId,
    documentWidth,
    documentHeight,
    disabled,
    viewport,
    onSelectLamp,
    onMoveLamp,
  });
  latestRef.current = {
    lamps,
    activeLampId,
    documentWidth,
    documentHeight,
    disabled,
    viewport,
    onSelectLamp,
    onMoveLamp,
  };

  // Track the canvas workspace box so lamp pins stay locked to the photo across resizes.
  useEffect(() => {
    const update = () => setRect(readWorkspaceRect());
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

  // Capture-phase canvas pointer handling: lets people drag any lamp handle or click-drag directly
  // on the photo without Radix Dialog interpreting the pointerdown as an outside dismissal.
  useEffect(() => {
    let activeDrag: {
      pointerId: number;
      lampId: string;
      grabDx: number;
      grabDy: number;
    } | null = null;

    const toLocal = (clientX: number, clientY: number) => {
      const box = readWorkspaceRect();
      if (!box) return null;
      return { x: clientX - box.left, y: clientY - box.top, box };
    };

    const lampScreenPos = (lamp: AddedLightLamp) => {
      const { documentWidth: dw, documentHeight: dh, viewport: vp } = latestRef.current;
      return {
        x: lamp.x * dw * vp.zoom + vp.panX,
        y: lamp.y * dh * vp.zoom + vp.panY,
      };
    };

    const moveToLocal = (lampId: string, localX: number, localY: number) => {
      const { documentWidth: dw, documentHeight: dh, viewport: vp, onMoveLamp: move } = latestRef.current;
      if (dw <= 0 || dh <= 0 || vp.zoom <= 0) return;
      const docX = (localX - vp.panX) / vp.zoom;
      const docY = (localY - vp.panY) / vp.zoom;
      const nx = clamp(docX / dw, ADDED_LIGHT_BOUNDS.x.min, ADDED_LIGHT_BOUNDS.x.max);
      const ny = clamp(docY / dh, ADDED_LIGHT_BOUNDS.y.min, ADDED_LIGHT_BOUNDS.y.max);
      move(lampId, Math.round(nx * 10000) / 10000, Math.round(ny * 10000) / 10000);
    };

    const isInsideDialog = (target: EventTarget | null): boolean =>
      target instanceof Element && Boolean(target.closest('[role="dialog"]'));

    const onPointerDown = (event: PointerEvent) => {
      if (latestRef.current.disabled || event.button !== 0 || isInsideDialog(event.target)) return;

      const handleEl = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-add-light-lamp]') : null;
      const onBackdropCanvas = isPhotoSheetBackdrop(event.target) && isOverCanvas(event.clientX, event.clientY);
      if (!handleEl && !onBackdropCanvas) return;

      const loc = toLocal(event.clientX, event.clientY);
      if (!loc) return;

      const { lamps: curLamps, activeLampId: curActive, documentWidth: dw, documentHeight: dh, viewport: vp, onSelectLamp: select } = latestRef.current;

      // 1. Direct hit on a lamp handle button (or within hit radius on the canvas).
      let hitLamp: AddedLightLamp | null = null;
      if (handleEl) {
        const id = handleEl.dataset.addLightLamp;
        hitLamp = curLamps.find((item) => item.id === id) ?? null;
      }
      if (!hitLamp) {
        let bestDist = LAMP_HIT_RADIUS_PX;
        for (const item of curLamps) {
          const pos = lampScreenPos(item);
          const d = Math.hypot(loc.x - pos.x, loc.y - pos.y);
          if (d <= bestDist) {
            bestDist = d;
            hitLamp = item;
          }
        }
      }

      if (hitLamp) {
        event.preventDefault();
        event.stopPropagation();
        const pos = lampScreenPos(hitLamp);
        select(hitLamp.id);
        activeDrag = {
          pointerId: event.pointerId,
          lampId: hitLamp.id,
          grabDx: pos.x - loc.x,
          grabDy: pos.y - loc.y,
        };
        setDraggingId(hitLamp.id);
        return;
      }

      // 2. Click directly on the photo itself: move the active lamp there and start dragging it.
      const docX = (loc.x - vp.panX) / vp.zoom;
      const docY = (loc.y - vp.panY) / vp.zoom;
      const overPhoto = docX >= -24 / vp.zoom && docY >= -24 / vp.zoom
        && docX <= dw + 24 / vp.zoom && docY <= dh + 24 / vp.zoom;
      if (!overPhoto) return;

      event.preventDefault();
      event.stopPropagation();
      const targetLamp = curLamps.find((item) => item.id === curActive) ?? curLamps[0];
      if (!targetLamp) return;
      select(targetLamp.id);
      activeDrag = {
        pointerId: event.pointerId,
        lampId: targetLamp.id,
        grabDx: 0,
        grabDy: 0,
      };
      setDraggingId(targetLamp.id);
      moveToLocal(targetLamp.id, loc.x, loc.y);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
      const loc = toLocal(event.clientX, event.clientY);
      if (!loc) return;
      event.preventDefault();
      moveToLocal(activeDrag.lampId, loc.x + activeDrag.grabDx, loc.y + activeDrag.grabDy);
    };

    const endDrag = (event: PointerEvent) => {
      if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
      activeDrag = null;
      setDraggingId(null);
    };

    // Keep text inputs in the sheet from losing focus when dragging on the backdrop.
    const onMouseDown = (event: MouseEvent) => {
      if (isInsideDialog(event.target)) return;
      if (isPhotoSheetBackdrop(event.target) && isOverCanvas(event.clientX, event.clientY)) {
        event.preventDefault();
      }
    };

    // Allow wheel zoom over the photo while Add Light is open.
    const onWheel = (event: WheelEvent) => {
      if (isInsideDialog(event.target)) return;
      if (!isOverCanvas(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', endDrag, true);
    window.addEventListener('pointercancel', endDrag, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', endDrag, true);
      window.removeEventListener('pointercancel', endDrag, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('wheel', onWheel, true);
    };
  }, []);

  if (!rect || documentWidth <= 0 || documentHeight <= 0) return null;

  const refLen = Math.hypot(documentWidth, documentHeight) * 0.5;
  const multiple = lamps.length > 1;

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, lamp: AddedLightLamp) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.shiftKey ? 0.05 : 0.01;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    else return;
    event.preventDefault();
    event.stopPropagation();
    const nx = clamp(lamp.x + dx, ADDED_LIGHT_BOUNDS.x.min, ADDED_LIGHT_BOUNDS.x.max);
    const ny = clamp(lamp.y + dy, ADDED_LIGHT_BOUNDS.y.min, ADDED_LIGHT_BOUNDS.y.max);
    onMoveLamp(lamp.id, Math.round(nx * 10000) / 10000, Math.round(ny * 10000) / 10000);
  };

  return createPortal(
    <div
      aria-label={COPY.canvasRegion}
      className="pointer-events-none fixed z-dialog overflow-hidden"
      data-add-light-canvas="true"
      role="group"
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }}
    >
      {/* Subtle monochrome falloff guide shown only while hovering or dragging a lamp. */}
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
        {lamps.map((lamp) => {
          const showRing = lamp.id === draggingId || lamp.id === hoveredId;
          if (!showRing) return null;
          const cx = lamp.x * documentWidth * viewport.zoom + viewport.panX;
          const cy = lamp.y * documentHeight * viewport.zoom + viewport.panY;
          const sz = clamp(lamp.size / 100, 0.1, 1);
          const radiusPx = (0.16 + 0.72 * (sz ** 1.1)) * refLen * viewport.zoom * 0.65;
          return (
            <g key={lamp.id}>
              <circle
                cx={cx}
                cy={cy}
                r={Math.max(18, radiusPx)}
                stroke="rgba(14, 14, 16, 0.45)"
                strokeDasharray="4 4"
                strokeWidth={2.5}
              />
              <circle
                cx={cx}
                cy={cy}
                r={Math.max(18, radiusPx)}
                stroke="rgba(255, 255, 255, 0.78)"
                strokeDasharray="4 4"
                strokeWidth={1}
              />
            </g>
          );
        })}
      </svg>

      {lamps.map((lamp, index) => {
        const cx = lamp.x * documentWidth * viewport.zoom + viewport.panX;
        const cy = lamp.y * documentHeight * viewport.zoom + viewport.panY;
        const isActive = lamp.id === activeLampId;
        const isDragging = lamp.id === draggingId;
        const xPct = Math.round(lamp.x * 100);
        const yPct = Math.round(lamp.y * 100);

        return (
          <button
            aria-label={COPY.lampHandleAria(index, lamps.length, xPct, yPct)}
            aria-pressed={isActive}
            className={
              'focus-ring pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 touch-none rounded-full transition-transform duration-[var(--mo-hover)] ease-pro motion-reduce:transition-none '
              + (isDragging ? 'cursor-grabbing motion-safe:scale-110' : 'cursor-grab motion-safe:hover:scale-105')
            }
            data-add-light-lamp={lamp.id}
            data-add-light-lamp-active={isActive ? 'true' : 'false'}
            key={lamp.id}
            onClick={(event) => {
              event.stopPropagation();
              onSelectLamp(lamp.id);
            }}
            onKeyDown={(event) => handleKeyDown(event, lamp)}
            onPointerEnter={() => setHoveredId(lamp.id)}
            onPointerLeave={() => setHoveredId((cur) => (cur === lamp.id ? null : cur))}
            style={{
              left: cx,
              top: cy,
              width: isActive ? 26 : 22,
              height: isActive ? 26 : 22,
              backgroundColor: isActive ? 'var(--door)' : 'rgba(24, 24, 27, 0.72)',
              border: '2px solid #ffffff',
              boxShadow: '0 0 0 1px rgba(14, 14, 16, 0.72), 0 2px 6px rgba(0, 0, 0, 0.35)',
              color: '#ffffff',
            }}
            type="button"
          >
            <span className="flex h-full w-full items-center justify-center text-[11px] font-semibold leading-none tabular-nums">
              {multiple ? index + 1 : <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-white" />}
            </span>
          </button>
        );
      })}
    </div>,
    globalThis.document.body,
  );
}
