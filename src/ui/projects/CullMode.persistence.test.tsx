// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: vi.fn(async () => null) }));

import { CullMode } from './CullMode';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });

function documentRef(id: string): LibraryDocumentRef {
  return {
    id,
    title: id === 'first' ? 'First photo' : 'Second photo',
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
  useLibraryStore.setState(initialLibrary);
});

function open(setDocumentRating: ReturnType<typeof vi.fn>, setDocumentFlag = vi.fn(async () => undefined)) {
  useLibraryStore.setState({
    projects: [project([documentRef('first'), documentRef('second')])],
    cullRequest: { source: 'library', projectId: 'project', initialIndex: 0, documentIds: ['first', 'second'] },
    setDocumentFlag,
    setDocumentRating,
  });
  return render(<CullMode />);
}

function currentId(): string | null {
  return document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item') ?? null;
}

describe('CullMode persistence', () => {
  it('waits for a keyboard rating before advancing and cannot overtake a pending write', async () => {
    const first = deferred<void>();
    const setDocumentRating = vi.fn(() => first.promise);
    open(setDocumentRating);

    fireEvent.keyDown(window, { key: '3' });
    fireEvent.keyDown(window, { key: '4' });

    expect(setDocumentRating).toHaveBeenCalledTimes(1);
    expect(setDocumentRating).toHaveBeenCalledWith('project', 'first', 3);
    expect(currentId()).toBe('first');

    await act(async () => first.resolve());
    expect(currentId()).toBe('second');
  });

  it('keeps the exact photo selected after a rejected flag and retries its original value once', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const setDocumentFlag = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    open(vi.fn(async () => undefined), setDocumentFlag);

    fireEvent.keyDown(window, { key: 'p' });
    expect(currentId()).toBe('first');
    await act(async () => first.reject(new Error('offline')));

    expect(currentId()).toBe('first');
    expect(screen.getByRole('alert').textContent).toContain('First photo');
    expect(screen.getByRole('alert').textContent).toContain('flag');
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(setDocumentFlag).toHaveBeenLastCalledWith('project', 'first', 'pick');
    expect(setDocumentFlag).toHaveBeenCalledTimes(2);

    await act(async () => second.resolve());
    expect(currentId()).toBe('second');
  });

  it('does not auto-advance pointer actions', async () => {
    const setDocumentRating = vi.fn(async () => undefined);
    open(setDocumentRating);

    fireEvent.click(screen.getByRole('button', { name: 'Rate 4 stars' }));
    await waitFor(() => expect(setDocumentRating).toHaveBeenCalledWith('project', 'first', 4));
    expect(currentId()).toBe('first');
  });

  it('does not let a late write alter a newer selection', async () => {
    const pending = deferred<void>();
    const setDocumentRating = vi.fn(() => pending.promise);
    open(setDocumentRating);

    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(currentId()).toBe('second');
    await act(async () => pending.resolve());
    expect(currentId()).toBe('second');
  });

  it('does not publish a late failure after Escape closes and unmounts Cull', async () => {
    const later = deferred<void>();
    const setLaterRating = vi.fn(() => later.promise);
    const view = open(setLaterRating);
    fireEvent.keyDown(window, { key: '4' });
    await waitFor(() => expect(setLaterRating).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLibraryStore.getState().cullRequest).toBeNull();
    view.unmount();
    await act(async () => later.reject(new Error('offline')));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
