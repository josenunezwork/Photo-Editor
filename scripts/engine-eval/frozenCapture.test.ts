import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { liveTaskReplayRecorder } from '../generalImageWorker/liveTask';
import { assertCaptureDevelopmentPath, writeFrozenReplayCapture } from './frozenCapture';
import { type RgbaImage } from './imageIo';

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'frozen-capture-'));
  tempDirs.push(dir);
  return dir;
}

const SIZE = 64;

/** A generated gradient with a red square: no photo is involved anywhere in these tests. */
function syntheticSource(): RgbaImage {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const base = Math.max(25, Math.min(235, Math.round(90 + Math.hypot(x - SIZE / 2, y - SIZE / 2) * 4.5)));
      const mark = x >= 24 && x < 40 && y >= 24 && y < 40;
      data.set(mark ? [220, 32, 32, 255] : [base, Math.min(255, base + 8), Math.max(0, base - 10), 255], (y * SIZE + x) * 4);
    }
  }
  return { width: SIZE, height: SIZE, data };
}

const sourceSha = (source: RgbaImage) => createHash('sha256').update(source.data).digest('hex');

const planProposal = {
  kind: 'layer-program-plan' as const,
  intent: [{ id: 'i1', say: 'Remove the red centre mark.', layerId: 'remove-mark-layer' }],
  queries: [],
  pre: [{ id: 'remove-mark-layer', kind: 'patch' as const, where: { part: 'mark-1' }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
  reframe: null,
  post: [],
  summary: 'Fill the mark from its ring.',
};

function plannedProgram(source: RgbaImage, programId = 'lp-live-task'): LayerProgram {
  const program = parseLayerProgram({
    programId, sourceSha256: sourceSha(source), steerEpoch: 0, intent: planProposal.intent, queries: [],
    pre: planProposal.pre, reframe: null, post: [], attempts: [],
  });
  if (!program) throw new Error('The synthetic program must satisfy the contract.');
  return program;
}

it('refuses to write a capture under a held-out folder or with a layer id that escapes the run folder', async () => {
  const root = await makeTempDir();
  const source = syntheticSource();
  const base = {
    runKey: 'case', workingWidth: SIZE, workingHeight: SIZE, capturedRankPicks: [], pendingProgramTurn: null,
    finalProgram: null, retainedFrame: null, observedWorkingMattes: new Map(), observedWorkingAtlas: null,
    capturedPrograms: new Map([[1, { mode: 'plan' as const, program: plannedProgram(source) }]]),
  };
  await expect(writeFrozenReplayCapture({ ...base, runDir: join(root, 'heldout', 'runs', 'case') })).rejects.toThrow(/DEV paths/);
  await expect(access(join(root, 'heldout'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('gives a live task no recorder when its photo or receipt folder is held-out, by name or through a symlink', async () => {
  const root = await makeTempDir();
  const pixels = { width: 1, height: 1, rgba: new Uint8Array(4) };
  await mkdir(join(root, 'dev'));
  await mkdir(join(root, 'holdout-fixtures'));
  await symlink(join(root, 'holdout-fixtures'), join(root, 'dev', 'looks-fine'));
  const dev = await liveTaskReplayRecorder({ image: join(root, 'dev', 'photo.png'), out: join(root, 'dev', 'out') }, pixels);
  expect(dev.recorder).not.toBeNull();
  for (const [image, out] of [
    [join(root, 'holdout-fixtures', 'photo.png'), join(root, 'dev', 'out')],
    [join(root, 'dev', 'photo.png'), join(root, 'heldout', 'out')],
    [join(root, 'dev', 'looks-fine', 'photo.png'), join(root, 'dev', 'out')],
    [join(root, 'dev', 'photo.png'), join(root, 'dev', 'looks-fine', 'new', 'out')],
  ] as const) {
    expect(await liveTaskReplayRecorder({ image, out }, pixels)).toEqual({ recorder: null, refused: 'Replay captures accept development paths only.' });
  }
  await expect(assertCaptureDevelopmentPath(join(root, 'dev', 'looks-fine'))).rejects.toThrow(/development paths only/);
});
