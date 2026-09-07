import { beginBrushStroke, extendBrushStroke, type BrushOptions, type BrushSample, type BrushStroke } from '@/tools/paint/brush';
import { composeQuickMaskValue } from '@/tools/paint/quickMaskStroke';
import { regionGridIsAdmittedV1 } from './regionMaskAlgebra';

export const REGION_REFINEMENT_MAX_BYTES = 32 * 1024 * 1024;
export const REGION_REFINEMENT_MAX_UNDO = 8;
export interface RegionBrushSettingsV1 { readonly mode: 'add' | 'subtract'; readonly size: number; readonly softness: number; }
export type RegionStrokeInputV1 = 'mouse' | 'touch' | 'pen' | 'keyboard';

/** All retained buffers plus one Float32 stroke are budgeted before allocation. */
export function createRegionRefinementV1(initial: Uint8Array, width: number, height: number) {
  const pixels = width * height;
  if (!regionGridIsAdmittedV1(width, height) || initial.length !== pixels
    || (typeof SharedArrayBuffer !== 'undefined' && initial.buffer instanceof SharedArrayBuffer)) return null;
  // Original + current + preview copy + stroke + at least one undo plane.
  const historyLimit = Math.min(REGION_REFINEMENT_MAX_UNDO, Math.floor(REGION_REFINEMENT_MAX_BYTES / pixels) - 7);
  if (historyLimit < 1) return null;
  let original: Uint8Array = initial.slice();
  let current: Uint8Array = initial.slice();
  let undo: Uint8Array[] = []; let redo: Uint8Array[] = [];
  let stroke: { pointerId: number; input: RegionStrokeInputV1; brush: BrushStroke; settings: BrushOptions; mode: 'add' | 'subtract' } | null = null;
  let settings: RegionBrushSettingsV1 = Object.freeze({ mode: 'add', size: 24, softness: 50 });
  let disposed = false;
  let revision = 0;
  let lastInput: RegionStrokeInputV1 | null = null;
  const validPoint = (point: BrushSample) => Number.isFinite(point.x) && Number.isFinite(point.y)
    && point.x >= 0 && point.y >= 0 && point.x <= width && point.y <= height
    && Number.isFinite(point.pressure) && point.pressure >= 0 && point.pressure <= 1;
  const snapshot = () => {
    const output = current.slice();
    if (stroke?.brush.bounds) {
      const bounds = stroke.brush.bounds;
      for (let y = Math.max(0, bounds.y0); y <= Math.min(height - 1, bounds.y1); y += 1) {
        for (let x = Math.max(0, bounds.x0); x <= Math.min(width - 1, bounds.x1); x += 1) {
          const index = y * width + x;
          output[index] = Math.round(composeQuickMaskValue(current[index]! / 255, stroke.brush.coverage[index]!, stroke.mode === 'add' ? 1 : 0, 'brush', 1) * 255);
        }
      }
    }
    return output;
  };
  const record = (next: Uint8Array) => {
    if (next.every((value, index) => value === current[index])) return false;
    undo.push(current); if (undo.length > historyLimit) undo.shift();
    current = next; redo = []; revision += 1; return true;
  };
  return Object.freeze({
    getSnapshot: () => disposed ? null : snapshot(),
    getState: () => Object.freeze({ settings, revision, activeStroke: stroke !== null, lastInput,
      canUndo: !stroke && undo.length > 0, canRedo: !stroke && redo.length > 0,
      retainedBytes: disposed ? 0 : pixels * (2 + undo.length + redo.length + (stroke ? 4 : 0)),
      maximumBytes: pixels * (7 + historyLimit), historyLimit }),
    configure(next: RegionBrushSettingsV1): boolean {
      if (disposed || stroke || !['add', 'subtract'].includes(next.mode) || !Number.isFinite(next.size) || next.size < 1 || next.size > 256
        || !Number.isFinite(next.softness) || next.softness < 0 || next.softness > 100) return false;
      settings = Object.freeze({ ...next }); return true;
    },
    begin(pointerId: number, point: BrushSample, input: RegionStrokeInputV1): boolean {
      if (disposed || !Number.isSafeInteger(pointerId) || !validPoint(point)) return false;
      // A second pointer belongs to navigation. Its arrival cancels only the unfinished stroke.
      if (stroke) { if (stroke.pointerId !== pointerId) { stroke = null; revision += 1; } return false; }
      const brushSettings: BrushOptions = { kind: 'brush', size: settings.size, hardness: 100 - settings.softness, opacity: 100, flow: 100, spacing: 10 };
      stroke = { pointerId, input, brush: beginBrushStroke(width, height, { x: 0, y: 0 }, point, brushSettings, null), settings: brushSettings, mode: settings.mode };
      revision += 1; return true;
    },
    extend(pointerId: number, point: BrushSample): boolean {
      if (disposed || !stroke || stroke.pointerId !== pointerId || !validPoint(point)) return false;
      extendBrushStroke(stroke.brush, point, stroke.settings, null); revision += 1; return true;
    },
    end(pointerId: number): boolean {
      if (disposed || !stroke || stroke.pointerId !== pointerId) return false;
      const next = snapshot(); lastInput = stroke.input; stroke = null;
      const changed = record(next); revision += 1; return changed;
    },
    cancelStroke(): void { if (stroke) { stroke = null; revision += 1; } },
    undo(): boolean {
      if (disposed || stroke || !undo.length) return false;
      redo.push(current); current = undo.pop()!; revision += 1; return true;
    },
    redo(): boolean {
      if (disposed || stroke || !redo.length) return false;
      undo.push(current); current = redo.pop()!; revision += 1; return true;
    },
    reset(): boolean { if (disposed || stroke) return false; return record(original.slice()); },
    dispose(): void { disposed = true; stroke = null; current = new Uint8Array(); original = new Uint8Array(); undo = []; redo = []; },
  });
}
export type RegionRefinementV1 = NonNullable<ReturnType<typeof createRegionRefinementV1>>;
