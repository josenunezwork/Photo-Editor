import { describe, expect, it, vi } from 'vitest';

import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { fixSetDigestOf, type RunBindingV1 } from '@/lib/automation/project/record/recordStores';
import { actionDigestOf, type RememberedFixV1 } from '@/lib/automation/project/record/rememberedFix';
import type { LibraryProject } from '@/lib/library/types';
import {
  EMPTY_REMEMBERED_STATE, NO_LEDGER, applyAfterRun, bindRun, cachedModelSubjectEvidence, heldItemsOf, keptRefIdsOf, readRememberedState, resultOfItems,
  type RememberDeps,
} from './rememberRuntime';

const DIGEST = 'a'.repeat(64);
const tooSmall = JSON.stringify({ failures: ['source-enlargement-required'], pixelDigest: DIGEST });
const project = { id: 'project-1', createdAt: 1_700_000_000_000, documents: [] } as unknown as LibraryProject;

const item = (ordinal: number, over: Partial<AutomationJobItem> = {}): AutomationJobItem => ({
  jobId: 'job-1', ordinal, attachmentId: `a-${ordinal}`, documentRefId: `ref-${ordinal}`, status: 'skipped', startedAt: null, endedAt: null,
  exportCount: 0, skipReason: null, needsCheck: true, methodFailureJson: tooSmall, ...over,
});

function lookRun(over: { browserOnly?: boolean; versionJson?: string } = {}): AutomationJobRecord {
  return {
    id: 'job-1', status: 'succeeded',
    plan: {
      kind: 'project-method-v1', recipeId: 'look-1', target: { kind: 'project', projectId: project.id },
      projectMethod: {
        projectCreatedAt: project.createdAt, browserOnly: over.browserOnly ?? true,
        versionJson: over.versionJson ?? JSON.stringify({ methodId: 'look-1', contentDigest: 'b'.repeat(64) }),
      },
    },
  } as unknown as AutomationJobRecord;
}

function fakeDeps(job: AutomationJobRecord, items: readonly AutomationJobItem[] = []) {
  const writeRunBinding = vi.fn(async (row: RunBindingV1) => ({ ok: true as const, value: row }));
  const deps: RememberDeps = {
    db: {
      readRememberedFixes: async () => ({ rows: [], unreadable: 0, truncated: false }),
      proposeRememberedFix: vi.fn(), moveRememberedFix: vi.fn(), appendEvent: vi.fn(),
      readEventsOfType: async () => ({ rows: [], unreadable: 0, truncated: false }),
      writeRunBinding,
      readRunBinding: async () => ({ row: null, unreadable: false }),
    },
    jobs: {
      list: async () => ({ jobs: [job] }), load: async () => ({ job }), listItems: async () => ({ items }),
      readMethodCandidate: async () => null,
    } as unknown as RememberDeps['jobs'],
    groupDecisions: () => ({ load: () => ({ ok: true, records: new Map() }) }) as never,
    fixLedger: () => ({ ok: true, fixes: [] }),
    reviewLedger: () => new Map(),
    resolve: vi.fn(async () => []),
    runNeedsObjectModel: async () => false,
    objectModelOnDevice: async () => false,
    now: () => 50,
  };
  return { deps, writeRunBinding };
}

describe('held items', () => {
  it('leaves out an item with a Keep journal in any state', () => {
    const states = ['intent', 'kept', 'undo-intent', 'undone', 'uncertain'] as const;
    const items = [item(0), ...states.map((state, i) => item(i + 1, { methodKeep: { operationId: `op-${i}`, state } }))];
    expect(heldItemsOf(items)).toEqual([{ ordinal: 0, refId: 'ref-0', failureTokens: ['source-enlargement-required'] }]);
  });

  it('gives no token to a failure of more than one reason', () => {
    const both = JSON.stringify({ failures: ['source-enlargement-required', 'margin-text'], pixelDigest: DIGEST });
    expect(heldItemsOf([item(0, { methodFailureJson: both })])[0]!.failureTokens).toEqual([]);
  });

  it('counts a Keep in any state but undone as kept', () => {
    const kept = keptRefIdsOf([
      item(0, { methodKeep: { operationId: 'o0', state: 'kept' } }), item(1, { methodKeep: { operationId: 'o1', state: 'intent' } }),
      item(2, { methodKeep: { operationId: 'o2', state: 'undone' } }), item(3),
    ]);
    expect([...kept].sort()).toEqual(['ref-0', 'ref-1']);
  });
});

