import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { PixelBuffer } from '@/lib/export/encode';
import type { LoadedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { SavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { SyncArchiveSnapshot } from '@/lib/library/syncArchive';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import type { IngestSource, IngestSummary } from '@/lib/library/bulkIngest';
import type {
  LibraryDocumentRef,
  LibraryDocumentVersion,
  LibraryProject,
} from '@/lib/library/types';

import {
  buildProjectArchive,
  importProjectArchive,
  isProjectArchiveFile,
  parseProjectArchive,
  type BuildProjectArchiveDeps,
  type ImportProjectArchiveDeps,
} from './projectArchive';

/**
 * Fake PNG codec (dimensions in an 8-byte header) — the same seam
 * `syncArchive.test.ts` uses so the round-trip runs in node without a canvas.
 */
function fakeEncode(pixels: ReadbackPixels): Promise<Uint8Array> {
  const out = new Uint8Array(8 + pixels.data.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, pixels.width);
  view.setUint32(4, pixels.height);
  out.set(pixels.data, 8);
  return Promise.resolve(out);
}

function fakeDecode(bytes: Uint8Array): Promise<PixelBuffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  return Promise.resolve({ width, height, data: bytes.slice(8) });
}

function solidBuffer(width: number, height: number, seed: number): PixelBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = (seed + i) % 256;
  }
  return { width, height, data };
}

function oneLayerSnapshot(name: string): LoadedProjectDocumentSnapshot {
  const layer = createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 2 });
  const document = createDocument({ name, width: 4, height: 2, layers: [layer] });
  return {
    document,
    composite: solidBuffer(4, 2, 10),
    layerPixels: new Map<string, PixelBuffer>([[layer.id, solidBuffer(4, 2, 40)]]),
    maskPixels: new Map<string, PixelBuffer>(),
  };
}

function snapshotRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id: 'ref-snap',
    title: 'Sunset',
    width: 4,
    height: 2,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
    addedAt: 1_000,
    ...overrides,
  };
}

function handleRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id: 'ref-handle',
    title: 'Portrait',
    width: 2,
    height: 2,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'handle', handle: {} as FileSystemFileHandle },
    addedAt: 2_000,
    ...overrides,
  };
}

function makeProject(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'proj-1',
    name: 'Wedding',
    createdAt: 500,
    updatedAt: 900,
    documents: [],
    ...overrides,
  };
}

function buildDeps(handleBytes: Uint8Array = new Uint8Array([1, 2, 3])): BuildProjectArchiveDeps {
  return {
    loadSnapshot: async (tileDocumentId) =>
      tileDocumentId === 'tile-1' ? oneLayerSnapshot('Sunset') : null,
    resolveHandleFile: async (ref) =>
      new File([handleBytes.slice().buffer as ArrayBuffer], `${ref.title}.png`, { type: 'image/png' }),
    encodePixels: fakeEncode,
  };
}

function readManifestJson(archive: Uint8Array): string {
  const files = unzipSync(archive);
  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) {
    throw new Error('archive is missing manifest.json');
  }
  return strFromU8(manifestBytes);
}

describe('buildProjectArchive → parseProjectArchive round-trip', () => {
  it('preserves project + document manifest fields including rating and flag', async () => {
    const project = makeProject({
      notes: 'shoot notes',
      colorTag: 'blue',
      documents: [
        snapshotRef({ rating: 5, flag: 'pick' }),
        handleRef({ rating: 3 }),
      ],
    });

    const archive = await buildProjectArchive(project, buildDeps());
    const { manifest, files } = parseProjectArchive(archive);

    expect(manifest.format).toBe('gimpshop-project');
    expect(manifest.version).toBe(1);
    expect(manifest.project).toMatchObject({
      name: 'Wedding',
      notes: 'shoot notes',
      colorTag: 'blue',
      createdAt: 500,
      updatedAt: 900,
    });

    expect(manifest.documents).toHaveLength(2);
    const [snap, handle] = manifest.documents;
    expect(snap).toMatchObject({
      id: 'ref-snap',
      title: 'Sunset',
      sourceKind: 'snapshot',
      rating: 5,
      flag: 'pick',
      entry: 'documents/ref-snap.gimpshop',
    });
    expect(handle).toMatchObject({
      id: 'ref-handle',
      title: 'Portrait',
      sourceKind: 'handle',
      rating: 3,
      entry: 'files/ref-handle/Portrait.png',
    });
    expect(handle?.flag).toBeUndefined();

    // Both documents' bytes are present in the archive.
    expect(files['documents/ref-snap.gimpshop']).toBeInstanceOf(Uint8Array);
    expect(Array.from(files['files/ref-handle/Portrait.png'] ?? [])).toEqual([1, 2, 3]);
    expect(manifest.excluded).toEqual([]);
  });

  it('excludes placeholder documents and records them in manifest.excluded', async () => {
    const project = makeProject({
      documents: [
        snapshotRef(),
        {
          ...handleRef(),
          id: 'ref-ghost',
          title: 'Elsewhere',
          source: { kind: 'placeholder', reason: 'remote-pending' },
        },
      ],
    });

    const archive = await buildProjectArchive(project, buildDeps());
    const { manifest, files } = parseProjectArchive(archive);

    expect(manifest.documents.map((entry) => entry.id)).toEqual(['ref-snap']);
    expect(manifest.excluded).toHaveLength(1);
    expect(manifest.excluded[0]?.title).toBe('Elsewhere');
    expect(files['files/ref-ghost/Elsewhere.png']).toBeUndefined();
  });

  it('never serializes versions or device-local analytics', async () => {
    const versions: LibraryDocumentVersion[] = [
      { id: 'v1', tileDocumentId: 'tile-v1', savedAt: 10, estimatedBytes: 99, revisionAtSave: 2 },
    ];
    const project = makeProject({
      documents: [
        snapshotRef({
          versions,
          storageBytes: 123_456,
          openCount: 7,
          lastOpenedAt: 8_888,
          revisionAtAdd: 4,
        }),
      ],
    });

    const archive = await buildProjectArchive(project, buildDeps());
    const json = readManifestJson(archive);

    expect(json).not.toContain('versions');
    expect(json).not.toContain('tile-v1');
    expect(json).not.toContain('storageBytes');
    expect(json).not.toContain('openCount');
    expect(json).not.toContain('lastOpenedAt');
    expect(json).not.toContain('revisionAtAdd');
  });
});

