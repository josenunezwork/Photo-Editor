import { describe, expect, it, vi } from 'vitest';
import { GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';
import { layerProgramCarriesRect, parseGeneralImageLayerProgramContext, parseLayerProgram, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { Doubt, LayerProgram, PartAtlas, Raster, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { rectMatteAlpha } from '@/lib/automation/generalImage/matteExpr';
import { runSource } from '@/lib/automation/generalImage/sources';
import type { PartQueryResolver } from '@/lib/automation/generalImage/layerProgramGrounding';
import { projectRememberedLayerProgram } from './generalImageRememberedProgram';
import { reparseHostLayerProgram, runLayerProgramFlow } from './layerProgramFlow';

const okGroundQuery: PartQueryResolver = entry => Object.freeze({
  kind: 'resolved' as const, id: entry.id, reliable: true,
  box: 'near' in entry.query && entry.query.near ? entry.query.near : Object.freeze({ left: 0, top: 0, right: 10_000, bottom: 10_000 }),
});
function raster(): Raster {
  const data = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const o = (y * 64 + x) * 4; data[o] = 60 + x; data[o + 1] = 80 + y; data[o + 2] = (x * 3 + y * 5) % 200; data[o + 3] = 255; }
  return { width: 64, height: 64, data };
}
function mask(x0: number, y0: number, x1: number, y1: number) { const m = new Uint8Array(64 * 64); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * 64 + x] = 255; return m; }
const picks: Record<number, Uint8Array> = { 1: mask(8, 8, 40, 48), 2: mask(46, 46, 60, 60) };
const masks: Record<string, Uint8Array> = { subject: picks[1]!, badge: picks[2]! };
const atlas: PartAtlas = {
  workingSize: { width: 64, height: 64 }, nativeSize: { width: 64, height: 64 },
  getMask(ref) { return 'pick' in ref ? picks[ref.pick] ?? null : masks[ref.part] ?? null; },
  isReliable: () => true, listPicks: () => [1, 2], listParts: () => Object.keys(masks),
};
const baseScene: LayerProgramWireScene = {
  native: { width: 64, height: 64 }, working: { width: 64, height: 64 }, backdrop: 'plain',
  subject: { x: 8, y: 8, width: 32, height: 40 }, tilt: null, corners: ['bottom-right'], logoReference: false, upscale: false,
  inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1250, top: 1250, right: 6250, bottom: 7500 }, reliable: true },
    { pick: 2, id: 'badge', kind: 'mark', label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true },
  ],
};
const RECT = { left: 2500, top: 2500, right: 5000, bottom: 7500 };
const hostRect = (id = 'remembered-layer-1'): LayerProgram => ({
  programId: 'host-rect', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Brighten the fixed place.', layerId: id }], queries: [],
  pre: [{ id, kind: 'adjust', where: { rect: RECT }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } }],
  reframe: null, post: [], attempts: [],
} as unknown as LayerProgram);
const common = {
  sourceSha256: 'a'.repeat(64), scene: baseScene, atlas, sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
  isSteerEpochCurrent: () => true, groundQuery: okGroundQuery, runSource,
} as const;
const outsideChanged = (before: Raster, after: Raster, rect = RECT) => {
  const a = rectMatteAlpha(rect, { width: 64, height: 64 }, { x: 0, y: 0, width: 64, height: 64 });
  let n = 0; for (let i = 0; i < 64 * 64; i++) if (!a[i] && [0, 1, 2].some(c => before.data[i * 4 + c] !== after.data[i * 4 + c])) n++;
  return n;
};

