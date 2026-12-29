import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { APP_SHORT_NAME } from '@/lib/brand';
import { loadProject, saveProject } from '@/lib/library/libraryDb';

import type { ReadbackPixels } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { PixelBuffer } from '@/lib/export/exportFormats';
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

import type { ArchiveLimits } from '@/lib/platform/archiveLimits';
import { countNoun } from '@/lib/shell/copyFormat';
import { PROJECT_ARCHIVE_RECEIPT_COPY, projectArchiveExcludedReason } from '@/ui/projects/projectArchiveReceiptCopy';

import { DocumentFileRefusal } from './documentFileRefusal';

import {
  buildProjectArchiveWithManifest,
  importProjectArchive,
  MAX_PROJECT_ARCHIVE_DOCUMENTS,
  openProjectArchive,
  PROJECT_ARCHIVE_NOT_REACHED_REASON,
  type BuildProjectArchiveDeps,
  type ImportProjectArchiveDeps,
} from './projectArchive';

const buildProjectArchive = async (...args: Parameters<typeof buildProjectArchiveWithManifest>) =>
  new Uint8Array(await (await buildProjectArchiveWithManifest(...args)).archive.arrayBuffer());

const openBytes = (bytes: Uint8Array, limits?: Partial<ArchiveLimits>) =>
  openProjectArchive(new Blob([bytes.slice().buffer as ArrayBuffer]), limits);

/**
 * Fake PNG codec (dimensions in an 8-byte header) — the same seam
 * `syncArchive.test.ts` uses so the round-trip runs in node without a canvas.
 */
function fakeEncode(pixels: ReadbackPixels): Promise<Uint8Array> {
  const out = new Uint8Array(29 + pixels.data.byteLength);
  const view = new DataView(out.buffer);
  out.set([137, 80, 78, 71, 13, 10, 26, 10]);
  view.setUint32(8, 13);
  out.set([73, 72, 68, 82], 12);
  view.setUint32(16, pixels.width);
  view.setUint32(20, pixels.height);
  out[24] = 8;
  out[25] = 6;
  out.set(pixels.data, 29);
  return Promise.resolve(out);
}

