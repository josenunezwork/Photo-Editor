import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Sun } from 'lucide-react';

import { lampReach, type AddedLightLamp } from '@/model/AddedLight';
import { useEditorStore } from '@/state/editorStore';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
import { HANDLE_ACTIVE_FILL, HANDLE_EDGE, HANDLE_FILL } from '@/ui/canvas/overlay/canvasInk';
import { isOverCanvas, isPhotoSheetBackdrop, PHOTO_TOOL_SURFACE_CLASS } from '@/ui/dialogs/photoSheet';

interface LightCanvasOverlayProps {
  readonly lamps: readonly AddedLightLamp[];
  readonly activeLampId: string;
  /** The light that the arrow keys move at the moment. */
  readonly keyedLampId: string | null;
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly disabled: boolean;
  readonly onPressLamp: (id: string) => void;
  readonly onMoveLamp: (id: string, x: number, y: number) => void;
}

interface Point { readonly x: number; readonly y: number }

/** A press this near a pin holds that pin, and one this near the photo still moves the light. */
const PRESS_REACH_PX = 20;
/** The ring goes round the bright part: at this share of its reach a soft light has a third less strength than under the pin. */
const BRIGHT_SHARE = 0.65;

const workspaceBox = (): DOMRect | undefined => globalThis.document.getElementById('canvas-workspace')?.getBoundingClientRect();

/**
 * The lights as pins on the photo. A pin is one of the app's handles: white with a fine dark edge, and dark with a white
 * edge while it is held or is the chosen one of several. How far a light reaches shows under the pointer and while the
 * arrow keys move it. For the keyboard and for screen readers `LightKeys` stands in the window.
 */
