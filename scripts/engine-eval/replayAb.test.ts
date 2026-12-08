import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { alpha8ToRgba, readImageRgba, writePngRgba, type RgbaImage } from './imageIo';
import {
  armChildEnv,
  assertImageMatchesArm,
  assertPrivateOutDir,
  bakedPythonProbeArgs,
  loadCaptureBank,
  parseReplayAbArgs,
  replayAbPath,
  replayCapturesInProcess,
  runReplayAb,
  type BankCapture,
  type ReplayAbArm,
} from './replayAb';
import { renderReplayAbMarkdown, replayAbExitCode, REPLAY_AB_NO_EVIDENCE } from './replayAbReport';

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await replayAbPath(await mkdtemp(join(tmpdir(), 'replay-ab-')));
  tempDirs.push(dir);
  return dir;
}

const EDGE = 64;
const MARK = { x: 24, y: 24, width: 14, height: 16 };
const SURFACE = [120, 130, 110] as const;
/** The mark colour tells the fixture backend how arm B should behave on that capture. */
const MARKS = { same: [220, 32, 32], better: [32, 220, 32], worse: [32, 32, 220], refuse: [220, 220, 32] } as const;
type Behaviour = keyof typeof MARKS;

function synthetic(mark: readonly number[] | null): RgbaImage {
  const data = new Uint8Array(EDGE * EDGE * 4);
  for (let y = 0; y < EDGE; y += 1) {
    for (let x = 0; x < EDGE; x += 1) {
      const inMark = mark && x >= MARK.x && x < MARK.x + MARK.width && y >= MARK.y && y < MARK.y + MARK.height;
      data.set([...(inMark ? mark : SURFACE), 255], (y * EDGE + x) * 4);
    }
  }
  return { width: EDGE, height: EDGE, data };
}

interface CaptureSpec {
  readonly id: string;
  readonly behaviour: Behaviour;
  readonly split?: 'tune' | 'check';
  readonly truth?: boolean;
  readonly engineRevision?: string;
  readonly rankPick?: { turnIndex: number; winnerSourceKind: string };
}

/** Writes one capture as run `<root>/runs/<runKey>` of a receipt directory, the layout the frozen solver reads. */
async function writeCapture(root: string, runKey: string, spec: CaptureSpec) {
  const runDir = join(root, 'runs', runKey);
  await mkdir(join(runDir, 'programs'), { recursive: true });
  await mkdir(join(runDir, 'mattes'), { recursive: true });
  await writePngRgba(join(runDir, 'source.png'), synthetic(MARKS[spec.behaviour]));
  if (spec.truth) await writePngRgba(join(runDir, 'truth.png'), synthetic(null));
  const program: LayerProgram = {
    programId: spec.id, sourceSha256: 'f'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'i1', layerId: 'mark', say: 'Remove the mark.' }], queries: [],
    pre: [{ id: 'mark', kind: 'patch', where: { pick: 1 }, protect: { pick: 2 }, detail: 'none',
      source: { op: 'remove-mark', params: { left: 3750, top: 3750, right: 5938, bottom: 6250, inpaintQualified: false } } }],
    reframe: null, post: [], attempts: [],
  };
  await writeFile(join(runDir, 'programs', '1.json'), JSON.stringify(program));
  const alpha = new Uint8Array(EDGE * EDGE);
  for (let y = MARK.y; y < MARK.y + MARK.height; y += 1) alpha.fill(255, y * EDGE + MARK.x, y * EDGE + MARK.x + MARK.width);
  await writePngRgba(join(runDir, 'mattes', 'mark.png'), alpha8ToRgba(EDGE, EDGE, alpha));
  await writeFile(join(root, 'runs', `${runKey}.json`), JSON.stringify({
    schemaVersion: 1, runKey, taskId: runKey, prompt: 'Remove the mark.', sourceWidth: EDGE, sourceHeight: EDGE,
    workingWidth: EDGE, workingHeight: EDGE, approvedArea: { kind: 'boxes', boxes: [MARK] },
    sourceFile: `runs/${runKey}/source.png`, resultFile: null,
    capturedReplay: {
      programs: [{ turnIndex: 1, mode: 'plan', file: `runs/${runKey}/programs/1.json` }],
      mattes: [{ layerId: 'mark', section: 'pre', file: `runs/${runKey}/mattes/mark.png`, roi: MARK,
        workingSize: { width: EDGE, height: EDGE }, reliable: true }],
      rankPicks: spec.rankPick ? [{ turnIndex: spec.rankPick.turnIndex, layerId: 'mark', winner: 'A',
        winnerSourceKind: spec.rankPick.winnerSourceKind, ranking: ['A'], candidateLabels: ['A'],
        candidateSourceKinds: { A: spec.rankPick.winnerSourceKind }, reason: 'Captured pick.' }] : [],
    },
  }));
}

