import { describe, expect, it } from 'vitest';
import { isRecord } from '@/lib/guards';
import {
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  LAYER_PROGRAM_ADJUST_OPS,
  LAYER_PROGRAM_TONE_ADJUST_OPS,
  layerProgramOfferedAdjustOps,
  layerProgramOfferedQueryKinds,
  parseGeneralImageLayerProgramReply,
  parseLayerProgram,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import type { Layer, LayerProgram, ReframeSpec } from './layerProgramTypes';

// tl10-offertrim: a repair turn is offered only what its target can use. A repair with no tone target gets the five tone
// adjust ops (plus any the program already runs); a frame-extension repair gets no reframe and a reframe repair no patch
// fill; no turn offers `blend`, which saved programs and replies still parse.

type Schema = Record<string, unknown>;

const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: 0.8, corners: ['bottom-right'], logoReference: true, upscale: true,
  markRemoval: true, localSkills: 'qualified', localSkillSegmentation: true, inpaintDonorAvailable: true, inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
  ],
};
const fix: Layer = { id: 'fix', kind: 'patch', where: { pick: 1 }, source: { inpaint: 'lama' }, detail: 'none' };
const tone: Layer = { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } };
const soft: Layer = { id: 'soft', kind: 'adjust', where: { pick: 1 }, node: { type: 'gaussian-blur', params: {}, opacity: 1 } };
const extension: Layer = { id: 'outpaint', kind: 'patch', where: { part: 'frame-extension' }, source: { fill: 'match-ring' }, detail: 'none' };
const expand: ReframeSpec = { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto',
  expand: { left: 0, top: 0, right: 250, bottom: 0 } };
const crop: ReframeSpec = { kind: 'crop', box: { left: 1000, top: 500, right: 7000, bottom: 9500 }, width: 0, height: 0, margin: 0.05, padding: 'auto' };

const base: LayerProgram = { programId: 'offer', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
  intent: [{ id: 'i', say: 'Edit.', layerId: 'fix' }], pre: [fix, tone], reframe: null, post: [] };
