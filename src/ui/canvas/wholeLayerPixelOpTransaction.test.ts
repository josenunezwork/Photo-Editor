import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  commitWholeLayerPixelOpTransaction,
  WholeLayerPixelOpIntegrityError,
  wholeLayerPixelOpReadbackMatches,
} from './wholeLayerPixelOpTransaction';

const original = { width: 1, height: 1, data: Uint8Array.from([19, 23, 29, 31]) };
const expected = { width: 1, height: 1, data: Uint8Array.from([3, 5, 7, 255]) };
const witness = { documentId: 'doc-1', revision: 8 };

function transaction(overrides: Partial<Parameters<typeof commitWholeLayerPixelOpTransaction>[0]> = {}) {
  return {
    backupId: 'backup',
    finalId: 'final',
    layerId: 'layer-1',
    expectedDocumentId: 'doc-1',
    expectedRevision: 8,
    original,
    expected,
    copyLayer: () => true,
    upload: () => undefined,
    readback: () => expected,
    restoreLayer: () => true,
    disposeBackup: () => undefined,
    commit: () => witness,
    ...overrides,
  };
}

describe('whole-layer pixel operation transaction', () => {
  it('requires exact dimensions and byte-for-byte post-upload evidence', () => {
    expect(wholeLayerPixelOpReadbackMatches(expected, expected)).toBe(true);
    expect(wholeLayerPixelOpReadbackMatches(expected, { ...expected, data: Uint8Array.from([3, 5, 7, 254]) })).toBe(false);
    expect(wholeLayerPixelOpReadbackMatches(expected, { ...expected, width: 2 })).toBe(false);
    expect(wholeLayerPixelOpReadbackMatches(expected, null)).toBe(false);
  });

  it('returns only the commit witness and leaves successful snapshots history-owned', () => {
    const copies: string[] = [];
    const disposed: string[] = [];
    expect(commitWholeLayerPixelOpTransaction(transaction({
      copyLayer: (source, target) => { copies.push(`${source}:${target}`); return true; },
      disposeBackup: (id) => disposed.push(id),
    }))).toEqual(witness);
    expect(copies).toEqual(['layer-1:backup', 'layer-1:final']);
    expect(disposed).toEqual([]);
  });

  it.each([
    ['upload', transaction({ upload: () => { throw new Error('upload failed'); } })],
    ['final snapshot', transaction({ copyLayer: (_source, target) => target !== 'final' })],
    ['commit', transaction({ commit: () => { throw new Error('commit failed'); } })],
    ['readback', transaction({ readback: () => original })],
  ])('restores exact original bytes and cleans temporary snapshots after %s failure', (_name, value) => {
    const calls: string[] = [];
    const live = original.data.slice();
    const failing = {
      ...value,
      upload: () => {
        calls.push('upload');
        if (value.upload !== undefined) value.upload();
        live.set(expected.data);
      },
      readback: () => {
        calls.push('readback');
        return value.readback?.() ?? { ...original, data: live.slice() };
      },
      restoreLayer: () => { calls.push('restore'); live.set(original.data); return true; },
      disposeBackup: (id: string) => { calls.push(`dispose:${id}`); },
    };
    expect(() => commitWholeLayerPixelOpTransaction(failing)).toThrow();
    expect(Array.from(live)).toEqual(Array.from(original.data));
    expect(calls).toContain('restore');
    expect(calls).toContain('dispose:backup');
  });

  it('escalates a rollback failure as a distinct integrity error while attempting all cleanup', () => {
    const calls: string[] = [];
    try {
      commitWholeLayerPixelOpTransaction(transaction({
        upload: () => { calls.push('upload'); },
        readback: () => null,
        restoreLayer: () => { calls.push('restore'); return false; },
        disposeBackup: (id) => { calls.push(`dispose:${id}`); if (id === 'final') throw new Error('dispose final'); },
      }));
      throw new Error('Expected integrity error.');
    } catch (error) {
      expect(error).toBeInstanceOf(WholeLayerPixelOpIntegrityError);
    }
    expect(calls).toEqual(['upload', 'restore', 'dispose:backup']);
  });

  it('rejects a mismatched commit witness inside the transaction and restores before disposal', () => {
    const calls: string[] = [];
    let readbacks = 0;
    expect(() => commitWholeLayerPixelOpTransaction(transaction({
      commit: () => ({ documentId: 'other-document', revision: 99 }),
      restoreLayer: () => { calls.push('restore'); return true; },
      readback: () => (readbacks++ === 0 ? expected : original),
      disposeBackup: (id) => calls.push(`dispose:${id}`),
    }))).toThrow('did not match the fenced document revision');
    expect(calls).toEqual(['restore', 'dispose:final', 'dispose:backup']);
  });

  it('attempts final and backup cleanup even when a post-upload snapshot fails', () => {
    const calls: string[] = [];
    let readbacks = 0;
    expect(() => commitWholeLayerPixelOpTransaction(transaction({
      copyLayer: (_source, target) => { calls.push(`copy:${target}`); return target !== 'final'; },
      restoreLayer: () => { calls.push('restore'); return true; },
      readback: () => (readbacks++ === 0 ? expected : original),
      disposeBackup: (id) => { calls.push(`dispose:${id}`); },
    }))).toThrow('post-operation snapshot');
    expect(calls).toEqual(['copy:backup', 'copy:final', 'restore', 'dispose:final', 'dispose:backup']);
  });
});

