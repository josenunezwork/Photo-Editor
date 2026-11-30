import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { EvalQueueItem } from './evalPlan';
import { copyImageOffTrial, generationPairKeys, summarizeGenerationPair } from './generationPair';
import { reusableEvalTrial } from './resume';
import { scoreRubricReceipts } from './score';
import type { EvalTaskRunRecord } from './types';

function trial(index: number, calls: number, delivered = true) {
  const id = `H${index}`;
  const runKey = `${id}__r1`;
  const item: EvalQueueItem = {
    runKey, runTag: 'r1', photoIndex: 0,
    task: {
      id, status: 'frontier', split: 'heldout', category: 'composite',
      photoPaths: [`fixture-${index}.png`], prompt: 'Edit the photo', approvedArea: 'engine-finds-it',
      cropBoxes: [], paidCallCap: 1, rubric: [{ id: 'result', check: 'Result matches request' }],
    },
  };
  const record: EvalTaskRunRecord = {
    schemaVersion: 1, runKey, runTag: 'r1', taskId: id, dryRun: false, prompt: item.task.prompt,
    category: item.task.category, startedAt: '2026-11-29T00:00:00.000Z', finishedAt: '2026-11-29T00:00:00.000Z',
    sourcePhoto: item.task.photoPaths[0]!, sourceFile: `runs/${runKey}/source.png`,
    sourceWidth: 16, sourceHeight: 16, workingWidth: 16, workingHeight: 16,
    approvedArea: item.task.approvedArea, paidCallCap: item.task.paidCallCap, imageHoldMicrosPerCall: 70_000,
    plannerProvider: null, plannerModel: null, imageProvider: null, imageModel: null,
    resultFile: delivered ? `runs/${runKey}/result.png` : null,
    finalPhase: delivered ? 'ready' : 'partial', terminalReason: null, error: null, paidImageCalls: calls,
    finalSummary: null, deliveryBasis: null, selectedCandidateId: null,
    resultWidth: delivered ? 16 : null, resultHeight: delivered ? 16 : null,
    effectiveMaskFile: null, firstResultMs: null, totalMs: 0,
    settledImageMicros: calls * 70_000, heldImageMicros: 0, modelCalls: 0, experimentsCount: 0, regionCallsCount: 0,
    wholePhotoPauses: [], autonomousAnswers: [], cappedReason: null, plannerTurns: [], regions: [], experiments: [],
    imageEdits: [], deliveryGateResults: [], candidates: [], outsideChange: null,
    judge: delivered ? {
      model: 'fixture', checks: [{ id: 'result', pass: calls > 0, reason: 'Fixture verdict' }],
      overallPass: calls > 0, summary: 'Fixture verdict', inputTokens: null, outputTokens: null,
      settledMicros: 0, durationMs: 0, error: null,
    } : null,
  };
  return { item, record };
}

test('pairs the same eligible requests before and after generation and keeps score and receipt counts aggregate', () => {
  const baseline = [trial(1, 1), trial(2, 0), trial(3, 1)];
  expect([...generationPairKeys(baseline)]).toEqual(['H1__r1', 'H3__r1']);
  const imageOff = [trial(1, 0, false), trial(2, 0), trial(3, 0)];
  const generationOn = [trial(1, 1), trial(2, 0), trial(3, 0)];
  const result = summarizeGenerationPair({ baseline, baselineRubric: scoreRubricReceipts(baseline), imageOff, generationOn });
  expect(result).toMatchObject({
    eligible: 2, reusedImageOff: 1, bothPaid: 1,
    imageOffAgainstPaid: { total: { requests: 2, matchedDrafts: 1, bothDelivered: { difference: -1, interval: null } } },
    neitherPaid: { total: { requests: 1, matchedDrafts: 1, bothDelivered: { difference: 0, interval: null } } },
    generationOnAgainstPaid: { total: {
      requests: 2, matchedDrafts: 2, bothDelivered: { difference: -0.5, interval: [-1, 0] },
      candidate: { paidCalls: 1, phases: { ready: 2 } },
    } },
    bothActuallyPaid: { total: { requests: 1, matchedDrafts: 1, bothDelivered: { difference: 0 } } },
  });
  expect(JSON.stringify(result)).not.toContain('H1__r1');
  expect(JSON.stringify(result)).not.toContain('fixture-');
});

test('carries forward exact evidence under the new checkpoint and repairs a corrupted copy', async () => {
  const work = await mkdtemp(join(tmpdir(), 'eval-generation-pair-'));
  const source = join(work, 'source');
  const destination = join(work, 'destination');
  const row = trial(1, 0, false);
  try {
    await mkdir(join(source, 'runs', row.item.runKey), { recursive: true });
    await writeFile(join(source, row.record.sourceFile), 'image evidence');
    await mkdir(join(destination, 'runs'), { recursive: true });
    await copyImageOffTrial(source, destination, row, 'generation-on');
    await expect(reusableEvalTrial(destination, row.item, 'generation-on',
      { dryRun: false, skipJudge: false, dualJudge: false })).resolves.toEqual(row.record);
    await writeFile(join(destination, row.record.sourceFile), 'corrupt');
    await copyImageOffTrial(source, destination, row, 'generation-on');
    expect(await readFile(join(destination, row.record.sourceFile), 'utf8')).toBe('image evidence');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
