// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectMethodUndoOutcome } from '@/lib/automation/project/jobs/projectMethodKeep';
import type { PutBackRefusal } from '@/lib/automation/project/record/forgetRememberedFix';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  undo: vi.fn(),
  load: vi.fn(),
  keep: vi.fn(),
  ledger: vi.fn(),
  ready: [] as number[],
  db: {
    moveRememberedFix: vi.fn(async () => ({ ok: true, value: {} })),
    appendEvent: vi.fn(async () => ({ ok: true, value: {} })),
    readEventsOfPhoto: vi.fn(async () => ({ rows: [], unreadable: 0, truncated: false })),
  },
}));
const targets = Array.from({ length: 10 }, (_, index) => ({ documentRefId: `photo-${index}` }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: { loadItemsWithJob: mocks.load } }));
vi.mock('@/lib/automation/project/jobs/projectMethodUndoAll', () => ({ undoProjectMethodResults: mocks.undo }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: mocks.keep }));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({ projectRecord: () => mocks.db }));
vi.mock('@/lib/library/projectDeliveryLedger', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDeliveryLedger')>(), loadProjectDeliveryHeads: mocks.ledger,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ({}),
  withBulkProjectMethodKeepPorts: async (_actions: unknown, run: (ports: object) => Promise<unknown>) => {
    mocks.calls.push('bulk-ports');
    return run({});
  },
}));
// Keep All Ready's own surroundings; its Holds reading stays the real module.
vi.mock('@/state/automationJobsStore', () => ({ useAutomationJobsStore: { getState: () => ({
  jobs: [{ id: 'run', plan: { projectMethod: { targets, projectCreatedAt: 1 } } }], refresh: async () => undefined,
}) } }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', () => ({
  projectMethodResultRows: async () => [],
  deriveProjectMethodRowFreshness: (rows: unknown) => rows,
  passingOrdinals: () => mocks.ready,
}));
vi.mock('@/ui/projects/projectMethodReviewModel', () => ({ projectMethodReviewIsLive: () => false }));

const ref = (id: string, title: string, tile: string): LibraryDocumentRef => ({
  id, title, width: 1200, height: 900, layerCount: 1, thumbnail: null, addedAt: 5, revisionAtAdd: 1,
  source: { kind: 'snapshot', tileDocumentId: tile },
} as LibraryDocumentRef);
const refs = targets.map((target, index) => ref(target.documentRefId, `mug-${index}.jpg`, `tile-${index}`));
const project = { id: 'project', createdAt: 1, documents: refs } as unknown as LibraryProject;
const actions = {} as CanvasActions;

beforeEach(() => {
  window.localStorage.clear();
  mocks.calls = [];
  mocks.ready = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  mocks.ledger.mockReturnValue(null);
  mocks.load.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => {
    mocks.calls.push('load');
    return { job: null, items: new Map(ordinals.map(ordinal => [ordinal, { methodKeep: { operationId: `op-${ordinal}`, state: 'kept' } }])) };
  });
});
afterEach(() => vi.clearAllMocks());

describe('Undo outcomes', () => {
  it('maps every Undo outcome to undone or to one of the three reasons', async () => {
    const { putBackRefusalOf } = await import('./forgetRuntime');
    // A Record over the whole union: a new outcome fails typecheck here as well as in the switch.
    const expected: Record<ProjectMethodUndoOutcome, PutBackRefusal | null> = {
      undone: null, edited: 'edited',
      'close-editor': 'editor-open', 'editor-check': 'editor-open', 'open-in-other-tab': 'editor-open', 'peer-tab': 'editor-open', 'editor-busy': 'editor-open',
      uncertain: 'not-saved', 'journal-check': 'not-saved', unavailable: 'not-saved', 'storage-refused': 'not-saved', 'undo-storage': 'not-saved',
    };
    for (const [outcome, refusal] of Object.entries(expected)) expect(putBackRefusalOf(outcome as ProjectMethodUndoOutcome)).toBe(refusal);
  });
});