describe('what a result holds now', () => {
  it('reads kept, draft and none, and the override from the ledger or the stored candidate', () => {
    const items = [
      item(0, { status: 'succeeded', methodResult: {} as never, methodKeep: { operationId: 'o', state: 'kept' } }),
      item(1, { status: 'succeeded', methodResult: {} as never }),
      item(2),
    ];
    const resultOf = resultOfItems(new Map([['job-1', items]]),
      new Map([['job-1', new Map([[0, { ordinal: 0, kind: 'smaller-result' as const, holdReason: 'source-enlargement-required' as const, at: 1 }]])]]),
      new Map([['job-1:1', 'keep-size' as const]]));
    expect(resultOf('job-1', 0)).toEqual({ state: 'kept', override: 'smaller-result' });
    expect(resultOf('job-1', 1)).toEqual({ state: 'draft', override: 'keep-size' });
    expect(resultOf('job-1', 2)).toEqual({ state: 'none', override: null });
    expect(resultOf('job-2', 0)).toEqual({ state: 'none', override: null });
  });
});

describe('the view', () => {
  it('is empty with NO_LEDGER', async () => {
    const job = lookRun();
    const { deps } = fakeDeps(job, [item(0)]);
    const state = await readRememberedState({ project, job, jobs: [job] }, deps, NO_LEDGER);
    expect(state).toEqual(EMPTY_REMEMBERED_STATE);
  });

  it('a forgotten choice\'s drafts carry no remembered mark', async () => {
    const job = lookRun();
    const { deps } = await boundWorld(job);
    const touch = (fixId: string) => ({
      fixId, jobId: 'job-1', ordinal: 0, refId: 'ref-0', reason: 'source-enlargement-required' as const, override: 'keep-size' as const, seq: 1, now: 'draft' as const,
    });
    const ledger = { ...NO_LEDGER, rememberedTouches: () => [touch('fix-a'), touch('fix-gone')] };
    const state = await readRememberedState({ project, job, jobs: [job] }, deps, ledger);
    expect(state.touches.map(row => row.fixId)).toEqual(['fix-a']);
  });

  it('is empty for no run', async () => {
    const { deps } = fakeDeps(lookRun());
    expect(await readRememberedState({ project, job: null, jobs: [] }, deps, NO_LEDGER)).toBe(EMPTY_REMEMBERED_STATE);
  });
});

describe('binding a run a person started', () => {
  it('writes a person, device-only binding for a device-only run', async () => {
    const { deps, writeRunBinding } = fakeDeps(lookRun());
    expect(await bindRun(project, 'job-1', deps)).toBe(true);
    expect(writeRunBinding.mock.calls[0]![0]).toMatchObject({
      jobId: 'job-1', lookMethodId: 'look-1', limits: { startedBy: 'person', leavesDevice: false, spendCeilingMicros: 0 },
    });
  });

  it('writes nothing when the stored plan does not say it stays on the device', async () => {
    const { deps, writeRunBinding } = fakeDeps(lookRun({ browserOnly: false }));
    expect(await bindRun(project, 'job-1', deps)).toBe(false);
    expect(writeRunBinding).not.toHaveBeenCalled();
  });

  it('writes nothing when the stored version cannot name the look', async () => {
    const { deps, writeRunBinding } = fakeDeps(lookRun({ versionJson: '{}' }));
    expect(await bindRun(project, 'job-1', deps)).toBe(false);
    expect(writeRunBinding).not.toHaveBeenCalled();
  });
});

