// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { refusedChangeWords } from '@/ui/primitives/confirmDialogCopy';
import { ProjectCard } from './ProjectCard';
import { ProjectDuplicateDialog } from './ProjectDuplicateDialog';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { useProjectDuplicateWorkflow } from './useProjectDuplicateWorkflow';

vi.mock('./SyncControls', () => ({ ProjectCardSyncBadge: () => null }));

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const source: LibraryProject = { id: 'source', name: 'Portraits', documents: [], createdAt: 1, updatedAt: 1 };
const copy: LibraryProject = { ...source, id: 'exact-copy', name: 'Portraits copy' };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((settle, fail) => { resolve = settle; reject = fail; });
  return { promise, resolve, reject };
}

function Harness({ showCard = true }: { showCard?: boolean }) {
  const duplicate = useProjectDuplicateWorkflow();
  return <CanvasActionsProvider>
    {showCard ? <ProjectCard project={source} onDuplicate={duplicate.begin} duplicateBusy={duplicate.busy} onOpen={() => undefined} /> : null}
    <button onClick={() => { duplicate.begin(source.id, source.name, null); duplicate.begin(source.id, source.name, null); }} type="button">Repeat admission</button>
    <button type="button">Other destination</button>
    {duplicate.view ? <ProjectDuplicateDialog view={duplicate.view} close={duplicate.close} openCopy={duplicate.openCopy} /> : null}
  </CanvasActionsProvider>;
}

async function begin() {
  const user = userEvent.setup();
  const opener = screen.getByRole('button', { name: `Project actions for ${source.name}` });
  await user.click(opener);
  await user.click(await screen.findByRole('menuitem', { name: COPY.cardDuplicate }));
  return { user, opener };
}

beforeEach(() => {
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [source], hubSection: 'projects', hubProjectId: null, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
});

