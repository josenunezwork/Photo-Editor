import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, expect, test, vi } from 'vitest';
import { GENERAL_IMAGE_HOST_PYTHON_SHA256 } from '../generalImageWorker/pythonPreludes';
import { type CalibrationJudge } from './calibrationJudge';
import { cropRgba, writePngRgba, type RgbaImage } from './imageIo';
import { armRevision, prepareArmScratch, prepareArmTempDir, signalDetachedGroup, verifyArmPacking, type ArmName } from './interleavedAbArms';
import { overlayGradientStrip, registerOverlayCrop } from './interleavedAbEvidence';
import { abTiming, extractProviderRefusal, scoreAbPair, type AbRun } from './interleavedAbScore';
import { probeArmPrograms } from './interleavedAbWorkerEntry';
import { preparePairwise } from './pairwiseJudge';
import {
  abReportOutcome,
  abTaskCohort,
  assertMatchingTrials,
  buildAbJudgeJobs,
  buildAbPassArgs,
  countTargetBoxChangedPx,
  createAbJudgePool,
  formatAbReport,
  interleaveAbPasses,
  judgeAbPairs,
  liveComparisonLine,
  parseAbOptions,
  rerenderInterleavedAbReport,
  summarizeAbComparisons,
  type AbReportRow,
} from './runInterleavedAb';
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
  expect(liveComparisonLine({ difference: .06, interval: [-.01, .09], detectableDifference: .05, photos: 8 }, 'Pairwise'))
    .toBe('Pairwise 0.0600 (90% CI [-0.0100, 0.0900], MDE 0.0500, inconclusive)');
  expect(liveComparisonLine({ difference: -.06, interval: [-.09, -.02], detectableDifference: .05, photos: 8 }))
    .toBe('Rubric -0.0600 (90% CI [-0.0900, -0.0200], MDE 0.0500, resolved)');
});

const poolTask = (id: string): EvalTaskDefinition => ({ ...task, id });

async function poolRuns(
  root: string, names: readonly ArmName[], passes: number, taskIds: readonly string[],
  draftFor: (armIndex: number, pass: number, taskIndex: number) => RgbaImage | null,
) {
  const passRuns = new Map<string, Map<string, AbRun>>();
  for (const [armIndex, arm] of names.entries()) {
    for (let pass = 1; pass <= passes; pass++) {
      const runs = new Map<string, AbRun>();
      for (const [taskIndex, id] of taskIds.entries()) {
        const made = await run(root, `${arm}${pass}-${id}`, image((x, y) => x * 5 + y + taskIndex * 9), draftFor(armIndex, pass, taskIndex), false);
        runs.set(`${id}#1`, { ...made, key: `${id}#1`, task: poolTask(id) });
      }
      passRuns.set(`${arm}${pass}`, runs);
    }
  }
  return passRuns;
}

const distinctDraft = (armIndex: number, pass: number, taskIndex: number) =>
  image((x, y) => (x * (4 + armIndex) + y * (pass + 1) + taskIndex * 11) % 256);

function abortableDelay(ms: number, abort: AbortSignal) {
  return new Promise<void>((done, fail) => {
    if (abort.aborted) { fail(abort.reason); return; }
    const timer = setTimeout(() => { abort.removeEventListener('abort', stop); done(); }, ms);
    const stop = () => { clearTimeout(timer); fail(abort.reason); };
    abort.addEventListener('abort', stop, { once: true });
  });
}

const evidenceHash = (evidence: Parameters<CalibrationJudge['dispatch']>[0]) =>
  createHash('sha256').update(evidence.prompt).update(evidence.images[0]?.bytes ?? new Uint8Array()).digest();

// Verdicts depend only on the evidence, so call order across workers cannot change an answer.
function contentAnswer(evidence: Parameters<CalibrationJudge['dispatch']>[0]) {
  const byte = evidenceHash(evidence)[0]!;
  if (evidence.images[0]?.name === 'comparison.png') {
    return JSON.stringify({ winner: (['A', 'B', 'TIE'] as const)[byte % 3], reason: 'Compared the evidence.' });
  }
  return JSON.stringify({ checks: [{ id: 'clear', label: byte % 2 ? 'pass' : 'fail', reason: 'Checked the caption.' }] });
}

