import { IDBFactory } from 'fake-indexeddb';
import * as snapshots from '@/lib/library/projectDocuments';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveProject, loadProjectStrict } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange } from '@/state/projectUndoStack';
import { useEditorStore } from '@/state/editorStore';
import { rememberProjectDocumentLink, projectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { readProjectCollectionSaveReceipt, documentTabHasUnsavedWork } from '@/ui/projects/projectCollectionSaveState';
import { resolveProjectCollectionSaveStatus } from '@/ui/projects/projectCollectionSaveStatus';
import { saveCurrentDocument } from '@/ui/projects/saveLinkedProjectDocument';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_MANAGEMENT_SCHEMAS, type ProjectManagementCommand } from '@/lib/automation/recipe/projectManagement';
import { automationProjectManagement as run, automationProjectSelection } from './automationProjectManagement';

const project = (): LibraryProject => ({ id: 'p', name: 'Shoot', createdAt: 1, updatedAt: 1,
  documents: ['d', 'e'].map(id => ({ id, title: 'Original ' + id, width: 4000, height: 3000, layerCount: 1, thumbnail: null,
    addedAt: 1, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: 'pixels-' + id } })) });
const requests: Record<ProjectManagementCommand, Record<string, unknown>> = {
  'list-project-looks': {}, 'list-project-photo-measurements': {},
  'get-project-look-results': { methodId: 'look' }, 'run-project-look': { methodId: 'look' },
  'get-project-batch-status': { jobId: 'job' },
  'list-project-documents': {}, 'query-project-documents': {}, 'add-photos-to-project': { photos: [{ name: 'a.jpg', dataUrl: 'invalid' }] },
  'set-document-rating': { documentIds: ['d'], rating: 5 }, 'set-document-flag': { documentIds: ['d'], flag: 'pick' },
  'rename-documents': { documentIds: ['d'], pattern: 'Photo {n}' }, 'undo-rename-documents': { undoToken: 'no-token' },
  'save-document-version': { documentId: 'd' }, 'list-versions': { documentId: 'd' }, 'restore-version': { documentId: 'd', versionId: 'v' },
  'export-documents': { documentIds: ['d'], preset: { format: 'jpeg', longEdge: 2000 } }, 'archive-project': {}, 'unarchive-project': {},
  'delete-project': {}, 'restore-project': {}, 'get-project-brief': {},
  'set-project-brief': { brief: { objective: 'Shoot', keep: [], avoid: [], successChecks: [] } }, 'rename-project': { name: 'New name' },
  'run-project-selection': { documentIds: ['d'], recipe: '{}' },
};

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  useLibraryStore.setState({ hydrated: true, projects: [], syncBusy: {} });
  useEditorStore.setState({ document: null });
  await saveProject(project());
  useLibraryStore.setState({ projects: [project()] });
});

afterEach(() => vi.restoreAllMocks());

