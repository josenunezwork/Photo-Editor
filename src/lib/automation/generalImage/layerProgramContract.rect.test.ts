import { describe, expect, it } from 'vitest';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { parseGeneralImageLayerProgramReply, parseLayerProgram } from './layerProgramContract';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, Raster } from './layerProgramTypes';
import { rectMatteAlpha } from './matteExpr';
import { encodeGeneralImagePixels } from './pixels';
import { runSource } from './sources/runSource';
import type { GeneralImageAsset, GeneralImageWorkerPort } from './types';

const W = 96, H = 64;
const RECT = { left: 2500, top: 2500, right: 6000, bottom: 7500 };
const PART = { part: 'product' };

const adjust = (where: unknown) => ({ id: 'a', kind: 'adjust', where, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } });
const fill = (where: unknown) => ({ id: 'f', kind: 'patch', where, source: { fill: 'match-ring' }, detail: 'none' });

function wire(pre: unknown[]): unknown {
  return { programId: 'rect-worker', sourceSha256: 'e'.repeat(64), steerEpoch: 0, intent: [], queries: [], pre, reframe: null, post: [], attempts: [] };
}

function scene(): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    data[o] = 60 + x; data[o + 1] = 80 + y; data[o + 2] = (x * 3 + y * 5) % 200; data[o + 3] = 255;
  }
  return { width: W, height: H, data };
}

const atlas = {
  workingSize: { width: W, height: H }, nativeSize: { width: W, height: H },
  listParts: () => [], listPicks: () => [], isReliable: () => false, getPartMeta: () => null, getMask: () => null,
} as unknown as PartAtlas;

function noopWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return { status: unused, propose: unused, imageEdit: unused, experiment: unused, cancel: unused };
}

async function run(program: LayerProgram, viaWorker: boolean) {
  const working = scene();
  const asset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(W, H, working.data)! };
  const sources = viaWorker
    ? createGeneralImageProgramWorkerSources(noopWorker(), {
      source: asset, workingBytes: working.data, nativeSize: { width: W, height: H }, assets: [asset], layerSources: [],
      sceneModel: null, taskId: 'rect-worker', signal: AbortSignal.timeout(60_000),
      dispatchGenerativeSource: async () => { throw new Error('No paid call.'); },
    })
    : runSource;
  const result = await executeLayerProgram({
    program, atlas, target: 'preview', workingSource: working, nativeSource: working,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: sources,
  });
  return { before: working, after: result.raster };
}

describe('parseLayerProgram allowRect (rec-rectworker)', () => {
  it.each([['adjust', adjust], ['fill', fill]] as const)('%s: a compiled box program parses with allowRect and runs on the worker like main', async (_kind, layer) => {
    const raw = wire([layer({ rect: RECT })]);
    expect(parseLayerProgram(raw)).toBeNull();
    const program = parseLayerProgram(raw, { allowRect: true });
    expect(program).not.toBeNull();
    expect(program!.pre[0]!.where).toEqual({ rect: RECT });
    const main = await run(program!, false);
    const worker = await run(program!, true);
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

  it('a rect nested in a composite matte or a protect parses only with allowRect', () => {
    const raw = wire([{ ...adjust({ minus: [PART, { rect: RECT }] }), protect: { ring: { rect: RECT }, px: 2 } }]);
    expect(parseLayerProgram(raw)).toBeNull();
    expect(parseLayerProgram(raw, { allowRect: true })).not.toBeNull();
  });

  it('malformed rects are refused even with allowRect', () => {
    for (const bad of [
      { ...RECT, left: -1 }, { ...RECT, right: 10_001 }, { ...RECT, left: 6000 }, { ...RECT, top: 7500 },
      { ...RECT, left: 0.5 }, { ...RECT, extra: 1 }, { left: 0, top: 0, right: 10 },
    ]) expect(parseLayerProgram(wire([adjust({ rect: bad })]), { allowRect: true })).toBeNull();
    expect(parseLayerProgram(wire([adjust({ rect: RECT, part: 'product' })]), { allowRect: true })).toBeNull();
  });

  it('box-free programs parse identically with and without allowRect', () => {
    const raw = wire([adjust(PART), fill({ ring: PART, px: 3 })]);
    const plain = parseLayerProgram(raw);
    expect(plain).not.toBeNull();
    expect(parseLayerProgram(raw, { allowRect: true })).toEqual(plain);
  });

  it('a model plan carrying rect is refused', () => {
    const plan = (where: unknown) => ({ kind: 'layer-program-plan', intent: [], queries: [], pre: [adjust(where)], reframe: null, post: [], summary: 'Brighten.' });
    expect(parseGeneralImageLayerProgramReply(plan(PART))).not.toBeNull();
    expect(parseGeneralImageLayerProgramReply(plan({ rect: RECT }))).toBeNull();
    expect(parseGeneralImageLayerProgramReply(plan({ union: [PART, { rect: RECT }] }))).toBeNull();
  });
});
