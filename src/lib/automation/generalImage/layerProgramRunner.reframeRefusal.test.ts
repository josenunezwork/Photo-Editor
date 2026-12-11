import { describe, expect, it } from 'vitest';
import { runLayerProgramFlow, type LayerProgramFlowInput } from '@/automationRuntime/generalImage/layerProgramFlow';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LayerProgramWireScene } from './layerProgramContract';
import { applyLayerReframe, layerReframeCanvasRefusalCount } from './layerProgramRunner';
import type { Size } from '@/lib/marketplace/types';
import type { LayerProgram, PartAtlas, Raster, ReframeSpec } from './layerProgramTypes';
import { SourceUnavailableError } from './sources/types';

// A frame, straighten or expand whose canvas cannot be planned used to throw a plain Error, which the flow rethrew and
// the task reported as 'provider-unavailable'. It is now the reframe's own refusal ('reframe:frame' | 'reframe:straighten'
// | 'reframe:expand') with a sentence that names the requested size and the supported canvas, so the planner can repair it.

const size = { width: 48, height: 48 };

function gradient(): Raster {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y += 1) {
    for (let x = 0; x < size.width; x += 1) {
      const product = x > 14 && x < 34 && y > 12 && y < 38;
      data.set(product ? [90, 60, 40, 255] : [200 + (x % 7), 196 + (y % 5), 190, 255], (y * size.width + x) * 4);
    }
  }
  return { ...size, data };
}

const frame = (width: number, height: number): ReframeSpec => ({
  kind: 'frame', width, height, square: false, margin: null, marginPixels: null, padding: [128, 128, 128],
});
const straighten = (width: number, height: number): ReframeSpec => ({ kind: 'straighten', width, height, rotationDegrees: 3 });
const expand = (left: number): ReframeSpec => ({
  kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: [128, 128, 128],
  expand: { left, top: 2, right: 4, bottom: 0 },
});

// Each cell is admissible to the contract (sides within the project limit, expansion within the photo), so the planner
// can send it and only the runner finds the canvas too large: 16000 by 16000 and 16384 by 16384 exceed the pixel budget.
const big = { width: 8192, height: 8192 };
const REFUSAL_CELLS: readonly Readonly<{ name: string; reframe: ReframeSpec; native: Size; kind: string; size: string }>[] = [
  { name: 'a frame whose requested size has no output', reframe: { ...frame(16_000, 16_000), subject: { part: 'whole-photo' } } as ReframeSpec,
    native: size, kind: 'reframe:frame', size: 'width 16000, height 16000' },
  { name: 'a straighten that cannot be planned', reframe: straighten(12_000, 12_000), native: size,
    kind: 'reframe:straighten', size: 'width 12000, height 12000' },
  { name: 'an oversized expand', reframe: { ...expand(0), expand: { left: 8192, top: 8192, right: 0, bottom: 0 } } as ReframeSpec, native: big,
    kind: 'reframe:expand', size: 'width 16384, height 16384' },
];

