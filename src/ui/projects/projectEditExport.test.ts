import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { makeSingleLayerDocument } from '@/test/factories';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { rememberProjectDocumentLink, clearProjectDocumentLinks } from './projectDocumentLinkage';
import { projectDocumentHasEdits, projectEditExportFile, readProjectExportOriginal } from './projectEditExport';
import { PROJECT_LINKED_COPY } from './projectLinkedCopy';
const editor = useEditorStore.getState(), tabs = useDocumentTabsStore.getState();
afterEach(() => { useEditorStore.setState(editor, true); useDocumentTabsStore.setState(tabs, true); clearProjectDocumentLinks(); });
describe('project edited export', () => {
  it('reports denied read permission as the reason the linked original is unavailable', async () => {
    const getFile = vi.fn();
    const handle = { queryPermission: async () => 'denied', requestPermission: async () => 'denied', getFile } as unknown as FileSystemFileHandle;
    await expect(readProjectExportOriginal(handle, { source: { kind: 'handle', handle } } as LibraryDocumentRef)).rejects.toThrow(PROJECT_LINKED_COPY.exportReadDenied);
    expect(getFile).not.toHaveBeenCalled();
  });

  it('exports full-size current pixels and restores the prior tab instead of silently using the file handle', async () => {
    const document = makeSingleLayerDocument({}, { width: 4000, height: 3000 });
    rememberProjectDocumentLink(document.id, { projectId: 'p', refId: 'r' });
    useEditorStore.setState({ document });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab('edited'), session }, createEmptyDocumentTab('prior')], activeTabId: 'prior' });
    useEditorStore.setState({ document: null });
    const switchDocumentTab = vi.fn(async (id: string) => { if (id === 'edited') useEditorStore.setState({ document }); });
    const snapshotComposite = vi.fn(async () => ({ width: 4000, height: 3000, blob: new Blob(['edited']) }));
    const original = vi.fn();
    const file = await projectEditExportFile('p', { id: 'r', title: 'photo.jpg' } as LibraryDocumentRef, 'edited', { switchDocumentTab, snapshotComposite } as unknown as CanvasActions, original);
    expect(await file?.text()).toBe('edited'); expect(file?.name).toBe('photo-edited.png');
    expect(snapshotComposite).toHaveBeenCalledWith(expect.objectContaining({ expectedDocument: document, maxEdge: 4000, includeDataUrl: false }));
    expect(switchDocumentTab.mock.calls.map(call => call[0])).toEqual(['edited', 'prior']); expect(original).not.toHaveBeenCalled();
  });
  it('refuses reduced or unavailable edited pixels instead of falling back to untouched originals', async () => {
    const document = makeSingleLayerDocument({}, { width: 4000, height: 3000 });
    rememberProjectDocumentLink(document.id, { projectId: 'p', refId: 'r' });
    useEditorStore.setState({ document }); useDocumentTabsStore.setState({ tabs: [createEmptyDocumentTab('t')], activeTabId: 't' });
    const original = vi.fn();
    await expect(projectEditExportFile('p', { id: 'r', title: 'photo.jpg' } as LibraryDocumentRef, 'edited', { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn(async () => ({ width: 768, height: 576 })) } as unknown as CanvasActions, original)).rejects.toThrow();
    expect(original).not.toHaveBeenCalled();
  });

  it('never exports an earlier snapshot version as the original: no stored marker proves it is the import', async () => {
    const base: LibraryDocumentRef = {
      id: 'r1', title: 'shoe.png', width: 2048, height: 1365, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0,
      source: { kind: 'snapshot', tileDocumentId: 'tile-head' },
    };
    // The import was evicted at the version cap; the earliest kept version is itself an edit.
    const evictedHistory: LibraryDocumentRef = {
      ...base,
      revisionAtAdd: 70,
      source: { kind: 'snapshot', tileDocumentId: 'tile-head', fidelity: 'editable' },
      versions: [
        { id: 'v2', tileDocumentId: 'tile-edit-2', savedAt: 200, estimatedBytes: 64, revisionAtSave: 50 },
        { id: 'v3', tileDocumentId: 'tile-edit-3', savedAt: 300, estimatedBytes: 64, revisionAtSave: 60 },
      ],
    };
    expect(projectDocumentHasEdits(base, null)).toBe(false);
    expect(projectDocumentHasEdits(evictedHistory, null)).toBe(false);
    expect(projectDocumentHasEdits({ ...evictedHistory, originalHandle: {} as FileSystemFileHandle }, null)).toBe(true);

    const resolveSnapshot = vi.fn(async (candidate: LibraryDocumentRef) =>
      new File([candidate.source.kind === 'snapshot' ? candidate.source.tileDocumentId : 'other'], 'out.png', { type: 'image/png' }),
    );
    const actions = { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn() } as unknown as CanvasActions;
    const exported = await projectEditExportFile('p', evictedHistory, 'originals', actions, resolveSnapshot);
    expect(await exported?.text()).toBe('tile-head');
    expect(resolveSnapshot).toHaveBeenCalledExactlyOnceWith(evictedHistory);
  });

  it('exports the current head source rather than the pre-replace originalHandle when a linked photo was replaced', async () => {
    const getOldSmallFile = vi.fn(async () => new File(['old-small-320'], 'small.jpg', { type: 'image/jpeg' }));
    const oldSmallHandle = {
      kind: 'file',
      name: 'small.jpg',
      queryPermission: vi.fn(async () => 'granted'),
      getFile: getOldSmallFile,
    } as unknown as FileSystemFileHandle;

    const replacedLinkedRef: LibraryDocumentRef = {
      id: 'r-replaced',
      title: 'SKU-61362GY',
      width: 1200,
      height: 1200,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-upgraded-1200', fidelity: 'editable' },
      originalHandle: oldSmallHandle,
      versions: [{ id: 'ver-rep', tileDocumentId: 'tile-archived-320', savedAt: 10, estimatedBytes: 400, revisionAtSave: 1 }],
      replacedSource: {
        tileDocumentId: 'tile-upgraded-1200',
        archivedVersionId: 'ver-rep',
        priorVersionIds: ['ver-rep'],
      },
    };

    expect(projectDocumentHasEdits(replacedLinkedRef, null)).toBe(false);

    const resolveCurrentHeadSource = vi.fn(async (candidate: LibraryDocumentRef) =>
      new File([candidate.source.kind === 'snapshot' ? candidate.source.tileDocumentId : 'other'], 'SKU-61362GY.png', { type: 'image/png' }),
    );
    const actions = { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn() } as unknown as CanvasActions;
    const exported = await projectEditExportFile('p', replacedLinkedRef, 'originals', actions, resolveCurrentHeadSource);

    expect(await exported?.text()).toBe('tile-upgraded-1200');
    expect(resolveCurrentHeadSource).toHaveBeenCalledExactlyOnceWith(replacedLinkedRef);
    expect(getOldSmallFile).not.toHaveBeenCalled();
  });
});
