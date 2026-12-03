import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { EvalBudgetTracker } from './budget';
import { readImageRgba, writePngRgba } from './imageIo';
import { parseCompetitionRankInstructions, runSingleTask } from './run';
import type { EvalTaskRunRecord } from './types';

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFixturePhoto(width = 64, height = 64) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      data[idx] = (x * 3 + 40) & 255;
      data[idx + 1] = (y * 3 + 60) & 255;
      data[idx + 2] = 120;
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

async function pickFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(error => (error ? rejectPort(error) : resolvePort(port)));
    });
  });
}

it('captures parseable LayerProgram JSON and per-layer matte PNG from a --bench-dry-run task', async () => {
  const root = await makeTempDir('eval-capture-dryrun-');
  const out = join(root, 'out');
  const photo = makeFixturePhoto(64, 64);
  await writePngRgba(join(root, 'source.png'), photo);
  const taskFile = join(root, 'tasks.json');
  await writeFile(taskFile, JSON.stringify({
    version: 1,
    defaultPhotoRoot: root,
    tasks: [{
      id: 'dry-capture',
      status: 'frontier',
      set: 'hard',
      split: 'dev',
      category: 'exposure',
      photoPaths: ['source.png'],
      prompt: 'Slightly brighten the photo.',
      approvedArea: 'engine-finds-it',
      cropBoxes: [{ label: 'photo', x: 0, y: 0, width: 64, height: 64 }],
      rubric: [
        { id: 'target-gone', check: 'Requested edit applied.' },
        { id: 'surface-continuous', check: 'Tone stays natural.' },
        { id: 'preserved', check: 'Framing stays intact.' },
      ],
      paidCallCap: 0,
    }],
  }));

  const port = await pickFreePort();
  const childEnv: NodeJS.ProcessEnv = { ...process.env, VITE_AGENTIC_BUILD: 'true' };
  delete childEnv.VITEST;
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    [
      './node_modules/vite-node/vite-node.mjs',
      '--script',
      'scripts/engine-eval/run.ts',
      '--',
      '--out', out,
      '--tasks', taskFile,
      '--split', 'dev',
      '--set', 'hard',
      '--port', String(port),
      '--dry-run',
      '--skip-judge',
      '--concurrency', '1',
    ],
    {
      cwd: process.cwd(),
      env: childEnv,
      timeout: 45_000,
    },
  );
  const devRoot = join(out, 'dev');
  const receiptPath = await access(join(out, 'runs/dry-capture.json')).then(() => join(out, 'runs/dry-capture.json'), () => join(devRoot, 'runs/dry-capture.json'));
  const baseOut = receiptPath.startsWith(devRoot) ? devRoot : out;
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8').catch(error => {
    throw new Error(`${String(error)}\nstdout:\n${stdout}\nstderr:\n${stderr}`);
  })) as EvalTaskRunRecord;
  expect(receipt.capturedReplay).toBeDefined();
  expect(receipt.capturedReplay!.programs.length).toBeGreaterThan(0);
  for (const entry of receipt.capturedReplay!.programs) {
    expect(entry.file).toMatch(/^runs\/dry-capture\/programs\/.+\.json$/);
    const raw: unknown = JSON.parse(await readFile(join(baseOut, entry.file), 'utf8'));
    const parsed = parseLayerProgram(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.pre.length).toBeGreaterThan(0);
  }
  const planTurn = receipt.plannerTurns.find(turn => turn.proposalKind === 'layer-program-plan');
  expect(planTurn?.layerProgramFile).toBe(`runs/dry-capture/programs/${planTurn!.turnIndex}.json`);

  expect(receipt.capturedReplay!.mattes.length).toBeGreaterThan(0);
  const matteEntry = receipt.capturedReplay!.mattes[0]!;
  expect(matteEntry.layerId).toBe('dry-run-tone');
  expect(matteEntry.file).toBe('runs/dry-capture/mattes/dry-run-tone.png');
  const matteImg = await readImageRgba(join(baseOut, matteEntry.file));
  expect([matteImg.width, matteImg.height]).toEqual([64, 64]);
  expect(matteImg.data[3]).toBeGreaterThan(0);
}, 50_000);

