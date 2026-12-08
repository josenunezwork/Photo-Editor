// Compete ranking binds the frozen replay to the competition winner's own pixels.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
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

async function makeTemp(): Promise<string> {
  const dir = await replayAbPath(await mkdtemp(join(tmpdir(), 'frozen-compete-')));
  tempDirs.push(dir);
  return dir;
}

describe('rehearseFrozenSolver in compete ranking', () => {
  it('renders the guided-patch winner chosen by runLayerCompetition instead of re-running plain inpaint:lama', async () => {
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
    const program: LayerProgram = {
      programId: 'wood',
      sourceSha256: 'e'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i1', layerId: 'plug', say: 'Remove the dark square.' }],
      queries: [],
      pre: [{ id: 'plug', kind: 'patch', where: { part: 'plug' }, source: { inpaint: 'lama' }, detail: 'none' }],
      reframe: null,
      post: [],
      attempts: [],
    };
    await writeFile(join(dir, 'runs', runKey, 'programs', '1.json'), JSON.stringify(program));
    const paddedRoi = { x: plugRoi.x - 12, y: plugRoi.y - 12, width: plugRoi.width + 24, height: plugRoi.height + 24 };
    await writePngRgba(join(dir, 'runs', runKey, 'mattes', 'plug.png'), alpha8ToRgba(W, H, alpha));
    await writeFile(join(dir, 'runs', runKey + '.json'), JSON.stringify({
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

    const report = await rehearseFrozenSolver({
      captureDir: dir, worker, dockerImageId: 'sha256:test', memory: '512m', ranking: 'compete',
      outDir: join(dir, 'out'), signal: new AbortController().signal,
    });

    const competed = await spy.mock.results[0]!.value;
    expect(competed?.winner.proposal.id).toBe('plug:guided-patch');
    expect(report.cases[0]!.sha256).toBe(rehearsalRasterDigest(competed!.winner.raster));
  });
});
