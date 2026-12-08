import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { parseLayerMatteExpr, type GeneralImageLayerProgramContext, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

// Every idiom the repair and diff instructions teach must validate against the schema the same turn sends.
const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 },
  working: { width: 1000, height: 800 },
  backdrop: 'plain',
  subject: null,
  tilt: 0,
  corners: [],
  logoReference: false,
  upscale: false,
  markRemoval: true,
  inpaintLamaAvailable: true,
  parts: [{ pick: 1, id: 'table', kind: 'floor', label: 'Table', box: { left: 0, top: 5000, right: 10000, bottom: 10000 }, reliable: true }],
};
const program: LayerProgram = {
  programId: 'lp-idioms', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Remove the stain.', layerId: 'fix' }],
  queries: [{ id: 'stain', query: { kind: 'find', noun: 'stain', count: 'one' } }],
  pre: [{ id: 'fix', kind: 'patch', where: { part: 'stain' }, source: { inpaint: 'lama' }, detail: 'none' }],
  reframe: null, post: [], attempts: [],
};
const doubt = { layerId: 'fix', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Missed.' } as const;
const contexts: Readonly<Record<'repair' | 'diff', GeneralImageLayerProgramContext>> = {
  repair: { mode: 'repair', scene, refusedRungs: [], currentProgram: program,
    repair: { targetLayerId: 'fix', doubt, triedRungs: [], frozenLayerIds: [], replayLayerIds: [] } },
  diff: { mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Also the spot.', steerEpoch: 1 } },
};
function request(layerProgram: GeneralImageLayerProgramContext): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'lp-idioms', intentEpoch: 0, role: 'planner', goal: 'Remove the stain.',
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: 'Remove the stain.', status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Table', width: 1000, height: 800 }], previews: [], layerProgram,
  };
}

const A = { part: 'stain' };
const box = { left: 1000, top: 2000, right: 3000, bottom: 4000 };
/** One concrete query per kind the instructions describe, filled the way the sentence says. */
const KIND_EXAMPLES: Readonly<Record<string, unknown>> = {
  'sam-points': { kind: 'sam-points', foreground: [[2000, 3000], [2200, 3100]], background: [[2600, 3000]], box },
  'scattered-defects': { kind: 'scattered-defects', surface: { pick: 1 }, near: box },
  'attached-shadow': { kind: 'attached-shadow', of: A },
  'color-region': { kind: 'color-region', seed: [2000, 3000], near: box },
};

/** Matte idioms written in the instructions, as JSON (A = a part, k = 3 pixels). */
function matteIdioms(text: string): readonly Readonly<{ written: string; matte: unknown }>[] {
  const idioms: { written: string; matte: unknown }[] = [];
  for (const match of text.matchAll(/\{ring:([A-Z]),px:-([a-z])\}/g)) idioms.push({ written: match[0], matte: { ring: A, px: -3 } });
  for (const match of text.matchAll(/\b(minus|union|intersect)\(([A-Z]), ring\(\2, -([a-z])\)\)/g)) {
    idioms.push({ written: match[0], matte: { [match[1]!]: [A, { ring: A, px: -3 }] } });
  }
  return idioms;
}

describe('repair and diff instructions agree with their schema', () => {
  it.each(['repair', 'diff'] as const)('validates every taught matte and query idiom against the %s schema', mode => {
    const contract = prepareGeneralImageModelContract(request(contexts[mode]), true);
    const validate = new Ajv({ strict: false }).compile(contract.schema);
    const layer = (protect: unknown) => ({ id: 'fix', kind: 'patch', where: A, protect, source: { inpaint: 'lama' }, detail: 'none' });
    const reply = (queries: readonly unknown[], protect: unknown = null) => mode === 'repair'
      ? { kind: 'layer-program-repair', targetLayerId: 'fix', queries, replacementLayers: [layer(protect)], reframe: null, summary: 'Fix.' }
      : { kind: 'layer-program-diff', intent: [], queries, removeLayerIds: [], upsertPre: [layer(protect)], reframe: null, keepReframe: true, upsertPost: [], summary: 'Fix.' };
    const idioms = matteIdioms(contract.instructions);
    console.info(`[idioms] ${mode}: ${idioms.map(idiom => idiom.written).join(' | ')}`);
    expect(idioms.length).toBeGreaterThan(0);
    for (const idiom of idioms) {
      expect(validate({ proposal: reply([], idiom.matte) }), `${idiom.written}: ${JSON.stringify(validate.errors?.slice(0, 2))}`).toBe(true);
    }
    const taught = Object.keys(KIND_EXAMPLES).filter(kind => contract.instructions.includes(`${kind} (`));
    expect(taught).toEqual(Object.keys(KIND_EXAMPLES));
    for (const kind of taught) {
      expect(validate({ proposal: reply([{ id: `q-${kind}`, query: KIND_EXAMPLES[kind] }]) }), `${kind}: ${JSON.stringify(validate.errors?.slice(0, 2))}`).toBe(true);
    }
  });

  it.each(['repair', 'diff'] as const)('admits a ring px in the %s schema exactly when the parser does', mode => {
    const validate = new Ajv({ strict: false }).compile(prepareGeneralImageModelContract(request(contexts[mode]), true).schema);
    for (const px of [-65, -64, -3, -1, 0, 1, 64, 65]) {
      const protect = { ring: A, px };
      const replacement = { id: 'fix', kind: 'patch', where: A, protect, source: { inpaint: 'lama' }, detail: 'none' };
      const proposal = mode === 'repair'
        ? { kind: 'layer-program-repair', targetLayerId: 'fix', queries: [], replacementLayers: [replacement], reframe: null, summary: 'Fix.' }
        : { kind: 'layer-program-diff', intent: [], queries: [], removeLayerIds: [], upsertPre: [replacement], reframe: null, keepReframe: true, upsertPost: [], summary: 'Fix.' };
      expect(validate({ proposal }), `px ${px}`).toBe(parseLayerMatteExpr(protect) !== null);
    }
  });
});

