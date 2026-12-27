import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { parseEditorCommandParameters } from '@/lib/automation/recipe/editorCommandParameters';
import { editorCommandAutomationMeta, type EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { EDITOR_COMMAND_PARAMETERS_V1, executePreparedEditorCommand, prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';
import { closeMaskCommand, maskCopyDestinations, openMaskCommand, runMaskCommand, useMaskCommandStore } from './maskCommandStore';

const state = () => useEditorStore.getState();
afterEach(() => { state().setResourceBridge(null); });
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
  it('counts top-down, copies to an unlocked row with exact Undo, and refuses a row inside a locked group', () => {
    const masks = new Map<string, Float32Array>([['mask', new Float32Array([0.5, 1])]]);
    state().setResourceBridge({
      createMask: vi.fn((layer: { id: string }, fill: number) => masks.set(layer.id, new Float32Array(2).fill(fill))),
      deleteMask: vi.fn((id: string) => { masks.delete(id); }),
      disposeMask: vi.fn((id: string) => { masks.delete(id); }),
      readMaskPixels: vi.fn((layer: { id: string }) => {
        const data = masks.get(layer.id);
        return data ? { width: 2, height: 1, data: Uint8Array.from(Array.from(data).flatMap((v) => [Math.round(v * 255), Math.round(v * 255), Math.round(v * 255), 255])) } : null;
      }),
      uploadMask: vi.fn((id: string, _w: number, _h: number, data: Float32Array) => { masks.set(id, data.slice()); }),
    } as unknown as LayerResourceBridge);
    state().setDocument(createDocument({ name: 'Mask', width: 2, height: 1, activeLayerId: 'mask', layers: [
      createRasterLayer({ id: 'mask', name: 'Mask', width: 2, height: 1, hasMask: true }),
      createGroupLayer({ id: 'g', name: 'Group', width: 2, height: 1, locked: true }),
      createRasterLayer({ id: 'child', name: 'Child', width: 2, height: 1, parentId: 'g' }),
      createRasterLayer({ id: 'top', name: 'Top', width: 2, height: 1 }),
    ] }));
    // Top-down with groups open: 1 = Top, 2 = Group (locked), 3 = Child (locked ancestor), 4 = Mask (source).
    expect(maskCopyDestinations(state().document!, 'mask').map(layer => layer.id)).toEqual(['top']);
    const lockedChild = parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.layer.mask-copy-to-layer']!, { destinationIndex: 3 });
    if (!lockedChild.ok) throw new Error(lockedChild.code);
    const before = state().document;
    expect(runMaskCommand('copyTo', 'mask', lockedChild.value)).toMatchObject({ status: 'no-op', code: 'run-no-op' });
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(0);

    const outOfRange = parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.layer.mask-copy-to-layer']!, { destinationIndex: 9 });
    if (!outOfRange.ok) throw new Error(outOfRange.code);
    expect(runMaskCommand('copyTo', 'mask', outOfRange.value)).toMatchObject({ status: 'no-op', code: 'run-no-op', reason: expect.stringMatching(/this photo has 4/i) });

    const topRow = parseEditorCommandParameters(EDITOR_COMMAND_PARAMETERS_V1['editor.layer.mask-copy-to-layer']!, { destinationIndex: 1 });
    if (!topRow.ok) throw new Error(topRow.code);
    expect(runMaskCommand('copyTo', 'mask', topRow.value)).toMatchObject({ status: 'applied', sideEffect: 'document' });
    expect(state().document!.layers.find(layer => layer.id === 'top')?.hasMask).toBe(true);
    expect(masks.get('top')?.[1]).toBeCloseTo(1, 3);
    expect(masks.get('top')?.[0]).toBeCloseTo(128 / 255, 3);
    expect(state().history.undoStack).toHaveLength(1);
    state().undo();
    expect(state().document!.layers.find(layer => layer.id === 'top')?.hasMask).toBe(false);
  });

  it('refuses an invalid copy destination with run-no-op through executePreparedEditorCommand', async () => {
    const source: EditorCommandSource = {
      automation: editorCommandAutomationMeta('Layer', 'Copy Mask to Layer', { id: 'editor.layer.mask-copy-to-layer', requiresInput: true, sideEffect: 'reversible-edit' }),
      enabled: true,
      group: 'Layer',
      id: 'mask-copy-to-layer',
      run: (params) => runMaskCommand('copyTo', 'mask', params),
      title: 'Copy Mask to Layer',
    };
    const prepared = prepareEditorCommandExecution([source], { id: 'editor.layer.mask-copy-to-layer', parameters: { destinationIndex: 9 } });
    await expect(executePreparedEditorCommand(prepared)).rejects.toMatchObject({ code: 'run-no-op' });
  });
});
