import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linkedWitnessFileSize } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { projectPhotoPrepKey, readValidPhotoPrep, writeProjectPhotoPrep } from './projectPhotoPrepStore';
import type { LibraryDocumentRef, LibraryProject } from './types';

const hash = 'a'.repeat(64);
const folderRef: LibraryDocumentRef = { id: 'photo-folder', title: 'Photo', width: 8, height: 8, layerCount: 1, thumbnail: null,
  addedAt: 1, sourceByteHash: hash, storageBytes: 10, source: { kind: 'folder', grantId: 'b'.repeat(32), path: 'shoots/photo.png' } };
const project: LibraryProject = { id: 'project-folder', name: 'Project', createdAt: 1, updatedAt: 2, documents: [folderRef] };
const witness = { id: folderRef.id, sourceIdentity: folderRef.id, width: 8, height: 8, revision: 'file:5:10',
  decoder: 'browser-srgb-file-v1', orientation: 1, profile: 'srgb', pixelDigest: 'c'.repeat(64), originalByteDigest: hash };

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { storage: { estimate: vi.fn().mockResolvedValue({ usage: 0, quota: 3_000_000_000 }) } });
});
afterEach(() => vi.unstubAllGlobals());

describe('desktop folder photos in the prep cache', () => {
  // Pins main's behaviour: a folder photo has no prep key, so idle prep never writes or reads one and the
  // store's file-revision check is never reached for it. Giving folder photos a key needs the scheduler to read
  // the File on the host and post it to the prep worker first (a worker has no platform host).
  it('has no prep key and is never written or read', async () => {
    expect(projectPhotoPrepKey(project.id, folderRef)).toBeNull();
    expect(await writeProjectPhotoPrep(project, folderRef, { witness } as never)).toBe(false);
    expect(await readValidPhotoPrep(project, folderRef.id)).toBeNull();
  });

  // One parser for the linked witness revision: the Keep worker uses linkedWitnessFileSize, not its own regex.
  it('the Keep worker reads the witness size through linkedWitnessFileSize', () => {
    const worker = readFileSync(new URL('../../ui/projects/project-methods-lazy/projectMethodKeep.worker.ts', import.meta.url), 'utf8');
    const folderCheck = /async function folderFileMatchesWitness[\s\S]*?\n\}\n/u.exec(worker)?.[0] ?? '';
    expect(folderCheck).toContain('`${file.size}` === linkedWitnessFileSize(expected.revision)');
    expect(worker).not.toMatch(/\/\^file:/u);
    expect([linkedWitnessFileSize('file:5:10'), linkedWitnessFileSize('file:-1:0'), linkedWitnessFileSize('file:5:x')]).toEqual(['10', '0', null]);
  });
});
