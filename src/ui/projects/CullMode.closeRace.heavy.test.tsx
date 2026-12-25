// @vitest-environment jsdom
/**
 * Exhaustive ordering race for Cull's write queue: every sequence of rate, flag, step back, Cmd+Z and
 * "let the running write finish", then either a waiting close (Esc) or Close Now. Storage must end at
 * the state the person last saw (minus the waiting marks Close Now says it drops), no mark is written
 * twice, no mark write starts after Cull has closed, and each undone written mark is reverted once.
 */
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: vi.fn(async () => null) }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => ({ showToast: () => undefined }) }));
const undoCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('./projectGridUndo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./projectGridUndo')>();
  return {
    ...actual,
    undoProjectGridChange: async (...args: Parameters<typeof actual.undoProjectGridChange>) => {
      undoCalls.count += 1;
      return actual.undoProjectGridChange(...args);
    },
  };
});

import { CullMode } from './CullMode';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });

type Field = 'flag' | 'rating';
type Value = 'pick' | 'reject' | number | null;
type Token = 'x' | '3' | 'z' | 'r' | '<';
interface Marks { flag: Value; rating: Value }

const DOC_IDS = ['d0', 'd1', 'd2', 'd3', 'd4', 'd5'];
// d1 is already rated 3 and d2 already rejected, so `3` on d1 and `x` on d2 are no-op presses.
const BASELINE: Record<string, Marks> = Object.fromEntries(DOC_IDS.map((id) => [id, {
  flag: id === 'd2' ? 'reject' : null,
  rating: id === 'd1' ? 3 : null,
}]));

function makeDoc(id: string): LibraryDocumentRef {
  const base = BASELINE[id]!;
  return {
    id,
    title: `Photo ${id}`,
    width: 1200,
    height: 900,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'placeholder', reason: 'remote-pending' },
    addedAt: 1,
    ...(base.flag ? { flag: base.flag as 'pick' | 'reject' } : {}),
    ...(base.rating !== null ? { rating: base.rating as number } : {}),
  };
}

function currentId(): string | null {
  return document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item') ?? null;
}

function unloadBlocked(): boolean {
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  return unload.defaultPrevented;
}

async function tick(): Promise<void> {
  await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0); }); });
}

interface ModelMark {
  doc: string; field: Field; value: Value; before: Value;
  /** Token index of the press, and of the Cmd+Z that undid it (or -1). */
  pressedAt: number;
  undoneAt: number;
  started: boolean;
  /** Undone before its write started, so it may never be written. */
  cancelled: boolean;
}

/** What the person sees: optimistic marks, the focused photo, and the session undo stack (real changes only). */
function runModel(tokens: readonly Token[]) {
  const state: Record<string, Marks> = Object.fromEntries(DOC_IDS.map((id) => [id, { ...BASELINE[id]! }]));
  const marks: ModelMark[] = [];
  const stack: ModelMark[] = [];
  let cursor = 0;
  const cursors: number[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token === 'x' || token === '3') {
      const doc = DOC_IDS[cursor]!;
      const field: Field = token === 'x' ? 'flag' : 'rating';
      const value: Value = token === 'x' ? 'reject' : 3;
      const mark: ModelMark = { doc, field, value, before: state[doc]![field], undoneAt: -1, started: false, cancelled: false, pressedAt: index };
      marks.push(mark);
      if (mark.before !== value) stack.push(mark);
      state[doc]![field] = value;
      cursor = Math.min(cursor + 1, DOC_IDS.length - 1);
    } else if (token === 'z') {
      const mark = stack.pop();
      if (mark) {
        mark.undoneAt = index;
        state[mark.doc]![mark.field] = mark.before;
        cursor = DOC_IDS.indexOf(mark.doc);
      }
    } else if (token === '<') {
      cursor = Math.max(0, cursor - 1);
    }
    cursors.push(cursor);
  }
  return { state, marks, cursors };
}

function allSequences(alphabet: readonly Token[], length: number): Token[][] {
  if (length === 0) return [[]];
  return allSequences(alphabet, length - 1).flatMap((prefix) => alphabet.map((token) => [...prefix, token]));
}

