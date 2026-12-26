import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useEditorStore } from '@/state/editorStore';

/** Unmodified, these would move or delete the layer behind the surface. */
const PHOTO_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'Enter']);
/** Open menus and dialogs, and fields being typed in, answer Escape themselves. */
const OWN_ESCAPE = 'input, textarea, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], [open]';

const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const;

/** A native pointer event, heard on the surface itself. */
export type PhotoPickEvent = PointerEvent & { readonly currentTarget: HTMLElement };

/** A pointer position in document pixels. */
export function photoPointAt(workspace: Element, event: { clientX: number; clientY: number }): { x: number; y: number } {
  const { viewport } = useEditorStore.getState();
  const rect = workspace.getBoundingClientRect();
  return { x: (event.clientX - rect.left - viewport.panX) / viewport.zoom, y: (event.clientY - rect.top - viewport.panY) / viewport.zoom };
}

/**
 * The surface over the photo while an adjustment reads a tone or color from it. It takes the left button only: the wheel,
 * Space to pan and the editor's shortcuts go on working. Another tool, or Escape from anywhere, ends it, so a press meant
 * for the brush never lands here.
 */
export function PhotoPickSurface({ label, description, hint, children, cursor, busy, onEscape, onClose, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave, ...marks }: {
  label: string;
  description: string;
  hint: ReactNode;
  children?: ReactNode;
  cursor?: string;
  /** True while a drag is held: keys then wait for its end. */
  busy?: () => boolean;
  /** Undoes a held drag before the surface closes; return `true` to keep the surface open. */
  onEscape?: () => boolean | void;
  onClose: () => void;
  onPointerDown: (event: PhotoPickEvent, workspace: HTMLElement) => void;
  onPointerMove?: (event: PhotoPickEvent, workspace: HTMLElement) => void;
  onPointerUp?: (event: PointerEvent) => void;
  onPointerCancel?: (event: PointerEvent) => void;
  onPointerLeave?: () => void;
  'data-curve-photo-picker'?: 'true';
  'data-white-balance-photo-picker'?: 'true';
  'data-move-thing'?: 'surface';
}) {
  const surface = useRef<HTMLDivElement | null>(null);
  const [panning, setPanning] = useState(false);
  const handlers = { onClose, onEscape, onPointerDown, onPointerMove, onPointerUp, onPointerCancel };
  const owner = useRef(handlers);
  owner.current = handlers;
  useEffect(() => {
    const node = surface.current;
    node?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (event.target instanceof Element && event.target !== node && event.target.closest(OWN_ESCAPE)) return;
      event.preventDefault();
      event.stopPropagation();
      if (owner.current.onEscape?.() === true) return;
      owner.current.onClose();
    };
    const space = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      if (event.type === 'keydown') {
        if (event.isComposing) return;
        if (event.target instanceof Element && event.target !== node && event.target.closest(OWN_ESCAPE)) return;
        setPanning(true);
      } else {
        setPanning(false);
      }
    };
    const leaveWindow = () => setPanning(false);
    // The canvas zooms only for ticks aimed at itself. An event object holds every field its own constructor reads.
    const wheel = (event: WheelEvent) => {
      const canvas = node?.closest('#canvas-workspace')?.querySelector(':scope > [data-canvas-tool-surface]');
      if (!canvas) return;
      event.preventDefault();
      event.stopPropagation();
      canvas.dispatchEvent(new WheelEvent('wheel', event));
    };
    // Native, not React's: Ask listens natively on the canvas around this surface, and React's stop comes too late for it.
    const pointer = (event: PointerEvent) => {
      event.stopPropagation();
      const workspace = node?.closest<HTMLElement>('#canvas-workspace');
      if (!workspace) return;
      const { current } = owner;
      if (event.type === 'pointermove') current.onPointerMove?.(event as PhotoPickEvent, workspace);
      else if (event.type === 'pointerup') current.onPointerUp?.(event);
      else if (event.type === 'pointercancel' || event.type === 'lostpointercapture') current.onPointerCancel?.(event);
      else if (event.button === 0) {
        event.preventDefault();
        current.onPointerDown(event as PhotoPickEvent, workspace);
      }
    };
    for (const type of POINTER_EVENTS) node?.addEventListener(type, pointer);
    const stopWatching = useEditorStore.subscribe((next, previous) => {
      if (next.activeTool !== previous.activeTool) owner.current.onClose();
    });
    window.addEventListener('keydown', escape, true);
    window.addEventListener('keydown', space);
    window.addEventListener('keyup', space);
    window.addEventListener('blur', leaveWindow);
    node?.addEventListener('wheel', wheel, { passive: false });
    return () => {
      stopWatching();
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('keydown', space);
      window.removeEventListener('keyup', space);
      window.removeEventListener('blur', leaveWindow);
      node?.removeEventListener('wheel', wheel);
      for (const type of POINTER_EVENTS) node?.removeEventListener(type, pointer);
    };
  }, []);
  const workspace = document.getElementById('canvas-workspace');
  if (!workspace) return null;
  return createPortal(<div
    {...marks}
    aria-description={description} aria-label={label}
    className={`absolute inset-0 z-[16] touch-none overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--accent-hover)]${cursor ? '' : ' cursor-crosshair'}${panning ? ' pointer-events-none' : ''}`}
    ref={surface} role="group" style={cursor ? { cursor } : undefined} tabIndex={-1}
    onPointerLeave={onPointerLeave}
    onKeyDown={event => {
      if (busy?.() || (PHOTO_KEYS.has(event.key) && !event.metaKey && !event.ctrlKey)) { event.preventDefault(); event.stopPropagation(); }
    }}
  >{children}{hint ? <p
      aria-live="polite" role="status"
      className="pointer-events-none absolute left-1/2 top-8 max-w-sm -translate-x-1/2 rounded border border-border bg-panel px-3 py-2 text-[12px] leading-4 text-primary shadow-lg"
    >{hint}</p> : null}</div>, workspace);
}
