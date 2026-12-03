import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { calibrationEvidence, type CalibrationJudge } from './calibrationJudge';
import { writePngRgba, type RgbaImage } from './imageIo';
import { computePairwiseContinuous, scoreAbPair, type AbRun } from './interleavedAbScore';
import type { EvalTaskDefinition, EvalTaskRunRecord } from './types';

const task: EvalTaskDefinition = {
  id: 'badge', status: 'frontier', category: 'old-badge', photoPaths: ['shop.png'],
  prompt: 'Remove the old badge and preserve its surroundings.', approvedArea: 'engine-finds-it', paidCallCap: 0,
  cropBoxes: [], rubric: [{ id: 'clear', check: 'The badge is gone.' }],
  evaluationTargetBoxes: [{ x: 100, y: 150, width: 60, height: 24 }],
};

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

function raster(width: number, height: number, value: (i: number) => number): RgbaImage {
  return { width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : value(Math.floor(i / 4))) };
}

async function setup(definition = task) {
  await mkdir('.tmp', { recursive: true });
  const out = await mkdtemp(resolve('.tmp', 'ab-score-test-'));
  dirs.push(out);
  const source = raster(200, 180, i => i % 129);
  const draft = raster(200, 180, i => (i + 20) % 129);
  const sourcePath = join(out, 'source.png');
  const draftPath = join(out, 'draft.png');
  await Promise.all([writePngRgba(sourcePath, source), writePngRgba(draftPath, draft)]);
  const record = { resultFile: 'result.png' } as EvalTaskRunRecord;
  const left: AbRun = { key: 'badge', root: out, archiveRevision: null, task: definition, photoIndex: 0, record,
    files: { source: sourcePath, result: sourcePath, original: null, removal: null } };
  const right: AbRun = { ...left, files: { ...left.files, result: draftPath } };
  return { id: 'AB-p1-badge', pass: 1, left, right, out, signal: new AbortController().signal, source, draft };
}

function stubJudge(fail?: 'pairwise' | 'rubric') {
  let votes = 0;
  let absolute = 0;
  const dispatch = vi.fn<CalibrationJudge['dispatch']>(async evidence => {
    if (evidence.images[0]?.name === 'comparison.png') {
      if (votes++ === 0 && fail === 'pairwise') throw new Error('Judge transport failed.');
      return JSON.stringify({ winner: votes % 2 ? 'B' : 'A', reason: 'The badge is clearer.' });
    }
    if (absolute++ === 0 && fail === 'rubric') throw new Error('Judge transport failed.');
    return JSON.stringify({ checks: [{ id: 'clear', label: 'pass', reason: 'Checked the badge.' }] });
  });
  return { family: 'agy-cli', model: 'gemini-4-neon-medium', executableProfile: 'fixture', dispatch } as const;
}

test('scores six ordered votes even if a fitted structure strip cannot register', async () => {
  const input = await setup();
  const dir = join(input.out, 'runs', input.left.key, 'masks', 'removal');
  await mkdir(dir, { recursive: true });
  const removal = join(dir, 'receipts.json');
  const cropFile = '1-remove-mark-input.png';
  const groundingFile = '1-remove-mark-grounding.png';
  await Promise.all([
    writePngRgba(join(dir, cropFile), raster(28, 28, () => 200)),
    writePngRgba(join(dir, groundingFile), raster(28, 28, () => 255)),
    writeFile(removal, JSON.stringify({ routes: [{ kind: 'remove-mark', outcome: 'pixels', cropFile, groundingFile,
      measurements: { overlayAlpha: 0.5, overlayFitMae: 1 } }] })),
  ]);
  const judge = stubJudge();
  const result = await scoreAbPair({ ...input, left: { ...input.left, files: { ...input.left.files, removal } }, judge });
  expect(judge.dispatch.mock.calls.filter(([evidence]) => evidence.images[0]?.name === 'comparison.png')).toHaveLength(6);
  expect(judge.dispatch).toHaveBeenCalledTimes(8);
  expect(result).toMatchObject({ unregisteredStructureStrips: 1, unsupportedFits: 1, structure: [],
    incomplete: false, pairwiseContinuous: 1, pairwiseBasis: 'agreement' });
});

