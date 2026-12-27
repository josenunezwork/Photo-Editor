// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { registerShopReadyPort, requestShopReady, type ShopReadyPort } from '@/lib/shell/shopReadyState';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestProjectChange, recordedWrite, retireProjectChange } from '@/state/projectUndoStack';
import { NEXT_STEPS_STRIP_PORTAL_ID } from '@/ui/canvas/overlay/canvasCornerSeats';
import { ShopReadyCard } from '@/ui/canvas/shop-ready-lazy/ShopReadyCard';
import { isInProjectGoThrough } from '@/ui/automation/agentRun/creative/partner/host/projectGoThroughSteps';
import { clearProjectGoThrough, rememberProjectGoThrough } from '@/ui/projects/projectGoThrough';

import { ProjectSelectBar } from '@/ui/projects/home-lazy/ProjectsHomeControls';
import { ProjectShopReadyLine } from '@/ui/projects/ProjectShopReadyLine';
import { ProjectShopReadyDialog, splitShopReadyPhotos } from './ProjectShopReadyDialog';
import { PROJECT_SHOP_READY_COPY as COPY } from './projectShopReadyCopy';
import {
  activeProjectShopReadyId,
  dismissProjectShopReady,
  ensureShopReadyUndoStep,
  readProjectShopReady,
  SHOP_READY_RUNNING_REFUSAL,
  shopReadyEndedSummary,
  stopProjectShopReady,
  subscribeProjectShopReady,
} from './shopReadyRunState';
import { beginProjectShopReady } from './startProjectShopReady';

const runMock = vi.hoisted(() => ({ runProjectShopReady: vi.fn(), makeShopReady: vi.fn() }));
vi.mock('./projectShopReadyRun', () => ({ runProjectShopReady: runMock.runProjectShopReady }));
vi.mock('@/ui/canvas/shop-ready-lazy/shopReadyRun', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/shop-ready-lazy/shopReadyRun')>()),
  makeShopReady: runMock.makeShopReady,
}));

function photoRef(id: string, kind: 'snapshot' | 'handle', layerCount: number): LibraryDocumentRef {
  return {
    id,
    title: id,
    width: 1200,
    height: 1200,
    layerCount,
    thumbnail: null,
    addedAt: 1,
    revisionAtAdd: 0,
    source: kind === 'snapshot'
      ? { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' }
      : { kind: 'handle', handle: { kind: 'file', name: `${id}.jpg` } as FileSystemFileHandle },
  };
}

function makeProject(documents: LibraryDocumentRef[]): LibraryProject {
  return { id: 'proj', name: 'Shop', createdAt: 10, updatedAt: 10, documents };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearProjectGoThrough();
});

afterEach(() => {
  cleanup();
  clearProjectGoThrough();
  for (const id of ['proj', 'proj-a', 'proj-b']) {
    stopProjectShopReady(id);
    dismissProjectShopReady(id);
  }
  document.getElementById(NEXT_STEPS_STRIP_PORTAL_ID)?.remove();
});

describe('splitShopReadyPhotos', () => {
  it('leaves out only snapshots with more than one layer, for both the whole project and a selection', () => {
    const edited = photoRef('edited', 'snapshot', 3);
    const singleSnap = photoRef('single-snap', 'snapshot', 1);
    const linked = photoRef('linked', 'handle', 1);
    const linkedMulti = photoRef('linked-multi', 'handle', 3);
    const docs = [edited, singleSnap, linked, linkedMulti];

    const all = splitShopReadyPhotos(docs, []);
    expect(all.alreadyEdited.map((r) => r.id)).toEqual(['edited']);
    expect(all.todo.map((r) => r.id)).toEqual(['single-snap', 'linked', 'linked-multi']);

    const selected = splitShopReadyPhotos(docs, ['edited', 'linked']);
    expect(selected.alreadyEdited.map((r) => r.id)).toEqual(['edited']);
    expect(selected.todo.map((r) => r.id)).toEqual(['linked']);
  });
});

