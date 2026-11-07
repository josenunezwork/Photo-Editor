import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';
import * as rasterizer from '@/lib/vector/vector';
import { admitPredictedDocumentByteGrowth, DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { useEditorStore, type LayerResourceBridge } from './editorStore';
import { useDocumentTabsStore } from './documentTabsStore';
import { createHistoryState } from './history';
import { createFullSelection } from '@/model/Selection';

function fixture(width = 80, height = width) {
  const layer = createRasterLayer({ id: 'vector', name: 'Archived vector', width, height });
  layer.vector = { shapes: [{ id: 'shape', path: shapePathFromRect('rect', { x: 2, y: 3, w: 20, h: 20 }),
    fill: createVectorFill({ color: '#262626' }), stroke: createVectorStroke() }] };
  layer.hasMask = true;
  const document = { ...createBlankDocument(width, height, 'Native vector'), layers: [layer], activeLayerId: layer.id };
  useEditorStore.getState().setDocument(document);
  const sources = new Map<string, unknown>([[layer.id, 'archived-native-source']]);
  const disposed = vi.fn((id: string) => { sources.delete(id); });
  const copy = vi.fn((source: string, target: string) => {
    if (!sources.has(source)) return false;
    sources.set(target, sources.get(source)); return true;
  });
  const restore = vi.fn((source: string, target: string) => {
    if (!sources.has(source) || !sources.has(target)) return false;
    sources.set(target, sources.get(source)); return true;
  });
  const replace = vi.fn((target: typeof layer, _w: number, _h: number, pixels: Uint8Array) => {
    if (!sources.has(target.id)) return false;
    sources.set(target.id, pixels); return true;
  });
  const install = vi.fn((target: typeof layer, _w: number, _h: number, pixels: Uint8Array) => {
    if (sources.has(target.id)) return false;
    sources.set(target.id, pixels); return true;
  });
  const bridge = { copyLayerChecked: copy, restoreLayerChecked: restore, replaceLayerPixelsChecked: replace,
    installLayerPixelsChecked: install, disposeBackup: disposed } as unknown as LayerResourceBridge;
  useEditorStore.getState().setResourceBridge(bridge);
  const next = structuredClone(layer.vector);
  next.shapes[0]!.fill.color = '#af2176';
  const render = vi.spyOn(rasterizer, 'renderVectorToPixels');
  const edit = (options?: Parameters<ReturnType<typeof useEditorStore.getState>['updateVectorContent']>[3]) =>
    useEditorStore.getState().updateVectorContent(layer.id, next, 'Edit vector', options);
  return { layer, document, next, sources, copy, restore, replace, install, disposed, bridge, render, edit };
}

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ documentByteAdmissionWarning: null });
});
afterEach(() => {
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.getState().clearHistory();
  useEditorStore.setState({ resourceBridge: null });
  vi.restoreAllMocks();
});

