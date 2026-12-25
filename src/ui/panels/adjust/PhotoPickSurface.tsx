import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useEditorStore } from '@/state/editorStore';

/** Unmodified, these would move or delete the layer behind the surface. */
const PHOTO_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'Enter']);
/** Open menus and dialogs, and fields being typed in, answer Escape themselves. */
const OWN_ESCAPE = 'input, textarea, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], [open]';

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
export function PhotoPickSurface({ label, description, hint, busy, onEscape, onClose, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave, ...marks }: {
  label: string;
  description: string;
  hint: ReactNode;
  /** True while a drag is held: keys then wait for its end. */
  busy?: () => boolean;
  /** Undoes a held drag before the surface closes. */
  onEscape?: () => void;
  onClose: () => void;
  onPointerDown: (event: PointerEvent<HTMLDivElement>, workspace: HTMLElement) => void;
  onPointerMove?: (event: PointerEvent<HTMLDivElement>, workspace: HTMLElement) => void;
  onPointerUp?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerLeave?: () => void;
  'data-curve-photo-picker'?: 'true';
  'data-white-balance-photo-picker'?: 'true';
}) {
  const surface = useRef<HTMLDivElement | null>(null);
  const [panning, setPanning] = useState(false);
  const owner = useRef({ onClose, onEscape });
  owner.current = { onClose, onEscape };
  useEffect(() => {
    const node = surface.current;
    node?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (event.target instanceof Element && event.target !== node && event.target.closest(OWN_ESCAPE)) return;
      event.preventDefault();
      event.stopPropagation();
      owner.current.onEscape?.();
      owner.current.onClose();
    };
    const space = (event: KeyboardEvent) => { if (event.code === 'Space') setPanning(event.type === 'keydown'); };
    const leaveWindow = () => setPanning(false);
    // The canvas zooms only for ticks aimed at itself. An event object holds every field its own constructor reads.
    const wheel = (event: WheelEvent) => {
      const canvas = node?.closest('#canvas-workspace')?.querySelector(':scope > [data-canvas-tool-surface]');
      if (!canvas) return;
      event.preventDefault();
      event.stopPropagation();
      canvas.dispatchEvent(new WheelEvent('wheel', event));
    };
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
    };
  }, []);
  const workspace = document.getElementById('canvas-workspace');
  if (!workspace) return null;
  return createPortal(<div
    {...marks}
    aria-description={description} aria-label={label}
    className={'absolute inset-0 z-[16] cursor-crosshair touch-none outline-none' + (panning ? ' pointer-events-none' : '')}
    ref={surface} role="group" tabIndex={-1}
    onPointerDown={event => {
      event.stopPropagation();
      if (event.button !== 0) return;
      event.preventDefault();
      onPointerDown(event, workspace);
    }}
    onPointerMove={event => { event.stopPropagation(); onPointerMove?.(event, workspace); }}
    onPointerUp={event => { event.stopPropagation(); onPointerUp?.(event); }}
    onPointerCancel={event => { event.stopPropagation(); onPointerCancel?.(event); }}
    onLostPointerCapture={event => onPointerCancel?.(event)}
    onPointerLeave={onPointerLeave}
    onKeyDown={event => {
      if (busy?.() || (PHOTO_KEYS.has(event.key) && !event.metaKey && !event.ctrlKey)) { event.preventDefault(); event.stopPropagation(); }
    }}
  >{hint ? <p
      aria-live="polite" role="status"
      className="pointer-events-none absolute left-1/2 top-8 max-w-sm -translate-x-1/2 rounded border border-border bg-panel px-3 py-2 text-[12px] leading-4 text-primary shadow-lg"
    >{hint}</p> : null}</div>, workspace);
}