describe('project management shared runtime', () => {
  it.each(Object.keys(PROJECT_MANAGEMENT_SCHEMAS) as ProjectManagementCommand[])('%s refuses a missing project', async command => {
    const request = { projectId: 'missing', ...requests[command] };
    if (command === 'run-project-selection') await expect(automationProjectSelection(request as never, vi.fn())).rejects.toThrow(/not found/);
    else await expect(run(command, request as never, null)).rejects.toThrow(/not found/);
  });
  it.each(['set-document-rating', 'set-document-flag', 'rename-documents', 'save-document-version', 'list-versions', 'restore-version', 'export-documents', 'run-project-selection'] as ProjectManagementCommand[])('%s refuses foreign or missing document IDs before any side effect', async command => {
    const request = { projectId: 'p', ...requests[command], documentId: 'foreign', documentIds: ['d', 'foreign'] };
    if ('documentId' in requests[command]) delete (request as Record<string, unknown>).documentIds;
    else delete (request as Record<string, unknown>).documentId;
    const actions = { exportComposite: vi.fn() } as unknown as CanvasActions;
    if (command === 'run-project-selection') await expect(automationProjectSelection(request as never, vi.fn())).rejects.toThrow(/not found/);
    else await expect(run(command, request as never, actions)).rejects.toThrow(/not found/);
    expect((await loadProjectStrict('p'))?.documents[0].rating).toBeUndefined();
    expect(actions.exportComposite).not.toHaveBeenCalled();
  });
  it('pages and uses the UI rating threshold, flag and title filters; thumbnails are opt-in', async () => {
    await run('set-document-rating', { projectId: 'p', documentIds: ['d'], rating: 5 }, null);
    await run('set-document-flag', { projectId: 'p', documentIds: ['d'], flag: 'pick' }, null);
    const result = await run('query-project-documents', { projectId: 'p', query: { title: 'original', rating: 4, flag: 'pick' }, limit: 1 }, null);
    expect(result.total).toBe(1); expect(result.documents?.map(ref => ref.id)).toEqual(['d']);
    expect(result.documents?.[0]).not.toHaveProperty('thumbnail');
    expect((await run('list-project-documents', { projectId: 'p', limit: 1, thumbnails: true }, null)).nextOffset).toBe(1);
    await expect(run('query-project-documents', { projectId: 'p', query: { from: '2026-02-30' } }, null)).rejects.toThrow(/date range/);
    expect(useLibraryStore.getState().projects[0].documents[0].flag).toBe('pick');
  });
  it('renames a selection in one transaction and safely undoes it once without losing ratings', async () => {
    const renamed = await run('rename-documents', { projectId: 'p', documentIds: ['e', 'd'], pattern: 'Pick {n}' }, null);
    expect((await loadProjectStrict('p'))?.documents.map(ref => ref.title)).toEqual(['Pick 1', 'Pick 2']);
    await run('set-document-rating', { projectId: 'p', documentIds: ['d'], rating: 5 }, null);
    await run('undo-rename-documents', { projectId: 'p', undoToken: renamed.undoToken! }, null);
    expect((await loadProjectStrict('p'))?.documents.map(ref => ref.title)).toEqual(['Original d', 'Original e']);
    expect((await loadProjectStrict('p'))?.documents[0].rating).toBe(5);
    await expect(run('undo-rename-documents', { projectId: 'p', undoToken: renamed.undoToken! }, null)).rejects.toThrow(/unavailable/);
  });
  it('adds each rating, flag and rename request to the project’s undo order as one step', async () => {
    const newest = () => newestProjectChange('p', project().createdAt);
    await run('set-document-rating', { projectId: 'p', documentIds: ['d', 'e'], rating: 4 }, null);
    expect(newest()).toMatchObject({ field: 'rating', changes: [{ id: 'd', after: 4 }, { id: 'e', after: 4 }] });
    const rated = newest();
    const renamed = await run('rename-documents', { projectId: 'p', documentIds: ['d'], pattern: 'Named' }, null);
    expect(newest()).toMatchObject({ field: 'title', changes: [{ id: 'd', after: 'Named' }] });
    await run('undo-rename-documents', { projectId: 'p', undoToken: renamed.undoToken! }, null);
    expect(newest()).toBe(rated);
  });
  it('keeps a saved rename undoable even when refreshing the page throws', async () => {
    const { createdAt } = project();
    const unsubscribe = useLibraryStore.subscribe(state => { if (state.projects[0]?.documents[0]?.title === 'Named') throw new Error('render failed'); });
    await expect(run('rename-documents', { projectId: 'p', documentIds: ['d'], pattern: 'Named' }, null)).rejects.toThrow('render failed');
    unsubscribe();
    expect(newestProjectChange('p', createdAt)).toMatchObject({ field: 'title', changes: [{ id: 'd', after: 'Named' }] });
  });
  it('refuses a stale rename Undo rather than overwriting a later rename', async () => {
    const renamed = await run('rename-documents', { projectId: 'p', documentIds: ['d'], pattern: 'First' }, null);
    await run('rename-documents', { projectId: 'p', documentIds: ['d'], pattern: 'Later' }, null);
    await expect(run('undo-rename-documents', { projectId: 'p', undoToken: renamed.undoToken! }, null)).rejects.toThrow(/cannot be undone/);
    expect((await loadProjectStrict('p'))?.documents[0].title).toBe('Later');
  });
  it('round trips the brief, archive, Recently deleted and restore without removing source or version metadata', async () => {
    await run('set-project-brief', { projectId: 'p', brief: { objective: 'Shoot', keep: ['Colour'], avoid: [], successChecks: [] } }, null);
    expect((await run('get-project-brief', { projectId: 'p' }, null)).brief?.objective).toBe('Shoot');
    await run('archive-project', { projectId: 'p' }, null);
    expect((await loadProjectStrict('p'))?.archivedAt).toBeDefined();
    await run('unarchive-project', { projectId: 'p' }, null);
    await run('delete-project', { projectId: 'p' }, null);
    expect((await loadProjectStrict('p'))?.documents).toEqual(project().documents);
    await expect(run('set-document-rating', { projectId: 'p', documentIds: ['d'], rating: 1 }, null)).rejects.toThrow(/Recently deleted/);
    await run('restore-project', { projectId: 'p' }, null);
    expect((await loadProjectStrict('p'))?.deletedAt).toBeUndefined();
  });
  it('reports invalid image data as an independent skipped item without publishing a photo', async () => {
    const result = await run('add-photos-to-project', { projectId: 'p', photos: [{ name: 'a.jpg', dataUrl: 'not-an-image' }] }, null);
    expect(result.added).toEqual([]); expect(result.skipped?.[0].reason).toMatch(/data URL/);
    expect((await loadProjectStrict('p'))?.documents).toHaveLength(2);
  });
  it('refuses version capture for an unrelated open document before capturing pixels', async () => {
    useEditorStore.setState({ document: createBlankDocument(4000, 3000, 'Other') });
    const captureLibrarySnapshot = vi.fn();
    await expect(run('save-document-version', { projectId: 'p', documentId: 'd' }, { captureLibrarySnapshot } as unknown as CanvasActions)).rejects.toThrow(/exact saved project photo/);
    expect(captureLibrarySnapshot).not.toHaveBeenCalled();
  });
  it('records the exact committed command-line save and makes the next editor Save a no-op', async () => {
    const before = project();
    const original = createBlankDocument(40, 30, 'Photo');
    useEditorStore.setState({ document: original, hubOpen: false });
    rememberProjectDocumentLink(original.id, projectDocumentLink(before.id, before.documents[0], original.revision, before.createdAt));
    const edited = { ...original, revision: original.revision + 1 };
    useEditorStore.setState({ document: edited });
    const captureLibrarySnapshot = vi.fn(async () => {
      expect(readProjectCollectionSaveReceipt(edited, before.id, 'd')).toBeNull();
      return { tileDocumentId: 'cli-edit', estimatedBytes: 1, fidelity: 'editable' as const };
    });
    const actions = { captureLibrarySnapshot, showToast: vi.fn(), saveProject: vi.fn(), snapshotComposite: vi.fn() };

    await expect(run('save-document-version', { projectId: before.id, documentId: 'd' }, actions as unknown as CanvasActions))
      .resolves.toMatchObject({ status: 'saved' });

    expect((await loadProjectStrict(before.id))?.documents[0]).toMatchObject({ source: { tileDocumentId: 'cli-edit' },
      versions: [{ tileDocumentId: 'pixels-d' }] });
    const projects = useLibraryStore.getState().projects;
    expect(readProjectCollectionSaveReceipt(edited, before.id, 'd')).toMatchObject({ tileDocumentId: 'cli-edit' });
    expect(resolveProjectCollectionSaveStatus(edited, projects)).toMatchObject({ state: 'saved' });
    expect(documentTabHasUnsavedWork({ dirty: true, session: { document: edited } }, projects)).toBe(false);
    await expect(saveCurrentDocument({ ...actions, capturePhotoAtSave: vi.fn() })).resolves.toBe(true);
    expect(captureLibrarySnapshot).toHaveBeenCalledOnce();
    expect(actions.saveProject).not.toHaveBeenCalled();
  });

  it('refuses publication if the open document changes while version capture awaits', async () => {
    const document = createBlankDocument(4000, 3000, 'Photo');
    useEditorStore.setState({ document }); rememberProjectDocumentLink(document.id, { projectId: 'p', refId: 'd' });
    const captureLibrarySnapshot = vi.fn(async () => {
      useEditorStore.setState({ document: createBlankDocument(4000, 3000, 'Replaced') });
      return { tileDocumentId: 'unowned-test-capture', estimatedBytes: 1, fidelity: 'editable' };
    });
    await expect(run('save-document-version', { projectId: 'p', documentId: 'd' }, { captureLibrarySnapshot } as unknown as CanvasActions)).rejects.toThrow(/open document changed/);
    expect((await loadProjectStrict('p'))?.documents[0].source).toEqual(project().documents[0].source);
  });
});