describe('parseProjectArchive rejection', () => {
  it('throws on a junk / foreign manifest', () => {
    const archive = zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'nope', version: 9 })) });
    expect(() => parseProjectArchive(archive)).toThrow(/not a supported .gimpshoproj/i);
  });

  it('throws when manifest.json is absent', () => {
    const archive = zipSync({ 'random.txt': strToU8('hi') });
    expect(() => parseProjectArchive(archive)).toThrow(/missing manifest\.json/i);
  });

  it('throws on a malformed document entry', () => {
    const manifest = {
      format: 'gimpshop-project',
      version: 1,
      project: { name: 'x', createdAt: 1, updatedAt: 2 },
      documents: [{ id: 'a', title: 't', width: 1, height: 1, layerCount: 1, addedAt: 0, sourceKind: 'bogus', entry: 'e' }],
      excluded: [],
    };
    const archive = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)) });
    expect(() => parseProjectArchive(archive)).toThrow(/unknown document source kind/i);
  });
});

describe('importProjectArchive', () => {
  function importDeps(
    existingProjectNames: string[],
    sink: { added: LibraryDocumentRef[]; created: string[]; ingested: IngestSource[] },
  ): ImportProjectArchiveDeps {
    let counter = 0;
    return {
      existingProjectNames,
      createProject: async (input) => {
        sink.created.push(input.name);
        return { id: 'new-proj', name: input.name, createdAt: 0, updatedAt: 0, documents: [] };
      },
      addDocumentToProject: async (_projectId, ref) => {
        sink.added.push(ref);
      },
      archiveToSnapshot: async (bytes): Promise<SyncArchiveSnapshot> =>
        syncArchiveToSnapshot(bytes, { decodePng: fakeDecode }),
      saveSnapshot: async (): Promise<SavedProjectDocumentSnapshot> => {
        counter += 1;
        return { tileDocumentId: `saved-${counter.toString()}`, estimatedBytes: 4_096 };
      },
      ingestFiles: async (sources): Promise<IngestSummary> => {
        sink.ingested.push(...sources);
        return { added: sources.length, skipped: [] };
      },
    };
  }

  it('mints fresh ids, de-collides the name, and re-persists snapshot rating/flag', async () => {
    const project = makeProject({
      name: 'Wedding',
      documents: [snapshotRef({ rating: 4, flag: 'reject' }), handleRef()],
    });
    const archive = await buildProjectArchive(project, buildDeps());
    const parsed = parseProjectArchive(archive);

    const sink = { added: [] as LibraryDocumentRef[], created: [] as string[], ingested: [] as IngestSource[] };
    const result = await importProjectArchive(parsed, importDeps(['wedding'], sink));

    expect(sink.created).toEqual(['Wedding (2)']);
    expect(result.projectId).toBe('new-proj');
    expect(result.added).toBe(2);

    // The snapshot doc was added directly with a fresh id and preserved cull metadata.
    expect(sink.added).toHaveLength(1);
    const restored = sink.added[0];
    expect(restored?.id).not.toBe('ref-snap');
    expect(restored?.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'saved-1' });
    expect(restored?.rating).toBe(4);
    expect(restored?.flag).toBe('reject');

    // The handle doc was routed to bulk ingest as a no-handle original file.
    expect(sink.ingested).toHaveLength(1);
    expect(sink.ingested[0]?.handle).toBeUndefined();
    expect(sink.ingested[0]?.file.name).toBe('Portrait.png');
  });

  it('reports manifest exclusions as skipped', async () => {
    const project = makeProject({
      documents: [
        snapshotRef(),
        { ...handleRef(), id: 'ghost', title: 'Away', source: { kind: 'placeholder', reason: 'remote-handle' } },
      ],
    });
    const archive = await buildProjectArchive(project, buildDeps());
    const parsed = parseProjectArchive(archive);

    const sink = { added: [] as LibraryDocumentRef[], created: [] as string[], ingested: [] as IngestSource[] };
    const result = await importProjectArchive(parsed, importDeps([], sink));

    expect(result.added).toBe(1);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.title).toBe('Away');
  });
});

describe('isProjectArchiveFile', () => {
  it('sniffs the .gimpshoproj extension and mime', () => {
    expect(isProjectArchiveFile(new File([], 'trip.gimpshoproj'))).toBe(true);
    expect(isProjectArchiveFile(new File([], 'TRIP.GIMPSHOPROJ'))).toBe(true);
    expect(isProjectArchiveFile(new File([], 'x', { type: 'application/x-gimpshop-project' }))).toBe(true);
    expect(isProjectArchiveFile(new File([], 'photo.gimpshop'))).toBe(false);
    expect(isProjectArchiveFile(new File([], 'photo.png'))).toBe(false);
  });
});