function fakeDecode(bytes: Uint8Array): Promise<PixelBuffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return Promise.resolve({ width, height, data: bytes.slice(29) });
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
  it('returns the exact manifest written during the archive build without reparsing', async () => {
    const result = await buildProjectArchiveWithManifest(makeProject({ documents: [snapshotRef()] }), buildDeps());

    expect(JSON.parse(readManifestJson(new Uint8Array(await result.archive.arrayBuffer())))).toEqual(result.manifest);
  });

  it('leaves out and explains a photo no file could hold, and still backs up the rest', async () => {
    const refused = (id: string) => snapshotRef({ id, title: id, source: { kind: 'snapshot', tileDocumentId: id } });
    const deps = buildDeps();
    const built = await buildProjectArchiveWithManifest(makeProject({ documents: [refused('huge'), refused('twice'), snapshotRef()] }), {
      ...deps,
      loadSnapshot: async (id) => {
        if (id === 'huge') throw new DocumentFileRefusal('size', 'Nothing was saved. Save again.');
        const snapshot = oneLayerSnapshot('Sunset');
        if (id !== 'twice') return snapshot;
        const layer = snapshot.document.layers[0]!;
        return { ...snapshot, document: { ...snapshot.document, layers: [layer, layer] } };
      },
    });
    expect(built.manifest.documents.map((entry) => entry.title)).toEqual(['Sunset']);
    expect(built.manifest.excluded.map((entry) => entry.title)).toEqual(['huge', 'twice']);
    // The project screen turns each stored reason into one with a way out; a changed reason would fall to "unknown".
    expect(built.manifest.excluded.map((entry) => projectArchiveExcludedReason(entry.reason)))
      .toEqual([PROJECT_ARCHIVE_RECEIPT_COPY.excludedTooLarge, PROJECT_ARCHIVE_RECEIPT_COPY.excludedDetails]);
    await expect(openProjectArchive(built.archive)).resolves.toBeDefined();
  });

  it('opens an archive whose project and photo have empty names', async () => {
    const built = await buildProjectArchiveWithManifest(makeProject({ name: '', documents: [{ ...snapshotRef(), title: '' }] }), buildDeps());
    const opened = await openProjectArchive(built.archive);
    expect([opened.manifest.project.name, opened.manifest.documents[0]!.title]).toEqual(['Untitled', 'Untitled']);
  });

  it('refuses to build an archive whose list of photos and notes is over the size opening allows', async () => {
    const notes = 'x'.repeat(64 * 1024 * 1024);
    await expect(buildProjectArchiveWithManifest(makeProject({ notes, documents: [] }), buildDeps())).rejects.toThrow(/manifest\.json.*above the .* per-entry limit/);
  }, 60_000);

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
    const { manifest, readEntry } = await openBytes(archive);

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
    expect(await readEntry('documents/ref-snap.gimpshop')).toBeInstanceOf(Uint8Array);
    expect(Array.from((await readEntry('files/ref-handle/Portrait.png')) ?? [])).toEqual([1, 2, 3]);
    expect(manifest.excluded).toEqual([]);
  });

  it('carries rich text runs through the nested .gimpshop entry of a portable archive', async () => {
    // A portable project nests a real `.gimpshop` per snapshot document, so the
    // text sidecar crosses the writer/reader seam twice. This surface had zero
    // text coverage before CS3a.
    const snapshot = oneLayerSnapshot('Sunset');
    const headline = {
      align: 'left' as const, bold: false, color: '#101010', content: 'Launch the thing now',
      fontFamily: 'Inter', fontSize: 24, fontStretch: 100, fontWeight: 400, italic: false,
      letterSpacing: 0, lineHeight: 1.25, overflow: 'visible' as const, x: 1, y: 1,
      runs: [
        { start: 0, end: 6, style: { bold: true, fontSize: 48 } },
        { start: 11, end: 16, style: { color: '#ff0044' } },
      ],
    };
    snapshot.document.layers[0]!.text = headline;

    const archive = await buildProjectArchive(
      makeProject({ documents: [snapshotRef()] }),
      { ...buildDeps(), loadSnapshot: () => Promise.resolve(snapshot) },
    );
    const nested = await (await openBytes(archive)).readEntry('documents/ref-snap.gimpshop');

    expect(nested).toBeInstanceOf(Uint8Array);

    const restored: SyncArchiveSnapshot = await syncArchiveToSnapshot(nested!, { decodePng: fakeDecode });

    expect(restored.document.layers[0]!.text).toEqual(headline);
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
    const { manifest, readEntry } = await openBytes(archive);

    expect(manifest.documents.map((entry) => entry.id)).toEqual(['ref-snap']);
    expect(manifest.excluded).toHaveLength(1);
    expect(manifest.excluded[0]?.title).toBe('Elsewhere');
    expect(await readEntry('files/ref-ghost/Elsewhere.png')).toBeNull();
  });

  it('names a photo this build could not read among what it left out', async () => {
    const archive = await buildProjectArchive({ ...makeProject({ documents: [snapshotRef()] }), unreadablePhotos: [{ index: 1, title: 'Newer.png' }, { index: 2 }] }, buildDeps());
    const { manifest } = await openBytes(archive);
    expect(manifest.documents.map(entry => entry.id)).toEqual(['ref-snap']);
    expect(manifest.excluded).toHaveLength(2);
    expect(manifest.excluded[0]?.title).toBe('Newer.png');
    // The reason names the app, and one written under another name is still known.
    for (const reason of [manifest.excluded[0]!.reason, manifest.excluded[0]!.reason.replace(APP_SHORT_NAME, 'Another Editor')]) {
      expect(projectArchiveExcludedReason(reason)).toBe(PROJECT_ARCHIVE_RECEIPT_COPY.excludedUnreadable);
    }
  });

  it('returns a valid all-excluded archive and reports every exclusion', async () => {
    const result = await buildProjectArchiveWithManifest(
      makeProject({
        documents: [
          snapshotRef({ source: { kind: 'snapshot', tileDocumentId: 'missing' } }),
          { ...handleRef(), source: { kind: 'placeholder', reason: 'remote-pending' } },
        ],
      }),
      buildDeps(),
    );

    expect(result.manifest.documents).toEqual([]);
    expect(result.manifest.excluded.map((item) => item.title)).toEqual(['Sunset', 'Portrait']);
    expect((await openProjectArchive(result.archive)).manifest).toEqual(result.manifest);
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

describe('buildProjectArchive archive-limit invariant', () => {
  it('does not emit a portable archive that exceeds the manifest document cap', async () => {
    const documents = Array.from({ length: MAX_PROJECT_ARCHIVE_DOCUMENTS + 1 }, (_, index) =>
      handleRef({ id: `handle-${index.toString()}`, title: `Handle ${index.toString()}` }),
    );

    await expect(buildProjectArchive(makeProject({ documents }), buildDeps())).rejects.toThrow(
      new RegExp(`${countNoun(MAX_PROJECT_ARCHIVE_DOCUMENTS + 1, 'document')}.*${MAX_PROJECT_ARCHIVE_DOCUMENTS.toLocaleString('en-US')}-document limit`, 'i'),
    );
  });

  it('builds bytes that open under the exact same injected limits', async () => {
    const project = makeProject({
      documents: [
        handleRef({ id: 'handle-a', title: 'A' }),
        handleRef({ id: 'handle-b', title: 'B' }),
      ],
    });
    const archive = await buildProjectArchive(project, buildDeps(new Uint8Array([4, 5, 6, 7])));
    const expanded = unzipSync(archive);
    const expandedSizes = Object.values(expanded).map((bytes) => bytes.byteLength);
    const limits = {
      maxCompressedBytes: archive.byteLength,
      maxEntries: Object.keys(expanded).length,
      maxEntryExpandedBytes: Math.max(...expandedSizes),
      maxTotalExpandedBytes: expandedSizes.reduce((total, size) => total + size, 0),
    };

    const rebuilt = await buildProjectArchive(project, buildDeps(new Uint8Array([4, 5, 6, 7])), { limits });

    await expect(openBytes(rebuilt, limits)).resolves.toBeDefined();
  });

  it('accepts exact per-entry and total-expanded boundaries', async () => {
    const project = makeProject({ documents: [handleRef({ title: 'Exact' })] });
    const source = new Uint8Array([1, 2, 3]);
    const archive = await buildProjectArchive(project, buildDeps(source));
    const files = unzipSync(archive);
    const sizes = Object.values(files).map((bytes) => bytes.byteLength);

    await expect(buildProjectArchive(project, buildDeps(source), {
      limits: {
        maxCompressedBytes: archive.byteLength,
        maxEntries: Object.keys(files).length,
        maxEntryExpandedBytes: Math.max(...sizes),
        maxTotalExpandedBytes: sizes.reduce((total, size) => total + size, 0),
      },
    })).resolves.toBeInstanceOf(Uint8Array);
  });

  it('fails the export instead of silently excluding a readable document at the entry budget', async () => {
    const project = makeProject({ documents: [handleRef()] });

    await expect(buildProjectArchive(project, buildDeps(), {
      limits: { maxEntries: 1 },
    })).rejects.toMatchObject({
      code: 'entry-count-limit',
      actual: 2,
      limit: 1,
    });
  });

  it('rejects per-entry and cumulative expanded-byte overflow before zipping', async () => {
    const project = makeProject({ documents: [handleRef()] });

    await expect(buildProjectArchive(project, buildDeps(new Uint8Array([1, 2, 3, 4])), {
      limits: { maxEntryExpandedBytes: 3 },
    })).rejects.toMatchObject({
      code: 'entry-expanded-limit',
      entryName: 'files/ref-handle/Portrait.png',
    });

    await expect(buildProjectArchive(project, buildDeps(new Uint8Array([1, 2, 3, 4])), {
      limits: { maxTotalExpandedBytes: 3 },
    })).rejects.toMatchObject({
      code: 'total-expanded-limit',
      entryName: 'files/ref-handle/Portrait.png',
    });
  });

  it('checks the compressed output cap while the archive is written', async () => {
    const project = makeProject({ documents: [handleRef()] });
    const archive = await buildProjectArchive(project, buildDeps());

    await expect(buildProjectArchive(project, buildDeps(), {
      limits: { maxCompressedBytes: archive.byteLength - 1 },
    })).rejects.toMatchObject({
      code: 'compressed-file-limit',
      limit: archive.byteLength - 1,
    });
    await expect(buildProjectArchive(project, buildDeps(), {
      limits: { maxCompressedBytes: archive.byteLength },
    })).resolves.toHaveLength(archive.byteLength);
  });
});

describe('openProjectArchive rejection', () => {
  it('throws on a junk / foreign manifest', async () => {
    const archive = zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'nope', version: 9 })) });
    await expect(openBytes(archive)).rejects.toThrow(/not a supported project archive/i);
  });

  it('throws a clear message instead of the raw JSON error when manifest.json is damaged', async () => {
    const archive = zipSync({ 'manifest.json': strToU8('{"version": 1, "project": ') });
    await expect(openBytes(archive)).rejects.toThrow(/damaged manifest\.json/i);
  });

  it('throws when manifest.json is absent', async () => {
    const archive = zipSync({ 'random.txt': strToU8('hi') });
    await expect(openBytes(archive)).rejects.toThrow(/missing manifest\.json/i);
  });

  it('throws on a file that is not a ZIP at all', async () => {
    await expect(openBytes(strToU8('definitely not a zip archive'))).rejects.toThrow(/damaged or is not a ZIP/i);
  });

  it('throws on a malformed document entry', async () => {
    const manifest = {
      format: 'gimpshop-project',
      version: 1,
      project: { name: 'x', createdAt: 1, updatedAt: 2 },
      documents: [{ id: 'a', title: 't', width: 1, height: 1, layerCount: 1, addedAt: 0, sourceKind: 'bogus', entry: 'e' }],
      excluded: [],
    };
    const archive = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)) });
    await expect(openBytes(archive)).rejects.toThrow(/unknown document source kind/i);
  });

  it('rejects duplicate document ids and ZIP entry paths before import work starts', async () => {
    const base = {
      id: 'doc-a', title: 'One', width: 1, height: 1, layerCount: 1, addedAt: 0, sourceKind: 'handle', entry: 'files/doc-a/one.png',
    };
    const manifest = {
      format: 'gimpshop-project', version: 1,
      project: { name: 'x', createdAt: 1, updatedAt: 2 }, excluded: [], documents: [base, { ...base, title: 'Two' }],
    };
    await expect(openBytes(zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)) }))).rejects.toThrow(/duplicate document id/i);

    manifest.documents[1] = { ...base, id: 'doc-b', title: 'Two' };
    await expect(openBytes(zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)) }))).rejects.toThrow(/duplicate document entry path/i);
  });

  it('caps manifest documents independently from the ZIP entry limit', async () => {
    const documents = Array.from({ length: MAX_PROJECT_ARCHIVE_DOCUMENTS + 1 }, (_, index) => ({
      id: `doc-${index.toString()}`,
      title: `Document ${index.toString()}`,
      width: 1,
      height: 1,
      layerCount: 1,
      addedAt: index,
      sourceKind: 'handle',
      entry: `files/doc-${index.toString()}/source.png`,
    }));
    const manifest = {
      format: 'gimpshop-project', version: 1,
      project: { name: 'x', createdAt: 1, updatedAt: 2 }, excluded: [], documents,
    };

    await expect(openBytes(zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)) }))).rejects.toThrow(
      new RegExp(`${countNoun(MAX_PROJECT_ARCHIVE_DOCUMENTS + 1, 'document')}.*${MAX_PROJECT_ARCHIVE_DOCUMENTS.toLocaleString('en-US')}-document limit`, 'i'),
    );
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
        // `total`/`stopped` came with the ingest AbortSignal (cf-f1-ingest-stop);
        // this double never aborts, so it reports the whole batch as completed.
        return { added: sources.length, skipped: [], total: sources.length, stopped: false };
      },
    };
  }

  it('mints fresh ids, de-collides the name, and re-persists snapshot rating/flag', async () => {
    const project = makeProject({
      name: 'Wedding',
      documents: [snapshotRef({ rating: 4, flag: 'reject' }), handleRef()],
    });
    const archive = await buildProjectArchive(project, buildDeps());
    const parsed = await openBytes(archive);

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

  it('keeps the " (2)" suffix inside the 200-character limit when an imported 200-character name is already taken', async () => {
    const longName = 'A'.repeat(200);
    const archive = await buildProjectArchive(makeProject({ name: longName, documents: [] }), buildDeps());
    const parsed = await openBytes(archive);
    const sink = { added: [] as LibraryDocumentRef[], created: [] as string[], ingested: [] as IngestSource[] };
    await importProjectArchive(parsed, importDeps([longName], sink));
    expect(sink.created).toHaveLength(1);
    expect(sink.created[0]).toHaveLength(200);
    expect(sink.created[0]?.endsWith(' (2)')).toBe(true);
  });

  it('reports manifest exclusions as skipped', async () => {
    const project = makeProject({
      documents: [
        snapshotRef(),
        { ...handleRef(), id: 'ghost', title: 'Away', source: { kind: 'placeholder', reason: 'remote-handle' } },
      ],
    });
    const archive = await buildProjectArchive(project, buildDeps());
    const parsed = await openBytes(archive);

    const sink = { added: [] as LibraryDocumentRef[], created: [] as string[], ingested: [] as IngestSource[] };
    const result = await importProjectArchive(parsed, importDeps([], sink));

    expect(result.added).toBe(1);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.title).toBe('Away');
  });

  it('preserves every collection field across both snapshot and linked-file archive entries on real restore', async () => {
    const { IDBFactory } = await import('fake-indexeddb');
    const { encodeRgba8Png } = await import('@/lib/export/pngWriter');
    const { ingestFilesToProject } = await import('@/lib/library/bulkIngest');
    const { saveProjectDocumentSnapshotDetailed } = await import('@/lib/library/projectDocuments');
    const { appendProjectDocument, loadProject, saveProject } = await import('@/lib/library/libraryDb');

    const previousIdb = globalThis.indexedDB;
    const previousImageData = globalThis.ImageData;
    globalThis.indexedDB = new IDBFactory();
    if (typeof globalThis.ImageData === 'undefined') {
      globalThis.ImageData = class FakeImageData {
        readonly data: Uint8ClampedArray;
        readonly width: number;
        readonly height: number;
        constructor(data: Uint8ClampedArray, width: number, height: number) {
          this.data = data;
          this.width = width;
          this.height = height;
        }
      } as unknown as typeof ImageData;
    }
    try {
      const handlePngA = encodeRgba8Png(solidBuffer(3, 2, 17));
      const handlePngB = encodeRgba8Png(solidBuffer(5, 4, 83));
      const handlePngC = encodeRgba8Png(solidBuffer(2, 3, 141));
      const sourceProject = makeProject({
        name: 'Autumn Portraits',
        notes: 'Deliver one warm edit and one monochrome version.',
        colorTag: 'orange',
        documents: [
          snapshotRef({
            id: 'snap-pick',
            title: 'Sunset — hero',
            width: 4,
            height: 2,
            layerCount: 1,
            addedAt: 10_000,
            rating: 5,
            flag: 'pick',
          }),
          handleRef({
            id: 'handle-rated-pick',
            title: 'Portrait: elderly woman',
            width: 3,
            height: 2,
            layerCount: 1,
            addedAt: 20_000,
            rating: 4,
            flag: 'pick',
          }),
          handleRef({
            id: 'handle-reject',
            title: 'Studio / gray-haired man',
            width: 5,
            height: 4,
            layerCount: 1,
            addedAt: 30_000,
            rating: 2,
            flag: 'reject',
          }),
          handleRef({
            id: 'handle-plain',
            title: 'Unrated candidate',
            width: 2,
            height: 3,
            layerCount: 1,
            addedAt: 40_000,
          }),
        ],
      });

      const built = await buildProjectArchiveWithManifest(sourceProject, {
        loadSnapshot: async (tileDocumentId) =>
          tileDocumentId === 'tile-1' ? oneLayerSnapshot('Sunset — hero') : null,
        resolveHandleFile: async (ref) => {
          const bytes = ref.id === 'handle-rated-pick'
            ? handlePngA
            : ref.id === 'handle-reject'
              ? handlePngB
              : handlePngC;
          return new File([bytes.slice().buffer as ArrayBuffer], `${ref.id}.png`, { type: 'image/png' });
        },
        encodePixels: fakeEncode,
      });

      const parsed = await openProjectArchive(built.archive);
      const result = await importProjectArchive(parsed, {
        existingProjectNames: ['Autumn Portraits'],
        createProject: async (input) => {
          const created: LibraryProject = {
            id: 'restored-proj',
            name: input.name,
            createdAt: 50_000,
            updatedAt: 50_000,
            documents: [],
            ...(input.notes !== undefined ? { notes: input.notes } : {}),
            ...(input.colorTag !== undefined ? { colorTag: input.colorTag } : {}),
          };
          await saveProject(created);
          return created;
        },
        addDocumentToProject: async (projectId, ref) => {
          await appendProjectDocument(projectId, ref, Date.now(), 'not-the-person');
        },
        archiveToSnapshot: (bytes) => syncArchiveToSnapshot(bytes, { decodePng: fakeDecode }),
        saveSnapshot: (snapshotInput) => saveProjectDocumentSnapshotDetailed(snapshotInput),
        ingestFiles: (sources, projectId) =>
          ingestFilesToProject(sources, projectId, {
            addDocumentToProject: async (targetId, ref) => {
              await appendProjectDocument(targetId, ref, Date.now(), 'not-the-person');
            },
          }),
      });

      expect(result.added).toBe(4);
      expect(result.skipped).toEqual([]);

      const restored = await loadProject(result.projectId);
      expect(restored).not.toBeNull();
      expect(restored?.name).toBe('Autumn Portraits (2)');
      expect(restored?.notes).toBe('Deliver one warm edit and one monochrome version.');
      expect(restored?.colorTag).toBe('orange');
      expect(restored?.documents).toHaveLength(4);
      expect(restored?.documents.map((doc) => ({
        title: doc.title,
        width: doc.width,
        height: doc.height,
        layerCount: doc.layerCount,
        addedAt: doc.addedAt,
        rating: doc.rating,
        flag: doc.flag,
        sourceKind: doc.source.kind,
        fidelity: doc.source.kind === 'snapshot' ? doc.source.fidelity : undefined,
      }))).toEqual([
        {
          title: 'Sunset — hero',
          width: 4,
          height: 2,
          layerCount: 1,
          addedAt: 10_000,
          rating: 5,
          flag: 'pick',
          sourceKind: 'snapshot',
          fidelity: 'editable',
        },
        {
          title: 'Portrait: elderly woman',
          width: 3,
          height: 2,
          layerCount: 1,
          addedAt: 20_000,
          rating: 4,
          flag: 'pick',
          sourceKind: 'snapshot',
          fidelity: 'editable',
        },
        {
          title: 'Studio / gray-haired man',
          width: 5,
          height: 4,
          layerCount: 1,
          addedAt: 30_000,
          rating: 2,
          flag: 'reject',
          sourceKind: 'snapshot',
          fidelity: 'editable',
        },
        {
          title: 'Unrated candidate',
          width: 2,
          height: 3,
          layerCount: 1,
          addedAt: 40_000,
          rating: undefined,
          flag: undefined,
          sourceKind: 'snapshot',
          fidelity: 'editable',
        },
      ]);
    } finally {
      globalThis.indexedDB = previousIdb;
      globalThis.ImageData = previousImageData;
    }
  });
});

