/**
 * The capture `run.ts` writes for a scored task, pinned file by file.
 *
 * The digests below were recorded from `run.ts` while the writer was still inline in it, on this same synthetic
 * task (a fixture worker, a 48x48 generated photo, no model and no sandbox). They must not move when the writer
 * moves: archived receipts are verified and resumed against the files and record shape pinned here.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { EvalBudgetTracker } from './budget';
import { writePngRgba } from './imageIo';
import { runSingleTask } from './run';

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

/** Recorded from the inline writer in `run.ts` before it moved to `frozenCapture.ts`. */
const PINNED_RUN_CAPTURE = {
  record: 'a398a81a5523e2b0759b9feae09377db8b34fc97abbc9d0b8b5812669687e452',
  files: {
    'runs/capture-parity/mattes/patch-fill.Authored.authored.authored.png': '48db95db2994196b816c0756c0ede1c740c740d3a825e6f52787e1923d64f533',
    'runs/capture-parity/mattes/patch-fill.Authored.png': '0ff100c18e7aee2a4203c46bb076e33fa5cc258b426656cabef41063587926ce',
    'runs/capture-parity/mattes/patch-fill.authored.authored.png': '48db95db2994196b816c0756c0ede1c740c740d3a825e6f52787e1923d64f533',
    'runs/capture-parity/mattes/patch-fill.png': '0ff100c18e7aee2a4203c46bb076e33fa5cc258b426656cabef41063587926ce',
    'runs/capture-parity/programs/1.json': '9907c0d60542d8e7d703cc088df025504bbe7fbb5dc77f3221057440c7d90e9a',
    'runs/capture-parity/programs/4.json': '95a1aa13814550452351b4be1b095c4596117bd583a850c3d53ec5d645d22623',
    'runs/capture-parity/scene/atlas-meta.json': '9e60ffce7a4fc98b02226f426081bf6150709df0efc826d7a04326d8211cd0ac',
  } as Record<string, string>,
};

/**
 * Added by q4-replyrecord: a plan turn's own planner reply (`replyFile`), written beside the applied program. It is
 * additive: the record above is hashed with `replyFile` removed, so every pre-existing byte stays pinned.
 */
const PINNED_REPLY_FILES: Record<string, string> = {
  'runs/capture-parity/programs/1.reply.json': 'c0271e53025a91a6272b2805c4e9b88ee66511e241b19272002fc868480aa454',
};

/**
 * Added by q4-promptoffset: a plan turn's image-service facts as sent (`planRequest`). It is additive in the same
 * way: the record above is hashed with `planRequest` removed, and the stamp itself is pinned here by value.
 */
const PINNED_PLAN_REQUESTS: Record<number, unknown> = {
  1: { imageServicesAllowed: false, generativeEditAvailable: false, refusedRungs: ['source:generative'] },
};

