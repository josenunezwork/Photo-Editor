import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';

import { Check, X } from 'lucide-react';

import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import type { RectShape } from '@/model/Selection';
import { IconButton, Tooltip } from '@/ui/primitives';
import { CropGeometryInput } from '@/ui/canvas/geometry/rectTransform';
import { cropActionStripCopy } from './cropActionStripCopy';

export interface CropPreviewCompletion {
  apply: () => boolean;
  focusGeometry?: () => boolean;
}

interface CropActionStripProps {
  /** React 18 reserves ref on the lazy wrapper, so the completion handle travels as a prop. */
  completionRef?: MutableRefObject<CropPreviewCompletion | null>;
  rect: RectShape;
  canvasSize: CanvasSize;
  documentSize: { width: number; height: number };
  viewport: Viewport;
  bottomControlsInsetPx: number;
  canvasFocusRef: MutableRefObject<HTMLElement | null>;
  onRectChange: (rect: RectShape, edge?: 'width' | 'height') => void;
  onApply: (rect: RectShape) => boolean;
  onCancel: () => boolean;
  angle?: number;
  constrain?: boolean;
  drawing?: boolean;
  straightenDisabled?: boolean;
  onAngleChange?: (angle: number) => void;
  onConstrainChange?: (constrain: boolean) => void;
  onDrawHorizon?: () => void;
  onAuto?: () => Promise<boolean | null>;
}

