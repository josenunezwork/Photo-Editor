import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createFullSelection, createSelectionFromMask } from '@/model/Selection';
import { refinementMask } from '@/lib/selection/refinementMask';
import { useEditorStore } from '@/state/editorStore';
import { createRasterLayer } from '@/model/Layer';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeAgentManageSelectionV1 } from './agentSelectionExecution';

function fixture(revision = 8) { const document = createDocument({ id: 'private-document', name: 'Private', width: 4, height: 3 }); document.revision = revision; return document; }
function binding(document: ReturnType<typeof fixture>) { return { documentId: document.id, revision: document.revision }; }
function gate() { return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'selection-test' }); }
beforeEach(() => useEditorStore.getState().setDocument(null));

describe('agent selection execution', () => {
  it('commits each algebra operation once, with exact undo and redo', async () => {
    for (const input of [{ operation: 'select-all' }, { operation: 'clear' }, { operation: 'invert' }, { operation: 'feather', radius: 1 }, { operation: 'grow', radius: 1 }, { operation: 'shrink', radius: 1 }, { operation: 'border', radius: 1 }] as const) {
      const document = fixture(); document.selection = input.operation === 'clear' ? createFullSelection(4, 3) : input.operation === 'select-all' || input.operation === 'invert' ? null : createSelectionFromMask(4, 3, new Float32Array([0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
      const originalSelection = document.selection;
      useEditorStore.getState().setDocument(document);
      const outcome = await executeAgentManageSelectionV1(binding(document), input, { expectedDocument: document, gate: gate() });
      expect(outcome.code).toBe('committed'); expect(useEditorStore.getState().history.undoStack).toHaveLength(1); expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Manage Agent Selection');
      const after = useEditorStore.getState().document; useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.selection?.data).toEqual(originalSelection?.data);
      expect(useEditorStore.getState().document?.selection === null).toBe(originalSelection === null);
      useEditorStore.getState().redo(); expect(useEditorStore.getState().document?.selection?.data).toEqual(after?.selection?.data);
    }
  });
  it.each(['feather', 'grow', 'shrink', 'border'] as const)('gives the same %s as the Select menu, corners and all', async operation => {
    const document = createDocument({ id: 'corners', name: 'Corners', width: 48, height: 48 });
    const source = createSelectionFromMask(48, 48, Float32Array.from({ length: 48 * 48 }, (_, i) => i % 48 >= 16 && i % 48 < 32 && i >= 16 * 48 && i < 32 * 48 ? 1 : 0));
    document.selection = source;
    useEditorStore.getState().setDocument(document);
    expect((await executeAgentManageSelectionV1(binding(document), { operation, radius: 7 }, { gate: gate() })).code).toBe('committed');
    const { data } = useEditorStore.getState().document!.selection!;
    expect(data).toEqual(refinementMask(source, operation, 7).data);
    if (operation === 'grow') expect([data[9 * 48 + 24], data[9 * 48 + 9]]).toEqual([1, 0]);
  });
  it('returns a private receipt without sensitive fields', async () => { const document = fixture(); useEditorStore.getState().setDocument(document); const outcome = await executeAgentManageSelectionV1(binding(document), { operation: 'select-all' }, { expectedDocument: document, gate: gate() }); expect(outcome).toEqual({ code: 'committed', receipt: { operation: 'select-all', revisionBefore: 8, revisionAfter: 9, hasSelection: true, hasBounds: true } }); expect(JSON.stringify(outcome)).not.toMatch(/private|documentId|"data"|"mask"|"name"|"x"|"y"/i); });
  it('reports no selection and no bounds after clear while retaining its Undo mask allocation', async () => { const document = fixture(); document.selection = createFullSelection(4, 3); useEditorStore.getState().setDocument(document); await expect(executeAgentManageSelectionV1(binding(document), { operation: 'clear' }, { expectedDocument: document, gate: gate() })).resolves.toEqual({ code: 'committed', receipt: { operation: 'clear', revisionBefore: 8, revisionAfter: 9, hasSelection: false, hasBounds: false } }); expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(4 * 3 * Float32Array.BYTES_PER_ELEMENT); });
  it('admits a 4096-square Clear but refuses a direct 4097-square Clear before publication', async () => {
    const admitted = fixture(); admitted.width = 4096; admitted.height = 4096;
    admitted.selection = { ...createFullSelection(1, 1), width: 4096, height: 4096, data: new Float32Array(4096 * 4096), bounds: null };
    useEditorStore.getState().setDocument(admitted);
    await expect(executeAgentManageSelectionV1(binding(admitted), { operation: 'clear' }, { expectedDocument: admitted, gate: gate() })).resolves.toMatchObject({ code: 'committed' });

    const refused = fixture(); refused.width = 4097; refused.height = 4097;
    refused.selection = { ...createFullSelection(1, 1), width: 4097, height: 4097, data: new Float32Array(4097 * 4097), bounds: null };
    useEditorStore.getState().setDocument(refused);
    await expect(executeAgentManageSelectionV1(binding(refused), { operation: 'clear' }, { expectedDocument: refused, gate: gate() })).resolves.toEqual({ code: 'over-budget' });
    expect(useEditorStore.getState().document).toBe(refused);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('rejects no-op, missing selection, stale binding, ABA, cancel, and budget', async () => {
    const document = fixture(); document.selection = createFullSelection(4, 3); useEditorStore.getState().setDocument(document);
    expect((await executeAgentManageSelectionV1(binding(document), { operation: 'select-all' }, { gate: gate() })).code).toBe('no-op');
    document.selection = null; expect((await executeAgentManageSelectionV1(binding(document), { operation: 'grow', radius: 1 }, { gate: gate() })).code).toBe('selection-missing');
    expect((await executeAgentManageSelectionV1({ ...binding(document), revision: 7 }, { operation: 'clear' }, { gate: gate() })).code).toBe('revision-changed');
    const replacement = { ...document }; useEditorStore.getState().setDocument(replacement); expect((await executeAgentManageSelectionV1(binding(document), { operation: 'clear' }, { expectedDocument: document, gate: gate() })).code).toBe('document-changed');
    const huge = fixture(); huge.width = 32 * 1024 * 1024 + 1; useEditorStore.getState().setDocument(huge); expect((await executeAgentManageSelectionV1(binding(huge), { operation: 'clear' }, { gate: gate() })).code).toBe('over-budget');
    useEditorStore.getState().setDocument(document); expect((await executeAgentManageSelectionV1(binding(document), { operation: 'clear' }, { gate: gate(), assertActive: () => false })).code).toBe('cancelled');
  });
  it('rejects corrupt stored selection state before invert or morphology', async () => {
    const document = fixture(); document.selection = createFullSelection(4, 3); document.selection.data = new Float32Array(11); useEditorStore.getState().setDocument(document);
    expect((await executeAgentManageSelectionV1(binding(document), { operation: 'invert' }, { gate: gate() })).code).toBe('selection-corrupt');
    document.selection = createFullSelection(4, 3); document.selection.bounds = { x: 1, y: 1, w: 1, h: 1 };
    expect((await executeAgentManageSelectionV1(binding(document), { operation: 'grow', radius: 1 }, { gate: gate() })).code).toBe('selection-corrupt');
  });
  it('uses conservative operation-aware allocation budgets near the limit', async () => {
    const document = fixture(); document.width = 8 * 1024 * 1024 + 1; document.height = 1; document.selection = { ...createFullSelection(1, 1), width: document.width, height: document.height, data: new Float32Array(document.width), bounds: null };
    useEditorStore.getState().setDocument(document);
    expect((await executeAgentManageSelectionV1(binding(document), { operation: 'select-all' }, { gate: gate() })).code).toBe('committed');
    const selectAllTooLarge = fixture(); selectAllTooLarge.width = 11 * 1024 * 1024; selectAllTooLarge.height = 1; selectAllTooLarge.selection = { ...createFullSelection(1, 1), width: selectAllTooLarge.width, height: selectAllTooLarge.height, data: new Float32Array(selectAllTooLarge.width), bounds: null };
    useEditorStore.getState().setDocument(selectAllTooLarge);
    expect((await executeAgentManageSelectionV1(binding(selectAllTooLarge), { operation: 'select-all' }, { gate: gate() })).code).toBe('over-budget');
    useEditorStore.getState().setDocument(document);
    expect((await executeAgentManageSelectionV1(binding(document), { operation: 'feather', radius: 1 }, { gate: gate() })).code).toBe('over-budget');
    expect((await executeAgentManageSelectionV1(binding(document), { operation: 'border', radius: 1 }, { gate: gate() })).code).toBe('over-budget');
  });
  it('rejects excessive synchronous selection work before scanning or allocating masks', async () => {
    const medium = fixture(); medium.width = 1024; medium.height = 1024; medium.selection = { ...createFullSelection(1, 1), width: medium.width, height: medium.height, data: new Float32Array(medium.width * medium.height), bounds: null };
    useEditorStore.getState().setDocument(medium);
    expect((await executeAgentManageSelectionV1(binding(medium), { operation: 'grow', radius: 512 }, { gate: gate() })).code).toBe('over-budget');
    expect((await executeAgentManageSelectionV1(binding(medium), { operation: 'feather', radius: 512 }, { gate: gate() })).code).toBe('over-budget');
    const large = fixture(); large.width = 8 * 1024 * 1024; large.height = 1; large.selection = { ...createFullSelection(1, 1), width: large.width, height: large.height, data: new Float32Array(large.width), bounds: null };
    useEditorStore.getState().setDocument(large);
    expect((await executeAgentManageSelectionV1(binding(large), { operation: 'grow', radius: 32 }, { gate: gate() })).code).toBe('over-budget');
  });
  it('distinguishes a safe commit failure from state uncertainty after publication', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const original = useEditorStore.getState().commitDocumentChange;
    try {
      useEditorStore.setState({ commitDocumentChange: () => { throw new Error('before publication'); } });
      await expect(executeAgentManageSelectionV1(binding(document), { operation: 'select-all' }, { expectedDocument: document, gate: gate() })).resolves.toEqual({ code: 'commit-failed' });
      expect(useEditorStore.getState().document).toBe(document); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      useEditorStore.setState({ commitDocumentChange: (label, before, after, options) => { original(label, before, after, options); return { documentId: before.id, revision: before.revision + 2 } as never; } });
      await expect(executeAgentManageSelectionV1(binding(document), { operation: 'select-all' }, { expectedDocument: document, gate: gate() })).resolves.toEqual({ code: 'commit-state-uncertain' });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      useEditorStore.getState().undo(); expect(useEditorStore.getState().document?.selection).toBeNull(); useEditorStore.getState().redo(); expect(useEditorStore.getState().document?.selection?.bounds).not.toBeNull();
    } finally { useEditorStore.setState({ commitDocumentChange: original }); }
  });
  it('matches the pinned layer-bounds command and refuses an incompatible text-outline source', async () => {
    const document = fixture();
    const raster = { ...createRasterLayer({ name: 'Raster', width: 2, height: 2 }), offset: { x: 1, y: 0 } };
    document.layers = [raster]; document.activeLayerId = raster.id;
    useEditorStore.getState().setDocument(document);
    await expect(executeAgentManageSelectionV1(binding(document), { operation: 'selection-from-geometry', source: 'layer-bounds' }, { expectedDocument: document, gate: gate() })).resolves.toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 1, y: 0, w: 2, h: 2 });
    const noText = fixture(); noText.layers = [createRasterLayer({ name: 'Raster', width: 4, height: 3 })]; noText.activeLayerId = noText.layers[0]!.id; useEditorStore.getState().setDocument(noText);
    await expect(executeAgentManageSelectionV1(binding(noText), { operation: 'selection-from-geometry', source: 'text-outline' }, { expectedDocument: noText, gate: gate() })).resolves.toEqual({ code: 'geometry-source-unavailable' });
  });
});
