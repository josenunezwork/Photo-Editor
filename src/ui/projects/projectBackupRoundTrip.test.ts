import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listProjectMethods, saveProjectRecipeMethod } from '@/lib/automation/generalImage/methodLibrary';
import { handBuiltMethodVersion } from './project-methods-lazy/projectMethodHandBuilt';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { ingestFilesToProject } from '@/lib/library/bulkIngest';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { loadProjectStrict, loadProjectsStrict, saveProject } from '@/lib/library/libraryDb';
import { PROJECT_BACKUP_LOOKS_PREFIX, readProjectBackupLooks } from '@/lib/library/projectBackupLooks';
import { loadProjectDocumentSnapshot, saveProjectDocumentSnapshotDetailed } from '@/lib/library/projectDocuments';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  buildProjectArchiveWithManifest, importProjectArchive, openProjectArchive, projectRecordFieldsLeftOut,
} from '@/lib/project/projectArchive';
import { PROJECT_ARCHIVE_LOOK_LIMITS } from '@/lib/project/projectArchiveDetails';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useLibraryStore } from '@/state/libraryStore';
import { notRestoredLines } from './projectBackupCopy';
import { readProjectBackupExtras, saveRestoredProjectDetails } from './projectBackupDetails';
import { PROJECT_GRID_VIEW_STORAGE_PREFIX } from './projectGridScrollState';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { parseProjectLookFileText } from './project-methods-lazy/projectMethodShare';

const THUMB = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=';
/** A two-photo backup written by the codec as it was at 99e6f8b9bd, before `detailsVersion`. Drawn pixels only. */
const OLD_BACKUP = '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';
const PRODUCT = { sku: 'SKU-7', handle: 'blue-box', title: 'Blue Box', imagePosition: 2 };

const pixels = (width: number, height: number, seed: number): PixelBuffer => ({
  width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, index) => index % 4 === 3 ? 255 : (seed + index) % 256),
});
const png = (buffer: { width: number; height: number; data: Uint8Array | Uint8ClampedArray }) => encodeRgba8Png({ ...buffer, data: new Uint8Array(buffer.data) });

function freshDevice() {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  localStorage.clear();
  useLibraryStore.setState({ projects: [] });
}

beforeEach(() => {
  freshDevice();
  if (typeof globalThis.ImageData === 'undefined') {
    vi.stubGlobal('ImageData', class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    });
  }
});

async function savedPhoto(id: string, seed: number, extra: Partial<LibraryDocumentRef> = {}): Promise<LibraryDocumentRef> {
  const layer = createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 2 });
  const buffer = pixels(4, 2, seed);
  const saved = await saveProjectDocumentSnapshotDetailed({
    document: createDocument({ name: id, width: 4, height: 2, layers: [layer] }), composite: buffer, readLayerPixels: () => buffer,
  });
  return { id, title: `${id}.png`, width: 4, height: 2, layerCount: 1, thumbnail: THUMB, addedAt: 1_000 + seed,
    source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, ...(saved.fidelity ? { fidelity: saved.fidelity } : {}) }, ...extra };
}

