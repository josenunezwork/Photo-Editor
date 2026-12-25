import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { bakeCurve } from '@/engine/ops/curveMath';
import { srgbToLinearChannel } from '@/lib/color/color';
import { documentToSourcePoint } from '@/lib/layer/layerTransform';
import type { CurveChannel, CurveMap } from '@/model/AdjustmentNode';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore, type ScopeSourceData } from '@/state/editorStore';
import { CURVE_EDIT_COPY } from './levelsAndCurvesCopy';
import { PhotoPickSurface, photoPointAt } from './PhotoPickSurface';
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

/** Stays on from tone to tone: a second drag that fell through to the Move tool would shift the photo itself. */
export function CurvePhotoPicker({ curves, editing, layer, sample, linear, onClose, onTone }: {
  curves: CurveMap; editing: Editing; layer: Layer; sample: ScopeSourceData; linear: boolean; onClose: () => void;
  /** The place on the curve of the tone under the pointer; null when there is none. */
  onTone: (at: { x: number; y: number } | null) => void;
}) {
  const drag = useRef<{ pointerId: number; x: number; y: number; clientY: number } | null>(null);
  const [used, setUsed] = useState(false);
  const owner = useRef({ editing, onTone });
  owner.current = { editing, onTone };
  const release = (cancel: boolean) => {
    const held = drag.current;
    drag.current = null;
    if (held) owner.current.editing.finishPointer(held.pointerId, cancel);
  };
  const releaseRef = useRef(release);
  releaseRef.current = release;
  useEffect(() => {
    const leaveWindow = () => releaseRef.current(true);
    window.addEventListener('blur', leaveWindow);
    return () => { window.removeEventListener('blur', leaveWindow); leaveWindow(); owner.current.onTone(null); };
  }, []);
  const toneAt = (event: PointerEvent, workspace: HTMLElement) => {
    const point = photoPointAt(workspace, event);
    const { document } = useEditorStore.getState();
    const sourcePoint = layer.type === 'raster' ? documentToSourcePoint(layer, point) : point;
    const size = layer.type === 'raster' ? layerSourceSize(layer) : { w: document?.width ?? 1, h: document?.height ?? 1 };
    return curveSampleTone(sample, sourcePoint.x / size.w, sourcePoint.y / size.h, editing.channel, curves, linear);
  };
  return <PhotoPickSurface
    busy={() => drag.current !== null}
    data-curve-photo-picker="true"
    description={CURVE_EDIT_COPY.pickerKeys}
    hint={used ? null : CURVE_EDIT_COPY.pickerHelp}
    label={CURVE_EDIT_COPY.picker}
    onClose={onClose}
    onEscape={() => release(true)}
    onPointerCancel={event => { if (drag.current?.pointerId === event.pointerId) release(true); }}
    onPointerDown={(event, workspace) => {
      if (drag.current) return;
      const x = toneAt(event, workspace);
      if (x === null) return;
      event.currentTarget.focus();
      const existing = editing.points.find(entry => Math.abs(entry.x - x) <= 2 / 255);
      const y = existing?.y ?? mappedTone(curves[editing.channel], x);
      const started = existing?.id ? editing.startPointer(existing.id, event.pointerId)
        : editing.addPointer({ x, y }, event.pointerId);
      if (!started) return;
      onTone(null);
      setUsed(true);
      drag.current = { pointerId: event.pointerId, x: existing?.x ?? x, y, clientY: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerLeave={() => onTone(null)}
    onPointerMove={(event, workspace) => {
      const start = drag.current;
      if (!start) {
        const x = toneAt(event, workspace);
        onTone(x === null ? null : { x, y: mappedTone(curves[editing.channel], x) });
      } else if (start.pointerId === event.pointerId) {
        editing.movePointer(event.pointerId, { x: start.x, y: start.y + (start.clientY - event.clientY) / 255 });
      }
    }}
    onPointerUp={event => { if (drag.current?.pointerId === event.pointerId) release(false); }}
  />;
}
