// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { makeSingleLayerDocument } from '@/test/factories';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { projectDocumentLink, rememberProjectDocumentLink, clearProjectDocumentLinks } from './projectDocumentLinkage';
import { ProjectEditorPhotoConflictNotice, ProjectPhotoConflictLink } from './projectPhotoConflictPlacement';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

const rejectedImport = vi.hoisted(() => vi.fn(() => {
  throw new TypeError('Failed to fetch dynamically imported module');
}));
vi.mock('./ProjectPhotoConflictNotice', () => ({
  get EditorConflictRecovery() { return rejectedImport(); },
}));

it('keeps the editor and its focusable conflict notice available when the recovery import fails', async () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const editor = useEditorStore.getState();
  const library = useLibraryStore.getState();
  const tabs = useDocumentTabsStore.getState();
  const document = makeSingleLayerDocument();
  const opened: LibraryDocumentRef = {
    id: 'photo', title: 'Photo', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail: null,
    source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'opened' },
  };
  const current: LibraryDocumentRef = { ...opened, source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'current' } };
  const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [current] };
  const save = vi.fn();
  const actions = { captureLibrarySnapshot: save } as unknown as CanvasActions;
  useEditorStore.setState({ document, hubOpen: false });
  useLibraryStore.setState({ projects: [project] });
  useDocumentTabsStore.setState({ activeTabId: 'tab' });
  rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, opened, document.revision, project.createdAt));
  const view = render(<>
    <ProjectEditorPhotoConflictNotice actions={actions} />
    <ProjectPhotoConflictLink />
  </>);
  try {
    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    expect(rejectedImport).toHaveBeenCalledOnce();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(`${COPY.stalePhoto} ${COPY.conflictRecoveryUnavailable}`);
    screen.getByRole('button', { name: COPY.reviewSaveConflict }).click();
    expect(globalThis.document.activeElement).toBe(alert);
    expect(screen.queryByRole('button', { name: COPY.saveAsNewVersion })).toBeNull();
    expect(useEditorStore.getState().document).toBe(document);
    expect(save).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    clearProjectDocumentLinks();
    useEditorStore.setState(editor, true);
    useLibraryStore.setState(library, true);
    useDocumentTabsStore.setState(tabs, true);
    consoleError.mockRestore();
  }
});