describe('exported kept photos', () => {
  it('counts a photo only when the export list holds the head it has now', async () => {
    const { exportedRefIds } = await import('./forgetRuntime');
    const { photoDeliveryHeadWitness } = await import('@/lib/library/projectDeliveryLedger');
    mocks.ledger.mockReturnValue({ projectId: 'project', projectCreatedAt: 1, receiptId: 'r', at: 9,
      heads: { 'photo-0': photoDeliveryHeadWitness(refs[0]!), 'photo-1': 'older' } });
    expect([...await exportedRefIds(project, refs.slice(0, 3))]).toEqual(['photo-0']);
    expect(mocks.ledger).toHaveBeenCalledWith({ projectId: 'project', projectCreatedAt: 1 });
  });

  it('counts none when this device has no export list for the project', async () => {
    const { exportedRefIds } = await import('./forgetRuntime');
    expect((await exportedRefIds(project, refs)).size).toBe(0);
  });

  it('names the exported kept photos for the dialog, never a draft', async () => {
    const { openForget } = await import('./forgetRuntime');
    const { photoDeliveryHeadWitness } = await import('@/lib/library/projectDeliveryLedger');
    mocks.ledger.mockReturnValue({ projectId: 'project', projectCreatedAt: 1, receiptId: 'r', at: 9,
      heads: Object.fromEntries(refs.map(row => [row.id, photoDeliveryHeadWitness(row)])) });
    const opening = await openForget(project, 'fix-1', [
      { fixId: 'fix-1', jobId: 'run', ordinal: 0, refId: 'photo-0', now: 'kept' },
      { fixId: 'fix-1', jobId: 'run', ordinal: 1, refId: 'photo-1', now: 'draft' },
      { fixId: 'fix-2', jobId: 'run', ordinal: 2, refId: 'photo-2', now: 'kept' },
    ]);
    expect(opening.exportedNames).toEqual(['mug-0.jpg']);
    expect([opening.plan.kept.length, opening.plan.drafts.length]).toEqual([1, 1]);
  });
});

describe('the Undo port', () => {
  it('reads the Keep operations before Undo, runs Review\'s bulk Undo, and believes the final report over progress', async () => {
    const { forgetPorts } = await import('./forgetRuntime');
    mocks.undo.mockImplementation(async (_jobId: string, ordinals: readonly number[], _ports: unknown, options: { onProgress: (done: number, total: number) => void }) => {
      mocks.calls.push('undo');
      ordinals.forEach((_, index) => options.onProgress(index + 1, ordinals.length));
      // Ordinal 5 looked done while running; its batched journal was refused when it settled.
      return { results: [{ ordinal: 4, outcome: 'undone' }, { ordinal: 5, outcome: 'uncertain' }, { ordinal: 6, outcome: 'close-editor' }], notTried: [] };
    });
    const progress: number[] = [];
    const results = await forgetPorts(project, actions).undoKept('run', [4, 5, 6], done => progress.push(done));
    expect(mocks.calls).toEqual(['load', 'bulk-ports', 'undo']);
    expect(mocks.undo.mock.calls[0]![0]).toBe('run');
    expect(mocks.undo.mock.calls[0]![1]).toEqual([4, 5, 6]);
    expect(progress).toEqual([1, 2, 3]);
    expect(results).toEqual([
      { ordinal: 4, undone: true, refusal: null, operationId: 'op-4' },
      { ordinal: 5, undone: false, refusal: 'not-saved', operationId: 'op-5' },
      { ordinal: 6, undone: false, refusal: 'editor-open', operationId: 'op-6' },
    ]);
  });

  it('still runs the Undo when the Keep operations cannot be read, with no id for the record', async () => {
    const { forgetPorts } = await import('./forgetRuntime');
    mocks.load.mockRejectedValueOnce(new Error('made failure'));
    mocks.undo.mockResolvedValueOnce({ results: [{ ordinal: 4, outcome: 'undone' }], notTried: [] });
    expect(await forgetPorts(project, actions).undoKept('run', [4], () => undefined)).toEqual([{ ordinal: 4, undone: true, refusal: null, operationId: null }]);
  });
});

