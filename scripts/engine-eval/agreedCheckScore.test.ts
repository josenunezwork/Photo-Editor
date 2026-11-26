import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareAgreedChecks, type FamilyLabels } from './agreedCheckScore';
import { loadDevAgreedCheckComparison, parseCompareCliArgs } from './compare';
import type { EvalReportTrial } from './report';
import type { CandidateJudgeCall, EvalTaskDefinition, EvalTaskRunRecord, JudgeResult } from './types';

const task: EvalTaskDefinition = {
  id: 'remove', category: 'overlay-text', status: 'frontier', prompt: 'Remove the large caption.',
  photoPaths: ['photo.png'], approvedArea: 'engine-finds-it', cropBoxes: [], paidCallCap: 0,
  rubric: ['check-1', 'check-2', 'check-3'].map(id => ({ id, check: id })),
};

function trial(
  labels: readonly FamilyLabels[], state: 'delivered' | 'no-delivery' | 'refused' = 'delivered',
): EvalReportTrial {
  const item = { task, runKey: 'remove__r1', runTag: 'r1', photoIndex: 0 };
  const judgeCall = (family: 0 | 1): CandidateJudgeCall => ({
    model: family === 0 ? 'gpt-6.2-sol' : 'gemini-4-neon-medium',
    cacheHit: false, durationMs: 0, usage: null,
    checks: labels.flatMap((pair, index) => {
      const label = pair[family];
      return label === null ? [] : [{ id: task.rubric[index]!.id, label, reason: 'Fixture.' }];
    }),
  });
  const judge: JudgeResult = {
    model: 'gemini-4-neon-medium+gpt-6.2-sol', durationMs: 0, settledMicros: 0, inputTokens: null, outputTokens: null,
    summary: 'Fixture.', error: null, overallPass: false,
    checks: task.rubric.map(({ id }) => ({ id, pass: false, reason: 'Fixture.' })),
    candidateEvidence: { mode: 'development', measures: [], sol: judgeCall(0), gemini: judgeCall(1) },
  };
  const record = {
    runKey: item.runKey,
    resultFile: state === 'no-delivery' ? null : 'result.png',
    ...(state === 'refused' ? { modelRefusal: { role: 'judge', kind: 'refused' } } : {}),
    judge,
  } as EvalTaskRunRecord;
  return { item, record };
}

describe('agreed-check paired comparison', () => {
  it('uses identical check ids across arms and keeps disagreement advisory', () => {
    const before = trial([['pass', 'pass'], ['pass', 'pass'], ['pass', 'fail']]);
    const after = trial([['fail', 'fail'], ['fail', 'pass'], ['pass', 'pass']]);
    const report = compareAgreedChecks([before], [after]);
    expect(report.coverage).toMatchObject({ scheduled: 3, scored: 1, contested: 2, baselinePass: 1, candidatePass: 0 });
    expect(report.contestedChecks).toMatchObject([
      { checkId: 'check-2', baseline: 'pass', candidate: 'contested' },
      { checkId: 'check-3', baseline: 'contested', candidate: 'pass' },
    ]);
    expect(report.agreed[0]?.allRequests?.difference).toBe(-1);
    expect(report.matchedSupport.twoFamilyFull[0]?.allRequests?.difference).toBeCloseTo(-1 / 3);
    expect(report.registered[0]?.allRequests?.difference).toBe(0);
    expect(report.agreed[0]?.allRequests?.detectableDifference).toBeNull();
  });

  it('carries zeroes for nondelivery and terminal refusal through all-request scoring', () => {
    const before = trial([['pass', 'pass'], ['fail', 'fail'], ['pass', 'fail']]);
    for (const state of ['no-delivery', 'refused'] as const) {
      const report = compareAgreedChecks([before], [trial([], state)]);
      expect(report.coverage).toMatchObject({ scheduled: 3, scored: 2, missing: 0 });
      expect(report.agreed[0]?.allRequests?.difference).toBe(-0.5);
      expect(report.agreed[0]?.candidate.meanRubric).toBe(0);
    }
    expect(compareAgreedChecks([before], [trial([], 'no-delivery')]).agreed[0]?.bothDelivered).toBeNull();
  });

  it('leaves absent family votes and matching uncertain votes unresolved', () => {
    const before = trial([['pass', 'pass'], ['fail', 'fail'], ['fail', 'fail']]);
    const after = trial([['pass', null], ['uncertain', 'uncertain'], ['pass', 'fail']]);
    const report = compareAgreedChecks([before], [after]);
    expect(report.coverage).toMatchObject({ scored: 0, contested: 1, uncertain: 1, missing: 1 });
    expect(report.agreed[0]).toMatchObject({ planned: 1, matched: 0, allRequests: null });
    expect(report.matchedSupport.twoFamilyFull).toEqual([]);
  });

  it('accepts the offline mode and retains archive order for corpus binding', () => {
    expect(parseCompareCliArgs([
      '--baseline', 'a', '--combined', 'b', '--agreed-checks', '--judge-reference', 'votes',
      '--judge-archive', 'a', '--judge-archive', 'partial', '--judge-archive', 'b',
    ])).toMatchObject({ agreedChecks: true, judgeReference: 'votes', judgeArchives: ['a', 'partial', 'b'] });
  });

  it('loads recorded dual-family labels through the development comparison entry point', async () => {
    const temporary = await mkdtemp(join(tmpdir(), 'agreed-checks-'));
    try {
      const tasksFile = join(temporary, 'tasks.json');
      const definedTask = {
        ...task, id: 'remove__caption', category: 'overlay-text', set: 'hard',
        cropBoxes: [{ x: 0, y: 0, width: 1, height: 1, label: 'Caption' }],
      };
      await writeFile(tasksFile, JSON.stringify({ version: 1, defaultPhotoRoot: temporary, tasks: [definedTask] }));
      const baseline = join(temporary, 'a');
      const candidate = join(temporary, 'b');
      const save = async (root: string, labels: readonly FamilyLabels[]) => {
        const runKey = `${definedTask.id}__custom`;
        const record = {
          ...trial(labels).record, runKey, runTag: 'custom', taskId: definedTask.id,
          category: definedTask.category, prompt: definedTask.prompt,
        };
        await mkdir(join(root, 'runs'), { recursive: true });
        await writeFile(join(root, 'runs', `${runKey}.json`), JSON.stringify(record));
      };
      await save(baseline, [['pass', 'pass'], ['pass', 'fail'], ['fail', 'fail']]);
      await save(candidate, [['fail', 'fail'], ['pass', 'pass'], ['fail', 'fail']]);
      const score = await loadDevAgreedCheckComparison(baseline, candidate, tasksFile);
      expect(score.coverage).toMatchObject({ scheduled: 3, scored: 2, contested: 1, missing: 0 });
      expect(score.agreed[0]?.allRequests?.difference).toBe(-0.5);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
});
