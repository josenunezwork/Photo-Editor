import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import type { PartQueryResolver } from '@/lib/automation/generalImage/layerProgramGrounding';
import { runLayerProgramFlow } from './layerProgramFlow';
import { generalImageFollowupGoal } from './generalImageFollowup';

// Planner replies recorded in the 2026-12-10 engine agency probe (agy claude-sonnet-5-5-low), first planner turn:
// R07 "Put a small red Santa hat ..." was refused because the legacy reader withheld the generative Source; R07b
// "Add a small red Santa hat ..." was admitted by the legacy reader and planned this generative layer. R07's reply is
// replayed as the planner would send it now that the field is offered: the same reply plus needsNewPixels.
const R07_GOAL = 'Put a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.';
const R07_REPLY = {
  kind: 'layer-program-cannot-meet', layerId: null,
  reason: 'Adding a Santa hat means generating new objects. The available operations only edit tone and colour, fill, remove marks, cut out backgrounds, and add studio shadows. Generative edit is refused for this request, so none of them can draw a realistic hat.',
  deliverBestDraft: false,
  summary: 'I can\'t add a Santa hat with the available non-generative tools. I could remove the corner mark or add a soft studio shadow under the mailbox instead.',
} as const;
const R07_FLAGGED = { ...R07_REPLY, needsNewPixels: { reason: 'A realistic Santa hat is a new object that is not in the photo.' } };
const R07B_PLAN = {
  kind: 'layer-program-plan',
  intent: [{ id: 'i1', say: 'Add a small, realistic red Santa hat sitting on the sloped roof of the mailbox, with a soft natural shadow cast on the roof. Keep the rest of the mailbox unchanged.', layerId: 'hat' }],
  queries: [{ id: 'roof', query: { kind: 'find', noun: 'sloped roof of the beige mailbox', count: 'one', within: { pick: 1 }, near: { left: 2630, top: 2000, right: 7700, bottom: 3800 } } }],
  pre: [{ id: 'hat', kind: 'patch', where: { part: 'roof' }, source: { generative: { prompt: 'Add a small, realistic red Santa hat with a white fur trim and white pom-pom resting on the top of the sloped roof of this beige metal mailbox. Match the lighting of the photo and add a soft, subtle shadow of the hat on the roof. Keep the mailbox, its vent holes, its colors and the white background exactly unchanged.', refs: [] } }, detail: 'match-grain' }],
  reframe: null, post: [],
  summary: 'Generate a small, realistic red Santa hat on the mailbox roof with a soft shadow, limited to the roof area and leaving the rest of the photo untouched.',
} as const;

const okGroundQuery: PartQueryResolver = entry => Object.freeze({
  kind: 'resolved' as const, id: entry.id, reliable: true,
  box: 'near' in entry.query && entry.query.near ? entry.query.near : Object.freeze({ left: 0, top: 0, right: 10_000, bottom: 10_000 }),
});
function solid(width: number, height: number, v: number): Raster {
  const data = new Uint8Array(width * height * 4).fill(v);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}
function box(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) mask[y * width + x] = 255;
  return mask;
}
const W = 64;
const roof = box(W, W, 18, 14, 48, 24);
const subject = box(W, W, 16, 12, 50, 56);
const atlas: PartAtlas = {
  workingSize: { width: W, height: W }, nativeSize: { width: W, height: W },
  getMask: ref => ('pick' in ref ? (ref.pick === 1 ? subject : null) : ref.part === 'roof' ? roof : ref.part === 'subject' ? subject : null),
  isReliable: () => true, listPicks: () => [1], listParts: () => ['subject', 'roof'],
};
const scene: LayerProgramWireScene = {
  native: { width: W, height: W }, working: { width: W, height: W }, backdrop: 'plain',
  subject: { x: 16, y: 12, width: 34, height: 44 }, tilt: null, corners: [], logoReference: false, upscale: false,
  inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
  parts: [{ pick: 1, id: 'subject', kind: 'product', label: 'Mailbox', box: { left: 2500, top: 1875, right: 7812, bottom: 8750 }, reliable: true }],
};