const BANK: readonly CaptureSpec[] = [
  { id: 'tie-1', behaviour: 'same', engineRevision: 'abc1234' },
  { id: 'tie-2', behaviour: 'same', engineRevision: 'abc1234' },
  { id: 'gain', behaviour: 'better', truth: true, engineRevision: 'abc1234' },
  { id: 'loss', behaviour: 'worse', truth: true, engineRevision: 'abc1234' },
  { id: 'refusal', behaviour: 'refuse', engineRevision: 'abc1234' },
  // Old capture whose rank pick predates the replayed program turn.
  { id: 'stale-pick', behaviour: 'same', engineRevision: 'dead123', rankPick: { turnIndex: 0, winnerSourceKind: 'fill:match-ring' } },
  // Fresh pick that disagrees with the source the program names.
  { id: 'pick-differs', behaviour: 'same', engineRevision: 'abc1234', rankPick: { turnIndex: 1, winnerSourceKind: 'inpaint:lama' } },
  { id: 'check-loss', behaviour: 'worse', truth: true, split: 'check', engineRevision: 'abc1234' },
];

async function writeBank(specs: readonly CaptureSpec[] = BANK): Promise<string> {
  const bank = join(await tempDir(), 'bank');
  await mkdir(bank, { recursive: true });
  // Shared layout: every capture is the run named by its id inside the one bank directory.
  for (const spec of specs) await writeCapture(bank, spec.id, spec);
  await writeFile(join(bank, 'manifest.json'), JSON.stringify({ schemaVersion: 1, captures: specs.map((spec, index) => ({
    captureId: spec.id, taskFamily: 'overlay-text', sourceSha256: index.toString(16).padStart(64, '0'),
    engineRevision: spec.engineRevision, split: spec.split ?? 'tune', ...(spec.truth ? { truthFile: `runs/${spec.id}/truth.png` } : {}),
  })) }));
  return bank;
}

/** Fixture backend: no Docker and no model. `candidate` switches on the per-capture behaviour the mark colour encodes. */
function fixtureWorker(candidate: boolean) {
  const forbidden = vi.fn(async (): Promise<never> => {
    throw new Error('Model and paid worker routes must never be called during paired replay.');
  });
  const runLayerSource: NonNullable<GeneralImageWorkerPort['runLayerSource']> = async request => {
    if (request.kind !== 'remove-mark') return { kind: 'refused', sourceKind: `inpaint:${request.kind}`, reason: 'Not in the fixture.' };
    const data = decodeGeneralImagePixels(request.crop)!;
    const alpha = Buffer.from(request.alpha8Base64, 'base64');
    const first = alpha.findIndex(Boolean) * 4;
    const behaviour = (Object.keys(MARKS) as Behaviour[]).find(key => MARKS[key].every((value, c) => data[first + c] === value)) ?? 'same';
    if (candidate && behaviour === 'refuse') return { kind: 'refused', sourceKind: 'op:remove-mark', reason: 'Fixture refusal.' };
    const fill = candidate && behaviour === 'better' ? SURFACE : candidate && behaviour === 'worse' ? [60, 60, 200] : [110, 118, 100];
    for (let i = 0; i < alpha.length; i += 1) if (alpha[i]) data.set([...fill, 255], i * 4);
    return { kind: 'pixels', pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, data)!, summary: 'Removed.', measurements: {} };
  };
  const worker: GeneralImageWorkerPort = { status: forbidden, propose: forbidden, experiment: forbidden, imageEdit: forbidden, cancel: forbidden, runLayerSource };
  return { worker, forbidden };
}

function fixtureArm(name: string, revision: string, candidate: boolean, outDir: string) {
  const { worker, forbidden } = fixtureWorker(candidate);
  const arm: ReplayAbArm = {
    revision, imageId: 'sha256:fixture',
    run: captures => replayCapturesInProcess({
      captures, worker, outDir: join(outDir, `arm-${name}`), dockerImageId: 'sha256:fixture', memory: '512m',
      signal: new AbortController().signal,
    }),
  };
  return { arm, forbidden };
}