describe('project archives at catalogue scale', () => {
  const THUMB = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=';

  function manyHandleRefs(count: number): LibraryDocumentRef[] {
    return Array.from({ length: count }, (_, index) => handleRef({
      id: `photo-${index.toString()}`,
      title: `Photo ${index.toString()}`,
      addedAt: index,
      thumbnail: `${THUMB.slice(0, -4)}${(index % 10).toString()}AA=`,
      ...(index % 7 === 0 ? { rating: 4 } : {}),
    }));
  }

  function countingImportDeps(sink: { ingested: IngestSource[]; added: LibraryDocumentRef[] }): ImportProjectArchiveDeps {
    let saved = 0;
    return {
      existingProjectNames: [],
      createProject: async (input) => ({ id: 'catalogue', name: input.name, createdAt: 0, updatedAt: 0, documents: [] }),
      addDocumentToProject: async (_projectId, ref) => {
        sink.added.push(ref);
      },
      archiveToSnapshot: (bytes) => syncArchiveToSnapshot(bytes, { decodePng: fakeDecode }),
      saveSnapshot: async () => {
        saved += 1;
        return { tileDocumentId: `saved-${saved.toString()}`, estimatedBytes: 64 };
      },
      ingestFiles: async (sources) => {
        sink.ingested.push(...sources);
        return { added: sources.length, skipped: [], total: sources.length, stopped: false };
      },
    };
  }

  it('lets an archive hold as many photos as a Library project', async () => {
    const { MAX_LIBRARY_PROJECT_DOCUMENTS } = await import('@/lib/library/libraryDb');
    const { PROJECT_ARCHIVE_LIMITS } = await import('./projectArchive');

    expect(MAX_PROJECT_ARCHIVE_DOCUMENTS).toBe(MAX_LIBRARY_PROJECT_DOCUMENTS);
    // One entry and one thumbnail per photo, plus the manifest.
    expect(PROJECT_ARCHIVE_LIMITS.maxEntries).toBeGreaterThanOrEqual(MAX_LIBRARY_PROJECT_DOCUMENTS * 2 + 1);
    expect(PROJECT_ARCHIVE_LIMITS.maxTotalExpandedBytes).toBeGreaterThan(1024 * 1024 * 1024);
    expect(PROJECT_ARCHIVE_LIMITS.maxCompressedBytes).toBeGreaterThan(512 * 1024 * 1024);
  });

  it('round-trips a 1,200-photo archive with every thumbnail carried instead of rendered again', async () => {
    const documents = [snapshotRef({ thumbnail: THUMB }), ...manyHandleRefs(1_199)];
    const built = await buildProjectArchiveWithManifest(makeProject({ documents }), buildDeps());

    expect(built.manifest.documents).toHaveLength(1_200);
    expect(built.manifest.documents.every((entry) => entry.thumbnail !== undefined)).toBe(true);

    const opened = await openProjectArchive(built.archive);
    const sink = { ingested: [] as IngestSource[], added: [] as LibraryDocumentRef[] };
    const result = await importProjectArchive(opened, countingImportDeps(sink));

    expect(result).toMatchObject({ added: 1_200, total: 1_200, skipped: [] });
    expect(result.storageFull).toBeUndefined();
    expect(sink.added[0]?.thumbnail).toBe(THUMB);
    expect(sink.ingested).toHaveLength(1_199);
    expect(sink.ingested.map((source) => source.thumbnail)).toEqual(documents.slice(1).map((ref) => ref.thumbnail));
    expect(sink.ingested.map((source) => source.title)).toEqual(documents.slice(1).map((ref) => ref.title));
    expect(sink.ingested[7]?.rating).toBe(4);
  });

  it('imports an archive past the old 512-document and 4,096-entry limits', async () => {
    const documents = manyHandleRefs(2_100);
    const built = await buildProjectArchiveWithManifest(makeProject({ documents }), buildDeps());
    const bytes = new Uint8Array(await built.archive.arrayBuffer());

    // 2,100 photos + 2,100 thumbnails + the manifest.
    expect(Object.keys(unzipSync(bytes))).toHaveLength(4_201);

    const sink = { ingested: [] as IngestSource[], added: [] as LibraryDocumentRef[] };
    const result = await importProjectArchive(await openBytes(bytes), countingImportDeps(sink));

    expect(result.added).toBe(2_100);
    expect(result.skipped).toEqual([]);
  });

  it('carries thumbnails that a project read names by reference', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const stored = makeProject({ documents: [snapshotRef({ thumbnail: THUMB }), handleRef({ thumbnail: THUMB })] });
    await saveProject(stored);
    const read = (await loadProject(stored.id))!;
    expect(read.documents.every((ref) => ref.thumbnail !== THUMB)).toBe(true);

    const built = await buildProjectArchiveWithManifest(read, buildDeps());
    const opened = await openBytes(new Uint8Array(await built.archive.arrayBuffer()));

    expect(built.manifest.documents.map((entry) => entry.thumbnail)).toEqual(['thumbnails/ref-snap.txt', 'thumbnails/ref-handle.txt']);
    expect(strFromU8((await opened.readEntry('thumbnails/ref-snap.txt'))!)).toBe(THUMB);
    vi.unstubAllGlobals();
  });

  it('writes and reads ZIP64 records, which other ZIP readers also accept', async () => {
    const project = makeProject({ documents: [snapshotRef({ thumbnail: THUMB }), handleRef()] });
    const built = await buildProjectArchiveWithManifest(project, buildDeps(), { forceZip64: true });
    const bytes = new Uint8Array(await built.archive.arrayBuffer());
    const view = new DataView(bytes.buffer);

    // The ZIP64 end record and its locator sit just before the classic end record.
    expect(view.getUint32(bytes.byteLength - 22 - 20, true)).toBe(0x07064b50);
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual([
      'documents/ref-snap.gimpshop',
      'files/ref-handle/Portrait.png',
      'manifest.json',
      'thumbnails/ref-snap.txt',
    ]);

    const opened = await openBytes(bytes);
    expect(opened.manifest).toEqual(built.manifest);
    expect(Array.from((await opened.readEntry('files/ref-handle/Portrait.png')) ?? [])).toEqual([1, 2, 3]);
  });

  it('refuses an entry whose bytes do not match its checksum', async () => {
    const bytes = await buildProjectArchive(makeProject({ documents: [handleRef()] }), buildDeps(new Uint8Array([9, 9, 9, 9])));
    const opened = await openBytes(bytes);
    const at = bytes.findIndex((_, index) => bytes[index] === 9 && bytes[index + 1] === 9 && bytes[index + 2] === 9);
    bytes[at] = 8;
    const damaged = await openBytes(bytes);

    await expect(opened.readEntry('files/ref-handle/Portrait.png')).resolves.toHaveLength(4);
    await expect(damaged.readEntry('files/ref-handle/Portrait.png')).rejects.toThrow(/damaged/i);
  });

  it('refuses a directory that claims more entries than the archive allows before inflating anything', async () => {
    const bytes = await buildProjectArchive(makeProject({ documents: manyHandleRefs(3) }), buildDeps());

    await expect(openBytes(bytes, { maxEntries: 6 })).rejects.toMatchObject({ code: 'entry-count-limit', actual: 7 });
  });

  it('stops at the first storage-full error with a correct count and nothing orphaned', async () => {
    const documents = Array.from({ length: 5 }, (_, index) => snapshotRef({
      id: `snap-${index.toString()}`,
      title: `Shot ${index.toString()}`,
      thumbnail: THUMB,
    }));
    const built = await buildProjectArchiveWithManifest(makeProject({ documents }), buildDeps());
    const opened = await openProjectArchive(built.archive);
    const sink = { ingested: [] as IngestSource[], added: [] as LibraryDocumentRef[] };
    const discarded: string[] = [];
    let saves = 0;
    const quota = Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });

    const result = await importProjectArchive(opened, {
      ...countingImportDeps(sink),
      saveSnapshot: async () => {
        saves += 1;
        return { tileDocumentId: `saved-${saves.toString()}`, estimatedBytes: 64 };
      },
      // The third photo's pixels save, but the project row has no room for its ref.
      addDocumentToProject: async (_projectId, ref) => {
        if (sink.added.length === 2) throw quota;
        sink.added.push(ref);
      },
      discardSnapshot: async (saved) => {
        discarded.push(saved.tileDocumentId);
      },
      storageFullSentence: async (error) =>
        error === quota ? 'Stopped. This browser has no room left to save more photos (about 2 MB free).' : null,
    });

    expect(result.added).toBe(2);
    expect(result.total).toBe(5);
    expect(result.storageFull).toBe('This browser has no room left to save more photos (about 2 MB free).');
    expect(result.addedDocuments.map((item) => item.title)).toEqual(['Shot 0', 'Shot 1']);
    expect(result.skipped).toEqual([
      { title: 'Shot 2', reason: 'This browser has no room left to save more photos (about 2 MB free).' },
      { title: 'Shot 3', reason: PROJECT_ARCHIVE_NOT_REACHED_REASON },
      { title: 'Shot 4', reason: PROJECT_ARCHIVE_NOT_REACHED_REASON },
    ]);
    // Only the photo whose ref failed loses its snapshot; nothing after it was attempted.
    expect(discarded).toEqual(['saved-3']);
    expect(saves).toBe(3);
  });

  it('stops when bulk ingest reports storage full, and recognizes a bare quota error by default', async () => {
    const built = await buildProjectArchiveWithManifest(makeProject({ documents: manyHandleRefs(4) }), buildDeps());
    const sink = { ingested: [] as IngestSource[], added: [] as LibraryDocumentRef[] };
    let calls = 0;

    const ingestStop = await importProjectArchive(await openProjectArchive(built.archive), {
      ...countingImportDeps(sink),
      ingestFiles: async (sources) => {
        calls += 1;
        return calls === 2
          ? { added: 0, skipped: [{ name: 'x', reason: 'full' }], total: 1, stopped: true, storageFull: 'Stopped. This browser has no room left to save more photos.' }
          : { added: sources.length, skipped: [], total: sources.length, stopped: false };
      },
    });

    expect(ingestStop).toMatchObject({ added: 1, total: 4, storageFull: 'This browser has no room left to save more photos.' });
    expect(ingestStop.skipped.map((item) => item.reason)).toEqual([
      'This browser has no room left to save more photos.',
      PROJECT_ARCHIVE_NOT_REACHED_REASON,
      PROJECT_ARCHIVE_NOT_REACHED_REASON,
    ]);
    expect(calls).toBe(2);

    const snapshots = await buildProjectArchiveWithManifest(makeProject({ documents: [snapshotRef(), snapshotRef({ id: 'b', title: 'B' })] }), buildDeps());
    const bare = await importProjectArchive(await openProjectArchive(snapshots.archive), {
      ...countingImportDeps(sink),
      saveSnapshot: async () => {
        throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
      },
    });

    expect(bare).toMatchObject({ added: 0, total: 2, storageFull: 'This browser has no room left to save more photos.' });
  });

  it('keeps going past an ordinary per-document failure', async () => {
    const built = await buildProjectArchiveWithManifest(makeProject({ documents: manyHandleRefs(3) }), buildDeps());
    const sink = { ingested: [] as IngestSource[], added: [] as LibraryDocumentRef[] };
    let calls = 0;

    const result = await importProjectArchive(await openProjectArchive(built.archive), {
      ...countingImportDeps(sink),
      ingestFiles: async (sources) => {
        calls += 1;
        if (calls === 2) throw new Error('This photo could not be decoded.');
        return { added: sources.length, skipped: [], total: sources.length, stopped: false };
      },
    });

    expect(result).toMatchObject({ added: 2, total: 3, skipped: [{ title: 'Photo 1', reason: 'This photo could not be decoded.' }] });
    expect(result.storageFull).toBeUndefined();
  });

  it('opens and imports an archive written by the older single-ZIP writer, rendering thumbnails again', async () => {
    const nested = await buildProjectArchive(makeProject({ documents: [snapshotRef()] }), buildDeps());
    const snapshotBytes = await (await openBytes(nested)).readEntry('documents/ref-snap.gimpshop');
    // Exactly what the older writer produced: one fflate ZIP, a pretty-printed
    // manifest, and no thumbnail entries.
    const manifest = {
      format: 'gimpshop-project',
      version: 1,
      project: { name: 'Old trip', notes: 'from last year', createdAt: 1, updatedAt: 2 },
      documents: [
        { id: 'old-snap', title: 'Harbour', width: 4, height: 2, layerCount: 1, addedAt: 5, rating: 5, sourceKind: 'snapshot', entry: 'documents/old-snap.gimpshop' },
        { id: 'old-file', title: 'Pier', width: 2, height: 2, layerCount: 1, addedAt: 6, flag: 'pick', sourceKind: 'handle', entry: 'files/old-file/Pier.png' },
      ],
      excluded: [{ title: 'Elsewhere', reason: 'Its cloud copy has not been downloaded to this device yet.' }],
    };
    const legacy = zipSync({
      'documents/old-snap.gimpshop': snapshotBytes!,
      'files/old-file/Pier.png': new Uint8Array([7, 7, 7]),
      'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
    }, { level: 6 });

    const opened = await openBytes(legacy);
    const sink = { ingested: [] as IngestSource[], added: [] as LibraryDocumentRef[] };
    const result = await importProjectArchive(opened, countingImportDeps(sink));

    expect(opened.manifest.documents.map((entry) => entry.thumbnail)).toEqual([undefined, undefined]);
    expect(result).toMatchObject({ added: 2, total: 2, skipped: [{ title: 'Elsewhere' }] });
    expect(sink.added[0]).toMatchObject({ title: 'Harbour', rating: 5 });
    expect(sink.ingested[0]).toMatchObject({ title: 'Pier', flag: 'pick' });
    expect(sink.ingested[0]?.thumbnail).toBeUndefined();
    expect(Array.from(new Uint8Array(await sink.ingested[0]!.file.arrayBuffer()))).toEqual([7, 7, 7]);
  });

  it('renders a thumbnail again instead of losing the photo when an archived one is over the Library cap', async () => {
    const oversized = `data:image/webp;base64,${'A'.repeat(60 * 1024)}`;
    const built = await buildProjectArchiveWithManifest(makeProject({ documents: [handleRef({ thumbnail: THUMB })] }), buildDeps());
    const files = unzipSync(new Uint8Array(await built.archive.arrayBuffer()));
    files['thumbnails/ref-handle.txt'] = strToU8(oversized);
    const sink = { ingested: [] as IngestSource[], added: [] as LibraryDocumentRef[] };

    const result = await importProjectArchive(await openBytes(zipSync(files)), countingImportDeps(sink));

    expect(result).toMatchObject({ added: 1, skipped: [] });
    expect(sink.ingested[0]?.thumbnail).toBeUndefined();

    // Nor is an over-cap thumbnail written into a new archive.
    const fresh = await buildProjectArchiveWithManifest(makeProject({ documents: [handleRef({ thumbnail: oversized })] }), buildDeps());
    expect(fresh.manifest.documents[0]?.thumbnail).toBeUndefined();
  });

  it('ignores an archived thumbnail that is not an image data URL', async () => {
    const built = await buildProjectArchiveWithManifest(makeProject({ documents: [handleRef({ thumbnail: THUMB })] }), buildDeps());
    const bytes = new Uint8Array(await built.archive.arrayBuffer());
    const files = unzipSync(bytes);
    files['thumbnails/ref-handle.txt'] = strToU8('javascript:alert(1)');
    const sink = { ingested: [] as IngestSource[], added: [] as LibraryDocumentRef[] };

    await importProjectArchive(await openBytes(zipSync(files)), countingImportDeps(sink));

    expect(sink.ingested[0]?.thumbnail).toBeUndefined();
  });

  it('restores nothing from an archive holding a name that climbs out of it, and takes names that only look odd', async () => {
    const built = await buildProjectArchiveWithManifest(makeProject({ documents: [handleRef()] }), buildDeps());
    const files = unzipSync(new Uint8Array(await built.archive.arrayBuffer()));
    for (const name of ['../../evil', 'files/../../evil', '..\\evil', '/etc/evil', 'C:\\evil']) {
      await expect(openBytes(zipSync({ ...files, [name]: strToU8('x') }))).rejects.toThrow(/points outside/);
    }
    await expect(openBytes(zipSync({ ...files, 'files/a..b.png': strToU8('x'), 'files/...': strToU8('x') }))).resolves.toBeDefined();
  });

  it('rejects unsafe archive paths in manifest document entry and thumbnail fields', async () => {
    const baseManifest = {
      format: 'gimpshop-project',
      version: 1,
      project: { name: 'Unsafe paths', createdAt: 1, updatedAt: 2 },
      documents: [
        {
          id: 'doc-1',
          title: 'Photo',
          width: 2,
          height: 2,
          layerCount: 1,
          addedAt: 5,
          sourceKind: 'handle',
          entry: 'files/doc-1/Photo.png',
          thumbnail: 'thumbnails/doc-1.txt',
        },
      ],
      excluded: [],
    };
    const unsafePaths = [
      '../escape.png',
      'files/../escape.png',
      '/abs/path.png',
      'files\\win.png',
      'files/./dot.png',
      'files//empty.png',
      'files/bad\u0000name.png',
    ];

    for (const badPath of unsafePaths) {
      const badEntryManifest = {
        ...baseManifest,
        documents: [{ ...baseManifest.documents[0], entry: badPath }],
      };
      const badEntryZip = zipSync({ 'manifest.json': strToU8(JSON.stringify(badEntryManifest)) });
      await expect(openBytes(badEntryZip)).rejects.toThrow(/document\.entry.*unsafe archive path/);

      const badThumbManifest = {
        ...baseManifest,
        documents: [{ ...baseManifest.documents[0], thumbnail: badPath }],
      };
      const badThumbZip = zipSync({ 'manifest.json': strToU8(JSON.stringify(badThumbManifest)) });
      await expect(openBytes(badThumbZip)).rejects.toThrow(/document\.thumbnail.*unsafe archive path/);
    }

    const tabbedManifest = {
      ...baseManifest,
      documents: [{ ...baseManifest.documents[0], entry: 'files/doc-1/Photo\tcopy.png' }],
    };
    const tabbedZip = zipSync({ 'manifest.json': strToU8(JSON.stringify(tabbedManifest)) });
    await expect(openBytes(tabbedZip)).resolves.toBeTruthy();
  });

  it('records depthUnreadable in the backup manifest when a 16-bit snapshot fell back to 8 bits', async () => {
    const layer = createRasterLayer({ id: 'deep-layer', name: 'Photo', width: 4, height: 3 });
    const document = createDocument({ id: 'deep-doc', name: 'Deep Photo', width: 4, height: 3, layers: [layer] });
    const pixels = { width: 4, height: 3, data: new Uint8Array(4 * 3 * 4).fill(180) };
    const ref: LibraryDocumentRef = {
      id: 'ref-deep',
      title: 'Deep Photo',
      width: 4,
      height: 3,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'tile-deep', fidelity: 'editable' },
      addedAt: 100,
    };
    const project = makeProject({ name: 'Depth Backup', documents: [ref] });

    const built = await buildProjectArchiveWithManifest(project, {
      loadSnapshot: async () => ({
        fidelity: 'editable',
        document,
        composite: pixels,
        layerPixels: new Map([[layer.id, pixels]]),
        maskPixels: new Map(),
        depthUnreadable: true,
      }),
      resolveHandleFile: async () => null,
      encodePixels: fakeEncode,
    });

    expect(built.manifest.documents).toHaveLength(1);
    expect(built.manifest.documents[0]?.depthUnreadable).toBe(true);
    expect(built.manifest.excluded).toEqual([]);

    const reopened = await openProjectArchive(built.archive);
    expect(reopened.manifest.documents[0]?.depthUnreadable).toBe(true);
  });
});
