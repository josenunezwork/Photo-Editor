// @vitest-environment jsdom
/**
 * Behaviour and defect-exposing tests for CullMode marking, ratings, session Undo,
 * persistence recovery, close-now races, single/odd-title photos, and reload survival.
 */
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { readProjectGridView } from './projectGridViewState';

vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: vi.fn(async () => null) }));
const showToast = vi.fn();
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => ({ showToast }) }));

import { CullMode } from './CullMode';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });

function makeDoc(id: string, title = `Photo ${id}`, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id,
    title,
    width: 1200,
    height: 900,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'placeholder', reason: 'remote-pending' },
    addedAt: 1,
    ...extra,
  };
}

function makeProject(id: string, documents: LibraryDocumentRef[]): LibraryProject {
  return { id, name: 'Cull Project', createdAt: 1, updatedAt: 1, documents };
}

function currentId(): string | null {
  return document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item') ?? null;
}

const initialLibrary = useLibraryStore.getState();

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  showToast.mockClear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useLibraryStore.setState(initialLibrary);
  localStorage.clear();
});

describe('CullMode real defects exposed by behaviour tests', () => {
  it(
    'DEFECT (CullMode.tsx:644-656): Close Now while an in-flight mark has a queued Cmd+Z Undo behind it must not drop the Undo and leave the undone mark saved',
    async () => {
      const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta')];
      const proj = await saveProject(makeProject('proj-close-now-undo', docs));
      const realFlag = useLibraryStore.getState().setDocumentFlag;
      let releaseFlag = null as (() => void) | null;
      let flagFinished = false;
      const flagGate = new Promise<void>((resolve) => { releaseFlag = resolve; });

      useLibraryStore.setState({
        hydrated: true,
        projects: [proj],
        cullRequest: { source: 'library', projectId: 'proj-close-now-undo', initialIndex: 0, documentIds: ['a', 'b'] },
        setDocumentFlag: async (pid, refId, flag) => {
          if (refId === 'a') await flagGate;
          try {
            return await realFlag(pid, refId, flag);
          } finally {
            if (refId === 'a') flagFinished = true;
          }
        },
      });
      render(<CullMode />);

      try {
        // Reject Alpha (starts saving in flight), then immediately Undo with Cmd+Z (queues undo behind the in-flight write).
        fireEvent.keyDown(window, { key: 'x' });
        expect(currentId()).toBe('b');
        fireEvent.keyDown(window, { key: 'z', metaKey: true });
        expect(currentId()).toBe('a');

        // Press Escape (shows closing banner) and click Close Now.
        fireEvent.keyDown(window, { key: 'Escape' });
        const closeNowBtn = document.querySelector<HTMLButtonElement>('[data-cull-close-now="true"]');
        expect(closeNowBtn).not.toBeNull();
        fireEvent.click(closeNowBtn!);
        expect(useLibraryStore.getState().cullRequest).toBeNull();

        // Release the in-flight reject write and wait deterministically for the write queue to finish draining.
        await act(async () => { releaseFlag?.(); });
        await waitFor(() => {
          expect(flagFinished).toBe(true);
          const unload = new Event('beforeunload', { cancelable: true });
          window.dispatchEvent(unload);
          expect(unload.defaultPrevented).toBe(false);
        });
      } finally {
        releaseFlag?.();
      }

      // Because the person pressed Cmd+Z before closing, Alpha must NOT remain rejected in storage after reload.
      const stored = (await loadProjectStrict('proj-close-now-undo'))!;
      expect(stored.documents[0]?.flag).toBeUndefined();
    },
  );

  it(
    'DEFECT (CullMode.tsx:863-887,1134-1155): clicking Retry on a failed in-flight mark that was undone with Cmd+Z must not save the mark and immediately revert it with the stale queued Undo',
    async () => {
      const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta')];
      const proj = await saveProject(makeProject('proj-retry-undone', docs));
      const realFlag = useLibraryStore.getState().setDocumentFlag;
      let failFirst = null as ((err: Error) => void) | null;
      let attempts = 0;
      let retryFinished = false;

      useLibraryStore.setState({
        hydrated: true,
        projects: [proj],
        cullRequest: { source: 'library', projectId: 'proj-retry-undone', initialIndex: 0, documentIds: ['a', 'b'] },
        setDocumentFlag: async (pid, refId, flag) => {
          attempts += 1;
          if (attempts === 1) {
            await new Promise<void>((_resolve, reject) => { failFirst = reject; });
          }
          try {
            return await realFlag(pid, refId, flag);
          } finally {
            if (attempts >= 2) retryFinished = true;
          }
        },
      });
      render(<CullMode />);

      try {
        // Pick Alpha (in-flight), press Cmd+Z while in-flight (queues undo), then fail the first write.
        fireEvent.keyDown(window, { key: 'p' });
        fireEvent.keyDown(window, { key: 'z', metaKey: true });
        await waitFor(() => expect(failFirst).not.toBeNull());
        await act(async () => { failFirst?.(new Error('transient disk error')); });
        await waitFor(() => {
          const hasError = document.querySelector('[data-cull-persistence-error]') !== null;
          const unload = new Event('beforeunload', { cancelable: true });
          window.dispatchEvent(unload);
          expect(hasError || !unload.defaultPrevented).toBe(true);
        });

        // If Cull offers Retry for Alpha and the user clicks Retry, Alpha should end up saved as 'pick' (not saved then silently undone by the stale queued undo).
        const retryBtn = document.querySelector<HTMLButtonElement>('button[aria-label*="Retry"]');
        if (retryBtn) {
          fireEvent.click(retryBtn);
          await waitFor(() => {
            expect(retryFinished).toBe(true);
            const unload = new Event('beforeunload', { cancelable: true });
            window.dispatchEvent(unload);
            expect(unload.defaultPrevented).toBe(false);
          });
          const stored = (await loadProjectStrict('proj-retry-undone'))!;
          expect(stored.documents[0]?.flag).toBe('pick');
        } else {
          // Or better: an already-undone failed mark should not even interrupt with a failure bar.
          expect(document.querySelector('[data-cull-persistence-error]')).toBeNull();
        }
      } finally {
        failFirst?.(new Error('cleanup'));
      }
    },
  );

  it(
    'DEFECT (CullMode.tsx:1031-1061,1084-1129): pressing Cmd+Z while a no-op mark is queued behind a slow write must skip the no-op and undo the previous real mark',
    async () => {
      // Alpha is unflagged; Beta is ALREADY flagged pick from before this Cull session.
      const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta', { flag: 'pick' }), makeDoc('c', 'Gamma')];
      const proj = await saveProject(makeProject('proj-noop-undo-race', docs));
      const realFlag = useLibraryStore.getState().setDocumentFlag;
      let releaseAlpha = null as (() => void) | null;
      const alphaGate = new Promise<void>((resolve) => { releaseAlpha = resolve; });

      useLibraryStore.setState({
        hydrated: true,
        projects: [proj],
        cullRequest: { source: 'library', projectId: 'proj-noop-undo-race', initialIndex: 0, documentIds: ['a', 'b', 'c'] },
        setDocumentFlag: async (pid, refId, flag) => {
          if (refId === 'a') await alphaGate;
          return realFlag(pid, refId, flag);
        },
      });
      render(<CullMode />);

      try {
        // Pick Alpha (real change, in-flight) -> advances to Beta.
        // Press P on Beta (no-op: Beta is already Pick) -> advances to Gamma.
        fireEvent.keyDown(window, { key: 'p' });
        fireEvent.keyDown(window, { key: 'p' });
        expect(currentId()).toBe('c');

        // Press Cmd+Z before Alpha's write settles: must undo Alpha's real pick (not waste Cmd+Z on Beta's no-op).
        fireEvent.keyDown(window, { key: 'z', metaKey: true });
        expect(currentId()).toBe('a');

        await act(async () => { releaseAlpha?.(); });
        await waitFor(async () => {
          const stored = (await loadProjectStrict('proj-noop-undo-race'))!;
          expect(stored.documents[0]?.flag).toBeUndefined();
          expect(stored.documents[1]?.flag).toBe('pick');
        });
      } finally {
        releaseAlpha?.();
      }
    },
  );

});