async function run(goal: string, replies: readonly unknown[], options: Readonly<{ service?: boolean; legacyAdmitted?: boolean }> = {}) {
  const service = options.service ?? true;
  const contexts: GeneralImageLayerProgramContext[] = [];
  const journal: string[] = [];
  const execute = vi.fn<RunSourceFn>((_source, crop) => crop);
  const outcome = await runLayerProgramFlow({
    programId: 'planner-need', sourceSha256: 'a'.repeat(64), goal, workingSource: solid(W, W, 230), scene, atlas,
    pace: 'until-complete', sharePreviews: false, imageServicesAllowed: service, steerEpoch: 0,
    initialGenerativeAdmission: options.legacyAdmitted ?? false, hasImageServiceCapacity: () => service,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true, groundQuery: okGroundQuery,
    runSource: execute, review: async () => ({ state: 'clean', doubts: [] }),
    onJournal: (_stage, text) => { journal.push(text); },
    propose: async context => {
      contexts.push(context);
      // Later turns (repair of a draft the fake source left unchanged) are main's and out of scope here.
      if (context.mode !== 'plan') return { ...R07_REPLY, deliverBestDraft: true } as never;
      const plans = contexts.filter(seen => seen.mode === 'plan').length;
      return replies[Math.min(plans - 1, replies.length - 1)] as never;
    },
  });
  const generativeRuns = execute.mock.calls.filter(([source]) => 'generative' in source).length;
  const branchHits = journal.filter(line => line.startsWith('Planner asked for new pixels')).length;
  return { outcome, contexts: contexts.filter(context => context.mode === 'plan'), generativeRuns, branchHits, journal };
}