function poolJudge(delayFor: (evidence: Parameters<CalibrationJudge['dispatch']>[0]) => number) {
  const state = { inFlight: 0, peak: 0, calls: 0, opens: 0 };
  const dispatch: CalibrationJudge['dispatch'] = async (evidence, turnSignal) => {
    turnSignal.throwIfAborted();
    state.calls++;
    state.inFlight++;
    state.peak = Math.max(state.peak, state.inFlight);
    try {
      await abortableDelay(delayFor(evidence), turnSignal);
      return contentAnswer(evidence);
    } finally {
      state.inFlight--;
    }
  };
  const judge: CalibrationJudge = { family: 'agy-cli', model: 'gemini-4-neon-medium', executableProfile: 'fixture', dispatch };
  let opened: Promise<CalibrationJudge> | undefined;
  const getJudge = () => opened ??= (state.opens++, Promise.resolve(judge));
  return { state, getJudge };
}

function stripDurationMs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripDurationMs);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'durationMs').map(([key, item]) => [key, stripDurationMs(item)]));
  }
  return value;
}

test('bounds judge concurrency to the worker count and cuts the judge tail to at most 40% at three workers', async () => {
  const root = await directory();
  // One side undelivered: each pair makes one 200 ms judge call and almost no in-process image work, so the
  // timing measures the pool's scheduling rather than single-threaded sheet rendering.
  const passRuns = await poolRuns(root, ['A', 'B'], 2, ['t1', 't2', 't3'],
    (armIndex, pass, taskIndex) => armIndex === 0 ? distinctDraft(armIndex, pass, taskIndex) : null);
  const timed = async (workers: number) => {
    const evidence = await directory();
    const mock = poolJudge(() => 200);
    const start = performance.now();
    const rows = await judgeAbPairs({ names: ['A', 'B'], passes: 2, passRuns, getJudge: mock.getJudge, evidence, signal, workers });
    return { rows, wallMs: performance.now() - start, ...mock.state };
  };
  const one = await timed(1);
  const three = await timed(3);
  expect(one.peak).toBe(1);
  expect(three.peak).toBe(3);
  expect([one.rows.length, three.rows.length]).toEqual([6, 6]);
  expect([one.calls, three.calls]).toEqual([6, 6]);
  expect([one.opens, three.opens]).toEqual([1, 1]);
  expect(three.wallMs).toBeLessThanOrEqual(one.wallMs * 0.4);
  console.log(`[judge pool] wall ${Math.round(one.wallMs)} ms at 1 worker, ${Math.round(three.wallMs)} ms at 3 (${(three.wallMs / one.wallMs).toFixed(3)})`);
}, 60_000);

test('keeps rows identical to one worker, in canonical order, when judge delays finish out of order', async () => {
  const root = await directory();
  const draftFor = (armIndex: number, pass: number, taskIndex: number) => {
    if (armIndex === 1 && pass === 2 && taskIndex === 1) return null;
    return distinctDraft(taskIndex === 0 && armIndex === 2 ? 0 : armIndex, pass, taskIndex);
  };
  const names = ['A', 'B', 'C'] as const;
  const passRuns = await poolRuns(root, names, 2, ['t1', 't2'], draftFor);
  const delay = (evidence: Parameters<CalibrationJudge['dispatch']>[0]) => 5 + evidenceHash(evidence)[1]! % 56;
  const rowsAt = async (workers: number) => judgeAbPairs({
    names, passes: 2, passRuns, getJudge: poolJudge(delay).getJudge, evidence: await directory(), signal, workers,
  });
  const serial = await rowsAt(1);
  const pooled = await rowsAt(3);
  expect(pooled.map(row => row.id)).toEqual([
    'AB-p1-t1-photo-1', 'AB-p1-t2-photo-1', 'AB-p2-t1-photo-1', 'AB-p2-t2-photo-1',
    'AC-p1-t1-photo-1', 'AC-p1-t2-photo-1', 'AC-p2-t1-photo-1', 'AC-p2-t2-photo-1',
    'BC-p1-t1-photo-1', 'BC-p1-t2-photo-1', 'BC-p2-t1-photo-1', 'BC-p2-t2-photo-1',
  ]);
  const bases = pooled.map(row => row.pairwiseBasis);
  expect(bases.filter(basis => basis === 'identical')).toHaveLength(2);
  expect(bases.filter(basis => basis === 'delivery')).toHaveLength(2);
  expect(bases.filter(basis => basis === 'agreement' || basis === 'abstain')).toHaveLength(8);
  expect(stripDurationMs(pooled)).toEqual(stripDurationMs(serial));
}, 60_000);

