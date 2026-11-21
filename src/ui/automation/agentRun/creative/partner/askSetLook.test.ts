import { describe, expect, it, vi } from 'vitest';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { applyAskSet, askSetOperations, reconcileAskSetSelection, compileAskSetDocument, keptAskLook, type AskSetPreview, type KeptAskLook } from './askSetLook';
import { ASK_SET_COPY as COPY } from './askSetCopy';

function stats(value: number) {
  const rgba = new Uint8Array(32 * 32 * 4);
  for (let index = 0; index < rgba.length; index += 4) rgba.set([value, value, value, 255], index);
  return analysePhotoStatistics(rgba)!;
}
const look: KeptAskLook = { name: 'Catalogue look', sourceDocumentId: 'source', sourceLongEdge: 4000,
  operations: [{ kind: 'exposure', exposureMilliEv: 250 }, { kind: 'sepia', sepiaPermille: 200 }], target: stats(170) };
function preview(before = createBlankDocument(4000, 3000)): AskSetPreview {
  return { before, after: compileAskSetDocument(before, look, look.operations), url: 'look', plainUrl: 'before', operations: look.operations };
}

describe('kept on-device look on a set', () => {
  it('retains unchecked photos when changing mode and selects newly added photos', () => {
    expect([...reconcileAskSetSelection(['one', 'two', 'new'], new Set(['one', 'two']), new Set(['one']))]).toEqual(['one', 'new']);
  });
  it('Same settings detaches identical operations and parameters for different exposures', () => {
    const a = askSetOperations(look, 'same', stats(128)), b = askSetOperations(look, 'same', stats(210));
    expect(a).toEqual(b); expect(a).toEqual(look.operations); expect(a).not.toBe(look.operations);
    const first = compileAskSetDocument(createBlankDocument(4000, 3000), look, a);
    const second = compileAskSetDocument(createBlankDocument(5000, 2400), look, b);
    expect(first.layers.at(-1)!.effects.map(effect => effect.params)).toEqual(second.layers.at(-1)!.effects.map(effect => effect.params));
  });
  it('Match converges two differently exposed neutral backgrounds toward the kept level', () => {
    const target = look.target.medianLuminance;
    for (const level of [128, 210]) {
      const before = stats(level);
      const operations = askSetOperations(look, 'match', before);
      const exposure = operations.find(op => op.kind === 'exposure');
      expect(exposure?.kind).toBe('exposure');
      const after = before.medianLuminance * 2 ** ((exposure?.kind === 'exposure' ? exposure.exposureMilliEv : 0) / 1000);
      expect(Math.abs(after - target)).toBeLessThan(.001);
      expect(operations[0]).toEqual(look.operations.at(-1));
    }
  });
  it('uses exact kept spatial values rather than rescaling inherited model units', () => {
    const native = compileAskSetDocument(createBlankDocument(3000, 2000), { ...look, operations: [{ kind: 'gaussian-blur', stdDevMilliPixels: 8000 }], sourceLongEdge: 1500 }, [{ kind: 'gaussian-blur', stdDevMilliPixels: 8000 }]).layers.at(-1)!.effects;
    const inherited: KeptAskLook = { ...look, sourceLongEdge: 3000, operations: [{ kind: 'gaussian-blur', stdDevMilliPixels: 8000 }], nativeEffects: native };
    const transferred = compileAskSetDocument(createBlankDocument(4000, 3000), inherited, inherited.operations);
    expect(transferred.layers.at(-1)!.effects[0]!.params.stdDevX).toBe(8);
    expect(transferred.layers.at(-1)!.effects[0]).not.toBe(native[0]);
  });
  it('matches a measured neutral background independently of the subject median', () => {
    const targetBackdrop = stats(170);
    const target = { ...look, target: stats(90), targetBackdrop };
    const measured = { ...stats(70), backdrop: stats(128) };
    const operations = askSetOperations(target, 'match', measured);
    const exposure = operations.find(op => op.kind === 'exposure');
    const after = measured.backdrop.medianLuminance * 2 ** ((exposure?.kind === 'exposure' ? exposure.exposureMilliEv : 0) / 1000);
    expect(Math.abs(after - targetBackdrop.medianLuminance)).toBeLessThan(.001);
  });
  it('retains committed values only for whole-photo graphs and rejects masks', () => {
    const document = createBlankDocument(4000, 3000);
    const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
      operations: [{ kind: 'exposure', exposureMilliEv: 200, instanceId: 'exposure', scope: { kind: 'whole-photo' } }] };
    expect(keptAskLook(graph, document, 'My look', stats(170))?.operations).toEqual([{ kind: 'exposure', exposureMilliEv: 200 }]);
    expect(keptAskLook({ ...graph, operations: [{ ...graph.operations[0]!, scope: { kind: 'region', regionId: 'area' } }] }, document, '', stats(170))).toBeNull();
  });
  it('preparation changes no document; each apply is one History entry with exact Undo', async () => {
    for (let index = 0; index < 2; index++) {
      const before = createBlankDocument(4000, 3000);
      useEditorStore.getState().setDocument(before);
      const prepared = preview(before);
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      const outcomes = await applyAskSet(look, [{ id: String(index), name: 'Photo', preview: prepared }], new AbortController().signal, {
        switchTo: async () => {}, current: () => useEditorStore.getState().document,
        commit: (name, source, after) => !!useEditorStore.getState().commitDocumentChange(name, source, after), onProgress: () => {},
      });
      expect(outcomes[0]?.applied).toBe(true);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().history.undoStack[0]?.label).toBe(look.name);
      expect(useEditorStore.getState().document?.layers).toHaveLength(2);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(before);
    }
  });
  it('refuses a changed preview and Stop during a tab switch before any publication', async () => {
    const prepared = preview();
    const commit = vi.fn(() => true);
    const controller = new AbortController();
    const targets = [{ id: 'target', name: 'Photo', preview: prepared }];
    const ports = { switchTo: async () => {}, current: () => ({ ...prepared.before }), commit, onProgress: () => {} };
    expect((await applyAskSet(look, targets, controller.signal, ports))[0]?.reason).toBe(COPY.changed);
    expect(commit).not.toHaveBeenCalled();
    const result = await applyAskSet(look, targets, controller.signal, { ...ports, current: () => prepared.before, switchTo: async () => { controller.abort(); } });
    expect(result[0]?.reason).toBe(COPY.stopped); expect(commit).not.toHaveBeenCalled();
  });
  it('processes targets sequentially and reports preview failures without touching those photos', async () => {
    const prepared = preview(); let inFlight = 0; let peak = 0;
    const outcomes = await applyAskSet(look, Array.from({ length: 24 }, (_, index) => ({ id: String(index), name: String(index), preview: index === 5 ? null : prepared })), new AbortController().signal, {
      switchTo: async () => { inFlight++; peak = Math.max(peak, inFlight); await Promise.resolve(); inFlight--; },
      current: () => prepared.before, commit: () => true, onProgress: () => {},
    });
    expect(peak).toBe(1); expect(outcomes.filter(item => item.applied)).toHaveLength(23);
    expect(outcomes[5]?.reason).toBe(COPY.previewFailed);
  });
  it('Stop preserves a finished photo and skips every remaining publication', async () => {
    const prepared = preview();
    const controller = new AbortController();
    const commit = vi.fn(() => { controller.abort(); return true; });
    const onStart = vi.fn();
    const outcomes = await applyAskSet(look, Array.from({ length: 3 }, (_, index) => ({ id: String(index), name: `Photo ${index}`, preview: prepared })), controller.signal, {
      switchTo: async () => {}, current: () => prepared.before, commit, onStart, onProgress: () => {},
    });
    expect(commit).toHaveBeenCalledOnce();
    expect(outcomes.map(item => item.applied)).toEqual([true, false, false]);
    expect(outcomes.slice(1).map(item => item.reason)).toEqual([COPY.stopped, COPY.stopped]);
    expect(onStart.mock.calls.map(([index, target]) => [index, target.name])).toEqual([[1, 'Photo 0'], [2, 'Photo 1'], [3, 'Photo 2']]);
  });
  it.each([COPY.missing, COPY.loadFailed])('reports the activation refusal without publishing: %s', async reason => {
    const prepared = preview();
    const commit = vi.fn();
    const outcomes = await applyAskSet(look, [{ id: 'target', name: 'Photo', preview: prepared }], new AbortController().signal, {
      switchTo: async () => { throw new Error(reason); }, current: () => prepared.before, commit, onProgress: () => {},
    });
    expect(commit).not.toHaveBeenCalled();
    expect(outcomes[0]?.reason).toBe(reason);
  });
});