describe('planner-judged paid-generation admission in the flow', () => {
  it('replays R07: flagged cannot-meet, then R07b\'s generative plan reaches runSource with the Source offered', async () => {
    const { outcome, contexts, generativeRuns, branchHits } = await run(R07_GOAL, [R07_FLAGGED, R07B_PLAN]);
    expect(contexts).toHaveLength(2);
    expect(contexts[0]!.refusedRungs).toContain('source:generative');
    expect(contexts[1]!.refusedRungs).not.toContain('source:generative');
    expect(generativeRuns).toBeGreaterThan(0);
    expect(branchHits).toBe(1);
    expect(outcome.program?.pre.map(layer => layer.id)).toEqual(['hat']);
  });

  it('replays R07 as recorded (no flag): one call, main\'s cannot-meet with the recorded reason', async () => {
    const { outcome, contexts, generativeRuns, branchHits } = await run(R07_GOAL, [R07_REPLY, R07B_PLAN]);
    expect(contexts).toHaveLength(1);
    expect(outcome).toMatchObject({ status: 'cannot-meet', reason: R07_REPLY.reason, modelCalls: 1 });
    expect(generativeRuns).toBe(0);
    expect(branchHits).toBe(0);
  });

  it('an ordinary on-device plan stays one call with the Source withheld, and the branch never runs', async () => {
    const plan = { kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Brighten.',
      intent: [{ id: 'i', say: 'Brighten the mailbox.', layerId: 'tone' }],
      pre: [{ id: 'tone', kind: 'patch', where: { pick: 1 }, detail: 'none', source: { fill: [240, 240, 240] } }] };
    const { outcome, contexts, generativeRuns, branchHits, journal } = await run('Make the mailbox a bit brighter.', [plan]);
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.refusedRungs).toEqual(['source:generative']);
    expect(generativeRuns).toBe(0);
    expect(branchHits).toBe(0);
    expect(journal.some(line => line.includes('new pixels'))).toBe(false);
    expect(outcome.program?.pre.map(layer => layer.id)).toEqual(['tone']);
  });

  it.each(['Remove the logo in the corner.', 'Crop to square and add a LUT', 'Remove the background and add a bokeh'])(
    'the person\'s on-device request %j is not opened by a mistaken flag', async goal => {
      const { outcome, contexts, generativeRuns, journal } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
      expect(contexts).toHaveLength(1);
      expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 1 });
      expect(generativeRuns).toBe(0);
      expect(journal).toContain('Planner asked for new pixels; not offered (on-device-request).');
    },
  );

  it('without a usable image service the flag opens nothing', async () => {
    const { outcome, contexts, generativeRuns, journal } = await run(R07_GOAL, [R07_FLAGGED, R07B_PLAN], { service: false });
    expect(contexts).toHaveLength(1);
    expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 1 });
    expect(generativeRuns).toBe(0);
    expect(journal).toContain('Planner asked for new pixels; not offered (service).');
  });

  it('re-plans at most once: a second flagged reply is not offered and ends as an invalid plan', async () => {
    const { outcome, contexts, generativeRuns, branchHits } = await run(R07_GOAL, [R07_FLAGGED, R07_FLAGGED, R07B_PLAN]);
    expect(contexts).toHaveLength(2);
    expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 2 });
    expect(generativeRuns).toBe(0);
    expect(branchHits).toBe(1);
  });

  it('a legacy-admitted request is unchanged: one call with the Source offered, no planner branch', async () => {
    const goal = R07_GOAL.replace(/^Put/u, 'Add');
    const { outcome, contexts, generativeRuns, branchHits } = await run(goal, [R07B_PLAN], { legacyAdmitted: true });
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.refusedRungs).toEqual([]);
    expect(generativeRuns).toBeGreaterThan(0);
    expect(branchHits).toBe(0);
    expect(outcome.program?.pre.map(layer => layer.id)).toEqual(['hat']);
  });

  it('a post-Keep follow-up judges the person\'s Follow-up words: an on-device follow-up keeps the veto', async () => {
    const goal = generalImageFollowupGoal('Make the mailbox brighter.', 'Crop to square and add a LUT', false);
    const { outcome, contexts, generativeRuns, journal } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
    expect(contexts).toHaveLength(1);
    expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 1 });
    expect(generativeRuns).toBe(0);
    expect(journal).toContain('Planner asked for new pixels; not offered (on-device-request).');
  });

  it('a post-Keep follow-up asking for new content after a removal is admitted', async () => {
    const goal = generalImageFollowupGoal('Remove the logo in the corner.', 'Put a small red Santa hat on the roof.', false);
    const { contexts, generativeRuns } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
    expect(contexts).toHaveLength(2);
    expect(contexts[1]!.refusedRungs).toEqual([]);
    expect(generativeRuns).toBeGreaterThan(0);
  });

  it('a second follow-up judges the LATEST Follow-up words: on-device latest words keep the veto', async () => {
    const first = generalImageFollowupGoal('Remove the logo in the corner.', 'Put a small red Santa hat on the roof.', false);
    const goal = generalImageFollowupGoal(first, 'Crop to square and add a LUT', false);
    const { contexts, generativeRuns, journal } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
    expect(contexts).toHaveLength(1);
    expect(generativeRuns).toBe(0);
    expect(journal).toContain('Planner asked for new pixels; not offered (on-device-request).');
  });

  it('a second follow-up asking for new content after an on-device first follow-up is admitted', async () => {
    const first = generalImageFollowupGoal('Make the mailbox brighter.', 'Remove the logo in the corner.', false);
    const goal = generalImageFollowupGoal(first, 'Put a small red Santa hat on the roof.', false);
    const { contexts, generativeRuns } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
    expect(contexts).toHaveLength(2);
    expect(contexts[1]!.refusedRungs).toEqual([]);
    expect(generativeRuns).toBeGreaterThan(0);
  });
});
