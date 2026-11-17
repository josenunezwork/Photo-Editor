import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { makeSingleLayerDocument } from '@/test/factories';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { rememberProjectDocumentLink, clearProjectDocumentLinks } from './projectDocumentLinkage';
import { projectDocumentHasEdits, projectEditExportFile, projectOriginalSnapshotTileId } from './projectEditExport';
const editor = useEditorStore.getState(), tabs = useDocumentTabsStore.getState();
afterEach(() => { useEditorStore.setState(editor, true); useDocumentTabsStore.setState(tabs, true); clearProjectDocumentLinks(); });
describe('project edited export', () => {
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

  it('detects saved snapshot versions as edits and resolves the earliest preserved version for originals', async () => {
    const unedited: LibraryDocumentRef = {
      id: 'r1',
      title: 'shoe.png',
      width: 2048,
      height: 1365,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 0,
      source: { kind: 'snapshot', tileDocumentId: 'tile-original' },
    };
    expect(projectDocumentHasEdits(unedited, null)).toBe(false);
    expect(projectOriginalSnapshotTileId(unedited)).toBe('tile-original');

    const editedSnapshot: LibraryDocumentRef = {
      ...unedited,
      revisionAtAdd: 2,
      source: { kind: 'snapshot', tileDocumentId: 'tile-white-bg', fidelity: 'editable' },
      versions: [
        { id: 'v1', tileDocumentId: 'tile-original', savedAt: 100, estimatedBytes: 64, revisionAtSave: 0 },
        { id: 'v2', tileDocumentId: 'tile-mid', savedAt: 200, estimatedBytes: 64, revisionAtSave: 1 },
      ],
    };
    expect(projectDocumentHasEdits(editedSnapshot, null)).toBe(true);
    expect(projectOriginalSnapshotTileId(editedSnapshot)).toBe('tile-original');

    const resolveSnapshot = vi.fn(async (candidate: LibraryDocumentRef) =>
      new File([candidate.source.kind === 'snapshot' ? candidate.source.tileDocumentId : 'other'], 'out.png', { type: 'image/png' }),
    );
    const actions = { switchDocumentTab: vi.fn(), snapshotComposite: vi.fn() } as unknown as CanvasActions;

    const currentFile = await projectEditExportFile('p', editedSnapshot, 'edited', actions, resolveSnapshot);
    expect(await currentFile?.text()).toBe('tile-white-bg');

    const originalFile = await projectEditExportFile('p', editedSnapshot, 'originals', actions, resolveSnapshot);
    expect(await originalFile?.text()).toBe('tile-original');

    const restoredToOriginal: LibraryDocumentRef = {
      ...unedited,
      revisionAtAdd: 0,
      source: { kind: 'snapshot', tileDocumentId: 'tile-original', fidelity: 'editable' },
      versions: [
        { id: 'v-archived', tileDocumentId: 'tile-white-bg', savedAt: 300, estimatedBytes: 64, revisionAtSave: 2 },
      ],
    };
    expect(projectOriginalSnapshotTileId(restoredToOriginal)).toBe('tile-original');
    expect(projectDocumentHasEdits(restoredToOriginal, null)).toBe(false);
  });
});
