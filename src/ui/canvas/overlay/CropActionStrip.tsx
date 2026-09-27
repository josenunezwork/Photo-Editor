import { useLayoutEffect, useRef } from 'react';

import { Check, X } from 'lucide-react';

import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import type { RectShape } from '@/model/Selection';
import { IconButton, Tooltip } from '@/ui/primitives';
import { CropGeometryInput } from '@/ui/canvas/geometry/rectTransform';

interface CropActionStripProps {
  rect: RectShape;
  canvasSize: CanvasSize;
  documentSize: { width: number; height: number };
  viewport: Viewport;
  bottomControlsInsetPx: number;
  onRectChange: (rect: RectShape, edge?: 'width' | 'height') => void;
  onApply: (rect: RectShape) => void;
  onCancel: () => void;
}

export function CropActionStrip({
  rect,
  canvasSize,
  documentSize,
  viewport,
  bottomControlsInsetPx,
  onRectChange,
  onApply,
  onCancel,
}: CropActionStripProps) {
  const stripRef = useRef<HTMLDivElement>(null);
  const geometryScrollRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; scrollLeft: number } | null>(null);

  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;

    const workspace = strip.closest<HTMLElement>('#canvas-workspace');
    const bottomControls = workspace?.querySelector<HTMLElement>('[data-canvas-bottom-controls="true"]');
    const place = () => {
      const size = strip.getBoundingClientRect();
      const workspaceBox = workspace?.getBoundingClientRect();
      const controlsBox = bottomControls?.getBoundingClientRect();
      const controlsTop = workspaceBox && controlsBox
        ? controlsBox.top - workspaceBox.top
        : canvasSize.height;
      const safeBottom = Math.max(6, Math.min(
        canvasSize.height - 6,
        canvasSize.height - bottomControlsInsetPx - 6,
        controlsTop - 6,
      ));
      const right = viewport.panX + (rect.x + rect.w) * viewport.zoom;
      const cropTop = viewport.panY + rect.y * viewport.zoom;
      const cropBottom = viewport.panY + (rect.y + rect.h) * viewport.zoom;
      const below = cropBottom + 10;
      const above = cropTop - size.height - 10;
      const maxTop = Math.max(6, safeBottom - size.height);
      const preferredTop = below + size.height <= safeBottom ? below : above >= 6 ? above : 6;

      strip.style.left = `${Math.min(Math.max(right - size.width, 6), Math.max(6, canvasSize.width - size.width - 6))}px`;
      strip.style.top = `${Math.min(Math.max(preferredTop, 6), maxTop)}px`;
    };

    place();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(place);
    observer.observe(strip);
    if (bottomControls) observer.observe(bottomControls);
    return () => observer.disconnect();
  }, [rect.x, rect.y, rect.w, rect.h, canvasSize.width, canvasSize.height, viewport.panX, viewport.panY, viewport.zoom, bottomControlsInsetPx]);

  return (
    <div
      className="absolute z-20 flex w-[420px] max-w-[calc(100%-12px)] items-center gap-2 rounded border border-border bg-panel p-1 shadow-xl shadow-black/30"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      ref={stripRef}
      style={{ left: 6, top: 6 }}
    >
      <div
        className="min-w-0 flex-1 overflow-x-auto"
        data-crop-geometry-scroll="true"
        onKeyDown={(event) => {
          const input = event.target;
          if (!(input instanceof HTMLInputElement) || input.type !== 'number'
            || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
            || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
            || (event.key !== 'Enter' && event.key !== 'Escape')) return;

          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          if (event.key === 'Escape') {
            onCancel();
            return;
          }

          // Finite entries already pass through preview clamping; an unfinished number must stay editable.
          if (input.value.trim() === '' || input.validity.badInput || !Number.isFinite(input.valueAsNumber)) return;
          onApply(rect);
        }}
        onTouchCancel={() => { touchStartRef.current = null; }}
        onTouchEnd={() => { touchStartRef.current = null; }}
        onTouchMove={(event) => {
          const start = touchStartRef.current;
          const touch = event.touches[0];
          const scroller = geometryScrollRef.current;
          if (start && touch && scroller) {
            scroller.scrollLeft = start.scrollLeft + start.x - touch.clientX;
          }
        }}
        onTouchStart={(event) => {
          const touch = event.touches[0];
          const scroller = geometryScrollRef.current;
          if (touch && scroller) {
            touchStartRef.current = { x: touch.clientX, scrollLeft: scroller.scrollLeft };
          }
        }}
        ref={geometryScrollRef}
      >
        <div className="flex w-max items-center gap-2 border-r border-border pr-2">
          <CropGeometryInput
            label="X"
            max={Math.max(0, documentSize.width - rect.w)}
            onValue={(x) => onRectChange({ ...rect, x })}
            value={Math.round(rect.x)}
          />
          <CropGeometryInput
            label="Y"
            max={Math.max(0, documentSize.height - rect.h)}
            onValue={(y) => onRectChange({ ...rect, y })}
            value={Math.round(rect.y)}
          />
          <CropGeometryInput
            label="W"
            max={documentSize.width}
            onValue={(w) => onRectChange({ ...rect, w }, 'width')}
            value={Math.round(rect.w)}
          />
          <CropGeometryInput
            label="H"
            max={documentSize.height}
            onValue={(h) => onRectChange({ ...rect, h }, 'height')}
            value={Math.round(rect.h)}
          />
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Tooltip content="Apply crop (Enter)" side="top">
          <IconButton
            className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
            label="Apply crop"
            onClick={() => onApply(rect)}
            size="sm"
          >
            <Check aria-hidden="true" className="h-3.5 w-3.5" />
          </IconButton>
        </Tooltip>
        <Tooltip content="Cancel crop (Esc)" side="top">
          <IconButton
            className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
            label="Cancel crop"
            onClick={onCancel}
            size="sm"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </IconButton>
        </Tooltip>
      </div>
    </div>
  );
}
