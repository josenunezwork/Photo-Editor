import { describe, expect, it } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { Layer, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { PERSPECTIVE_STRAIGHTEN_COPY } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { LayerSourceRefusedError } from '@/lib/automation/generalImage/layerProgramRunner';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture } from './layerProgramFlow.unionPaid.fixture';

// Live R03 (receipt out/R03-r1): a perspective-only plan on a photo without agreeing verticals. The reframe refused
// on every render and the planner answered every repair turn `layer-program-cannot-meet` for 'reframe', but the host
// "omitted" the refused layer without removing the reframe and re-rendered the same program until the call cap
// (24 model calls). The planner's cannot-meet must stand.

const size = { width: 48, height: 48 };
const flat: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4).fill(140) };
for (let i = 3; i < flat.data.length; i += 4) flat.data[i] = 255;
const atlas: PartAtlas = { workingSize: size, nativeSize: size, getMask: () => new Uint8Array(size.width * size.height).fill(255),
  isReliable: () => true, listPicks: () => [], listParts: () => ['whole-photo'] };
const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'uncertain', subject: null, tilt: null, corners: [],
  logoReference: false, upscale: false, parts: [], perspective: true };
const toneScene: LayerProgramWireScene = { ...scene, perspectiveCompound: { kind: 'tone', position: 'post' }, parts: [
  { id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] };
const PLANNER_REASON = 'The photo has no reliable vertical lines to straighten against.';
const CALL_BUDGET = 12;

const tone: Layer = { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.3 }, opacity: 1 } };

function run(post: readonly Layer[]) {
  const calls = { propose: 0, repairTargets: [] as string[], programs: [] as LayerProgram[] };
  const input: LayerProgramFlowInput = {
    programId: 'r03', sourceSha256: 'a'.repeat(64), goal: 'Correct the perspective.', workingSource: flat, scene: post.length ? toneScene : scene, atlas,
    pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    onProgram: program => { calls.programs.push(program); },
    propose: async context => {
      calls.propose++;
      if (calls.propose > CALL_BUDGET) throw new Error('model-call budget exhausted');
      if (context.mode === 'plan') {
        return { kind: 'layer-program-plan', queries: [], pre: [], reframe: { kind: 'perspective', width: 0, height: 0 }, post: [...post],
          intent: [{ id: 'goal', layerId: 'reframe', say: 'Correct the perspective.' },
            ...post.map(layer => ({ id: `i-${layer.id}`, layerId: layer.id, say: 'Brighten.' }))],
          summary: 'Correct the perspective.' };
      }
      if (context.mode === 'repair') calls.repairTargets.push(context.repair.targetLayerId);
      return { kind: 'layer-program-cannot-meet', layerId: 'reframe', reason: PLANNER_REASON, deliverBestDraft: true, summary: PLANNER_REASON };
    },
    review: async () => ({ state: 'clean', doubts: [] }),
    runSource: (_operation, crop) => crop,
  };
  return { input, calls };
}

const attemptsOf = (program: LayerProgram | null | undefined) =>
  (program?.attempts ?? []).map(attempt => `${attempt.layerId}:${attempt.outcome}`);

describe('runLayerProgramFlow: a refused reframe the planner cannot meet', () => {
  it('R03 shape (perspective only): one refusal, one cannot-meet, the planner\'s reason, two model calls', async () => {
    const { input, calls } = run([]);
    const outcome = await runLayerProgramFlow(input);
    const attempts = attemptsOf(calls.programs.at(-1));
    expect(attempts.filter(item => item.endsWith(':refused')), 'refused attempts').toEqual(['reframe:refused']);
    expect(attempts.filter(item => item.endsWith(':cannot-meet')), 'cannot-meet attempts').toEqual(['reframe:cannot-meet']);
    expect(outcome.status).toBe('cannot-meet');
    expect(outcome.status === 'cannot-meet' ? outcome.reason : null).toBe(PLANNER_REASON);
    expect(outcome.modelCalls).toBe(2);
    expect(calls.propose).toBe(2);
    expect(calls.repairTargets).toEqual(['reframe']);
    expect(PERSPECTIVE_STRAIGHTEN_COPY.unavailable).toMatch(/tilted vertical lines/);
  });

  it('perspective + an adjust layer: the reframe is dropped, the adjust layer still renders, no loop', async () => {
    const { input, calls } = run([tone]);
    const outcome = await runLayerProgramFlow(input);
    const attempts = attemptsOf(calls.programs.at(-1));
    expect(attempts.filter(item => item.endsWith(':refused')), 'refused attempts').toEqual(['reframe:refused']);
    expect(calls.propose, 'plan + one repair turn').toBe(2);
    expect(outcome.status).toBe('completed');
    expect(attempts.filter(item => item.startsWith('tone:')), 'no refusal blamed on the adjust layer').toEqual([]);
    expect(outcome.execution?.retainedAdjustments.map(layer => layer.layerId), 'the adjust layer rendered').toEqual(['tone']);
    expect(outcome.execution?.reframeFrame ?? null).toBeNull();
    const final = outcome.program;
    expect(final?.reframe ?? null).toBeNull();
    expect(final?.post.map(layer => layer.id)).toEqual(['tone']);
    expect(outcome.execution).not.toBeNull();
  });
});