describe('the Hold port with the real Holds list', () => {
  it('takes a held draft out of what Keep All Ready on the page would keep', async () => {
    const { forgetPorts } = await import('./forgetRuntime');
    const { keepAllReadyOnPage } = await import('@/ui/projects/catalogue-flow/catalogueKeepAllReady');
    mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
    expect(forgetPorts(project, actions).hold('run', 3, 'photo-3')).toBe(true);
    await keepAllReadyOnPage(actions, project, 'run');
    expect(mocks.keep.mock.calls[0]![1]).toEqual([0, 1, 2, 4, 5, 6, 7, 8, 9]);
  });

  it('Forget and Put Back leaves both the draft and the photo it put back out of Keep All Ready', async () => {
    const { openForget, runForget } = await import('./forgetRuntime');
    const { keepAllReadyOnPage } = await import('@/ui/projects/catalogue-flow/catalogueKeepAllReady');
    mocks.undo.mockResolvedValueOnce({ results: [{ ordinal: 4, outcome: 'undone' }], notTried: [] });
    mocks.keep.mockImplementation(async (_jobId: string, ordinals: readonly number[]) => ordinals.map(() => 'kept'));
    const { plan } = await openForget(project, 'fix-1', [
      { fixId: 'fix-1', jobId: 'run', ordinal: 2, refId: 'photo-2', now: 'draft' },
      { fixId: 'fix-1', jobId: 'run', ordinal: 4, refId: 'photo-4', now: 'kept' },
    ]);
    const outcome = await runForget(project, actions, plan, true);
    expect(outcome).toEqual({ forgotten: true, putBack: 2, notPutBack: [] });
    expect(mocks.db.moveRememberedFix).toHaveBeenCalledWith({ project: { projectId: 'project', projectCreatedAt: 1 }, id: 'fix-1', to: 'forgotten', by: 'person', putBack: 2 });
    await keepAllReadyOnPage(actions, project, 'run');
    expect(mocks.keep.mock.calls[0]![1]).toEqual([0, 1, 3, 5, 6, 7, 8, 9]);
  });

  it('Put Back with the Holds list full of other runs keeps every one of them and counts nothing it could not hold', async () => {
    const { setHold, loadHolds } = await import('@/ui/projects/projectMethodReviewHolds');
    const { openForget, runForget } = await import('./forgetRuntime');
    // The person's own Holds on 20 other runs: the list is full.
    for (let index = 0; index < 20; index++) expect(setHold({ id: 'project', createdAt: 1 }, `other-${index}`, 0, `own-${index}`, true)).toBe(true);
    const { plan } = await openForget(project, 'fix-1', [
      { fixId: 'fix-1', jobId: 'run', ordinal: 2, refId: 'photo-2', now: 'draft' },
      { fixId: 'fix-1', jobId: 'run', ordinal: 4, refId: 'photo-4', now: 'kept' },
    ]);
    const outcome = await runForget(project, actions, plan, true);
    expect(outcome).toEqual({ forgotten: true, putBack: 0, notPutBack: [
      { refId: 'photo-4', why: 'not-saved', now: 'kept' }, { refId: 'photo-2', why: 'not-saved', now: 'draft' },
    ] });
    expect(mocks.undo).not.toHaveBeenCalled();
    for (let index = 0; index < 20; index++) {
      expect(loadHolds({ id: 'project', createdAt: 1 }, `other-${index}`)).toEqual({ ok: true, holds: new Map([[0, `own-${index}`]]) });
    }
  });

  it('answers false when the Holds list cannot be saved', async () => {
    const { forgetPorts } = await import('./forgetRuntime');
    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    try {
      expect(forgetPorts(project, actions).hold('run', 3, 'photo-3')).toBe(false);
    } finally { setItem.mockRestore(); }
  });
});