const doubt = (layerId: string) => ({ layerId, primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Seen.' } as const);
const repair = (targetLayerId: string, currentProgram: LayerProgram, frozenLayerIds: string[] = []): GeneralImageLayerProgramContext => ({
  mode: 'repair', scene, refusedRungs: [], currentProgram,
  repair: { targetLayerId, doubt: doubt(targetLayerId), triedRungs: [], frozenLayerIds, replayLayerIds: [] },
});
const removalRepair = repair('fix', base);
const toneRepair = repair('tone', base);
const extensionRepair = repair('outpaint', { ...base, reframe: expand, post: [extension] }, ['reframe']);
const reframeRepair = repair('reframe', { ...base, reframe: crop });
const plan: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
const diff: GeneralImageLayerProgramContext = { mode: 'diff', scene, refusedRungs: [], currentProgram: base, steer: { direction: 'More.', steerEpoch: 1 } };

const schemaOf = (context: GeneralImageLayerProgramContext, compact = true) => generalImageLayerProgramSchema(context, true, compact);
const defsOf = (schema: Schema): Schema => (isRecord(schema.$defs) ? schema.$defs : {});
const proposalOf = (schema: Schema): Schema => ((schema.properties as Schema).proposal as Schema);
/** The adjust op enum of the turn's layer schema (compact) or each strict variant's op, in order. */
function adjustEnum(context: GeneralImageLayerProgramContext, compact = true): string[] {
  const layer = defsOf(schemaOf(context, compact)).layer as { anyOf: Schema[] };
  const node = ((layer.anyOf[0]!.properties as Schema).node) as Schema;
  if (compact) return ((node.properties as Schema).type as { enum: string[] }).enum;
  return (node.anyOf as Schema[]).map(variant => ((variant.properties as Schema).type as { enum: string[] }).enum[0]!);
}
/** The repair proposal's reframe schema, with the shared-definition $ref left as is. */
function repairReframe(context: GeneralImageLayerProgramContext): Schema {
  const proposal = proposalOf(schemaOf(context));
  const variants = (proposal.anyOf as Schema[] | undefined) ?? [proposal];
  const repairVariant = variants.find(variant => JSON.stringify((variant.properties as Schema).kind).includes('layer-program-repair'))!;
  return (repairVariant.properties as Schema).reframe as Schema;
}
function admit(context: GeneralImageLayerProgramContext, raw: Record<string, unknown>) {
  const reasons: string[] = [];
  const reply = parseGeneralImageLayerProgramReply(raw);
  expect(reply).not.toBeNull();
  return { admitted: generalImageLayerProgramReplyAllowed(reply!, context, true, reason => reasons.push(reason)), reasons };
}
const repairReply = (targetLayerId: string, replacementLayers: unknown[], reframe: unknown = null) =>
  ({ kind: 'layer-program-repair', targetLayerId, queries: [], replacementLayers, reframe, summary: 'Repair.' });

describe('repair turns offer the tone adjust ops unless the target is tone', () => {
  it('offers a removal repair the five tone ops in the schema and refuses a new non-tone op', () => {
    console.info(`[repair-offer] removal adjust=${adjustEnum(removalRepair).length} strict=${adjustEnum(removalRepair, false).length}`);
    expect(adjustEnum(removalRepair)).toEqual([...LAYER_PROGRAM_TONE_ADJUST_OPS]);
    expect(adjustEnum(removalRepair, false)).toEqual([...LAYER_PROGRAM_TONE_ADJUST_OPS]);
    const blur = { id: 'touch', kind: 'adjust', where: { pick: 1 }, node: { type: 'gaussian-blur', params: {} } };
    expect(admit(removalRepair, repairReply('fix', [fix, blur])))
      .toEqual({ admitted: false, reasons: ['adjust op gaussian-blur is not allowed for this request'] });
    const exposure = { ...blur, node: { type: 'exposure', params: { exposure: -0.1 } } };
    expect(admit(removalRepair, repairReply('fix', [fix, exposure])).admitted).toBe(true);
  });

  it('keeps an op the repaired program already runs on offer and admitted', () => {
    const kept = repair('fix', { ...base, pre: [fix, tone, soft] });
    expect(layerProgramOfferedAdjustOps(kept)).toEqual([...LAYER_PROGRAM_TONE_ADJUST_OPS, 'gaussian-blur']);
    expect(adjustEnum(kept)).toEqual([...LAYER_PROGRAM_TONE_ADJUST_OPS, 'gaussian-blur']);
    const blur = { id: 'touch', kind: 'adjust', where: { pick: 1 }, node: { type: 'gaussian-blur', params: {} } };
    expect(admit(kept, repairReply('fix', [fix, blur]))).toEqual({ admitted: true, reasons: [] });
  });

  it('leaves a tone repair, plan and diff on the whole adjust menu', () => {
    for (const context of [toneRepair, plan, diff]) {
      expect(adjustEnum(context)).toEqual([...LAYER_PROGRAM_ADJUST_OPS]);
      expect(adjustEnum(context, false)).toEqual([...LAYER_PROGRAM_ADJUST_OPS]);
    }
    const blur = { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'gaussian-blur', params: {} } };
    expect(admit(toneRepair, repairReply('tone', [blur])).admitted).toBe(true);
  });
});

describe('the geometry family splits extension and reframe', () => {
  it('sends an extension repair reframe null and keeps its fill', () => {
    expect(repairReframe(extensionRepair)).toEqual({ type: 'null' });
    expect(JSON.stringify(defsOf(schemaOf(extensionRepair)).layer)).toContain('"required":["fill"]');
    expect(admit(extensionRepair, repairReply('outpaint', [{ ...extension, source: { fill: [250, 250, 250] } }])))
      .toEqual({ admitted: true, reasons: [] });
  });

  it('sends a reframe repair the reframe schema and no fill or inpaint source', () => {
    expect(repairReframe(reframeRepair)).not.toEqual({ type: 'null' });
    const layer = JSON.stringify(defsOf(schemaOf(reframeRepair)).layer);
    expect(layer).not.toContain('"required":["fill"]');
    expect(layer).not.toContain('"required":["inpaint"]');
    expect(admit(reframeRepair, repairReply('reframe', [], { ...crop, margin: 0.1 })).admitted).toBe(true);
    const fillPost = { id: 'pad', kind: 'patch', where: { part: 'whole-photo' }, source: { fill: [255, 255, 255] }, detail: 'none' };
    expect(admit(reframeRepair, repairReply('reframe', [fillPost], { ...crop, margin: 0.1 })))
      .toEqual({ admitted: false, reasons: ['source fill is not offered for this repair target'] });
  });
});

describe('blend is not offered', () => {
  const contexts = { plan, diff, removalRepair, toneRepair, extensionRepair, reframeRepair, unscoped: repair('fix', { ...base, pre: [
    { id: 'fix', kind: 'patch', where: { pick: 1 }, source: { generative: { prompt: 'Clean it.', refs: [] } }, detail: 'none' }, tone] }) };

  it('leaves blend out of every mode\'s layer schema, compact and strict', () => {
    for (const [name, context] of Object.entries(contexts)) {
      for (const compact of [true, false]) expect(JSON.stringify(schemaOf(context, compact)), `${name} ${compact}`).not.toContain('"blend"');
    }
  });

  it('parses and round-trips a saved program whose layer carries blend', () => {
    const saved = { ...base, pre: [{ ...fix, blend: { poissonSeam: true } }, tone] };
    const parsed = parseLayerProgram(JSON.parse(JSON.stringify(saved)));
    expect(parsed?.pre[0]).toMatchObject({ blend: { poissonSeam: true } });
    expect(parseLayerProgram(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it('admits a repair reply that still carries blend, as before', () => {
    expect(admit(removalRepair, repairReply('fix', [{ ...fix, source: { fill: 'match-ring' }, blend: { poissonSeam: true } }])))
      .toEqual({ admitted: true, reasons: [] });
  });
});

// tl11-personselgate: tone and background repairs follow the plan turn's rule (no person-selection without the person's
// mark); the removal scope offers every repair query, mark or not, as on main.
describe('repair scopes offer person-selection only with the person\'s mark', () => {
  const shadow: Layer = { id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none' };
  const backgroundRepair = repair('shadow', { ...base, pre: [fix, tone, shadow] });
  const marked = (context: GeneralImageLayerProgramContext): GeneralImageLayerProgramContext => ({ ...context, scene: { ...context.scene, hasUserMask: true } });
  const selection = { id: 'person', query: { kind: 'person-selection', regionKey: 'person-mask' } };
  const withSelection = (targetLayerId: string, layer: Layer) => ({ ...repairReply(targetLayerId, [{ ...layer, where: { part: 'person' } }]), queries: [selection] });
  const offersSelection = (context: GeneralImageLayerProgramContext) => ({
    kinds: layerProgramOfferedQueryKinds(context).includes('person-selection'),
    schema: JSON.stringify(schemaOf(context)).includes('"person-selection"'),
  });

  it('leaves it out of an unmarked tone or background repair and refuses a reply that uses it', () => {
    for (const [name, context, layer] of [['tone', toneRepair, tone], ['background', backgroundRepair, shadow]] as const) {
      expect(offersSelection(context), name).toEqual({ kinds: false, schema: false });
      expect(offersSelection(marked(context)), `marked ${name}`).toEqual({ kinds: true, schema: true });
      expect(admit(context, withSelection(layer.id, layer)), name)
        .toEqual({ admitted: false, reasons: ['query kind person-selection is not offered on this turn'] });
      expect(admit(marked(context), withSelection(layer.id, layer)), `marked ${name}`).toEqual({ admitted: true, reasons: [] });
    }
  });

  it('keeps the removal scope unchanged: it offers and admits person-selection with or without a mark', () => {
    for (const context of [removalRepair, marked(removalRepair)]) {
      expect(offersSelection(context)).toEqual({ kinds: true, schema: true });
      expect(layerProgramOfferedQueryKinds(context)).toEqual(layerProgramOfferedQueryKinds(marked(removalRepair)));
      expect(admit(context, withSelection('fix', fix))).toEqual({ admitted: true, reasons: [] });
    }
  });
});