/** One project holding every part a backup carries, and some it must not. */
async function richProject(): Promise<LibraryProject> {
  const documents = [
    await savedPhoto('ref-a', 1, { rating: 5, flag: 'pick', product: PRODUCT, productFamily: { kind: 'family', id: 'manual:ref-c:2', label: 'Blue boxes' } }),
    await savedPhoto('ref-b', 2, { flag: 'reject', productFamily: { kind: 'loose' }, lastOpenedAt: 77, openCount: 3 }),
    await savedPhoto('ref-c', 3, { productFamily: { kind: 'family', id: 'manual:ref-c:2', label: 'Blue boxes' } }),
    { id: 'ref-d', title: 'Linked', width: 3, height: 2, layerCount: 1, thumbnail: THUMB, addedAt: 9_000, rating: 2,
      source: { kind: 'handle', handle: {} as FileSystemFileHandle }, product: { sku: 'SKU-9' },
      productFamily: { kind: 'family', id: 'shape:ref-a', label: 'Product 1' } } satisfies LibraryDocumentRef,
    await savedPhoto('ref-e', 5, { productFamily: { kind: 'family', id: 'stem:blue-box', label: 'By name' } }),
  ];
  const project: LibraryProject = {
    id: 'source', name: 'Boxes', createdAt: 10, updatedAt: 20, notes: 'Ship on Friday', colorTag: 'green', documents,
    brief: { objective: 'Plain white backgrounds', keep: ['Real shadows'], avoid: ['Cropped handles'], successChecks: ['Same size'], updatedAt: 555 },
    decisions: [{ id: 'one', at: 100, verdict: 'kept', note: 'Soft shadow' }, { id: 'two', at: 200, verdict: 'undone', note: 'Too warm' }],
    lastOpenedAt: 99, openCount: 12, editingSession: { documentIds: ['ref-a'] },
  };
  const stored: LibraryProject = { ...project, documents: documents.filter(ref => ref.source.kind !== 'handle') };
  await saveProject(stored);
  writeProjectGridView('source', { sort: 'title', size: 2, square: true, groupByProduct: true, selected: ['ref-a'], scrollTop: 400, cullPhotoId: 'ref-b' });
  return project;
}

async function backUp(project: LibraryProject) {
  const extras = await readProjectBackupExtras(project.id);
  const built = await buildProjectArchiveWithManifest(project, {
    loadSnapshot: loadProjectDocumentSnapshot,
    resolveHandleFile: async () => new File([png(pixels(3, 2, 9)).slice().buffer], 'linked.png', { type: 'image/png' }),
    encodePixels: async buffer => png(buffer),
  }, { fullBackup: extras.details });
  return { ...built, extras };
}

/** The same collaborators the editor passes (`CanvasView`'s `importProjectArchiveFile`). */
async function restore(file: Blob) {
  const library = useLibraryStore.getState();
  return importProjectArchive(await openProjectArchive(file), {
    existingProjectNames: (await loadProjectsStrict()).map(project => project.name),
    createProject: async input => {
      const project = await library.createProject(input.name);
      if (input.notes !== undefined) await library.setProjectNotes(project.id, input.notes);
      if (input.colorTag !== undefined) await library.setProjectColor(project.id, input.colorTag);
      return project;
    },
    saveDetails: saveRestoredProjectDetails,
    addDocumentToProject: library.addDocumentToProject,
    archiveToSnapshot: bytes => syncArchiveToSnapshot(bytes, { decodePng: async data => decodeRgba8Png(data) }),
    saveSnapshot: saveProjectDocumentSnapshotDetailed,
    ingestFiles: (sources, projectId) => ingestFilesToProject(sources, projectId, { addDocumentToProject: library.addDocumentToProject }),
  });
}

