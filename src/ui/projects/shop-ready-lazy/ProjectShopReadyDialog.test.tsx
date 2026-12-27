// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { registerShopReadyPort, requestShopReady, type ShopReadyPort } from '@/lib/shell/shopReadyState';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { NEXT_STEPS_STRIP_PORTAL_ID } from '@/ui/canvas/overlay/canvasCornerSeats';
import { ShopReadyCard } from '@/ui/canvas/shop-ready-lazy/ShopReadyCard';
import { isInProjectGoThrough } from '@/ui/automation/agentRun/creative/partner/host/projectGoThroughSteps';
import { clearProjectGoThrough, rememberProjectGoThrough } from '@/ui/projects/projectGoThrough';

import { ProjectShopReadyDialog, splitShopReadyPhotos } from './ProjectShopReadyDialog';
import { PROJECT_SHOP_READY_COPY as COPY } from './projectShopReadyCopy';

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