const BASE = 'a'.repeat(40);
const LANE = 'b'.repeat(40);

async function pairedRun(captures: readonly BankCapture[], outDir: string, candidateB: boolean) {
  const A = fixtureArm('A', BASE, false, outDir);
  const B = fixtureArm('B', candidateB ? LANE : BASE, candidateB, outDir);
  const report = await runReplayAb({
    captures, arms: { A: A.arm, B: B.arm }, outDir, memory: '512m', workers: 1, staleAfterLandings: 30, evaluatorRevision: BASE,
    landingsBehind: async revision => (revision === 'dead123' ? 45 : 3),
  });
  return { report, forbidden: [A.forbidden, B.forbidden] };
}

it('A=A gives n of n byte ties twice in a row, which is "no evidence" and fails --require-reach', async () => {
  const captures = await loadCaptureBank(await writeBank());
  const out = await tempDir();
  const first = await pairedRun(captures, join(out, 'one'), false);
  const second = await pairedRun(captures, join(out, 'two'), false);
  for (const { report } of [first, second]) {
    // The refusing capture replays in both arms here (arm B is the baseline too), so every capture ties.
    expect(report.totals).toMatchObject({ captures: 8, ties: 8, changed: 0, improved: 0, worse: 0, bothFailed: 0 });
    expect(report.reach).toBe('no-evidence');
    expect(report.sameRevision).toBe(true);
    expect(replayAbExitCode(report, { requireReach: true })).toBe(2);
    expect(renderReplayAbMarkdown(report).split('\n').slice(0, 2)).toEqual([
      'changed drafts 0 of 8; improved 0, worse 0, sign-test p=1.000; stale 1',
      'A/A: 8 of 8 byte ties (same revision and sandbox image in both arms)',
    ]);
  }
  const digests = (run: typeof first) => run.report.items.map(row => row.arms.A.status === 'ok' ? row.arms.A.digest : null);
  expect(digests(second)).toEqual(digests(first));
  expect(digests(first).every(digest => typeof digest === 'string')).toBe(true);
  await expect(stat(join(out, 'one', 'crops'))).rejects.toThrow(/ENOENT/);
}, 240_000);