/** A manifest whose fields a test may set to anything. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LooseManifest = Record<string, any>;

async function repacked(archive: Blob, edit: (manifest: LooseManifest) => void): Promise<Blob> {
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as LooseManifest;
  edit(manifest);
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return new Blob([zipSync(files).slice().buffer]);
}

const looksHere = async (projectId: string) => (await listProjectMethods(projectId));

describe('a project backup brings the project back', () => {
  it('names a look whose lighting match cannot come along', async () => {
    const source = await richProject();
    const version = await handBuiltMethodVersion({ name: 'Matched', request: 'White', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 45, height: 45 },
      referenceTone: { profileDigest: 'a'.repeat(64), tone: { mode: 'reference', evidence: 'project-photo', photoId: 'photo', luminance: 0.12, linearRgb: null } } });
    const { context, proof } = await sampleTestProof(version);
    const ready = await looksHere('source');
    if (ready.status !== 'ready') throw new Error('Expected an empty look list.');
    expect(await saveProjectRecipeMethod('source', ready.fence, context, proof, () => true)).toEqual({ status: 'saved' });
    const { extras } = await backUp(source);
    expect(extras).toMatchObject({ looksLeftOut: [], lightingLeftOut: ['Matched'] });
  });

  it('restores every part it holds on an empty device, with photo ids mapped, and nothing it must leave out', async () => {
    const source = await richProject();
    const version = await sampleTestVersion();
    const { context, proof } = await sampleTestProof(version);
    const ready = await looksHere('source');
    if (ready.status !== 'ready') throw new Error('Expected an empty look list.');
    expect(await saveProjectRecipeMethod('source', ready.fence, context, proof, () => true)).toEqual({ status: 'saved' });
    const { archive, manifest, extras } = await backUp(source);
    expect(extras).toMatchObject({ looksLeftOut: [], looksUnread: false });
    expect(manifest.project.looks?.map(look => look.name)).toEqual(['Studio']);

    freshDevice();
    const result = await restore(archive);
    expect(result).toMatchObject({ added: 5, total: 5, skipped: [],
      details: { unsaved: [], brief: true, decisions: 2, view: true, looks: 1, products: 2, families: 5 } });

    const restored = (await loadProjectStrict(result.projectId))!;
    const ids = restored.documents.map(ref => ref.id);
    expect(new Set(ids).size).toBe(5);
    expect(ids.some(id => source.documents.some(ref => ref.id === id))).toBe(false);
    const oldId = new Map(ids.map((id, index) => [id, source.documents[index]!.id]));
    const named = (text: string) => [...oldId].reduce((value, [id, old]) => value.replace(id, old), text);
    const row = (ref: LibraryDocumentRef) => ({
      title: ref.title, width: ref.width, height: ref.height, layerCount: ref.layerCount, addedAt: ref.addedAt,
      rating: ref.rating, flag: ref.flag, product: ref.product,
      productFamily: ref.productFamily?.kind === 'family' ? { ...ref.productFamily, id: named(ref.productFamily.id) } : ref.productFamily,
    });
    expect(restored.documents.map(row)).toEqual(source.documents.map(row));
    expect(restored).toMatchObject({ name: source.name, notes: source.notes, colorTag: source.colorTag, brief: source.brief });
    expect(restored.decisions?.map(({ at, verdict, note }) => ({ at, verdict, note })))
      .toEqual(source.decisions?.map(({ at, verdict, note }) => ({ at, verdict, note })));
    for (const [index, ref] of restored.documents.entries()) {
      expect(ref.source.kind).toBe('snapshot');
      const before = index === 3 ? pixels(3, 2, 9) : pixels(4, 2, [1, 2, 3, 0, 5][index]!);
      const loaded = await loadProjectDocumentSnapshot(ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '');
      expect(Array.from(loaded!.composite!.data)).toEqual(Array.from(before.data));
    }
    // The same rows reach the page without a reload.
    expect(useLibraryStore.getState().projects.find(project => project.id === result.projectId)?.brief).toEqual(source.brief);

    expect(readProjectGridView(result.projectId)).toMatchObject({ sort: 'title', size: 2, square: true, groupByProduct: true,
      selected: [], scrollTop: 0 });
    expect(readProjectGridView(result.projectId).cullPhotoId).toBeUndefined();
    expect(restored.openCount).toBeUndefined();
    expect(restored.editingSession).toBeUndefined();

    // A look comes back as settings to try, never as a saved look that could run without proof on these photos.
    expect(await looksHere(result.projectId)).toMatchObject({ methods: [] });
    const looks = readProjectBackupLooks(result.projectId);
    expect(looks).toEqual(manifest.project.looks);
    expect(await parseProjectLookFileText(looks[0]!.text)).toMatchObject({ status: 'ready', look: { name: 'Studio', settings: { size: { width: 32, height: 32 }, margin: 0.1 } } });
    // Not tried yet, so a second backup still carries it.
    expect((await readProjectBackupExtras(result.projectId)).details.looks).toEqual(looks);

    await useLibraryStore.getState().deleteProject(result.projectId);
    expect(localStorage.getItem(PROJECT_BACKUP_LOOKS_PREFIX + result.projectId)).not.toBeNull();
    await useLibraryStore.getState().permanentlyDeleteProject(result.projectId);
    expect(localStorage.getItem(PROJECT_BACKUP_LOOKS_PREFIX + result.projectId)).toBeNull();
    expect(localStorage.getItem(PROJECT_GRID_VIEW_STORAGE_PREFIX + result.projectId)).toBeNull();
  });

  it('writes only the fields the backup screen names', async () => {
    const { manifest } = await backUp(await richProject());
    expect(Object.keys(manifest).sort()).toEqual(['detailsVersion', 'documents', 'excluded', 'format', 'project', 'version']);
    expect(Object.keys(manifest.project).sort()).toEqual(['brief', 'colorTag', 'createdAt', 'decisions', 'name', 'notes', 'updatedAt', 'view']);
    expect(manifest.project.view).toEqual({ sort: 'title', size: 2, square: true, groupByProduct: true });
    const fields = new Set(manifest.documents.flatMap(entry => Object.keys(entry)));
    expect([...fields].sort()).toEqual(['addedAt', 'entry', 'flag', 'height', 'id', 'layerCount', 'product', 'productFamily', 'rating',
      'sourceKind', 'thumbnail', 'title', 'width']);
    // Builds from before these parts refuse any other version, and ignore fields they do not know.
    expect(manifest.version).toBe(1);
  });

  it('restores beside a project of the same name without touching it', async () => {
    const source = await richProject();
    const { archive } = await backUp(source);
    const before = await loadProjectStrict('source');
    const result = await restore(archive);
    expect((await loadProjectStrict(result.projectId))?.name).toBe('Boxes (2)');
    expect(await loadProjectStrict('source')).toEqual(before);
    expect(readProjectGridView('source')).toMatchObject({ selected: ['ref-a'], scrollTop: 400 });
    expect((await loadProjectsStrict())).toHaveLength(2);
  });

  it('restores the photos when the details cannot be saved, and says so', async () => {
    const { archive } = await backUp(await richProject());
    const opened = await openProjectArchive(archive);
    const added: LibraryDocumentRef[] = [];
    const result = await importProjectArchive(opened, {
      existingProjectNames: [], createProject: async ({ name }) => ({ id: 'new', name, createdAt: 0, updatedAt: 0, documents: [] }),
      saveDetails: async () => { throw new Error('Storage refused.'); },
      addDocumentToProject: async (_id, ref) => { added.push(ref); },
      archiveToSnapshot: bytes => syncArchiveToSnapshot(bytes, { decodePng: async data => decodeRgba8Png(data) }),
      saveSnapshot: async () => ({ tileDocumentId: 'tile', estimatedBytes: 1 }),
      ingestFiles: async sources => ({ added: sources.length, skipped: [], total: sources.length, stopped: false }),
    });
    expect(result).toMatchObject({ added: 5, details: { unsaved: ['brief', 'decisions', 'view'], brief: false, decisions: 0, view: false } });
  });
});

it('carries the product list and shots, and nothing private or unknown in either direction', async () => {
  const source = await richProject();
  const productSheet = {
    version: 7, rowsByPhoto: { 'ref-a': [1, null] }, shots: [{ id: 'front', label: 'Front', hint: 'x' }],
    products: [{ id: 'manual:ref-c:2', name: 'Blue box', code: 'B-1', note: 'n', supplier: { city: 'Oslo' } }, 'not a row'],
  };
  const planted = { apiToken: 't', authState: 1, sharedWith: ['a'], localPath: '/a', handleId: 'h', paidUsd: 2, allowSend: true };
  const [first, second, ...rest] = (await loadProjectStrict('source'))!.documents;
  const stored = {
    ...source, productSheet: { ...productSheet, ...planted, shots: [{ ...productSheet.shots[0], deep: [{ ...planted }] }] }, calendar: ['mon'], apiKey: 'sk-x', consentLog: [1], deviceFile: new Map(),
    documents: [{ ...first!, shot: 'front', crop: { of: 'ref-b' }, sourcePath: '/a/b' }, second!, ...rest],
  } as unknown as LibraryProject;
  const { archive, manifest } = await backUp(stored);
  expect(Object.keys(manifest.project.record!)).toEqual(['productSheet']);
  const clean = { ...productSheet, shots: [{ ...productSheet.shots[0], deep: [{}] }] };
  expect(manifest.project.record!.productSheet).toEqual(clean);
  expect(manifest.documents[0]!.record).toEqual({ shot: 'front' });
  expect(projectRecordFieldsLeftOut(stored)).toBe(true);
  expect(projectRecordFieldsLeftOut((await loadProjectStrict('source'))!)).toBe(false);

  freshDevice();
  // A file may not set what a backup would never write.
  const tampered = await repacked(archive, file => {
    Object.assign(file.project.record, { id: 'source', sync: { enabled: true }, folderSource: { kind: 'grant' }, apiKey: 'x', autoSend: true });
    Object.assign(file.project.record.productSheet, planted, JSON.parse('{"__proto__":{"polluted":1},"constructor":{"prototype":{}}}'));
    Object.defineProperty(file.project.record.productSheet, '__proto__', { value: { polluted: 1 }, enumerable: true });
    Object.assign(file.documents[0].record, { source: { kind: 'handle' }, versions: [], title: 'Other', thumbnailRev: 'x' });
  });
  const result = await restore(tampered);
  expect(result).toMatchObject({ added: 4, skipped: [], details: { productSheet: true, shots: 1, unread: { fields: 18 } } });
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  const restored = (await loadProjectStrict(result.projectId))! as LibraryProject & Record<string, unknown>;
  const [a, , c] = restored.documents.map(ref => ref.id) as [string, string, string];
  // Only the photo ids move, so each product still finds its photos.
  expect(restored.productSheet).toEqual({ ...clean, rowsByPhoto: { [a]: [1, null] },
    products: [{ ...productSheet.products[0] as object, id: `manual:${c}:2` }, 'not a row'] });
  expect(restored.documents[0]).toMatchObject({ title: 'ref-a.png', shot: 'front', productFamily: { id: `manual:${c}:2` }, source: { kind: 'snapshot' } });
  expect(restored.id).toBe(result.projectId);
  for (const key of ['calendar', 'autoSend', 'sync', 'folderSource', 'apiKey', 'consentLog', 'deviceFile']) expect(restored).not.toHaveProperty(key);
});

describe('backup files this build did not write', () => {
  it('restores a file an earlier build really wrote, as before', async () => {
    const result = await restore(new Blob([Uint8Array.from(atob(OLD_BACKUP), char => char.charCodeAt(0))]));
    expect(result).toMatchObject({ added: 2, total: 2, skipped: [], details: { unread: { source: 'older' }, unsaved: [] } });
    const restored = (await loadProjectStrict(result.projectId))!;
    expect(restored).toMatchObject({ name: 'Old Boxes', notes: 'Kept notes', colorTag: 'blue' });
    expect(restored.brief).toBeUndefined();
    expect(restored.documents.map(({ title, width, height, addedAt, rating, flag, productFamily }) => ({ title, width, height, addedAt, rating, flag, productFamily })))
      .toEqual([{ title: 'Old A', width: 4, height: 2, addedAt: 100, rating: 3, flag: 'pick', productFamily: undefined },
        { title: 'Old B', width: 3, height: 2, addedAt: 200, rating: undefined, flag: undefined, productFamily: undefined }]);
  });

  it('opens a file from before these parts and says which ones it never held', async () => {
    const { archive } = await backUp(await richProject());
    const older = await repacked(archive, manifest => {
      delete manifest.detailsVersion;
      for (const key of ['brief', 'decisions', 'view', 'looks']) delete manifest.project[key];
      for (const entry of manifest.documents) { delete entry.product; delete entry.productFamily; }
    });
    freshDevice();
    const result = await restore(older);
    expect(result).toMatchObject({ added: 5, skipped: [], details: { brief: false, families: 0, unread: { source: 'older' } } });
  });

  it('opens a file from a newer build, ignores what it does not know, and says so', async () => {
    const { archive } = await backUp(await richProject());
    const newer = await repacked(archive, manifest => {
      manifest.detailsVersion = 9;
      manifest.project.calendar = [{ anything: true }];
      manifest.documents[0].product.barcode = '123';
      manifest.documents[0].productFamily.color = 'blue';
    });
    freshDevice();
    const result = await restore(newer);
    expect(result).toMatchObject({ added: 5, details: { products: 2, families: 5, unread: { source: 'newer', products: 0, families: 0 } } });
    expect((await loadProjectStrict(result.projectId))?.documents[0]?.product).toEqual(PRODUCT);
  });

  it('says on restore that the backup was made without some saved looks', async () => {
    const project = await richProject();
    expect((await listProjectMethods(project.id)).status).toBe('ready');
    await runImageMethodTransaction(project.id, 'readwrite', (_incarnation, _rows, store) => {
      store.put({ id: JSON.stringify(['image-method', project.id, 'newer-look', 'a'.repeat(64)]), projectId: project.id, later: true });
    });
    const { archive, extras } = await backUp(project);
    expect(extras.unreadableLooks).toBe(1);
    freshDevice();
    const { details } = await restore(archive);
    expect(details.unread.looksLeftOut).toBe(true);
    expect(notRestoredLines(details)).toHaveLength(1);
  });

  it('leaves out each damaged part by itself and counts it', async () => {
    const { archive } = await backUp(await richProject());
    const damaged = await repacked(archive, manifest => {
      manifest.project.brief.keep = ['ok', 7];
      manifest.project.decisions = [{ at: 1, verdict: 'kept', note: 'fine' }, null, 'x', { at: 1e300, verdict: 'kept', note: '' },
        { at: 1, verdict: 'maybe', note: '' }, { at: 2, verdict: 'kept', note: 'n'.repeat(161) }];
      manifest.project.view = { sort: 'constructor', size: 40 };
      manifest.project.looks = [{ name: 'A', text: '{}' }, { name: '', text: '{"schema":"general-image-method-v6"}' }, 4,
        { name: 'Program', text: '{"schema":"general-image-method-v6","artifact":{"capabilities":[{"source":"run()"}]}}' },
        { name: 'Big', text: 'x'.repeat(300_000) }, { name: 'Fine', text: '{"schema":"general-image-method-v6"}' }];
      manifest.documents[0].product = { sku: 'x'.repeat(5_000) };
      manifest.documents[0].productFamily = { kind: 'family', id: '', label: 'x' };
      manifest.documents[1].productFamily = ['loose'];
      manifest.documents[1].flag = 'maybe';
      manifest.documents[2].rating = 900;
    });
    freshDevice();
    const result = await restore(damaged);
    expect(result).toMatchObject({ added: 5, skipped: [], details: { brief: false, decisions: 1, view: false, looks: 1,
      unread: { source: 'current', brief: true, decisions: 5, view: true, looks: 5, products: 1, families: 2, marks: 2 } } });
    const restored = (await loadProjectStrict(result.projectId))!;
    expect(restored.brief).toBeUndefined();
    expect(restored.decisions).toHaveLength(1);
  });

  it('keeps no more decisions or looks than a project can hold, whatever the file claims', async () => {
    const { archive } = await backUp(await richProject());
    const swollen = await repacked(archive, manifest => {
      manifest.project.decisions = Array.from({ length: 5_000 }, (_, at) => ({ at, verdict: 'kept', note: `n${at}` }));
      manifest.project.looks = Array.from({ length: 200 }, (_, index) => ({ name: `L${index}`, text: '{"schema":"general-image-method-v6"}' }));
      manifest.documentCount = 1e9;
    });
    freshDevice();
    const result = await restore(swollen);
    const restored = (await loadProjectStrict(result.projectId))!;
    expect(restored.decisions).toHaveLength(24);
    expect(restored.decisions?.at(-1)?.note).toBe('n4999');
    expect(readProjectBackupLooks(result.projectId)).toHaveLength(PROJECT_ARCHIVE_LOOK_LIMITS.maxLooks);
    expect(result.details.unread).toMatchObject({ decisions: 4_976, looks: 176 });
  });

  it('refuses the file when a photo entry names a path outside it, or a date no clock can hold', async () => {
    const { archive } = await backUp(await richProject());
    for (const edit of [
      (manifest: LooseManifest) => { manifest.documents[0].entry = '../../outside.gimpshop'; },
      (manifest: LooseManifest) => { manifest.documents[0].thumbnail = '/etc/thumb'; },
      (manifest: LooseManifest) => { manifest.documents[0].addedAt = 1e300; },
      (manifest: LooseManifest) => { manifest.version = 2; },
    ]) await expect(repacked(archive, edit).then(file => openProjectArchive(file))).rejects.toThrow(/project archive/u);
    expect(await loadProjectsStrict()).toHaveLength(1);
  });
});
