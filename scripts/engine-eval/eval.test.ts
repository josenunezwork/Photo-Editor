import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EVAL_BUDGET_MICROS,
  EvalBudgetExceededError,
  EvalBudgetTracker,
  EvalTaskCallCapError,
} from './budget';
import { loadEvalTasks, parseEvalTaskFile } from './tasks';

describe('EvalBudgetTracker', () => {
  it('blocks before a call whose hold would push settled + held over the hard cap', () => {
    const tracker = new EvalBudgetTracker({ budgetMicros: 8_000_000 });
    const c1 = tracker.reserve({ taskRunId: 'T1', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settle(c1, 6_600_000);

    expect(tracker.settledMicros()).toBe(6_600_000);
    expect(tracker.heldMicros()).toBe(0);
    expect(tracker.remainingMicros()).toBe(1_400_000);
    expect(tracker.canReserve(1_500_000)).toBe(false);

    expect(() =>
      tracker.reserve({ taskRunId: 'T2', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 }),
    ).toThrow(EvalBudgetExceededError);
    expect(tracker.heldMicros()).toBe(0);
  });

  it('releases reservation delta on settlement and keeps full hold fail-closed on error', () => {
    const tracker = new EvalBudgetTracker({ budgetMicros: 3_000_000 });
    const c1 = tracker.reserve({ taskRunId: 'T1', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    expect(tracker.heldMicros()).toBe(1_500_000);
    tracker.settle(c1, 50_000);
    expect(tracker.settledMicros()).toBe(50_000);
    expect(tracker.heldMicros()).toBe(0);

    const c2 = tracker.reserve({ taskRunId: 'T1', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settleFailClosed(c2, 'network error after send');
    expect(tracker.settledMicros()).toBe(1_550_000);
    expect(tracker.canReserve(1_500_000)).toBe(false);
  });

  it('enforces the per-task paid-call cap while ignoring released unsent calls', () => {
    const tracker = new EvalBudgetTracker({ budgetMicros: DEFAULT_EVAL_BUDGET_MICROS });
    const c1 = tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settle(c1, 45_000);
    const c2 = tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.releaseUnsent(c2);
    const c3 = tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settle(c3, 45_000);
    const c4 = tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settle(c4, 45_000);

    expect(tracker.taskImageCalls('T3')).toBe(3);
    expect(() =>
      tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 }),
    ).toThrow(EvalTaskCallCapError);
  });

  it('persists and reloads settled spend across resumable runs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'engine-eval-budget-'));
    try {
      const ledgerPath = join(dir, 'budget-ledger.json');
      const first = await EvalBudgetTracker.open(ledgerPath, 2_000_000);
      const c1 = first.reserve({ taskRunId: 'T1', kind: 'judge', holdMicros: 200_000 });
      first.settle(c1, 600_000);
      await first.persist();

      const reloaded = await EvalBudgetTracker.open(ledgerPath, 2_000_000);
      expect(reloaded.settledMicros()).toBe(600_000);
      expect(reloaded.remainingMicros()).toBe(1_400_000);
      expect(() =>
        reloaded.reserve({ taskRunId: 'T2', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 }),
      ).toThrow(EvalBudgetExceededError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('parseEvalTaskFile', () => {
  it('parses the committed tasks.json with all 12 benchmark tasks', async () => {
    const file = await loadEvalTasks(resolve(process.cwd(), 'scripts/engine-eval/tasks.json'));
    expect(file.version).toBe(1);
    expect(file.tasks).toHaveLength(12);
    expect(file.tasks.map(t => t.id)).toEqual([
      'T1-glass',
      'T2-composite',
      'T3-mailbox-text-02',
      'T4-mailbox-text-04',
      'T5-mailbox-text-39',
      'T6-badge-55',
      'T7-badge-57',
      'T8-badge-65',
      'T9-upscale-01',
      'T10-upscale-02',
      'T11-recolor-92',
      'T12-recolor-95',
    ]);
    for (const task of file.tasks) {
      expect(task.paidCallCap).toBe(3);
      expect(task.rubric.length).toBeGreaterThanOrEqual(3);
      expect(task.rubric.length).toBeLessThanOrEqual(5);
    }
  });

  it('rejects duplicate ids, invalid rubrics, and malformed boxes', () => {
    const validTask = {
      id: 'T1',
      category: 'glass',
      photoPaths: ['a.png'],
      prompt: 'Fix glass',
      approvedArea: 'engine-finds-it',
      cropBoxes: [{ label: 'crop', x: 0, y: 0, width: 10, height: 10 }],
      paidCallCap: 3,
      rubric: [
        { id: 'c1', check: 'Check 1' },
        { id: 'c2', check: 'Check 2' },
        { id: 'c3', check: 'Check 3' },
      ],
    };

    expect(() => parseEvalTaskFile({ version: 1, defaultPhotoRoot: '/tmp', tasks: [validTask, validTask] })).toThrow(/Duplicate task id/);
    expect(() =>
      parseEvalTaskFile({
        version: 1,
        defaultPhotoRoot: '/tmp',
        tasks: [{ ...validTask, rubric: [{ id: 'c1', check: 'Only one' }] }],
      }),
    ).toThrow(/3 to 5 checks/);
    expect(() =>
      parseEvalTaskFile({
        version: 1,
        defaultPhotoRoot: '/tmp',
        tasks: [{ ...validTask, approvedArea: { kind: 'boxes', boxes: [{ x: -1, y: 0, width: 10, height: 10 }] } }],
      }),
    ).toThrow(/non-negative integer/);
  });
});