it('a mutant arm is reached, reported as worse, and measured with no model or paid call', async () => {
  const captures = await loadCaptureBank(await writeBank());
  const out = join(await tempDir(), 'out');
  const { report, forbidden } = await pairedRun(captures, out, true);

  expect(report.reach).toBe('reached');
  // Four captures change: one gain, two losses (one in the check split), one refusal counted as a loss.
  expect(report.totals).toMatchObject({ captures: 8, changed: 4, ties: 4, improved: 1, worse: 3, undecided: 0, bothFailed: 0, stale: 1 });
  expect(report.headline).toBe('changed drafts 4 of 8; improved 1, worse 3, sign-test p=0.938; stale 1');
  expect(replayAbExitCode(report, { requireReach: true })).toBe(0);
  expect(renderReplayAbMarkdown(report)).not.toContain(REPLAY_AB_NO_EVIDENCE);

  const rows = new Map(report.items.map(row => [row.id, row]));
  expect([...rows.keys()]).toEqual(['tie-1', 'tie-2', 'gain', 'loss', 'refusal', 'stale-pick', 'pick-differs']);
  expect(rows.get('tie-1')!.classification).toEqual({ changed: false, verdict: 'tie', decidedBy: 'byte-identical' });
  expect(rows.get('gain')!.classification).toEqual({ changed: true, verdict: 'improved', decidedBy: 'truth' });
  expect(rows.get('loss')!.classification).toEqual({ changed: true, verdict: 'worse', decidedBy: 'truth' });
  expect(rows.get('refusal')!.classification).toEqual({ changed: true, verdict: 'worse', decidedBy: 'refusal' });
  expect(rows.get('refusal')!.arms.B.status).toBe('refused');

  // Deterministic measures on the changed items: truth loss, outside-scope change, witness and draft signals per layer.
  const gain = rows.get('gain')!.measures!;
  expect(gain.B.truthLoss).toBe(0);
  expect(gain.A.truthLoss).toBeGreaterThan(1);
  expect(gain.changedPixels).toBe(MARK.width * MARK.height);
  expect(gain.A.outsideScopeChangedPx).toBe(0);
  expect(gain.B.outsideScopeChangedPx).toBe(0);
  expect(gain.A.layers).toHaveLength(1);
  expect(gain.A.layers[0]).toMatchObject({ runKey: 'gain', layerId: 'mark' });
  expect(gain.B.layers[0]!.witnessKinds).toEqual(expect.any(Array));
  expect(Number.isFinite(gain.B.layers[0]!.penalty)).toBe(true);
  const loss = rows.get('loss')!.measures!;
  expect(loss.B.truthLoss!).toBeGreaterThan(loss.A.truthLoss!);

  // Order-balanced 1:1 crops for the tune items only, inside the private output directory.
  expect(loss.cropFiles).toEqual([join(out, 'crops', 'loss.AB.png'), join(out, 'crops', 'loss.BA.png')]);
  const [ab, ba] = await Promise.all(loss.cropFiles.map(file => readImageRgba(file)));
  // The crop is the changed box plus 24 px of context, A beside B with a 4 px gap, then the same pair swapped.
  const cropWidth = MARK.width + 48;
  expect([ab!.width, ab!.height, ba!.width]).toEqual([2 * cropWidth + 4, MARK.height + 48, 2 * cropWidth + 4]);
  const pixel = (image: RgbaImage, x: number) => [...image.data.subarray((32 * image.width + x) * 4, (32 * image.width + x) * 4 + 3)];
  expect(pixel(ab!, 30)).toEqual([110, 118, 100]);
  expect(pixel(ab!, cropWidth + 4 + 30)).toEqual([60, 60, 200]);
  expect(pixel(ba!, 30)).toEqual([60, 60, 200]);
  expect(pixel(ba!, cropWidth + 4 + 30)).toEqual([110, 118, 100]);
  await expect(stat(join(out, 'crops', 'check-loss.AB.png'))).rejects.toThrow(/ENOENT/);

  // The check split is totals only.
  expect(report.splits.check).toMatchObject({ captures: 1, changed: 1, worse: 1 });
  expect(JSON.stringify(report) + renderReplayAbMarkdown(report)).not.toContain('check-loss');

  // Staleness: one capture is 45 landings old and holds a stale pick; another holds a fresh pick the program contradicts.
  expect(rows.get('stale-pick')!.staleness).toEqual({ ageLandings: 45, stalePicks: 1, rankDisagreements: 0 });
  expect(rows.get('stale-pick')!.stale).toBe(true);
  expect(rows.get('pick-differs')!.staleness).toEqual({ ageLandings: 3, stalePicks: 0, rankDisagreements: 1 });
  expect(report.staleDetail).toEqual({ olderThanThreshold: 1, unknownAge: 0, withStalePicks: 1, rankDisagreements: 1 });

  // No planner, critic, experiment or paid route was touched by either arm.
  for (const route of forbidden) expect(route).not.toHaveBeenCalled();
  expect(report).toMatchObject({ judgeCalls: 0, modelCalls: 0, paidCalls: 0, memory: '512m', ranking: 'source' });
}, 240_000);

/** Both arms run the recorded remove-mark identically; only the lama competitor, which the program never named, differs. */
function competitorArm(name: string, revision: string, betterLama: boolean, outDir: string, ranking: 'source' | 'compete') {
  const calls: string[] = [];
  const runLayerSource: NonNullable<GeneralImageWorkerPort['runLayerSource']> = async request => {
    calls.push(request.kind);
    if (request.kind !== 'remove-mark' && request.kind !== 'lama') return { kind: 'refused', sourceKind: `inpaint:${request.kind}`, reason: 'Not in the fixture.' };
    const data = decodeGeneralImagePixels(request.crop)!;
    const alpha = Buffer.from(request.alpha8Base64, 'base64');
    const fill = request.kind === 'remove-mark' ? [110, 118, 100] : betterLama ? SURFACE : [200, 60, 60];
    for (let i = 0; i < alpha.length; i += 1) if (alpha[i]) data.set([...fill, 255], i * 4);
    return { kind: 'pixels', pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, data)!, summary: 'Filled.', measurements: {} };
  };
  const { worker: base } = fixtureWorker(false);
  const worker: GeneralImageWorkerPort = { ...base, runLayerSource };
  const arm: ReplayAbArm = {
    revision, imageId: 'sha256:fixture',
    run: captures => replayCapturesInProcess({
      captures, worker, outDir: join(outDir, `arm-${name}`), dockerImageId: 'sha256:fixture', memory: '512m',
      signal: new AbortController().signal, ranking,
    }),
  };
  return { arm, calls };
}

