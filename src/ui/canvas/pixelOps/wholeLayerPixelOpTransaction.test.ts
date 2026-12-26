import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { wholeLayerPixelOpReadbackMatches } from './wholeLayerPixelOpReadback';
import {
  commitWholeLayerPixelOpTransaction,
  WholeLayerPixelOpIntegrityError,
  wholeLayerPixelOpPublicationIsExact,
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

    const backing = new Uint8Array(24);
    for (let i = 0; i < backing.length; i += 1) backing[i] = (i * 37) & 0xff;
    const unalignedA = { width: 2, height: 2, data: backing.subarray(1, 17) };
    const unalignedB = { width: 2, height: 2, data: backing.slice(1, 17) };
    expect(wholeLayerPixelOpReadbackMatches(unalignedA, unalignedB)).toBe(true);
    const tailChanged = backing.slice(1, 17);
    tailChanged[15] ^= 1;
    expect(wholeLayerPixelOpReadbackMatches(unalignedA, { width: 2, height: 2, data: tailChanged })).toBe(false);
  });

  it('uses GPU-side uploadAndVerify and verifyRollback hooks without falling back to full CPU readback', () => {
    const calls: string[] = [];
    expect(commitWholeLayerPixelOpTransaction(transaction({
      upload: () => { calls.push('cpu-upload'); },
      readback: () => { calls.push('cpu-readback'); return expected; },
      uploadAndVerify: () => { calls.push('gpu-upload-verify'); return true; },
      verifyRollback: () => { calls.push('gpu-verify-rollback'); return true; },
    }))).toEqual(witness);
    expect(calls).toEqual(['gpu-upload-verify']);

    const rollbackCalls: string[] = [];
    expect(() => commitWholeLayerPixelOpTransaction(transaction({
      readback: () => { rollbackCalls.push('cpu-readback'); return original; },
      uploadAndVerify: () => { rollbackCalls.push('gpu-upload-verify'); return false; },
      restoreLayer: () => { rollbackCalls.push('restore'); return true; },
      verifyRollback: () => { rollbackCalls.push('gpu-verify-rollback'); return true; },
      disposeBackup: (id) => { rollbackCalls.push(`dispose:${id}`); },
    }))).toThrow('readback did not match');
    expect(rollbackCalls).toEqual(['gpu-upload-verify', 'restore', 'gpu-verify-rollback', 'dispose:backup']);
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

  it('requires the exact published object to retain the exact top command', () => {
    const command = { label: 'Whole-layer action', do: () => undefined, undo: () => undefined };
    const published = createDocument({
      id: witness.documentId,
      name: 'Whole-layer publication',
      width: 1,
      height: 1,
      layers: [createRasterLayer({ name: 'Layer', width: 1, height: 1 })],
    });
    published.revision = witness.revision;
    expect(wholeLayerPixelOpPublicationIsExact({
      witness,
      published,
      publishedCommand: command,
      topUndoCommand: command,
    })).toBe(true);
    expect(wholeLayerPixelOpPublicationIsExact({
      witness,
      published: { ...published },
      // `commandPublishedForDocument` returns null for a same-revision clone.
      publishedCommand: null,
      topUndoCommand: command,
    })).toBe(false);
    expect(wholeLayerPixelOpPublicationIsExact({
      witness,
      published,
      publishedCommand: command,
      topUndoCommand: { ...command },
    })).toBe(false);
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

  it('quarantines a mismatched post-publication witness without touching history-owned snapshots', () => {
    const calls: string[] = [];
    const copies: string[] = [];
    let commitCalls = 0;
    expect(() => commitWholeLayerPixelOpTransaction(transaction({
      copyLayer: (source, target) => { copies.push(`${source}:${target}`); return true; },
      commit: () => {
        commitCalls += 1;
        return { documentId: 'other-document', revision: 99 };
      },
      restoreLayer: () => { calls.push('restore'); return true; },
      disposeBackup: (id) => calls.push(`dispose:${id}`),
    }))).toThrow('commit state is uncertain');
    expect(commitCalls).toBe(1);
    expect(copies).toEqual(['layer-1:backup', 'layer-1:final']);
    expect(calls).toEqual([]);
  });

  it.each([
    ['null witness', () => null],
    ['throwing commit', () => { throw new Error('commit failed'); }],
  ])('rolls back and disposes both snapshots when publication returns %s', (_name, commit) => {
    const calls: string[] = [];
    let live = expected;
    expect(() => commitWholeLayerPixelOpTransaction(transaction({
      commit,
      readback: () => live,
      restoreLayer: () => { calls.push('restore'); live = original; return true; },
      disposeBackup: (id) => calls.push(`dispose:${id}`),
    }))).toThrow();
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
