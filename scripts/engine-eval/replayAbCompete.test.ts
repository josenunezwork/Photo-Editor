// Compete ranking in a shared capture bank: an arm counts the competitions of its own capture only.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { alpha8ToRgba, writePngRgba, type RgbaImage } from './imageIo';
import { loadCaptureBank, replayAbPath, replayCapturesInProcess, runReplayAb, type ReplayAbArm } from './replayAb';
import { replayAbExitCode } from './replayAbReport';

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function makeTemp(): Promise<string> {
  const dir = await replayAbPath(await mkdtemp(join(tmpdir(), 'replay-ab-compete-')));
  tempDirs.push(dir);
  return dir;
}

const EDGE = 64;
const ROI = { x: 24, y: 24, width: 16, height: 16 };

function solidWithMark(bg: readonly [number, number, number], mark: readonly [number, number, number]): RgbaImage {
  const data = new Uint8Array(EDGE * EDGE * 4);
  for (let y = 0; y < EDGE; y++) {
    for (let x = 0; x < EDGE; x++) {
      const inside = x >= ROI.x && x < ROI.x + ROI.width && y >= ROI.y && y < ROI.y + ROI.height;
      data.set([...(inside ? mark : bg), 255], (y * EDGE + x) * 4);
    }
  }
  return { width: EDGE, height: EDGE, data };
}

async function writeSharedRun(bank: string, runKey: string, taskId: string, kind: 'recolor' | 'remove') {
  const runDir = join(bank, 'runs', runKey);
  await mkdir(join(runDir, 'programs'), { recursive: true });
  await mkdir(join(runDir, 'mattes'), { recursive: true });
  await writePngRgba(join(runDir, 'source.png'), solidWithMark([120, 130, 110], [220, 40, 40]));
  const source = kind === 'recolor'
    ? ({ op: 'recolor-surface', params: { left: 3750, top: 3750, right: 6250, bottom: 6250, red: 40, green: 90, blue: 180 } } as const)
    : ({ op: 'remove-mark', params: { left: 3750, top: 3750, right: 6250, bottom: 6250, inpaintQualified: false } } as const);
  const program: LayerProgram = {
    programId: runKey,
    sourceSha256: 'f'.repeat(64),
    steerEpoch: 0,
    intent: [{ id: 'i1', layerId: 'mark', say: kind === 'recolor' ? 'Recolor the patch.' : 'Remove the mark.' }],
    queries: [],
    pre: [{ id: 'mark', kind: 'patch', where: { pick: 1 }, protect: { pick: 2 }, detail: 'none', source }],
    reframe: null,
    post: [],
    attempts: [],
  };
  await writeFile(join(runDir, 'programs', '1.json'), JSON.stringify(program));
  const alpha = new Uint8Array(EDGE * EDGE);
  for (let y = ROI.y; y < ROI.y + ROI.height; y++) alpha.fill(255, y * EDGE + ROI.x, y * EDGE + ROI.x + ROI.width);
  await writePngRgba(join(runDir, 'mattes', 'mark.png'), alpha8ToRgba(EDGE, EDGE, alpha));
  await writeFile(join(bank, 'runs', `${runKey}.json`), JSON.stringify({
    schemaVersion: 1,
    runKey,
    taskId,
    prompt: kind === 'recolor' ? 'Make this patch dark blue.' : 'Remove the mark.',
    sourceWidth: EDGE,
    sourceHeight: EDGE,
    workingWidth: EDGE,
    workingHeight: EDGE,
    approvedArea: { kind: 'boxes', boxes: [ROI] },
    sourceFile: `runs/${runKey}/source.png`,
    resultFile: null,
    capturedReplay: {
      programs: [{ turnIndex: 1, mode: 'plan', file: `runs/${runKey}/programs/1.json` }],
      mattes: [{ layerId: 'mark', section: 'pre', file: `runs/${runKey}/mattes/mark.png`, roi: ROI, workingSize: { width: EDGE, height: EDGE }, reliable: true }],
      rankPicks: [],
    },
  }));
}

function makeWorker(variantB: boolean): GeneralImageWorkerPort {
  const forbidden = async (): Promise<never> => { throw new Error('forbidden'); };
  return {
    status: forbidden, propose: forbidden, experiment: forbidden, imageEdit: forbidden, cancel: forbidden,
    runLayerSource: async request => {
      if (request.kind !== 'recolor-surface' && request.kind !== 'remove-mark') {
        return { kind: 'refused', sourceKind: `inpaint:${request.kind}`, reason: 'Not in fixture.' };
      }
      const data = decodeGeneralImagePixels(request.crop)!;
      const alpha = Buffer.from(request.alpha8Base64, 'base64');
      if (request.kind === 'recolor-surface') {
        const rgb = variantB ? [40, 90, 180] : [50, 100, 190];
        for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([...rgb, 255], i * 4);
        return { kind: 'pixels', pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, data)!, summary: 'Recolored.', measurements: {} };
      }
      for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([120, 130, 110, 255], i * 4);
      return { kind: 'pixels', pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, data)!, summary: 'Removed.', measurements: {} };
    },
  };
}

describe('replayCapturesInProcess in compete ranking', () => {
  it('counts only the selected capture competitions, not unselected taskId siblings in a shared bank', async () => {
    const bank = join(await makeTemp(), 'bank');
    await mkdir(bank, { recursive: true });
    await writeSharedRun(bank, 'task', 'task', 'recolor');
    await writeSharedRun(bank, 'task__r2', 'task', 'remove');
    await writeFile(join(bank, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      captures: [
        { captureId: 'task', taskFamily: 'color-variant', sourceSha256: '1'.repeat(64), split: 'tune' },
        { captureId: 'task__r2', taskFamily: 'mark-removal', sourceSha256: '2'.repeat(64), split: 'check' },
      ],
    }));

    const captures = await loadCaptureBank(bank, { split: 'tune' });
    expect(captures.map(c => c.id)).toEqual(['task']);

    const out = join(await makeTemp(), 'out');
    const arm = (name: string, rev: string, variantB: boolean): ReplayAbArm => ({
      revision: rev,
      imageId: 'sha256:fixture',
      run: selected => replayCapturesInProcess({
        captures: selected, worker: makeWorker(variantB), outDir: join(out, name),
        dockerImageId: 'sha256:fixture', memory: '512m', signal: new AbortController().signal, ranking: 'compete',
      }),
    });

    const report = await runReplayAb({
      captures,
      arms: { A: arm('A', 'a'.repeat(40), false), B: arm('B', 'b'.repeat(40), true) },
      outDir: out, memory: '512m', workers: 1, staleAfterLandings: 30, evaluatorRevision: 'a'.repeat(40),
      ranking: 'compete',
    });

    expect(report.items[0]!.arms.A.status).toBe('ok');
    expect(report.items[0]!.arms.B.status).toBe('ok');
    expect(report.totals.changed).toBe(1);
    expect(report.competitionsRun).toEqual({ A: 0, B: 0 });
    expect(report.reach).toBe('no-evidence');
    expect(replayAbExitCode(report, { requireReach: true })).toBe(2);
  });
});
