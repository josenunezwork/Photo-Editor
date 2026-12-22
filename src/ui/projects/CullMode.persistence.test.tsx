// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { flushSync } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectMutationResult } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import {
  CULL_PERSISTENCE_CLOSE_NOW_LABEL,
  cullPersistenceCloseNowDrops,
  cullPersistenceCloseNowLabel,
  cullPersistenceContinueLabel,
  cullPersistenceRetryLabel,
  cullPersistenceWaitingLost,
} from './cullPersistenceCopy';

const canvasActions = vi.hoisted(() => ({ current: null as { showToast: ReturnType<typeof vi.fn> } | null }));

vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: vi.fn(async () => null) }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => canvasActions.current }));

import { CullMode } from './CullMode';
import { PROJECT_GRID_VIEW_STORAGE_PREFIX } from './projectGridScrollState';
import { passTime, skippableClock } from '@/test/skippableClock';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });

function documentRef(id: string): LibraryDocumentRef {
  const titles: Record<string, string> = {
    first: 'First photo',
    second: 'Second photo',
    third: 'Third photo',
    fourth: 'Fourth photo',
  };
  return {
    id,
    title: titles[id] ?? id,
    width: 1,
    height: 1,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'placeholder', reason: 'remote-pending' },
    addedAt: 1,
  };
}

function project(documents: LibraryDocumentRef[]): LibraryProject {
  return { id: 'project', name: 'Cull', createdAt: 1, updatedAt: 1, documents };
}

function changed(): ProjectMutationResult {
  return { status: 'changed', project: project([documentRef('first'), documentRef('second')]) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, reject, resolve };
}

const initialLibrary = useLibraryStore.getState();

afterEach(() => {
  cleanup();
  canvasActions.current = null;
  useLibraryStore.setState(initialLibrary);
  localStorage.removeItem(PROJECT_GRID_VIEW_STORAGE_PREFIX + 'project');
});

function open(
  setDocumentRating: typeof initialLibrary.setDocumentRating,
  setDocumentFlag: typeof initialLibrary.setDocumentFlag = vi.fn(async () => changed()),
  documents = [documentRef('first'), documentRef('second')],
) {
  useLibraryStore.setState({
    projects: [project(documents)],
    cullRequest: { source: 'library', projectId: 'project', initialIndex: 0, documentIds: documents.map((document) => document.id) },
    setDocumentFlag,
    setDocumentRating,
  });
  return render(<CullMode />);
}

function currentId(): string | null {
  return document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item') ?? null;
}