// Recorded on main (e4ca1ededd) by this test's own trace: renders, attempts, repair turns and outcome, in order.
const MAIN_TRACE: readonly string[] = [
  'propose plan',
  'program s1,s2 | s1,s2 | none | ',
  'run s1 inpaint',
  'program s1,s2 | s1,s2 | none | s1:refused',
  'program s1,s2 | s1,s2 | none | s1:refused,s1:applied',
  'run s1 inpaint',
  'program s1,s2 | s1,s2 | none | s1:refused,s1:applied,s1:refused',
  'program s1,s2 | s1,s2 | none | s1:refused,s1:applied,s1:refused,s1:applied',
  'run s1 op',
  'program s1,s2 | s1,s2 | none | s1:refused,s1:applied,s1:refused,s1:applied,s1:refused',
  'program s1,s2 | s1,s2 | none | s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s1:applied',
  'run s1 fill',
  'program s1,s2 | s1,s2 | none | s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s1:applied,s1:refused',
  'propose repair s1',
  'program s2 | s2 | none | s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s1:applied,s1:refused',
  'run s2 inpaint',
  'program s2,s2_over_8 | s2,s2_over_8 | none | s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s2:applied',
  'program s2,s2_over_8 | s2,s2_over_8 | none | s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s2:applied,s2:superseded',
  'program s2,s2_over_8 | s2,s2_over_8 | none | s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s2:applied,s2:superseded,s2:cannot-meet',
  'propose repair s2',
  'program s2,s2_over_8 | s2,s2_over_8 | none | s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s1:applied,s1:refused,s2:applied,s2:superseded,s2:cannot-meet,s2:cannot-meet',
  'outcome cannot-meet 3 Cannot.',
];

describe('runLayerProgramFlow: a refused patch layer with a sibling (rule 12 counter)', () => {
  it('omits the refused patch and keeps its sibling exactly as main does', async () => {
    const f = createFixture('union');
    const trace: string[] = [];
    const layers: Layer[] = ['s1', 's2'].map(id => ({ id, kind: 'patch', where: { part: id }, detail: 'none', source: { inpaint: 'lama' } }));
    let proposals = 0;
    const input: LayerProgramFlowInput = {
      ...f.flowInput,
      imageServicesAllowed: false,
      onProgram: program => {
        trace.push(`program ${program.pre.map(layer => layer.id).join(',')} | ${program.intent.map(item => item.layerId).join(',')}`
          + ` | ${program.reframe?.kind ?? 'none'} | ${attemptsOf(program).join(',')}`);
      },
      propose: async context => {
        proposals++;
        if (proposals > CALL_BUDGET) throw new Error('model-call budget exhausted');
        trace.push(`propose ${context.mode}${context.mode === 'repair' ? ` ${context.repair.targetLayerId}` : ''}`);
        if (context.mode === 'plan') {
          return { kind: 'layer-program-plan', queries: [], reframe: null, post: [], pre: layers,
            intent: layers.map(layer => ({ id: `i-${layer.id}`, layerId: layer.id, say: 'Remove the mark.' })), summary: 'Remove marks.' };
        }
        return { kind: 'layer-program-cannot-meet', layerId: context.mode === 'repair' ? context.repair.targetLayerId : 's1',
          reason: 'Cannot.', deliverBestDraft: true, summary: 'Cannot.' };
      },
      // s1's matte spans rows 30-39 and s2's rows 42-51: the crop's centre row tells which layer's Source is running.
      runSource: (operation, crop) => {
        const id = crop.roi.y + crop.roi.height / 2 < 41 ? 's1' : 's2';
        trace.push(`run ${id} ${Object.keys(operation)[0]}`);
        if (id === 's1') throw new LayerSourceRefusedError('s1', 'inpaint:lama', 'Refused.');
        return crop;
      },
    };
    const outcome = await runLayerProgramFlow(input);
    trace.push(`outcome ${outcome.status} ${outcome.modelCalls} ${outcome.status === 'cannot-meet' ? outcome.reason : ''}`);
    expect(trace).toEqual(MAIN_TRACE);
    // The omission ran: the program after the s1 repair turn is s2 alone, its intent with it.
    expect(trace).toContain('propose repair s1');
    expect(trace.some(line => line.startsWith('program s2 | s2 |'))).toBe(true);
  });
});
