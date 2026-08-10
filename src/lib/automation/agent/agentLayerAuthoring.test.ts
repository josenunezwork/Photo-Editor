import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { executeAgentLayerAuthoringV1 } from './agentLayerAuthoringExecution';
import { parseAgentManageLayerStackV1 } from './agentLayerStack';

function document() {
  const layer = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
  return createDocument({ id: 'doc-1', name: 'Document', width: 8, height: 8, layers: [layer], activeLayerId: 'base' });
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ documentByteAdmissionWarning: null, resourceBridge: null });
});

describe('agent layer authoring', () => {
  it('parses only the bounded authoring DTOs', () => {
    expect(parseAgentManageLayerStackV1({ action: 'add-layer', name: 'Retouch' })).toMatchObject({ action: 'add-layer', name: 'Retouch' });
    expect(parseAgentManageLayerStackV1({ action: 'add-adjustment-layer', op: 'exposure' })).toMatchObject({ action: 'add-adjustment-layer', op: 'exposure' });
    expect(parseAgentManageLayerStackV1({ action: 'add-layer', name: 'Retouch', fill: 'foreground' })).toBeNull();
    expect(parseAgentManageLayerStackV1({ action: 'add-adjustment-layer', op: 'curves' })).toBeNull();
    expect(parseAgentManageLayerStackV1({ action: 'add-layer', name: 'Bad\u0000name' })).toBeNull();
    expect(parseAgentManageLayerStackV1({ action: 'add-layer', name: 'Bad\u200bname' })).toBeNull();
    expect(parseAgentManageLayerStackV1(Object.assign(Object.create({ action: 'add-layer' }), { name: 'Retouch' }))).toBeNull();
  });

  it('rejects missing or stale documents before dispatch', async () => {
    const before = document();
    const history = useEditorStore.getState().history;
    await expect(executeAgentLayerAuthoringV1({ action: 'add-layer' }, { expectedDocument: before, assertActive: () => true })).resolves.toMatchObject({ code: 'document-changed' });
    expect(useEditorStore.getState().history).toBe(history);
    useEditorStore.getState().setDocument(before);
    const staleHistory = useEditorStore.getState().history;
    await expect(executeAgentLayerAuthoringV1({ action: 'add-layer' }, { expectedDocument: { ...before }, assertActive: () => true })).resolves.toMatchObject({ code: 'document-changed' });
    expect(useEditorStore.getState().history).toBe(staleHistory);
  });

  it('refuses raster-layer byte admission before dispatching the store action', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 16384, height: 8192 });
    const before = createDocument({ id: 'ceiling', name: 'Ceiling', width: 16384, height: 8192, layers: [base], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(before);
    const history = useEditorStore.getState().history;
    await expect(executeAgentLayerAuthoringV1({ action: 'add-layer' }, { expectedDocument: before, assertActive: () => true })).resolves.toMatchObject({ code: 'byte-admission-refused' });
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('uses the real store history path for both layer types', async () => {
    const rasterBefore = document();
    useEditorStore.getState().setDocument(rasterBefore);
    await expect(executeAgentLayerAuthoringV1({ action: 'add-layer', name: 'Retouch' }, { expectedDocument: rasterBefore, assertActive: () => true })).resolves.toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);

    const adjustmentBefore = useEditorStore.getState().document!;
    await expect(executeAgentLayerAuthoringV1({ action: 'add-adjustment-layer', op: 'exposure' }, { expectedDocument: adjustmentBefore, assertActive: () => true })).resolves.toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.type === 'adjustment')).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.type === 'adjustment')).toBe(false);
  });
});
