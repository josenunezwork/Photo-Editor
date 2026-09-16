import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { executeAgentManageLayerMaskV1 } from './agentLayerMaskExecution';

function document(options: { locked?: boolean; hasMask?: boolean } = {}) {
  const layer = { ...createRasterLayer({ id: 'layer-1', name: 'Layer', width: 4, height: 4 }), locked: options.locked ?? false, hasMask: options.hasMask ?? false };
  return createDocument({ id: 'doc-1', name: 'Document', width: 4, height: 4, layers: [layer], activeLayerId: 'layer-1' });
}
/** Creation now allocates a real mask plane, so these cases need a backing store. */
function maskBridge(): LayerResourceBridge {
  return { createMask: vi.fn(), deleteMask: vi.fn(), disposeLayer: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge;
}
describe('agent layer-mask execution', () => {
  it('fails closed before dispatch for missing target, lock, existing mask, selection, and mask preconditions', async () => {
    const cases = [[null, { operation: 'add-white-mask' }], [document({ locked: true }), { operation: 'add-white-mask' }], [document({ hasMask: true }), { operation: 'add-white-mask' }], [document(), { operation: 'add-mask-from-selection' }], [document(), { operation: 'set-mask-enabled', enabled: false }]] as const;
    useEditorStore.getState().setResourceBridge(maskBridge());
    for (const [before, args] of cases) { useEditorStore.getState().setDocument(before); const history = useEditorStore.getState().history; const outcome = await executeAgentManageLayerMaskV1(args, { expectedDocument: before ?? undefined }); expect(outcome.code).not.toBe('committed'); expect(useEditorStore.getState().history).toBe(history); }
  });
  it('skips an already-observed enabled state and commits an undoable creation', async () => {
    const masked = document({ hasMask: true }); useEditorStore.getState().setDocument(masked); await expect(executeAgentManageLayerMaskV1({ operation: 'set-mask-enabled', enabled: true }, { expectedDocument: masked })).resolves.toMatchObject({ code: 'no-op' });
    const before = document(); useEditorStore.getState().setDocument(before); useEditorStore.getState().setResourceBridge(maskBridge()); await expect(executeAgentManageLayerMaskV1({ operation: 'add-white-mask' }, { expectedDocument: before })).resolves.toMatchObject({ code: 'committed' }); expect(useEditorStore.getState().document?.layers[0]?.hasMask).toBe(true); useEditorStore.getState().undo(); expect(useEditorStore.getState().document?.layers[0]?.hasMask).toBe(false);
  });
});