describe('parent-owned project duplication', () => {
  it('discloses which work stays in the original project before the copy can be opened', async () => {
    const held = deferred<LibraryProject | null>();
    useLibraryStore.setState({ duplicateProject: vi.fn(() => held.promise) });
    render(<Harness />);
    await begin();

    const disclosed = { name: COPY.duplicateTitle, description: /looks and photos waiting for review stay here/i };
    expect(screen.queryByRole('alertdialog', disclosed)).not.toBeNull();
    expect(screen.queryByRole('button', { name: COPY.duplicateOpen })).toBeNull();

    await act(async () => held.resolve(copy));
    expect(screen.queryByRole('alertdialog', disclosed)).not.toBeNull();
    expect(screen.getByRole('button', { name: COPY.duplicateOpen }).hasAttribute('disabled')).toBe(false);
  });

  it('reserves synchronously and retains the exact created identity across card removal', async () => {
    const held = deferred<LibraryProject | null>();
    const duplicateProject = vi.fn(() => held.promise);
    const selectHubProject = vi.fn();
    useLibraryStore.setState({ duplicateProject, selectHubProject });
    const rendered = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Repeat admission' }));
    expect(duplicateProject).toHaveBeenCalledTimes(1);
    expect(duplicateProject).toHaveBeenCalledWith(source.id);
    expect(screen.getByRole('button', { name: COPY.duplicateClose }).hasAttribute('disabled')).toBe(true);
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    rendered.rerender(<Harness showCard={false} />);
    act(() => useLibraryStore.setState({ projects: [copy, { ...copy, id: 'same-name' }] }));
    await act(async () => held.resolve(copy));
    expect(screen.getByText(COPY.duplicateCreated(source.name, copy.name, 0))).toBeTruthy();
    expect(document.querySelector('[data-project-duplicate-copy]')?.getAttribute('data-project-duplicate-copy')).toBe(copy.id);
    fireEvent.click(screen.getByRole('button', { name: COPY.duplicateOpen }));
    expect(selectHubProject).toHaveBeenCalledExactlyOnceWith(copy.id);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('announces pending and created outcomes while preserving dialog focus, then returns to the connected opener', async () => {
    const held = deferred<LibraryProject | null>();
    useLibraryStore.setState({ duplicateProject: vi.fn(() => held.promise) });
    render(<Harness />);
    const { user, opener } = await begin();
    const status = screen.getByText(COPY.duplicatePending(source.name));
    await waitFor(() => expect(document.activeElement).toBe(status));
    expect(status.getAttribute('aria-live')).toBe('polite');
    await act(async () => held.resolve(copy));
    expect(status.textContent).toBe(COPY.duplicateCreated(source.name, copy.name, 0));
    expect(document.activeElement).toBe(status);
    await user.click(screen.getByRole('button', { name: COPY.duplicateClose }));
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('retains an unavailable source result without retrying native duplication', async () => {
    const duplicateProject = vi.fn(async () => null);
    useLibraryStore.setState({ duplicateProject });
    render(<Harness />);
    const { user } = await begin();
    expect(await screen.findByText(COPY.duplicateUnavailable(source.name))).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.duplicateOpen })).toBeNull();
    await user.click(screen.getByRole('button', { name: COPY.duplicateViewProjects }));
    expect(duplicateProject).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('keeps rejection uncertain without exposing an exception even when a copy is already displayed', async () => {
    const held = deferred<LibraryProject | null>();
    const duplicateProject = vi.fn(() => held.promise);
    useLibraryStore.setState({ duplicateProject });
    render(<Harness />);
    await begin();
    act(() => useLibraryStore.setState({ projects: [source, copy] }));
    await act(async () => held.reject(new Error('x'.repeat(2048))));
    expect(screen.getByText(COPY.duplicateUnconfirmed)).toBeTruthy();
    expect(screen.queryByText('x'.repeat(1024))).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.duplicateOpen })).toBeNull();
    expect(duplicateProject).toHaveBeenCalledTimes(1);
  });

  it('says why when a full device certainly made no copy', async () => {
    const full = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    useLibraryStore.setState({ duplicateProject: vi.fn(async () => { throw full; }) });
    render(<Harness />);
    await begin();
    expect(await screen.findByText(refusedChangeWords(full, ''))).toBeTruthy();
    expect(screen.queryByText(COPY.duplicateUnconfirmed)).toBeNull();
  });

  it('retains created history when the exact copy disappears instead of opening an identically named project', async () => {
    const selectHubProject = vi.fn();
    useLibraryStore.setState({ duplicateProject: vi.fn(async () => copy), selectHubProject, projects: [source, { ...copy, id: 'same-name' }] });
    render(<Harness />);
    const { user } = await begin();
    await user.click(await screen.findByRole('button', { name: COPY.duplicateOpen }));
    expect(screen.getByRole('alert').textContent).toBe(COPY.duplicateCopyUnavailable);
    expect(screen.getByText(COPY.duplicateCreated(source.name, copy.name, 0))).toBeTruthy();
    expect(selectHubProject).not.toHaveBeenCalled();
  });

  it.each(['library', 'editor'] as const)('retires held completion through %s departure and reentry while retaining the pending reservation', async (navigation) => {
    const held = deferred<LibraryProject | null>();
    const duplicateProject = vi.fn(() => held.promise);
    const selectHubProject = vi.fn();
    useLibraryStore.setState({ duplicateProject, selectHubProject });
    render(<Harness />);
    await begin();
    act(() => {
      if (navigation === 'library') {
        useLibraryStore.setState({ hubSection: 'start' });
        useLibraryStore.setState({ hubSection: 'projects' });
      } else {
        useEditorStore.setState({ hubOpen: false });
        useEditorStore.setState({ hubOpen: true });
      }
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Repeat admission' }));
    expect(duplicateProject).toHaveBeenCalledTimes(1);
    const destination = screen.getByRole('button', { name: 'Other destination' });
    destination.focus();
    await act(async () => held.resolve(copy));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(destination);
    expect(selectHubProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Repeat admission' }));
    expect(duplicateProject).toHaveBeenCalledTimes(2);
  });

  it('releases presentation on unmount without stopping the admitted native work', async () => {
    const held = deferred<LibraryProject | null>();
    const selectHubProject = vi.fn();
    useLibraryStore.setState({ duplicateProject: vi.fn(() => held.promise), selectHubProject });
    const rendered = render(<Harness />);
    await begin();
    rendered.unmount();
    await act(async () => held.resolve(copy));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(selectHubProject).not.toHaveBeenCalled();
  });
});