export const CropActionStrip = forwardRef<CropPreviewCompletion, CropActionStripProps>(function CropActionStrip({
  rect,
  canvasSize,
  documentSize,
  viewport,
  bottomControlsInsetPx,
  canvasFocusRef,
  completionRef,
  onRectChange,
  onApply,
  onCancel,
  angle = 0, constrain = true, drawing = false, straightenDisabled = false, onAngleChange, onConstrainChange, onDrawHorizon, onAuto,
}, forwardedCompletionRef) {
  const stripRef = useRef<HTMLDivElement>(null);
  const geometryScrollRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; scrollLeft: number } | null>(null);
  const [finishFields, setFinishFields] = useState(false);
  const [analysing, setAnalysing] = useState(false);
  const [autoMessage, setAutoMessage] = useState('');

  const applyPreview = (returnFocus: boolean) => {
    const strip = stripRef.current;
    if (!strip?.isConnected) return false;
    const fields = Array.from(strip.querySelectorAll<HTMLInputElement>('input[type="number"]'));
    const complete = fields.length === 4 && fields.every((field) => (
      field.value.trim() !== '' && !field.validity.badInput && Number.isFinite(field.valueAsNumber)
    ));
    if (!complete) {
      setFinishFields(true);
      return false;
    }
    const exited = onApply(rect);
    if (exited && returnFocus && canvasFocusRef.current?.isConnected) {
      canvasFocusRef.current.focus({ preventScroll: true });
    }
    return exited;
  };
  const cancelPreview = () => {
    if (!stripRef.current?.isConnected) return;
    if (onCancel() && canvasFocusRef.current?.isConnected) {
      canvasFocusRef.current.focus({ preventScroll: true });
    }
  };
  useImperativeHandle(completionRef ?? forwardedCompletionRef, () => ({
    apply: () => applyPreview(false),
    focusGeometry: () => {
      const field = stripRef.current?.querySelector<HTMLInputElement>('input[type="number"]');
      if (!field?.isConnected) return false;
      field.focus({ preventScroll: true });
      return globalThis.document.activeElement === field;
    },
  }));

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
      aria-label={cropActionStripCopy.preview}
      className="absolute z-20 flex w-[420px] max-w-[calc(100%-12px)] flex-col gap-1 rounded border border-border bg-panel p-1 shadow-xl shadow-black/30"
      data-crop-preview="true"
      onChangeCapture={() => setFinishFields(false)}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest('button') && (event.key === 'Enter' || event.key === ' ')) {
          event.stopPropagation();
          return;
        }
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
          || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== 'Escape' && (event.key !== 'Enter' || !(target instanceof HTMLInputElement) || (target.type !== 'number' && target.type !== 'range'))) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (event.key === 'Escape') cancelPreview();
        else applyPreview(true);
      }}
      ref={stripRef}
      role="group"
      style={{ left: 6, top: 6 }}
    >
      <div className="flex w-full items-center gap-2">
        <div
          className="min-w-0 flex-1 overflow-x-auto"
          data-crop-geometry-scroll="true"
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
              accessibleLabel={cropActionStripCopy.x}
              label="X"
              max={Math.max(0, documentSize.width - rect.w)}
              onValue={(x) => onRectChange({ ...rect, x })}
              value={Math.round(rect.x)}
            />
            <CropGeometryInput
              accessibleLabel={cropActionStripCopy.y}
              label="Y"
              max={Math.max(0, documentSize.height - rect.h)}
              onValue={(y) => onRectChange({ ...rect, y })}
              value={Math.round(rect.y)}
            />
            <CropGeometryInput
              accessibleLabel={cropActionStripCopy.width}
              label="W"
              max={documentSize.width}
              onValue={(w) => onRectChange({ ...rect, w }, 'width')}
              value={Math.round(rect.w)}
            />
            <CropGeometryInput
              accessibleLabel={cropActionStripCopy.height}
              label="H"
              max={documentSize.height}
              onValue={(h) => onRectChange({ ...rect, h }, 'height')}
              value={Math.round(rect.h)}
            />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Tooltip content={cropActionStripCopy.applyHint} side="top">
            <IconButton
              className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              label={cropActionStripCopy.apply}
              onClick={() => applyPreview(true)}
              size="sm"
            >
              <Check aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
          <Tooltip content={cropActionStripCopy.cancelHint} side="top">
            <IconButton
              className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
              label={cropActionStripCopy.cancel}
              onClick={cancelPreview}
              size="sm"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </IconButton>
          </Tooltip>
        </div>
      </div>
      {onAngleChange ? <div className="flex flex-wrap items-center gap-2 border-t border-border px-1 pt-1 text-[11px]">
        <label className="flex w-full items-center gap-2">
          {cropActionStripCopy.straighten}
          <input aria-label={cropActionStripCopy.straighten} className="min-w-12 flex-1 accent-accent" disabled={straightenDisabled} max="45" min="-45" onChange={event => onAngleChange(Number(event.target.value) * Math.PI / 180)} step="0.1" type="range" value={angle * 180 / Math.PI} />
          <output className="w-12 shrink-0 text-right tabular-nums">{(angle * 180 / Math.PI).toFixed(1)}°</output>
        </label>
        <button className="focus-ring rounded border border-border px-2 py-1 disabled:opacity-40" disabled={analysing || straightenDisabled} onClick={() => {
          setAnalysing(true);
          void onAuto?.().then(result => { if (result !== null) setAutoMessage(result ? cropActionStripCopy.autoProposed : cropActionStripCopy.autoNone); }).catch(() => setAutoMessage(cropActionStripCopy.autoFailed)).finally(() => setAnalysing(false));
        }} title={cropActionStripCopy.autoHint} type="button">{cropActionStripCopy.auto}{analysing ? '…' : ''}</button>
        <button aria-pressed={drawing} className="focus-ring rounded border border-border px-2 py-1 disabled:opacity-40" disabled={straightenDisabled} onClick={onDrawHorizon} type="button">{cropActionStripCopy.draw}</button>
        <label className="flex items-center gap-1"><input checked={constrain} onChange={event => onConstrainChange?.(event.target.checked)} type="checkbox" />{cropActionStripCopy.constrain}</label>
        {straightenDisabled || drawing || autoMessage ? <p className="w-full text-secondary" role="status">{straightenDisabled ? cropActionStripCopy.unsupported : drawing ? cropActionStripCopy.drawing : autoMessage}</p> : null}
      </div> : null}
      {finishFields ? <p className="w-full px-1 text-[11px] text-secondary" role="status">{cropActionStripCopy.finishFields}</p> : null}
    </div>
  );
});