it('captures plan and repair LayerProgram JSON, executed layer mattes, and critic rank picks, and skips heldout capture', async () => {
  const out = await makeTempDir('eval-capture-turns-');
  const photo = makeFixturePhoto(48, 48);
  await writePngRgba(join(out, 'source.png'), photo);
  const status = { ...candidateFixtureStatus, imageService: null };

  const parsedInstructions = parseCompetitionRankInstructions([
    'Layer [remove-engraving] intent: Remove the engraving.',
    'Measured $0 candidate summaries:',
    '- A (inpaint:lama, measured=0.953): seam=0.4',
    '- B (inpaint:donor, measured=0.939): seam=0.2',
  ].join('\n'));
  expect(parsedInstructions).toEqual({
    layerId: 'remove-engraving',
    candidateSourceKinds: { A: 'inpaint:lama', B: 'inpaint:donor' },
  });

  let repaired = false;
  const baseWorker: GeneralImageWorkerPort = {
    async status() { return status; },
    async propose(request) {
      if (request.layerProgram?.mode === 'plan') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          intent: [{ id: 'fill', say: 'Replace the box with a clean fill.', layerId: 'patch-fill' }],
          queries: [],
          pre: [{
            id: 'patch-fill',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { fill: [180, 180, 180] },
            detail: 'none',
          }, {
            id: 'patch-fill.Authored', kind: 'patch', where: { part: 'whole-photo' },
            source: { fill: [90, 90, 90] }, detail: 'none',
          }],
          reframe: null,
          post: [],
          summary: 'Initial flat fill.',
        });
      }
      if (request.layerProgram?.mode === 'review') {
        if (!repaired) {
          return generalImageTestTurn(request, {
            kind: 'layer-program-review',
            findings: [{
              layerId: 'patch-fill',
              primitive: 'surface',
              about: 'what',
              result: 'fail',
              box: null,
              preExisting: false,
              matchesControl: false,
              note: 'Fill tone is too light.',
            }],
            summary: 'Needs a darker fill.',
          });
        }
        return generalImageTestTurn(request, {
          kind: 'layer-program-review',
          findings: [],
          summary: 'Clean.',
        });
      }
      repaired = true;
      return generalImageTestTurn(request, {
        kind: 'layer-program-repair',
        targetLayerId: 'patch-fill',
        queries: [],
        replacementLayers: [{
          id: 'patch-fill',
          kind: 'patch',
          where: { part: 'whole-photo' },
          source: { fill: [110, 110, 110] },
          detail: 'none',
        }],
        reframe: null,
        summary: 'Use darker fill.',
      });
    },
    experiment: vi.fn(),
    imageEdit: vi.fn(),
    cancel: vi.fn(),
  };

  const devReceipt = await runSingleTask({
    task: {
      id: 'dev-repair-capture',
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
    runKey: 'dev-repair-capture',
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

  const planEntry = devReceipt.capturedReplay?.programs.find(entry => entry.mode === 'plan');
  const repairEntry = devReceipt.capturedReplay?.programs.find(entry => entry.mode === 'repair');
  expect(planEntry, JSON.stringify(devReceipt.plannerTurns)).toBeDefined();
  expect(repairEntry, JSON.stringify({ turns: devReceipt.plannerTurns, error: devReceipt.error, phase: devReceipt.finalPhase })).toBeDefined();
  const planProgram = parseLayerProgram(JSON.parse(await readFile(join(out, planEntry!.file), 'utf8')));
  const repairProgram = parseLayerProgram(JSON.parse(await readFile(join(out, repairEntry!.file), 'utf8')));
  expect(planProgram).not.toBeNull();
  expect(repairProgram).not.toBeNull();
  expect(repairProgram!.pre[0]?.kind === 'patch' && 'fill' in repairProgram!.pre[0].source ? repairProgram!.pre[0].source.fill : null)
    .toEqual([110, 110, 110]);
  expect(devReceipt.capturedReplay?.mattes.some(matte => matte.layerId === 'patch-fill')).toBe(true);
  expect(devReceipt.capturedReplay?.programTurnIndex).toBe(repairEntry!.turnIndex);
  const authored = devReceipt.capturedReplay?.mattes.find(matte => matte.layerId === 'patch-fill');
  const paths = devReceipt.capturedReplay!.mattes.flatMap(matte => [matte.file, matte.authoredFile!]);
  expect(new Set(paths.map(path => path.toLowerCase())).size).toBe(paths.length);
  expect(authored?.authoredFile).toBe('runs/dev-repair-capture/mattes/patch-fill.authored.authored.png');
  const authoredImage = await readImageRgba(join(out, authored!.authoredFile!));
  expect([authoredImage.width, authoredImage.height]).toEqual([48, 48]);
  expect(devReceipt.capturedReplay?.atlasMetaFile).toBe('runs/dev-repair-capture/scene/atlas-meta.json');
  const atlas = JSON.parse(await readFile(join(out, devReceipt.capturedReplay!.atlasMetaFile!), 'utf8'));
  expect(atlas).toMatchObject({ schemaVersion: 1, workingSize: { width: 48, height: 48 } });
  expect(Array.isArray(atlas.listPartMeta)).toBe(true);

  // Held-out tasks must never write replay capture files under programs/ or mattes/.
  repaired = false;
  const heldoutReceipt = await runSingleTask({
    task: {
      id: 'heldout-no-capture',
      status: 'frontier',
      split: 'heldout',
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
    runKey: 'heldout-no-capture',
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
  expect(heldoutReceipt.capturedReplay).toBeUndefined();
  await expect(access(join(out, 'runs/heldout-no-capture/programs'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(access(join(out, 'runs/heldout-no-capture/mattes'))).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(access(join(out, 'runs/heldout-no-capture/scene'))).rejects.toMatchObject({ code: 'ENOENT' });
}, 30_000);
