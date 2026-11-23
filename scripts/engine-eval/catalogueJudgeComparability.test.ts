import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { EvalTaskDefinition, EvalTaskRunRecord } from './types';
import { auditCatalogueReceipts, compareCatalogueJudgeInputs } from './catalogueJudgeComparability';
import { writePngRgba } from './imageIo';
import type { EvalQueueItem } from './evalPlan';

const task: EvalTaskDefinition = {
  id: 'E15-ten-photo-catalogue',
  status: 'frontier',
  category: 'catalogue',
  set: 'everyday',
  photoPaths: ['lockers/product.jpg'],
  prompt: 'Make a square catalogue image.',
  approvedArea: 'engine-finds-it',
  rubric: [{ id: 'check-1', check: 'The complete product remains visible.' }],
  measures: [],
  cropBoxes: [],
  preservationCrops: [],
  paidCallCap: 1,
};

function record(pass: boolean): EvalTaskRunRecord {
  return {
    schemaVersion: 1,
    runKey: 'E15-ten-photo-catalogue__r1__p01',
    taskId: task.id,
    runTag: 'r1',
    category: 'catalogue',
    batchMember: 1,
    batchSize: 10,
    dryRun: false,
    startedAt: '2026-11-23T00:00:00.000Z',
    finishedAt: '2026-11-23T00:00:01.000Z',
    sourcePhoto: task.photoPaths[0]!,
    sourceFile: 'runs/E15-ten-photo-catalogue__r1__p01/source.png',
    sourceWidth: 1,
    sourceHeight: 1,
    workingWidth: 1,
    workingHeight: 1,
    prompt: task.prompt,
    approvedArea: task.approvedArea,
    paidCallCap: 1,
    imageHoldMicrosPerCall: 500_000,
    plannerProvider: null,
    plannerModel: null,
    imageProvider: null,
    imageModel: null,
    finalPhase: 'ready',
    terminalReason: null,
    finalSummary: null,
    deliveryBasis: 'local-method',
    selectedCandidateId: null,
    resultFile: 'runs/E15-ten-photo-catalogue__r1__p01/result.png',
    resultWidth: 1,
    resultHeight: 1,
    effectiveMaskFile: null,
    firstResultMs: 1,
    totalMs: 1,
    paidImageCalls: 0,
    settledImageMicros: 0,
    heldImageMicros: 0,
    modelCalls: 0,
    experimentsCount: 0,
    regionCallsCount: 0,
    wholePhotoPauses: [],
    autonomousAnswers: [],
    cappedReason: null,
    plannerTurns: [],
    regions: [],
    experiments: [],
    imageEdits: [],
    deliveryGateResults: [],
    candidates: [],
    outsideChange: null,
    judgeProvider: pass ? 'codex-cli' : 'agy-cli',
    judge: {
      provider: pass ? 'codex-cli' : 'agy-cli',
      model: pass ? 'gpt-6.2-sol' : 'gemini+gpt-6.2-sol',
      usageStatus: 'subscription',
      settledMicros: 0,
      inputTokens: null,
      outputTokens: null,
      overallPass: pass,
      checks: [{ id: 'check-1', pass, reason: pass ? 'Complete.' : 'Coverage unclear.' }],
      summary: pass ? '1/1 passed.' : '0/1 passed.',
      durationMs: 1,
      error: null,
    },
    error: null,
  } as EvalTaskRunRecord;
}

const image = (red: number) => ({ width: 1, height: 1, data: new Uint8Array([red, 10, 20, 255]) });

it('reports judge disagreement separately when both arms bind identical catalogue inputs', () => {
  const result = compareCatalogueJudgeInputs({
    runKey: 'E15-ten-photo-catalogue__r1__p01',
    taskA: task,
    taskB: task,
    sourceA: image(1), resultA: image(2), sourceB: image(1), resultB: image(2),
    recordA: record(true), recordB: record(false),
  });

  expect(result).toMatchObject({
    exactBoundInputs: true,
    sameTask: true,
    sameSource: true,
    sameResult: true,
    judgeA: 'codex-cli',
    judgeB: 'agy-cli',
    judgeModelA: 'gpt-6.2-sol',
    judgeModelB: 'gemini+gpt-6.2-sol',
    disagreements: ['check-1'],
    missingFromA: [],
    missingFromB: [],
  });
});

it('does not treat different image bytes as equal even when judges agree', () => {
  const result = compareCatalogueJudgeInputs({
    runKey: 'E15-ten-photo-catalogue__r1__p01',
    taskA: task,
    taskB: task,
    sourceA: image(1), resultA: image(2), sourceB: image(1), resultB: image(3),
    recordA: record(true), recordB: record(true),
  });

  expect(result).toMatchObject({ exactBoundInputs: false, sameSource: true, sameResult: false, disagreements: [] });
});

it('includes the prompt and rubric in the bound identity', () => {
  const result = compareCatalogueJudgeInputs({
    runKey: 'E15-ten-photo-catalogue__r1__p01',
    taskA: task,
    taskB: { ...task, prompt: 'Use a different catalogue layout.' },
    sourceA: image(1), resultA: image(2), sourceB: image(1), resultB: image(2),
    recordA: record(true), recordB: record(true),
  });

  expect(result).toMatchObject({ exactBoundInputs: false, sameTask: false, sameSource: true, sameResult: true });
});

it('requires byte-identical outputs and complete verdicts to explain an alarm', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'catalogue-comparison-')));
  try {
    const a = join(root, 'main');
    const b = join(root, 'candidate');
    const main = record(true);
    const candidate = record(false);
    const item = { task, runKey: main.runKey, runTag: main.runTag, photoIndex: 0 } as EvalQueueItem;
    for (const arm of [a, b]) {
      await mkdir(join(arm, 'runs', main.runKey), { recursive: true });
      await writePngRgba(join(arm, main.sourceFile), image(1));
      await writePngRgba(join(arm, main.resultFile!), image(2));
    }
    const compare = (candidateRecord: EvalTaskRunRecord) => auditCatalogueReceipts(
      [{ item, record: candidateRecord }], [{ item, record: main }], b, a, true,
    );
    expect(await compare(candidate)).toMatchObject({
      pairs: 1, bothDelivered: 1, exactInputsAndPng: 1, exactPairsWithJudgeDisagreement: 1, judgeNoiseOnIdenticalOutputs: true,
    });
    expect(await compare({ ...candidate, resultFile: null })).toMatchObject({ judgeNoiseOnIdenticalOutputs: false });
    await writePngRgba(join(b, main.resultFile!), image(3));
    expect(await compare(candidate)).toMatchObject({ exactInputsAndPng: 0, judgeNoiseOnIdenticalOutputs: false });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