describe('AUDIT invariant 1: model text never rides a rect base', () => {
  it('F0 unit: the helper accepts a NEW rect, and a model-shaped layer, on any rect-carrying base', () => {
    const base = hostRect();
    const smuggled = { ...base, pre: [...base.pre, { id: 'model-layer', kind: 'adjust', where: { rect: { left: 0, top: 0, right: 10000, bottom: 10000 } }, node: { type: 'brightness-contrast', params: { brightness: -0.9 } } }], intent: [...base.intent, { id: 'i2', say: 'x', layerId: 'model-layer' }] } as unknown as LayerProgram;
    console.log('F0 reparse(new whole-canvas rect on rect base) =>', reparseHostLayerProgram(smuggled, base) ? 'ACCEPTED' : 'refused');
    expect(reparseHostLayerProgram(smuggled, base)).toBeNull();
  });

  it('F1 a model diff on a rect-carrying starting program must not yield a kept rect under model-authored intent/layers', async () => {
    const startingProgram = projectRememberedLayerProgram(hostRect('s1'), 'task-1', 'brighten');
    console.log('F1 projected starting program carries rect:', startingProgram ? layerProgramCarriesRect(startingProgram) : null);
    expect(startingProgram).not.toBeNull();
    const ctxSeen: unknown[] = [];
    const propose = vi.fn(async (ctx: { startingProgram?: LayerProgram }) => {
      ctxSeen.push(parseGeneralImageLayerProgramContext(ctx) ? 'ctx-parses' : 'ctx-REFUSED-by-wire-parse');
      if (ctx.startingProgram) return {
        kind: 'layer-program-diff' as const,
        intent: [{ id: 'i-m', say: 'Darken the badge.', layerId: 'model-layer' }, { id: 'i-k', say: 'Black out this area (model words).', layerId: 'remembered-layer-1' }],
        queries: [], removeLayerIds: [],
        upsertPre: [{ id: 'model-layer', kind: 'adjust' as const, where: { pick: 2 }, node: { type: 'brightness-contrast', params: { brightness: -0.5 } } }],
        reframe: null, keepReframe: true, upsertPost: [], summary: 'Diff on the remembered program.',
      };
      return { kind: 'layer-program-cannot-meet' as const, layerId: 'x', reason: 'stop', deliverBestDraft: false, summary: 'stop' };
    });
    const src = raster();
    const outcome = await runLayerProgramFlow({
      ...common, programId: 'p-f1', workingSource: src, pace: 'until-accepted', startingProgram: startingProgram!,
      signal: new AbortController().signal, review: async () => ({ state: 'clean', doubts: [] }), propose: propose as never,
    } as never);
    const program = 'program' in outcome ? outcome.program : null;
    console.log('F1', outcome.status, ctxSeen, program ? JSON.stringify({ pre: program.pre.map(l => [l.id, l.where]), intent: program.intent }) : null);
    expect(outcome.status === 'completed' && program !== null && layerProgramCarriesRect(program) && program.pre.some(l => l.id === 'model-layer')).toBe(false);
  });

  it('F1b with the real client wire check emulated, a rect starting program makes the plan call throw instead of falling back to a fresh plan', async () => {
    const startingProgram = projectRememberedLayerProgram(hostRect('s1'), 'task-1', 'brighten')!;
    const propose = vi.fn(async (ctx: { startingProgram?: LayerProgram }) => {
      if (!parseGeneralImageLayerProgramContext(ctx)) throw new GeneralImageUnsentModelRequestError('invalid-request', 'Invalid layer program context.');
      return {
        kind: 'layer-program-plan' as const, intent: [{ id: 'i-fresh', say: 'Brighten the product.', layerId: 'l-fresh' }], queries: [],
        pre: [{ id: 'l-fresh', kind: 'adjust' as const, where: { pick: 1 }, node: { type: 'brightness-contrast', params: { brightness: 0.2 } } }],
        reframe: null, post: [], summary: 'Fresh plan.',
      };
    });
    let thrown: unknown = null; let status: string | null = null;
    try {
      const outcome = await runLayerProgramFlow({
        ...common, programId: 'p-f1b', workingSource: raster(), pace: 'until-accepted', startingProgram,
        signal: new AbortController().signal, review: async () => ({ state: 'clean', doubts: [] }), propose: propose as never,
      } as never);
      status = outcome.status;
    } catch (error) { thrown = error; }
    console.log('F1b', status, thrown instanceof Error ? thrown.name + ': ' + thrown.message : thrown, 'propose calls', propose.mock.calls.length);
    expect(thrown).toBeNull();
    expect(status).toBe('completed');
  });
});

describe('AUDIT invariant 2: a fixed place is never widened by a review finding', () => {
  it('F3 a critic where-finding on a rect layer must not grow the rect', async () => {
    const review = vi.fn(async (): Promise<Verdict> => review.mock.calls.length === 1
      ? { state: 'look', doubts: [{ layerId: 's1', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Edge fringe around the brightened area.' } as Doubt] }
      : { state: 'clean', doubts: [] });
    const src = raster();
    const open = hostRect('s1');
    const outcome = await runLayerProgramFlow({
      ...common, programId: 'p-f3', workingSource: src, pace: 'until-complete', existingProgram: open,
      signal: new AbortController().signal, review,
      propose: (async () => ({ kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'stop', deliverBestDraft: true, summary: 'stop' })) as never,
    } as never);
    const program = 'program' in outcome ? outcome.program : null;
    const execution = 'execution' in outcome ? (outcome as { execution: { raster: Raster } | null }).execution : null;
    const where = program?.pre.find(l => l.id === 's1')?.where;
    console.log('F3', outcome.status, 'reviews', review.mock.calls.length, JSON.stringify(where), JSON.stringify(program?.attempts.map(a => [a.rung, a.outcome, a.reason])),
      execution ? 'px outside rect changed: ' + outsideChanged(src, execution.raster) : 'no execution');
    console.log('F3 main-branch parse of the widened program:', program && parseLayerProgram(program) ? 'accepted' : 'refused (plain parser)');
    expect(where).toEqual({ rect: RECT });
    if (execution) expect(outsideChanged(src, execution.raster)).toBe(0);
  });
});
