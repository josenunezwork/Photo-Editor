import { isRecord } from '@/lib/guards';
import { tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { layerFrameShift, vectorContentShifted } from '@/lib/vector/shapeSourcePlan';
import { anchorAt, isReasonablePoint, moveVectorAnchor, moveVectorHandle, type VectorAnchorRef, type VectorHandleKind } from '@/lib/vector/vectorPathEdit';
import { updateLayer, type Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { validateVectorContent, type VectorContent } from '@/model/VectorContent';
import { planPushCommand, type Command, type HistoryState } from '@/state/history';
import { setDocumentForLayerMutation } from '@/state/layerStateHelpers';
import type { useEditorStore } from '@/state/editorStore';

/** `x` and `y` are typed in photo pixels. */
export interface VectorGeometryDraft {
  readonly kind: VectorHandleKind;
  readonly x: string;
  readonly y: string;
  readonly aligned: boolean;
  readonly decision: number;
}

/** Every own field participates so native normalization cannot silently repair unrelated authorship. */
export function exactGeometryFields(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  } else if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Reflect.ownKeys(left as object);
  const other = Reflect.ownKeys(right as object);
  return keys.length === other.length && keys.every((key) => Object.hasOwn(right as object, key)
    && exactGeometryFields(Reflect.get(left as object, key), Reflect.get(right as object, key)));
}

export function parseGeometryCoordinate(raw: string): number | null {
  if (raw.length > 32 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) return null;
  const value = Number(raw);
  return Number.isFinite(value) && Math.abs(value) <= 1e6 ? value : null;
}

function sameExcept(left: object, right: object, excluded: readonly string[]): boolean {
  const keys = Reflect.ownKeys(left);
  return keys.length === Reflect.ownKeys(right).length && keys.every((key) => Object.hasOwn(right, key)
    && (typeof key === 'string' && excluded.includes(key)
      || exactGeometryFields(Reflect.get(left, key), Reflect.get(right, key))));
}

function preservesOtherAnchors(source: VectorContent, candidate: VectorContent, ref: VectorAnchorRef): boolean {
  return sameExcept(source, candidate, ['shapes']) && source.shapes.length === candidate.shapes.length
    && source.shapes.every((shape, shapeIndex) => {
      const next = candidate.shapes[shapeIndex];
      if (!next) return false;
      if (shapeIndex !== ref.shapeIndex) return exactGeometryFields(shape, next);
      return sameExcept(shape, next, ['path']) && sameExcept(shape.path, next.path, ['subpaths'])
        && shape.path.subpaths.length === next.path.subpaths.length && shape.path.subpaths.every((subpath, subpathIndex) => {
          const nextSubpath = next.path.subpaths[subpathIndex];
          if (!nextSubpath) return false;
          if (subpathIndex !== ref.subpathIndex) return exactGeometryFields(subpath, nextSubpath);
          return sameExcept(subpath, nextSubpath, ['anchors']) && subpath.anchors.length === nextSubpath.anchors.length
            && subpath.anchors.every((anchor, anchorIndex) => anchorIndex === ref.anchorIndex
              ? sameExcept(anchor, nextSubpath.anchors[anchorIndex]!, ['x', 'y', 'hIn', 'hOut'])
              : exactGeometryFields(anchor, nextSubpath.anchors[anchorIndex]));
        });
    });
}

export function exactGeometrySuccessor(before: Document, after: Document, layerId: string, content: VectorContent): boolean {
  if (after === before || after.revision !== before.revision + 1 || !sameExcept(before, after, ['revision', 'layers'])
    || before.layers.length !== after.layers.length) return false;
  let targetCount = 0;
  const matches = before.layers.every((layer, index) => {
    const next = after.layers[index];
    if (!next) return false;
    if (layer.id !== layerId) return exactGeometryFields(layer, next);
    targetCount += 1;
    // A layer that grew for the edit holds the same points, counted from its new corner.
    const grew = !exactGeometryFields(layerSourceSize(layer), layerSourceSize(next));
    return grew
      ? sameExcept(layer, next, ['vector', 'offset', 'size', 'sourceSize', 'quad', 'effects'])
        && exactGeometryFields(vectorContentShifted(content, layerFrameShift(layer, next)), next.vector)
      : sameExcept(layer, next, ['vector']) && exactGeometryFields(content, next.vector);
  });
  return matches && targetCount === 1;
}

export function prepareGeometryEdit(state: ReturnType<typeof useEditorStore.getState>, layer: Layer, ref: VectorAnchorRef, draft: VectorGeometryDraft):
  | { status: 'ready'; content: VectorContent }
  | { status: 'unchanged' | 'invalid' | 'preservation' } {
  const spot = { x: parseGeometryCoordinate(draft.x), y: parseGeometryCoordinate(draft.y) };
  if (spot.x === null || spot.y === null) return { status: 'invalid' };
  const document = state.document;
  if (!document) return { status: 'preservation' };
  const source = layer.vector;
  const anchor = source && anchorAt(source, ref);
  const point = draft.kind === 'anchor' ? anchor : anchor?.[draft.kind];
  if (!source || !anchor || !point) return { status: 'preservation' };
  const shown = trySourceToDocumentPoint(layer, point);
  if (shown?.x === spot.x && shown.y === spot.y) return { status: 'unchanged' };
  const landed = tryDocumentToSourcePoint(layer, { x: spot.x, y: spot.y });
  if (!landed) return { status: 'preservation' };
  // An axis that was left alone keeps its stored number, whatever the way there and back rounds.
  const kept = (value: number, stored: number) => Math.abs(value - stored) < 1e-9 ? stored : value;
  const x = kept(landed.x, point.x), y = kept(landed.y, point.y);
  const candidate = draft.kind === 'anchor'
    ? moveVectorAnchor(source, ref, { x, y })
    : moveVectorHandle(source, ref, draft.kind, { x, y }, !draft.aligned);
  const changed = anchorAt(candidate, ref);
  if (candidate === source || !changed || !preservesOtherAnchors(source, candidate, ref) || !isReasonablePoint(changed)
    || (changed.hIn && !isReasonablePoint(changed.hIn)) || (changed.hOut && !isReasonablePoint(changed.hOut))) {
    return { status: 'preservation' };
  }
  const validated = validateVectorContent(candidate);
  if (!validated || !exactGeometryFields(candidate, validated)) return { status: 'preservation' };
  const predicted = updateLayer(document, layer.id, current => ({ ...current, vector: validated }));
  const context = setDocumentForLayerMutation(predicted, state);
  return exactGeometrySuccessor(document, predicted, layer.id, candidate)
    && exactGeometryFields(context.activeEditTarget, state.activeEditTarget)
    && exactGeometryFields(context.selectedLayerIds, state.selectedLayerIds)
    && context.selectedEffectId === state.selectedEffectId && context.activeLayerId === state.activeLayerId
    && context.compareEffectsEnabled === state.compareEffectsEnabled && context.compareEffectsPeek === state.compareEffectsPeek
    && context.effectSoloTarget === state.effectSoloTarget && context.pendingInitialFit === state.pendingInitialFit
    ? { status: 'ready', content: candidate } : { status: 'preservation' };
}

/** Price native trimming through its pure push plan; no command is executed or disposed here. */
export function exactGeometryHistory(before: HistoryState, after: HistoryState, command: Command): boolean {
  if (before.undoStack.includes(command) || before.redoStack.includes(command)) return false;
  const expected = planPushCommand(before, command).history;
  return sameExcept(expected, after, ['undoStack', 'redoStack'])
    && expected.undoStack.length === after.undoStack.length
    && expected.undoStack.every((entry, index) => entry === after.undoStack[index])
    && expected.redoStack.length === after.redoStack.length
    && expected.redoStack.every((entry, index) => entry === after.redoStack[index]);
}

export const geometryModel = { prepareGeometryEdit, exactGeometryFields, exactGeometrySuccessor, exactGeometryHistory };
