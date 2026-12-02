import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, expect, test, vi } from 'vitest';
import { GENERAL_IMAGE_HOST_PYTHON_SHA256 } from '../generalImageWorker/pythonPreludes';
import { type CalibrationJudge } from './calibrationJudge';
import { cropRgba, writePngRgba, type RgbaImage } from './imageIo';
import { armRevision, prepareArmScratch, verifyArmPacking } from './interleavedAbArms';
import { overlayGradientStrip, registerOverlayCrop } from './interleavedAbEvidence';
import { abTiming, scoreAbPair, type AbRun } from './interleavedAbScore';
import { probeArmPrograms } from './interleavedAbWorkerEntry';
import { preparePairwise } from './pairwiseJudge';
import { assertMatchingTrials, interleaveAbPasses, liveComparisonLine, parseAbOptions } from './runInterleavedAb';
import { parseCliArgs } from './run';
import type { EvalTaskDefinition, EvalTaskRunRecord, JudgeResult } from './types';

const scratch: string[] = [];
afterEach(async () => {
  await Promise.all(scratch.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

async function directory() {
  await mkdir('.tmp', { recursive: true });
  const path = await mkdtemp(resolve('.tmp', 'interleaved-ab-test-'));
  scratch.push(path);
  return path;
}

const task: EvalTaskDefinition = {
  id: 'remove', status: 'frontier', category: 'mark-removal', photoPaths: ['shop.png'],
  prompt: 'Remove the see-through text and keep the product detail.', approvedArea: 'engine-finds-it', paidCallCap: 0,
  cropBoxes: [], rubric: [{ id: 'clear', check: 'The text is gone.' }],
};
const image = (pixel: (x: number, y: number) => number, width = 12, height = 12): RgbaImage => ({
  width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, offset) => {
    const index = Math.floor(offset / 4);
    return offset % 4 === 3 ? 255 : pixel(index % width, Math.floor(index / width));
  }),
});
const signal = new AbortController().signal;

async function run(root: string, name: string, source: RgbaImage, draft: RgbaImage | null, archivedPass: boolean): Promise<AbRun> {
  const sourceFile = join(root, `${name}-source.png`);
  const draftFile = draft && join(root, `${name}-draft.png`);
  await writePngRgba(sourceFile, source);
  if (draft && draftFile) await writePngRgba(draftFile, draft);
  const judge: JudgeResult = { model: 'gemini-4-neon-medium', error: null, overallPass: archivedPass, summary: 'Archived check.',
    checks: [{ id: 'clear', pass: archivedPass, reason: 'Recorded at evaluation.' }],
    inputTokens: null, outputTokens: null, settledMicros: 0, durationMs: 5 };
  const record = { judge, selectedCandidateId: draft ? 'picked' : null, firstDraftMs: draft ? 23 : null } as EvalTaskRunRecord;
  return { key: task.id, root, archiveRevision: null, task, photoIndex: 0, record,
    files: { source: sourceFile, result: draftFile, original: null, removal: null } };
}

test('reverses consecutive passes, handles three arms and rejects unmatched trials', () => {
  expect(interleaveAbPasses(['A', 'B'], 3).map(step => step.id)).toEqual(['A1', 'B1', 'B2', 'A2', 'A3', 'B3']);
  expect(interleaveAbPasses(['A', 'B', 'C'], 3).map(step => step.id)).toEqual(['A1', 'B1', 'C1', 'C2', 'B2', 'A2', 'A3', 'B3', 'C3']);
  expect(() => assertMatchingTrials(new Map([['request#1', null]]), new Map(), 'B1')).toThrow('Missing request#1');
  expect(abTiming([null, 10, 14, 16, 20])).toEqual({ n: 4, median: 15, p90: 20 });
});

test('puts the interval and detectable difference on the same live score line', () => {
  expect(liveComparisonLine({ difference: .02, interval: [-.01, .03], detectableDifference: .05, photos: 8 }))
    .toBe('Rubric 0.0200 (90% CI [-0.0100, 0.0300], MDE 0.0500, below MDE)');
  expect(liveComparisonLine({ difference: .02, interval: null, detectableDifference: null, photos: 1 })).toBeNull();
});

test('requires a bound archive for every dry pass and rejects spend without live mode', () => {
  const args = ['--arm', 'A=HEAD', '--arm', 'B=main', '--passes', '1', '--out', '.tmp/report'];
  expect(() => parseAbOptions([...args, '--dry-run', '--saved', 'A1=/a'])).toThrow('one --saved per pass');
  expect(() => parseAbOptions([...args, '--dry-run', '--saved', 'A1=/a', '--saved', 'B1=/b', '--budget-micros', '500000'])).toThrow('Dry runs');
  expect(parseAbOptions([...args, '--dry-run', '--saved', 'B1=/b', '--saved', 'A1=/a']).schedule).toMatchObject([{ id: 'A1' }, { id: 'B1' }]);
});

test('overrules a contradictory archived rubric on identical bytes and never opens a judge', async () => {
  const out = await directory();
  const source = image((x, y) => x * 5 + y);
  const draft = image((x, y) => x * 4 + y);
  const left = await run(out, 'A', source, draft, true);
  const right = await run(out, 'B', source, draft, false);
  const getJudge = vi.fn<() => Promise<CalibrationJudge>>();
  const result = await scoreAbPair({ id: 'AB-p1-remove', pass: 1, left, right, out, getJudge, signal });
  expect(getJudge).not.toHaveBeenCalled();
  expect(result).toMatchObject({ same: true, rubric: 'tie', rubricDelta: 0, pairwise: 'tie', pairwiseBasis: 'identical', crops: [], cause: '' });
  expect(result.left.resultDigest).toBe(result.right.resultDigest);
});

test('does not hide a missing draft and emits a native review crop', async () => {
  const out = await directory();
  const source = image((x, y) => x * 5 + y);
  const left = await run(out, 'A', source, source, true);
  const right = await run(out, 'B', source, null, false);
  const result = await scoreAbPair({ id: 'AB-p1-remove', pass: 1, left, right, out, signal });
  expect(result).toMatchObject({ rubric: 'left', rubricDelta: -1, pairwise: 'left', pairwiseBasis: 'delivery', crops: ['AB-p1-remove-native-1.png'] });
  const sheet = PNG.sync.read(await readFile(join(out, result.crops[0]!)));
  expect([sheet.width, sheet.height]).toEqual([60, 24]);
  expect(sheet.data[((6 + 4) * sheet.width + 6 + 3) * 4]).toBe(19);
});

test('reveals a blurred-away seam under a fitted overlay in either judge order', () => {
  const clean = image((x, y) => 18 + 2 * y + (x < 5 ? 16 : 96));
  const source = image((x, y) => clean.data[(y * clean.width + x) * 4]! / 2 + 48);
  const smooth = image((_x, y) => 18 + 2 * y + 48);
  const roi = { x: 2, y: 2, width: 8, height: 8 };
  const fitted = cropRgba(source, roi);
  expect(registerOverlayCrop(source, fitted)).toEqual(roi);
  expect(registerOverlayCrop(image(() => 12), image(() => 12, 3, 3))).toBeNull();
  const mask = image(() => 255, roi.width, roi.height);
  const strip = overlayGradientStrip({ alpha: 0.5, crop: fitted, mask }, smooth, clean, roi);
  expect(strip.meanResidual?.[0]).toBeGreaterThan(0);
  expect(strip.meanResidual?.[1]).toBe(0);
  const plain = preparePairwise({ request: task.prompt, source, left: smooth, right: clean });
  const structured = preparePairwise({ request: task.prompt, source, left: smooth, right: clean, structure: [strip] });
  expect(plain.kind === 'compare' && plain.AB.images).toHaveLength(1);
  expect(structured.kind).toBe('compare');
  if (structured.kind !== 'compare') throw new Error('Expected comparable evidence.');
  expect(structured.AB.prompt).toContain('structure lost to blur');
  for (const order of ['AB', 'BA'] as const) expect(structured[order].images).toHaveLength(2);
  const sheets = (['AB', 'BA'] as const).map(order => PNG.sync.read(Buffer.from(structured[order].images[1]!.bytes)));
  expect(sheets[0]!.data).not.toEqual(sheets[1]!.data);
});

test('keeps an absolute-vs-pairwise split with six blind pairwise votes and native crops', async () => {
  const out = await directory();
  const source = image((x, y) => x * 5 + y);
  const left = await run(out, 'A', source, image(x => x * 5), false);
  const right = await run(out, 'B', source, image(x => x * 6), false);
  let order = 0;
  let absolute = 0;
  const dispatch = vi.fn<CalibrationJudge['dispatch']>(async evidence => {
    if (evidence.images[0]?.name === 'comparison.png') return JSON.stringify({ winner: order++ % 2 ? 'A' : 'B', reason: 'Shape is clearer.' });
    return JSON.stringify({ checks: [{ id: 'clear', label: absolute++ === 0 ? 'pass' : 'fail', reason: 'The caption was checked.' }] });
  });
  const judge: CalibrationJudge = { family: 'agy-cli', model: 'gemini-4-neon-medium', executableProfile: 'fixture', dispatch };
  const result = await scoreAbPair({ id: 'AB-p1-remove', pass: 1, left, right, judge, out, signal });
  expect(result).toMatchObject({ rubric: 'left', pairwise: 'right', split: true, incomplete: false, crops: ['AB-p1-remove-native-1.png'] });
  expect(dispatch).toHaveBeenCalledTimes(8);
  expect(await readdir(out)).toContain('AB-p1-remove-BA-comparison.png');
});

test('attests packed programs against the pinned worker status and refuses a missing or mismatched stamp', async () => {
  const packed = await probeArmPrograms();
  const revision = await armRevision('HEAD', signal);
  const stamp = GENERAL_IMAGE_HOST_PYTHON_SHA256;
  await expect(verifyArmPacking(revision, JSON.stringify(stamp), packed, signal)).resolves.toEqual(stamp);
  expect(packed.programs['remove-mark:00']?.sha256).not.toBe(packed.programs['remove-mark:11']?.sha256);
  expect(packed.programs).toHaveProperty('measured-remove-mark:11');
  const foreign = JSON.stringify({ ...stamp, 'unmixOverlayText.py': 'f'.repeat(64) });
  await expect(verifyArmPacking(revision, foreign, packed, signal)).rejects.toThrow('unmixOverlayText.py');
  await expect(verifyArmPacking(revision, null, packed, signal)).rejects.toThrow('manifest is missing');
});

test('creates an arm scratch directory even when the checked-out revision already has a .tmp folder', async () => {
  const checkout = await directory();
  await mkdir(join(checkout, '.tmp', 'tracked-evidence'), { recursive: true });
  const scratchDir = await prepareArmScratch(checkout);
  expect(scratchDir).toBe(join(checkout, '.tmp', 'ab-scratch'));
  expect(await readdir(scratchDir)).toEqual([]);
});

test('allows --attach with --image-provider none only at zero budget and still rejects paid image flags', () => {
  const pair = `http://127.0.0.1:48732#${'a'.repeat(64)}`;
  const base = ['--out', '.tmp/ab-attach-test', '--split', 'dev', '--attach', pair, '--image-cost-micros', '500000'];
  expect(parseCliArgs([...base, '--budget-micros', '0', '--image-provider', 'none'])).toMatchObject({
    attachUri: pair, budgetMicros: 0, imageProvider: 'none',
  });
  expect(() => parseCliArgs([...base, '--budget-micros', '500000', '--image-provider', 'none'])).toThrow('--image-provider requires a managed engine');
  expect(() => parseCliArgs([...base, '--budget-micros', '500000', '--image-provider', 'openai'])).toThrow('--image-provider requires a managed engine');
});
