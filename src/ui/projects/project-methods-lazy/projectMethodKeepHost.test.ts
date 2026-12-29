import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { ProjectMethodNotPublishedError } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { ProjectMethodLibraryHost } from '@/lib/automation/project/jobs/projectMethodLibrary';
import { readProjectCollectionSave, documentTabHasUnsavedWork } from '@/ui/projects/projectCollectionSaveState';
import { clearProjectDocumentLinks, projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import * as currentProjectReader from '@/lib/library/currentProjectReader';
import * as libraryDb from '@/lib/library/libraryDb';
import * as snapshots from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { projectMethodKeepPorts, withBulkProjectMethodKeepPorts } from './projectMethodKeepHost';

const capturedHost = vi.hoisted(() => ({ current: null as ProjectMethodLibraryHost | null }));
vi.mock('@/lib/automation/project/jobs/projectMethodLibrary', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodLibrary')>();
  return {
    ...actual,
    createProjectMethodLibraryPorts(host: ProjectMethodLibraryHost) {
      capturedHost.current = host;
      return actual.createProjectMethodLibraryPorts(host);
    },
  };
});

const MiB = 1024 * 1024;
const project = { id: 'project', name: 'Photos', documents: [], createdAt: 1, updatedAt: 1 } satisfies LibraryProject;
const actions = { projectMethodRenderer: () => ({ maxTextureSize: 16384 }) } as unknown as CanvasActions;
const handleTarget = { documentRefId: 'photo', headTileDocumentId: null, revisionAtAdd: null, versionCount: 0,
  sourceJson: JSON.stringify({ width: 8495, height: 5663 }) };

async function profile() {
  const { definition } = await sampleTestVersion();
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected an editable photo look');
  return { ...definition.artifact.targetProfile, width: 1200, height: 1200, shadow: 'keep' as const };
}

afterEach(() => vi.restoreAllMocks());

function keepHost(canvasActions: CanvasActions) {
  projectMethodKeepPorts(canvasActions);
  if (!capturedHost.current) throw new Error('Keep host was not initialized.');
  return capturedHost.current;
}

it('records a committed look Keep for the open photo and recognizes an exact restoration', () => {
  const host = keepHost(actions);
  const priorEditor = useEditorStore.getState();
  const priorProjects = useLibraryStore.getState().projects;
  const document = createDocument({ name: 'Photo', width: 20, height: 20, layers: [] });
  const original = { id: 'ref', title: 'Photo', width: 20, height: 20, layerCount: 0, addedAt: 1, thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'base', fidelity: 'editable' } } as const;
  const before = { ...project, documents: [original] };
  const edited = { ...document, revision: document.revision + 1 };
  const after = { ...before, updatedAt: 2, documents: [{ ...original, source: { ...original.source, tileDocumentId: 'kept' } }] };
  try {
    useLibraryStore.setState({ projects: [before] });
    useEditorStore.setState({ document });
    rememberProjectDocumentLink(document.id, projectDocumentLink(before.id, original, document.revision, before.createdAt));
    useEditorStore.setState({ document: edited });

    host.onProjectChanged(after, edited, original.id, 'capture');

    expect(readProjectCollectionSave(edited, useLibraryStore.getState().projects)).toMatchObject({ tileDocumentId: 'kept' });
    expect(documentTabHasUnsavedWork({ dirty: true, session: { document: edited } }, [after])).toBe(false);
    const foreignEdit = { ...edited, revision: document.revision };
    const restored = { ...before, updatedAt: 3 };

    host.onProjectChanged(restored, foreignEdit, original.id, 'restore');
    expect(readProjectCollectionSave(foreignEdit, [restored])).toBeNull();
    host.onProjectChanged(restored, document, original.id, 'restore');
    expect(documentTabHasUnsavedWork({ dirty: false, session: { document } }, [restored])).toBe(false);
  } finally {
    clearProjectDocumentLinks();
    useEditorStore.setState(priorEditor, true);
    useLibraryStore.setState({ projects: priorProjects });
  }
});

