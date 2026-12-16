// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';

import { useEffectDraftGesture } from './useEffectDraftGesture';

afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); });

function setup() {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer('radial-blur');
  const layerId = useEditorStore.getState().document!.activeLayerId!;
  const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  useEditorStore.getState().clearHistory();
  const { result } = renderHook(() => useEffectDraftGesture(layerId, nodeId));
  return result.current;
}
const entries = () => useEditorStore.getState().history.undoStack.length;

describe('group gesture that ends where it started', () => {
  it('commits nothing when the previewed values equal the current ones', () => {
    const gestures = setup();
    const gesture = gestures.group()!;
    expect(gesture.preview({ centerX: 0.5, centerY: 0.5 })).toBe(true);
    gesture.commit();
    expect(entries()).toBe(0);
    expect(useEditorStore.getState().effectDraft).toBeNull();
  });

  it('commits nothing when a drag returns to its start values', () => {
    const gestures = setup();
    const gesture = gestures.group()!;
    gesture.preview({ centerX: 0.9, centerY: 0.1 });
    gesture.preview({ centerX: 0.5, centerY: 0.5 });
    gesture.commit();
    expect(entries()).toBe(0);
    expect(useEditorStore.getState().effectDraft).toBeNull();
  });

  it('still commits one entry when the values really changed', () => {
    const gestures = setup();
    const gesture = gestures.group()!;
    gesture.preview({ centerX: 0.9, centerY: 0.1 });
    expect(gesture.commit()).toBe(true);
    expect(entries()).toBe(1);
  });
});