// Cassette-shaped replies: the raw text an agy repair turn returns for each new kind, through the worker's own validator.
// No saved live turn carries these kinds yet; the orchestrator's live check should save one per kind beside these.
const CASSETTE_REPLIES: Readonly<Record<string, string>> = {
  'sam-points': '{"proposal":{"kind":"layer-program-repair","targetLayerId":"fix","queries":[{"id":"cable2","query":{"kind":"sam-points","foreground":[[2000,3000],[2200,3100]],"background":[[2600,3000]],"box":null,"within":null,"label":"cable"}}],"replacementLayers":[{"id":"fix","kind":"patch","where":{"part":"cable2"},"protect":null,"source":{"inpaint":"lama"},"detail":"none"}],"reframe":null,"summary":"Re-outlined the cable from clicks."}}',
  'scattered-defects': '{"proposal":{"kind":"layer-program-repair","targetLayerId":"fix","queries":[{"id":"specks","query":{"kind":"scattered-defects","surface":{"pick":1},"polarity":"light","near":{"left":1000,"top":2000,"right":3000,"bottom":4000}}}],"replacementLayers":[{"id":"fix","kind":"patch","where":{"union":[{"part":"stain"},{"part":"specks"}]},"protect":null,"source":{"inpaint":"lama"},"detail":"none"}],"reframe":null,"summary":"Also removed the speck the draft missed."}}',
  'attached-shadow': '{"proposal":{"kind":"layer-program-repair","targetLayerId":"fix","queries":[{"id":"stain_shadow","query":{"kind":"attached-shadow","of":{"part":"stain"}}}],"replacementLayers":[{"id":"fix","kind":"patch","where":{"union":[{"part":"stain"},{"part":"stain_shadow"}]},"protect":null,"source":{"inpaint":"lama"},"detail":"none"}],"reframe":null,"summary":"Removed the shadow with the object."}}',
  'color-region': '{"proposal":{"kind":"layer-program-repair","targetLayerId":"fix","queries":[{"id":"wine","query":{"kind":"color-region","seed":[2000,3000],"near":{"left":1000,"top":2000,"right":3000,"bottom":4000},"within":null,"tolerance":null}}],"replacementLayers":[{"id":"fix","kind":"patch","where":{"part":"wine"},"protect":{"ring":{"part":"wine"},"px":-1},"source":{"inpaint":"lama"},"detail":"none"}],"reframe":null,"summary":"Removed the wine spot."}}',
};

describe('cassette-shaped repair replies for the new query kinds', () => {
  it.each(Object.keys(CASSETTE_REPLIES))('admits a raw %s repair reply through the worker validator and the turn schema', kind => {
    const req = request(contexts.repair);
    const raw = JSON.parse(CASSETTE_REPLIES[kind]!) as { proposal: unknown };
    expect(new Ajv({ strict: false }).compile(prepareGeneralImageModelContract(req, true).schema)(raw)).toBe(true);
    const proposal = validateGeneralImageModelProposal(raw, req);
    expect(proposal.kind).toBe('layer-program-repair');
    if (proposal.kind !== 'layer-program-repair') return;
    expect(proposal.queries.map(q => q.query.kind)).toEqual([kind]);
  });

  it('refuses the same replies on a plan turn, whose schema does not offer the kinds', () => {
    const plan = request({ mode: 'plan', scene, refusedRungs: [] });
    for (const text of Object.values(CASSETTE_REPLIES)) {
      const { proposal } = JSON.parse(text) as { proposal: { queries: unknown[] } };
      const reply = { proposal: { kind: 'layer-program-plan', intent: [{ id: 'i', say: 'Fix it.', layerId: 'p' }], queries: proposal.queries,
        pre: [{ id: 'p', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.1 }, opacity: 1 } }], reframe: null, post: [], summary: 'Fix.' } };
      let detail = null as string | null;
      try { validateGeneralImageModelProposal(reply, plan); } catch (error) { detail = (error as { detail?: string | null }).detail ?? null; }
      expect(detail).toMatch(/is not offered on this turn/);
    }
  });
});
