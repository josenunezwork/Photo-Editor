import { describe, expect, it } from 'vitest';
import {
  generalImageLayerProgramReplyAllowed,
  layerProgramFindingTarget,
  parseGeneralImageLayerProgramReply,
  parseLayerProgram,
  type GeneralImageLayerProgramContext,
  type GeneralImageLayerProgramDiffReply,
  type LayerProgramWireScene,
} from './layerProgramContract';
import type { Layer, LayerProgram, ReframeSpec } from './layerProgramTypes';
import { applyLayerProgramDiff } from './layerProgramRepair';

const scene: LayerProgramWireScene = {
  native: { width: 1200, height: 900 },
  working: { width: 1200, height: 900 },
  backdrop: 'plain',
  subject: { x: 180, y: 120, width: 640, height: 680 },
  tilt: 0,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: false,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  semanticSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1500, top: 1333, right: 6833, bottom: 8889 }, reliable: true, surfaceKind: 'flat' },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true, surfaceKind: 'flat' },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8400, right: 9800, bottom: 9800 }, reliable: true },
  ],
};

const tone = (id: string, exposure = 0.1): Layer => ({
  id, kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure }, opacity: 1 },
});
const badgeFill: Layer = { id: 'l-fill', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' };
const touchUp: Layer = { ...badgeFill, id: 'l-touch', over: 'l-fill' };
const groundComposite: Layer = {
  id: 'l-ground', kind: 'patch', where: { pick: 2 }, detail: 'none',
  source: { op: 'ground-composite', params: { left: 5000, top: 0, right: 10000, bottom: 10000, floorLeft: 0, floorTop: 0, floorRight: 5000, floorBottom: 10000 } },
};
const crop: ReframeSpec = {
  kind: 'crop', box: { left: 0, top: 0, right: 9000, bottom: 10_000 }, width: 900, height: 900, margin: 0, padding: 'refuse',
};

function program(pre: readonly Layer[], post: readonly Layer[] = [], reframe: ReframeSpec | null = null): LayerProgram {
  return {
    programId: 'lp-diff', sourceSha256: 'b'.repeat(64), steerEpoch: 0, attempts: [], queries: [], pre, reframe, post,
    intent: [...pre, ...post].map(layer => ({ id: `i-${layer.id}`, layerId: layer.id, say: 'Keep this edit.' })),
  };
}
const diffContext = (currentProgram: LayerProgram): GeneralImageLayerProgramContext => ({
  mode: 'diff', scene, refusedRungs: [], currentProgram, steer: { direction: 'Change it.', steerEpoch: 1 },
});
const startingContext = (startingProgram: LayerProgram): GeneralImageLayerProgramContext => ({
  mode: 'plan', scene, refusedRungs: [], startingProgram,
});

function diff(fields: Partial<Omit<GeneralImageLayerProgramDiffReply, 'kind'>>): GeneralImageLayerProgramDiffReply {
  const reply = parseGeneralImageLayerProgramReply({
    kind: 'layer-program-diff', queries: [], removeLayerIds: [], upsertPre: [], upsertPost: [],
    reframe: null, keepReframe: true, summary: 'Change it.',
    intent: [...(fields.upsertPre ?? []), ...(fields.upsertPost ?? [])].map(layer => ({ id: `n-${layer.id}`, layerId: layer.id, say: 'Change it.' })),
    ...fields,
  });
  if (reply?.kind !== 'layer-program-diff') throw new Error(`fixture does not parse: ${JSON.stringify(fields)}`);
  return reply;
}
function admission(reply: GeneralImageLayerProgramDiffReply | { kind: string }, context: GeneralImageLayerProgramContext) {
  const reasons: string[] = [];
  const admitted = generalImageLayerProgramReplyAllowed(reply, context, false, reason => reasons.push(reason));
  return { admitted, reasons };
}

const fullPre = Array.from({ length: 8 }, (_, i) => tone(`l-pre-${i}`));
const fullPost = Array.from({ length: 8 }, (_, i) => tone(`l-post-${i}`));

/** Each refused fixture is admitted by the reply's own lists; only the program the diff produces breaks a rule. */
const refused = [
  {
    name: 'one pre layer over the cap', base: program(fullPre),
    reply: diff({ upsertPre: [tone('l-extra')] }), reason: /merged program.*pre.*limit of 8/,
  },
  {
    name: 'one post layer over the cap', base: program([], fullPost),
    reply: diff({ upsertPost: [tone('l-extra')] }), reason: /merged program.*post.*limit of 8/,
  },
  {
    name: 'a new pre layer reusing a surviving post id', base: program([badgeFill], [tone('l-warm')]),
    reply: diff({ upsertPre: [tone('l-warm', 0.2)] }), reason: /both pre and post/,
  },
  {
    name: 'a kept pre layer over a removed layer', base: program([badgeFill, touchUp]),
    reply: diff({ removeLayerIds: ['l-fill'], intent: [{ id: 'n-touch', layerId: 'l-touch', say: 'Keep the touch-up.' }] }),
    reason: /over.*survive/,
  },
  {
    name: 'a kept post layer over a removed pre layer', base: program([badgeFill], [{ ...touchUp, id: 'l-post-touch' }]),
    reply: diff({ removeLayerIds: ['l-fill'], upsertPre: [tone('l-tone')] }), reason: /over.*survive/,
  },
  {
    name: 'ground-composite kept under a new crop', base: program([groundComposite]),
    reply: diff({ reframe: crop, keepReframe: false, intent: [{ id: 'n-crop', layerId: 'reframe', say: 'Crop it.' }] }),
    reason: /ground-composite.*reframe/,
  },
  {
    name: 'ground-composite added under a kept crop', base: program([tone('l-tone')], [], crop),
    reply: diff({ upsertPre: [groundComposite] }), reason: /ground-composite.*reframe/,
  },
] as const;

/** Diffs that were admitted before and still are; the new rules must not refuse them. */
const admitted = [
  { name: 'in-place replacement at the cap', base: program(fullPre), reply: diff({ upsertPre: [tone('l-pre-3', 0.3)] }) },
  { name: 'remove one and add one at the cap', base: program(fullPre), reply: diff({ removeLayerIds: ['l-pre-0'], upsertPre: [tone('l-extra')] }) },
  { name: 'remove the parent and its child', base: program([badgeFill, touchUp, tone('l-tone')]), reply: diff({ removeLayerIds: ['l-fill', 'l-touch'], intent: [{ id: 'n-tone', layerId: 'l-tone', say: 'Keep the tone.' }] }) },
  { name: 'replace the parent in place under its child', base: program([badgeFill, touchUp]), reply: diff({ upsertPre: [{ ...badgeFill, source: { fill: 'match-ring' }, protect: { pick: 2 } }] }) },
  { name: 'move a post layer into pre', base: program([badgeFill], [tone('l-warm')]), reply: diff({ removeLayerIds: ['l-warm'], upsertPre: [tone('l-warm', 0.2)] }) },
  { name: 'add a tone layer to a ground-composite program', base: program([groundComposite]), reply: diff({ upsertPost: [tone('l-tone')] }) },
  { name: 'drop ground-composite and crop', base: program([groundComposite, tone('l-tone')]), reply: diff({ removeLayerIds: ['l-ground'], reframe: crop, keepReframe: false, intent: [{ id: 'n-crop', layerId: 'reframe', say: 'Crop it.' }] }) },
  { name: 'an in-place upsert of a later layer over an earlier kept one', base: program([badgeFill, { ...badgeFill, id: 'l-touch' }]), reply: diff({ upsertPre: [touchUp] }) },
  { name: 'crop a program without ground-composite', base: program([badgeFill]), reply: diff({ reframe: crop, keepReframe: false, intent: [{ id: 'n-crop', layerId: 'reframe', say: 'Crop it.' }] }) },
] as const;

describe('layer-program-diff admission checks the merged program', () => {
  for (const { name, base, reply, reason } of refused) {
    it(`refuses ${name}, in diff and starting-program modes`, () => {
      for (const context of [diffContext(base), startingContext(base)]) {
        const verdict = admission(reply, context);
        expect(verdict.admitted).toBe(false);
        expect(verdict.reasons).toEqual([expect.stringMatching(reason)]);
      }
    });
  }

  for (const { name, base, reply } of admitted) {
    it(`still admits ${name}, and applying it yields a program the host accepts`, () => {
      for (const context of [diffContext(base), startingContext(base)]) {
        expect(admission(reply, context)).toEqual({ admitted: true, reasons: [] });
      }
      const next = applyLayerProgramDiff(base, reply, 1);
      expect(parseLayerProgram(next)).not.toBeNull();
      const preIds = next.pre.map(layer => layer.id);
      const ids = [...preIds, ...next.post.map(layer => layer.id)];
      expect(new Set(ids).size).toBe(ids.length);
      for (const layer of next.pre) if (layer.kind === 'patch' && layer.over) expect(preIds).toContain(layer.over);
      for (const layer of next.post) if (layer.kind === 'patch' && layer.over) expect(ids).toContain(layer.over);
    });
  }

  it('applies each refused diff to a program that breaks the rule it is refused for', () => {
    const applied = refused.map(({ base, reply }) => applyLayerProgramDiff(base, reply, 1));
    // Over the cap: the host cannot even store the result.
    expect(parseLayerProgram(applied[0])).toBeNull();
    expect(parseLayerProgram(applied[1])).toBeNull();
    expect(applied[2]!.pre.map(l => l.id)).toContain('l-warm');
    expect(applied[2]!.post.map(l => l.id)).toContain('l-warm');
    expect(applied[3]!.pre).toEqual([touchUp]);
    expect(applied[4]!.post.map(l => l.kind === 'patch' ? l.over : null)).toEqual(['l-fill']);
    expect(applied[5]!.reframe).toEqual(crop);
    expect(applied[6]!.pre.map(l => l.id)).toContain('l-ground');
  });
});

describe('ground-composite with a reframe', () => {
  const plan = (pre: readonly Layer[], post: readonly Layer[], reframe: ReframeSpec | null) => ({
    kind: 'layer-program-plan', queries: [], pre, post, reframe, summary: 'Ground the product.',
    intent: [{ id: 'i-ground', layerId: 'l-ground', say: 'Ground the product.' }],
  });
  const planContext: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };

  it('is refused at plan admission, naming the conflict, in pre or post', () => {
    for (const reply of [plan([groundComposite], [], crop), plan([], [groundComposite], crop)]) {
      const verdict = admission(reply, planContext);
      expect(verdict.admitted).toBe(false);
      expect(verdict.reasons).toEqual([expect.stringMatching(/ground-composite.*reframe/)]);
    }
  });

  it('is still admitted without a reframe', () => {
    expect(admission(plan([groundComposite], [], null), planContext)).toEqual({ admitted: true, reasons: [] });
  });
});