describe('CullMode persistence', () => {
  it('resumes grid culling by photo after remount and preserves the position through a separate selection review', () => {
    const documents = ['first', 'second', 'third'].map(documentRef);
    const { openCull } = useLibraryStore.getState();
    useLibraryStore.setState({ projects: [project(documents)] });
    openCull('project', 0, ['first', 'second', 'third'], true);
    const firstView = render(<CullMode />);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(currentId()).toBe('second');
    firstView.unmount();

    openCull('project', 0, ['third', 'second']);
    const selectedView = render(<CullMode />);
    expect(currentId()).toBe('third');
    selectedView.unmount();

    openCull('project', 0, ['third', 'first', 'second'], true);
    const resumed = render(<CullMode />);
    expect(currentId()).toBe('second');
    resumed.unmount();

    openCull('project', 0, ['third', 'first'], true);
    render(<CullMode />);
    expect(currentId()).toBe('third');
  });

  it('begins on the photo that was selected, ahead of the remembered one, without a resume note', () => {
    useLibraryStore.setState({ projects: [project(['first', 'second', 'third'].map(documentRef))] });
    const { openCull } = useLibraryStore.getState();
    openCull('project', 0, ['first', 'second', 'third'], true);
    const firstView = render(<CullMode />);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    firstView.unmount();

    openCull('project', 0, ['first', 'second', 'third'], true, 'third');
    const selected = render(<CullMode />);
    expect(currentId()).toBe('third');
    expect(selected.container.textContent).not.toContain('Picked up at');
    selected.unmount();

    // A selected photo that a filter hides falls back to the usual start.
    openCull('project', 0, ['first', 'second'], true, 'third');
    render(<CullMode />);
    expect(currentId()).toBe('first');
  });

  it('shows each compared photo’s own marks, and marks both in the strip', () => {
    open(vi.fn(async () => changed()), undefined, [{ ...documentRef('first'), rating: 3, flag: 'pick' }, { ...documentRef('second'), flag: 'reject' }, documentRef('third')]);
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Cull' }), { key: 'c' });
    expect(document.querySelector('[data-cull-pane-marks="reference"]')?.textContent).toBe('3★Pick');
    expect(document.querySelector('[data-cull-pane-marks="challenger"]')?.textContent).toBe('Reject');
    expect(document.querySelector('[data-cull-film-compared="true"]')?.getAttribute('data-cull-film-item')).toBe('second');
  });

  it('rates and flags the focused comparison side without moving either photo', async () => {
    const rate = vi.fn(async () => changed());
    const flag = vi.fn(async () => changed());
    open(rate, flag, [documentRef('first'), documentRef('second'), documentRef('third')]);
    const root = screen.getByRole('dialog', { name: 'Cull' });
    fireEvent.keyDown(root, { key: 'c' });
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('second');
    await act(async () => { fireEvent.keyDown(root, { key: '4' }); });
    expect(rate).toHaveBeenCalledExactlyOnceWith('project', 'first', 4);

    const challenger = document.querySelector<HTMLButtonElement>('[data-cull-focus-side="challenger"]')!;
    fireEvent.click(challenger);
    await act(async () => { fireEvent.keyDown(challenger, { key: 'p' }); });
    expect(flag).toHaveBeenCalledExactlyOnceWith('project', 'second', 'pick');
    expect(currentId()).toBe('second');
    expect(document.querySelector('[data-cull-pane="reference"]')?.getAttribute('data-cull-pane-document')).toBe('first');
  });

  it('drains rapid comparison keys only after each challenger destination commits', async () => {
    const first = deferred<ProjectMutationResult>();
    const rate = vi.fn(() => first.promise);
    const flag = vi.fn(async () => changed());
    open(rate, flag, [documentRef('first'), documentRef('second'), documentRef('third'), documentRef('fourth')]);
    const root = screen.getByRole('dialog', { name: 'Cull' });
    fireEvent.keyDown(root, { key: 'c' });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-cull-focus-side="challenger"]')!);
    fireEvent.keyDown(root, { key: '3' });
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    fireEvent.keyDown(root, { key: 'p' });
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    fireEvent.keyDown(root, { key: 'x' });
    expect(rate).toHaveBeenCalledExactlyOnceWith('project', 'second', 3);
    expect(flag).not.toHaveBeenCalled();

    await act(async () => first.resolve(changed()));
    expect(flag.mock.calls).toEqual([['project', 'third', 'pick'], ['project', 'fourth', 'reject']]);
    expect(currentId()).toBe('fourth');
  });

  it('advances immediately on a keyboard rating while draining pending writes in order', async () => {
    const first = deferred<ProjectMutationResult>();
    const second = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    open(setDocumentRating);

    fireEvent.keyDown(window, { key: '3' });
    expect(currentId()).toBe('second');
    expect(document.querySelector('[data-cull-persistence-saving]')).toBeNull();
    expect(setDocumentRating).toHaveBeenCalledTimes(1);
    expect(setDocumentRating).toHaveBeenCalledWith('project', 'first', 3);

    fireEvent.keyDown(window, { key: '4' });
    expect(setDocumentRating).toHaveBeenCalledTimes(1);

    await act(async () => first.resolve(changed()));
    expect(setDocumentRating).toHaveBeenCalledTimes(2);
    expect(setDocumentRating).toHaveBeenNthCalledWith(2, 'project', 'second', 4);
    await act(async () => second.resolve(changed()));
    expect(document.querySelector('[data-cull-persistence-saving]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Keyboard shortcuts' })).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-cull-arrival-highlight]')).toBeNull());
  });

  it('steps back to the exact photo after a rejected flag and retries its original value once', async () => {
    const first = deferred<ProjectMutationResult>();
    const second = deferred<ProjectMutationResult>();
    const setDocumentFlag = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    open(vi.fn(async () => changed()), setDocumentFlag);

    fireEvent.keyDown(window, { key: 'p' });
    expect(currentId()).toBe('second');
    await act(async () => first.reject(new Error('offline')));

    expect(currentId()).toBe('first');
    expect(screen.getByRole('alert').textContent).toContain('First photo');
    expect(screen.getByRole('alert').textContent).toContain('flag');
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(setDocumentFlag).toHaveBeenLastCalledWith('project', 'first', 'pick');
    expect(setDocumentFlag).toHaveBeenCalledTimes(2);

    await act(async () => second.resolve(changed()));
    expect(currentId()).toBe('second');
  });

  it('names photos, not documents, and gives Next a tooltip with its key', () => {
    open(vi.fn(async () => changed()));
    const next = screen.getByRole('button', { name: 'Next photo' });
    // The tooltip carries the hint; a native title would show it twice.
    expect(next.getAttribute('title')).toBeNull();
    expect(next.getAttribute('aria-keyshortcuts')).toBe('ArrowRight');
    expect(screen.getByRole('button', { name: 'Previous photo' }).getAttribute('title')).toBeNull();
    const names = Array.from(document.querySelectorAll('[aria-label]')).map((el) => el.getAttribute('aria-label') ?? '');
    expect(names.filter((n) => /document/i.test(n))).toEqual([]);
  });

  it('explains the blocked Close after a failed save', async () => {
    const setDocumentRating = vi.fn().mockRejectedValueOnce(new Error('offline'));
    open(setDocumentRating);
    fireEvent.keyDown(window, { key: '5' });
    await act(async () => { await Promise.resolve(); });
    const close = screen.getByRole('button', { name: 'Close Cull' });
    const described = document.getElementById(close.getAttribute('aria-describedby') ?? 'none');
    expect(described?.textContent).toContain('Retry');
    expect(described?.textContent).toContain('Continue Without Saving');
    expect(close.getAttribute('title')).toBeNull();
  });

  it('does not auto-advance pointer actions', async () => {
    const setDocumentRating = vi.fn(async () => changed());
    open(setDocumentRating);

    fireEvent.click(screen.getByRole('button', { name: 'Rate 4 stars' }));
    await waitFor(() => expect(setDocumentRating).toHaveBeenCalledWith('project', 'first', 4));
    expect(currentId()).toBe('first');
    expect(document.querySelector('[data-cull-arrival-highlight]')).toBeNull();
  });

  it('keeps controls responsive during fast writes and shows a non-shifting header indicator only after 250 ms', async () => {
    vi.useFakeTimers();
    try {
      const pending = deferred<ProjectMutationResult>();
      const setDocumentRating = vi.fn(() => pending.promise);
      open(setDocumentRating, undefined, [documentRef('first'), documentRef('second'), documentRef('third')]);

      const ratingButton = screen.getByRole('button', { name: 'Rate 5 stars' });
      ratingButton.focus();
      fireEvent.keyDown(window, { key: '5' });
      expect(currentId()).toBe('second');
      expect(document.querySelector('[data-cull-persistence-saving]')).toBeNull();
      expect(ratingButton.getAttribute('aria-disabled')).toBe('false');
      expect(screen.getByRole('button', { name: 'Next photo' }).getAttribute('aria-disabled')).toBe('false');
      expect(document.activeElement).toBe(ratingButton);
      expect(setDocumentRating).toHaveBeenCalledTimes(1);

      act(() => { vi.advanceTimersByTime(250); });
      const savingIndicator = document.querySelector('[data-cull-persistence-saving]');
      expect(savingIndicator?.textContent).toContain('Saving…');
      expect(savingIndicator?.closest('header')).not.toBeNull();
      // One way out of the header: Close, which waits and then offers Close Now with what it would drop.
      expect(savingIndicator?.querySelector('button')).toBeNull();
      expect(document.querySelector('[data-cull-close-now]')).toBeNull();
      expect(document.querySelector('[data-cull-mode] header')?.className).toContain('sm:flex-nowrap');

      await act(async () => pending.resolve(changed()));
      expect(document.querySelector('[data-cull-persistence-saving]')).toBeNull();
      expect(currentId()).toBe('second');
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains filmstrip focus while closing waits on a pending save', () => {
    const pending = deferred<ProjectMutationResult>();
    open(vi.fn(() => pending.promise));

    const filmstripButton = screen.getByRole('option', { name: /Cull “First photo”\. Unrated\. No flag\./ });
    filmstripButton.focus();
    fireEvent.keyDown(window, { key: '3' });
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(filmstripButton.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(document.querySelector('[data-cull-film-current="true"]'));
  });

  it('queues Escape for the exact pending write and closes on success', async () => {
    const pending = deferred<ProjectMutationResult>();
    open(vi.fn(() => pending.promise));

    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();
    expect(currentId()).toBe('second');
    const closingStatus = document.querySelector('[data-cull-persistence-saving] [role="status"]');
    expect(closingStatus?.textContent).toContain('Saving your last change… Cull closes when it is saved.');
    expect(closingStatus?.closest('[aria-busy="true"]')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Cull' }).getAttribute('aria-busy')).toBeNull();
    expect(screen.getByRole('listbox', { name: 'Photos to cull' }).getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('button', { name: cullPersistenceCloseNowLabel('rating', 'First photo') }).textContent).toBe(CULL_PERSISTENCE_CLOSE_NOW_LABEL);

    await act(async () => pending.resolve(changed()));
    expect(useLibraryStore.getState().cullRequest).toBeNull();
    expect(currentId()).toBeNull();
  });

  it('keeps failed queued Close in Cull with the original Retry action and a focused recovery choice', async () => {
    const pending = deferred<ProjectMutationResult>();
    const retry = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn()
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(retry.promise);
    const showToast = vi.fn();
    canvasActions.current = { showToast };
    open(setDocumentRating);

    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();
    await act(async () => pending.reject(new Error('offline')));

    expect(currentId()).toBe('first');
    expect(screen.getByRole('alert').textContent).toContain('First photo');
    const retryButton = screen.getByRole('button', { name: cullPersistenceRetryLabel('rating', 'First photo') });
    expect(document.activeElement).toBe(retryButton);
    expect(screen.getByRole('button', { name: cullPersistenceContinueLabel('rating', 'First photo') })).toBeTruthy();
    expect(showToast).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();

    fireEvent.click(retryButton);
    expect(setDocumentRating).toHaveBeenNthCalledWith(2, 'project', 'first', 5);
    await act(async () => retry.resolve(changed()));
    expect(currentId()).toBe('second');
  });

  it('saves every press still waiting before Escape closes', async () => {
    const writes = Array.from({ length: 3 }, () => deferred<ProjectMutationResult>());
    const setDocumentRating = vi.fn();
    for (const write of writes) setDocumentRating.mockReturnValueOnce(write.promise);
    open(setDocumentRating, undefined, ['first', 'second', 'third', 'fourth'].map(documentRef));
    for (const key of ['5', '4', '3', 'Escape', '2']) fireEvent.keyDown(window, { key });
    expect(cullPersistenceCloseNowDrops(2)).toBe('Close Now drops the 2 marks still waiting to be saved.');
    expect(screen.getByText(cullPersistenceCloseNowDrops(2))).toBeTruthy();
    expect(screen.getByText('Saving your last changes… Cull closes when they are saved.')).toBeTruthy();
    for (const write of writes) {
      expect(useLibraryStore.getState().cullRequest).not.toBeNull();
      await act(async () => write.resolve(changed()));
    }
    expect(setDocumentRating.mock.calls).toEqual([['project', 'first', 5], ['project', 'second', 4], ['project', 'third', 3]]);
    expect(useLibraryStore.getState().cullRequest).toBeNull();
  });

  it.each(['Retry', 'Continue'])('names the photo that could not be saved while closing, stays open, and saves the rest after %s', async choice => {
    const setDocumentRating = vi.fn(async (_project: string, id: string) => {
      if (id === 'second' && setDocumentRating.mock.calls.filter(call => call[1] === 'second').length === 1) throw new Error('offline');
      return changed();
    });
    open(setDocumentRating, undefined, ['first', 'second', 'third', 'fourth'].map(documentRef));
    await act(async () => { for (const key of ['5', '4', '3', 'Escape']) fireEvent.keyDown(window, { key }); });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Second photo'));
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();
    const label = choice === 'Retry' ? cullPersistenceRetryLabel : cullPersistenceContinueLabel;
    fireEvent.click(screen.getByRole('button', { name: label('rating', 'Second photo') }));
    await waitFor(() => expect(currentId()).toBe('fourth'));
    expect(setDocumentRating.mock.calls.map(call => call[1])).toEqual(choice === 'Retry' ? ['first', 'second', 'second', 'third'] : ['first', 'second', 'third']);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLibraryStore.getState().cullRequest).toBeNull();
  });

  it('closes after a waiting move that follows the last mark', async () => {
    const first = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn(() => first.promise);
    open(setDocumentRating, undefined, ['first', 'second', 'third'].map(documentRef));
    for (const key of ['5', 'ArrowRight', 'Escape']) fireEvent.keyDown(window, { key });
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();
    await act(async () => first.resolve(changed()));
    await waitFor(() => expect(useLibraryStore.getState().cullRequest).toBeNull());
    expect(setDocumentRating).toHaveBeenCalledOnce();
  });

  it('closes without stopping at the summary when the last waiting press marks the last photo', async () => {
    const first = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(changed());
    open(setDocumentRating);
    for (const key of ['5', '4', 'Escape']) fireEvent.keyDown(window, { key });
    await act(async () => first.resolve(changed()));
    await waitFor(() => expect(useLibraryStore.getState().cullRequest).toBeNull());
    expect(setDocumentRating).toHaveBeenCalledTimes(2);
  });

  it('reaches Close Now from the Close button during a hung save, and says what it does', () => {
    open(vi.fn(() => new Promise<ProjectMutationResult>(() => undefined)));
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.click(screen.getByRole('button', { name: 'Close Cull' }));
    expect(screen.getByText('Close Now lets this save finish on its own. You will be told if it fails.')).toBeTruthy();
    fireEvent.click(document.querySelector('[data-cull-close-now]')!);
    expect(useLibraryStore.getState().cullRequest).toBeNull();
  });

  it('reports a rejected write through the global notification after explicit Close Now', async () => {
    const pending = deferred<ProjectMutationResult>();
    const showToast = vi.fn();
    canvasActions.current = { showToast };
    open(vi.fn(() => pending.promise));

    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: 'Escape' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: cullPersistenceCloseNowLabel('rating', 'First photo') }));
      pending.reject(new Error('offline'));
      await Promise.resolve(changed());
    });

    expect(useLibraryStore.getState().cullRequest).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(showToast).toHaveBeenCalledWith('Could not save the rating for “First photo”.', 'error');
  });

  it('does not let a settled write alter a newer selection', async () => {
    const pending = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn(() => pending.promise);
    open(setDocumentRating);

    fireEvent.keyDown(window, { key: '5' });
    expect(currentId()).toBe('second');
    act(() => {
      useLibraryStore.setState({ cullRequest: { source: 'library', projectId: 'project', initialIndex: 1, documentIds: ['first', 'second'] } });
    });
    expect(currentId()).toBe('second');
    await act(async () => pending.resolve(changed()));
    expect(currentId()).toBe('second');
  });

  it('leaves Space available for a focused native control while other Cull shortcuts stay active', async () => {
    const setDocumentRating = vi.fn(async () => changed());
    const setDocumentFlag = vi.fn(async () => changed());
    open(setDocumentRating, setDocumentFlag);
    const user = userEvent.setup();

    const ratingButton = screen.getByRole('button', { name: 'Rate 3 stars' });
    ratingButton.focus();
    await user.keyboard(' ');
    await waitFor(() => expect(setDocumentRating).toHaveBeenCalledWith('project', 'first', 3));
    expect(currentId()).toBe('first');

    await user.keyboard('4');
    await waitFor(() => expect(setDocumentRating).toHaveBeenLastCalledWith('project', 'first', 4));
    expect(currentId()).toBe('second');

    const filmstripButton = screen.getByRole('option', { name: /Cull “First photo”/ });
    filmstripButton.focus();
    await user.keyboard('{ArrowRight}');
    expect(currentId()).toBe('second');
    await user.keyboard('{ArrowLeft}');
    expect(currentId()).toBe('first');
    await user.keyboard('p');
    await waitFor(() => expect(setDocumentFlag).toHaveBeenCalledWith('project', 'first', 'pick'));
    expect(currentId()).toBe('second');
  });

  it('yields every shortcut to a modal above Cull', () => {
    const setDocumentRating = vi.fn(async () => changed());
    open(setDocumentRating);
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('role', 'dialog');
    document.body.append(modal);

    const root = screen.getByRole('dialog', { name: 'Cull' });
    root.focus();
    expect(fireEvent.keyDown(root, { key: '3' })).toBe(true);
    expect(setDocumentRating).not.toHaveBeenCalled();
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();

    modal.remove();
  });

  it('announces a named settled destination exactly once and gives filmstrip items their rating and flag identity', async () => {
    const setDocumentRating = vi.fn(async () => changed());
    open(setDocumentRating, vi.fn(async () => changed()), [
      { ...documentRef('first'), rating: 3, flag: 'pick' },
      { ...documentRef('second'), rating: 5, flag: 'reject' },
    ]);

    const root = screen.getByRole('dialog', { name: 'Cull' });
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    await waitFor(() => expect(document.querySelector('[data-cull-current-status]')?.textContent)
      .toBe('“Second photo”. Rated 5 stars. Flagged as reject. Photo 2 of 2 photos.'));
    expect(screen.getByRole('option', { name: /Cull “Second photo”\. Rated 5 stars\. Flagged as reject\./ })).toBeTruthy();
  });

  it('puts a durable final-photo advance behind explicit re-entry', async () => {
    const first = deferred<ProjectMutationResult>();
    const second = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    open(setDocumentRating, vi.fn(async () => changed()), [documentRef('first')]);

    const root = screen.getByRole('dialog', { name: 'Cull' });
    fireEvent.keyDown(root, { key: '5' });
    await act(async () => first.resolve(changed()));
    const band = document.querySelector('[data-cull-complete]');
    expect(band).toBeTruthy();
    expect(band?.querySelector('h2')?.textContent).toBe('End of 1 photo');
    expect(band?.querySelector('[data-cull-complete-tally]')?.textContent).toBe('1 unflagged');
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
    const status = document.querySelector('[data-cull-current-status]');
    expect(status?.textContent).toBe('End of 1 photo. 1 unflagged.');
    expect(status?.getAttribute('data-cull-status-generation')).toBe('1');

    fireEvent.keyDown(root, { key: '4' });
    expect(setDocumentRating).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(root, { key: 'ArrowLeft' });
    expect(status?.textContent).toBe('');
    fireEvent.keyDown(root, { key: '4' });
    expect(setDocumentRating).toHaveBeenCalledWith('project', 'first', 4);
    await act(async () => second.resolve(changed()));
    expect(status?.textContent).toBe('End of 1 photo. 1 unflagged.');
    expect(status?.getAttribute('data-cull-status-generation')).toBe('2');
  });

  it('reconciles back to the surviving photo when the next photo leaves the set while saving', async () => {
    const pending = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn(() => pending.promise);
    open(setDocumentRating);

    const root = screen.getByRole('dialog', { name: 'Cull' });
    fireEvent.keyDown(root, { key: '5' });
    expect(currentId()).toBe('second');
    act(() => {
      useLibraryStore.setState({ projects: [project([documentRef('first')])] });
    });
    await act(async () => pending.resolve(changed()));

    expect(currentId()).toBe('first');
  });

  it('advances optimistically on rapid marking keys while draining every write in order without dropping', async () => {
    const rateFirst = deferred<ProjectMutationResult>();
    const pickSecond = deferred<ProjectMutationResult>();
    const rejectThird = deferred<ProjectMutationResult>();
    const clearFourth = deferred<ProjectMutationResult>();
    const pickFourth = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn()
      .mockReturnValueOnce(rateFirst.promise)
      .mockReturnValueOnce(clearFourth.promise);
    const setDocumentFlag = vi.fn()
      .mockReturnValueOnce(pickSecond.promise)
      .mockReturnValueOnce(rejectThird.promise)
      .mockReturnValueOnce(pickFourth.promise);
    open(setDocumentRating, setDocumentFlag, [
      documentRef('first'),
      documentRef('second'),
      documentRef('third'),
      documentRef('fourth'),
    ]);

    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: 'p' });
    fireEvent.keyDown(window, { key: 'x' });

    expect(setDocumentRating).toHaveBeenCalledTimes(1);
    expect(setDocumentRating).toHaveBeenCalledWith('project', 'first', 5);
    expect(setDocumentFlag).not.toHaveBeenCalled();
    expect(currentId()).toBe('fourth');

    await act(async () => rateFirst.resolve(changed()));
    expect(setDocumentFlag).toHaveBeenCalledTimes(1);
    expect(setDocumentFlag).toHaveBeenNthCalledWith(1, 'project', 'second', 'pick');

    await act(async () => pickSecond.resolve(changed()));
    expect(setDocumentFlag).toHaveBeenCalledTimes(2);
    expect(setDocumentFlag).toHaveBeenNthCalledWith(2, 'project', 'third', 'reject');

    await act(async () => rejectThird.resolve(changed()));
    expect(currentId()).toBe('fourth');

    fireEvent.keyDown(window, { key: '0' });
    fireEvent.keyDown(window, { key: 'p' });
    expect(setDocumentRating).toHaveBeenCalledTimes(2);
    expect(setDocumentRating).toHaveBeenNthCalledWith(2, 'project', 'fourth', null);
    expect(setDocumentFlag).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-cull-complete]')).toBeTruthy();

    await act(async () => clearFourth.resolve(changed()));
    expect(setDocumentFlag).toHaveBeenCalledTimes(3);
    expect(setDocumentFlag).toHaveBeenNthCalledWith(3, 'project', 'fourth', 'pick');

    await act(async () => pickFourth.resolve(changed()));
    expect(document.querySelector('[data-cull-complete]')).toBeTruthy();
  });

  it('targets the next photo immediately on rapid marking keys after a rating', async () => {
    const rating = deferred<ProjectMutationResult>();
    const pick = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn(() => rating.promise);
    const setDocumentFlag = vi.fn(() => pick.promise);
    open(setDocumentRating, setDocumentFlag, [documentRef('first'), documentRef('second'), documentRef('third')]);
    const root = screen.getByRole('dialog', { name: 'Cull' });
    fireEvent.keyDown(root, { key: '5' });
    expect(currentId()).toBe('second');

    await act(async () => {
      rating.resolve(changed());
      await rating.promise;
      flushSync(() => fireEvent.keyDown(root, { key: 'p' }));
      expect(setDocumentFlag).not.toHaveBeenCalledWith('project', 'first', 'pick');
    });

    expect(currentId()).toBe('third');
    expect(setDocumentFlag).toHaveBeenCalledExactlyOnceWith('project', 'second', 'pick');
    await act(async () => pick.resolve(changed()));
    expect(currentId()).toBe('third');
  });

  it('holds a key behind a navigation commit and behind final-photo completion', async () => {
    const rating = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn(() => rating.promise);
    const setDocumentFlag = vi.fn(async () => changed());
    open(setDocumentRating, setDocumentFlag);
    const root = screen.getByRole('dialog', { name: 'Cull' });

    act(() => {
      fireEvent.keyDown(root, { key: 'ArrowRight' });
      fireEvent.keyDown(root, { key: '5' });
    });
    expect(currentId()).toBe('second');
    expect(setDocumentRating).toHaveBeenCalledExactlyOnceWith('project', 'second', 5);

    await act(async () => {
      rating.resolve(changed());
      await rating.promise;
      flushSync(() => fireEvent.keyDown(root, { key: 'p' }));
    });
    expect(document.querySelector('[data-cull-complete]')).not.toBeNull();
    expect(setDocumentFlag).not.toHaveBeenCalled();
  });

  it.each(['Retry', 'Continue'] as const)('keeps the waiting presses when a save fails, and gives each to its own photo after %s', async (choice) => {
    const first = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockImplementation(async () => changed());
    const setDocumentFlag = vi.fn(async () => changed());
    open(setDocumentRating, setDocumentFlag, [
      documentRef('first'),
      documentRef('second'),
      documentRef('third'),
      documentRef('fourth'),
    ]);

    fireEvent.keyDown(window, { key: '3' });
    fireEvent.keyDown(window, { key: 'p' });
    fireEvent.keyDown(window, { key: '4' });
    await act(async () => first.reject(new Error('offline')));

    expect(currentId()).toBe('first');
    expect(setDocumentFlag).not.toHaveBeenCalled();
    const name = choice === 'Retry' ? cullPersistenceRetryLabel('rating', 'First photo') : /^Continue without saving/i;
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => expect(currentId()).toBe('fourth'));

    expect(setDocumentFlag).toHaveBeenCalledExactlyOnceWith('project', 'second', 'pick');
    expect(setDocumentRating.mock.calls).toEqual([
      ['project', 'first', 3],
      ...(choice === 'Retry' ? [['project', 'first', 3]] : []),
      ['project', 'third', 4],
    ]);
  });

  it.each([
    ['something else closes Cull', () => useLibraryStore.setState({ cullRequest: null })],
    ['the project is gone', () => useLibraryStore.setState({ cullRequest: null, projects: [] })],
  ])('still saves every waiting mark when %s', async (_name, interrupt) => {
    const first = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn((..._write: unknown[]) => first.promise);
    const showToast = vi.fn();
    canvasActions.current = { showToast };
    const view = open(setDocumentRating, undefined, ['first', 'second', 'third', 'fourth'].map(documentRef));
    for (const key of ['5', '4', 'ArrowRight', '3']) fireEvent.keyDown(window, { key });
    act(interrupt);
    if (useLibraryStore.getState().cullRequest === null) view.unmount();
    await act(async () => first.resolve(changed()));
    await waitFor(() => expect(setDocumentRating).toHaveBeenCalledTimes(3));
    expect(setDocumentRating.mock.calls.map(([, id, value]) => [id, value])).toEqual([['first', 5], ['second', 4], ['fourth', 3]]);
    expect(showToast).not.toHaveBeenCalled();
  });

  it.each([
    ['ahead', 'second', [['first', 5], ['third', 3], ['fourth', 2]], 1],
    ['being saved', 'first', [['first', 5], ['second', 4], ['third', 3], ['fourth', 2]], 0],
    ['last', 'fourth', [['first', 5], ['second', 4], ['third', 3]], 1],
  ] as const)('gives every waiting press to the photo it was meant for when the one %s is removed', async (_where, gone, saved, lost) => {
    const first = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn().mockReturnValueOnce(first.promise).mockImplementation(async () => changed());
    const showToast = vi.fn();
    canvasActions.current = { showToast };
    const ids = ['first', 'second', 'third', 'fourth'];
    open(setDocumentRating, undefined, ids.map(documentRef));
    for (const key of ['5', '4', '3', '2']) fireEvent.keyDown(window, { key });
    act(() => useLibraryStore.setState({ projects: [project(ids.filter(id => id !== gone).map(documentRef))] }));
    await act(async () => first.resolve(changed()));
    await waitFor(() => expect(setDocumentRating).toHaveBeenCalledTimes(saved.length));
    expect(setDocumentRating.mock.calls.map(([, id, value]) => [id, value])).toEqual(saved);
    expect(showToast.mock.calls).toEqual(lost ? [[cullPersistenceWaitingLost(lost), 'error']] : []);
  });

  it('keeps waiting presses on their own photos when one behind leaves the set, through moves and after Escape', async () => {
    const save = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn().mockResolvedValueOnce(changed()).mockReturnValueOnce(save.promise).mockImplementation(async () => changed());
    const ids = ['first', 'second', 'third', 'fourth', 'fifth'];
    open(setDocumentRating, undefined, ids.map(documentRef));
    await act(async () => { fireEvent.keyDown(window, { key: '1' }); });
    for (const key of ['2', 'ArrowRight', '4', 'ArrowLeft', 'ArrowLeft', '3', 'Escape']) fireEvent.keyDown(window, { key });
    act(() => useLibraryStore.setState({ projects: [project(ids.slice(1).map(documentRef))] }));
    await act(async () => save.resolve(changed()));
    await waitFor(() => expect(useLibraryStore.getState().cullRequest).toBeNull());
    expect(setDocumentRating.mock.calls.map(([, id, value]) => [id, value])).toEqual([['first', 1], ['second', 2], ['fourth', 4], ['third', 3]]);
  });

  it('skips the press of a photo removed while a failed save is on screen, and keeps the rest on their photos', async () => {
    const setDocumentRating = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementation(async () => changed());
    const showToast = vi.fn();
    canvasActions.current = { showToast };
    const ids = ['first', 'second', 'third', 'fourth'];
    open(setDocumentRating, undefined, ids.map(documentRef));
    await act(async () => { for (const key of ['5', '4', '3']) fireEvent.keyDown(window, { key }); });
    act(() => useLibraryStore.setState({ projects: [project(['first', 'third', 'fourth'].map(documentRef))] }));
    expect(showToast.mock.calls).toEqual([[cullPersistenceWaitingLost(1), 'error']]);
    fireEvent.click(screen.getByRole('button', { name: cullPersistenceRetryLabel('rating', 'First photo') }));
    await waitFor(() => expect(currentId()).toBe('fourth'));
    expect(setDocumentRating.mock.calls.map(([, id, value]) => [id, value])).toEqual([['first', 5], ['first', 5], ['third', 3]]);
  });

  it('gives a press made after its photo was removed to the next photo still there', async () => {
    const save = deferred<ProjectMutationResult>();
    const setDocumentRating = vi.fn().mockReturnValueOnce(save.promise).mockImplementation(async () => changed());
    const ids = ['zero', 'first', 'second', 'third', 'fourth', 'fifth'];
    open(setDocumentRating, undefined, ids.map(documentRef));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    for (const key of ['1', '2']) fireEvent.keyDown(window, { key });
    act(() => useLibraryStore.setState({ projects: [project(['first', 'second', 'fourth', 'fifth'].map(documentRef))] }));
    fireEvent.keyDown(window, { key: '3' });
    await act(async () => save.resolve(changed()));
    await waitFor(() => expect(setDocumentRating).toHaveBeenCalledTimes(3));
    expect(setDocumentRating.mock.calls.map(([, id, value]) => [id, value])).toEqual([['first', 1], ['second', 2], ['fourth', 3]]);
  });

  it('reports no marks as lost when something else closes Cull while they are still saving', async () => {
    const showToast = vi.fn();
    canvasActions.current = { showToast };
    const view = open(vi.fn(() => new Promise<ProjectMutationResult>(() => undefined)));
    for (const key of ['5', '4', '3', 'p', 'Escape']) fireEvent.keyDown(window, { key });
    expect(screen.getByText(cullPersistenceCloseNowDrops(1))).toBeTruthy();
    act(() => useLibraryStore.setState({ cullRequest: null }));
    view.unmount();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('names the failed photo and still tries the waiting marks when something else closes Cull on a failed save', async () => {
    const showToast = vi.fn();
    canvasActions.current = { showToast };
    const setDocumentRating = vi.fn(async (..._write: unknown[]): Promise<ProjectMutationResult> => { throw new Error('offline'); });
    const view = open(setDocumentRating, undefined, ['first', 'second', 'third'].map(documentRef));
    await act(async () => { for (const key of ['5', '4']) fireEvent.keyDown(window, { key }); });
    act(() => useLibraryStore.setState({ cullRequest: null }));
    view.unmount();
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(2));
    expect(showToast.mock.calls).toEqual([
      ['Could not save the rating for “First photo”.', 'error'],
      ['Could not save the rating for “Second photo”.', 'error'],
    ]);
    expect(setDocumentRating.mock.calls.map(([, id, value]) => [id, value])).toEqual([['first', 5], ['second', 4]]);
  });

  it('stays silent about waiting marks after Close Now, which already said it leaves them', async () => {
    const showToast = vi.fn();
    canvasActions.current = { showToast };
    const view = open(vi.fn(() => new Promise<ProjectMutationResult>(() => undefined)));
    for (const key of ['5', '4', 'Escape']) fireEvent.keyDown(window, { key });
    const warning = screen.getByText(cullPersistenceCloseNowDrops(1));
    expect(warning.classList.contains('truncate')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /^Close Cull now/u }));
    view.unmount();
    expect(showToast).not.toHaveBeenCalled();
  });

  it.each([['5', '4', 'Escape'], ['5', '4']])('ignores a press waiting behind the last photo when its save failed and the person continues', async (...keys) => {
    const setDocumentRating = vi.fn(async () => { throw new Error('offline'); });
    open(setDocumentRating, undefined, [documentRef('first')]);
    await act(async () => { for (const key of keys) fireEvent.keyDown(window, { key }); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: cullPersistenceContinueLabel('rating', 'First photo') })); });
    expect(setDocumentRating).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps later presses on their own photos after a waiting move that goes nowhere', async () => {
    const saves: Array<() => void> = [];
    const save = vi.fn((..._write: unknown[]) => new Promise<ProjectMutationResult>((settle) => {
      saves.push(() => settle(changed()));
    }));
    open(save, save, [documentRef('first'), documentRef('second'), documentRef('third')]);
    const press = (key: string) => act(async () => { fireEvent.keyDown(window, { key }); });
    const saved = () => act(async () => { saves.shift()?.(); });

    for (const key of ['ArrowRight', 'u', 'ArrowLeft', '1', 'ArrowLeft', 'l']) await press(key);
    await saved();
    await press('ArrowLeft');
    await saved();
    await press('1');
    await press('p');
    while (saves.length > 0) await saved();

    expect(save.mock.calls.map(([, photo, value]) => [photo, value])).toEqual([
      ['second', null], ['first', 1], ['first', 1], ['second', 'pick'],
    ]);
  });

  it('closes after Escape when the last waiting press is a move that goes nowhere', async () => {
    const flag = deferred<ProjectMutationResult>();
    open(vi.fn(async () => changed()), vi.fn(() => flag.promise));
    for (const key of ['u', 'ArrowLeft', 'Escape']) fireEvent.keyDown(window, { key });
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();

    await act(async () => flag.resolve(changed()));
    expect(useLibraryStore.getState().cullRequest).toBeNull();
  });

  it('opens the Keyboard shortcuts popover on ? and dismisses only the popover on Escape', async () => {
    const setDocumentFlag = vi.fn(async () => changed());
    open(vi.fn(async () => changed()), setDocumentFlag);
    const root = screen.getByRole('dialog', { name: 'Cull' });
    root.focus();

    // No permanent shortcut strip at rest
    expect(document.querySelector('[data-cull-key-legend]')).toBeNull();
    const trigger = screen.getByRole('button', { name: 'Keyboard shortcuts' });
    expect(trigger.getAttribute('aria-keyshortcuts')).toBe('?');

    // ? opens the popover without leaking to the app-level listener
    const questionEvent = new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true });
    act(() => { root.dispatchEvent(questionEvent); });
    expect(questionEvent.defaultPrevented).toBe(true);
    const legend = document.querySelector('[data-cull-key-legend="true"]');
    expect(legend).not.toBeNull();
    expect(legend?.textContent).toContain('Pick, then next photo');
    expect(legend?.textContent).toContain('Compare two photos');
    expect(legend?.textContent).toContain('Keep 100% between photos');
    expect(legend?.textContent).not.toContain('Cmd+Z');
    expect(legend?.textContent).not.toContain('(desktop)');
    expect(legend?.textContent).not.toMatch(/candidate/i);

    // Escape closes ONLY the popover and keeps CullMode open with focus on the trigger
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(document.querySelector('[data-cull-key-legend]')).toBeNull();
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Every cull shortcut still works afterwards (e.g. compare + popover shows compare legend)
    act(() => { fireEvent.keyDown(window, { key: 'c' }); });
    expect(document.querySelector('[data-cull-pane="challenger"]')).not.toBeNull();
    fireEvent.click(trigger);
    const compareLegend = document.querySelector('[data-cull-key-legend="true"]');
    expect(compareLegend?.textContent).toContain('Change the photo on the right');
    expect(compareLegend?.textContent).toContain('Next photo on the right');
    expect(compareLegend?.textContent).toContain('Space');
    expect(compareLegend?.textContent).toContain('Stop comparing');
    expect(compareLegend?.textContent).not.toContain('Cmd+Z');
    expect(compareLegend?.textContent).not.toMatch(/candidate/i);

    // Second Escape (after dismissing popover) closes CullMode
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(document.querySelector('[data-cull-key-legend]')).toBeNull();
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(useLibraryStore.getState().cullRequest).toBeNull();
  });

  it('formats Mac undo glyph (⌘Z) in the Keyboard shortcuts popover', async () => {
    vi.resetModules();
    const platformSpy = vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      const [{ CullMode: MacCullMode }, { useLibraryStore: macLibraryStore }] = await Promise.all([
        import('./CullMode'),
        import('@/state/libraryStore'),
      ]);
      const docs = [documentRef('first'), documentRef('second')];
      macLibraryStore.setState({
        projects: [{
          id: 'p1', name: 'Shoot', createdAt: 1, updatedAt: 1, documents: docs,
        }],
        cullRequest: { source: 'library', projectId: 'p1', initialIndex: 0, documentIds: docs.map((d) => d.id) },
      });
      render(<MacCullMode />);
      fireEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
      const legend = document.querySelector('[data-cull-key-legend="true"]');
      expect(legend).not.toBeNull();
      expect(legend?.textContent).toContain('⌘Z');
      expect(legend?.textContent).not.toContain('Cmd+Z');
      cleanup();
      macLibraryStore.setState({ cullRequest: null, projects: [] });
    } finally {
      platformSpy.mockRestore();
      vi.resetModules();
    }
  });

  it('yields ? to an open modal above Cull and to text inputs', () => {
    open(vi.fn(async () => changed()));
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('role', 'dialog');
    document.body.append(modal);

    const root = screen.getByRole('dialog', { name: 'Cull' });
    root.focus();
    expect(fireEvent.keyDown(root, { key: '?' })).toBe(true);
    expect(document.querySelector('[data-cull-key-legend]')).toBeNull();
    modal.remove();

    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    expect(fireEvent.keyDown(input, { key: '?' })).toBe(true);
    expect(document.querySelector('[data-cull-key-legend]')).toBeNull();
    input.remove();
  });

  it('keeps the header quiet with sr-only readout, quiet icon controls, and plain Close', () => {
    open(vi.fn(async () => changed()), vi.fn(async () => changed()), [
      { ...documentRef('first'), rating: 4, flag: 'pick' },
      documentRef('second'),
    ]);

    const readout = document.querySelector<HTMLElement>('[data-cull-readout="true"]');
    expect(readout?.className).toContain('sr-only');
    expect(readout?.textContent).toBe('4 stars · Pick');

    const close = screen.getByRole('button', { name: 'Close Cull' });
    expect(close.className).not.toContain('bg-input');
    expect(close.className).not.toContain('border-border');
    expect(close.textContent?.trim()).toBe('');

    const compare = screen.getByRole('button', { name: 'Compare' });
    expect(compare.getAttribute('aria-keyshortcuts')).toBe('C');
    expect(compare.getAttribute('aria-pressed')).toBe('false');
    expect(compare.className).not.toContain('bg-input');
    fireEvent.click(compare);
    expect(compare.getAttribute('aria-pressed')).toBe('true');

    const lockZoom = screen.getByRole('button', { name: 'Keep 100%' });
    expect(lockZoom.getAttribute('aria-keyshortcuts')).toBe('L');
    expect(lockZoom.getAttribute('aria-pressed')).toBe('false');
    expect(lockZoom.className).not.toContain('bg-input');
    fireEvent.click(lockZoom);
    expect(lockZoom.getAttribute('aria-pressed')).toBe('true');
  });

  it('links Close Cull to its tooltip via aria-describedby when no save has failed', async () => {
    const failSave = deferred<ProjectMutationResult>();
    open(vi.fn(() => failSave.promise));
    const user = userEvent.setup();
    const close = screen.getByRole('button', { name: 'Close Cull' });
    await user.hover(close);
    await waitFor(() => {
      expect(document.querySelector('[data-gimpshop-tooltip="true"]')).not.toBeNull();
    });
    const tooltipId = document.querySelector('[role="tooltip"]')?.id;
    expect(tooltipId).toBeTruthy();
    expect(close.getAttribute('aria-describedby')).toBe(tooltipId);
    // The key is the tooltip's chip, not parentheses in the sentence.
    expect(document.querySelector('[role="tooltip"] kbd[data-tooltip-shortcut]')?.textContent).toBe('Esc');
    expect(document.querySelector('[role="tooltip"]')?.textContent).not.toContain('(');

    // When a save fails, Close switches back to the blocked description.
    await user.unhover(close);
    fireEvent.keyDown(window, { key: '4' });
    await act(async () => failSave.reject(new Error('disk full')));
    expect(close.getAttribute('aria-describedby')).toBe('cull-close-blocked');
  });

  it('exposes data-state="open" on the Keyboard shortcuts trigger while the popover is open', async () => {
    open(vi.fn(async () => changed()));
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: 'Keyboard shortcuts' });
    await user.click(trigger);
    expect(document.querySelector('[data-cull-key-legend="true"]')).not.toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('data-state')).toBe('open');

    await user.keyboard('{Escape}');
    expect(document.querySelector('[data-cull-key-legend="true"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('data-state')).not.toBe('open');
  });

  it('keeps the Keyboard shortcuts tooltip quiet after dismissing the popover with ?', async () => {
    skippableClock();
    open(vi.fn(async () => changed()));
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: 'Keyboard shortcuts' });
    await user.click(trigger);
    expect(document.querySelector('[data-cull-key-legend="true"]')).not.toBeNull();
    await user.keyboard('?');
    expect(document.querySelector('[data-cull-key-legend="true"]')).toBeNull();
    await passTime(350);
    expect(document.querySelector('[data-gimpshop-tooltip="true"]')).toBeNull();
  });

  it('traps Tab and Shift+Tab across links and inputs while skipping hidden and inert subtrees', () => {
    open(vi.fn(async () => changed()));
    const root = screen.getByRole('dialog', { name: 'Cull' });

    const extraContainer = document.createElement('div');
    extraContainer.innerHTML = `
      <a id="cull-trap-link" href="#help">Help</a>
      <input id="cull-trap-input" type="text" />
      <div hidden><button id="cull-trap-hidden" type="button">Hidden</button></div>
      <div inert><input id="cull-trap-inert" type="text" /></div>
    `;
    root.append(extraContainer);

    const firstButton = root.querySelector<HTMLButtonElement>('button:not([disabled])')!;
    const lastInput = root.querySelector<HTMLInputElement>('#cull-trap-input')!;

    lastInput.focus();
    fireEvent.keyDown(lastInput, { key: 'Tab' });
    expect(document.activeElement).toBe(firstButton);

    fireEvent.keyDown(firstButton, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(lastInput);
  });

  it('announces singular star and unrated states in plain words', () => {
    open(vi.fn(async () => changed()), vi.fn(async () => changed()), [
      { ...documentRef('one-star'), rating: 1 },
      { ...documentRef('none'), flag: 'reject' },
    ]);
    const readout = () => document.querySelector<HTMLElement>('[data-cull-readout="true"]')?.textContent;
    expect(readout()).toBe('1 star');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(readout()).toBe('Unrated · Reject');
  });
});