it('reports a project quota refusal without claiming the Look was applied', async () => {
  const prepared = preview();
  const original = useEditorStore.getState();
  useEditorStore.setState({ document: prepared.before, history: { ...original.history, undoStack: [], redoStack: [] } });
  const commitProject = vi.fn(async (_target, name: string, before: typeof prepared.before, after: typeof prepared.after) => {
    expect(useEditorStore.getState().commitDocumentChange(name, before, after)).toBeTruthy();
  });
  const commit = vi.fn(() => false);
  const ports = { switchTo: async () => {}, current: () => useEditorStore.getState().document,
    commit, commitProject, onProgress: () => {} };
  try {
    const targets = [{ id: 't', name: 'Photo', preview: prepared, projectRefId: 'ref' }];
    expect((await applyAskSet(look, targets, new AbortController().signal, ports))[0]).toMatchObject({ applied: true, saved: true, reason: null });
    expect(commitProject).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(prepared.before);
    const history = useEditorStore.getState().history;
    const quota = new StorageFullError(STORAGE_FULL_OPERATION.keep, 400);
    commitProject.mockRejectedValueOnce(quota);
    expect((await applyAskSet(look, targets, new AbortController().signal, ports))[0]).toMatchObject({
      applied: false, saved: false, reason: quota.message, storageFull: true,
    });
    expect(commit).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
  } finally { useEditorStore.setState(original, true); }
});
