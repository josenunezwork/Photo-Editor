import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import * as methodLibrary from '@/lib/automation/project/jobs/projectMethodLibrary';
import { readProjectCollectionSave, documentTabHasUnsavedWork } from '@/ui/projects/projectCollectionSaveState';
import { clearProjectDocumentLinks, projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import * as snapshots from '@/lib/library/projectDocuments';
import * as library from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { projectMethodKeepPorts, withBulkProjectMethodKeepPorts } from './projectMethodKeepHost';

const MiB = 1024 * 1024;
const project = { id: 'project', name: 'Photos', documents: [], createdAt: 1, updatedAt: 1 } satisfies LibraryProject;
const actions = { projectMethodRenderer: () => ({ maxTextureSize: 16384 }) } as unknown as CanvasActions;
const handleTarget = { documentRefId: 'photo', headTileDocumentId: null, revisionAtAdd: null, versionCount: 0,
  sourceJson: JSON.stringify({ width: 8495, height: 5663 }) };
const observeHost = vi.spyOn(methodLibrary, 'createProjectMethodLibraryPorts');
projectMethodKeepPorts(actions);
const host = observeHost.mock.calls[0]![0];
observeHost.mockRestore();

async function profile() {
  const { definition } = await sampleTestVersion();
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected an editable photo look');
  return { ...definition.artifact.targetProfile, width: 1200, height: 1200, shadow: 'keep' as const };
}

afterEach(() => vi.restoreAllMocks());

it('records a committed look Keep for the open photo and recognizes an exact restoration', () => {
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

it('keeps Review open when borrowing a linked photo during Keep', async () => {
  const file = new File([], 'Photo.png');
  vi.spyOn(library, 'loadProjectStrict').mockResolvedValue({ ...project, documents: [{
    id: 'photo', title: file.name, addedAt: 1, thumbnail: null, width: 100, height: 100, layerCount: 1,
    source: { kind: 'handle', handle: { queryPermission: async () => 'granted', getFile: async () => file } as unknown as FileSystemFileHandle },
  }] });
  const withTransientImageDocument = vi.fn(async () => 'borrowed');
  projectMethodKeepPorts({ ...actions, withTransientImageDocument } as unknown as CanvasActions);
  expect(await host.withPhoto(project.id, 'photo', async () => 'borrowed')).toBe('borrowed');
  expect(withTransientImageDocument).toHaveBeenCalledExactlyOnceWith(file, expect.any(Function),
    { isolateDocument: true, preserveHubOnOpen: true });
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
  const load = vi.spyOn(library, 'loadProjectStrict').mockImplementationOnce(async () => {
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