describe('CanvasView whole-layer operation fence contract', () => {
  it('defers all readback/process work until after exact identity and revision checks', () => {
    const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
    const action = source.slice(source.indexOf('const runWholeLayerPixelOp'), source.indexOf('const adaptiveEqualize'));
    const deferredFence = action.indexOf('const liveState = useEditorStore.getState();');
    expect(deferredFence).toBeGreaterThan(-1);
    expect(action.indexOf('compositorRef.current !== compositor')).toBeGreaterThan(deferredFence);
    expect(action.indexOf('liveState.resourceBridge !== resourceBridge')).toBeGreaterThan(deferredFence);
    expect(action.indexOf('liveDocument !== currentDocument')).toBeGreaterThan(deferredFence);
    expect(action.indexOf('liveDocument.revision !== currentDocument.revision')).toBeGreaterThan(deferredFence);
    expect(action.indexOf('liveLayer.id !== layer.id')).toBeGreaterThan(deferredFence);
    expect(action.indexOf('const sourcePixels = compositor.readLayerPixelsSrgb(liveLayer);')).toBeGreaterThan(deferredFence);
    expect(action.indexOf('commitWholeLayerPixelOpTransaction')).toBeGreaterThan(action.indexOf('const mutationState = useEditorStore.getState();'));
    expect(action).toContain('expectedDocumentId: currentDocument.id');
    expect(action).toContain('expectedRevision: currentDocument.revision + 1');
  });

  it('checks the run-local cancellation fence before and after the deferred yield, before readback, and beside commit', () => {
    const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
    const action = source.slice(source.indexOf('const runWholeLayerPixelOp'), source.indexOf('const adaptiveEqualize'));
    const deferred = action.indexOf('await deferHeavyWork');
    const firstFence = action.indexOf('assertCanvasMutationActive(options);', deferred);
    const readback = action.indexOf('const sourcePixels = compositor.readLayerPixelsSrgb(liveLayer);');
    const commitFence = action.lastIndexOf('assertCanvasMutationActive(options);');
    const commit = action.indexOf('commitWholeLayerPixelOpTransaction');
    expect(firstFence).toBeGreaterThan(deferred);
    expect(readback).toBeGreaterThan(firstFence);
    expect(commitFence).toBeGreaterThan(readback);
    expect(commit).toBeGreaterThan(commitFence);
    expect(source).toContain('if (options?.signal?.aborted) throw new Error');
  });
});