export function LightCanvasOverlay(props: LightCanvasOverlayProps) {
  const { activeLampId, disabled, documentHeight, documentWidth, keyedLampId, lamps } = props;
  const { panX, panY, zoom } = useEditorStore((state) => state.viewport);
  const [box, setBox] = useState(workspaceBox);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [heldId, setHeldId] = useState<string | null>(null);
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

  useEffect(() => {
    let drag: { readonly from: AddedLightLamp; readonly grab: Point; readonly pointerId: number } | null = null;

    const onPin = (event: MouseEvent) => event.target instanceof Element && event.target.closest('[data-add-light-lamp]') !== null;
    const onCanvas = (event: MouseEvent) => isPhotoSheetBackdrop(event.target) && isOverCanvas(event.clientX, event.clientY);
    const inWorkspace = (event: MouseEvent): Point => {
      const { left, top } = workspaceBox()!;
      return { x: event.clientX - left, y: event.clientY - top };
    };
    const onScreen = (lamp: AddedLightLamp): Point => {
      const { viewport } = useEditorStore.getState();
      return { x: lamp.x * live.current.documentWidth * viewport.zoom + viewport.panX, y: lamp.y * live.current.documentHeight * viewport.zoom + viewport.panY };
    };
    const moveTo = (id: string, at: Point) => {
      const { viewport } = useEditorStore.getState();
      live.current.onMoveLamp(
        id,
        (at.x - viewport.panX) / viewport.zoom / live.current.documentWidth,
        (at.y - viewport.panY) / viewport.zoom / live.current.documentHeight,
      );
    };
    const nearPhoto = (at: Point) => {
      const { viewport } = useEditorStore.getState();
      return at.x >= viewport.panX - PRESS_REACH_PX && at.x <= viewport.panX + live.current.documentWidth * viewport.zoom + PRESS_REACH_PX
        && at.y >= viewport.panY - PRESS_REACH_PX && at.y <= viewport.panY + live.current.documentHeight * viewport.zoom + PRESS_REACH_PX;
    };
    const letGo = () => { drag = null; setHeldId(null); };

    // A press on a pin holds it. A press elsewhere on the photo brings the chosen light there.
    const press = (event: PointerEvent) => {
      if (!onPin(event) && !onCanvas(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (live.current.disabled || drag || event.button !== 0 || !event.isPrimary) return;
      const at = inWorkspace(event);
      const [near] = live.current.lamps
        .map((lamp) => ({ away: Math.hypot(at.x - onScreen(lamp).x, at.y - onScreen(lamp).y), lamp }))
        .filter(({ away }) => away <= PRESS_REACH_PX)
        .sort((a, b) => a.away - b.away);
      const lamp = near?.lamp ?? (nearPhoto(at) ? live.current.lamps.find(({ id }) => id === live.current.activeLampId) : undefined);
      if (!lamp) return;
      const pin = near ? onScreen(lamp) : at;
      drag = { from: lamp, grab: { x: pin.x - at.x, y: pin.y - at.y }, pointerId: event.pointerId };
      setHeldId(lamp.id);
      live.current.onPressLamp(lamp.id);
      if (!near) moveTo(lamp.id, at);
    };
    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (event.buttons === 0) { letGo(); return; }
      event.preventDefault();
      const at = inWorkspace(event);
      moveTo(drag.from.id, { x: at.x + drag.grab.x, y: at.y + drag.grab.y });
    };
    const release = (event: PointerEvent) => { if (event.pointerId === drag?.pointerId) letGo(); };
    // Ahead of the window, whose own Escape would close it: the light goes back to where it was.
    const escape = (event: KeyboardEvent) => {
      if (!drag || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      live.current.onMoveLamp(drag.from.id, drag.from.x, drag.from.y);
      letGo();
    };
    // The focus stays in the window, on the pressed light.
    const keepFocus = (event: MouseEvent) => { if (onPin(event) || onCanvas(event)) event.preventDefault(); };
    const zoomPhoto = (event: WheelEvent) => {
      if ((event.target instanceof Element && event.target.closest('[role="dialog"]')) || !isOverCanvas(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
      globalThis.document.querySelector('[data-canvas-tool-surface]')?.dispatchEvent(new WheelEvent('wheel', event));
    };

    window.addEventListener('pointerdown', press, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('mousedown', keepFocus, true);
    const stopEscape = addCanvasKeyListener(window, 'keydown', escape, { capture: true });
    window.addEventListener('wheel', zoomPhoto, { capture: true, passive: false });
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('mousedown', keepFocus, true);
      stopEscape();
      window.removeEventListener('wheel', zoomPhoto, true);
    };
  }, []);

  if (!box || box.width <= 0 || box.height <= 0) return null;

  const halfDiagonal = Math.hypot(documentWidth, documentHeight) * 0.5 * zoom;
  const several = lamps.length > 1;
  const pins = lamps.map((lamp, index) => ({
    held: lamp.id === heldId || lamp.id === keyedLampId,
    lamp,
    number: index + 1,
    x: lamp.x * documentWidth * zoom + panX,
    y: lamp.y * documentHeight * zoom + panY,
  }));

  return createPortal(
    <div
      aria-hidden="true"
      className={`${PHOTO_TOOL_SURFACE_CLASS} pointer-events-none`}
      data-add-light-canvas="true"
      style={{ height: box.height, left: box.left, top: box.top, width: box.width }}
    >
      <svg className="absolute inset-0 h-full w-full" fill="none">
        {pins.filter(({ held, lamp }) => held || lamp.id === hoveredId).map(({ lamp, x, y }) => {
          const ring = { cx: x, cy: y, r: Math.max(18, lampReach(lamp.size) * halfDiagonal * BRIGHT_SHARE) };
          return (
            <g key={lamp.id}>
              <circle {...ring} stroke="var(--canvas-ink-casing)" strokeDasharray="6 2" strokeDashoffset={1} strokeWidth={3} />
              <circle {...ring} stroke="var(--canvas-ink)" strokeDasharray="4 4" strokeWidth={1} />
            </g>
          );
        })}
      </svg>

      {pins.map(({ held, lamp, number, x, y }) => {
        const dark = held || (several && lamp.id === activeLampId);
        return (
          <div
            className={
              'pointer-events-auto absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 touch-none select-none items-center justify-center rounded-full text-[12px] font-semibold leading-none tabular-nums transition-transform duration-[var(--mo-hover)] ease-pro motion-reduce:transition-none '
              + (disabled ? 'cursor-default' : held ? 'cursor-grabbing motion-safe:scale-110' : 'cursor-grab motion-safe:hover:scale-110')
            }
            data-add-light-lamp={lamp.id}
            data-add-light-lamp-active={lamp.id === activeLampId ? 'true' : 'false'}
            key={lamp.id}
            onPointerEnter={() => setHoveredId(lamp.id)}
            onPointerLeave={() => setHoveredId((current) => (current === lamp.id ? null : current))}
            style={{
              backgroundColor: dark ? HANDLE_ACTIVE_FILL : HANDLE_FILL,
              boxShadow: `${dark ? `inset 0 0 0 2px ${HANDLE_FILL}, 0 0 0 1px var(--canvas-ink-casing)` : `0 0 0 1px ${HANDLE_EDGE}`}, 0 1px 3px var(--canvas-ink-casing)`,
              color: dark ? HANDLE_FILL : HANDLE_ACTIVE_FILL,
              left: x,
              top: y,
            }}
          >
            {several ? number : <Sun className="h-3.5 w-3.5" strokeWidth={2.25} />}
          </div>
        );
      })}
    </div>,
    globalThis.document.body,
  );
}
