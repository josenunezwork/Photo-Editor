import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

import {
  spatialContentAwareFillMutationIsAllowed,
  sourceRasterEditSessionBlocksTransientDocument,
  sourceDocumentDraftBlocksTransientDocument,
  liveSessionIsTransientDocument,
  SPATIAL_CONTENT_AWARE_FILL_MAX_COVERAGE,
  selectionFromSpatialContentAwareFillMask,
  snapshotSpatialContentAwareFillRequest,
  type SpatialContentAwareFillLease,
} from './spatialContentAwareFill';
import {
  commitSpatialContentAwareFillResourceTransaction,
  contentAwareFillReadbackMatches,
  SpatialContentAwareFillIntegrityError
} from './spatialContentAwareFillCommit';

const target = { documentId: 'document-1', revision: 7, activeRasterLayerId: 'layer-1', width: 4, height: 3 };

function lease(): SpatialContentAwareFillLease {
  return Object.freeze({ documentId: 'document-1', assertActive: () => undefined });
}

function request(alpha8: Uint8Array, activeLease: SpatialContentAwareFillLease, width = 4, height = 3) {
  return {
    alpha8,
    width,
    height,
    expectedDocumentId: 'document-1',
    expectedDocumentRevision: 7,
    activeRasterLayerId: 'layer-1',
    lease: activeLease,
  };
}

function pixels(width = 1, height = 1, data = Uint8Array.from({ length: width * height * 4 }, (_value, index) => index + 1)) {
  return { width, height, data };
}

