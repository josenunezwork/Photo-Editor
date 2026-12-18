import { describe, expect, it, vi } from 'vitest';

import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { RunBindingV1 } from '@/lib/automation/project/record/recordStores';
import type { LibraryProject } from '@/lib/library/types';
import {
  EMPTY_REMEMBERED_STATE, NO_LEDGER, bindRun, heldItemsOf, keptRefIdsOf, readRememberedState, resultOfItems,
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
