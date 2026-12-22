// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { saveProject } from '@/lib/library/libraryDb';
import type { ProjectSaveAttempt, ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectDocumentLinks, forgetProjectDocumentLink, getProjectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { PROJECT_SAVE_DETAILS_COPY as COPY } from './projectSaveDetailsCopy';
import { SAVE_PROJECT_AS_DIALOG_COPY } from './SaveProjectAsDialog.copy';
import { ProjectSaveDetailsDialog } from './ProjectSaveDetailsDialog';

const mocks = vi.hoisted(() => ({ destination: vi.fn(), attempt: vi.fn(), save: vi.fn(), saveCurrent: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({
  readProjectSaveDestination: mocks.destination, readProjectSaveAttempt: mocks.attempt, saveProject: mocks.save,
  saveCurrentDocument: mocks.saveCurrent,
}) }));
vi.mock('@/ui/primitives', () => ({ Dialog: ({ children, onOpenChange, subtitle, title, tone }: {
  children: React.ReactNode; onOpenChange: (open: boolean) => void; subtitle?: string; title: string; tone?: string;
}) => <div data-tone={tone} role="dialog">
  {subtitle ? <p>{subtitle}</p> : null}
  <button aria-label={`Close ${title} dialog`} onClick={() => onOpenChange(false)} type="button" />
  {children}
</div> }));
const destination: ProjectSaveDestination = { tabId: 'tab', documentId: 'doc', documentEpoch: 1,
  kind: 'download', fileName: 'Product.gimpshop', openedFileName: null };
const savedAt = Date.UTC(2026, 10, 16, 15, 30);
const byteSize = 14 * 1024 * 1024;
function attempt(delivery: 'on-disk' | 'download-requested', folderName?: string): ProjectSaveAttempt {
  return { destination, documentRevision: 42, pending: false, nativeResult: true, rejected: false, refusal: null,
    outcome: { fileName: 'Product.gimpshop', delivery, editorCompletion: 'complete', byteSize, savedAt, ...(folderName ? { folderName } : {}) } };
}
function mount(onClose = vi.fn(), savedProjectName: string | null = 'Product.gimpshop') { return render(<ProjectSaveDetailsDialog visit={destination} onClose={onClose}
  savepointLabel="Saved revision" savedProjectName={savedProjectName} />); }
beforeEach(() => { vi.clearAllMocks(); mocks.destination.mockReturnValue(destination); mocks.attempt.mockReturnValue(attempt('on-disk', 'Catalogue')); });
afterEach(cleanup);

describe('project save details', () => {
  it('offers the project save independently of an earlier file attempt', () => {
    const previousDocument = useEditorStore.getState().document;
    const previousProjects = useLibraryStore.getState().projects;
    const photo = { ...createBlankDocument(12, 12), id: destination.documentId! };
    useEditorStore.setState({ document: photo });
    rememberProjectDocumentLink(photo.id, { projectId: 'project', refId: 'photo' });
    useLibraryStore.setState({ projects: [{
      id: 'project', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [{
        id: 'photo', title: 'Photo', width: 12, height: 12, layerCount: 1,
        source: { kind: 'snapshot', tileDocumentId: 'original' }, addedAt: 1, thumbnail: null,
      }],
    }] });
    const view = mount();
    try {
      expect(screen.queryByText(COPY.acknowledge)).toBeNull();
      expect(screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveCopy }).getAttribute('aria-disabled')).toBe('false');
      fireEvent.click(screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveTo('Catalogue') }));
      expect(mocks.saveCurrent).toHaveBeenCalledOnce();
      expect(mocks.save).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      forgetProjectDocumentLink(photo.id);
      useEditorStore.setState({ document: previousDocument });
      useLibraryStore.setState({ projects: previousProjects });
    }
  });
  it('offers only a file copy when the linked photo has been removed', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const previousDocument = useEditorStore.getState().document;
    const previousProjects = useLibraryStore.getState().projects;
    const photo = { ...createBlankDocument(12, 12), id: destination.documentId! };
    const project = { id: 'project', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] };
    await saveProject(project);
    useEditorStore.setState({ document: photo });
    useLibraryStore.setState({ projects: [project] });
    rememberProjectDocumentLink(photo.id, { projectId: project.id, refId: 'photo', projectCreatedAt: 1 });
    mocks.attempt.mockReturnValue(null);
    const view = mount();
    try {
      expect(screen.getByRole('alert').textContent).toBe(PROJECT_LINKED_COPY.photoRemoved('Catalogue'));
      expect(screen.queryByRole('button', { name: PROJECT_LINKED_COPY.saveTo('Catalogue') })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveCopy }));
      await waitFor(() => expect(getProjectDocumentLink(photo.id)).toBeUndefined());
      expect(await screen.findByRole('textbox')).toHaveProperty('value', 'Untitled.gimpshop');
      expect(screen.getByText(SAVE_PROJECT_AS_DIALOG_COPY.detachedCopyNote)).toBeTruthy();
      expect(screen.queryByText(SAVE_PROJECT_AS_DIALOG_COPY.projectCopyNote)).toBeNull();
      expect(screen.getAllByText(PROJECT_LINKED_COPY.photoRemoved('Catalogue'))).toHaveLength(1);
      expect(mocks.save).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      clearProjectDocumentLinks();
      useEditorStore.setState({ document: previousDocument });
      useLibraryStore.setState({ projects: previousProjects });
      vi.unstubAllGlobals();
    }
  });

  it('leads with filename, where it went, when, and size; omits next-step when complete on disk and hides diagnostics behind Details', () => {
    mount();
    const status = screen.getByRole('status');
    const rows = status.querySelectorAll('li');
    expect(rows[0]?.textContent).toBe(`${destination.fileName!}14 MB`);
    expect(status.textContent).toContain(COPY.where(attempt('on-disk', 'Catalogue').outcome, destination));
    expect(status.textContent).toContain(COPY.when(savedAt));
    expect(status.textContent).toContain('14 MB');
    expect(status.textContent).not.toContain(COPY.nextStep);
    expect(status.textContent).not.toContain(COPY.browserCaveat);
    const summary = screen.getByText('Details');
    const disclosure = summary.closest('details')!;
    expect(disclosure.open).toBe(false);
    expect(disclosure.textContent).toContain(COPY.revision(42));
    fireEvent.click(summary);
    expect(disclosure.open).toBe(true);
  });
  it('names your browser downloads and asks the person to check them for download fallback', () => {
    mocks.attempt.mockReturnValue(attempt('download-requested'));
    mount();
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('your browser downloads');
    expect(status.textContent).toContain(COPY.browserCaveat);
  });
  it.each(['on-disk', 'download-requested'] as const)('never gates Save Again after a confirmed %s save', (delivery) => {
    mocks.attempt.mockReturnValue(attempt(delivery));
    mocks.save.mockResolvedValue(true);
    mount();
    expect(screen.queryByRole('checkbox')).toBeNull();
    const again = screen.getByRole('button', { name: COPY.saveAgain });
    expect(again.getAttribute('aria-disabled')).toBe('false');
    expect(again.getAttribute('aria-describedby')).toBeNull();
    expect(again.getAttribute('title')).toBeNull();
    fireEvent.click(again);
    expect(mocks.save).toHaveBeenCalledOnce();
  });
  const uncertain: ReadonlyArray<readonly [string, ProjectSaveAttempt]> = [
    ['no outcome', { ...attempt('on-disk'), nativeResult: null, outcome: null }],
    ['an unconfirmed download', { ...attempt('download-requested'), outcome: { ...attempt('download-requested').outcome!, delivery: 'download-unconfirmed' } }],
    ['unfinished editor steps', { ...attempt('on-disk'), outcome: { ...attempt('on-disk').outcome!, editorCompletion: 'needs-review' } }],
  ];
  it.each(uncertain)('gates Save Again until the box is ticked after %s, and says why', (_label, uncertainAttempt) => {
    mocks.attempt.mockReturnValue(uncertainAttempt);
    mocks.save.mockResolvedValue(true);
    mount();
    const again = screen.getByRole('button', { name: COPY.saveAgain });
    expect(again.getAttribute('aria-disabled')).toBe('true');
    expect(again.getAttribute('title')).toBe(COPY.saveAgainGated);
    const box = document.getElementById(again.getAttribute('aria-describedby')!);
    expect(box?.textContent).toContain(COPY.acknowledge);
    fireEvent.click(again);
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.acknowledge }));
    expect(again.getAttribute('aria-disabled')).toBe('false');
    expect(again.getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(again);
    expect(mocks.save).toHaveBeenCalledOnce();
  });
  it('never gates Save Project As, even after an uncertain save', async () => {
    const previousDocument = useEditorStore.getState().document;
    useEditorStore.setState({ document: { ...createBlankDocument(12, 12), id: destination.documentId!, name: 'Product' } });
    mocks.attempt.mockReturnValue(uncertain[0]![1]);
    try {
      mount();
      const saveAs = screen.getByRole('button', { name: COPY.saveAs });
      expect(saveAs.getAttribute('aria-disabled')).toBe('false');
      fireEvent.click(saveAs);
      expect(await screen.findByRole('textbox')).toBeTruthy();
    } finally {
      cleanup();
      useEditorStore.setState({ document: previousDocument });
    }
  });
  it('explains how to save when there has been no attempt', () => {
    mocks.attempt.mockReturnValue(null);
    mount(undefined, null);
    expect(screen.getByText(COPY.noAttempt)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.save })).toBeTruthy();
  });
  it('never calls an opened project file unsaved before its first save here', () => {
    mocks.attempt.mockReturnValue(null);
    mount();
    expect(screen.queryByText(COPY.noAttempt)).toBeNull();
    expect(screen.getByText('Not saved since you opened it.')).toBeTruthy();
    expect(screen.getByText('Product.gimpshop · no unsaved changes')).toBeTruthy();
  });
  it('does not say "not saved since you opened it" after Save Project As, which leaves no attempt here', () => {
    const previous = useEditorStore.getState().savedProjectDestination;
    mocks.attempt.mockReturnValue(null);
    useEditorStore.setState({ savedProjectDestination: 'downloaded' });
    try {
      mount();
      expect(screen.queryByText(COPY.noAttemptOpened)).toBeNull();
      expect(screen.getByText('Saved revision')).toBeTruthy();
    } finally {
      cleanup();
      useEditorStore.setState({ savedProjectDestination: previous });
    }
  });
  it.each([
    ['nothing changed', true, undefined, 'sent to your browser downloads', COPY.saveAgain],
    ['an edit followed', false, undefined, 'unsaved changes', COPY.save],
    ['a mask was left out', true, 'The mask was lost.', 'unsaved changes', COPY.save],
  ] as const)('after a download that leaves the photo dirty and %s, says so', (_label, unchanged, reason, state, button) => {
    const previousDirty = useEditorStore.getState().dirty;
    const sent = attempt('download-requested');
    mocks.attempt.mockReturnValue({ ...sent, documentIsUnchanged: () => unchanged, outcome: { ...sent.outcome!, ...(reason ? { reason } : {}) } });
    useEditorStore.setState({ dirty: true });
    try {
      mount();
      expect(screen.getByText(`Product.gimpshop · ${state}`)).toBeTruthy();
      expect(screen.getByRole('button', { name: button })).toBeTruthy();
    } finally {
      cleanup();
      useEditorStore.setState({ dirty: previousDirty });
    }
  });
  it('says unsaved changes, not saved, once edits follow a save', () => {
    const previousDirty = useEditorStore.getState().dirty;
    useEditorStore.setState({ dirty: true });
    try {
      mount();
      expect(screen.getByText('Product.gimpshop · unsaved changes')).toBeTruthy();
      expect(screen.getByRole('button', { name: COPY.save })).toBeTruthy();
      expect(screen.queryByRole('button', { name: COPY.saveAgain })).toBeNull();
    } finally {
      cleanup();
      useEditorStore.setState({ dirty: previousDirty });
    }
  });
  it('has one filled primary, Save Project As as a footer link, no footer Close, and a header × that closes', () => {
    mocks.attempt.mockReturnValue(null);
    const onClose = vi.fn();
    const view = mount(onClose, null);
    expect(screen.getByRole('dialog').getAttribute('data-tone')).toBe('tool');
    expect(screen.getByText(COPY.subtitle(destination.fileName!, 'unsaved'))).toBeTruthy();
    const footerButtons = [...screen.getByRole('button', { name: COPY.save }).parentElement!.querySelectorAll('button')];
    expect(footerButtons.map((button) => button.textContent)).toEqual([COPY.saveAs, COPY.save]);
    expect(footerButtons.filter((button) => button.className.includes('bg-action'))).toHaveLength(1);
    expect(footerButtons[0]!.className).toContain('mr-auto');
    expect(footerButtons[0]!.className).not.toContain('border');
    expect(screen.queryByRole('button', { name: COPY.close })).toBeNull();
    expect(within(screen.getByRole('list', { name: COPY.statusLabel })).getByText('Saved revision')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `Close ${COPY.title} dialog` }));
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
  });
});