test('stops the judge pool on a source mismatch without unhandled rejections or new dispatches', async () => {
  const root = await directory();
  const passRuns = await poolRuns(root, ['A', 'B'], 3, ['t1', 't2', 't3'], distinctDraft);
  const broken = passRuns.get('B1')!.get('t2#1')!;
  const wrongSource = join(root, 'wrong-source.png');
  await writePngRgba(wrongSource, image((x, y) => 200 - x - y));
  passRuns.get('B1')!.set('t2#1', { ...broken, files: { ...broken.files, source: wrongSource } });
  const unhandled: unknown[] = [];
  const collect = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', collect);
  let abortedAt: number | null = null;
  let realAfterAbort = 0;
  const realDispatches = new Set<string>();
  const judge: CalibrationJudge = {
    family: 'agy-cli', model: 'gemini-4-neon-medium', executableProfile: 'fixture',
    async dispatch(evidence, turnSignal) {
      turnSignal.throwIfAborted();
      if (abortedAt !== null) realAfterAbort++;
      realDispatches.add(evidenceHash(evidence).toString('hex'));
      turnSignal.addEventListener('abort', () => { abortedAt ??= performance.now(); }, { once: true });
      await abortableDelay(150, turnSignal);
      return contentAnswer(evidence);
    },
  };
  try {
    await expect(judgeAbPairs({
      names: ['A', 'B'], passes: 3, passRuns, getJudge: async () => judge, evidence: await directory(), signal, workers: 3,
    })).rejects.toThrow(/Unmatched requests or source bytes for AB-p1-t2-photo-1/);
    await new Promise(done => setTimeout(done, 25));
    expect(unhandled).toEqual([]);
    expect(realAfterAbort).toBe(0);
    // Only the two sibling jobs already running may have reached the judge; the queued ones never start.
    expect(realDispatches.size).toBeLessThanOrEqual(2);
  } finally {
    process.off('unhandledRejection', collect);
  }
});

test('validates --judge-workers as an integer from 1 to 4 and defaults to 3', () => {
  const base = ['--arm', 'A=HEAD', '--arm', 'B=main', '--passes', '1', '--out', '.tmp/report', '--dry-run', '--saved', 'A1=/a', '--saved', 'B1=/b'];
  expect(parseAbOptions(base).judgeWorkers).toBe(3);
  for (const workers of [1, 2, 3, 4]) expect(parseAbOptions([...base, '--judge-workers', String(workers)]).judgeWorkers).toBe(workers);
  for (const bad of ['0', '5', 'x', '-1', '1.5', '', ' 2', '02x']) {
    expect(() => parseAbOptions([...base, `--judge-workers=${bad}`]), bad).toThrow('--judge-workers');
  }
  expect(() => parseAbOptions(['--rerender', '/a', '--out', '/b', '--judge-workers', '0'])).toThrow('--judge-workers');
  expect(() => parseAbOptions(['--rerender', '/a', '--out', '/b', '--judge-during-engine'])).toThrow('--rerender');
});

test('overlaps pass judging only with a codex-cli planner, starts pass 1 while pass 2 runs, and holds two in flight', async () => {
  const live = [
    '--arm', 'A=HEAD', '--arm', 'B=HEAD', '--passes', '2', '--live', '--census-dev', '--out', '.tmp/live-overlap', '--budget-micros', '0',
    '--image', 'A=img-a', '--image', 'B=img-b', '--sam-python', '/bin/true', '--sam-checkpoint', '/tmp/sam.pt', '--sam-code-root', '/tmp/sam',
  ];
  expect(parseAbOptions(live).judgeDuringEngine).toBe(false);
  expect(parseAbOptions([...live, '--planner-provider', 'codex-cli', '--judge-during-engine']).judgeDuringEngine).toBe(true);
  expect(() => parseAbOptions([...live, '--judge-during-engine'])).toThrow('agy-cli');
  expect(() => parseAbOptions([...live, '--planner-provider', 'agy-cli', '--judge-during-engine'])).toThrow('agy-cli');

  const root = await directory();
  const names = ['A', 'B'] as const;
  const passRuns = await poolRuns(root, names, 2, ['t1', 't2', 't3', 't4'], distinctDraft);
  const mock = poolJudge(() => 40);
  const evidence = await directory();
  const pool = createAbJudgePool({ getJudge: mock.getJudge, evidence, signal, limit: 2 });
  pool.enqueue(buildAbJudgeJobs(names, [1], passRuns));
  // Pass 2 is still "running": hold it until pass-1 judging is visibly under way.
  while (mock.state.peak < 2) await new Promise(done => setTimeout(done, 5));
  await new Promise(done => setTimeout(done, 50));
  const startedBeforePass2 = mock.state.calls;
  const peakDuringEngine = mock.state.peak;
  const overlapped = await judgeAbPairs({ names, passes: 2, passRuns, getJudge: mock.getJudge, evidence, signal, workers: 3 }, pool);
  const serial = await judgeAbPairs({ names, passes: 2, passRuns, getJudge: poolJudge(() => 1).getJudge, evidence: await directory(), signal, workers: 1 });
  expect(startedBeforePass2).toBeGreaterThan(0);
  expect(peakDuringEngine).toBe(2);
  expect(mock.state.peak).toBeLessThanOrEqual(3);
  expect(stripDurationMs(overlapped)).toEqual(stripDurationMs(serial));

  const unhandled: unknown[] = [];
  const collect = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', collect);
  try {
    const slow = poolJudge(() => 5_000);
    const stopped = createAbJudgePool({ getJudge: slow.getJudge, evidence: await directory(), signal, limit: 2 });
    stopped.enqueue(buildAbJudgeJobs(names, [1, 2], passRuns));
    while (slow.state.inFlight < 2) await new Promise(done => setTimeout(done, 5));
    const callsAtAbort = slow.state.calls;
    const started = performance.now();
    await stopped.abortAndSettle(new Error('engine boom'));
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(slow.state.inFlight).toBe(0);
    await new Promise(done => setTimeout(done, 25));
    expect(slow.state.calls).toBe(callsAtAbort);
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', collect);
  }
}, 60_000);

