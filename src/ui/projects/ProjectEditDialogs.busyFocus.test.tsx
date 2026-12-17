// @vitest-environment jsdom
// Save Edit to Project keeps its Save and Close focusable while the save runs, and refuses both.
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { ProjectEditSaveDialog } from './ProjectEditDialogs';
import { saveProjectEdit } from './saveProjectEdit';

const hold = vi.hoisted(() => ({ fail: null as (() => void) | null }));
vi.mock('./saveProjectEdit', () => ({
  saveProjectEdit: vi.fn(() => new Promise((_resolve, reject) => { hold.fail = () => reject(new Error('interrupted')); })),
}));
// The live editor session is the same object the editor store holds, so the save reaches saveProjectEdit.
vi.mock('./projectEditorSession', async () => {
  const { useEditorStore } = await import('@/state/editorStore');
  return { projectEditorSession: () => ({ tabId: 'tab-1', document: useEditorStore.getState().document }) };
});
vi.mock('./projectDocumentLinkage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./projectDocumentLinkage')>()),
  projectPhotoIsStale: () => false,
}));

const ref: LibraryDocumentRef = {
  id: 'doc-1', title: 'Photo', width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
};
const project: LibraryProject = { id: 'edit-busy', name: 'Project', createdAt: 1_000, updatedAt: 1_000, documents: [ref] };

beforeEach(() => { useLibraryStore.setState({ hydrated: true, projects: [project] }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); hold.fail = null; });

describe('save edit busy controls', () => {
  it('keeps Save and Close focusable while saving; clicks and Enter neither save twice nor close', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const actions = { switchDocumentTab: vi.fn(async () => undefined) } as unknown as CanvasActions;
    render(<TooltipProvider><ProjectEditSaveDialog actions={actions} onClose={onClose} project={project} refId={ref.id} /></TooltipProvider>);

    const save = screen.getByRole('button', { name: COPY.save });
    await user.click(save);
    await screen.findByText(COPY.saving);
    expect(saveProjectEdit).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(save);
    expect((save as HTMLButtonElement).disabled).toBe(false);
    expect(save.getAttribute('aria-disabled')).toBe('true');
    await user.click(save);
    await user.keyboard('{Enter}');
    expect(saveProjectEdit).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(save);

    const close = screen.getByRole('button', { name: COPY.close });
    expect((close as HTMLButtonElement).disabled).toBe(false);
    expect(close.getAttribute('aria-disabled')).toBe('true');
    await user.click(close);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(close);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { hold.fail!(); });
    await screen.findByText(COPY.failed);
    expect(save.getAttribute('aria-disabled')).toBeNull();
    expect(close.getAttribute('aria-disabled')).toBeNull();
    await user.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
