import { create } from 'zustand';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { VectorContent, VectorShape } from '@/model/VectorContent';

export interface ReadyShapeKnobMeta {
  readonly label: string;
  readonly tooltip: string;
  readonly min: number;
  readonly max: number;
  readonly start: number;
  readonly unit?: string;
}

export interface ReadyShapeGrip {
  readonly ref: { readonly shapeIndex: number; readonly subpathIndex: -1; readonly anchorIndex: number };
  readonly documentPoint: Point;
  readonly label: string;
}

/** Operations supplied once the lazy ready-shapes chunk loads; kept behind a dynamic import so boot carries no drawings. */
export interface ReadyShapesRuntime {
  readonly knobsOf: (shape: VectorShape) => { readonly key: string; readonly name: string; readonly knobs: readonly ReadyShapeKnobMeta[]; readonly values: readonly number[] } | null;
  readonly retune: (shape: VectorShape, values: readonly number[]) => VectorShape | null;
  readonly grips: (layer: Layer, content: VectorContent, zoom: number) => readonly ReadyShapeGrip[];
  readonly dragGrip: (content: VectorContent, shapeIndex: number, gripIndex: number, sourcePoint: Point) => {
    readonly content: VectorContent;
    readonly key: string;
    readonly values: readonly number[];
    readonly readout: string;
  } | null;
}

/** Live handle drag in the Shape tool's frame: painted active with its readout pill until pointer-up or Escape. */
export interface ReadyShapeHandleDrag {
  readonly layerId: string;
  readonly ref: ReadyShapeGrip['ref'];
  readonly pointer: Point;
  readonly readout: string;
}

export const useReadyShapeRuntime = create<{
  readonly runtime: ReadyShapesRuntime | null;
  readonly handleDrag: ReadyShapeHandleDrag | null;
}>(() => ({ runtime: null, handleDrag: null }));

let loading = false;

export function installReadyShapesRuntime(runtime: ReadyShapesRuntime): void {
  if (useReadyShapeRuntime.getState().runtime === runtime) return;
  useReadyShapeRuntime.setState({ runtime });
}

/** Loads the drawings chunk on first need (e.g. selecting a ready shape from a saved file before opening the menu). */
export function ensureReadyShapesLoaded(): void {
  if (useReadyShapeRuntime.getState().runtime || loading) return;
  loading = true;
  void import('@/lib/vector/readyShapes').then((module) => {
    installReadyShapesRuntime({
      knobsOf: module.knobsOfReadyShape,
      retune: module.retunedReadyShape,
      grips: module.readyShapeGrips,
      dragGrip: module.dragReadyShapeGrip,
    });
  }).catch(() => {
    loading = false;
  });
}

/** Synchronous access to the ready-shapes runtime when loaded; schedules the lazy load once if not. */
export function readyShapesRuntime(): ReadyShapesRuntime | null {
  const { runtime } = useReadyShapeRuntime.getState();
  if (!runtime) ensureReadyShapesLoaded();
  return runtime;
}

export function setReadyShapeHandleDrag(handleDrag: ReadyShapeHandleDrag | null): void {
  useReadyShapeRuntime.setState({ handleDrag });
}