it('leaves a closed linked photo off the editor when detached preparation is unavailable', async () => {
  const file = new File(['photo'], 'shop-photo.jpg', { type: 'image/jpeg' });
  const getFile = vi.fn(async () => file);
  const handle = { kind: 'file', name: file.name, getFile } as unknown as FileSystemFileHandle;
  const photo = { id: 'ref', title: file.name, width: 32, height: 32, layerCount: 1, addedAt: 1, thumbnail: null,
    source: { kind: 'handle' as const, handle } };
  vi.spyOn(libraryDb, 'loadProjectStrict').mockResolvedValue({ ...project, documents: [photo] });
  const withTransientImageDocument = vi.fn();
  const host = keepHost({ ...actions, withTransientImageDocument });
  const run = vi.fn();
  await expect(host.withPhoto(project.id, photo.id, run)).rejects.toBeInstanceOf(ProjectMethodNotPublishedError);
  expect(getFile).not.toHaveBeenCalled();
  expect(withTransientImageDocument).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it('flushes only the latest committed project view after a bulk Keep exits early', async () => {
  const immediate = projectMethodKeepPorts(actions);
  const publish = vi.spyOn(immediate, 'publish');
  const original = useLibraryStore.getState().projects;
  const first = { ...project, updatedAt: 2 };
  const last = { ...project, updatedAt: 3 };
  const interrupted = new Error('Keep was interrupted');
  const peerEdit = { ...first, name: 'Renamed' };
  const otherIncarnation = { ...project, createdAt: 2 };
  const load = vi.spyOn(libraryDb, 'loadProjectStrict').mockImplementationOnce(async () => {
    useLibraryStore.setState({ projects: [peerEdit] });
    return last;
  }).mockResolvedValue(peerEdit);
  const request = {} as Parameters<typeof immediate.publish>[0];
  const start = async () => true;
  publish.mockImplementationOnce(async (_request, _start, queueProjectView) => {
    queueProjectView!(first);
    queueProjectView!(last);
    throw interrupted;
  });
  try {
    useLibraryStore.setState({ projects: [project] });
    await expect(withBulkProjectMethodKeepPorts(actions, async ports => {
      await expect(ports.publish(request, start)).rejects.toBe(interrupted);
      expect(useLibraryStore.getState().projects[0]).toBe(project);
      throw interrupted;
    })).rejects.toBe(interrupted);
    expect(useLibraryStore.getState().projects[0]).toBe(peerEdit);
    expect(load).toHaveBeenCalledTimes(2);

    publish.mockImplementationOnce(async (_request, _start, queueProjectView) => {
      queueProjectView!(last);
      useLibraryStore.setState({ projects: [otherIncarnation] });
      throw interrupted;
    });
    await expect(withBulkProjectMethodKeepPorts(actions, ports => ports.publish(request, start))).rejects.toBe(interrupted);
    expect(useLibraryStore.getState().projects[0]).toBe(otherIncarnation);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    useLibraryStore.setState({ projects: original });
  }
});

it('reuses the current project reader for one bulk action and checks the durable project each time', async () => {
  const changed = { ...project, name: 'Changed between photos' };
  vi.spyOn(libraryDb, 'loadProjectStrict').mockResolvedValue(project);
  const read = Object.assign(vi.fn<() => Promise<LibraryProject | null>>()
    .mockResolvedValueOnce(project).mockResolvedValueOnce(changed).mockResolvedValue(project), { acceptCommitted: vi.fn() });
  const createReader = vi.spyOn(currentProjectReader, 'createCurrentProjectReader').mockReturnValue(read);

  await withBulkProjectMethodKeepPorts(actions, async ports => {
    await expect(ports.getProject(project.id)).resolves.toBe(project);
    await expect(ports.getProject(project.id)).resolves.toBe(changed);
  });
  expect(createReader).toHaveBeenCalledExactlyOnceWith(project.id);
  await withBulkProjectMethodKeepPorts(actions, ports => ports.getProject(project.id));
  expect(createReader.mock.calls).toEqual([[project.id], [project.id]]);
  expect(read).toHaveBeenCalledTimes(3);
});

it('requires space for both snapshots of a file-handle photo while checking the capture limit separately', async () => {
  const headroom = vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(700 * MiB);
  const ports = projectMethodKeepPorts(actions);
  const output = await profile();
  // The original takes about 367 MiB and the editable result takes about 572 MiB.
  expect(await ports.refusePublication?.(project, handleTarget, output, false)).toBe('keep-storage');
  headroom.mockResolvedValue(950 * MiB);
  expect(await ports.refusePublication?.(project, handleTarget, output, false)).toBeNull();
});

it('leaves the publication decision to Keep when storage headroom is unavailable', async () => {
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(null);
  const ports = projectMethodKeepPorts(actions);
  const output = await profile();
  expect(await ports.refusePublication?.(project, handleTarget, output, false)).toBeNull();
  expect(await ports.refusePublication?.(project, handleTarget, output, true)).toBe('keep-check-unavailable');
});

it('estimates the chosen result dimensions and can refuse the larger result on the same photo', async () => {
  const ports = projectMethodKeepPorts(actions);
  const output = await profile();
  const square = await ports.estimatePublication(project.id, handleTarget, output);
  const portrait = { ...output, width: 1600, height: 2000 };
  const larger = await ports.estimatePublication(project.id, handleTarget, portrait);
  expect(typeof square).toBe('number');
  if (typeof square !== 'number') throw new Error('Expected a byte estimate');
  expect(larger).toBeGreaterThan(square);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(square);
  expect(await ports.refusePublication?.(project, handleTarget, output, false)).toBeNull();
  expect(await ports.refusePublication?.(project, handleTarget, portrait, false)).toBe('keep-storage');
});

it('only budgets the result when an editable original is already stored', async () => {
  const size = { width: 8495, height: 5663 };
  const document = createDocument({ name: 'Photo', ...size, layers: [createRasterLayer({ name: 'Photo', ...size })] });
  const headers = vi.spyOn(snapshots, 'loadProjectDocumentSnapshotHeader').mockResolvedValue({
    document, fidelity: 'editable', resourceIds: [], layerSourceResourceIds: new Map(), layerMaskResourceIds: new Map(),
  });
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(700 * MiB);
  const ports = projectMethodKeepPorts(actions);
  const target = { ...handleTarget, headTileDocumentId: 'tile' };
  const output = await profile();
  expect(await ports.refusePublication?.(project, target, output, false)).toBeNull();
  headers.mockResolvedValue(null);
  expect(await ports.estimatePublication(project.id, target, output)).toBeNull();
  headers.mockRejectedValue(new Error('Corrupt header'));
  expect(await ports.estimatePublication(project.id, target, output)).toBeNull();
});

it('chunks priorThumbnails prefetch in slices of 256 for 300+ photos during bulk Keep', async () => {
  vi.stubGlobal('Worker', class { terminate() {} postMessage() {} });
  vi.stubGlobal('OffscreenCanvas', class {});
  const count = 300;
  const docs = Array.from({ length: count }, (_, i) => ({
    id: `photo-${i}`,
    title: `Photo ${i}`,
    width: 400,
    height: 400,
    layerCount: 1,
    addedAt: 1,
    thumbnail: `libthumb:project:photo-${i}:1`,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}`, fidelity: 'editable' as const },
  }));
  const largeProject: LibraryProject = { ...project, documents: docs };
  const readThumbs = vi.spyOn(libraryDb, 'readLibraryThumbnailRecords').mockImplementation(async values =>
    new Map(values.filter((v): v is string => typeof v === 'string').map(v => [v, null])));
  const version = await sampleTestVersion();
  const scope = {
    targets: docs.map(doc => ({
      documentRefId: doc.id,
      headTileDocumentId: doc.source.tileDocumentId,
      revisionAtAdd: null,
      versionCount: 0,
      sourceJson: JSON.stringify({ width: doc.width, height: doc.height }),
    })),
  };
  try {
    await withBulkProjectMethodKeepPorts(actions, async ports => {
      const prepared = ports.prepareKeep?.(
        'job-300',
        docs.map((_, i) => i),
        largeProject,
        { version, scope, projectId: largeProject.id } as never,
      );
      expect(prepared).not.toBeNull();
      await prepared?.dispose();
    });
    expect(readThumbs.mock.calls.map(call => call[0].length)).toEqual([256, 44]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('does not treat pinned versions as full slots when estimating Keep capacity', async () => {
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(950 * MiB);
  const versions = Array.from({ length: libraryDb.MAX_DOCUMENT_VERSIONS }, (_, i) => ({
    id: `v-${i}`, tileDocumentId: `tile-v-${i}`, savedAt: i + 1, estimatedBytes: 100, revisionAtSave: 1,
    ...(i < 5 ? { pinned: true } : {}),
  }));
  const pinnedProject: LibraryProject = {
    ...project,
    documents: [{
      id: handleTarget.documentRefId, title: 'Photo', width: 8495, height: 5663, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'handle', handle: { kind: 'file', name: 'p.jpg' } as FileSystemFileHandle },
      versions,
    }],
  };
  const ports = projectMethodKeepPorts(actions);
  const output = await profile();
  const targetWith20Total = { ...handleTarget, versionCount: libraryDb.MAX_DOCUMENT_VERSIONS };
  expect(await ports.refusePublication?.(pinnedProject, targetWith20Total, output, false)).toBeNull();
  const unpinnedProject: LibraryProject = {
    ...pinnedProject,
    documents: [{ ...pinnedProject.documents[0]!, versions: versions.map(({ pinned: _p, ...rest }) => rest) }],
  };
  expect(await ports.refusePublication?.(unpinnedProject, targetWith20Total, output, false)).toBe('versions-full');
});

it('flags 6000x9000 originals over the 640 MiB editable limit on web, and raises the limit with Mac RAM on desktop', async () => {
  const { maxEditableSnapshotTransientBytes, projectPhotoExceedsEditableLimit } = await import('@/lib/library/projectSnapshotHostLimits');
  const { installPlatformHost, webPlatformHost } = await import('@/lib/platform/host/platformHost');
  const { primeDeviceMemoryFromHost, resetDeviceMemoryForTests } = await import('@/lib/platform/deviceMemoryBudget');
  try {
    resetDeviceMemoryForTests();
    installPlatformHost(webPlatformHost);
    expect(projectPhotoExceedsEditableLimit({ width: 6000, height: 9000 }, { width: 1600, height: 1600 }, true)).toBe(true);
    expect(projectPhotoExceedsEditableLimit({ width: 4000, height: 3000 }, { width: 1600, height: 1600 }, true)).toBe(false);

    const desktopHost = { ...webPlatformHost, memory: { limits: async () => ({ ok: true as const, value: { deviceMemoryBytes: 32 * 1024 ** 3, heapLimitBytes: 4 * 1024 ** 3 } }) } };
    installPlatformHost(desktopHost);
    await primeDeviceMemoryFromHost(desktopHost);
    expect(maxEditableSnapshotTransientBytes()).toBe(2 * 1024 ** 3);
    expect(projectPhotoExceedsEditableLimit({ width: 6000, height: 9000 }, { width: 1600, height: 1600 }, true)).toBe(false);
  } finally {
    resetDeviceMemoryForTests();
    installPlatformHost(webPlatformHost);
  }
});