describe('version retention and export delivery', () => {
  it('restores a saved head with exact source witnesses and retains the outgoing head', async () => {
    const stored = project();
    stored.documents[0].versions = [{ id: 'v', tileDocumentId: 'previous', savedAt: 1, estimatedBytes: 1, revisionAtSave: 0 }];
    await saveProject(stored);
    const readComposite = vi.spyOn(snapshots, 'loadProjectDocumentFittedComposite').mockResolvedValueOnce(null);
    await expect(run('restore-version', { projectId: 'p', documentId: 'd', versionId: 'v' }, null))
      .rejects.toThrow('This version’s picture is no longer on this device. The photo stays as it is.');
    expect((await loadProjectStrict('p'))!.documents[0].source).toMatchObject({ tileDocumentId: 'pixels-d' });
    readComposite.mockResolvedValueOnce({ pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) }, sourceWidth: 1, sourceHeight: 1 });
    await run('restore-version', { projectId: 'p', documentId: 'd', versionId: 'v' }, null);
    const updated = (await loadProjectStrict('p'))!.documents[0];
    expect(updated.source).toMatchObject({ tileDocumentId: 'previous' });
    expect(updated.versions?.[0].tileDocumentId).toBe('pixels-d');
  });
  it('exports with bounded scale and only counts explicit download-requested results', async () => {
    const document = createBlankDocument(4000, 3000, 'Photo');
    const prepareReviewedExport = vi.fn(async () => ({ handle: 'prepared', fileName: 'Original_d.jpg' }));
    const downloadPreparedExport = vi.fn(async () => ({ status: 'download-requested', fileName: 'Original_d.jpg' }));
    const discardPreparedExport = vi.fn();
    const actions = { prepareReviewedExport, downloadPreparedExport, discardPreparedExport,
      withTransientLibrarySnapshotDocument: async (_request: unknown, work: () => Promise<unknown>) => {
        useEditorStore.setState({ document }); return work();
      } } as unknown as CanvasActions;
    const result = await run('export-documents', { projectId: 'p', documentIds: ['d'], preset: { format: 'jpeg', longEdge: 2000 } }, actions);
    expect(prepareReviewedExport).toHaveBeenCalledWith(expect.objectContaining({ scale: .5, expectedDocument: document, expectedRevision: document.revision }));
    expect(result.files).toEqual([{ documentId: 'd', fileName: 'Original_d.jpg', status: 'download-requested' }]);
    expect(discardPreparedExport).toHaveBeenCalledWith('prepared');
    downloadPreparedExport.mockResolvedValueOnce({ status: 'stale', fileName: 'Original_d.jpg' });
    const refused = await run('export-documents', { projectId: 'p', documentIds: ['d'], preset: { format: 'jpeg', longEdge: 2000 } }, actions);
    expect(refused.files).toEqual([]); expect(refused.failed).toHaveLength(1);
  });
});

it('discards an owned version capture if attaching it fails, while the native reference guard protects an uncertain commit', async () => {
  const document = createBlankDocument(4000, 3000, 'Original filename');
  useEditorStore.setState({ document });
  rememberProjectDocumentLink(document.id, { projectId: 'p', refId: 'd' });
  const saved = { tileDocumentId: 'fresh-attachment-test', estimatedBytes: 1, fidelity: 'editable' };
  const discard = vi.spyOn(snapshots, 'discardFreshProjectDocumentSnapshotV1');
  vi.spyOn(useLibraryStore.getState(), 'pushDocumentVersionModeV1').mockRejectedValue(new Error('Local storage failed'));
  const captureLibrarySnapshot = vi.fn(async () => saved);
  await expect(run('save-document-version', { projectId: 'p', documentId: 'd' }, { captureLibrarySnapshot } as unknown as CanvasActions)).rejects.toThrow(/Local storage failed/);
  expect(captureLibrarySnapshot).toHaveBeenCalledWith('editable', expect.objectContaining({ ownedFresh: true }));
  expect(discard).toHaveBeenCalledWith(saved);
  expect((await loadProjectStrict('p'))?.documents[0].title).toBe('Original d');
});
