// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { LinkedReadResult } from '@/lib/library/linkedSource';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { makeSingleLayerDocument } from '@/test/factories';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ProjectPhotoConflictNotice } from './ProjectPhotoConflictNotice';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

const mocks = vi.hoisted(() => ({
  loadProjectStrict: vi.fn(),
  readLinkedFile: vi.fn<() => Promise<LinkedReadResult>>(),
}));
vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/libraryDb')>(), loadProjectStrict: mocks.loadProjectStrict,
}));
vi.mock('@/lib/library/linkedSource', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/linkedSource')>(),
  linkedFileHandle: () => undefined, readLinkedFile: mocks.readLinkedFile,
}));

const snapshotPhoto: LibraryDocumentRef = {
  id: 'photo', title: 'Photo', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail: null,
  source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'head' },
};
const folderPhoto: LibraryDocumentRef = { ...snapshotPhoto, source: { kind: 'folder', grantId: 'a'.repeat(32), path: 'p.png' } };
const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [folderPhoto] };

let editorState: ReturnType<typeof useEditorStore.getState>;
let tabsState: ReturnType<typeof useDocumentTabsStore.getState>;
beforeEach(() => {
  editorState = useEditorStore.getState(); tabsState = useDocumentTabsStore.getState();
  mocks.loadProjectStrict.mockResolvedValue(project);
});
afterEach(() => {
  cleanup();
  useEditorStore.setState(editorState, true); useDocumentTabsStore.setState(tabsState, true);
  vi.clearAllMocks();
});

function renderLinked() {
  const document = makeSingleLayerDocument();
  useEditorStore.setState({ document, hubOpen: false });
  useDocumentTabsStore.setState({ activeTabId: 'tab' });
  render(<ProjectPhotoConflictNotice editor actions={{} as CanvasActions} document={document} forced onSaveAsNew={vi.fn()}
    photo={folderPhoto} project={project} tabId="tab" />);
  return screen.getByRole('button', { name: COPY.reloadLatest });
}

/** Clicks Reload Latest. The read blurs focus to body, as a browser does to a natively disabled button or a permission prompt. */
async function clickReload(button: HTMLElement) {
  const read = mocks.readLinkedFile.getMockImplementation()!;
  mocks.readLinkedFile.mockImplementation(() => { (document.activeElement as HTMLElement | null)?.blur(); return read(); });
  button.focus();
  await act(async () => { fireEvent.click(button); });
  await waitFor(() => expect(mocks.readLinkedFile).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
}

it('tells the person their edits are still open next to Reload Latest and Save as New Version', () => {
  render(<ProjectPhotoConflictNotice actions={{} as CanvasActions} document={makeSingleLayerDocument()} forced onSaveAsNew={vi.fn()}
    photo={snapshotPhoto} project={project} tabId="tab" />);
  expect(screen.getByRole('alert').textContent).toBeTruthy();
  expect(screen.getByText(COPY.conflictEditsOpen)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.reloadLatest })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.saveAsNewVersion })).toBeTruthy();
});

it('says the linked file is gone when the read finds it missing, and keeps focus on Reload Latest', async () => {
  mocks.readLinkedFile.mockResolvedValue({ ok: false, reason: 'missing', error: new DOMException('gone', 'NotFoundError') });
  const button = renderLinked();
  await clickReload(button);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(COPY.reloadMissing));
  expect(document.activeElement).toBe(button);
});

it('says access was lost when the read is refused', async () => {
  mocks.readLinkedFile.mockResolvedValue({ ok: false, reason: 'no-access', error: new DOMException('refused', 'NotAllowedError') });
  const button = renderLinked();
  await clickReload(button);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(COPY.reloadNoAccess));
  expect(document.activeElement).toBe(button);
});

it.each(['cancelled', 'denied'] as const)('shows no failure when the read is %s', async reason => {
  mocks.readLinkedFile.mockResolvedValue({ ok: false, reason });
  const button = renderLinked();
  await clickReload(button);
  expect(screen.queryByRole('status')).toBeNull();
  expect(document.activeElement).toBe(button);
});

it('shows the general sentence for any other rejection', async () => {
  mocks.readLinkedFile.mockRejectedValue(new Error('disk'));
  const button = renderLinked();
  await clickReload(button);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(COPY.reloadFailed));
  expect(document.activeElement).toBe(button);
});

it('ignores clicks while a reload is running, without native disabled', async () => {
  let finish = (_: LinkedReadResult) => {};
  mocks.readLinkedFile.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const button = renderLinked();
  await act(async () => { fireEvent.click(button); });
  await waitFor(() => expect(mocks.readLinkedFile).toHaveBeenCalledTimes(1));
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.hasAttribute('disabled')).toBe(false);
  await act(async () => { fireEvent.click(button); });
  expect(mocks.readLinkedFile).toHaveBeenCalledTimes(1);
  await act(async () => { finish({ ok: false, reason: 'cancelled' }); });
  await waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
});