describe('reviewed spatial Content-Aware Fill masks', () => {
  it('copies caller-owned alpha bytes only after shape and exact lease validation', () => {
    const activeLease = lease();
    const alpha8 = new Uint8Array(12);
    alpha8[1] = 255;
    alpha8[6] = 128;
    const snapshotted = snapshotSpatialContentAwareFillRequest(request(alpha8, activeLease), target, activeLease);
    expect(snapshotted.ok).toBe(true);
    if (!snapshotted.ok) return;
    alpha8[1] = 0;

    const result = selectionFromSpatialContentAwareFillMask(snapshotted.snapshot, 4, 3);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.selection.data[1]).toBe(1);
    expect(result.selection.bounds).toEqual({ x: 1, y: 0, w: 2, h: 2 });
    expect(result.selectedPixels).toBe(2);
    expect(result.coverage).toBeCloseTo(2 / 12);
  });

  it('rejects retained, forged, and mutable lease objects at every identity fence', () => {
    const activeLease = lease();
    const forgedLease = Object.freeze({ documentId: 'document-1', assertActive: activeLease.assertActive });
    const mutableLease = { documentId: 'document-1', assertActive: () => undefined };
    expect(snapshotSpatialContentAwareFillRequest(request(new Uint8Array(12), forgedLease), target, activeLease)).toMatchObject({ ok: false });
    expect(snapshotSpatialContentAwareFillRequest(request(new Uint8Array(12), mutableLease), target, mutableLease)).toMatchObject({ ok: false });

    const accepted = snapshotSpatialContentAwareFillRequest(request(new Uint8Array([255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), activeLease), target, activeLease);
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(spatialContentAwareFillMutationIsAllowed(accepted.snapshot, target, false, activeLease)).toBe(true);
    expect(spatialContentAwareFillMutationIsAllowed(accepted.snapshot, target, false, forgedLease)).toBe(false);
    expect(spatialContentAwareFillMutationIsAllowed(accepted.snapshot, target, false, null)).toBe(false);
  });

  it('rejects accessors and unexpected request shape without invoking an accessor that could swap bytes', () => {
    const activeLease = lease();
    const getter = vi.fn(() => new Uint8Array(12));
    const accessorRequest = Object.create(null) as Record<string, unknown>;
    Object.defineProperties(accessorRequest, {
      alpha8: { enumerable: true, get: getter },
      width: { enumerable: true, value: 4 }, height: { enumerable: true, value: 3 },
      expectedDocumentId: { enumerable: true, value: 'document-1' }, expectedDocumentRevision: { enumerable: true, value: 7 },
      activeRasterLayerId: { enumerable: true, value: 'layer-1' }, lease: { enumerable: true, value: activeLease },
    });
    expect(snapshotSpatialContentAwareFillRequest(accessorRequest, target, activeLease)).toMatchObject({ ok: false });
    expect(getter).not.toHaveBeenCalled();
    expect(snapshotSpatialContentAwareFillRequest({ ...request(new Uint8Array(12), activeLease), extra: true }, target, activeLease)).toMatchObject({ ok: false });

    const proxyTraps = vi.fn();
    const proxiedBytes = new Proxy(new Uint8Array(12), { get: () => { proxyTraps(); throw new Error('trap'); } });
    expect(snapshotSpatialContentAwareFillRequest(request(proxiedBytes as unknown as Uint8Array, activeLease), target, activeLease)).toMatchObject({ ok: false });
    expect(proxyTraps).not.toHaveBeenCalled();

    const millionBytes = new Uint8Array(1_000_000);
    const large = snapshotSpatialContentAwareFillRequest(request(millionBytes, activeLease, 1_000, 1_000), { ...target, width: 1_000, height: 1_000 }, activeLease);
    expect(large.ok).toBe(true);
  });

  it('fails closed for mask dimensions, bytes, empty/full, and excessive coverage', () => {
    const activeLease = lease();
    expect(snapshotSpatialContentAwareFillRequest(request(new Uint8Array(11), activeLease), target, activeLease)).toMatchObject({ ok: false });
    expect(snapshotSpatialContentAwareFillRequest(request(new Uint8Array(1), activeLease, 4097, 4097), { ...target, width: 4097, height: 4097 }, activeLease)).toMatchObject({ ok: false });
    const empty = snapshotSpatialContentAwareFillRequest(request(new Uint8Array(12), activeLease), target, activeLease);
    expect(empty.ok && selectionFromSpatialContentAwareFillMask(empty.snapshot, 4, 3)).toMatchObject({ ok: false });
    const full = snapshotSpatialContentAwareFillRequest(request(new Uint8Array(12).fill(255), activeLease), target, activeLease);
    expect(full.ok && selectionFromSpatialContentAwareFillMask(full.snapshot, 4, 3)).toMatchObject({ ok: false });
    const overCoverage = new Uint8Array(100); overCoverage.fill(255, 0, Math.floor(100 * SPATIAL_CONTENT_AWARE_FILL_MAX_COVERAGE) + 1);
    const over = snapshotSpatialContentAwareFillRequest(request(overCoverage, activeLease, 10, 10), { ...target, width: 10, height: 10 }, activeLease);
    expect(over.ok && selectionFromSpatialContentAwareFillMask(over.snapshot, 10, 10)).toMatchObject({ ok: false });
  });

  it('disposes attempted backup IDs when the initial copy partially allocates then throws', () => {
    const calls: string[] = [];
    expect(() => commitSpatialContentAwareFillResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer',
      original: pixels(), readback: () => { calls.push('readback'); return null; },
      copyLayer: () => { calls.push('copy'); throw new Error('partial backup'); }, upload: () => calls.push('upload'),
      restoreLayer: () => true, disposeBackup: (id) => calls.push(`dispose:${id}`), commit: () => calls.push('commit'),
    })).toThrow('partial backup');
    expect(calls).toEqual(['copy', 'dispose:backup']);
  });

  it('rethrows an upload failure only after restore round-trips to the exact original', () => {
    const restored: string[] = [];
    const original = pixels(1, 1, Uint8Array.from([19, 23, 29, 31]));
    expect(() => commitSpatialContentAwareFillResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer', copyLayer: () => true,
      original, readback: () => { restored.push('readback'); return original; },
      upload: () => { throw new Error('upload interrupted'); }, restoreLayer: () => { restored.push('restore'); return true; },
      disposeBackup: (id) => restored.push(`dispose:${id}`), commit: () => undefined,
    })).toThrow('upload interrupted');
    expect(restored).toEqual(['restore', 'readback', 'dispose:backup']);

    expect(contentAwareFillReadbackMatches(original, pixels(1, 1, Uint8Array.from([19, 23, 29, 31])))).toBe(true);
    expect(contentAwareFillReadbackMatches(original, pixels(1, 1, Uint8Array.from([19, 23, 29, 30])))).toBe(false);
    expect(contentAwareFillReadbackMatches(original, pixels(2, 1, new Uint8Array(8)))).toBe(false);
    expect(contentAwareFillReadbackMatches(original, null)).toBe(false);
  });

  it('escalates false, missing, dimension-mismatched, or byte-mismatched rollback evidence with the original failure as cause', () => {
    const original = pixels(1, 1, Uint8Array.from([19, 23, 29, 31]));
    const operationalFailure = new Error('upload interrupted');
    const cases = [
      { restore: () => false, readback: () => original },
      { restore: () => true, readback: () => null },
      { restore: () => true, readback: () => pixels(2, 1, new Uint8Array(8)) },
      { restore: () => true, readback: () => pixels(1, 1, Uint8Array.from([19, 23, 29, 30])) },
      { restore: () => { throw new Error('restore failed'); }, readback: () => original },
    ];
    for (const testCase of cases) {
      try {
        commitSpatialContentAwareFillResourceTransaction({
          backupId: 'backup', finalId: 'final', layerId: 'layer', original,
          copyLayer: () => true, upload: () => { throw operationalFailure; },
          restoreLayer: testCase.restore, readback: testCase.readback,
          disposeBackup: () => undefined, commit: () => undefined,
        });
        throw new Error('Expected integrity failure.');
      } catch (error) {
        expect(error).toBeInstanceOf(SpatialContentAwareFillIntegrityError);
        expect((error as SpatialContentAwareFillIntegrityError).cause).toBe(operationalFailure);
      }
    }

    expect(() => commitSpatialContentAwareFillResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer', copyLayer: () => true,
      original, readback: () => original,
      upload: () => { throw new Error('upload interrupted'); }, restoreLayer: () => false,
      disposeBackup: () => undefined, commit: () => undefined,
    })).toThrow(SpatialContentAwareFillIntegrityError);
  });

  it('rolls back final-copy and commit failures while attempting every temporary cleanup', () => {
    const calls: string[] = [];
    const original = pixels();
    expect(() => commitSpatialContentAwareFillResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer',
      original, readback: () => original,
      copyLayer: (_source, targetId) => targetId !== 'final', upload: () => calls.push('upload'),
      restoreLayer: () => { calls.push('restore'); return true; }, disposeBackup: (id) => { calls.push(`dispose:${id}`); if (id === 'final') throw new Error('cleanup'); },
      commit: () => undefined,
    })).toThrow('verified post-fill snapshot');
    expect(calls).toEqual(['upload', 'restore', 'dispose:final', 'dispose:backup']);

    expect(() => commitSpatialContentAwareFillResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer', copyLayer: () => true, upload: () => undefined,
      original: pixels(), readback: () => pixels(),
      restoreLayer: () => true, disposeBackup: () => undefined, commit: () => { throw new Error('history failed'); },
    })).toThrow('history failed');
  });

  it('attempts every cleanup even when rollback and the first cleanup throw', () => {
    const calls: string[] = [];
    const original = pixels();
    expect(() => commitSpatialContentAwareFillResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer', original,
      copyLayer: (_source, targetId) => targetId !== 'final', upload: () => calls.push('upload'),
      restoreLayer: () => { calls.push('restore'); throw new Error('restore failed'); },
      readback: () => { calls.push('readback'); return original; },
      disposeBackup: (id) => { calls.push(`dispose:${id}`); if (id === 'final') throw new Error('final cleanup failed'); },
      commit: () => undefined,
    })).toThrow(SpatialContentAwareFillIntegrityError);
    expect(calls).toEqual(['upload', 'restore', 'dispose:final', 'dispose:backup']);
  });

  it('attempts every cleanup when rollback readback throws', () => {
    const calls: string[] = [];
    expect(() => commitSpatialContentAwareFillResourceTransaction({
      backupId: 'backup', finalId: 'final', layerId: 'layer', original: pixels(),
      copyLayer: (_source, targetId) => targetId !== 'final', upload: () => calls.push('upload'),
      restoreLayer: () => { calls.push('restore'); return true; },
      readback: () => { calls.push('readback'); throw new Error('readback failed'); },
      disposeBackup: (id) => calls.push(`dispose:${id}`), commit: () => undefined,
    })).toThrow(SpatialContentAwareFillIntegrityError);
    expect(calls).toEqual(['upload', 'restore', 'readback', 'dispose:final', 'dispose:backup']);
  });

  it('rejects a raster-edit race at the final mutation gate', () => {
    const activeLease = lease();
    const snapshotted = snapshotSpatialContentAwareFillRequest(request(new Uint8Array([255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), activeLease), target, activeLease);
    expect(snapshotted.ok).toBe(true);
    if (!snapshotted.ok) return;
    expect(spatialContentAwareFillMutationIsAllowed(snapshotted.snapshot, target, true, activeLease)).toBe(false);
  });

  it('blocks opening a transient document while the source has an active raster edit session', () => {
    expect(sourceRasterEditSessionBlocksTransientDocument(null, null, null)).toBe(false);
    expect(sourceRasterEditSessionBlocksTransientDocument({ layerId: 'source-layer' }, null, null)).toBe(true);
    expect(sourceRasterEditSessionBlocksTransientDocument(null, { layerId: 'source-layer' }, null)).toBe(true);
    expect(sourceRasterEditSessionBlocksTransientDocument(null, null, { layerId: 'source-layer' })).toBe(true);
  });

  it('blocks source move, transform, opacity, and effect drafts before a transient tab can open', () => {
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: false, opacityDraft: false, effectDraft: false })).toBe(false);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: true, transform: false, opacityDraft: false, effectDraft: false })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: true, opacityDraft: false, effectDraft: false })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: false, opacityDraft: true, effectDraft: false })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: false, opacityDraft: false, effectDraft: true })).toBe(true);
  });

  it('does not hold the recovery copy back while text is open, only what changes the photo', () => {
    const none = { move: false, transform: false, opacityDraft: false, effectDraft: false };
    expect(sourceDocumentDraftBlocksTransientDocument({ ...none, openText: true })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ ...none, openText: true }, true)).toBe(false);
    expect(sourceDocumentDraftBlocksTransientDocument({ ...none, openText: true, move: true }, true)).toBe(true);
  });

  it('routes Creative Studio capture through the same complete source-edit fence', () => {
    const source = readFileSync(new URL('../CanvasView.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('const readCreativeStudioEnvironment');
    const end = source.indexOf('const createCreativeStudioReview', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(source.slice(start, end)).toContain('sourceDocumentEditIsActive()');
  });

  it('never disposes a mismatched live source session while tearing down transient resources', () => {
    expect(liveSessionIsTransientDocument('transient', 'transient')).toBe(true);
    expect(liveSessionIsTransientDocument('source', 'transient')).toBe(false);
    expect(liveSessionIsTransientDocument(null, 'transient')).toBe(false);
  });
});