describe('merged diff order', () => {
  // pre = [L1, L2 over L1]; re-pointing L1 over L2 in place yields a forward reference and a two-layer cycle.
  const l1: Layer = { ...badgeFill, id: 'L1' };
  const l2: Layer = { ...badgeFill, id: 'L2', over: 'L1' };
  const base = program([l1, l2]);
  const cycle = diff({ upsertPre: [{ ...l1, over: 'L2' }] });

  it('refuses an in-place upsert that points over a later kept layer, with the plan sentence', () => {
    for (const context of [diffContext(base), startingContext(base)]) {
      expect(admission(cycle, context)).toEqual({ admitted: false, reasons: ['layer.over must reference an earlier layer id'] });
    }
  });

  it('would leave both layers unrepairable once applied', () => {
    const applied = applyLayerProgramDiff(base, cycle, 1);
    expect(applied.pre.map(layer => layer.id)).toEqual(['L1', 'L2']);
    expect(layerProgramFindingTarget(applied, 'L1')).toBeNull();
    expect(layerProgramFindingTarget(applied, 'L2')).toBeNull();
  });

  it('refuses a kept layer over a parent that was removed and re-added at the end', () => {
    const reply = diff({ removeLayerIds: ['L1'], upsertPre: [l1] });
    expect(applyLayerProgramDiff(base, reply, 1).pre.map(layer => layer.id)).toEqual(['L2', 'L1']);
    expect(admission(reply, diffContext(base))).toEqual({ admitted: false, reasons: ['layer.over must reference an earlier layer id'] });
  });
});