it.each(['source', 'compete'] as const)('a change inside a competitor the program did not record, ranking %s', async ranking => {
  const captures = await loadCaptureBank(await writeBank([{ id: 'competitor', behaviour: 'same', truth: true, engineRevision: 'abc1234' }]));
  const out = join(await tempDir(), 'out');
  const A = competitorArm('A', BASE, false, out, ranking);
  const B = competitorArm('B', LANE, true, out, ranking);
  const report = await runReplayAb({
    captures, arms: { A: A.arm, B: B.arm }, outDir: out, memory: '512m', workers: 1, staleAfterLandings: 30, evaluatorRevision: BASE,
    landingsBehind: async () => 3, ranking,
  });
  const lines = renderReplayAbMarkdown(report).split('\n');
  if (ranking === 'source') {
    // The recorded source is replayed as it stands: the competitor is never asked, so the bank cannot see the change.
    expect(A.calls.concat(B.calls)).not.toContain('lama');
    expect(report.reach).toBe('no-evidence');
    expect(lines.slice(0, 2)).toEqual(['changed drafts 0 of 1; improved 0, worse 0, sign-test p=1.000; stale 0', REPLAY_AB_NO_EVIDENCE]);
    return;
  }
  expect(A.calls).toContain('lama');
  expect(report.competitionsRun).toEqual({ A: 1, B: 1 });
  expect(report.reach).toBe('reached');
  expect(report.totals).toMatchObject({ captures: 1, changed: 1, improved: 1 });
  expect(lines[0]).toBe('ranking compete, competitions A 1, B 1; changed drafts 1 of 1; improved 1, worse 0, sign-test p=0.500; stale 0');
  expect(replayAbExitCode(report, { requireReach: true })).toBe(0);
}, 240_000);

it('refuses compete ranking in an arm whose solver predates it instead of silently running another mode', async () => {
  vi.resetModules();
  vi.doMock('./rehearseFrozenSolver', async importOriginal => ({
    ...await importOriginal<typeof import('./rehearseFrozenSolver')>(), FROZEN_SOLVER_RANKING_MODES: ['source', 'captured', 'off'],
  }));
  try {
    const { replayCapturesInProcess: olderArm } = await import('./replayAb');
    const captures = await loadCaptureBank(await writeBank([{ id: 'one', behaviour: 'same' }]));
    const input = { captures, worker: fixtureWorker(false).worker, outDir: join(await tempDir(), 'out'), dockerImageId: 'sha256:fixture',
      memory: '512m', signal: new AbortController().signal };
    await expect(olderArm({ ...input, ranking: 'compete' })).rejects.toThrow(/predates --ranking compete/);
    expect((await olderArm(input)).get('one')?.status).toBe('ok');
  } finally {
    vi.doUnmock('./rehearseFrozenSolver');
    vi.resetModules();
  }
}, 240_000);

it('aborts when one arm crashes on every capture instead of calling that a result', async () => {
  const captures = (await loadCaptureBank(await writeBank())).slice(0, 3);
  const out = join(await tempDir(), 'out');
  const A = fixtureArm('A', BASE, false, out);
  const broken: ReplayAbArm = {
    revision: LANE, imageId: null,
    run: async selected => new Map(selected.map(capture => [capture.id, { status: 'error' as const, message: 'Offline sandbox exited during the replay.', wallMs: 1 }])),
  };
  await expect(runReplayAb({
    captures, arms: { A: A.arm, B: broken }, outDir: out, memory: '512m', workers: 1, staleAfterLandings: 30, evaluatorRevision: null,
  })).rejects.toThrow(/Arm B failed on every capture: Offline sandbox exited/);
}, 240_000);