/** A run bound by a person to one active keep-size choice, with one photo held for being too small. */
async function boundWorld(job: AutomationJobRecord) {
  const scope = { kind: 'hold-reason', lookMethodId: 'look-1', reason: 'source-enlargement-required' } as const;
  const action = { kind: 'override', override: 'keep-size' } as const;
  const actionDigest = await actionDigestOf(scope, action);
  const fix = {
    v: 1, projectId: project.id, projectCreatedAt: project.createdAt, id: 'fix-a', scope, action, actionDigest, origin: 'inferred',
    fromEventSeqs: [1], state: 'active', createdAt: 10, stateAt: 10, appliesTo: 'photos-without-a-kept-result', confirmEachRun: false,
  } as RememberedFixV1;
  const fixes = [{ id: fix.id, scope, action, actionDigest, confirmedThisRun: false }];
  const binding: RunBindingV1 = {
    v: 1, jobId: 'job-1', projectId: project.id, projectCreatedAt: project.createdAt, lookMethodId: 'look-1', lookContentDigest: 'b'.repeat(64) as never,
    limits: { startedBy: 'person', leavesDevice: false, spendCeilingMicros: 0 }, fixes, fixSetDigest: await fixSetDigestOf(fixes), scope: null, createdAt: 20,
  };
  const { deps } = fakeDeps(job, [item(0)]);
  const resolve = vi.fn(async () => [0]);
  const world: RememberDeps = {
    ...deps, resolve,
    db: {
      ...deps.db,
      readRememberedFixes: async () => ({ rows: [fix], unreadable: 0, truncated: false }),
      readRunBinding: async () => ({ row: binding, unreadable: false }),
      appendEvent: vi.fn(async event => ({ ok: true as const, value: { ...event, v: 1, seq: 9, at: 30, installId: 'c'.repeat(32) } as never })),
    },
  };
  return { deps: world, resolve };
}

describe('applying after a run', () => {
  it('makes a draft on a device-only run a person bound', async () => {
    const { deps, resolve } = await boundWorld(lookRun());
    expect((await applyAfterRun(project, 'job-1', {}, deps)).applied).toEqual([{ fixId: 'fix-a', ordinal: 0 }]);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('makes nothing when the stored plan does not say the run stays on the device, whatever the binding says', async () => {
    const { deps, resolve } = await boundWorld(lookRun({ browserOnly: false }));
    expect((await applyAfterRun(project, 'job-1', {}, deps)).status).toBe('no-binding');
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe('the object model', () => {
  it('a look that can ask for the model makes nothing when the model is not on this device', async () => {
    const { deps, resolve } = await boundWorld(lookRun());
    const appendEvent = deps.db.appendEvent as ReturnType<typeof vi.fn>;
    const outcome = await applyAfterRun(project, 'job-1', {}, { ...deps, runNeedsObjectModel: async () => true, objectModelOnDevice: async () => false });
    expect(outcome).toEqual({ status: 'model-not-on-device', applied: [], skipped: 0 });
    expect(resolve).not.toHaveBeenCalled();
    expect(appendEvent).not.toHaveBeenCalled();
  });

  it('runs when the model is already on this device', async () => {
    const { deps, resolve } = await boundWorld(lookRun());
    await applyAfterRun(project, 'job-1', {}, { ...deps, runNeedsObjectModel: async () => true, objectModelOnDevice: async () => true });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('the subject port stops the resolve, never calling the model, when the cache lost the model', async () => {
    const inner = vi.fn(async () => undefined);
    const stop = vi.fn();
    const port = cachedModelSubjectEvidence(inner, async () => true, async () => false, stop);
    await expect(port({} as never, { width: 1, height: 1, rgba: new Uint8Array(4) } as never)).rejects.toMatchObject({ name: 'AbortError' });
    expect(inner).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('the subject port passes through when the model is here or the look needs none', async () => {
    const inner = vi.fn(async () => undefined);
    const stop = vi.fn();
    await cachedModelSubjectEvidence(inner, async () => true, async () => true, stop)({} as never, {} as never);
    await cachedModelSubjectEvidence(inner, async () => false, async () => false, stop)({} as never, {} as never);
    expect(inner).toHaveBeenCalledTimes(2);
    expect(stop).not.toHaveBeenCalled();
  });
});