describe('CullMode edge cases: single photo, odd titles, compare pinning, and reload survival', () => {
  it('handles a 1-photo project through rating, End-of-Cull, ArrowLeft re-entry, Compare refusal, and reload persistence', async () => {
    const oddTitle = 'Café "1/2" <Pro> [★] — 日本語 & 100% \\ #1.JPG';
    const proj = await saveProject(makeProject('proj-one', [makeDoc('only', oddTitle)]));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-one', initialIndex: 0, documentIds: ['only'], rememberPosition: true },
    });
    render(<CullMode />);

    expect(currentId()).toBe('only');
    expect(document.querySelector('[data-cull-counter]')?.textContent).toBe('1 of 1');
    expect(document.querySelector('[data-cull-photo-title]')?.textContent).toBe(oddTitle);

    // Compare (C) with only 1 photo stays in single view and does not crash.
    fireEvent.keyDown(window, { key: 'c' });
    expect(document.querySelector('[data-cull-pane="challenger"]')).toBeNull();

    // Navigating past start/end on a 1-photo set is a safe no-op.
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: ' ' });
    expect(currentId()).toBe('only');

    // Rating the only photo enters End-of-Cull; ArrowLeft exits End-of-Cull and stays on the photo.
    await act(async () => { fireEvent.keyDown(window, { key: '5' }); });
    expect(document.querySelector('[data-cull-complete]')).not.toBeNull();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(document.querySelector('[data-cull-complete]')).toBeNull();
    expect(currentId()).toBe('only');

    // Flag as pick, close, clear in-memory store (simulating full page reload), and re-hydrate from IndexedDB.
    await act(async () => { fireEvent.keyDown(window, { key: 'p' }); });
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-one'))!;
      expect(stored.documents[0]?.rating).toBe(5);
      expect(stored.documents[0]?.flag).toBe('pick');
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(useLibraryStore.getState().cullRequest).toBeNull());
    expect(readProjectGridView('proj-one').cullPhotoId).toBe('only');

    useLibraryStore.setState({ hydrated: false, projects: [] });
    await useLibraryStore.getState().hydrateLibrary();
    const reloaded = useLibraryStore.getState().projects.find((p) => p.id === 'proj-one')!;
    expect(reloaded.documents[0]?.title).toBe(oddTitle);
    expect(reloaded.documents[0]?.rating).toBe(5);
    expect(reloaded.documents[0]?.flag).toBe('pick');
  });

  it('skips reference when stepping candidates in Compare mode, pins challenger as reference, and exits cleanly when a compared photo is removed', async () => {
    const docs = [makeDoc('a', 'A'), makeDoc('b', 'B'), makeDoc('c', 'C')];
    const proj = await saveProject(makeProject('proj-cmp', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-cmp', initialIndex: 1, documentIds: ['a', 'b', 'c'] },
    });
    render(<CullMode />);
    expect(currentId()).toBe('b');

    // Enter Compare on B (middle photo): reference = B, challenger = C.
    fireEvent.keyDown(window, { key: 'c' });
    expect(document.querySelector('[data-cull-pane="reference"]')?.getAttribute('data-cull-pane-document')).toBe('b');
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('c');

    // ArrowLeft skips reference B and lands challenger on A.
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('a');

    // Another ArrowLeft at the start boundary stays on A.
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('a');

    // Pin challenger A as reference swaps them: reference = A, challenger = B.
    const pinBtn = document.querySelector<HTMLButtonElement>('button[type="button"]:has(svg.lucide-pin)')
      ?? [...document.querySelectorAll<HTMLButtonElement>('button')].find((btn) => btn.textContent?.includes('Pin This One'));
    expect(pinBtn).toBeTruthy();
    fireEvent.click(pinBtn!);
    expect(document.querySelector('[data-cull-pane="reference"]')?.getAttribute('data-cull-pane-document')).toBe('a');
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('b');

    // Removing the challenger B while in Compare drops out of Compare cleanly onto surviving photo A.
    await act(async () => {
      useLibraryStore.setState({ projects: [makeProject('proj-cmp', [docs[0]!, docs[2]!])] });
    });
    expect(document.querySelector('[data-cull-pane="challenger"]')).toBeNull();
    expect(currentId()).toBe('a');
  });

  it('marks one photo for a key held too long, and leaves Space to move on after a mouse click on Reject', async () => {
    const docs = ['a', 'b', 'c', 'd'].map((id) => makeDoc(id));
    const proj = await saveProject(makeProject('proj-slips', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-slips', initialIndex: 0, documentIds: docs.map(({ id }) => id) },
    });
    render(<CullMode />);

    fireEvent.keyDown(window, { key: 'x' });
    fireEvent.keyDown(window, { key: 'x', repeat: true });
    fireEvent.keyDown(window, { key: '3', repeat: true });
    expect(currentId()).toBe('b');

    const reject = document.querySelector<HTMLButtonElement>('[data-cull-flag-reject="true"]')!;
    if (fireEvent.mouseDown(reject)) reject.focus(); // as a browser does
    fireEvent.click(reject);
    expect(currentId()).toBe('c');
    expect(document.activeElement).not.toBe(reject);
    fireEvent.keyDown(document.activeElement!, { key: ' ' });
    expect(currentId()).toBe('d');

    await waitFor(async () => {
      expect((await loadProjectStrict('proj-slips'))!.documents.map(({ flag }) => flag)).toEqual(['reject', 'reject', undefined, undefined]);
    });
  });
});
