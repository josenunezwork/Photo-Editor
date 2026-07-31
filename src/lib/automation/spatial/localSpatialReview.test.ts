import { describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';

import {
  assertLocalSpatialReviewSourceCurrent,
  hashReviewedSpatialCleanupPng,
  isLocalSpatialReviewSourceCurrent,
  localSpatialReviewLoadFailureCode,
  materializeLocalSpatialReviewSource,
} from './localSpatialReview';

function handleRef(handle: FileSystemFileHandle): LibraryDocumentRef {
  return { id: 'document-1', title: 'Original.png', width: 2, height: 2, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle } };
}

function snapshotRef(): LibraryDocumentRef {
  return { id: 'document-1', title: 'Saved.psd', width: 2, height: 2, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-1' } };
}

describe('local spatial review materialization', () => {
  it('classifies only fixed safe load failures without exposing arbitrary error text', () => {
    expect(localSpatialReviewLoadFailureCode(new Error('Local read permission is required before spatial cleanup.'))).toBe('permission-denied');
    expect(localSpatialReviewLoadFailureCode(new Error('This document is no longer available for spatial cleanup.'))).toBe('source-unavailable');
    expect(localSpatialReviewLoadFailureCode(new Error('/private/photos/secret.png'))).toBe('unknown');
    expect(localSpatialReviewLoadFailureCode({ message: 'Local read permission is required before spatial cleanup.' })).toBe('unknown');
  });

  it('opens a handle once and binds the same File identity to its exact content witness', async () => {
    const file = new File(['exact pixels'], 'Original.png', { type: 'image/png', lastModified: 7 });
    const getFile = vi.fn(async () => file);
    const result = await materializeLocalSpatialReviewSource(handleRef({ getFile } as unknown as FileSystemFileHandle), { requestReadPermission: async () => true });

    expect(result.file).toBe(file);
    expect(getFile).toHaveBeenCalledTimes(1);
    expect(result.source).toMatchObject({ kind: 'handle', witness: { kind: 'file-content-v2', byteLength: 12, lastModified: 7 } });
    expect(await isLocalSpatialReviewSourceCurrent(result)).toBe(true);
    expect(Object.keys(result).join(' ')).not.toMatch(/provider|network/i);
  });

  it('uses a fixed message for permission denial and does not read the file', async () => {
    const getFile = vi.fn();
    await expect(materializeLocalSpatialReviewSource(handleRef({ getFile } as unknown as FileSystemFileHandle), { requestReadPermission: async () => false }))
      .rejects.toThrow('Local read permission is required before spatial cleanup.');
    expect(getFile).not.toHaveBeenCalled();
  });

  it('rejects same-size and same-mtime replacement bytes before action', async () => {
    const original = new File(['aaaa'], 'original.png', { lastModified: 7 });
    const result = await materializeLocalSpatialReviewSource(handleRef({ getFile: async () => original } as unknown as FileSystemFileHandle), { requestReadPermission: async () => true });
    const replacement = new File(['bbbb'], 'replacement.png', { lastModified: 7 });
    expect(await isLocalSpatialReviewSourceCurrent(result, replacement)).toBe(false);
    await expect(assertLocalSpatialReviewSourceCurrent(result, replacement)).rejects.toThrow('This document source changed before spatial cleanup.');
  });

  it('binds the exact reconstructed snapshot File to its tile id and digest', async () => {
    const file = new File(['saved pixels'], 'Saved.png', { type: 'image/png' });
    const reconstruct = vi.fn(async () => file);
    const result = await materializeLocalSpatialReviewSource(snapshotRef(), { projectDocumentToFile: reconstruct });
    expect(result.file).toBe(file);
    expect(reconstruct).toHaveBeenCalledWith(expect.objectContaining({ id: 'document-1', title: 'Saved.psd', source: { kind: 'snapshot', tileDocumentId: 'tile-1' } }));
    expect(result.source).toMatchObject({ kind: 'snapshot-content-v1', tileDocumentId: 'tile-1', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    await expect(assertLocalSpatialReviewSourceCurrent(result)).resolves.toBeUndefined();
  });

  it('detaches data before awaits and rejects accessor/prototype references', async () => {
    const ref = snapshotRef();
    let release!: () => void;
    const pending = materializeLocalSpatialReviewSource(ref, { projectDocumentToFile: async (received) => {
      await new Promise<void>((resolve) => { release = resolve; });
      expect(received.title).toBe('Saved.psd');
      expect(received.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1' });
      return new File(['saved'], 'saved.png', { type: 'image/png' });
    } });
    ref.title = 'Changed.png';
    (ref.source as { tileDocumentId: string }).tileDocumentId = 'changed-tile';
    release();
    await expect(pending).resolves.toMatchObject({ source: { tileDocumentId: 'tile-1' } });

    const accessor = Object.create(null) as LibraryDocumentRef;
    Object.assign(accessor, snapshotRef());
    Object.defineProperty(accessor, 'title', { get: () => 'unsafe', enumerable: true });
    await expect(materializeLocalSpatialReviewSource(accessor)).rejects.toThrow('This document cannot be used for spatial cleanup.');
    const polluted = Object.create({ id: 'document-1' }) as LibraryDocumentRef;
    Object.assign(polluted, snapshotRef());
    delete (polluted as Partial<LibraryDocumentRef>).id;
    await expect(materializeLocalSpatialReviewSource(polluted)).rejects.toThrow('This document cannot be used for spatial cleanup.');
  });

  it('rejects placeholder and unavailable sources without echoing caller metadata', async () => {
    const placeholder = { ...snapshotRef(), title: 'private-name.png', source: { kind: 'placeholder', reason: 'remote-pending' } } as LibraryDocumentRef;
    await expect(materializeLocalSpatialReviewSource(placeholder)).rejects.toThrow('This document cannot be used for spatial cleanup.');
    await expect(materializeLocalSpatialReviewSource(snapshotRef(), { projectDocumentToFile: async () => null }))
      .rejects.toThrow('This document is no longer available for spatial cleanup.');
  });

  it('hashes the exact reviewed PNG Blob only', async () => {
    const png = new Blob(['png-bytes'], { type: 'image/png' });
    await expect(hashReviewedSpatialCleanupPng(png)).resolves.toMatch(/^[a-f0-9]{64}$/);
    await expect(hashReviewedSpatialCleanupPng(new Blob(['png-bytes'], { type: 'image/jpeg' }))).rejects.toThrow('PNG Blob');
  });
});
