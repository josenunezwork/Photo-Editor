import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EVAL_BUDGET_MICROS,
  EvalBudgetExceededError,
  EvalBudgetTracker,
  EvalTaskCallCapError,
} from './budget';
import {
  classifyExperimentStart,
} from './run';

describe('EvalBudgetTracker', () => {
  it('blocks new paid work at the settled threshold while preserving already-open reservations', async () => {
    const tracker = new EvalBudgetTracker({ budgetMicros: 8_500_000, settledStopMicros: 7_500_000 });
    const reserve = (id: string, holdMicros: number) => tracker.reserveAtomic({ taskRunId: id, kind: 'image-edit', holdMicros });
    const crossing = await reserve('crossing', 7_500_000);
    const pending = await reserve('pending', 500_000);
    await tracker.settleAtomic(crossing, 7_500_000);
    expect(tracker.canReserve(500_000)).toBe(false);
    await expect(reserve('blocked', 500_000)).rejects.toThrow('reached the stop threshold');
    expect(tracker.heldMicros()).toBe(500_000);
    await tracker.settleAtomic(pending, 50_000);
    expect(tracker.settledMicros()).toBe(7_550_000);
    expect(tracker.heldMicros()).toBe(0);
  });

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

  it('counts each reserved image in a variant batch after reloading the ledger', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'engine-eval-variant-cap-'));
    try {
      const path = join(dir, 'budget-ledger.json');
      const first = await EvalBudgetTracker.open(path);
      const variants = { taskRunId: 'run-a/T1', kind: 'image-variants' as const, holdMicros: 1_500_000, taskImageCap: 3, callWeight: 3 };
      const unsent = await first.reserveAtomic(variants);
      await first.releaseUnsentAtomic(unsent);
      const sent = await first.reserveAtomic(variants);
      await first.settleAtomic(sent, 150_000);
      const second = await EvalBudgetTracker.open(path);
      expect(second.taskImageCalls('run-a/T1')).toBe(3);
      await expect(second.reserveAtomic({
        taskRunId: 'run-a/T1', kind: 'image-edit', holdMicros: 500_000, taskImageCap: 3,
      })).rejects.toThrow(EvalTaskCallCapError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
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

describe('parallel bench execution, atomic budget cap, failure recovery, and report determinism', () => {

  it('enforces one shared hard budget cap atomically across racing trackers and OS processes without overspending', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'engine-eval-budget-race-'));
    let scriptDir: string | null = null;
    try {
      // 1. In-process race across 8 independent EvalBudgetTracker instances sharing one ledger file.
      const inProcLedger = join(dir, 'in-proc-ledger.json');
      const capMicros = 3_000_000;
      const holdMicros = 1_000_000;
      const trackers = await Promise.all(
        Array.from({ length: 8 }, () => EvalBudgetTracker.open(inProcLedger, capMicros)),
      );
      let maxObservedAccounted = 0;
      const inProcOutcomes = await Promise.all(
        trackers.map(async (tracker, idx) => {
          try {
            const callId = await tracker.reserveAtomic({
              taskRunId: `T-race-${String(idx)}`,
              kind: 'image-edit',
              holdMicros,
              taskImageCap: 3,
            });
            const snap = tracker.snapshot();
            maxObservedAccounted = Math.max(maxObservedAccounted, snap.settledMicros + snap.heldMicros);
            await new Promise(resolveWait => setTimeout(resolveWait, 20));
            const actual = idx % 2 === 0 ? 850_000 : 1_000_000;
            await tracker.settleAtomic(callId, actual, `settled-${String(idx)}`);
            return { granted: true as const, actual };
          } catch (error) {
            expect(error).toBeInstanceOf(EvalBudgetExceededError);
            return { granted: false as const, actual: 0 };
          }
        }),
      );
      const grantedInProc = inProcOutcomes.filter(o => o.granted);
      expect(grantedInProc).toHaveLength(3);
      expect(maxObservedAccounted).toBeLessThanOrEqual(capMicros);
      const finalInProc = await EvalBudgetTracker.open(inProcLedger, capMicros);
      expect(finalInProc.heldMicros()).toBe(0);
      expect(finalInProc.settledMicros()).toBe(grantedInProc.reduce((sum, o) => sum + o.actual, 0));
      expect(finalInProc.settledMicros()).toBeLessThanOrEqual(capMicros);

      // 2. Real cross-process race: 6 independent OS processes racing to reserve from one shared ledger file.
      const crossProcLedger = join(dir, 'cross-proc-ledger.json');
      // Node 26 dropped --experimental-transform-types and its built-in strip-only mode rejects
      // budget.ts parameter properties, so each worker runs through the repo's vite-node runner.
      // vite-node only serves files under the project root, hence the git-ignored .tmp/ script dir.
      await mkdir(resolve(process.cwd(), '.tmp'), { recursive: true });
      scriptDir = await mkdtemp(resolve(process.cwd(), '.tmp', 'engine-eval-budget-race-'));
      const workerScript = join(scriptDir, 'race-worker.mts');
      const viteNodeCli = resolve(process.cwd(), 'node_modules/vite-node/vite-node.mjs');
      const budgetModulePath = resolve(process.cwd(), 'scripts/engine-eval/budget.ts');
      await writeFile(
        workerScript,
        [
          `import { EvalBudgetExceededError, EvalBudgetTracker } from ${JSON.stringify(budgetModulePath)};`,
          'const ledgerPath = process.argv[2]!;',
          'const workerId = process.argv[3]!;',
          'const cap = Number(process.argv[4]!);',
          'const hold = Number(process.argv[5]!);',
          'const tracker = await EvalBudgetTracker.open(ledgerPath, cap);',
          'let granted = 0;',
          'let blocked = 0;',
          'let peak = 0;',
          'for (let attempt = 0; attempt < 2; attempt += 1) {',
          '  try {',
          '    const callId = await tracker.reserveAtomic({ taskRunId: `proc-${workerId}`, kind: "image-edit", holdMicros: hold, taskImageCap: 3 });',
          '    const snap = tracker.snapshot();',
          '    peak = Math.max(peak, snap.settledMicros + snap.heldMicros);',
          '    granted += 1;',
          '    await new Promise(r => setTimeout(r, 35));',
          '    await tracker.settleAtomic(callId, hold, `proc-${workerId}-attempt-${attempt}`);',
          '  } catch (err) {',
          '    if (err instanceof EvalBudgetExceededError) { blocked += 1; } else { throw err; }',
          '  }',
          '}',
          'process.stdout.write(JSON.stringify({ workerId, granted, blocked, peak }) + "\\n");',
        ].join('\n') + '\n',
        'utf8',
      );

      const spawnChild = (id: number) =>
        new Promise<{ workerId: string; granted: number; blocked: number; peak: number }>((resolveChild, rejectChild) => {
          const child = spawn(
            process.execPath,
            [viteNodeCli, workerScript, crossProcLedger, String(id), String(capMicros), String(holdMicros)],
            { cwd: process.cwd(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
          );
          let stdout = '';
          let stderr = '';
          child.stdout.on('data', chunk => { stdout += String(chunk); });
          child.stderr.on('data', chunk => { stderr += String(chunk); });
          child.once('error', rejectChild);
          child.once('close', code => {
            if (code !== 0) {
              rejectChild(new Error(`race-worker ${String(id)} exited ${String(code)}: ${stderr}`));
              return;
            }
            const lastLine = stdout.trim().split('\n').pop() ?? '';
            resolveChild(JSON.parse(lastLine) as { workerId: string; granted: number; blocked: number; peak: number });
          });
        });

      const childResults = await Promise.all(Array.from({ length: 6 }, (_, idx) => spawnChild(idx)));
      const totalGranted = childResults.reduce((sum, r) => sum + r.granted, 0);
      const totalBlocked = childResults.reduce((sum, r) => sum + r.blocked, 0);
      const maxChildPeak = Math.max(...childResults.map(r => r.peak));
      expect(totalGranted).toBe(3);
      expect(totalBlocked).toBe(9);
      expect(maxChildPeak).toBeLessThanOrEqual(capMicros);

      const finalCross = await EvalBudgetTracker.open(crossProcLedger, capMicros);
      expect(finalCross.heldMicros()).toBe(0);
      expect(finalCross.settledMicros()).toBe(3_000_000);
      expect(finalCross.settledMicros()).toBeLessThanOrEqual(capMicros);
      expect(finalCross.snapshot().entries).toHaveLength(3);
      // Lock file is cleaned up after release.
      await expect(access(`${crossProcLedger}.lock`)).rejects.toThrow();

      // 3. Corrupt ledger fails closed instead of resetting cumulative spend to 0.
      const corruptLedger = join(dir, 'corrupt-ledger.json');
      await writeFile(corruptLedger, '{not-valid-json', 'utf8');
      await expect(EvalBudgetTracker.open(corruptLedger, capMicros)).rejects.toThrow(/Unreadable budget ledger/);
    } finally {
      await rm(dir, { recursive: true, force: true });
      if (scriptDir) await rm(scriptDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('queues concurrent holds safely under reserveAtomicWaiting without exceeding cap, and fails closed when settled spend or stale holds exceed cap', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'engine-eval-wait-budget-'));
    try {
      const ledgerPath = join(dir, 'ledger.json');
      const tracker = await EvalBudgetTracker.open(ledgerPath, 5_000_000);

      // Fill $4.50 of temporary holds across 3 concurrent image edits against the $5.00 cap.
      const h1 = await tracker.reserveAtomic({ taskRunId: 'T1', kind: 'image-edit', holdMicros: 1_500_000 });
      const h2 = await tracker.reserveAtomic({ taskRunId: 'T2', kind: 'image-edit', holdMicros: 1_500_000 });
      const h3 = await tracker.reserveAtomic({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000 });
      expect(tracker.accountedMicros()).toBe(4_500_000);

      // A 4th concurrent $1.50 hold waits until h1 settles down to $0.05, never exceeding $5.00.
      let peakAccounted = tracker.accountedMicros();
      const waitPromise = tracker.reserveAtomicWaiting(
        { taskRunId: 'T4', kind: 'image-edit', holdMicros: 1_500_000 },
        { maxWaitMs: 5_000, pollIntervalMs: 15 },
      );
      await new Promise(resolveWait => setTimeout(resolveWait, 40));
      await tracker.settleAtomic(h1, 50_000);
      const h4 = await waitPromise;
      peakAccounted = Math.max(peakAccounted, tracker.accountedMicros());
      expect(peakAccounted).toBeLessThanOrEqual(5_000_000);
      await tracker.settleAtomic(h2, 50_000);
      await tracker.settleAtomic(h3, 50_000);
      await tracker.settleAtomic(h4, 50_000);
      expect(tracker.settledMicros()).toBe(200_000);
      expect(tracker.heldMicros()).toBe(0);

      // Stale hold that never settles fails closed after maxWaitMs.
      const stale = await tracker.reserveAtomic({ taskRunId: 'T5', kind: 'image-edit', holdMicros: 4_000_000 });
      await expect(
        tracker.reserveAtomicWaiting(
          { taskRunId: 'T6', kind: 'image-edit', holdMicros: 1_500_000 },
          { maxWaitMs: 60, pollIntervalMs: 15 },
        ),
      ).rejects.toBeInstanceOf(EvalBudgetExceededError);
      await tracker.settleAtomic(stale, 4_000_000);

      // When settled spend alone leaves less than requestedHold, fail closed immediately without waiting.
      const t0 = Date.now();
      await expect(
        tracker.reserveAtomicWaiting(
          { taskRunId: 'T7', kind: 'image-edit', holdMicros: 1_500_000 },
          { maxWaitMs: 5_000, pollIntervalMs: 50 },
        ),
      ).rejects.toBeInstanceOf(EvalBudgetExceededError);
      expect(Date.now() - t0).toBeLessThan(1_000);

      // Experiment start-from classification distinguishes source, REPAIR parent, and previous-candidate.
      expect(classifyExperimentStart({ program: 'out = SOURCE.copy()' })).toBe('source');
      expect(
        classifyExperimentStart({
          program: 'out = refine_overlay_residue(REPAIR, SOURCE, MASK)',
          localRepairInput: { parent: { kind: 'registered-parent' } },
        }),
      ).toBe('REPAIR');
      expect(
        classifyExperimentStart({
          program: 'out = SOURCE.copy()',
          localRepairInput: { parent: { kind: 'registered-parent' } },
        }),
      ).toBe('source');
      expect(
        classifyExperimentStart({
          program: 'out = previous_candidate.copy()',
          assets: [{ id: 'previous-candidate' }],
        }),
      ).toBe('previous-candidate');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
