// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';

import { useEffectDraftGesture } from './useEffectDraftGesture';

afterEach(() => {
  cleanup();
  const state = useEditorStore.getState();
  if (state.effectDraft) {
    if (state.effectDraft.phase === 'conflict') state.keepEffectDraftCurrentState(state.effectDraft.token);
    else state.cancelEffectParamChange(state.effectDraft.token);
  }
  useEditorStore.getState().setDocument(null);
});

function setup() {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer('radial-blur');
  const layerId = useEditorStore.getState().document!.activeLayerId!;
  const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  return renderHook(() => useEffectDraftGesture(layerId, nodeId)).result.current;
}

describe('group gesture settlement matches the single-parameter gesture', () => {
  it('commit reports false when the no-change cancel is refused (draft in conflict)', () => {
    const gestures = setup();
    const gesture = gestures.group()!;
    const document = useEditorStore.getState().document!;
    useEditorStore.setState({ document: { ...document, layers: [...document.layers] } });
    const ok = gesture.commit();
    expect(useEditorStore.getState().effectDraft?.phase).toBe('conflict');
    expect(ok).toBe(false);
  });

  it('preview reports false on a cancelled token even when the values already match', () => {
    const gestures = setup();
    const single = gestures.parameter('centerX')()!;
    expect(single.cancel()).toBe(true);
    expect(single.preview(0.5)).toBe(false);
    const group = gestures.group()!;
    expect(group.cancel()).toBe(true);
    expect(group.preview({ centerX: 0.5, centerY: 0.5 })).toBe(false);
  });
});