test('requires a bound archive for every dry pass and rejects spend without live mode', () => {
  const args = ['--arm', 'A=HEAD', '--arm', 'B=main', '--passes', '1', '--out', '.tmp/report'];
  expect(() => parseAbOptions([...args, '--dry-run', '--saved', 'A1=/a'])).toThrow('one --saved per pass');
  expect(() => parseAbOptions([...args, '--dry-run', '--saved', 'A1=/a', '--saved', 'B1=/b', '--budget-micros', '500000'])).toThrow('Dry runs');
  expect(parseAbOptions([...args, '--dry-run', '--saved', 'B1=/b', '--saved', 'A1=/a']).schedule).toMatchObject([{ id: 'A1' }, { id: 'B1' }]);
  expect(parseAbOptions([...args, '--dry-run', '--saved', 'B1=/b', '--saved', 'A1=/a']).values['rubric-target-crops']).toBeFalsy();
  expect(parseAbOptions([...args, '--dry-run', '--saved', 'B1=/b', '--saved', 'A1=/a', '--rubric-target-crops'])
    .values['rubric-target-crops']).toBe(true);
  expect(() => parseAbOptions(['--rerender', '/a', '--out', '/b', '--rubric-target-crops'])).toThrow('--rerender');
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

test('reports incomplete judge evidence after an ordered vote transport error', async () => {
  const out = await directory();
  const source = image((x, y) => x * 5 + y);
  const left = await run(out, 'A', source, image(x => x * 5), false);
  const right = await run(out, 'B', source, image(x => x * 6), false);
  let votes = 0;
  const dispatch = vi.fn<CalibrationJudge['dispatch']>(async evidence => {
    if (evidence.images[0]?.name !== 'comparison.png') {
      return JSON.stringify({ checks: [{ id: 'clear', label: 'pass', reason: 'Checked the caption.' }] });
    }
    if (votes++ === 0) throw new Error('Judge transport failed.');
    return JSON.stringify({ winner: 'TIE', reason: 'Both satisfy the request.' });
  });
  const judge: CalibrationJudge = { family: 'agy-cli', model: 'gemini-4-neon-medium', executableProfile: 'fixture', dispatch };
  const row = await scoreAbPair({ id: 'AB-p1-remove', pass: 1, left, right, judge, out, signal });
  expect(votes).toBe(6);
  expect(abReportOutcome([row], true, false)).toEqual({ complete: false, verdict: 'Judge evidence is incomplete' });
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

function makeSyntheticChecks(pattern: 'ppp' | 'ffp' | 'fff') {
  const ids = ['target-gone', 'surface-continuous', 'preserved'] as const;
  const checks = ids.map((id, index) => ({
    id,
    label: pattern[index] === 'p' ? 'pass' as const : 'fail' as const,
    reason: 'Fixture verdict.',
  }));
  const passed = checks.filter(check => check.label === 'pass').length;
  return {
    passed,
    checks,
    model: 'gemini-4-neon-medium',
    credit: passed / ids.length,
  };
}

function makeAbRow(
  taskId: string,
  pass: number,
  leftPattern: 'ppp' | 'ffp' | 'fff' | null,
  rightPattern: 'ppp' | 'ffp' | 'fff' | null,
  same = false,
): AbReportRow {
  const leftAbs = same || !leftPattern ? null : makeSyntheticChecks(leftPattern);
  const rightAbs = same || !rightPattern ? null : makeSyntheticChecks(rightPattern);
  const rubricDelta = same ? 0 : leftAbs && rightAbs ? rightAbs.credit - leftAbs.credit : null;
  const side = (arm: 'A' | 'B') => ({
    archive: `/dev/null/pass-${arm}${pass}`,
    archiveRevision: 'a'.repeat(40),
    runKey: taskId,
    receipt: `runs/${taskId}.json`,
    selectedCandidateId: 'candidate-1',
    result: `runs/${taskId}/result.png`,
    resultDigest: same ? `same-${taskId}` : `${arm}-${taskId}-${pass}`,
    firstDraftMs: 100,
    terminalMs: 200,
    deliveryBasis: 'accepted',
    terminalReason: 'accepted',
    route: null,
    layers: [],
    removalReceipts: null,
  });
  return {
    id: `AB-p${pass}-${taskId}-photo-1`,
    pass,
    task: taskId,
    photoIndex: 0,
    sourceDigest: `source-${taskId}`,
    same,
    left: side('A'),
    right: side('B'),
    rubric: rubricDelta === null ? null : rubricDelta === 0 ? 'tie' : rubricDelta > 0 ? 'right' : 'left',
    rubricDelta,
    absolute: { left: leftAbs, right: rightAbs },
    pairwise: same ? 'tie' : null,
    pairwiseBasis: same ? 'identical' : 'offline',
    attempts: [],
    split: false,
    crops: [],
    structure: [],
    unsupportedFits: 0,
    cause: '',
    incomplete: false,
  } as unknown as AbReportRow;
}

test('splits core C01–C10 from canary C11–C24 and flags a -3/30 core target-gone regression hidden by a -1/30 aggregate', () => {
  expect(abTaskCohort('C01-b225078b27f99a85')).toBe('core');
  expect(abTaskCohort('C10-4253b553219d30fa')).toBe('core');
  expect(abTaskCohort('C11-7c60f17b5319e290')).toBe('canary');
  expect(abTaskCohort('C24-48bd8b56338a1380')).toBe('canary');
  expect(abTaskCohort('T4-mailbox-text-04')).toBe('other');

  // Fixture shaped like abrun2: 3 passes over C01..C10 (core) + C11..C24 (canary, identical).
  // C02: A ppp / B ffp on 3 passes (-3 target-gone, -3 surface-continuous, 0 preserved, -2/3 each = -2 aggregate).
  // C10: A fff / B ffp on 3 passes (0 target-gone, 0 surface-continuous, +3 preserved, +1/3 each = +1 aggregate).
  // C01: A ppp / B ppp on 3 passes; C03..C09: A ffp / B ffp on 3 passes.
  // Net core: target-gone A 6/30 vs B 3/30 (-3/30 regression); preserved A 27/30 vs B 30/30 (+3/30, not zeroed);
  // core aggregate sum = -2 + 1 = -1 across 30 core rows (-1/30 = -0.0333).
  const rows: AbReportRow[] = [];
  for (let pass = 1; pass <= 3; pass++) {
    for (let index = 1; index <= 24; index++) {
      const id = `C${String(index).padStart(2, '0')}-fixture`;
      if (index >= 11) {
        rows.push(makeAbRow(id, pass, null, null, true));
      } else if (index === 2) {
        rows.push(makeAbRow(id, pass, 'ppp', 'ffp'));
      } else if (index === 10) {
        rows.push(makeAbRow(id, pass, 'fff', 'ffp'));
      } else if (index === 1) {
        rows.push(makeAbRow(id, pass, 'ppp', 'ppp'));
      } else {
        rows.push(makeAbRow(id, pass, 'ffp', 'ffp'));
      }
    }
  }

  const [comparison] = summarizeAbComparisons(rows);
  expect(comparison).toBeDefined();
  const core = comparison!.cohorts.core!;
  const canary = comparison!.cohorts.canary!;
  expect(core.total).toBe(30);
  expect(canary.total).toBe(42);
  expect(canary.identical).toBe(42);

  const coreTargetGone = core.checks.find(check => check.id === 'target-gone')!;
  const coreSurface = core.checks.find(check => check.id === 'surface-continuous')!;
  const corePreserved = core.checks.find(check => check.id === 'preserved')!;
  expect(coreTargetGone).toMatchObject({ leftPassed: 6, rightPassed: 3, deltaPassed: -3, total: 30, regression: true });
  expect(coreSurface).toMatchObject({ leftPassed: 6, rightPassed: 3, deltaPassed: -3, total: 30, regression: true });
  // Preserved is reported unconditioned and never zeroed.
  expect(corePreserved).toMatchObject({ leftPassed: 27, rightPassed: 30, deltaPassed: 3, total: 30, regression: false });
  expect(core.aggregateDeltaSum).toBeCloseTo(-1, 6);
  expect(core.aggregate.estimate?.difference).toBeCloseTo(-1 / 30, 6);

  const rendered = formatAbReport({
    verdict: 'Scored 72 pairs',
    offline: false,
    revisions: { A: 'a'.repeat(40), B: 'b'.repeat(40) },
    order: ['A1', 'B1', 'B2', 'A2', 'A3', 'B3'],
    judge: 'gemini-4-neon-medium',
    arms: {
      A: { delivered: 72, count: 72, firstDraftMs: abTiming([100]), terminalMs: abTiming([200]) },
      B: { delivered: 72, count: 72, firstDraftMs: abTiming([100]), terminalMs: abTiming([200]) },
    },
    rows,
  });
  const lines = rendered.markdown.split('\n');
  const headlineIdx = lines.findIndex(line => line.includes('Headline core C01–C10 target-gone'));
  const aggregateIdx = lines.findIndex(line => line.includes('Aggregate rubric'));
  expect(headlineIdx).toBeGreaterThan(-1);
  expect(aggregateIdx).toBeGreaterThan(headlineIdx);
  expect(lines[headlineIdx]).toContain('A 6/30 vs B 3/30');
  expect(lines[headlineIdx]).toContain('-3/30');
  expect(lines[headlineIdx]).toContain('regression');
  expect(lines[headlineIdx]).toContain('Canary (C11–C24): 42/42 identical');
  expect(rendered.markdown).toContain('| AB | Core (C01–C10) | target-gone | A 6/30 | B 3/30 | -3/30 (regression) |');
  expect(rendered.markdown).toContain('| AB | Core (C01–C10) | preserved | A 27/30 | B 30/30 | +3/30 (gain) |');
  expect(rendered.markdown).toContain('| AB | Canary (C11–C24) | target-gone | — (42/42 identical) |');
});

test('computes targetBoxChangedPx as information only and rerenders archived reports offline without a judge', async () => {
  const source = image((x, y) => (x + y) * 3, 16, 16);
  const edited = image((x, y) => (x >= 4 && x < 8 && y >= 4 && y < 7 ? 240 : (x + y) * 3), 16, 16);
  const changed = countTargetBoxChangedPx(source, edited, [{ x: 4, y: 4, width: 4, height: 3 }]);
  expect(changed).toBe(12);
  expect(countTargetBoxChangedPx(source, edited, [{ x: 0, y: 0, width: 4, height: 4 }])).toBe(0);
  expect(countTargetBoxChangedPx(source, null, [{ x: 4, y: 4, width: 4, height: 3 }])).toBeNull();

  const root = await directory();
  const archiveDir = join(root, 'archive');
  const outDir = join(root, 'rerendered');
  await mkdir(join(archiveDir, 'pass-A1', 'runs', 'C02-fixture'), { recursive: true });
  await mkdir(join(archiveDir, 'pass-B1', 'runs', 'C02-fixture'), { recursive: true });
  await writePngRgba(join(archiveDir, 'pass-A1', 'runs', 'C02-fixture', 'source.png'), source);
  await writePngRgba(join(archiveDir, 'pass-A1', 'runs', 'C02-fixture', 'result.png'), edited);
  await writePngRgba(join(archiveDir, 'pass-B1', 'runs', 'C02-fixture', 'source.png'), source);
  await writePngRgba(join(archiveDir, 'pass-B1', 'runs', 'C02-fixture', 'result.png'), source);
  const taskFile = join(root, 'tasks.json');
  await writeFile(taskFile, JSON.stringify({
    version: 1,
    defaultPhotoRoot: root,
    tasks: [{
      id: 'C02-fixture',
      status: 'frontier',
      split: 'dev',
      category: 'overlay-text',
      photoPaths: ['source.png'],
      prompt: 'Remove the mark.',
      approvedArea: 'engine-finds-it',
      evaluationTargetBoxes: [{ x: 4, y: 4, width: 4, height: 3 }],
      cropBoxes: [{ label: 'mark', x: 4, y: 4, width: 4, height: 3 }],
      paidCallCap: 0,
      rubric: [
        { id: 'target-gone', check: 'Gone.' },
        { id: 'surface-continuous', check: 'Smooth.' },
        { id: 'preserved', check: 'Intact.' },
      ],
    }],
  }));
  const row = {
    ...makeAbRow('C02-fixture', 1, 'ppp', 'ffp'), pairwise: 'left', pairwiseBasis: 'agreement',
    attempts: [{ basis: 'agreement', votes: [
      { preference: 'left', vote: { winner: 'A' } }, { preference: 'left', vote: { winner: 'B' } },
    ] }],
  };
  const split = {
    ...makeAbRow('fixture-split', 1, 'ppp', 'ppp'), pairwiseBasis: 'abstain',
    attempts: [{ basis: 'split', numericScore: 1, votes: [
      { preference: 'left', vote: { winner: 'A' } }, { preference: 'tie', vote: { winner: 'TIE' } },
    ] }],
  };
  const delivered = makeAbRow('fixture-delivery', 1, 'ppp', null);
  const delivery = { ...delivered, right: { ...delivered.right, resultDigest: null, result: null },
    pairwise: 'left', pairwiseBasis: 'delivery' };
  const skipped = { ...makeAbRow('fixture-unregistered', 1, 'ppp', 'ppp'), pairwiseBasis: 'unregistered overlay', unsupportedFits: 1 };
  await writeFile(join(archiveDir, 'report.json'), JSON.stringify({
    verdict: 'Archived run',
    offline: false,
    revisions: { A: 'a'.repeat(40), B: 'b'.repeat(40) },
    order: ['A1', 'B1'],
    judge: 'gemini-4-neon-medium',
    arms: {
      A: { delivered: 1, count: 1, firstDraftMs: abTiming([100]), terminalMs: abTiming([200]) },
      B: { delivered: 1, count: 1, firstDraftMs: abTiming([100]), terminalMs: abTiming([200]) },
    },
    rows: [row, split, delivery, skipped],
  }));

  expect(parseAbOptions(['--rerender', archiveDir, '--out', outDir]).values.rerender).toBe(archiveDir);
  const result = await rerenderInterleavedAbReport({ sourceDir: archiveDir, outDir, tasksFile: taskFile });
  expect(result.rows[0]?.targetBoxChangedPx).toEqual({ left: 12, right: 0 });
  const md = await readFile(join(outDir, 'report.md'), 'utf8');
  const json = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8'));
  expect(json).toMatchObject({ pairwiseScoring: 'order-balanced-continuous-v1', rubricEvidence: 'preservation-only' });
  expect(result.rows.map(row => row.pairwiseContinuous)).toEqual([-1, -0.5, -1, null]);
  expect(result.rows[1]?.attempts[0]?.numericScore).toBe(-0.5);
  expect(result.rows[3]).toMatchObject({ unregisteredStructureStrips: 1, pairwiseBasis: 'unregistered overlay' });
  expect(result.comparisons[0]).toMatchObject({ pairwise: { observed: 3, total: 4 },
    pairwiseLegacy: { observed: 2, total: 4 }, pairwiseDeliveryCount: 1, pairwiseSlots: { A: 2, B: 1, TIE: 1 } });
  expect(md).toMatch(/Pairwise continuous .*90% CI .*MDE.*\[3\/4, 3 photos, 1 delivery\]/);
  expect(md).toMatch(/Pairwise legacy majority .*\[2\/4, 2 photos\]/);
  expect(md).toContain('Pairwise slot counts (diagnostic): A 2 / B 1 / TIE 1');
  expect(md).toContain('Target box changed px (info)');
  expect(md).toContain('| 12 / 0 |');
  expect(md).toContain('Headline core C01–C10 target-gone: A 1/1 vs B 0/1 (delta -1/1, -1.0000, regression)');
});

test('accepts --budget-micros 0 in live mode, omits --stop-on-provider-refusal by default, records refusals, and tolerates exited macOS EPERM', async () => {
  const parsed = parseAbOptions([
    '--arm', 'A=HEAD', '--arm', 'B=HEAD', '--passes', '1', '--live', '--census-dev',
    '--out', '.tmp/live-zero', '--budget-micros', '0',
    '--rubric-target-crops',
    '--image', 'A=img-a', '--image', 'B=img-b',
    '--sam-python', '/bin/true', '--sam-checkpoint', '/tmp/sam.pt', '--sam-code-root', '/tmp/sam',
  ]);
  expect(parsed.budget).toBe(0);
  expect(parsed.values['rubric-target-crops']).toBe(true);

  const defaultPassArgs = buildAbPassArgs({
    runPath: '.tmp/live-zero/pass-A1', out: '.tmp/live-zero', stepId: 'A1', taskIds: ['C01-a'],
    customTasks: true, taskFile: 'scripts/engine-eval/censusDevTasks.json', budget: 0,
    stopOnProviderRefusal: false, removal: null, nearMiss: null,
  });
  expect(defaultPassArgs).not.toContain('--stop-on-provider-refusal');
  expect(defaultPassArgs).toContain('--image-provider');
  expect(defaultPassArgs).toContain('none');

  const optInPassArgs = buildAbPassArgs({
    runPath: '.tmp/live-zero/pass-A1', out: '.tmp/live-zero', stepId: 'A1', taskIds: ['C01-a'],
    customTasks: true, taskFile: 'scripts/engine-eval/censusDevTasks.json', budget: 0,
    stopOnProviderRefusal: true, removal: null, nearMiss: null,
  });
  expect(optInPassArgs).toContain('--stop-on-provider-refusal');

  const out = await directory();
  const source = image((x, y) => x * 5 + y);
  const left = await run(out, 'A', source, null, false);
  const right = await run(out, 'B', source, image((x, y) => x * 4 + y), true);
  (left.record as { modelRefusal?: { role: string; kind: string } }).modelRefusal = { role: 'planner', kind: 'provider-refused' };
  expect(extractProviderRefusal(left.record)).toBe('planner:provider-refused');
  const pair = await scoreAbPair({ id: 'AB-p1-refusal', pass: 1, left, right, out, signal });
  expect(pair.left.providerRefusal).toBe('planner:provider-refused');
  expect(pair.cause).toContain('left refusal (planner:provider-refused)');

  const eperm = Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
  expect(() => signalDetachedGroup({ pid: 42, exitCode: 0, signalCode: null }, 'SIGTERM', () => { throw eperm; })).not.toThrow();
  expect(() => signalDetachedGroup({ pid: 42, exitCode: null, signalCode: null }, 'SIGTERM', () => { throw eperm; })).toThrow('kill EPERM');
});

test('defaults live A/B planner and critic to agy-cli Gemini 4 Hydrogen low, supports codex-cli override, and prints the planner in report.md', async () => {
  const base = [
    '--arm', 'A=HEAD', '--arm', 'B=HEAD', '--passes', '1', '--live', '--census-dev',
    '--out', '.tmp/live-planner', '--budget-micros', '0',
    '--image', 'A=img-a', '--image', 'B=img-b',
    '--sam-python', '/bin/true', '--sam-checkpoint', '/tmp/sam.pt', '--sam-code-root', '/tmp/sam',
  ];
  expect(parseAbOptions(base).planner).toEqual({ provider: 'agy-cli', model: 'gemini-4-hydrogen-low' });
  expect(parseAbOptions([...base, '--planner-provider', 'codex-cli']).planner).toEqual({ provider: 'codex-cli', model: 'gpt-6.2-sol' });
  expect(() => parseAbOptions([...base, '--planner-provider', 'openai'])).toThrow('Invalid --planner-provider');

  const rendered = formatAbReport({
    verdict: 'Scored 1 pair',
    offline: false,
    revisions: { A: 'a'.repeat(40), B: 'b'.repeat(40) },
    order: ['A1', 'B1'],
    planner: 'codex-cli/gpt-6.2-sol',
    judge: 'gemini-4-neon-medium',
    arms: {
      A: { delivered: 1, count: 1, firstDraftMs: abTiming([100]), terminalMs: abTiming([200]) },
      B: { delivered: 1, count: 1, firstDraftMs: abTiming([100]), terminalMs: abTiming([200]) },
    },
    rows: [makeAbRow('C01-a', 1, 'ppp', 'ppp')],
  });
  expect(rendered.markdown).toContain('Planner/critic: codex-cli/gpt-6.2-sol. Judge: gemini-4-neon-medium.');

  const tempDir = await prepareArmTempDir('A');
  scratch.push(tempDir);
  expect(tempDir.startsWith(resolve('.'))).toBe(false);
});
