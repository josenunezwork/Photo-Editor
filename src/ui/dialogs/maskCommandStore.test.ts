import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { parseEditorCommandParameters } from '@/lib/automation/recipe/editorCommandParameters';
import { EDITOR_COMMAND_PARAMETERS_V1 } from '@/lib/automation/recipe/editorCommandExecution';
import { closeMaskCommand, openMaskCommand, runMaskCommand, useMaskCommandStore } from './maskCommandStore';

const state = () => useEditorStore.getState();
beforeEach(() => {
  closeMaskCommand();
  state().setDocument(createDocument({ name: 'Mask', width: 2, height: 1, activeLayerId: 'mask',
    layers: [createRasterLayer({ id: 'mask', name: 'Mask', width: 2, height: 1, hasMask: true })] }));
});
function parsed(kind: 'feather' | 'density', value: number) {
  const result = parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.layer.mask-' + kind]!, { [kind]: value });
  if (!result.ok) throw new Error(result.code);
  return result.value;
}
describe('mask command input and History', () => {
  it.each(['feather', 'density'] as const)('opens %s with no document publication or History', kind => {
    const before = state().document;
    runMaskCommand(kind, 'mask', { [kind]: 12 });
    expect(useMaskCommandStore.getState().request?.kind).toBe(kind);
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(0);
    closeMaskCommand(); expect(state().document).toBe(before);
  });
  it.each(['feather', 'density'] as const)('applies parsed %s in one command with exact Undo', kind => {
    const before = state().document;
    expect(runMaskCommand(kind, 'mask', parsed(kind, 12.5))).toMatchObject({ status: 'applied', sideEffect: 'document' });
    expect(state().document!.layers[0]!.maskProperties?.[kind]).toBe(kind === 'density' ? 0.125 : 12.5);
    expect(state().history.undoStack).toHaveLength(1); expect(useMaskCommandStore.getState().request).toBeNull();
    state().undo(); expect(state().document).toBe(before);
    state().redo(); expect(state().document!.layers[0]!.maskProperties?.[kind]).toBe(kind === 'density' ? 0.125 : 12.5);
  });
  it.each([['feather', -1], ['feather', 1001], ['density', -1], ['density', 101], ['density', NaN]] as const)('rejects out-of-range %s %s', (kind, value) => {
    expect(parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.layer.mask-' + kind]!, { [kind]: value }).ok).toBe(false);
    expect(state().history.undoStack).toHaveLength(0);
  });
  it('does not open property input for a layer without a mask', () => {
    openMaskCommand('feather', 'missing'); expect(useMaskCommandStore.getState().request).toBeNull();
  });
});

describe('Copy Mask to Layer by index', () => {
  it('refuses a destination inside a locked group as disabled, with no History', () => {
    state().setDocument(createDocument({ name: 'Mask', width: 2, height: 1, activeLayerId: 'mask', layers: [
      createRasterLayer({ id: 'mask', name: 'Mask', width: 2, height: 1, hasMask: true }),
      createGroupLayer({ id: 'g', name: 'Group', width: 2, height: 1, locked: true }),
      createRasterLayer({ id: 'child', name: 'Child', width: 2, height: 1, parentId: 'g' }),
    ] }));
    const result = parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.layer.mask-copy-to-layer']!, { destinationIndex: 3 });
    if (!result.ok) throw new Error(result.code);
    const before = state().document;
    expect(runMaskCommand('copyTo', 'mask', result.value)).toEqual({ status: 'refused', code: 'command-disabled' });
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(0);
  });
});
