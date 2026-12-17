import { describe, expect, it } from 'vitest';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { rectMatteAlpha } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { runSource } from '@/lib/automation/generalImage/sources/runSource';
import type { GeneralImageAsset, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';
import { adaptResolveMatteForRunner } from './layerProgramFlow';

const W = 96, H = 64;
const RECT = { left: 2500, top: 2500, right: 6000, bottom: 7500 };

function scene(): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    data[o] = 60 + x; data[o + 1] = 80 + y; data[o + 2] = (x * 3 + y * 5) % 200; data[o + 3] = 255;
  }
  return { width: W, height: H, data };
}

function atlasFor(): PartAtlas {
  return {
    workingSize: { width: W, height: H }, nativeSize: { width: W, height: H },
    listParts: () => [], listPicks: () => [], isReliable: () => false, getPartMeta: () => null, getMask: () => null,
  } as PartAtlas;
}

function noopWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return { status: unused, propose: unused, imageEdit: unused, experiment: unused, cancel: unused };
}

function programOf(pre: LayerProgram['pre']): LayerProgram {
  return { programId: 'rect-parity', sourceSha256: 'e'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [], pre };
}

const LAYERS: Record<string, LayerProgram['pre']> = {
  adjust: [{ id: 'a', kind: 'adjust', where: { rect: RECT }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } }] as unknown as LayerProgram['pre'],
  fill: [{ id: 'f', kind: 'patch', where: { rect: RECT }, source: { fill: 'match-ring' }, detail: 'none' }] as unknown as LayerProgram['pre'],
};

async function run(pre: LayerProgram['pre'], viaWorker: boolean) {
  const working = scene();
  const asset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(W, H, working.data)! };
  const sources = viaWorker
    ? createGeneralImageProgramWorkerSources(noopWorker(), {
      source: asset, workingBytes: working.data, nativeSize: { width: W, height: H }, assets: [asset], layerSources: [],
      sceneModel: null, taskId: 'rect-parity', signal: AbortSignal.timeout(60_000),
      dispatchGenerativeSource: async () => { throw new Error('No paid call.'); },
    })
    : runSource;
  const result = await executeLayerProgram({
    program: programOf(pre), atlas: atlasFor(), target: 'preview', workingSource: working, nativeSource: working,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: sources,
  });
  return { before: working, after: result.raster };
}

describe('rect matte on the paired program worker (rec-rectrun)', () => {
  it.each(Object.keys(LAYERS))('%s: worker and main thread write the same pixels, only inside the rect', async (kind) => {
    const main = await run(LAYERS[kind]!, false);
    const worker = await run(LAYERS[kind]!, true);
    expect(Buffer.from(worker.after.data).equals(Buffer.from(main.after.data))).toBe(true);
    const alpha = rectMatteAlpha(RECT, { width: W, height: H }, { x: 0, y: 0, width: W, height: H });
    let inside = 0, outside = 0;
    for (let i = 0; i < W * H; i++) {
      const changed = [0, 1, 2, 3].some(c => worker.after.data[i * 4 + c] !== worker.before.data[i * 4 + c]);
      if (changed && alpha[i] === 0) outside++;
      if (changed && alpha[i] === 255) inside++;
    }
    expect(outside).toBe(0);
    expect(inside).toBeGreaterThan(0);
  });
});
