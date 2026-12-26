import { stepNumericValue } from '@/lib/shell/scrub';
import type { Document } from '@/model/Document';
import {
  applyFeatherRadius, clamp01, rasterizeEllipse, rasterizeRectangle,
  type RectShape, type Selection, type SelectionCombineMode,
} from '@/model/Selection';
import { planPushCommand, type Command, type HistoryState } from '@/state/history';

export interface ShapeSelectionDraft {
  readonly shape: 'rectangle' | 'ellipse';
  readonly mode: SelectionCombineMode;
  readonly x: string;
  readonly y: string;
  readonly w: string;
  readonly h: string;
  readonly feather: string;
}

export interface ShapeSelectionGeometry {
  readonly shape: ShapeSelectionDraft['shape'];
  readonly mode: SelectionCombineMode;
  readonly rect: RectShape;
  readonly feather: number;
}

export const SHAPE_FEATHER_MAX = 256;
export type ShapeNumericField = 'x' | 'y' | 'w' | 'h' | 'feather';

export function parseShapeNumber(raw: string): number | null {
  if (raw.length > 32 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function parseShapeDraft(draft: ShapeSelectionDraft, width: number, height: number): ShapeSelectionGeometry | null {
  const x = parseShapeNumber(draft.x);
  const y = parseShapeNumber(draft.y);
  const w = parseShapeNumber(draft.w);
  const h = parseShapeNumber(draft.h);
  const feather = parseShapeNumber(draft.feather);
  if (x === null || y === null || w === null || h === null || feather === null
    || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || x < 0 || y < 0 || w < 1 || h < 1 || x + w > width || y + h > height || feather < 0 || feather > SHAPE_FEATHER_MAX
    || draft.shape !== 'rectangle' && draft.shape !== 'ellipse'
    || !(['replace', 'add', 'subtract', 'intersect'] as const).includes(draft.mode)) return null;
  return { shape: draft.shape, mode: draft.mode, rect: { x, y, w, h }, feather };
}

/** Steps one shape-selection number field within the exact limits `parseShapeDraft` accepts. */
export function stepShapeSelectionField(
  draft: ShapeSelectionDraft,
  fallbackDraft: ShapeSelectionDraft,
  field: ShapeNumericField,
  delta: number,
  width: number,
  height: number,
): ShapeSelectionDraft {
  const current = parseShapeNumber(draft[field]);
  const fallback = parseShapeNumber(fallbackDraft[field]) ?? 0;
  const x = parseShapeNumber(draft.x);
  const y = parseShapeNumber(draft.y);
  const w = parseShapeNumber(draft.w);
  const h = parseShapeNumber(draft.h);
  const min = field === 'w' || field === 'h' ? 1 : 0;
  const max = field === 'feather' ? SHAPE_FEATHER_MAX
    : field === 'x' ? Math.max(0, width - (w !== null && w >= 1 ? w : 1))
      : field === 'y' ? Math.max(0, height - (h !== null && h >= 1 ? h : 1))
        : field === 'w' ? Math.max(1, width - (x !== null && x >= 0 ? x : 0))
          : Math.max(1, height - (y !== null && y >= 0 ? y : 0));
  const next = stepNumericValue(current ?? fallback, delta, { min, max });
  return { ...draft, [field]: String(next) };
}

/** Only the consumed Apply calls native rasterization; geometry review never creates a mask. */
export function rasterizeShape(geometry: ShapeSelectionGeometry, width: number, height: number): Selection {
  const selection = geometry.shape === 'ellipse'
    ? rasterizeEllipse(geometry.rect, { width, height, antialias: true })
    : rasterizeRectangle(geometry.rect, { width, height, antialias: true });
  return applyFeatherRadius(selection, geometry.feather, true);
}

function sameFieldsExcept(left: object, right: object, excluded: readonly string[]): boolean {
  const keys = Reflect.ownKeys(left);
  return keys.length === Reflect.ownKeys(right).length && keys.every(key => Object.hasOwn(right, key)
    && (typeof key === 'string' && excluded.includes(key) || Object.is(Reflect.get(left, key), Reflect.get(right, key))));
}

/**
 * Compare native combine arithmetic without allocating another full-document prediction mask.
 * Where the result is the incoming mask (New, or Add/Intersect with no prior selection), the store installs the
 * freshly rasterized mask itself rather than a copy, so that exact object is accepted; combining results must be new.
 */
export function exactShapeSuccessor(before: Document, after: Document, incoming: Selection, mode: SelectionCombineMode): boolean {
  const current = before.selection;
  const next = after.selection;
  const passThrough = mode === 'replace' || !current && mode !== 'subtract';
  const installed = passThrough && next === incoming;
  if (after === before || after.revision !== before.revision + 1 || !sameFieldsExcept(before, after, ['revision', 'selection'])
    || !next || next === current || next.id === current?.id
    || !installed && (next === incoming || next.id === incoming.id || next.data === incoming.data || next.data.buffer === incoming.data.buffer)
    || !sameFieldsExcept(incoming, next, ['id', 'data', 'bounds', 'feather'])
    || next.width !== before.width || next.height !== before.height || next.data.length !== before.width * before.height
    || next.data.buffer === current?.data.buffer
    || next.feather !== (passThrough ? incoming.feather : 0)) return false;
  let minX = before.width;
  let minY = before.height;
  let maxX = -1;
  let maxY = -1;
  for (let index = 0; index < next.data.length; index += 1) {
    const value = incoming.data[index] ?? 0;
    const old = current?.data[index] ?? 0;
    const expected = passThrough ? value
      : !current ? 0 : Math.fround(clamp01(mode === 'add' ? old + value : mode === 'subtract' ? old - value : Math.min(old, value)));
    if (!Object.is(next.data[index], expected)) return false;
    if (expected > 0) {
      const x = index % before.width;
      const y = Math.floor(index / before.width);
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
  }
  const bounds = next.bounds;
  return maxX < minX ? bounds === null : Boolean(bounds && Reflect.ownKeys(bounds).length === 4
    && bounds.x === minX && bounds.y === minY && bounds.w === maxX - minX + 1 && bounds.h === maxY - minY + 1);
}

/** Native push planning includes depth and retained-buffer trimming without executing disposal. */
export function exactShapeHistory(before: HistoryState, after: HistoryState, command: Command): boolean {
  if (before.undoStack.includes(command) || before.redoStack.includes(command) || command.coalesceKey !== undefined) return false;
  const expected = planPushCommand(before, command).history;
  return sameFieldsExcept(expected, after, ['undoStack', 'redoStack'])
    && expected.undoStack.length === after.undoStack.length && expected.undoStack.every((entry, index) => entry === after.undoStack[index])
    && expected.redoStack.length === after.redoStack.length && expected.redoStack.every((entry, index) => entry === after.redoStack[index]);
}

export const shapeSelectionModel = { parseShapeDraft, rasterizeShape, exactShapeSuccessor, exactShapeHistory };
