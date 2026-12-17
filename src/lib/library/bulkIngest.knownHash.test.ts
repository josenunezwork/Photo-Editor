import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

import { ingestFilesToProject, type IngestDeps, type IngestSource } from './bulkIngest';
import type { LibraryDocumentRef } from './types';

// Ingest hashes every photo's bytes to find duplicates, then opens the photo, whose source provenance
// needs the same SHA-256. The real open path runs here (the repo's PNG decoder; no worker in Node), and
// every digest is recorded, so a second hash of the same bytes is counted rather than assumed.

/** Minimal straight-alpha ImageData for the Node open path. */
class NodeImageData {
  constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
}

let digestedLengths: number[] = [];

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('ImageData', NodeImageData);
  digestedLengths = [];
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
    digestedLengths.push((data as ArrayBuffer | ArrayBufferView).byteLength);
    return digest(algorithm, data);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function photo(name: string, seed: number): Promise<File> {
  // Distinct sizes keep each file's digests apart by length.
  const width = 5 + seed * 3;
  const data = new Uint8Array(width * 5 * 4).map((_, index) => (index * 37 + seed * 11) % 256);
  return new File([uint8ArrayToArrayBuffer(encodeRgba8Png({ width, height: 5, data }))], name, { type: 'image/png' });
}

function collectingDeps(): { deps: IngestDeps; refs: LibraryDocumentRef[] } {
  const refs: LibraryDocumentRef[] = [];
  return {
    refs,
    deps: {
      addDocumentToProject: async (_projectId, ref) => { refs.push(ref); },
      addDocumentsToProject: async (_projectId, batch) => { refs.push(...batch); },
      readConcurrency: 1,
    },
  };
}

describe('ingest hashes each photo file once', () => {
  it.each([
    ['a linked photo (Chromium handle, thumbnail-only open)', true],
    ['a stored photo (snapshot)', false],
  ] as const)('%s: the open reuses the ingest hash instead of hashing the file again', async (_name, linked) => {
    const files = [await photo('one.png', 1), await photo('two.png', 2)];
    const sources: IngestSource[] = files.map((file) => ({
      file,
      ...(linked ? { handle: { kind: 'file', name: file.name } as unknown as FileSystemFileHandle } : {}),
    }));
    const { deps, refs } = collectingDeps();

    const summary = await ingestFilesToProject(sources, 'project', deps);

    expect(summary.added).toBe(2);
    expect(new Set(files.map((file) => file.size)).size).toBe(2);
    expect(refs.every((ref) => /^[a-f0-9]{64}$/.test(ref.sourceByteHash ?? ''))).toBe(true);
    // Before: two SHA-256 passes over each file's bytes (ingest's duplicate hash, then provenance's).
    for (const file of files) {
      expect(digestedLengths.filter((length) => length === file.size)).toHaveLength(1);
    }
  });
});
