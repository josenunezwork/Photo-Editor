import { describe, expect, it } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { Layer, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';

// ag-reframeloop follow-up: when a refused frame expansion is dropped, the post layer that fills the added canvas
// (matte `{ part: 'frame-extension' }`) has nothing left to fill. It goes with the reframe, its intent with it.

const size = { width: 48, height: 48 };
const flat: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4).fill(140) };
for (let i = 3; i < flat.data.length; i += 4) flat.data[i] = 255;
const partsAsked: string[] = [];
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size,
  getMask: ref => {
    if ('part' in ref) partsAsked.push(ref.part);
    return 'part' in ref && ref.part === 'whole-photo' ? new Uint8Array(size.width * size.height).fill(255) : null;
  },
  isReliable: ref => 'part' in ref && ref.part === 'whole-photo', listPicks: () => [], listParts: () => ['whole-photo'],
};
const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'uncertain', subject: null, tilt: null, corners: [],
  logoReference: false, upscale: false, perspective: false, parts: [
    { id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] };
const PLANNER_REASON = 'The canvas cannot be widened on this photo.';
const REFUSAL = 'The frame expansion was refused.';
const CALL_BUDGET = 12;

const expand = { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto',
  expand: { left: 0, top: 0, right: 16, bottom: 0 } } as const;
const outpaint: Layer = { id: 'outpaint', kind: 'patch', where: { part: 'frame-extension' }, source: { fill: [40, 80, 120] }, detail: 'none' };
const tone: Layer = { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.3 }, opacity: 1 } };

function run(post: readonly Layer[]) {
  partsAsked.length = 0;
  const calls = { propose: 0, repairTargets: [] as string[], programs: [] as LayerProgram[], refusals: 0 };
  const input: LayerProgramFlowInput = {
    programId: 'expand', sourceSha256: 'a'.repeat(64), goal: 'Widen the canvas.', workingSource: flat, scene, atlas,
    pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    onProgram: program => { calls.programs.push(program); },
    // The host's frame hook refuses the expansion the way a worker refusal arrives: a 'reframe:' Source kind.
    retainedReframe: reframe => {
      if (reframe.kind === 'frame' && reframe.expand) {
        calls.refusals++;
        throw new SourceUnavailableError('reframe:expand', REFUSAL);
      }
      return undefined;
    },
    propose: async context => {
      calls.propose++;
      if (calls.propose > CALL_BUDGET) throw new Error('model-call budget exhausted');
      if (context.mode === 'plan') {
        return { kind: 'layer-program-plan', queries: [], pre: [], reframe: expand, post: [...post],
          intent: [{ id: 'goal', layerId: 'reframe', say: 'Widen the canvas.' },
            ...post.map(layer => ({ id: `i-${layer.id}`, layerId: layer.id, say: 'Fill or brighten.' }))],
          summary: 'Widen the canvas.' };
      }
      if (context.mode === 'repair') calls.repairTargets.push(context.repair?.targetLayerId ?? '?');
      return { kind: 'layer-program-cannot-meet', layerId: 'reframe', reason: PLANNER_REASON, deliverBestDraft: true, summary: PLANNER_REASON };
    },
    review: async () => ({ state: 'clean', doubts: [] }),
    runSource: (_operation, crop) => crop,
  };
  return { input, calls };
}

const attemptsOf = (program: LayerProgram | null | undefined) =>
  (program?.attempts ?? []).map(attempt => `${attempt.layerId}:${attempt.outcome}`);

describe('runLayerProgramFlow: a refused frame expansion drops its frame-extension layer', () => {
  it('expand + frame-extension fill + tone: the fill goes with the reframe, tone renders, completed', async () => {
    const { input, calls } = run([outpaint, tone]);
    const outcome = await runLayerProgramFlow(input);
    const attempts = attemptsOf(calls.programs.at(-1));
    expect(calls.refusals, 'the runner reached the expansion once').toBe(1);
    expect(attempts.filter(item => item.endsWith(':refused')), 'refused attempts').toEqual(['reframe:refused']);
    expect(calls.propose, 'plan + one repair turn').toBe(2);
    expect(calls.repairTargets).toEqual(['reframe']);
    // The program after the omission has neither the reframe nor the fill that depended on it.
    const omitted = calls.programs.find(program => program.reframe === null);
    expect(omitted?.post.map(layer => layer.id)).toEqual(['tone']);
    expect(omitted?.intent.map(item => item.layerId)).toEqual(['tone']);
    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') return;
    expect(outcome.program.reframe).toBeNull();
    expect(outcome.program.post.map(layer => layer.id)).toEqual(['tone']);
    expect(outcome.execution.reframeFrame ?? null).toBeNull();
    expect(outcome.execution.retainedAdjustments.map(layer => layer.layerId), 'the tone layer rendered').toEqual(['tone']);
    expect(outcome.execution.retainedPatches, 'nothing rendered into a canvas that no longer exists').toEqual([]);
    expect(attempts.filter(item => item.startsWith('outpaint:') || item.startsWith('tone:'))).toEqual([]);
    expect(partsAsked.filter(part => part === 'frame-extension'), 'no grounding of the dropped part').toEqual([]);
  });

  it('expand + frame-extension fill only: cannot-meet with the planner\'s reason in two model calls', async () => {
    const { input, calls } = run([outpaint]);
    const outcome = await runLayerProgramFlow(input);
    const attempts = attemptsOf(calls.programs.at(-1));
    expect(calls.refusals).toBe(1);
    expect(attempts.filter(item => item.endsWith(':refused'))).toEqual(['reframe:refused']);
    expect(attempts.filter(item => item.endsWith(':cannot-meet'))).toEqual(['reframe:cannot-meet']);
    expect(outcome.status).toBe('cannot-meet');
    expect(outcome.status === 'cannot-meet' ? outcome.reason : null).toBe(PLANNER_REASON);
    expect(outcome.modelCalls).toBe(2);
    expect(calls.propose).toBe(2);
    expect(calls.programs.some(program => program.reframe === null), 'no orphan fill program').toBe(false);
    expect(partsAsked.filter(part => part === 'frame-extension')).toEqual([]);
  });
});