/** These waits end on a store or a counter, not on the page, so only a poll sees them; the default 50 ms adds minutes over 1,762 cases. */
const POLL = { interval: 1 };

let caseCounter = 0;

async function runCase(tokens: readonly Token[], closeKind: 'wait' | 'now'): Promise<string | null> {
  const projectId = `race-${(++caseCounter).toString()}`;
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
  undoCalls.count = 0;
  const project: LibraryProject = { id: projectId, name: 'Race', createdAt: 1, updatedAt: 1, documents: DOC_IDS.map(makeDoc) };
  const saved = await saveProject(project);
  const initial = useLibraryStore.getState();
  const realFlag = initial.setDocumentFlag;
  const realRating = initial.setDocumentRating;

  const pending: (() => void)[] = [];
  const calls: { doc: string; field: Field; value: Value; afterClose: boolean }[] = [];
  let finished = 0;
  let closed = false;
  const gated = async <T,>(doc: string, field: Field, value: Value, write: () => Promise<T>): Promise<T> => {
    calls.push({ doc, field, value, afterClose: closed });
    await new Promise<void>((resolve) => { pending.push(resolve); });
    try {
      return await write();
    } finally {
      finished += 1;
    }
  };

  useLibraryStore.setState({
    hydrated: true,
    projects: [saved],
    cullRequest: { source: 'library', projectId, initialIndex: 0, documentIds: [...DOC_IDS] },
    setDocumentFlag: (pid, refId, flag) => gated(refId, 'flag', flag, () => realFlag(pid, refId, flag)),
    setDocumentRating: (pid, refId, rating) => gated(refId, 'rating', rating, () => realRating(pid, refId, rating)),
  });
  const view = render(<CullMode />);
  const label = `${tokens.join('')}+${closeKind}`;
  const model = runModel(tokens);
  const releaseAll = () => { while (pending.length > 0) pending.shift()!(); };

  // Match each started write to the press it saves, as it happens: a press undone before its
  // write started is cancelled and may never be written; any other skipped press is a lost mark.
  let matchedCalls = 0;
  const matchNewCalls = (pressedBefore: number): string | null => {
    for (; matchedCalls < calls.length; matchedCalls += 1) {
      const call = calls[matchedCalls]!;
      const candidates = model.marks.filter((mark) => mark.pressedAt < pressedBefore && !mark.started && !mark.cancelled);
      const hit = candidates.find((mark) => mark.doc === call.doc && mark.field === call.field && mark.value === call.value);
      if (!hit) return `${label}: write ${call.doc}.${call.field}=${String(call.value)} matches no waiting press (saved twice?)`;
      const skipped = candidates.find((mark) => mark.pressedAt < hit.pressedAt && mark.before !== mark.value);
      if (skipped) return `${label}: press ${skipped.doc}.${skipped.field}=${String(skipped.value)} was passed over`;
      hit.started = true;
    }
    return null;
  };

  try {
    for (const [index, token] of tokens.entries()) {
      const early = matchNewCalls(index);
      if (early) return early;
      for (const mark of model.marks) {
        if (mark.undoneAt === index && !mark.started) mark.cancelled = true;
      }
      if (token === 'x') fireEvent.keyDown(window, { key: 'x' });
      else if (token === '3') fireEvent.keyDown(window, { key: '3' });
      else if (token === 'z') fireEvent.keyDown(window, { key: 'z', metaKey: true });
      else if (token === '<') fireEvent.keyDown(window, { key: 'ArrowLeft' });
      else {
        const before = finished;
        const release = pending.shift();
        if (release) {
          release();
          await waitFor(() => { if (finished <= before) throw new Error('write still running'); }, POLL);
        }
        await tick();
      }
      const expectedFocus = DOC_IDS[model.cursors[index]!]!;
      if (currentId() !== expectedFocus) return `${label}: after ${token} focus ${String(currentId())}, expected ${expectedFocus}`;
    }

    fireEvent.keyDown(window, { key: 'Escape' });
    if (closeKind === 'now') {
      const closeNow = document.querySelector<HTMLButtonElement>('[data-cull-close-now="true"]');
      if (closeNow) fireEvent.click(closeNow);
      if (useLibraryStore.getState().cullRequest !== null) return `${label}: Close Now left Cull open`;
      closed = true;
    }
    // Waiting close: storage drains first, and Cull may close only once nothing is left to write.
    await waitFor(() => {
      releaseAll();
      if (useLibraryStore.getState().cullRequest !== null) throw new Error('still open');
    }, POLL);
    closed = true;
    const undoCallsAtClose = undoCalls.count;
    // Keys pressed once Cull is gone must not write anything.
    fireEvent.keyDown(window, { key: 'x' });
    fireEvent.keyDown(window, { key: '3' });
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(() => {
      releaseAll();
      if (pending.length > 0 || unloadBlocked()) throw new Error('writes still running');
    }, POLL);
    await tick();

    if (calls.some((call) => call.afterClose)) return `${label}: a mark write started after Cull closed`;
    if (closeKind === 'wait' && undoCalls.count !== undoCallsAtClose) return `${label}: an Undo was written after Cull closed`;
    const late = matchNewCalls(tokens.length);
    if (late) return late;
    if (closeKind === 'wait' && model.marks.some((mark) => mark.undoneAt < 0 && !mark.started && mark.before !== mark.value)) {
      return `${label}: a waiting close dropped a mark`;
    }
    const undoneWritten = model.marks.filter((mark) => mark.undoneAt >= 0 && mark.started).length;
    if (undoCalls.count !== undoneWritten) return `${label}: ${undoCalls.count.toString()} Undo writes for ${undoneWritten.toString()} undone saved marks`;

    // Expected storage: the person's surviving presses that reached storage, in press order.
    // A waiting close must equal what the person saw; Close Now drops only presses still waiting.
    const expected: Record<string, Marks> = Object.fromEntries(DOC_IDS.map((id) => [id, { ...BASELINE[id]! }]));
    for (const mark of model.marks) {
      // A no-op press rewrites the value it saw; it is ordered before any Undo of the press it repeated.
      if (mark.started && mark.undoneAt < 0 && mark.before !== mark.value) expected[mark.doc]![mark.field] = mark.value;
    }
    if (closeKind === 'wait' && JSON.stringify(expected) !== JSON.stringify(model.state)) {
      return `${label}: saved presses ${JSON.stringify(expected)} differ from what was shown ${JSON.stringify(model.state)}`;
    }
    const stored = (await loadProjectStrict(projectId))!;
    for (const doc of stored.documents) {
      const want = expected[doc.id]!;
      const got: Marks = { flag: doc.flag ?? null, rating: doc.rating ?? null };
      if (got.flag !== want.flag || got.rating !== want.rating) {
        return `${label}: ${doc.id} stored ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`;
      }
    }
    return null;
  } finally {
    releaseAll();
    view.unmount();
    cleanup();
    useLibraryStore.setState(initial);
    vi.unstubAllGlobals();
  }
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const SEQUENCES = allSequences(['x', '3', 'z', 'r', '<'], 4);

describe('Cull write queue: every ordering of mark, Undo, finished write and close', () => {
  for (const closeKind of ['wait', 'now'] as const) {
    for (const first of ['x', '3', 'z', 'r', '<'] as const) {
      it(`${closeKind} close, sequences starting with ${first}`, async () => {
        const failures: string[] = [];
        for (const tokens of SEQUENCES.filter((sequence) => sequence[0] === first)) {
          const failure = await runCase(tokens, closeKind);
          if (failure) failures.push(failure);
        }
        expect(failures).toEqual([]);
      }, 180_000);
    }
    // One write held open from the first press: every later press queues behind it, so Cmd+Z
    // cancels unstarted presses (and the no-op repeats of them) instead of writing an Undo.
    it(`${closeKind} close, five presses behind a held first write`, async () => {
      const failures: string[] = [];
      for (const rest of allSequences(['x', '3', 'z', '<'], 4)) {
        const failure = await runCase(['x', ...rest], closeKind);
        if (failure) failures.push(failure);
      }
      expect(failures).toEqual([]);
    }, 180_000);
  }
});