describe('applyLayerReframe: a canvas that cannot be planned is the reframe\'s refusal', () => {
  for (const cell of REFUSAL_CELLS) {
    it(cell.name, () => {
      const before = layerReframeCanvasRefusalCount();
      let caught = null as unknown;
      try {
        applyLayerReframe(gradient(), cell.reframe, null, 'preview', cell.native);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(SourceUnavailableError);
      const error = caught as SourceUnavailableError;
      expect(error.sourceKind).toBe(cell.kind);
      // One plain sentence naming the requested size and the supported canvas; no ASCII `WxH` (dimension-copy rule).
      expect(error.message).toContain(cell.size);
      expect(error.message).toContain('16384 pixels on a side');
      expect(error.message).toMatch(/ask for a smaller size\.$/);
      expect(error.message).not.toMatch(/\d\s*x\s*\d/);
      expect(layerReframeCanvasRefusalCount() - before, 'the refusal helper ran once').toBe(1);
    });
  }
});

// sha256 of each successful reframe's raster and output size, recorded on main (e2c556629a) by this test.
const MAIN_SUCCESS_DIGESTS: Readonly<Record<string, string>> = {
  'frame 64 by 40':
    '64,40:a687635db81b3766c387d6d2ed56656cafce99f6e271e0eca489c5916d540a61',
  'frame 64 by 40 (keep)':
    '64,40:a687635db81b3766c387d6d2ed56656cafce99f6e271e0eca489c5916d540a61',
  'square frame':
    '48,48:b14775590c4ff4948e0b84eba0eac2f6bbe7f1ac8a268c04971865ba41a450eb',
  'square frame (keep)':
    '48,48:b14775590c4ff4948e0b84eba0eac2f6bbe7f1ac8a268c04971865ba41a450eb',
  'straighten 3 degrees':
    '48,48:633e8f4fcccc5db8e22f8401a549b402d5bef894dd35b7d78f598fc693b9116d',
  'straighten 3 degrees (keep)':
    '48,48:633e8f4fcccc5db8e22f8401a549b402d5bef894dd35b7d78f598fc693b9116d',
  'expand small':
    '58,50:e276d3b10c8a1c0cddc1b5e99e929f9f144398602314c6b694275fbb78aa4be7',
  'expand small (keep)':
    '58,50:e276d3b10c8a1c0cddc1b5e99e929f9f144398602314c6b694275fbb78aa4be7',
  'crop centre':
    '24,24:2960f2db5126058b51c3fcb4d57028360b831ee5d54a8f96e416ed1c82aede7f',
  'crop centre (keep)':
    '24,24:2960f2db5126058b51c3fcb4d57028360b831ee5d54a8f96e416ed1c82aede7f',
};

const SUCCESS_CELLS: readonly Readonly<{ name: string; reframe: ReframeSpec }>[] = [
  { name: 'frame 64 by 40', reframe: frame(64, 40) },
  { name: 'square frame', reframe: { ...frame(0, 0), square: true } as ReframeSpec },
  { name: 'straighten 3 degrees', reframe: straighten(0, 0) },
  { name: 'expand small', reframe: expand(6) },
  { name: 'crop centre', reframe: { kind: 'crop', box: { left: 2500, top: 2500, right: 7500, bottom: 7500 }, width: 0, height: 0, margin: 0, padding: 'refuse' } },
];

describe('applyLayerReframe: successful reframes are byte-identical to main (rule 12 counter)', () => {
  it('never reaches the refusal helper and keeps main\'s bytes', async () => {
    const before = layerReframeCanvasRefusalCount();
    const digests: Record<string, string> = {};
    for (const cell of SUCCESS_CELLS) {
      for (const target of ['preview', 'native-keep'] as const) {
        const { raster } = applyLayerReframe(gradient(), cell.reframe, null, target, size);
        const key = target === 'preview' ? cell.name : `${cell.name} (keep)`;
        digests[key] = `${raster.width},${raster.height}:${await sha256Bytes(raster.data)}`;
      }
    }
    expect(layerReframeCanvasRefusalCount() - before, 'no success cell reaches a refusal').toBe(0);
    expect(digests).toEqual(MAIN_SUCCESS_DIGESTS);
  });
});

// The flow cell mirrors layerProgramFlow.reframeRefusal.test.ts: the planner answers cannot-meet for 'reframe'.
const atlasFor = (native: Size): PartAtlas => ({ workingSize: size, nativeSize: native,
  getMask: () => new Uint8Array(size.width * size.height).fill(255),
  isReliable: () => true, listPicks: () => [], listParts: () => ['whole-photo'] });
const sceneFor = (native: Size): LayerProgramWireScene => ({ native, working: size, backdrop: 'uncertain', subject: null, tilt: 3,
  corners: [], logoReference: false, upscale: false, perspective: false,
  parts: [{ id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] });
const PLANNER_REASON = 'The requested canvas is too large for this photo.';

function flowRun(reframe: ReframeSpec, native: Size) {
  const calls = { propose: 0, repairTargets: [] as string[], programs: [] as LayerProgram[] };
  const input: LayerProgramFlowInput = {
    programId: 'reframe-refusal', sourceSha256: 'a'.repeat(64), goal: 'Reframe the photo.', workingSource: gradient(),
    scene: sceneFor(native), atlas: atlasFor(native),
    pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    onProgram: program => { calls.programs.push(program); },
    propose: async context => {
      calls.propose++;
      if (calls.propose > 12) throw new Error('model-call budget exhausted');
      if (context.mode === 'plan') {
        return { kind: 'layer-program-plan', queries: [], pre: [], reframe, post: [],
          intent: [{ id: 'goal', layerId: 'reframe', say: 'Reframe the photo.' }], summary: 'Reframe the photo.' };
      }
      if (context.mode === 'repair') calls.repairTargets.push(context.repair?.targetLayerId ?? '?');
      return { kind: 'layer-program-cannot-meet', layerId: 'reframe', reason: PLANNER_REASON, deliverBestDraft: true, summary: PLANNER_REASON };
    },
    review: async () => ({ state: 'clean', doubts: [] }),
    runSource: (_operation, crop) => crop,
  };
  return { input, calls };
}

describe('runLayerProgramFlow: the same programs become a refusal the planner sees, not a task failure', () => {
  for (const cell of REFUSAL_CELLS) {
    it(cell.name, async () => {
      const { input, calls } = flowRun(cell.reframe, cell.native);
      const before = layerReframeCanvasRefusalCount();
      const outcome = await runLayerProgramFlow(input);
      expect(layerReframeCanvasRefusalCount() - before, 'the runner refused').toBeGreaterThan(0);
      const attempts = (calls.programs.at(-1)?.attempts ?? []);
      const refused = attempts.filter(attempt => attempt.outcome === 'refused');
      // A frame may get the host's one size snap and refuse again; every refusal is the reframe's, with the new kind.
      expect(refused.length).toBeGreaterThan(0);
      expect(new Set(refused.map(attempt => `${attempt.layerId}:${attempt.sourceKind}`))).toEqual(new Set([`reframe:source:${cell.kind}`]));
      expect(refused[0]!.reason).toContain(cell.size);
      expect(calls.repairTargets, 'the planner was asked to repair the reframe').toEqual(['reframe']);
      expect(outcome.status).toBe('cannot-meet');
      expect(outcome.status === 'cannot-meet' ? outcome.reason : null).toBe(PLANNER_REASON);
      expect(outcome.modelCalls, 'plan + one repair turn').toBe(2);
    });
  }
});