it('also replays a capture that is a receipt directory of its own under the bank', async () => {
  const bank = join(await tempDir(), 'bank');
  await writeCapture(join(bank, 'receipts', 'one'), 'run', { id: 'one', behaviour: 'worse', truth: true });
  await writeFile(join(bank, 'manifest.json'), JSON.stringify([
    { id: 'one', dir: 'receipts/one', sourceSha256: '7'.repeat(64), split: 'tune', truthFile: 'runs/run/truth.png' },
  ]));
  const captures = await loadCaptureBank(bank);
  expect(captures[0]).toMatchObject({ id: 'one', runKey: null, dir: join(bank, 'receipts', 'one'), engineRevision: null });
  const out = join(await tempDir(), 'out');
  const { report } = await pairedRun(captures, out, true);
  expect(report.headline).toBe('changed drafts 1 of 1; improved 0, worse 1, sign-test p=1.000; stale 1');
  expect(report.items[0]!.measures!.cropFiles[0]).toBe(join(out, 'crops', 'one.run.AB.png'));
  expect(report.staleDetail.unknownAge).toBe(1);
}, 240_000);

it('selects by split and id from the manifest alone and fails closed on an unknown split', async () => {
  const bank = await writeBank();
  expect((await loadCaptureBank(bank, { split: 'tune' })).map(capture => capture.id)).not.toContain('check-loss');
  expect((await loadCaptureBank(bank, { split: 'check' })).map(capture => capture.id)).toEqual(['check-loss']);
  expect((await loadCaptureBank(bank, { only: ['gain', 'loss'] })).map(capture => capture.id)).toEqual(['gain', 'loss']);
  const manifest = JSON.parse(await readFile(join(bank, 'manifest.json'), 'utf8')) as { captures: Record<string, unknown>[] };
  await writeFile(join(bank, 'manifest.json'), JSON.stringify([{ ...manifest.captures[0], split: 'training' }]));
  expect((await loadCaptureBank(bank))[0]).toMatchObject({ id: 'tie-1', split: 'check', family: 'overlay-text', engineRevision: 'abc1234' });
});

it('refuses held-out paths, links into them, captures outside the bank and a photo in both splits', async () => {
  const root = await tempDir();
  await expect(replayAbPath(join(root, 'heldout', 'bank'))).rejects.toThrow(/development paths only/);
  await expect(replayAbPath(join(root, 'Hold-Out'), true)).rejects.toThrow(/development paths only/);
  await expect(loadCaptureBank(join(root, 'holdout-fixtures'))).rejects.toThrow(/development paths only/);
  const secret = join(root, 'held_out');
  await mkdir(secret);
  await symlink(secret, join(root, 'dev-link'));
  await expect(replayAbPath(join(root, 'dev-link'))).rejects.toThrow(/development paths only/);

  const bank = join(root, 'bank');
  await mkdir(join(bank, 'one'), { recursive: true });
  await mkdir(join(root, 'elsewhere'));
  const entry = { captureId: 'one', sourceSha256: '1'.repeat(64), split: 'tune' };
  const manifest = (captures: unknown[]) => writeFile(join(bank, 'manifest.json'), JSON.stringify({ captures }));
  await symlink(secret, join(bank, 'linked'));
  await manifest([{ ...entry, dir: 'linked' }]);
  await expect(loadCaptureBank(bank)).rejects.toThrow(/development paths only/);
  await manifest([{ ...entry, dir: '../elsewhere' }]);
  await expect(loadCaptureBank(bank)).rejects.toThrow(/outside the bank/);
  await manifest([entry, { captureId: 'two', sourceSha256: '1'.repeat(64), split: 'check' }]);
  await expect(loadCaptureBank(bank)).rejects.toThrow(/both splits/);
  await manifest([entry, { ...entry }]);
  await expect(loadCaptureBank(bank)).rejects.toThrow(/unique plain id/);
  await manifest([{ ...entry, captureId: '../one' }]);
  await expect(loadCaptureBank(bank)).rejects.toThrow(/unique plain id/);
});

it('keeps photo-derived output out of the repository except its ignored scratch folder', () => {
  const repo = '/work/repo';
  expect(() => assertPrivateOutDir('/work/repo/.artifacts/replay', repo)).toThrow(/outside the repository/);
  expect(() => assertPrivateOutDir('/work/repo', repo)).toThrow(/outside the repository/);
  expect(() => assertPrivateOutDir('/work/repo/.tmp', repo)).toThrow(/outside the repository/);
  expect(() => assertPrivateOutDir('/work/repo/.tmp/c4i6/replay', repo)).toThrow(/outside the repository/);
  expect(() => assertPrivateOutDir('/work/repo/.tmp/replay-ab', repo)).not.toThrow();
  expect(() => assertPrivateOutDir('/work/private/replay-ab', repo)).not.toThrow();
});

