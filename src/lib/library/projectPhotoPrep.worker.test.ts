// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const ports = vi.hoisted(() => ({ read: vi.fn(), witness: vi.fn() }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({ readProjectMethodSource: ports.read }));
vi.mock('@/lib/automation/generalImage/methodSampleProof', () => ({ methodSampleWitness: ports.witness }));
vi.mock('./photoMeasurementWorker', () => ({ measurePhotoMessage: vi.fn() }));
vi.mock('./projectThumbnailRender', () => ({ renderProjectThumbnail: vi.fn() }));
vi.mock('./projectPhotoBrandRaster', () => ({ decodeProjectPhotoForBrandMarks: vi.fn(async () => null) }));
vi.mock('./projectDocuments', () => ({ projectDocumentToFile: vi.fn() }));

import { prepareProjectPhoto } from './projectPhotoPrep.worker';
import type { LibraryDocumentRef } from './types';

const handleRef = (permission: string, over: Partial<LibraryDocumentRef> = {}) => ({
  id: 'a', title: 'a', width: 10, height: 10, thumbnail: null, layerCount: 1, addedAt: 1, sourceByteHash: 'expected',
  source: { kind: 'handle', handle: { queryPermission: async () => permission, getFile: async () => new File([], 'a.png', { type: 'image/png' }) } },
  ...over,
}) as unknown as LibraryDocumentRef;

describe('prep worker skip envelope', () => {
  it('answers no-access without reading the file or prompting', async () => {
    expect(await prepareProjectPhoto({ ref: handleRef('prompt'), thumbnail: false })).toEqual({ kind: 'skipped', reason: 'no-access' });
    expect(ports.read).not.toHaveBeenCalled();
  });
  it('answers too-large before touching the handle', async () => {
    expect(await prepareProjectPhoto({ ref: handleRef('granted', { width: 9000, height: 9000 }), thumbnail: false }))
      .toEqual({ kind: 'skipped', reason: 'too-large' });
  });
  it('answers unreadable when no witness can be minted and changed when the bytes differ', async () => {
    ports.read.mockResolvedValue({});
    ports.witness.mockResolvedValueOnce(null);
    expect(await prepareProjectPhoto({ ref: handleRef('granted'), thumbnail: false })).toEqual({ kind: 'skipped', reason: 'unreadable' });
    ports.witness.mockResolvedValueOnce({ originalByteDigest: 'other' });
    expect(await prepareProjectPhoto({ ref: handleRef('granted'), thumbnail: false })).toEqual({ kind: 'skipped', reason: 'changed' });
  });
});