describe('ProjectShopReadyDialog', () => {
  it('shows the all-edited message immediately without starting a run when nothing is left to do', () => {
    vi.useFakeTimers();
    try {
      const project = makeProject([photoRef('a', 'snapshot', 3), photoRef('b', 'snapshot', 2)]);
      rememberProjectGoThrough(project, [project.documents[0]!]);

      render(<ProjectShopReadyDialog project={project} refIds={[]} onClose={vi.fn()} onGoThrough={vi.fn()} />);

      expect(screen.getByRole('status').textContent).toBe(COPY.allAlreadyEdited);
      expect(screen.getByRole('button', { name: COPY.done })).toBeTruthy();
      expect(screen.queryByRole('button', { name: COPY.cancel })).toBeNull();
      expect(isInProjectGoThrough(project, 'a')).toBe(false);

      act(() => { vi.runAllTimers(); });
      expect(runMock.runProjectShopReady).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips edited photos, shows the quiet line, and makes held rows and Go Through clickable once done', async () => {
    const edited = photoRef('edited', 'snapshot', 3);
    const heldA = photoRef('held-a', 'handle', 1);
    const heldB = photoRef('held-b', 'handle', 1);
    const project = makeProject([edited, heldA, heldB]);
    const onGoThrough = vi.fn();

    runMock.runProjectShopReady.mockImplementation(async (_proj, refs, _signal, show) => {
      expect(refs.map((r: LibraryDocumentRef) => r.id)).toEqual(['held-a', 'held-b']);
      show({
        finished: 2,
        made: [],
        held: [
          { id: 'held-a', title: 'held-a', before: null, reason: COPY.doubt({ kind: 'unsure' }) },
          { id: 'held-b', title: 'held-b', before: null, reason: COPY.doubt({ kind: 'several' }) },
        ],
      });
      return { change: null, stopped: null };
    });

    render(<ProjectShopReadyDialog project={project} refIds={[]} onClose={vi.fn()} onGoThrough={onGoThrough} />);

    const goBtn = await screen.findByRole('button', { name: COPY.goThrough(2) });
    expect(screen.getByText(COPY.alreadyEdited(1))).toBeTruthy();
    expect(goBtn.className).toContain('bg-action');
    expect(screen.getByRole('button', { name: COPY.done }).className).not.toContain('bg-action');

    fireEvent.click(goBtn);
    expect(onGoThrough).toHaveBeenCalledWith(heldA, [heldA, heldB]);

    fireEvent.click(screen.getByRole('button', { name: /held-b/ }));
    expect(onGoThrough).toHaveBeenLastCalledWith(heldB, [heldA, heldB]);
  });

  it('disables go-through buttons while opening and re-enables them when opening fails', async () => {
    const heldA = photoRef('held-a', 'handle', 1);
    const project = makeProject([heldA]);
    let resolveOpen!: (opened: boolean) => void;
    const onGoThrough = vi.fn(() => new Promise<boolean>((resolve) => { resolveOpen = resolve; }));

    runMock.runProjectShopReady.mockImplementation(async (_proj, _refs, _signal, show) => {
      show({ finished: 1, made: [], held: [{ id: 'held-a', title: 'held-a', before: null, reason: COPY.doubt({ kind: 'unsure' }) }] });
      return { change: null, stopped: null };
    });

    render(<ProjectShopReadyDialog project={project} refIds={[]} onClose={vi.fn()} onGoThrough={onGoThrough} />);
    const goBtn = await screen.findByRole('button', { name: COPY.goThrough(1) }) as HTMLButtonElement;
    fireEvent.click(goBtn);
    expect(goBtn.disabled).toBe(true);
    fireEvent.click(goBtn);
    expect(onGoThrough).toHaveBeenCalledTimes(1);

    await act(async () => { resolveOpen(false); });
    expect(goBtn.disabled).toBe(false);
  });

  it('keeps running on Keep Working and reattaches when reopened without starting a second run', async () => {
    const project = makeProject([photoRef('p1', 'handle', 1), photoRef('p2', 'handle', 1)]);
    let resolveRun!: (value: { change: null; stopped: null }) => void;
    runMock.runProjectShopReady.mockImplementation((_proj, _refs, _signal, show) => new Promise((resolve) => {
      show({ finished: 1, made: [{ id: 'p1', title: 'p1', before: null, after: 'thumb', notes: [] }], held: [] });
      resolveRun = resolve;
    }));

    const onClose = vi.fn();
    const first = render(<ProjectShopReadyDialog project={project} refIds={[]} onClose={onClose} />);
    await waitFor(() => expect(runMock.runProjectShopReady).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: COPY.keepWorking }));
    expect(onClose).toHaveBeenCalledTimes(1);
    first.unmount();

    // Still running behind the closed window.
    expect(readProjectShopReady(project.id)?.outcome).toBeNull();
    expect(readProjectShopReady(project.id)?.progress.finished).toBe(1);

    // Reopening shows the live run and never starts a second one.
    render(<ProjectShopReadyDialog project={project} refIds={[]} startNew={false} onClose={vi.fn()} />);
    expect(runMock.runProjectShopReady).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: COPY.cancel })).toBeTruthy();

    await act(async () => { resolveRun({ change: null, stopped: null }); });
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.done })).toBeTruthy());
  });

  it('shows live renamed photo titles and skips removed photos in Go Through', async () => {
    const heldA = photoRef('held-a', 'handle', 1);
    const heldB = photoRef('held-b', 'handle', 1);
    const project = makeProject([heldA, heldB]);
    const onGoThrough = vi.fn();

    runMock.runProjectShopReady.mockImplementation(async (_proj, _refs, _signal, show) => {
      show({
        finished: 2,
        made: [],
        held: [
          { id: 'held-a', title: 'held-a', before: null, reason: COPY.doubt({ kind: 'unsure' }) },
          { id: 'held-b', title: 'held-b', before: null, reason: COPY.doubt({ kind: 'several' }) },
        ],
      });
      return { change: null, stopped: null };
    });

    const renamedA = { ...heldA, title: 'Stoneware Vase' };
    const { rerender } = render(<ProjectShopReadyDialog project={project} refIds={[]} onClose={vi.fn()} onGoThrough={onGoThrough} />);
    await screen.findByRole('button', { name: COPY.goThrough(2) });

    // Photo A renamed and Photo B removed from project while the result is open/reopened.
    rerender(<ProjectShopReadyDialog project={makeProject([renamedA])} refIds={[]} onClose={vi.fn()} onGoThrough={onGoThrough} />);
    expect(screen.getByText('Stoneware Vase')).toBeTruthy();
    const goBtn = screen.getByRole('button', { name: COPY.goThrough(1) });
    fireEvent.click(goBtn);
    expect(onGoThrough).toHaveBeenCalledWith(renamedA, [renamedA]);
    expect(screen.queryByRole('button', { name: /held-b/ })).toBeNull();
  });

  it('does not flash a prior finished run before starting a new run', async () => {
    const project = makeProject([photoRef('p1', 'handle', 1)]);
    const finished = vi.fn(async (_proj, _refs, _signal, show) => {
      show({ finished: 1, made: [{ id: 'p1', title: 'p1', before: null, after: 'old-thumb', notes: [] }], held: [] });
      return { change: null, stopped: null };
    });
    expect(beginProjectShopReady(project, project.documents, { runner: finished })).toBe(true);
    await waitFor(() => expect(readProjectShopReady(project.id)?.outcome).not.toBeNull());

    let resolveNext!: (value: { change: null; stopped: null }) => void;
    runMock.runProjectShopReady.mockImplementation(() => new Promise((resolve) => { resolveNext = resolve; }));

    const seenStates: string[] = [];
    const observer = new MutationObserver(() => {
      const state = document.querySelector('[data-project-shop-ready]')?.getAttribute('data-project-shop-ready');
      if (state) seenStates.push(state);
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-project-shop-ready'] });
    try {
      render(<ProjectShopReadyDialog project={project} refIds={[]} startNew onClose={vi.fn()} />);
      expect(document.querySelector('[data-project-shop-ready]')?.getAttribute('data-project-shop-ready')).toBe('running');
      expect(seenStates).not.toContain('done');
      expect(screen.queryByRole('button', { name: COPY.done })).toBeNull();
      await waitFor(() => expect(runMock.runProjectShopReady).toHaveBeenCalledTimes(1));
    } finally {
      observer.disconnect();
      await act(async () => { resolveNext?.({ change: null, stopped: null }); });
    }
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.done })).toBeTruthy());
  });
});