test.each(['pairwise', 'rubric'] as const)('keeps a %s transport failure incomplete', async fail => {
  const result = await scoreAbPair({ ...await setup(), judge: stubJudge(fail) });
  expect(result.incomplete).toBe(true);
  expect(result.pairwiseContinuous).toBe(fail === 'pairwise' ? null : 1);
  expect(result.attempts.filter(attempt => attempt.basis === 'incomplete')).toHaveLength(fail === 'pairwise' ? 1 : 0);
});

test('distinguishes delivery, identity, missing votes and split-vote averages', () => {
  const both = { same: false, leftDelivered: true, rightDelivered: true, attempts: [] };
  expect(computePairwiseContinuous(both)).toBeNull();
  expect(computePairwiseContinuous({ ...both, leftDelivered: false })).toBe(1);
  expect(computePairwiseContinuous({ ...both, rightDelivered: false })).toBe(-1);
  expect(computePairwiseContinuous({ ...both, leftDelivered: false, rightDelivered: false })).toBe(0);
  expect(computePairwiseContinuous({ ...both, same: true })).toBe(0);
  expect(computePairwiseContinuous({ ...both, attempts: [{ numericScore: -0.5 }, { numericScore: 0 }, { numericScore: 1 }] })).toBeCloseTo(1 / 6);
  expect(computePairwiseContinuous({ ...both, attempts: [{ numericScore: -0.5 }, { numericScore: null }, { numericScore: 1 }] })).toBeNull();
});

test('keeps flag-off rubric evidence byte-identical and adds one padded target pair only to the opt-in rubric', async () => {
  const input = await setup();
  const judgeOff = stubJudge();
  const judgeOn = stubJudge();
  await scoreAbPair({ ...input, judge: judgeOff, rubricTargetCrops: false });
  await scoreAbPair({ ...input, judge: judgeOn, rubricTargetCrops: true });
  const before = judgeOff.dispatch.mock.calls.map(([evidence]) => evidence);
  const after = judgeOn.dispatch.mock.calls.map(([evidence]) => evidence);
  const rubric = calibrationEvidence({ task, source: input.source, result: input.draft, runKey: input.id }, input.id);
  expect(before[1]).toEqual(rubric);
  expect(before[1]?.images).toHaveLength(2);
  const padded = { label: 'Target region', x: 84, y: 134, width: 92, height: 46 };
  const targetRubric = calibrationEvidence({
    task: { ...task, preservationCrops: [padded] }, source: input.source, result: input.draft, runKey: input.id,
  }, input.id);
  expect(after[1]?.images).toHaveLength(4);
  expect(after[1]).toEqual(targetRubric);
  expect(after.slice(2)).toEqual(before.slice(2));
});

test('puts the target first, deduplicates boxes and caps the rubric at five crop pairs', async () => {
  const definition = { ...task, preservationCrops: [
    { label: 'Duplicate', x: 84, y: 134, width: 92, height: 46 },
    ...Array.from({ length: 5 }, (_, x) => ({ label: 'Preserve', x, y: 0, width: 20, height: 20 })),
  ] };
  const input = await setup(definition);
  const judge = stubJudge();
  await scoreAbPair({ ...input, judge, rubricTargetCrops: true });
  const expected = calibrationEvidence({
    task: { ...task, preservationCrops: [
      { ...definition.preservationCrops[0]!, label: 'Target region' }, ...definition.preservationCrops.slice(1, 5),
    ] },
    source: input.source, result: input.draft, runKey: input.id,
  }, input.id);
  expect(judge.dispatch.mock.calls[1]?.[0]).toEqual(expected);
});

test('retains the original rubric evidence for reframing tasks', async () => {
  const definition = { ...task, category: 'framing' } as const;
  const input = await setup(definition);
  const judge = stubJudge();
  await scoreAbPair({ ...input, judge, rubricTargetCrops: true });
  expect(judge.dispatch.mock.calls[1]?.[0]).toEqual(
    calibrationEvidence({ task: definition, source: input.source, result: input.draft, runKey: input.id }, input.id));
});