describe('vector history admission and retention', () => {
  it.each([4096, 8192, Number.MAX_SAFE_INTEGER])('refuses %s square before copy, rasterization, upload, or retirement', (size) => {
    const f = fixture(size);
    const before = useEditorStore.getState();
    f.edit();
    const after = useEditorStore.getState();
    expect(after.document).toBe(before.document);
    expect(after.history).toBe(before.history);
    expect(after.dirty).toBe(before.dirty);
    expect(after.vectorSelection).toBe(before.vectorSelection);
    expect(after.documentByteAdmissionWarning?.message).toBeTruthy();
    for (const call of [f.copy, f.render, f.install, f.replace, f.restore, f.disposed]) expect(call).not.toHaveBeenCalled();
    expect([...f.sources]).toEqual([['vector', 'archived-native-source']]);
  });

  it('admits live + all existing history + new retained bytes + temporary work at the exact ceiling', () => {
    const f = fixture(1200);
    const pixels = 1200 * 1200;
    const additional = pixels * 12;
    const working = pixels * 80;
    const historyBytes = DOCUMENT_BYTE_ADMISSION_CEILING_BYTES - estimateDocumentRetainedBytes(f.document) - additional - working;
    useEditorStore.setState({ history: { ...createHistoryState(), estimatedMemoryBytes: historyBytes + 1 } });
    const before = useEditorStore.getState();
    f.edit();
    const verdict = admitPredictedDocumentByteGrowth({ beforeDocument: f.document,
      predictedAfterRetainedBytes: estimateDocumentRetainedBytes(f.document) + working,
      additionalCommandHistoryBytes: additional, historyBytes: historyBytes + 1 });
    expect(verdict.admitted).toBe(false);
    if (!verdict.admitted) expect(useEditorStore.getState().documentByteAdmissionWarning?.message).toBe(verdict.refusal.message);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(f.render).not.toHaveBeenCalled();
    expect(f.copy).not.toHaveBeenCalled();
    useEditorStore.setState({ history: { ...createHistoryState(), estimatedMemoryBytes: historyBytes } });
    f.edit();
    expect(f.copy).toHaveBeenCalledOnce();
    expect(f.render).toHaveBeenCalledOnce();
    expect(f.replace).toHaveBeenCalledOnce();
    expect(f.install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(additional);
    expect([...f.sources.keys()]).toHaveLength(2);
  });

  it('admits the selection buffer retained by the new command before resource work', () => {
    const f = fixture();
    const selection = createFullSelection(80, 80);
    const document = { ...f.document, selection };
    useEditorStore.setState({ document, history: { ...createHistoryState(), estimatedMemoryBytes:
      DOCUMENT_BYTE_ADMISSION_CEILING_BYTES - estimateDocumentRetainedBytes(document) - 80 * 80 * 92 } });
    f.edit();
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.render).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().documentByteAdmissionWarning).not.toBeNull();
  });

  it.each([-1, NaN, Infinity, Number.MAX_SAFE_INTEGER])('refuses unsafe history cost %s without resource effects', (cost) => {
    const f = fixture();
    useEditorStore.setState({ history: { ...createHistoryState(), estimatedMemoryBytes: cost } });
    f.edit();
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.render).not.toHaveBeenCalled();
    expect(useEditorStore.getState().documentByteAdmissionWarning).not.toBeNull();
  });

  it.each(['undo', 'redo'] as const)('admits temporary replay work before %s and keeps the cursor on refusal', (phase) => {
    const f = fixture(); f.edit();
    if (phase === 'redo') useEditorStore.getState().undo();
    useEditorStore.setState({ history: { ...useEditorStore.getState().history, estimatedMemoryBytes: DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } });
    const before = useEditorStore.getState();
    const source = f.sources.get('vector');
    f.copy.mockClear(); f.restore.mockClear(); f.replace.mockClear();
    expect(() => useEditorStore.getState()[phase]()).toThrow();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(f.sources.get('vector')).toBe(source);
    for (const call of [f.copy, f.restore, f.replace]) expect(call).not.toHaveBeenCalled();
  });

  it('counts a held source timeline while the disposable history is empty', async () => {
    const f = fixture(); f.edit();
    const original = useEditorStore.getState();
    useEditorStore.setState({ history: { ...original.history, estimatedMemoryBytes: DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } });
    const held = useEditorStore.getState().history;
    await useEditorStore.getState().withRevertedDocumentState(() => {
      expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(0);
      f.copy.mockClear(); f.render.mockClear();
      const before = useEditorStore.getState();
      f.edit();
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
      expect(f.copy).not.toHaveBeenCalled();
      expect(f.render).not.toHaveBeenCalled();
      expect(useEditorStore.getState().documentByteAdmissionWarning).not.toBeNull();
    });
    expect(useEditorStore.getState().history).toBe(held);
    expect(f.disposed).not.toHaveBeenCalled();
    useEditorStore.setState({ history: original.history });
    useEditorStore.getState().undo();
    expect(f.sources.get('vector')).toBe('archived-native-source');
  });

  it('counts inactive tab resources and history before admission', () => {
    const f = fixture();
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState({ activeTabId: 'current', tabs: [{ id: 'held', kind: 'document', title: 'Held', dirty: false,
      memoryBytes: 0, session: { ...session, document: { ...f.document, id: 'other' },
        history: { ...createHistoryState(), estimatedMemoryBytes: DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } } }] });
    f.edit();
    expect(f.copy).not.toHaveBeenCalled();
    expect(f.render).not.toHaveBeenCalled();
  });

  it.each(['clear', 'trim', 'divergence'] as const)('keeps a coalesced original exact and retires each snapshot once on %s', (retirement) => {
    const f = fixture();
    const options = { coalesceKey: 'nudge', undoDocument: f.document };
    f.edit(options); f.edit(options); f.edit(options);
    const state = useEditorStore.getState();
    expect(state.history.undoStack).toHaveLength(1);
    expect(state.history.estimatedMemoryBytes).toBe(80 * 80 * 12);
    expect(f.copy.mock.calls[0]?.[0]).toBe('vector');
    expect(f.copy.mock.calls.slice(1).map(call => call[0])).toEqual(f.copy.mock.calls.slice(0, 2).map(call => call[1]));
    expect(f.disposed).toHaveBeenCalledTimes(2);
    const command = state.history.undoStack[0]!;
    const lastSource = f.copy.mock.calls[2]![1];
    expect(f.sources.get(lastSource)).toBe('archived-native-source');
    useEditorStore.getState().undo();
    expect(f.sources.get('vector')).toBe('archived-native-source');
    useEditorStore.getState().redo();
    expect(f.render).toHaveBeenCalledTimes(3);
    if (retirement === 'clear') useEditorStore.getState().clearHistory();
    if (retirement === 'trim') {
      useEditorStore.setState({ history: { ...useEditorStore.getState().history, maxMemoryBytes: 80 * 80 * 18 } });
      f.edit();
    }
    if (retirement === 'divergence') { useEditorStore.getState().undo(); f.edit(); }
    expect(f.disposed.mock.calls.filter(([id]) => id === lastSource)).toHaveLength(1);
    command.dispose?.();
    expect(f.disposed.mock.calls.filter(([id]) => id === lastSource)).toHaveLength(1);
    expect(f.sources.has(lastSource)).toBe(false);
  });

  it('uses one fresh upload on an install-only bridge and frozen bytes on redo', () => {
    const f = fixture(); f.bridge.replaceLayerPixelsChecked = undefined;
    f.edit();
    const edited = f.sources.get('vector');
    f.render.mockImplementation(() => { throw new Error('Redo must not rasterize'); });
    useEditorStore.getState().undo();
    expect(f.sources.get('vector')).toBe('archived-native-source');
    useEditorStore.getState().redo();
    expect(f.sources.get('vector')).toBe(edited);
    expect(f.install).toHaveBeenCalledTimes(2);
    expect(f.replace).not.toHaveBeenCalled();
    expect([...f.sources.keys()]).toHaveLength(2);
    expect(f.install.mock.calls.every(([layer]) => layer.id.startsWith('vector-stage-'))).toBe(true);
  });

  it('keeps a successful install-only edit undoable if stage retirement throws', () => {
    const f = fixture(); f.bridge.replaceLayerPixelsChecked = undefined;
    const dispose = f.bridge.disposeBackup;
    f.bridge.disposeBackup = id => { dispose(id); if (id.startsWith('vector-stage-')) throw new Error('Cleanup failed'); };
    f.edit();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(f.sources.get('vector')).toBe('archived-native-source');
    expect(useEditorStore.getState().historyMemoryWarning).not.toBeNull();
  });

  it('preserves a prior timeline and its original native source through a successful disposable edit', async () => {
    const f = fixture(); f.edit();
    const state = useEditorStore.getState();
    const source = f.sources.get('vector');
    const beforeId = f.copy.mock.calls[0]![1];
    await useEditorStore.getState().withRevertedDocumentState(() => { f.edit(); });
    expect(useEditorStore.getState().history).toBe(state.history);
    expect(f.sources.get('vector')).toBe(source);
    expect(f.sources.get(beforeId)).toBe('archived-native-source');
    expect(f.disposed.mock.calls.filter(([id]) => id === beforeId)).toHaveLength(0);
    useEditorStore.getState().undo();
    expect(f.sources.get('vector')).toBe('archived-native-source');
    useEditorStore.getState().clearHistory();
    expect(f.disposed.mock.calls.filter(([id]) => id === beforeId)).toHaveLength(1);
  });
});
