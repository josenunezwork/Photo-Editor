import { beginBrushStroke, extendBrushStroke, strokeDirtyRect, type BrushOptions, type BrushSample, type BrushStroke, type StrokeDirtyRect } from '@/tools/paint/brush';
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
  let strokeSerial = 0;
  let lastInput: RegionStrokeInputV1 | null = null;
  const validPoint = (point: BrushSample) => Number.isFinite(point.x) && Number.isFinite(point.y)
    && point.x >= 0 && point.y >= 0 && point.x <= width && point.y <= height
    && Number.isFinite(point.pressure) && point.pressure >= 0 && point.pressure <= 1;
  /** One composite formula for both the whole-plane snapshot and the dirty-rect read. */
  const compose = (output: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
    if (!stroke) return;
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const index = y * width + x;
        output[index] = Math.round(composeQuickMaskValue(current[index]! / 255, stroke.brush.coverage[index]!, stroke.mode === 'add' ? 1 : 0, 'brush', 1) * 255);
      }
    }
  };
  const snapshot = () => {
    const output = current.slice();
    if (stroke?.brush.bounds) {
      const bounds = stroke.brush.bounds;
      compose(output, Math.max(0, bounds.x0), Math.max(0, bounds.y0), Math.min(width - 1, bounds.x1), Math.min(height - 1, bounds.y1));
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
    /**
     * Fill `target` (one whole mask plane) with the preview values inside `rect` only — the same
     * bytes `getSnapshot()` would put there, without copying or recomputing the rest of the plane.
     * `null` reads the whole grid. Bytes outside `rect` are left untouched, so a caller that
     * already holds the previous frame repaints only what a stroke actually dirtied.
     */
    readRegion(target: Uint8Array, rect: StrokeDirtyRect | null): boolean {
      if (disposed || target.length !== pixels) return false;
      const x0 = rect ? Math.max(0, Math.min(width - 1, Math.floor(rect.x))) : 0;
      const y0 = rect ? Math.max(0, Math.min(height - 1, Math.floor(rect.y))) : 0;
      const x1 = rect ? Math.min(width - 1, x0 + Math.floor(rect.w) - 1) : width - 1;
      const y1 = rect ? Math.min(height - 1, y0 + Math.floor(rect.h) - 1) : height - 1;
      if (!(x1 >= x0) || !(y1 >= y0)) return false;
      for (let y = y0; y <= y1; y += 1) {
        const row = y * width;
        target.set(current.subarray(row + x0, row + x1 + 1), row + x0);
      }
      const bounds = stroke?.brush.bounds;
      if (bounds) {
        compose(target, Math.max(x0, Math.max(0, bounds.x0)), Math.max(y0, Math.max(0, bounds.y0)),
          Math.min(x1, Math.min(width - 1, bounds.x1)), Math.min(y1, Math.min(height - 1, bounds.y1)));
      }
      return true;
    },
    getState: () => Object.freeze({ settings, revision, activeStroke: stroke !== null, lastInput,
      canUndo: !stroke && undo.length > 0, canRedo: !stroke && redo.length > 0,
      retainedBytes: disposed ? 0 : pixels * (2 + undo.length + redo.length + (stroke ? 4 : 0)),
      maximumBytes: pixels * (7 + historyLimit), historyLimit,
      // Identity of the live gesture plus its cumulative footprint: a viewer that painted an
      // earlier frame of the SAME stroke needs to repaint only this rect, because nothing
      // outside it can have changed while a stroke holds the committed plane still.
      strokeSerial: stroke ? strokeSerial : null,
      strokeBounds: stroke ? Object.freeze(strokeDirtyRect(stroke.brush)) : null }),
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
      revision += 1; strokeSerial += 1; return true;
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
