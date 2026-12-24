import { useEffect, useRef, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { bakeCurve } from '@/engine/ops/curveMath';
import { srgbToLinearChannel } from '@/lib/color/color';
import { documentToSourcePoint } from '@/lib/layer/layerTransform';
import type { CurveChannel, CurveMap } from '@/model/AdjustmentNode';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore, type ScopeSourceData } from '@/state/editorStore';
import { CURVE_EDIT_COPY } from './levelsAndCurvesCopy';
import type { useCurvePointEditing } from './useCurvePointEditing';

type Editing = ReturnType<typeof useCurvePointEditing>;

function mappedTone(points: CurveMap[CurveChannel], x: number): number {
  const lut = bakeCurve(points);
  const index = Math.min(254, Math.floor(x * 255));
  const fraction = x * 255 - index;
  return lut[index]! * (1 - fraction) + lut[index + 1]! * fraction;
}

/** RGB maps run before the combined curve in the Curves shader. */
export function curveSampleTone(sample: ScopeSourceData, x: number, y: number, channel: CurveChannel, curves: CurveMap, linear: boolean): number | null {
  if (x < 0 || y < 0 || x >= 1 || y >= 1) return null;
  const offset = (Math.floor(y * sample.height) * sample.width + Math.floor(x * sample.width)) * 4;
  const alpha = sample.data[offset + 3];
  if (!alpha) return null;
  // Alpha is always linear and independent of the RGB channel curves.
  if (channel === 'alpha') return alpha / 255;
  const values = [0, 1, 2].map(index => {
    const value = sample.data[offset + index]! / 255;
    return linear ? srgbToLinearChannel(value) : value;
  });
  if (channel === 'red') return values[0]!;
  if (channel === 'green') return values[1]!;
  if (channel === 'blue') return values[2]!;
  return 0.2126 * mappedTone(curves.red, values[0]!)
    + 0.7152 * mappedTone(curves.green, values[1]!)
    + 0.0722 * mappedTone(curves.blue, values[2]!);
}

export function CurvePhotoPicker({ curves, editing, layer, sample, linear, onClose }: {
  curves: CurveMap; editing: Editing; layer: Layer; sample: ScopeSourceData; linear: boolean; onClose: () => void;
}) {
  const drag = useRef<{ pointerId: number; x: number; y: number; clientY: number } | null>(null);
  const overlay = useRef<HTMLDivElement | null>(null);
  const owner = useRef({ editing, onClose });
  owner.current = { editing, onClose };
  useEffect(() => {
    overlay.current?.focus();
    const cancel = () => {
      if (drag.current) owner.current.editing.finishPointer(drag.current.pointerId, true);
      drag.current = null;
    };
    const leaveWindow = () => { cancel(); owner.current.onClose(); };
    window.addEventListener('blur', leaveWindow);
    return () => { window.removeEventListener('blur', leaveWindow); cancel(); };
  }, []);
  const workspace = document.getElementById('canvas-workspace');
  if (!workspace) return null;
  const finish = (event: PointerEvent<HTMLDivElement>, cancel = false) => {
    event.stopPropagation();
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    editing.finishPointer(event.pointerId, cancel);
    onClose();
  };
  return createPortal(<div
    aria-label={CURVE_EDIT_COPY.picker} aria-description={CURVE_EDIT_COPY.pickerHelp}
    className="focus-ring absolute inset-0 z-[16] cursor-crosshair touch-none"
    ref={overlay} data-curve-photo-picker="true" data-automation-workspace-host="true" role="group" tabIndex={-1}
    onPointerDown={event => {
      event.stopPropagation();
      if (event.button !== 0 || drag.current) return;
      event.preventDefault();
      const state = useEditorStore.getState();
      const rect = workspace.getBoundingClientRect();
      const point = { x: (event.clientX - rect.left - state.viewport.panX) / state.viewport.zoom,
        y: (event.clientY - rect.top - state.viewport.panY) / state.viewport.zoom };
      const sourcePoint = layer.type === 'raster' ? documentToSourcePoint(layer, point) : point;
      const size = layer.type === 'raster' ? layerSourceSize(layer) : { w: state.document?.width ?? 1, h: state.document?.height ?? 1 };
      const x = curveSampleTone(sample, sourcePoint.x / size.w, sourcePoint.y / size.h, editing.channel, curves, linear);
      if (x === null) return;
      event.currentTarget.focus();
      const existing = editing.points.find(entry => Math.abs(entry.x - x) <= 2 / 255);
      const y = existing?.y ?? mappedTone(curves[editing.channel], x);
      const started = existing?.id ? editing.startPointer(existing.id, event.pointerId)
        : editing.addPointer({ x, y }, event.pointerId);
      if (!started) return;
      drag.current = { pointerId: event.pointerId, x: existing?.x ?? x, y, clientY: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      event.stopPropagation();
      const start = drag.current;
      if (start?.pointerId === event.pointerId) {
        editing.movePointer(event.pointerId, { x: start.x, y: start.y + (start.clientY - event.clientY) / 255 });
      }
    }}
    onPointerUp={event => finish(event)}
    onPointerCancel={event => finish(event, true)}
    onLostPointerCapture={event => finish(event, true)}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (drag.current) editing.finishPointer(drag.current.pointerId, true);
      drag.current = null;
      onClose();
    }}
  ><p className="pointer-events-none absolute left-1/2 top-8 max-w-sm -translate-x-1/2 rounded border border-border bg-panel px-3 py-2 text-[12px] leading-4 text-primary shadow-lg">{CURVE_EDIT_COPY.pickerHelp}</p></div>, workspace);
}
