import { create } from 'zustand';
import type { ReadyShapeKnobMeta } from '@/lib/vector/readyShapeRuntime';
import type { VectorPath, VectorReadyShape } from '@/model/VectorContent';

type Box = { x: number; y: number; w: number; h: number };

/** A ready shape picked in the Shape tool's menu: what the next drag draws until a plain kind is picked again. */
export interface ArmedReadyShape {
  readonly key: string;
  /** Present for built-in shapes (stored in `VectorShape.ready`); absent for saved My Shapes. */
  readonly readyKey?: string;
  readonly name: string;
  /** Width over height: a plain drag keeps it, Shift frees it. */
  readonly aspect: number;
  /** The shape's own numbers, set in the options row before drawing: a star's points, a bubble's tail. */
  readonly knobs: readonly ReadyShapeKnobMeta[];
  readonly pathIn: (rect: Box, values: readonly number[]) => VectorPath;
}

/**
 * Kept in memory only, never in the saved tool options: the drawing lives in the menu's own chunk, which this file
 * must not import, so after a reload the plain kind the options remember is what the tool draws.
 */
export const useReadyShapeArm = create<{
  readonly armed: ArmedReadyShape | null;
  readonly values: readonly number[];
  /** Layer selected when `armed` was chosen: staying on it shows the next shape's knobs; picking another layer edits that layer. */
  readonly armedOverLayerId: string | null;
}>(() => ({ armed: null, values: [], armedOverLayerId: null }));

/** Each shape's numbers as last set, for this visit: a star set to seven points stays at seven when picked again. */
const lastValues = new Map<string, readonly number[]>();

export function rememberReadyShapeValues(key: string, values: readonly number[]): void {
  const copy = [...values];
  lastValues.set(key, copy);
  if (useReadyShapeArm.getState().armed?.key === key) useReadyShapeArm.setState({ values: copy });
}

export function armReadyShape(shape: ArmedReadyShape | null, overLayerId: string | null = null): void {
  useReadyShapeArm.setState({
    armed: shape,
    values: shape ? lastValues.get(shape.key) ?? shape.knobs.map((knob) => knob.start) : [],
    armedOverLayerId: shape ? overLayerId : null,
  });
}

export function clearArmedOverLayer(): void {
  if (useReadyShapeArm.getState().armedOverLayerId !== null) useReadyShapeArm.setState({ armedOverLayerId: null });
}

export function setReadyShapeKnob(index: number, value: number): void {
  const { armed, values } = useReadyShapeArm.getState();
  if (!armed) return;
  const next = values.map((each, at) => (at === index ? value : each));
  lastValues.set(armed.key, next);
  useReadyShapeArm.setState({ values: next });
}

/** The armed shape's path, name and persisted parameters for a drag box, or null when a plain kind is drawn. */
export function armedReadyShapePath(rect: Box): { path: VectorPath; name: string; ready?: VectorReadyShape } | null {
  const { armed, values } = useReadyShapeArm.getState();
  if (!armed) return null;
  const ready = armed.readyKey ? { key: armed.readyKey, values: [...values], box: { x: rect.x, y: rect.y, w: rect.w, h: rect.h } } : undefined;
  return { path: armed.pathIn(rect, values), name: armed.name, ...(ready ? { ready } : {}) };
}

/** The drag box for an armed shape: its own proportion from the press point, unless Shift frees it; Alt draws from the middle. */
export function readyShapeDragBox(aspect: number, start: { x: number; y: number }, current: { x: number; y: number }, shiftKey: boolean, altKey: boolean): Box {
  let dx = current.x - start.x;
  let dy = current.y - start.y;
  if (!shiftKey) {
    const w = Math.max(Math.abs(dx), Math.abs(dy) * aspect);
    dx = (dx < 0 ? -1 : 1) * w;
    dy = (dy < 0 ? -1 : 1) * (w / aspect);
  }
  const x0 = altKey ? start.x - dx : start.x;
  const y0 = altKey ? start.y - dy : start.y;
  const x1 = start.x + dx, y1 = start.y + dy;
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
}
