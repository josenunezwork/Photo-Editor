import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { makeSingleLayerDocument } from '@/test/factories';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { rememberProjectDocumentLink, clearProjectDocumentLinks } from './projectDocumentLinkage';
import { projectEditExportFile } from './projectEditExport';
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
});
