import { useCallback, useMemo } from 'react';
import type { AdjustmentParamValue } from '@/model/AdjustmentNode';
import { useEditorStore } from '@/state/editorStore';
import { findLayerEffect } from '@/state/effectStateHelpers';
import type { EffectDraftKind, EffectDraftResult } from '@/state/effectDraft';

export interface EffectGesture<Value> {
  preview: (value: Value) => boolean;
  commit: () => boolean;
  cancel: () => boolean;
}
export type EffectGestureFactory<Value> = () => EffectGesture<Value> | null;

export function mapEffectGesture<Source, Value>(factory: EffectGestureFactory<Source>, map: (value: Value) => Source): EffectGestureFactory<Value> {
  return () => {
    const gesture = factory();
    return gesture ? { preview: value => gesture.preview(map(value)), commit: gesture.commit, cancel: gesture.cancel } : null;
  };
}

const settled = (result: EffectDraftResult) => (result.status === 'committed' && result.undoReady !== false) || result.status === 'cancelled' || (result.status === 'unchanged' && result.undoReady !== false);

/** Each returned handle closes over one native token; rerenders cannot retarget it. */
export function useEffectDraftGesture(layerId: string, nodeId: string) {
  const begin = useCallback((kind: EffectDraftKind, paramName?: string): EffectGesture<AdjustmentParamValue> | null => {
    const result = useEditorStore.getState().beginEffectParamChange(layerId, nodeId, kind);
    if (result.status !== 'started') return null;
    const token = result.token;
    return {
      preview: value => {
        const state = useEditorStore.getState();
        const result = kind === 'opacity' && typeof value === 'number'
          ? state.previewEffectOpacity(token, value)
          : kind === 'param' && paramName !== undefined
            ? state.previewEffectParam(token, paramName, value) : null;
        return result?.status === 'previewed';
      },
      commit: () => settled(useEditorStore.getState().commitEffectParamChange(token)),
      cancel: () => settled(useEditorStore.getState().cancelEffectParamChange(token)),
    };
  }, [layerId, nodeId]);
  // One native token for several parameters (a point's X and Y, a white-balance pair): the previews accumulate on the
  // token's draft, so a drag is one History entry and the automation recorder sees the same parameter writes.
  const beginGroup = useCallback((): EffectGesture<Record<string, AdjustmentParamValue>> | null => {
    const paramsNow = () => {
      const document = useEditorStore.getState().document;
      return document ? findLayerEffect(document, layerId, nodeId)?.params ?? null : null;
    };
    const result = useEditorStore.getState().beginEffectParamChange(layerId, nodeId, 'param');
    if (result.status !== 'started') return null;
    const token = result.token;
    const start = { ...paramsNow() };
    const touched = new Set<string>();
    return {
      preview: values => {
        const entries = Object.entries(values);
        if (entries.length === 0) return false;
        // A value that is already current writes nothing, so a gesture that never changes a parameter never
        // replaces the node and has nothing to commit.
        // Ownership first, as for a single parameter: a cancelled or conflicted token never reports success.
        const draft = useEditorStore.getState().effectDraft;
        if (draft?.phase !== 'active' || draft.token !== token) return false;
        return entries.every(([name, value]) => {
          if (Object.is(paramsNow()?.[name], value)) return true;
          touched.add(name);
          return useEditorStore.getState().previewEffectParam(token, name, value).status === 'previewed';
        });
      },
      commit: () => {
        // Ending where it began (a drag returned to its start, a clamped typed entry) is not an edit: no entry.
        const now = paramsNow();
        if ([...touched].every(name => Object.is(now?.[name], start[name]))) {
          return settled(useEditorStore.getState().cancelEffectParamChange(token));
        }
        return settled(useEditorStore.getState().commitEffectParamChange(token));
      },
      cancel: () => settled(useEditorStore.getState().cancelEffectParamChange(token)),
    };
  }, [layerId, nodeId]);
  // Stable for a node, so a memoised parameter control can skip a sibling's drag tick.
  return useMemo(() => ({
    parameter: (name: string): EffectGestureFactory<AdjustmentParamValue> => () => begin('param', name),
    group: beginGroup,
    opacity: (): EffectGesture<number> | null => begin('opacity'),
  }), [begin, beginGroup]);
}