describe('shopReadyRunState', () => {
  it('allows only one active run at a time, stops cleanly, and notifies once when ending away from the project', async () => {
    const projA = { ...makeProject([photoRef('a1', 'handle', 1), photoRef('a2', 'handle', 1)]), id: 'proj-a' };
    const projB = { ...makeProject([photoRef('b1', 'handle', 1)]), id: 'proj-b' };

    let resolveA!: (value: { change: null; stopped: string | null }) => void;
    let signalA!: AbortSignal;
    const runnerA = vi.fn((_proj, _refs, signal, show) => new Promise<{ change: null; stopped: string | null }>((resolve) => {
      signalA = signal;
      show({
        finished: 2,
        made: [{ id: 'a1', title: 'a1', before: null, after: 'a1-after', notes: [] }],
        held: [{ id: 'a2', title: 'a2', before: null, after: undefined as never, reason: 'No product was found.' }],
      });
      resolveA = resolve;
    }));

    const events = vi.fn();
    const unsubscribe = subscribeProjectShopReady(events);
    const notifyA = vi.fn();
    try {
      // Begin once succeeds; second begin on same project or another project returns false.
      expect(beginProjectShopReady(projA, projA.documents, { notify: notifyA, runner: runnerA })).toBe(true);
      expect(beginProjectShopReady(projA, projA.documents, { notify: notifyA, runner: runnerA })).toBe(false);
      expect(beginProjectShopReady(projB, projB.documents, { runner: runnerA })).toBe(false);
      expect(activeProjectShopReadyId()).toBe('proj-a');

      // Stop aborts and clears the run, notifying if not all photos could be put back.
      stopProjectShopReady('proj-a');
      expect(readProjectShopReady('proj-a')?.stopping).toBe(true);
      expect(signalA.aborted).toBe(true);
      resolveA({ change: null, stopped: COPY.notAllBack(1) });
      await waitFor(() => expect(readProjectShopReady('proj-a')).toBeNull());
      expect(notifyA).toHaveBeenCalledWith(COPY.notAllBack(1), 'error');
      expect(activeProjectShopReadyId()).toBeNull();

      // End while nobody listens (user elsewhere in the app): result waits in state and one toast fires.
      useEditorStore.setState({ hubOpen: false });
      useLibraryStore.setState({ hubSection: 'start', hubProjectId: null });
      const notifyAway = vi.fn();
      let resolveAway!: (value: { change: null; stopped: null }) => void;
      const runnerAway = vi.fn((_proj, _refs, _signal, show) => new Promise<{ change: null; stopped: null }>((resolve) => {
        show({
          finished: 2,
          made: [{ id: 'a1', title: 'a1', before: null, after: 'a1-after', notes: [] }],
          held: [{ id: 'a2', title: 'a2', before: null, reason: 'No product was found.' }],
        });
        resolveAway = resolve;
      }));

      unsubscribe();
      expect(beginProjectShopReady(projA, projA.documents, { notify: notifyAway, runner: runnerAway })).toBe(true);
      resolveAway({ change: null, stopped: null });
      await waitFor(() => expect(readProjectShopReady('proj-a')?.outcome).toEqual({ change: null, stopped: null }));
      expect(notifyAway).toHaveBeenCalledTimes(1);
      expect(notifyAway).toHaveBeenCalledWith(shopReadyEndedSummary(1, 1, null), 'success');
      expect(shopReadyEndedSummary(11, 19, null)).toBe('11 made shop-ready, 19 left as they were');

      // Dismiss clears the finished run.
      dismissProjectShopReady('proj-a');
      expect(readProjectShopReady('proj-a')).toBeNull();
      expect(events).toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('preserves Undo order after editor return, clears finished run on Cmd+Z retire, reports early-stop errors, and purges on archive', async () => {
    const projA = { ...makeProject([photoRef('a1', 'handle', 1), photoRef('a2', 'handle', 1)]), id: 'proj-a' };
    clearProjectChanges(projA.id);
    const shopChange: ProjectChange = { projectId: projA.id, createdAt: projA.createdAt, field: 'photos', changes: [{ id: 'a1', before: null, after: null }] };
    const ratingChange: ProjectChange = { projectId: projA.id, createdAt: projA.createdAt, field: 'rating', changes: [{ id: 'a1', before: 0, after: 4 }] };

    // Editor return keeps projectUndoStack intact: first return marks seen, and a later return must not push shopChange over ratingChange.
    await recordedWrite(projA.id, () => Promise.resolve(), () => shopChange);
    ensureShopReadyUndoStep(projA.id, shopChange);
    await recordedWrite(projA.id, () => Promise.resolve(), () => ratingChange);
    ensureShopReadyUndoStep(projA.id, shopChange);
    expect(newestProjectChange(projA.id, projA.createdAt)).toBe(ratingChange);

    // Start return clears projectUndoStack: ensureShopReadyUndoStep restores a fresh step once when the stack is empty.
    clearProjectChanges(projA.id);
    const startChange: ProjectChange = { projectId: projA.id, createdAt: projA.createdAt, field: 'photos', changes: [{ id: 'a1', before: null, after: null }] };
    ensureShopReadyUndoStep(projA.id, startChange);
    await waitFor(() => expect(newestProjectChange(projA.id, projA.createdAt)).toBe(startChange));

    // Retiring the change via Cmd+Z dismisses the finished run immediately.
    useEditorStore.setState({ hubOpen: false });
    useLibraryStore.setState({ hubSection: 'start', hubProjectId: null });
    const notifyErr = vi.fn();
    const runnerErr = vi.fn(async (_proj, _refs, _signal, show) => {
      show({ finished: 1, made: [{ id: 'a1', title: 'a1', before: null, after: 'a1-after', notes: [] }], held: [] });
      return { change: startChange, stopped: 'Storage is full.' };
    });
    expect(beginProjectShopReady(projA, projA.documents, { notify: notifyErr, runner: runnerErr })).toBe(true);
    await waitFor(() => expect(readProjectShopReady(projA.id)?.outcome).toEqual({ change: startChange, stopped: 'Storage is full.' }));
    // Early-stop error is kept in the summary and notified with error tone even when some photos were made.
    expect(shopReadyEndedSummary(1, 0, 'Storage is full.')).toBe('1 photo made shop-ready · Storage is full.');
    expect(notifyErr).toHaveBeenCalledWith('1 photo made shop-ready · Storage is full.', 'error');

    retireProjectChange(startChange);
    expect(readProjectShopReady(projA.id)).toBeNull();

    // Archiving a project purges its finished run from memory.
    useLibraryStore.setState({ projects: [projA] });
    const runnerPlain = vi.fn(async () => ({ change: null, stopped: null }));
    expect(beginProjectShopReady(projA, projA.documents, { runner: runnerPlain })).toBe(true);
    await waitFor(() => expect(readProjectShopReady(projA.id)?.outcome).not.toBeNull());
    useLibraryStore.setState({ projects: [{ ...projA, archivedAt: 999 }] });
    expect(readProjectShopReady(projA.id)).toBeNull();
  });

  it('stops a run still going when its project is deleted, and not when it only changed', async () => {
    const projA = { ...makeProject([photoRef('a1', 'handle', 1)]), id: 'proj-a' };
    useLibraryStore.setState({ projects: [projA] });
    let signalSeen!: AbortSignal;
    const runner = vi.fn((_proj, _refs, signal: AbortSignal) => new Promise<{ change: null; stopped: null }>((resolve) => {
      signalSeen = signal;
      signal.addEventListener('abort', () => resolve({ change: null, stopped: null }));
    }));
    expect(beginProjectShopReady(projA, projA.documents, { runner })).toBe(true);
    useLibraryStore.setState({ projects: [{ ...projA, updatedAt: 11 }] });
    expect(signalSeen.aborted).toBe(false);
    useLibraryStore.setState({ projects: [{ ...projA, deletedAt: 12 }] });
    expect(signalSeen.aborted).toBe(true);
    await waitFor(() => expect(readProjectShopReady(projA.id)).toBeNull());
  });

  it('restores keyboard focus to the project page when closing the finished line', async () => {
    const projA = { ...makeProject([photoRef('a1', 'handle', 1)]), id: 'proj-a' };
    const runnerPlain = vi.fn(async () => ({ change: null, stopped: null }));
    expect(beginProjectShopReady(projA, projA.documents, { runner: runnerPlain })).toBe(true);
    await waitFor(() => expect(readProjectShopReady(projA.id)?.outcome).not.toBeNull());

    render(
      <div data-project-detail="true">
        <ProjectShopReadyLine projectId={projA.id} onShow={vi.fn()} />
        <button data-project-photo-target="a1" tabIndex={0} type="button">a1</button>
      </div>,
    );
    const closeBtn = screen.getByRole('button', { name: 'Close' });
    closeBtn.focus();
    expect(document.activeElement).toBe(closeBtn);

    fireEvent.click(closeBtn);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Close' })).toBeNull());
    expect(document.activeElement?.getAttribute('data-project-photo-target')).toBe('a1');
  });

  it('reports Make Shop-Ready refusal in multi-select Archive instead of the photo-import message', async () => {
    const projA = { ...makeProject([photoRef('a1', 'handle', 1)]), id: 'proj-a' };
    let resolveRun!: (value: { change: null; stopped: null }) => void;
    const runner = vi.fn(() => new Promise<{ change: null; stopped: null }>((resolve) => { resolveRun = resolve; }));
    expect(beginProjectShopReady(projA, projA.documents, { runner })).toBe(true);
    const showToast = vi.fn();
    const onSelected = vi.fn();
    try {
      render(
        <ProjectSelectBar
          actions={{ showToast } as never}
          isBusy={() => false}
          onDone={vi.fn()}
          onSelected={onSelected}
          selected={new Set([projA.id])}
          shownIds={[projA.id]}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
      await waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
      expect(showToast.mock.calls[0]?.[0]).toBe(SHOP_READY_RUNNING_REFUSAL);
      expect(showToast.mock.calls[0]?.[1]).toBe('info');
    } finally {
      await act(async () => { resolveRun({ change: null, stopped: null }); });
    }
  });
});

describe('ShopReadyCard port readiness', () => {
  it('waits for registerShopReadyPort instead of dropping a request made before the canvas mounts', async () => {
    const portal = document.createElement('div');
    portal.id = NEXT_STEPS_STRIP_PORTAL_ID;
    document.body.appendChild(portal);
    useEditorStore.setState({ document: createBlankDocument(800, 600, 'Photo'), hubOpen: false });
    runMock.makeShopReady.mockResolvedValue(null);

    act(() => { requestShopReady(); });
    render(<ShopReadyCard />);
    expect(runMock.makeShopReady).not.toHaveBeenCalled();

    const unregister = registerShopReadyPort({
      editIsActive: () => false,
      find: async () => null,
      markDirty: vi.fn(),
      mend: async () => undefined,
      notify: vi.fn(),
      renderer: () => null,
    } satisfies ShopReadyPort);
    try {
      await waitFor(() => expect(runMock.makeShopReady).toHaveBeenCalledTimes(1));
    } finally {
      unregister();
    }
  });

  it('re-shows an existing per-document session after visiting another photo without re-running makeShopReady', async () => {
    const portal = document.createElement('div');
    portal.id = NEXT_STEPS_STRIP_PORTAL_ID;
    document.body.appendChild(portal);
    const docA = createBlankDocument(800, 600, 'Photo A');
    const docB = createBlankDocument(800, 600, 'Photo B');
    const cmdA = { name: 'Make Shop-Ready' } as never;
    const cmdB = { name: 'Make Shop-Ready' } as never;
    const baseSession = {
      under: null,
      facts: { layerId: docA.layers[0]!.id, turn: 0, cutout: null },
      switches: { straighten: false, background: false, shadow: true, light: true, square: false },
      shadowFits: true,
      found: null,
      doubt: { kind: 'unsure' as const },
      concern: null,
      mend: null,
    };

    const unregister = registerShopReadyPort({
      editIsActive: () => false,
      find: async () => null,
      markDirty: vi.fn(),
      mend: async () => undefined,
      notify: vi.fn(),
      renderer: () => null,
    } satisfies ShopReadyPort);
    try {
      useEditorStore.setState({ document: docA, hubOpen: false, history: { undoStack: [cmdA], redoStack: [], estimatedMemoryBytes: 0 } as never });
      runMock.makeShopReady.mockResolvedValueOnce({ ...baseSession, documentId: docA.id, command: cmdA });
      render(<ShopReadyCard />);
      act(() => { requestShopReady(); });
      await waitFor(() => expect(runMock.makeShopReady).toHaveBeenCalledTimes(1));

      // Visit doc B and run Make Shop-Ready there.
      useEditorStore.setState({ document: docB, hubOpen: false, history: { undoStack: [cmdB], redoStack: [], estimatedMemoryBytes: 0 } as never });
      runMock.makeShopReady.mockResolvedValueOnce({ ...baseSession, documentId: docB.id, command: cmdB });
      act(() => { requestShopReady(); });
      await waitFor(() => expect(runMock.makeShopReady).toHaveBeenCalledTimes(2));

      // Return to doc A and ask again: card comes back without invoking makeShopReady a third time.
      useEditorStore.setState({ document: docA, hubOpen: false, history: { undoStack: [cmdA], redoStack: [], estimatedMemoryBytes: 0 } as never });
      act(() => { requestShopReady(); });
      await waitFor(() => expect(document.querySelector('[data-shop-ready-card="done"]')).not.toBeNull());
      expect(runMock.makeShopReady).toHaveBeenCalledTimes(2);
    } finally {
      unregister();
    }
  });
});
