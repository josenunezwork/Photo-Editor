import { useLayoutEffect, useRef, type PointerEvent } from 'react';

import { MessageSquare, Trash2, X } from 'lucide-react';

import type { Annotation } from '@/model/Annotation';
import type { Viewport } from '@/model/EditorValueTypes';
import { Tooltip } from '@/ui/primitives/Tooltip';

export interface AnnotationScreenPoint {
  x: number;
  y: number;
}

/**
 * Projects a document-space note into the canvas viewport. Returning null for
 * an offscreen anchor prevents a detached, floating pin while the document is
 * panned beneath it.
 */
export function annotationScreenPoint(
  annotation: Pick<Annotation, 'x' | 'y'>,
  viewport: Viewport,
  canvasSize: { width: number; height: number },
): AnnotationScreenPoint | null {
  const x = viewport.panX + annotation.x * viewport.zoom;
  const y = viewport.panY + annotation.y * viewport.zoom;

  if (
    !Number.isFinite(x)
    || !Number.isFinite(y)
    || x < 0
    || y < 0
    || x > canvasSize.width
    || y > canvasSize.height
  ) {
    return null;
  }

  return { x, y };
}

export function annotationAccessibleLabel(annotation: Annotation): string {
  const text = annotation.text.trim() || 'Empty note';
  return `Annotation: ${text}. Press Enter to edit, arrow keys to move, or Delete to remove.`;
}

interface AnnotationOverlayProps {
  annotations: readonly Annotation[];
  canvasSize: { width: number; height: number };
  openAnnotationId: string | null;
  onClose: () => void;
  onDelete: (annotationId: string) => void;
  onMove: (annotationId: string, x: number, y: number) => void;
  onOpen: (annotationId: string) => void;
  onTextChange: (annotationId: string, text: string) => void;
  viewport: Viewport;
}

interface DragSession {
  annotation: Annotation;
  clientX: number;
  clientY: number;
  moved: boolean;
  pointerId: number;
  target: HTMLButtonElement;
}

const ANNOTATION_EDITOR_INSET = 8;
const ANNOTATION_DRAG_CLICK_THRESHOLD_PX = 4;