it('refuses a sandbox image whose baked Python differs from the arm it would measure', () => {
  const arm = { 'bootstrap.py': '1'.repeat(64), 'matting.py': '2'.repeat(64), 'lama_model.py': '3'.repeat(64) };
  expect(() => assertImageMatchesArm({ 'bootstrap.py': '1'.repeat(64), 'matting.py': '2'.repeat(64) }, arm, LANE)).not.toThrow();
  expect(() => assertImageMatchesArm({ 'bootstrap.py': '9'.repeat(64) }, arm, LANE))
    .toThrow(/bootstrap\.py differs from arm bbbbbbbbbbbb: pass --docker-image build/);
  expect(() => assertImageMatchesArm({ 'bootstrap.py': '1'.repeat(64), 'extra.py': '4'.repeat(64) }, arm, LANE)).toThrow(/unaccounted/);
  expect(() => assertImageMatchesArm({ 'matting.py': '2'.repeat(64) }, arm, LANE)).toThrow(/lacks bootstrap\.py/);
});

it('starts no network route: sandboxes run with --network none and arm children inherit no environment', async () => {
  const probe = bakedPythonProbeArgs('name', 'sha256:image');
  expect(probe.slice(probe.indexOf('--network'), probe.indexOf('--network') + 2)).toEqual(['--network', 'none']);
  expect(probe).toContain('--pull=never');
  // The replay sandbox itself is started by the offline runner both arms import.
  const runner = await readFile(join(process.cwd(), 'scripts/engine-eval/rehearseStructuredRemoval.ts'), 'utf8');
  expect(runner).toMatch(/'run', '--pull', 'never', '--rm', '-i', '--network', 'none'/);
  const previous = process.env.REPLAY_AB_FAKE_PROVIDER_KEY;
  process.env.REPLAY_AB_FAKE_PROVIDER_KEY = 'must-not-travel';
  try {
    expect(Object.keys(armChildEnv('/tmp/arm')).sort()).toEqual(['HOME', 'PATH', 'TMPDIR', 'VITE_AGENTIC_BUILD']);
  } finally {
    if (previous === undefined) delete process.env.REPLAY_AB_FAKE_PROVIDER_KEY;
    else process.env.REPLAY_AB_FAKE_PROVIDER_KEY = previous;
  }
});

it('parses the command line and insists on two arms, a bank, a private out and an image choice', () => {
  const base = ['--arm', 'A=origin/main', '--arm', 'B=HEAD', '--bank', '/bank', '--out', '/out', '--docker-image', 'build'];
  expect(parseReplayAbArgs(['--', ...base])).toEqual({
    arms: { A: 'origin/main', B: 'HEAD' }, bank: '/bank', out: '/out', split: 'all', only: null, dockerImage: 'build',
    dockerContext: 'default', workers: 2, staleAfterLandings: 30, requireReach: false, keepArms: false, ranking: 'source',
  });
  expect(parseReplayAbArgs([...base, '--ranking', 'compete']).ranking).toBe('compete');
  expect(() => parseReplayAbArgs([...base, '--ranking', 'off'])).toThrow(/--ranking/);
  expect(parseReplayAbArgs([...base, '--split', 'tune', '--only', 'a, b', '--workers', '4', '--require-reach', '--stale-after', '10']))
    .toMatchObject({ split: 'tune', only: ['a', 'b'], workers: 4, requireReach: true, staleAfterLandings: 10 });
  expect(() => parseReplayAbArgs(base.slice(2))).toThrow(/exactly --arm A/);
  expect(() => parseReplayAbArgs(['--arm', 'A=x', '--arm', 'A=y', ...base.slice(4)])).toThrow(/exactly --arm A/);
  expect(() => parseReplayAbArgs(['--arm', 'A=x', '--arm', 'B=--upload-pack=evil', ...base.slice(4)])).toThrow(/exactly --arm A/);
  expect(() => parseReplayAbArgs(base.slice(0, 6))).toThrow(/--out/);
  expect(() => parseReplayAbArgs(base.slice(0, 8))).toThrow(/--docker-image/);
  expect(() => parseReplayAbArgs([...base, '--split', 'holdout'])).toThrow(/--split/);
  expect(() => parseReplayAbArgs([...base, '--workers', '0'])).toThrow(/--workers/);
});
