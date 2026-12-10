// Compete ranking binds the frozen replay to the competition winner's own pixels, under the key executeLayerProgram
// itself looks up, whatever write scope, goal or structural protection the layer carries.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as runner from '@/lib/automation/generalImage/layerProgramRunner';
import type { Layer, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import * as competition from '@/lib/automation/generalImage/sources/compete';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { alpha8ToRgba, writePngRgba } from './imageIo';
import { rehearseFrozenSolver } from './rehearseFrozenSolver';
import { rehearsalRasterDigest } from './rehearseStructuredRemoval';
import { replayAbPath } from './replayAb';

const tempDirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function makeTemp(prefix = 'frozen-compete-'): Promise<string> {
  const dir = await replayAbPath(await mkdtemp(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

async function runWoodGuidedPatchCapture(opts: {
  where: Layer['where'];
  steerEpoch?: number;
  intentSay?: string | null;
  withAtlasMeta?: boolean;
}) {
  const W = 160, H = 120;
  const plugRoi = { x: 66, y: 46, width: 28, height: 28 };
  const hash = (x: number, y: number) => {
    const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return n - Math.floor(n);
  };
  const sourceData = new Uint8Array(W * H * 4);
  const alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const grain = Math.round(12 * Math.sin(x * 0.9 + 0.4 * Math.sin(y * 0.25)) + 10 * (hash(x, y) - 0.5));
      const base = Math.max(20, Math.min(235, 135 + Math.round((x - 80) * 0.15) + grain));
      const rgb: [number, number, number] = [base, Math.max(0, base - 18), Math.max(0, base - 38)];
      const idx = (y * W + x) * 4;
      const inPlug = x >= plugRoi.x && x < plugRoi.x + plugRoi.width && y >= plugRoi.y && y < plugRoi.y + plugRoi.height;
      sourceData.set([...(inPlug ? [25, 25, 28] : rgb), 255], idx);
      if (inPlug) alpha[y * W + x] = 255;
    }
  }

  const dir = await makeTemp();
  const runKey = 'wood';
  await mkdir(join(dir, 'runs', runKey, 'programs'), { recursive: true });
  await mkdir(join(dir, 'runs', runKey, 'mattes'), { recursive: true });
  await writePngRgba(join(dir, 'runs', runKey, 'source.png'), { width: W, height: H, data: sourceData });
  if (opts.withAtlasMeta) {
    await mkdir(join(dir, 'runs', runKey, 'scene'), { recursive: true });
    await writeFile(join(dir, 'runs', runKey, 'scene', 'atlas-meta.json'), JSON.stringify({
      schemaVersion: 1,
      workingSize: { width: W, height: H },
      listPartMeta: [
        { id: 'plug', kind: 'object', label: 'plug', reliable: true, box: { left: 4125, top: 3833, right: 5875, bottom: 6167 }, coverage: 0.04, dominantRgb: [25, 25, 28] },
        { id: 'cord', kind: 'object', label: 'cord', reliable: true, box: { left: 4125, top: 3833, right: 5875, bottom: 6167 }, coverage: 0.04, dominantRgb: [25, 25, 28] },
      ],
      listEdgeProtectedParts: [],
      partMasks: {},
    }));
  }
  const program: LayerProgram = {
    programId: 'wood',
    sourceSha256: 'e'.repeat(64),
    steerEpoch: opts.steerEpoch ?? 0,
    intent: opts.intentSay === null ? [] : [{ id: 'i1', layerId: 'plug', say: opts.intentSay ?? 'Remove the dark square.' }],
    queries: [],
    pre: [{ id: 'plug', kind: 'patch', where: opts.where, source: { inpaint: 'lama' }, detail: 'none' }],
    reframe: null,
    post: [],
    attempts: [],
  };
  await writeFile(join(dir, 'runs', runKey, 'programs', '1.json'), JSON.stringify(program));
  const paddedRoi = { x: plugRoi.x - 12, y: plugRoi.y - 12, width: plugRoi.width + 24, height: plugRoi.height + 24 };
  await writePngRgba(join(dir, 'runs', runKey, 'mattes', 'plug.png'), alpha8ToRgba(W, H, alpha));
  await writeFile(join(dir, 'runs', `${runKey}.json`), JSON.stringify({
    schemaVersion: 1, runKey, taskId: runKey, prompt: 'Remove the dark square.',
    sourceWidth: W, sourceHeight: H, workingWidth: W, workingHeight: H,
    approvedArea: { kind: 'boxes', boxes: [plugRoi] },
    sourceFile: `runs/${runKey}/source.png`, resultFile: null,
    capturedReplay: {
      programs: [{ turnIndex: 1, mode: 'plan', file: `runs/${runKey}/programs/1.json` }],
      mattes: [{ layerId: 'plug', section: 'pre', file: `runs/${runKey}/mattes/plug.png`, roi: paddedRoi, workingSize: { width: W, height: H }, reliable: true }],
      rankPicks: [],
    },
  }));

  const spy = vi.spyOn(competition, 'runLayerCompetition');
  const forbidden = async (): Promise<never> => { throw new Error('forbidden'); };
  const worker: GeneralImageWorkerPort = {
    status: forbidden, propose: forbidden, experiment: forbidden, imageEdit: forbidden, cancel: forbidden,
    runLayerSource: async req => {
      if (req.kind !== 'lama') return { kind: 'refused', sourceKind: `op:${req.kind}`, reason: 'Refused.' };
      const crop = decodeGeneralImagePixels(req.crop)!;
      const mask = Buffer.from(req.alpha8Base64, 'base64');
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const x = paddedRoi.x + (i % req.crop.width);
        const smoothBase = Math.max(20, Math.min(235, 135 + Math.round((x - 80) * 0.15)));
        crop.set([smoothBase, smoothBase - 18, smoothBase - 38, 255], i * 4);
      }
      return { kind: 'pixels', pixels: encodeGeneralImagePixels(req.crop.width, req.crop.height, crop)!, summary: 'Smooth.', measurements: {} };
    },
  };

  const executions = vi.spyOn(runner, 'executeLayerProgram');
  const report = await rehearseFrozenSolver({
    captureDir: dir, worker, dockerImageId: 'sha256:test', memory: '512m', ranking: 'compete',
    outDir: join(dir, 'out'), signal: new AbortController().signal,
  });
  const competed = await spy.mock.results[0]!.value;
  const final = await executions.mock.results.at(-1)!.value as Awaited<ReturnType<typeof runner.executeLayerProgram>>;
  return { report, competed, finalTrace: final.traces.find(trace => trace.layerId === 'plug') };
}

describe('rehearseFrozenSolver in compete ranking', () => {
  // atlas meta present: the competition scores under writeLimit and localRemovalScope; absent: under neither.
  // intentSay null: the removal goal comes from the record prompt instead of the layer's intent.
  type CaptureShape = Parameters<typeof runWoodGuidedPatchCapture>[0];
  const cases: [string, CaptureShape][] = [];
  const shapes: readonly [string, Layer['where']][] = [['one part', { part: 'plug' }], ['a union', { union: [{ part: 'plug' }, { part: 'cord' }] }]];
  for (const [shape, where] of shapes) {
    for (const withAtlasMeta of [false, true]) {
      for (const intentSay of [undefined, null]) {
        cases.push([
          `${shape}, ${withAtlasMeta ? 'with' : 'without'} write scope, goal from ${intentSay === null ? 'the prompt' : 'the intent'}`,
          { where, withAtlasMeta, intentSay },
        ]);
      }
    }
  }
  cases.push(
    ['structural lines protected (steer epoch 1)', { where: { part: 'plug' }, steerEpoch: 1, intentSay: 'Remove the dark square. Keep the frame lines.', withAtlasMeta: true }],
  );

  it.each(cases)('replays the guided-patch winner\'s ranked pixels: %s', async (_name, opts) => {
    const { report, competed, finalTrace } = await runWoodGuidedPatchCapture(opts);
    expect(competed?.winner.proposal.id).toBe('plug:guided-patch');
    // Key parity: the executor's own lookup for the layer found the winner the solver stored.
    expect(finalTrace?.fromCache).toBe(true);
    expect(finalTrace?.outputDigest).toBe(await runner.computeRasterDigest(competed!.winner.raster));
    expect(report.cases[0]!.sha256).toBe(rehearsalRasterDigest(competed!.winner.raster));
  });
});