function AnnotationEditor({
  annotation,
  canvasSize,
  onClose,
  onDelete,
  onTextChange,
  point,
}: {
  annotation: Annotation;
  canvasSize: { width: number; height: number };
  onClose: () => void;
  onDelete: (annotationId: string) => void;
  onTextChange: (annotationId: string, text: string) => void;
  point: AnnotationScreenPoint;
}) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const width = Math.max(0, Math.min(256, canvasSize.width - ANNOTATION_EDITOR_INSET * 2));
  const maxHeight = Math.max(0, canvasSize.height - ANNOTATION_EDITOR_INSET * 2);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) {
      return;
    }

    const placeEditor = () => {
      const height = editor.getBoundingClientRect().height;
      const left = Math.max(ANNOTATION_EDITOR_INSET, Math.min(point.x - width / 2, canvasSize.width - width - ANNOTATION_EDITOR_INSET));
      const below = point.y + 24;
      const above = point.y - height - 24;
      const preferredTop = below + height <= canvasSize.height - ANNOTATION_EDITOR_INSET || above < ANNOTATION_EDITOR_INSET ? below : above;
      const top = Math.max(ANNOTATION_EDITOR_INSET, Math.min(preferredTop, canvasSize.height - height - ANNOTATION_EDITOR_INSET));

      // The editor moves in screen space; its pin and saved document coordinates stay at point.
      editor.style.left = `${left - point.x}px`;
      editor.style.top = `${top - point.y}px`;
    };

    placeEditor();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(placeEditor);
    observer.observe(editor);
    return () => observer.disconnect();
  }, [canvasSize.height, canvasSize.width, point.x, point.y, width]);

  return (
    <div
      className="absolute flex flex-col overflow-x-hidden overflow-y-auto rounded-floating border border-border bg-panel p-3 shadow-xl shadow-black/30 transition-[opacity,transform] duration-150 ease-pro motion-reduce:transition-none"
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      ref={editorRef}
      style={{ width, maxHeight }}
    >
      <div className="mb-1 flex shrink-0 items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-primary">Annotation</span>
        <Tooltip content="Close" side="top">
          <button
            aria-label="Close annotation editor"
            className="focus-ring flex h-6 w-6 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      </div>
      <textarea
        aria-label="Annotation text"
        autoFocus
        className="focus-ring block min-h-20 w-full shrink-0 resize-y rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary placeholder:text-muted"
        onChange={(event) => onTextChange(annotation.id, event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
        placeholder="Add a note for review"
        value={annotation.text}
      />
      <div className="mt-1.5 flex shrink-0 justify-end">
        <button
          aria-label="Delete annotation"
          className="focus-ring inline-flex min-h-7 items-center gap-1.5 rounded px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-danger-surface"
          onClick={() => onDelete(annotation.id)}
          type="button"
        >
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5 text-danger" />
          Delete
        </button>
      </div>
    </div>
  );
}

/**
 * A DOM-only canvas overlay. Its pins deliberately receive pointer events but
 * the wrapper does not, so empty canvas area continues to drive painting and
 * selection tools.
 */
export function AnnotationOverlay({
  annotations,
  canvasSize,
  openAnnotationId,
  onClose,
  onDelete,
  onMove,
  onOpen,
  onTextChange,
  viewport,
}: AnnotationOverlayProps) {
  const dragRef = useRef<DragSession | null>(null);
  const suppressClickRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const drag = dragRef.current;
    if (!drag) return;
    const current = annotations.find((annotation) => annotation.id === drag.annotation.id);
    if (current && annotationScreenPoint(current, viewport, canvasSize)) return;

    // An offscreen or removed pin unmounts before its capture event can reach this component.
    dragRef.current = null;
    suppressClickRef.current = null;
    if (drag.target.hasPointerCapture(drag.pointerId)) {
      drag.target.releasePointerCapture(drag.pointerId);
    }
  }, [annotations, canvasSize, viewport]);
  useLayoutEffect(() => () => {
    const drag = dragRef.current;
    dragRef.current = null;
    suppressClickRef.current = null;
    if (drag && drag.target.hasPointerCapture(drag.pointerId)) {
      drag.target.releasePointerCapture(drag.pointerId);
    }
  }, []);

  const beginDrag = (event: PointerEvent<HTMLButtonElement>, annotation: Annotation) => {
    event.stopPropagation();
    if (dragRef.current) return;
    suppressClickRef.current = null;
    if (!event.isPrimary || event.button !== 0) return;
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { annotation, clientX: event.clientX, clientY: event.clientY, moved: false, pointerId: event.pointerId, target: event.currentTarget };
  };

  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;

    if (!drag || drag.pointerId !== event.pointerId || !event.currentTarget.hasPointerCapture(event.pointerId)) {
      return;
    }

    event.stopPropagation();
    const deltaX = event.clientX - drag.clientX;
    const deltaY = event.clientY - drag.clientY;
    if (deltaX * deltaX + deltaY * deltaY >= ANNOTATION_DRAG_CLICK_THRESHOLD_PX ** 2) {
      drag.moved = true;
    }
    onMove(
      drag.annotation.id,
      drag.annotation.x + deltaX / viewport.zoom,
      drag.annotation.y + deltaY / viewport.zoom,
    );
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) {
      return;
    }

    event.stopPropagation();
    suppressClickRef.current = !cancelled && drag.moved ? drag.annotation.id : null;
    dragRef.current = null;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-[9]" data-canvas-annotations="true">
      {annotations.map((annotation) => {
        const point = annotationScreenPoint(annotation, viewport, canvasSize);

        if (!point) {
          return null;
        }

        const open = annotation.id === openAnnotationId;

        return (
          <div
            className="pointer-events-auto absolute"
            data-canvas-annotation-id={annotation.id}
            key={annotation.id}
            style={{ left: point.x, top: point.y }}
          >
            <button
              aria-expanded={open}
              aria-label={annotationAccessibleLabel(annotation)}
              className="focus-ring flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full border border-accent-muted bg-panel-raised text-accent-hover shadow-sm shadow-black/20 transition-[background-color,border-color,box-shadow] duration-150 ease-pro hover:border-accent hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-hover"
              onClick={(event) => {
                event.stopPropagation();
                const suppress = event.detail > 0 && suppressClickRef.current === annotation.id;
                suppressClickRef.current = null;
                if (suppress) return;
                onOpen(annotation.id);
              }}
              onKeyDown={(event) => {
                const step = event.shiftKey ? 10 : 1;
                const deltas: Record<string, readonly [number, number]> = {
                  ArrowDown: [0, step],
                  ArrowLeft: [-step, 0],
                  ArrowRight: [step, 0],
                  ArrowUp: [0, -step],
                };
                const delta = deltas[event.key];

                if (delta) {
                  event.preventDefault();
                  event.stopPropagation();
                  onMove(annotation.id, annotation.x + delta[0], annotation.y + delta[1]);
                } else if (event.key === 'Delete' || event.key === 'Backspace') {
                  event.preventDefault();
                  event.stopPropagation();
                  onDelete(annotation.id);
                } else if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  onOpen(annotation.id);
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  onClose();
                }
              }}
              onLostPointerCapture={(event) => {
                if (dragRef.current?.pointerId === event.pointerId) {
                  dragRef.current = null;
                  suppressClickRef.current = null;
                }
              }}
              onPointerCancel={(event) => endDrag(event, true)}
              onPointerDown={(event) => beginDrag(event, annotation)}
              onPointerMove={moveDrag}
              onPointerUp={(event) => endDrag(event, false)}
              title={annotationAccessibleLabel(annotation)}
              type="button"
            >
              <MessageSquare aria-hidden="true" className="h-4 w-4" />
            </button>
            {open ? (
              <AnnotationEditor
                annotation={annotation}
                canvasSize={canvasSize}
                onClose={onClose}
                onDelete={onDelete}
                onTextChange={onTextChange}
                point={point}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