describe('repair admission with ground-composite', () => {
  const doubt = { layerId: 'l-tone', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Missed.' } as const;
  const repairContext = (currentProgram: LayerProgram): GeneralImageLayerProgramContext => ({
    mode: 'repair', scene, refusedRungs: [], currentProgram,
    repair: { targetLayerId: 'l-tone', doubt, triedRungs: [], frozenLayerIds: [], replayLayerIds: [] },
  });
  const repair = (reframe: ReframeSpec | null) => ({
    kind: 'layer-program-repair', targetLayerId: 'l-tone', queries: [], replacementLayers: [tone('l-tone', 0.3)], reframe, summary: 'Repair.',
  });

  it('refuses a repair that adds a crop to a program holding ground-composite in pre', () => {
    expect(admission(repair(crop), repairContext(program([groundComposite, tone('l-tone')])))).toEqual({
      admitted: false, reasons: ['ground-composite cannot be combined with a reframe. Drop the reframe or the ground-composite layer'],
    });
  });

  it('still admits the same crop without ground-composite, and the same repair without a crop', () => {
    expect(admission(repair(crop), repairContext(program([badgeFill, tone('l-tone')])))).toEqual({ admitted: true, reasons: [] });
    expect(admission(repair(null), repairContext(program([groundComposite, tone('l-tone')])))).toEqual({ admitted: true, reasons: [] });
  });
});

describe('plan and diff layer refusals carry their reason', () => {
  const unknownPart: Layer = { ...tone('l-odd'), where: { part: 'mystery_part' } };
  const planContext: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
  const plan = (pre: readonly Layer[], post: readonly Layer[]) => ({
    kind: 'layer-program-plan', queries: [], pre, post, reframe: null, summary: 'Edit it.',
    intent: [...pre, ...post].map(layer => ({ id: `i-${layer.id}`, layerId: layer.id, say: 'Edit it.' })),
  });

  it('names the unknown part in a plan pre or post layer', () => {
    for (const reply of [plan([unknownPart], []), plan([], [unknownPart])]) {
      expect(admission(reply, planContext)).toEqual({ admitted: false, reasons: ['unknown part mystery_part'] });
    }
  });

  it('names the unknown part in a diff upsert, pre or post', () => {
    const base = program([badgeFill]);
    for (const reply of [diff({ upsertPre: [unknownPart] }), diff({ upsertPost: [unknownPart] })]) {
      expect(admission(reply, diffContext(base))).toEqual({ admitted: false, reasons: ['unknown part mystery_part'] });
    }
  });
});