it('writes the same capture bytes and record as the writer that lived inside run.ts', async () => {
  const out = await mkdtemp(join(tmpdir(), 'capture-parity-'));
  tempDirs.push(out);
  const data = new Uint8Array(48 * 48 * 4);
  for (let y = 0; y < 48; y += 1) {
    for (let x = 0; x < 48; x += 1) data.set([(x * 3 + 40) & 255, (y * 3 + 60) & 255, 120, 255], (y * 48 + x) * 4);
  }
  await writePngRgba(join(out, 'source.png'), { width: 48, height: 48, data });
  const status = { ...candidateFixtureStatus, imageService: null };
  let repaired = false;
  const baseWorker: GeneralImageWorkerPort = {
    async status() { return status; },
    async propose(request) {
      if (request.layerProgram?.mode === 'plan') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          intent: [{ id: 'fill', say: 'Replace the box with a clean fill.', layerId: 'patch-fill' }],
          queries: [],
          pre: [
            { id: 'patch-fill', kind: 'patch', where: { part: 'whole-photo' }, source: { fill: [180, 180, 180] }, detail: 'none' },
            { id: 'patch-fill.Authored', kind: 'patch', where: { part: 'whole-photo' }, source: { fill: [90, 90, 90] }, detail: 'none' },
          ],
          reframe: null,
          post: [],
          summary: 'Initial flat fill.',
        });
      }
      if (request.layerProgram?.mode === 'review') {
        if (repaired) return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        return generalImageTestTurn(request, {
          kind: 'layer-program-review',
          findings: [{
            layerId: 'patch-fill', primitive: 'surface', about: 'what', result: 'fail', box: null,
            preExisting: false, matchesControl: false, note: 'Fill tone is too light.',
          }],
          summary: 'Needs a darker fill.',
        });
      }
      repaired = true;
      return generalImageTestTurn(request, {
        kind: 'layer-program-repair',
        targetLayerId: 'patch-fill',
        queries: [],
        replacementLayers: [
          { id: 'patch-fill', kind: 'patch', where: { part: 'whole-photo' }, source: { fill: [110, 110, 110] }, detail: 'none' },
        ],
        reframe: null,
        summary: 'Use darker fill.',
      });
    },
    experiment: vi.fn(),
    imageEdit: vi.fn(),
    cancel: vi.fn(),
  };

  const receipt = await runSingleTask({
    task: {
      id: 'capture-parity',
      status: 'frontier',
      split: 'dev',
      category: 'background',
      photoPaths: ['source.png'],
      prompt: 'Replace the box with a neutral fill.',
      approvedArea: { kind: 'boxes', boxes: [{ x: 8, y: 8, width: 16, height: 16 }] },
      cropBoxes: [{ label: 'box', x: 8, y: 8, width: 16, height: 16 }],
      rubric: [{ id: 'filled', check: 'Filled cleanly.' }],
      paidCallCap: 0,
    },
    photoRoot: out,
    nearMissRoot: null,
    photoIndex: 0,
    runKey: 'capture-parity',
    runTag: null,
    outRoot: out,
    baseWorker,
    status,
    deliveryGateReady: false,
    budget: new EvalBudgetTracker({ budgetMicros: 0 }),
    dryRun: false,
    skipJudge: true,
    judgeProvider: 'agy-cli',
    imageCostMicros: 500_000,
    taskTimeoutSec: 30,
    plannerTurnTimeoutSec: null,
    modelServiceTier: null,
    budgetScope: null,
  });

  const capture = receipt.capturedReplay!;
  expect(capture, receipt.error ?? '').toBeDefined();
  const paths = [
    ...capture.programs.map(entry => entry.file),
    ...capture.mattes.flatMap(entry => [entry.file, ...(entry.authoredFile ? [entry.authoredFile] : [])]),
    ...(capture.atlasMetaFile ? [capture.atlasMetaFile] : []),
  ].sort();
  const files: Record<string, string> = {};
  for (const path of paths) {
    const bytes = await readFile(join(out, path));
    // The controller stamps the program id with the wall clock; every other byte is pinned.
    files[path] = path.includes('/programs/')
      ? sha256(bytes.toString('utf8').replace(/("programId": "lp-eval-capture-parity-)\d+"/, '$1T"'))
      : sha256(bytes);
  }
  const withoutAdditions = {
    ...capture,
    programs: capture.programs.map(({ replyFile: _reply, planRequest: _planRequest, ...entry }) => entry),
  };
  const actual = { record: sha256(JSON.stringify(withoutAdditions)), files };
  const planRequests: Record<number, unknown> = {};
  for (const entry of capture.programs) if (entry.planRequest) planRequests[entry.turnIndex] = entry.planRequest;
  const replyFiles: Record<string, string> = {};
  for (const path of capture.programs.flatMap(entry => entry.replyFile ? [entry.replyFile] : [])) {
    replyFiles[path] = sha256(await readFile(join(out, path)));
  }
  // The capture covers every kind of file the writer makes: turn programs, a final program, executed and
  // authored mattes with a reserved-name collision, and the atlas metadata.
  expect(capture.programs.map(entry => entry.mode)).toEqual(expect.arrayContaining(['plan', 'repair']));
  expect(capture.mattes.some(entry => entry.authoredFile)).toBe(true);
  expect(capture.atlasMetaFile).toBe('runs/capture-parity/scene/atlas-meta.json');
  expect(actual).toEqual(PINNED_RUN_CAPTURE);
  expect(replyFiles).toEqual(PINNED_REPLY_FILES);
  expect(planRequests).toEqual(PINNED_PLAN_REQUESTS);
}, 30_000);
