import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createLayerStyle, createTextContent } from '@/model/Layer';

import { createWorkspaceSlice, type WorkspaceSliceState } from './workspaceSlice';
import { createLayerStylePresetSlice, createOperationPresetSlice, createTextStylePresetSlice, type PresetSliceState } from './presetSlices';

function workspaceHarness() {
  let state = { document: null, selectedEffectId: null } as WorkspaceSliceState;
  const set = (partial: Partial<WorkspaceSliceState> | ((current: WorkspaceSliceState) => Partial<WorkspaceSliceState>)) => {
    state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
  };
  const slice = createWorkspaceSlice({ set, get: () => state, assertWorkspaceMutationAllowed: () => undefined });
  state = { ...state, ...slice };
  return { get: () => state, slice };
}

function presetHarness() {
  const document = createBlankDocument(16, 16, 'Preset test');
  document.layers[0]!.effects = [createAdjustmentNode('brightness-contrast')];
  let state = { document, customPresets: [], customLayerStylePresets: [], customTextStylePresets: [] } as PresetSliceState;
  const set = (partial: Partial<PresetSliceState> | ((current: PresetSliceState) => Partial<PresetSliceState>)) => {
    state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
  };
  return { get: () => state, set, state: () => state };
}

describe('workspace slice', () => {
  it('initializes, mutates only workspace state, and resets presentation flags', () => {
    const { get, slice } = workspaceHarness();
    expect(get().activeTool).toBe('move');
    slice.setActiveTool('brush');
    slice.setForegroundColor('#123456');
    slice.togglePixelGrid();
    slice.setZenMode(true);
    expect(get()).toMatchObject({ activeTool: 'brush', foregroundColor: '#123456', showPixelGrid: true, zenMode: true });
    slice.resetWorkspace();
    expect(get()).toMatchObject({ showPixelGrid: false, zenMode: false, showRulers: true, showPanels: true });
  });
});

describe('preset slices', () => {
  it('loads built-ins through injected apply ports and keeps preset families isolated', () => {
    const harness = presetHarness();
    const applyOperation = vi.fn();
    const applyStyle = vi.fn();
    const applyText = vi.fn();
    const label = (requested: string | undefined, existing: readonly { label: string }[]) => requested ?? `Custom ${existing.length + 1}`;
    const operations = createOperationPresetSlice({ set: harness.set, get: harness.get, createId: (prefix) => `${prefix}-one`, customPresetLabel: label, applyPreset: applyOperation });
    const styles = createLayerStylePresetSlice({ set: harness.set, get: harness.get, createId: (prefix) => `${prefix}-one`, customPresetLabel: label, applyLayerStylePreset: applyStyle });
    const text = createTextStylePresetSlice({ set: harness.set, get: harness.get, createId: (prefix) => `${prefix}-one`, customPresetLabel: label, applyTextStylePreset: applyText });
    harness.set({ ...operations, ...styles, ...text });

    operations.applyPreset('vivid');
    styles.applyLayerStylePreset('soft-shadow');
    text.applyTextStylePreset('text-hero');
    expect(applyOperation).toHaveBeenCalledOnce();
    expect(applyStyle).toHaveBeenCalledOnce();
    expect(applyText).toHaveBeenCalledOnce();

    operations.saveCurrentLayerAsPreset('My operation');
    expect(harness.state().customPresets).toHaveLength(1);
    expect(harness.state().customLayerStylePresets).toHaveLength(0);
    expect(harness.state().customTextStylePresets).toHaveLength(0);
    operations.deleteCustomPreset('preset-one');
    expect(harness.state().customPresets).toEqual([]);

    harness.state().document!.layers[0]!.styles = [createLayerStyle('drop-shadow')];
    styles.saveCurrentLayerStylesAsPreset('My style');
    expect(harness.state().customLayerStylePresets).toHaveLength(1);
    expect(harness.state().customPresets).toEqual([]);
    styles.deleteCustomLayerStylePreset('stylepreset-one');
    expect(harness.state().customLayerStylePresets).toEqual([]);

    harness.state().document!.layers[0]!.text = createTextContent(16, 16);
    text.saveCurrentTextStyleAsPreset('My text');
    expect(harness.state().customTextStylePresets).toHaveLength(1);
    expect(harness.state().customPresets).toEqual([]);
    expect(harness.state().customLayerStylePresets).toEqual([]);
    text.deleteCustomTextStylePreset('textstyle-one');
    expect(harness.state().customTextStylePresets).toEqual([]);
  });
});
