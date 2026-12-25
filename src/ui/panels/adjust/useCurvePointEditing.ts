import { useEffect, useRef, useState, type ChangeEvent, type CompositionEvent, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { normalizedPoints } from '@/engine/ops/curveMath';
import { clampFinite } from '@/lib/mathUtils';
import { isScrubGesture, scrubValue } from '@/lib/shell/scrub';
import type { CurveChannel, CurveControlPoint, CurveMap } from '@/model/AdjustmentNode';
import { useEditorStore } from '@/state/editorStore';
import type { EffectDraftToken } from '@/state/effectDraft';
import { admitCurvePoints, curveCoordinateValue, curveMovement, type CurveCoordinate } from './curvePointEditModel';
import { CURVE_EDIT_COPY } from './levelsAndCurvesCopy';
import type { EffectGesture, EffectGestureFactory } from './useEffectDraftGesture';

interface NumericEdit {
  axis: CurveCoordinate;
  element: HTMLInputElement;
  text: string;
  composing: boolean;
  finishOnCompositionEnd: boolean;
}

interface PointEdit {
  mode: 'numeric' | 'keyboard' | 'pointer' | 'discrete';
  pointId: string | null;
  before: CurveMap;
  curves: CurveMap;
  handle: EffectGesture<CurveMap> | null;
  token: EffectDraftToken | null;
  keys: Set<string>;
  pointerId?: number;
  numeric?: NumericEdit;
  attempted: boolean;
  candidateRejected: boolean;
  refused: boolean;
  busy: boolean;
}

/**
 * Tone fields speak the 0-255 levels every GIMP or Photoshop user expects, while Levels and
 * Curves keep storing 0-1. The conversion happens only at the text field: shown values are
 * rounded to one decimal for reading, and a typed level is divided by 255 on the way in, so the
 * stored map and the 1/255 arrow steps stay exact.
 */
export const TONE_LEVEL_MAX = 255;

/** A stored 0-1 tone value as the level a field shows (one decimal at most). */
export function toneLevel(value: number): number {
  return Math.round(value * TONE_LEVEL_MAX * 10) / 10;
}

export function formatToneLevel(value: number): string {
  return String(toneLevel(value));
}

/** A typed 0-255 level as the stored 0-1 value. */
export function storedToneValue(level: number): number {
  return level / TONE_LEVEL_MAX;
}

/** Own one Curves interaction; native handles alone decide publication and rollback. */
export function useCurvePointEditing(curves: CurveMap, createGesture: EffectGestureFactory<CurveMap>) {
  const [channel, setChannel] = useState<CurveChannel>('value');
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [numeric, setNumeric] = useState<NumericEdit | null>(null);
  const session = useRef<PointEdit | null>(null);
  const compositionOwner = useRef<PointEdit | null>(null);
  const numericDrag = useRef<{ pointerId: number; x: number; axis: CurveCoordinate; point: CurveControlPoint; active: boolean } | null>(null);
  const current = useRef(curves);
  const finishRef = useRef<(() => boolean) | null>(null);
  current.current = curves;
  useEffect(() => {
    const leaveWindow = () => {
      if (session.current?.mode === 'keyboard') finishRef.current?.();
    };
    window.addEventListener('blur', leaveWindow);
    return () => {
      window.removeEventListener('blur', leaveWindow);
      // Hiding Curves mid-edit must not leave its draft open and the document locked.
      const handle = session.current?.handle;
      session.current = null;
      compositionOwner.current = null;
      try { handle?.cancel(); } catch { /* Native recovery owns a refused cancel. */ }
    };
  }, []);

  const clear = () => { session.current = null; compositionOwner.current = null; setNumeric(null); };
  const refuse = () => { setFeedback(CURVE_EDIT_COPY.refused); return false; };
  const retired = (edit: PointEdit): boolean => {
    // A recovery action can settle the opaque handle elsewhere. Observe identity
    // only; never use this token to invoke a native mutation.
    if (!edit.token || useEditorStore.getState().effectDraft?.token === edit.token) return false;
    clear();
    setFeedback(CURVE_EDIT_COPY.changed);
    return true;
  };
  const finish = (cancel = false): boolean => {
    const edit = session.current;
    if (!edit) return true;
    if (edit.busy) return false;
    if (retired(edit)) return false;
    if (edit.numeric?.composing && !cancel) return false;
    const discard = cancel || (!!edit.numeric && (edit.candidateRejected || curveCoordinateValue(edit.numeric.text) === null));
    if (!discard && edit.refused) return false;
    edit.keys.clear();
    edit.busy = true;
    try {
      const settled = !edit.handle || (discard ? edit.handle.cancel() : edit.handle.commit());
      if (session.current !== edit) return false;
      if (!settled) return refuse();
      if (edit.handle) current.current = discard ? edit.before : edit.curves;
      clear();
      if (discard) setFeedback('');
      return true;
    } catch {
      return refuse();
    } finally {
      edit.busy = false;
    }
  };
  finishRef.current = finish;
  const open = (mode: PointEdit['mode'], pointId: string | null): PointEdit => {
    const edit: PointEdit = {
      mode, pointId, before: current.current, curves: current.current,
      handle: null, token: null, keys: new Set(), attempted: false, candidateRejected: false, refused: false, busy: false,
    };
    session.current = edit;
    return edit;
  };
  const acquire = (edit: PointEdit): boolean => {
    if (edit.attempted) return edit.handle !== null;
    edit.attempted = true;
    edit.busy = true;
    try {
      edit.handle = createGesture();
      edit.token = edit.handle ? useEditorStore.getState().effectDraft?.token ?? null : null;
      if (edit.handle) return session.current === edit;
    } catch { /* A refused Begin leaves native recovery in charge. */ }
    finally { edit.busy = false; }
    edit.refused = true;
    return refuse();
  };
  const preview = (edit: PointEdit, nextPoints: CurveControlPoint[], allChannels = false): boolean => {
    if (session.current !== edit || edit.busy || retired(edit)) return false;
    const candidate = admitCurvePoints(edit.curves, channel, nextPoints);
    if (!candidate.ok) {
      edit.candidateRejected = true;
      setFeedback(candidate.reason === 'limit' ? CURVE_EDIT_COPY.limit : CURVE_EDIT_COPY.invalid);
      return false;
    }
    if (allChannels) {
      const points = normalizedPoints(nextPoints);
      candidate.curves = { value: points, red: points, green: points, blue: points, alpha: points };
    }
    edit.candidateRejected = false;
    if (!acquire(edit) || session.current !== edit) return false;
    edit.busy = true;
    try {
      const previewed = edit.handle?.preview(candidate.curves) ?? false;
      if (session.current !== edit) return false;
      if (!previewed) {
        edit.refused = true;
        return refuse();
      }
      edit.curves = candidate.curves;
      current.current = candidate.curves;
      edit.refused = false;
      setFeedback('');
      return true;
    } catch {
      edit.refused = true;
      return refuse();
    } finally {
      edit.busy = false;
    }
  };
  const patch = (edit: PointEdit, value: Partial<CurveControlPoint>): boolean => {
    const points = normalizedPoints(edit.curves[channel]);
    const index = points.findIndex(point => point.id === edit.pointId);
    if (index < 0) return refuse();
    const target = points[index]!;
    // Endpoints anchor the [0, 1] domain; moving their X off 0 or 1 makes normalizedPoints synthesize an extra endpoint.
    const lockedX = index === 0 ? 0 : index === points.length - 1 ? 1 : null;
    const nextX = lockedX ?? clampFinite(value.x ?? target.x, 0, 1);
    const nextY = clampFinite(value.y ?? target.y, 0, 1);
    if (nextX === target.x && nextY === target.y && !edit.candidateRejected && !edit.refused) return true;
    return preview(edit, points.map((point, pointIndex) => pointIndex === index ? {
      ...point, x: nextX, y: nextY,
    } : point));
  };
  const selectPoint = (id: string): boolean => {
    if (session.current?.pointId === id && session.current.mode !== 'numeric') {
      setSelectedPointId(id);
      return true;
    }
    if (id === selectedPointId) return true;
    if (!finish()) return false;
    if (!normalizedPoints(current.current[channel]).some(point => point.id === id)) return false;
    setSelectedPointId(id);
    return true;
  };
  const changeChannel = (next: CurveChannel) => {
    if (next === channel || !finish()) return;
    setChannel(next); setSelectedPointId(null); setFeedback('');
  };
  const updatePoints = (update: (points: CurveControlPoint[]) => CurveControlPoint[] | null, selected: string | null, allChannels = false): boolean => {
    if (!finish()) return false;
    const points = update(normalizedPoints(current.current[channel]));
    if (!points) return false;
    const targets = allChannels ? Object.values(current.current) : [current.current[channel]];
    const next = normalizedPoints(points);
    if (targets.every(target => {
      const before = normalizedPoints(target);
      return before.length === next.length && before.every((point, index) => point.x === next[index]!.x && point.y === next[index]!.y);
    })) {
      setSelectedPointId(selected);
      return true;
    }
    const edit = open('discrete', null);
    if (!preview(edit, points, allChannels)) {
      // Admission before Begin owns no native work and must not block a correction.
      if (!edit.handle) clear();
      return false;
    }
    if (!finish()) return false;
    setSelectedPointId(selected);
    return true;
  };
  const deletePoint = (id: string | null) => updatePoints(points => {
    const index = points.findIndex(point => point.id === id);
    return index > 0 && index < points.length - 1 ? points.filter(point => point.id !== id) : null;
  }, null);
  /** Puts one point back where it changes nothing: an end point in its corner, any other on the straight line. */
  const resetPoint = (id: string) => updatePoints(points => points.map((point, index) =>
    point.id === id ? { ...point, y: index === 0 ? 0 : index === points.length - 1 ? 1 : point.x } : point), id);
  const addPoint = (point: CurveControlPoint | ((points: CurveControlPoint[]) => CurveControlPoint)) => {
    const id = `curve-point-${crypto.randomUUID()}`;
    return updatePoints(points => [...points, { ...(typeof point === 'function' ? point(points) : point), id }], id);
  };
  const startPointer = (id: string, pointerId: number): boolean => {
    if (session.current?.mode === 'pointer' && session.current.pointerId !== undefined) return false;
    if (!finish() || !selectPoint(id)) return false;
    const edit = open('pointer', id);
    if (!acquire(edit)) { clear(); return false; }
    edit.pointerId = pointerId;
    return true;
  };
  const addPointer = (point: CurveControlPoint, pointerId: number): string | null => {
    if (!finish()) return null;
    const id = `curve-point-${crypto.randomUUID()}`;
    const edit = open('pointer', id);
    edit.pointerId = pointerId;
    if (!preview(edit, [...normalizedPoints(edit.curves[channel]), { ...point, id }])) {
      if (!edit.handle) clear();
      return null;
    }
    setSelectedPointId(id);
    return id;
  };
  const removePointer = (pointerId: number): boolean => {
    const edit = session.current;
    if (edit?.mode !== 'pointer' || edit.pointerId !== pointerId) return false;
    const points = normalizedPoints(edit.curves[channel]);
    // Endpoints anchor the domain; only interior points can leave the graph.
    if (edit.pointId === points[0]?.id || edit.pointId === points.at(-1)?.id) return false;
    if (!preview(edit, points.filter(point => point.id !== edit.pointId))) return false;
    setSelectedPointId(null);
    return true;
  };
  /** `null` takes the held point out of the curve; the next position puts it back. It is all one edit. */
  const movePointer = (pointerId: number, point: CurveControlPoint | null) => {
    const edit = session.current;
    if (edit?.mode !== 'pointer' || edit.pointerId !== pointerId) return;
    const points = normalizedPoints(edit.curves[channel]);
    const present = points.some(entry => entry.id === edit.pointId);
    if (point === null) { if (present) removePointer(pointerId); return; }
    if (present) { patch(edit, point); return; }
    if (edit.pointId && preview(edit, [...points, { x: clampFinite(point.x, 0, 1), y: clampFinite(point.y, 0, 1), id: edit.pointId }])) setSelectedPointId(edit.pointId);
  };
  const finishPointer = (pointerId: number, cancel = false) => {
    const edit = session.current;
    if (edit?.mode === 'pointer' && edit.pointerId === pointerId) {
      edit.pointerId = undefined;
      finish(cancel);
    }
  };
  const pointKeyDown = (event: KeyboardEvent<SVGCircleElement>, id: string) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    // Not Space: focus has already picked the point, and Space pans the photo.
    if (event.key === 'Enter') {
      event.preventDefault();
      if (finish()) selectPoint(id);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault(); deletePoint(id); return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (!curveMovement(event.key, { x: 0, y: 0 }, 0)) return;
    event.preventDefault();
    let edit = session.current;
    if (edit?.mode !== 'keyboard' || edit.pointId !== id) {
      // Escape or document Undo ends ownership even while a movement key is held.
      if (event.repeat) return;
      if (!finish() || !selectPoint(id)) return;
      edit = open('keyboard', id);
    }
    edit.keys.add(event.key);
    const point = normalizedPoints(edit.curves[channel]).find(entry => entry.id === id);
    if (point) patch(edit, curveMovement(event.key, point, event.shiftKey ? 10 / 255 : 1 / 255)!);
  };
  const pointKeyUp = (event: KeyboardEvent<SVGCircleElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const edit = session.current;
    if (edit?.mode !== 'keyboard' || !edit.keys.delete(event.key)) return;
    if (edit.keys.size === 0) finish();
  };
  const editorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    if (event.target instanceof HTMLInputElement) return;
    if (event.key === 'Escape' && session.current) {
      event.preventDefault(); event.stopPropagation(); finish(true);
    } else if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z' && session.current) {
      if (!finish()) { event.preventDefault(); event.stopPropagation(); }
    }
  };
  const beginNumeric = (element: HTMLInputElement, axis: CurveCoordinate): PointEdit | null => {
    if (session.current?.numeric?.element === element) return session.current;
    if (!finish() || !selectedPointId) return null;
    const edit = open('numeric', selectedPointId);
    edit.numeric = { element, axis, text: element.value, composing: false, finishOnCompositionEnd: false };
    setNumeric(edit.numeric);
    acquire(edit);
    return edit;
  };
  const numericOwner = (element: HTMLInputElement, axis: CurveCoordinate): PointEdit | null => {
    const edit = session.current;
    if (edit?.mode !== 'numeric' || edit.numeric?.element !== element || edit.numeric.axis !== axis || edit.busy || retired(edit)) return null;
    return edit;
  };
  const changeNumeric = (edit: PointEdit, element: HTMLInputElement, axis: CurveCoordinate, composing?: boolean) => {
    if (numericOwner(element, axis) !== edit || !edit.numeric) return;
    edit.numeric = { ...edit.numeric, text: element.value, composing: composing ?? edit.numeric.composing };
    setNumeric(edit.numeric);
    const value = curveCoordinateValue(edit.numeric.text);
    if (!edit.numeric.composing && value !== null) patch(edit, { [axis]: storedToneValue(value) });
  };
  const numericKeyDown = (event: KeyboardEvent<HTMLInputElement>, axis: CurveCoordinate) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const field = event.currentTarget;
      if (field.readOnly) return;
      const edit = numericOwner(field, axis) ?? (session.current ? null : beginNumeric(field, axis));
      const point = edit && normalizedPoints(edit.curves[channel]).find(entry => entry.id === edit.pointId);
      if (!edit?.numeric || edit.numeric.composing || !point) return;
      // The steps stay in this field's one open edit: Enter or leaving commits them together, Escape drops them.
      const level = curveCoordinateValue(edit.numeric.text) ?? toneLevel(point[axis]);
      const next = clampFinite(level + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1), 0, TONE_LEVEL_MAX);
      edit.numeric = { ...edit.numeric, text: String(Math.round(next * 10) / 10) };
      setNumeric(edit.numeric);
      patch(edit, { [axis]: storedToneValue(next) });
      return;
    }
    if (event.key === 'Escape' || event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      if (finish(event.key === 'Escape')) event.currentTarget.blur();
    }
    // Text Undo remains the browser's input edit; its input event previews the result.
  };
  const finishNumericPointer = (event: PointerEvent<HTMLInputElement>) => {
    const drag = numericDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    numericDrag.current = null;
    if (drag.active) finishPointer(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const numericProps = (axis: CurveCoordinate, point: CurveControlPoint) => ({
    onPointerDown: (event: PointerEvent<HTMLInputElement>) => {
      if (event.button !== 0 || compositionOwner.current || numericDrag.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      numericDrag.current = { pointerId: event.pointerId, x: event.clientX, axis, point: { ...point }, active: false };
    },
    onPointerMove: (event: PointerEvent<HTMLInputElement>) => {
      const drag = numericDrag.current;
      if (!drag || drag.pointerId !== event.pointerId || !(event.buttons & 1) || compositionOwner.current) return;
      const dx = event.clientX - drag.x;
      if (!drag.active) {
        if (!isScrubGesture(dx, 0)) return;
        if (!drag.point.id || !startPointer(drag.point.id, drag.pointerId)) { numericDrag.current = null; return; }
        drag.active = true;
      }
      event.preventDefault();
      movePointer(drag.pointerId, { ...drag.point,
        [axis]: scrubValue(drag.point[axis], dx, { min: 0, max: 1, step: 0.001 }, { shift: event.shiftKey, alt: event.altKey }) });
    },
    onPointerUp: finishNumericPointer,
    onPointerCancel: finishNumericPointer,
    onLostPointerCapture: finishNumericPointer,
    value: numeric?.axis === axis ? numeric.text : formatToneLevel(point[axis]),
    'data-draft-active': numeric?.axis === axis ? 'true' : undefined,
    onFocus: (event: FocusEvent<HTMLInputElement>) => { beginNumeric(event.currentTarget, axis); },
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const field = event.currentTarget;
      let edit = numericOwner(field, axis);
      // A scrub on the focused field settles its own transaction and ends the numeric one, while focus stays here.
      // Typing then starts a fresh numeric edit instead of being dropped.
      if (!edit && !session.current && !numericDrag.current?.active && field.ownerDocument.activeElement === field) {
        edit = beginNumeric(field, axis);
      }
      if (edit) changeNumeric(edit, field, axis);
    },
    onCompositionStart: (event: CompositionEvent<HTMLInputElement>) => {
      const edit = numericOwner(event.currentTarget, axis);
      if (!edit) return;
      compositionOwner.current = edit;
      changeNumeric(edit, event.currentTarget, axis, true);
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      const edit = compositionOwner.current;
      if (!edit || numericOwner(event.currentTarget, axis) !== edit || !edit.numeric?.composing) return;
      compositionOwner.current = null;
      const complete = edit.numeric.finishOnCompositionEnd;
      edit.numeric.finishOnCompositionEnd = false;
      changeNumeric(edit, event.currentTarget, axis, false);
      if (complete && session.current === edit) finish();
    },
    onBlur: (event: FocusEvent<HTMLInputElement>) => {
      const drag = numericDrag.current;
      numericDrag.current = null;
      if (drag?.active) finishPointer(drag.pointerId);
      const edit = numericOwner(event.currentTarget, axis);
      if (!edit?.numeric) return;
      if (edit.numeric.composing) edit.numeric.finishOnCompositionEnd = true;
      else finish();
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => numericKeyDown(event, axis),
  });
  const points = normalizedPoints(curves[channel]);
  const selectedIndex = points.findIndex(point => point.id === selectedPointId);
  return {
    channel, points, selectedIndex, selectedPoint: points[selectedIndex] ?? null, feedback,
    changeChannel, selectPoint, addPoint, deletePoint, resetPoint, updatePoints, startPointer, addPointer, movePointer,
    finishPointer, pointKeyDown, pointKeyUp, editorKeyDown, numericProps,
    finishPoint: (id: string) => {
      const edit = session.current;
      if (edit?.pointId === id && (edit.mode === 'keyboard' || edit.mode === 'pointer')) finish();
    },
  };
}
