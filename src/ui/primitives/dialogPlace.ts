import { useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent, type PointerEvent } from 'react';

import { MOTION_EASE, MOTION_MS, motionStill } from './motion';

interface Offset { readonly x: number; readonly y: number }

const HOME: Offset = { x: 0, y: 0 };
/** The gap a moved dialog keeps to the window's edges. */
const EDGE_GAP = 8;
/** A press that travels less than this is a click, so a double-click on the header never nudges the dialog. */
const DRAG_START_PX = 3;
const CONTROLS = 'a, button, input, label, select, summary, textarea, [contenteditable], [role="button"], [role="tab"], [role="slider"]';

/** How far each dialog was dragged from its seat, by the title it opened with. Memory only: a reload seats every dialog again. */
const places = new Map<string, Offset>();

/**
 * One axis of an offset held inside the window. `start` is the dialog's edge at its seat. A dialog that already stands
 * closer than the gap at its seat is not pushed away from it.
 */
function clampAxis(wanted: number, start: number, size: number, room: number): number {
  const least = Math.min(0, EDGE_GAP - start);
  const most = Math.max(0, room - EDGE_GAP - size - start);
  return Math.min(most, Math.max(least, wanted));
}

/** The two parts of a `translate` value; a host may seat its surface with one (photoSheet.ts). */
function seatParts(seat: string | undefined): [string, string] {
  const [x = '0px', y = '0px'] = seat?.trim().split(/\s+/) ?? [];
  return [x, y];
}

const partPx = (part: string, size: number): number =>
  (Number.parseFloat(part) || 0) * (part.endsWith('%') ? size / 100 : 1);

/**
 * Lets a dialog be dragged by its header, keeps it inside the window, and puts it back where it was left.
 *
 * The offset goes on the `translate` property, never on `transform`: the entrance and exit keyframes restate the
 * centring transform and would throw a moved dialog back to the middle. It is written straight to the surface so a drag
 * renders nothing. `seat` is the `translate` the host itself asked for.
 */
export function useDialogPlace({ name, remember, seat }: { name: string; remember: boolean; seat: string | undefined }) {
  // Written while rendering, not in an effect: the surface binds before any effect of the commit that opens it.
  const seatRef = useRef(seat);
  const nameRef = useRef(name);
  const rememberRef = useRef(remember);
  seatRef.current = seat;
  nameRef.current = name;
  rememberRef.current = remember;

  const place = useMemo(() => {
    let surface: HTMLElement | null = null;
    let overlay: HTMLElement | null = null;
    let wanted = HOME;
    let shown = HOME;
    let watcher: ResizeObserver | null = null;
    let key = '';
    let drag: { id: number; fromX: number; fromY: number; from: Offset; moving: boolean } | null = null;

    const apply = () => {
      if (!surface) return;
      const [seatX, seatY] = seatParts(seatRef.current);
      if (wanted === HOME) shown = HOME;
      else {
        const { offsetHeight: height, offsetLeft, offsetTop, offsetWidth: width } = surface;
        // From the layout box, which no running entrance can skew: the shared transform moves it back by half its size.
        shown = {
          x: clampAxis(wanted.x, offsetLeft - width / 2 + partPx(seatX, width), width, window.innerWidth),
          y: clampAxis(wanted.y, offsetTop - height / 2 + partPx(seatY, height), height, window.innerHeight),
        };
      }
      const moved = shown.x !== 0 || shown.y !== 0;
      const next = moved ? `calc(${seatX} + ${String(shown.x)}px) calc(${seatY} + ${String(shown.y)}px)` : seatRef.current ?? '';
      if (surface.style.translate !== next) surface.style.translate = next;
      overlay?.toggleAttribute('data-dialog-aside', moved);
    };
    const endDrag = () => {
      if (!drag) return;
      const { moving } = drag;
      drag = null;
      surface?.removeAttribute('data-dialog-dragging');
      if (!moving) return;
      // What the person sees is what they chose, not how far past the edge the pointer went.
      wanted = shown.x === 0 && shown.y === 0 ? HOME : shown;
      if (!rememberRef.current) return;
      if (wanted === HOME) places.delete(key);
      else places.set(key, wanted);
    };

    return {
      apply,
      bindOverlay(node: HTMLElement | null) { overlay = node; apply(); },
      bindSurface(node: HTMLElement | null) {
        watcher?.disconnect();
        watcher = null;
        surface = node;
        drag = null;
        if (!node) return;
        // A dialog that renames itself as its steps go by keeps the place it opened with.
        key = nameRef.current;
        wanted = (rememberRef.current ? places.get(key) : undefined) ?? HOME;
        apply();
        if (typeof ResizeObserver === 'undefined') return;
        watcher = new ResizeObserver(apply);
        watcher.observe(node);
      },
      header: {
        // Keeps the caret in the field the person was typing in: moving the dialog must not commit a half-typed number.
        onMouseDown(event: MouseEvent<HTMLElement>) {
          if (event.button === 0 && !(event.target as Element).closest(CONTROLS)) event.preventDefault();
        },
        onPointerDown(event: PointerEvent<HTMLElement>) {
          if (event.button !== 0 || !event.isPrimary || !surface || (event.target as Element).closest(CONTROLS)) return;
          drag = { from: shown, fromX: event.clientX, fromY: event.clientY, id: event.pointerId, moving: false };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        },
        onPointerMove(event: PointerEvent<HTMLElement>) {
          if (!drag || drag.id !== event.pointerId || !surface) return;
          const x = event.clientX - drag.fromX;
          const y = event.clientY - drag.fromY;
          if (!drag.moving) {
            if (Math.hypot(x, y) < DRAG_START_PX) return;
            drag.moving = true;
            surface.setAttribute('data-dialog-dragging', '');
          }
          wanted = { x: Math.round(drag.from.x + x), y: Math.round(drag.from.y + y) };
          apply();
        },
        onPointerUp: endDrag,
        onLostPointerCapture: endDrag,
        /** Back to its seat, as a double-click on a window's title bar is a window command everywhere else. */
        onDoubleClick(event: MouseEvent<HTMLElement>) {
          if (!surface || wanted === HOME || (event.target as Element).closest(CONTROLS)) return;
          const from = surface.style.translate;
          wanted = HOME;
          places.delete(key);
          apply();
          if (motionStill() || typeof surface.animate !== 'function') return;
          surface.animate([{ translate: from }, { translate: surface.style.translate || '0px 0px' }], { duration: MOTION_MS.move, easing: MOTION_EASE.out });
        },
      },
    };
  }, []);

  // Every render: a host that re-seats its surface makes React write `translate` over the offset.
  useLayoutEffect(() => { place.apply(); });
  useEffect(() => {
    window.addEventListener('resize', place.apply);
    return () => window.removeEventListener('resize', place.apply);
  }, [place]);

  return place;
}
