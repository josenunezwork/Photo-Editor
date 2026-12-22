import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  describeLayerProgramReplyRejection,
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  LAYER_PROGRAM_ADJUST_OPS,
  LAYER_PROGRAM_TONE_ADJUST_OPS,
  parseGeneralImageLayerProgramContext,
  parseGeneralImageLayerProgramReply,
  parseReframeSpec,
  parseSource,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene, LAYER_PROGRAM_ADJUST_PARAM_RULES, parseLayerProgram, requireEveryProperty, type GeneralImageLayerProgramReply, type LayerProgramAdjustOp,
} from './layerProgramContract';
import { parseGeneralImageModelRequest, parseGeneralImageProposalForRole } from './protocol';
import type { Doubt, Layer, LayerProgram, ReframeSpec } from './layerProgramTypes';
import { applyLayerProgramDiff, nextRepair } from './layerProgramRepair';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createHash } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import type { MatteExpr } from './layerProgramTypes';

const baseScene: LayerProgramWireScene = {
  native: { width: 1200, height: 900 },
  working: { width: 1200, height: 900 },
  backdrop: 'plain',
  subject: { x: 180, y: 120, width: 640, height: 680 },
  tilt: 1.4,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: true,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  semanticSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Blue locker', box: { left: 1500, top: 1333, right: 6833, bottom: 8889 }, reliable: true, surfaceKind: 'flat' },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Studio backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true, surfaceKind: 'flat' },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8400, right: 9800, bottom: 9800 }, reliable: true },
  ],
};

const planContext: GeneralImageLayerProgramContext = {
  mode: 'plan',
  scene: baseScene,
  refusedRungs: [],
};

const studioShadow: Layer = {
  id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, detail: 'none',
  source: { op: 'studio-shadow', params: {} },
};
const studioFrame: ReframeSpec = {
  kind: 'crop', box: { left: 0, top: 0, right: 9000, bottom: 10_000 },
  width: 900, height: 900, margin: 0, padding: 'refuse',
};

describe('layerProgramContract', () => {
  it('offers subject framing and fixed canvas expansion as disjoint choices', () => {
    const context = { ...planContext, scene: { ...baseScene, logoReference: true } };
    const validate = new Ajv().compile(generalImageLayerProgramSchema(context, false));
    const plan = (reframe: unknown, pre: readonly unknown[] = []) => ({
      kind: 'layer-program-plan', intent: [{ id: 'frame', say: 'Frame the product.', layerId: 'reframe' }],
      queries: [], pre, post: [], reframe, summary: 'Frame the product.', declined: null, coverage: null,
    });
    const frame = {
      kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null,
      subject: null, padding: 'auto', expand: null, mirror: null, keepReadable: null,
    };
    const expansion = { ...frame, expand: { left: 1, top: 2, right: 3, bottom: 4 } };
    const subject = { union: [{ pick: 1 }, { pick: 3 }] };
    const cases = [
      ['default frame', frame, true],
      ['square with a logo and fractional margin', { ...frame, square: true, subject, margin: 0.12 }, true],
      ['explicit size and pixel margin', { ...frame, width: 800, height: 600, marginPixels: 20 }, true],
      ['explicit size on one axis', { ...frame, width: 800 }, true],
      ['fixed canvas expansion', expansion, true],
      ['expand with explicit width', { ...expansion, width: 800 }, false],
      ['expand with explicit height', { ...expansion, height: 600 }, false],
      ['expand with square', { ...expansion, square: true }, false],
      ['expand with fractional margin', { ...expansion, margin: 0 }, false],
      ['expand with pixel margin', { ...expansion, marginPixels: 0 }, false],
      ['expand with subject', { ...expansion, subject }, false],
    ] as const;
    for (const [name, reframe, accepted] of cases) {
      expect(validate({ proposal: plan(reframe) }), name).toBe(accepted);
      expect(parseReframeSpec(reframe) !== null, name).toBe(accepted);
    }

    const box = { left: 100, top: 100, right: 1000, bottom: 1000 };
    const crop = { kind: 'crop', box, width: 0, height: 0, native: false, margin: 0, padding: 'refuse' };
    const exceptions = [
      ['crop width 0 with height > 0', plan({ ...crop, height: 500 })],
      ['NormRect left ≥ right', plan({ ...crop, box: { ...box, left: box.right } })],
      ['all-zero expansion', plan({ ...expansion, expand: { left: 0, top: 0, right: 0, bottom: 0 } })],
      ['non-ID named subject in the shared matte schema', plan({ ...frame, subject: { part: '' } })],
    ] as const;
    for (const [name, proposal] of exceptions) {
      expect(validate({ proposal }), name).toBe(true);
      expect(parseGeneralImageLayerProgramReply(proposal), name).toBeNull();
    }
    // corner-inset is its own source variant without finish or box, so the schema now refuses what the parser refuses.
    const cornerInset = plan(null, [{
      id: 'logo', kind: 'patch', where: { pick: 3 }, protect: null, over: null,
      source: { asset: 'logo', fit: 'corner-inset', finish: null, box }, detail: 'none',
    }]);
    expect(validate({ proposal: cornerInset })).toBe(false);
    expect(parseGeneralImageLayerProgramReply(cornerInset)).toBeNull();
  });

  it('admits and parses a plan reply that uses every shared part ref, rect and colour, and refuses an out-of-range leaf', () => {
    const rect = { left: 1000, top: 1200, right: 4000, bottom: 5000 };
    const reply = (fill: unknown, near: unknown, pick: number) => ({
      kind: 'layer-program-plan', intent: [{ id: 'i1', say: 'Remove the sticker and crop.', layerId: 'fix' }],
      queries: [{ id: 'sticker', query: { kind: 'find', noun: 'sticker', count: 'one', within: { pick }, near } }],
      pre: [{
        id: 'fix', kind: 'patch', where: { union: [{ part: 'sticker' }, { pick }] }, protect: { ring: { pick: 2 }, px: 4 }, over: null,
        source: { fill }, detail: 'none',
      }],
      reframe: { kind: 'crop', box: rect, width: 0, height: 0, native: false, margin: 0, padding: [255, 255, 255] },
      post: [], summary: 'Remove the sticker and crop.',
    });
    for (const compact of [true, false]) {
      const schema = generalImageLayerProgramSchema(planContext, false, compact);
      expect(Object.keys(schema.$defs as object)).toEqual(['matte', 'layer', 'ref', 'rect', 'rgb']);
      const validate = new Ajv().compile(schema);
      // A strict reply spells the absent `declined` and `coverage` lists as null.
      const wire = (proposal: Record<string, unknown>) => ({ proposal: compact ? proposal : { ...proposal, declined: null, coverage: null } });
      expect(validate(wire(reply([240, 239, 236], rect, 1))), JSON.stringify(validate.errors?.[0])).toBe(true);
      expect(validate(wire(reply([256, 239, 236], rect, 1))), `${compact} rgb`).toBe(false);
      expect(validate(wire(reply([240, 239, 236], { ...rect, right: 10_001 }, 1))), `${compact} rect`).toBe(false);
      expect(validate(wire(reply([240, 239, 236], rect, 0))), `${compact} pick`).toBe(false);
    }
    expect(parseGeneralImageLayerProgramReply(reply([240, 239, 236], rect, 1))).toMatchObject({
      queries: [{ id: 'sticker', query: { kind: 'find', within: { pick: 1 }, near: rect } }],
      pre: [{ id: 'fix', where: { union: [{ part: 'sticker' }, { pick: 1 }] }, protect: { ring: { pick: 2 }, px: 4 }, source: { fill: [240, 239, 236] } }],
      reframe: { kind: 'crop', box: rect, padding: [255, 255, 255] },
    });
  });

  it('admits an optional print or decal finish on a logo source and still admits one without it', () => {
    const context = { ...planContext, scene: { ...baseScene, logoReference: true } };
    const validate = new Ajv().compile(generalImageLayerProgramSchema(context, false));
    const plan = (source: Record<string, unknown>) => ({
      kind: 'layer-program-plan', intent: [{ id: 'badge', say: 'Add the badge.', layerId: 'logo' }],
      queries: [], post: [], reframe: null, summary: 'Add the badge.', declined: null, coverage: null,
      pre: [{ id: 'logo', kind: 'patch', where: { pick: 3 }, protect: null, over: null, detail: 'none', source }],
    });
    for (const finish of ['decal', 'print', null]) {
      const proposal = plan({ asset: 'logo', fit: 'mark', finish, box: null });
      expect(validate({ proposal }), String(finish)).toBe(true);
    }
    // Strict structured outputs make every property required and nullable, so finish must be sent (as null) too; the parser still reads absent as null.
    expect(validate({ proposal: plan({ asset: 'logo', fit: 'mark', box: null }) })).toBe(false);
    expect(parseGeneralImageLayerProgramReply(plan({ asset: 'logo', fit: 'mark', box: null }))).not.toBeNull();
    expect(validate({ proposal: plan({ asset: 'logo', fit: 'mark', finish: 'gloss', box: null }) })).toBe(false);
    expect(parseGeneralImageLayerProgramReply(plan({ asset: 'logo', fit: 'mark', finish: 'decal', box: null }))).toMatchObject({
      pre: [{ source: { asset: 'logo', fit: 'mark', finish: 'decal' } }],
    });
  });

  it('offers the studio shadow to the planner on a plain backdrop and enforces its parameter bounds', () => {
    const plan = (params: Record<string, unknown>) => parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Ground the product with a soft shadow.',
      intent: [{ id: 'contact', layerId: 'shadow', say: 'Add a soft contact shadow.' }],
      pre: [{ id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, detail: 'none',
        source: { op: 'studio-shadow', params } }],
    });
    const result = plan({});
    expect(result).toMatchObject({ pre: [{ source: { params: { light: 'top-front', strength: 0.5 } } }] });
    expect(generalImageLayerProgramReplyAllowed(result!, planContext, false)).toBe(true);
    expect(generalImageLayerProgramReplyAllowed(result!, { ...planContext, scene: { ...baseScene, backdrop: 'uncertain' } }, false)).toBe(false);
    expect(plan({ light: 'back' })).toBeNull();
    expect(plan({ strength: 1.1 })).toBeNull();
    const schema = JSON.stringify(generalImageLayerProgramSchema(planContext, false, true));
    expect(schema).toContain('"studio-shadow"');
    expect(schema.length).toBeLessThan(55 * 1024);
  });

  it('offers JPEG artefact repair as a whole-photo pre clean-up and refuses it after a reframe', () => {
    const repair = { id: 'jpeg', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none',
      source: { op: 'repair-compression', params: {} } };
    const crop = { kind: 'crop', box: { left: 2650, top: 2200, right: 4200, bottom: 6500 },
      width: 1200, height: 1500, margin: 0.1, padding: 'refuse' };
    const parts = [...baseScene.parts, { ...baseScene.parts[1]!, id: 'whole-photo', pick: 4 }];
    const context = { ...planContext, scene: { ...baseScene, parts } };
    const cropContext = { ...planContext, scene: { ...baseScene, parts, subject: null, upscale: false } };
    const plan = (pre: readonly unknown[], post: readonly unknown[], reframe: unknown) => parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan', queries: [], reframe, pre, post, summary: 'Clean up compression artefacts.',
      intent: [{ id: 'clean', layerId: 'jpeg', say: 'Remove the JPEG blocking.' },
        ...(reframe ? [{ id: 'crop', layerId: 'reframe', say: 'Crop the photo.' }] : [])],
    });
    const before = plan([repair], [], null);
    expect(before).toMatchObject({ pre: [{ source: { op: 'repair-compression', params: {} } }] });
    expect(generalImageLayerProgramReplyAllowed(before!, context, false)).toBe(true);
    expect(generalImageLayerProgramReplyAllowed(plan([repair], [], crop)!, cropContext, false)).toBe(true);
    const reasons: string[] = [];
    expect(generalImageLayerProgramReplyAllowed(plan([], [repair], crop)!, cropContext, false,
      reason => reasons.push(reason))).toBe(false);
    expect(reasons).toEqual([expect.stringMatching(/repair-compression.*source grid.*\bpre\b/)]);
    expect(JSON.stringify(generalImageLayerProgramSchema(planContext, false, true))).toContain('"repair-compression"');
  });

  it('checks the effective frame and shadow order of a diff', () => {
    const currentProgram: LayerProgram = {
      programId: 'studio', sourceSha256: 'b'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
      pre: [], reframe: null, post: [studioShadow],
      intent: [{ id: 'contact', layerId: studioShadow.id, say: 'Ground the product.' }],
    };
    const context = { ...planContext, mode: 'diff' as const, currentProgram };
    const diff = {
      kind: 'layer-program-diff', queries: [], removeLayerIds: [], upsertPre: [], upsertPost: [],
      reframe: studioFrame, keepReframe: false, summary: 'Crop the photo.',
      intent: [{ id: 'crop', layerId: 'reframe', say: 'Crop the photo.' }],
    };
    expect(generalImageLayerProgramReplyAllowed(diff, context, false)).toBe(false);
    const moved = {
      ...diff, removeLayerIds: [studioShadow.id], upsertPre: [studioShadow],
      intent: [...diff.intent, ...currentProgram.intent],
    };
    expect(generalImageLayerProgramReplyAllowed(moved, context, false)).toBe(true);

    const framed = { ...context, currentProgram: { ...currentProgram, pre: [studioShadow], reframe: studioFrame, post: [] } };
    const appended = {
      ...diff, reframe: null, keepReframe: true, upsertPost: [{ ...studioShadow, id: 'new-shadow' }],
    };
    expect(generalImageLayerProgramReplyAllowed(appended, framed, false)).toBe(false);
  });

  it('checks a replacement shadow against the retained frame in single and grouped repairs', () => {
    // The target is a background layer, so the replacement shadow stays in the family its repair turn offers.
    const tone: Layer = { ...studioShadow, id: 'tone', source: { op: 'studio-shadow', params: { light: 'front-left', strength: 0.3 } } };
    const currentProgram: LayerProgram = {
      programId: 'studio', sourceSha256: 'b'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
      pre: [], reframe: studioFrame, post: [tone],
      intent: [{ id: 'tone', layerId: tone.id, say: 'Ground the product.' }],
    };
    const doubt: Doubt = { layerId: tone.id, primitive: 'surface', about: 'what', box: null,
      from: 'review', gating: false, note: 'The product needs grounding.' };
    const repair = { targetLayerId: tone.id, doubt, triedRungs: [], frozenLayerIds: ['reframe'], replayLayerIds: [] };
    const context = { ...planContext, mode: 'repair' as const, currentProgram, repair };
    const operation = { queries: [], reframe: null, replacementLayers: [studioShadow] };
    const reply = { ...operation, kind: 'layer-program-repair', targetLayerId: tone.id, summary: 'Ground the product.' };
    expect(generalImageLayerProgramReplyAllowed(reply, context, false)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(reply, {
      ...context, currentProgram: { ...currentProgram, pre: [tone], post: [] },
      repair: { ...repair, frozenLayerIds: [], replayLayerIds: ['reframe'] },
    }, false)).toBe(true);

    const finding = { findingId: 'contact', targetLayerId: tone.id, doubt };
    const reasons: string[] = [];
    const grouped = {
      kind: 'layer-program-repair-findings', summary: reply.summary,
      decisions: [{ findingId: finding.findingId, decision: 'fix-with-operation', operation }],
    };
    expect(generalImageLayerProgramReplyAllowed(grouped, {
      ...context, repair: { ...repair, openFindings: [finding] },
    }, false, reason => reasons.push(reason))).toBe(false);
    expect(reasons).toEqual([expect.stringMatching(/studio-shadow.*before reframe.*\bpre\b/)]);
  });

  it('admits a selective crop without image services or a whole-product matte', () => {
    const reframe = {
      kind: 'crop', box: { left: 2650, top: 2200, right: 4200, bottom: 6500 },
      width: 1200, height: 1500, margin: 0.1, padding: 'refuse',
    };
    const reply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan', intent: [{ id: 'detail', layerId: 'reframe', say: 'Crop around the lock.' }],
      queries: [], pre: [], reframe, post: [], summary: 'Crop around the lock.',
    });
    expect(reply).toMatchObject({ reframe });
    expect(generalImageLayerProgramReplyAllowed(reply!, {
      ...planContext, scene: { ...baseScene, subject: null, upscale: false },
    }, false)).toBe(true);
    expect(parseReframeSpec({ ...reframe, width: 0 })).toBeNull();
    expect(parseReframeSpec({ ...reframe, margin: -0.01 })).toBeNull();
    expect(parseReframeSpec({ ...reframe, padding: 'outpaint' })).toBeNull();
    expect(parseReframeSpec({ ...reframe, box: { ...reframe.box, right: 10_001 } })).toBeNull();
    expect(parseReframeSpec({ ...reframe, box: { ...reframe.box, right: 2650 } })).toBeNull();
  });

  it('accepts an automatically measured perspective crop without planner-supplied angles', () => {
    const reframe = { kind: 'perspective', width: 0, height: 0 };
    expect(parseReframeSpec(reframe)).toEqual(reframe);
    expect(parseReframeSpec({ ...reframe, verticalTiltDeg: 12 })).toBeNull();
    const reply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan', summary: 'Straighten the verticals.', reframe, pre: [], post: [], queries: [],
      intent: [{ id: 'goal', layerId: 'reframe', say: 'Straighten the verticals.' }],
    })!;
    expect(reply).not.toBeNull();
    const requestedScene = { ...baseScene, perspective: true as const };
    const context = { ...planContext, scene: requestedScene };
    const schema = JSON.stringify(generalImageLayerProgramSchema(context, false));
    expect(schema).toContain('"perspective"');
    // The strict schema names every adjustment parameter; the compact agy schema keeps its original budget.
    expect(schema.length).toBeLessThan(60 * 1024);
    expect(JSON.stringify(generalImageLayerProgramSchema(context, false, true)).length).toBeLessThan(55 * 1024);
    expect(JSON.stringify(generalImageLayerProgramSchema(planContext, false))).not.toContain('"perspective"');
    expect(generalImageLayerProgramReplyAllowed(reply, context, false)).toBe(true);
    expect(generalImageLayerProgramReplyAllowed(reply, planContext, false)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(reply, { ...context, scene: { ...requestedScene, hasUserMask: true } }, false)).toBe(false);
  });

  it('admits an offline studio reference match only with an attached photo', () => {
    const scene = {
      ...baseScene,
      toneReference: true as const,
      parts: [...baseScene.parts, { ...baseScene.parts[1]!, id: 'whole-photo', pick: 4 }],
    };
    const context = { ...planContext, scene };
    const reply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan', queries: [], post: [], reframe: null,
      summary: 'Match the attached studio photo.',
      intent: [{ id: 'tone', layerId: 'match', say: 'Match the reference lighting and backdrop.' }],
      pre: [{ id: 'match', kind: 'patch', where: { part: 'whole-photo' },
        source: { op: 'match-reference-look', params: {} }, detail: 'none' }],
    });
    expect(reply).not.toBeNull();
    expect(generalImageLayerProgramReplyAllowed(reply!, context, false)).toBe(true);
    expect(generalImageLayerProgramReplyAllowed(reply!, planContext, false)).toBe(false);
    if (reply?.kind !== 'layer-program-plan' || !reply.pre[0]) throw new Error('Expected the reference plan.');
    const regional = { ...reply, pre: [{ ...reply.pre[0], where: { pick: 1 } }] };
    expect(generalImageLayerProgramReplyAllowed(regional, context, false)).toBe(false);
    const reframed = { ...reply, reframe: { kind: 'frame' as const, width: 1000, height: 1000,
      square: true, margin: null, marginPixels: null, padding: 'auto' as const } };
    expect(generalImageLayerProgramReplyAllowed(reframed, context, false)).toBe(false);
    const schema = JSON.stringify(generalImageLayerProgramSchema(context, false, true));
    expect(schema).toContain('match-reference-look');
    expect(schema.length).toBeLessThan(55 * 1024);
    expect(JSON.stringify(generalImageLayerProgramSchema(planContext, false, true))).not.toContain('match-reference-look');
  });

  it.each([
    { op: 'remove-mark', params: { left: 2300, top: 2000, right: 2900, bottom: 3100 } },
    { inpaint: 'donor' }, { inpaint: 'lama' }, { fill: 'match-ring' },
  ])('requires a local matte for removal source %j', source => {
    const pre = { id: 'remove', kind: 'patch', source, detail: 'none' };
    const make = (where: object) => parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Remove the mark.',
      intent: [{ id: 'mark', layerId: 'remove', say: 'Remove the mark.' }],
      pre: [{ ...pre, where }],
    })!;
    const full = make({ part: 'whole-photo' });
    const scene = { ...baseScene, parts: [...baseScene.parts, { ...baseScene.parts[1]!, id: 'whole-photo', pick: 4 }] };
    const target = make({ pick: 3 });
    expect(full).not.toBeNull();
    expect(generalImageLayerProgramReplyAllowed(full, { ...planContext, scene }, false)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(target, planContext, false)).toBe(true);
  });

  it('refuses a paid extension that would be discarded as transparent padding', () => {
    const plan = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan', pre: [], queries: [], summary: 'Continue the room.',
      intent: [{ id: 'extend', layerId: 'outpaint', say: 'Continue the room.' }],
      reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null,
        expand: { left: 0, top: 0, right: 200, bottom: 0 }, padding: 'transparent' },
      post: [{ id: 'outpaint', kind: 'patch', where: { part: 'frame-extension' },
        source: { generative: { prompt: 'Continue the room.', refs: [] } }, detail: 'none' }],
    })!;
    expect(plan).not.toBeNull();
    expect(generalImageLayerProgramReplyAllowed(plan, planContext, true)).toBe(false);
  });

  it('refuses a paid composite repair that drops the deterministic grounding layer', () => {
    const grounding = { id: 'ground', kind: 'patch', where: { pick: 1 },
      source: { op: 'ground-composite', params: {} }, detail: 'none' } as const;
    const currentProgram: LayerProgram = {
      programId: 'composite', sourceSha256: 'b'.repeat(64), steerEpoch: 0, attempts: [],
      intent: [{ layerId: grounding.id, id: 'integration', say: 'Ground the product in the scene.' }],
      queries: [], pre: [grounding], reframe: null, post: [],
    };
    const doubt: Doubt = { layerId: grounding.id, primitive: 'surface', about: 'what', box: null,
      from: 'review', gating: false, note: 'The contact shadow looks flat.' };
    const context: GeneralImageLayerProgramContext = {
      ...planContext, mode: 'repair', currentProgram,
      repair: { targetLayerId: grounding.id, doubt, triedRungs: [], frozenLayerIds: [], replayLayerIds: [] },
    };
    const reply = { kind: 'layer-program-repair', targetLayerId: grounding.id, queries: [], reframe: null,
      summary: 'Add the contact shadow.', replacementLayers: [{ id: 'shadow', kind: 'patch', where: { pick: 2 },
        source: { generative: { prompt: 'Add a floor shadow.', refs: [] } }, detail: 'none' }] };
    expect(generalImageLayerProgramReplyAllowed(reply, context, true)).toBe(false);
  });

  it('keeps automated extension repairs outside the photographed area', () => {
    const patch = { id: 'outpaint', kind: 'patch', where: { part: 'frame-extension' },
      source: { generative: { prompt: 'Continue the scene.', refs: [] } }, detail: 'none' } as const;
    const reframe = { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto',
      expand: { left: 0, top: 0, right: 250, bottom: 0 } } as const;
    const program: LayerProgram = {
      programId: 'extension', sourceSha256: 'b'.repeat(64), steerEpoch: 0, attempts: [],
      intent: [{ layerId: patch.id, id: 'extend', say: 'Continue the scene to the right.' }],
      queries: [], pre: [], reframe, post: [patch],
    };
    const doubt: Doubt = { layerId: patch.id, primitive: 'seam', about: 'where', box: null,
      from: 'review', gating: false, note: 'The join is visible.' };
    expect(nextRepair(program, doubt)).toMatchObject({ kind: 'model-prompt', mode: 'repair-layer' });
    const context: GeneralImageLayerProgramContext = {
      ...planContext, mode: 'repair', currentProgram: program,
      repair: { targetLayerId: patch.id, doubt, triedRungs: [], frozenLayerIds: ['reframe'], replayLayerIds: [] },
    };
    const reply = { kind: 'layer-program-repair', targetLayerId: patch.id, queries: [], reframe: null,
      summary: 'Blend the extension.', replacementLayers: [patch] };
    expect(generalImageLayerProgramReplyAllowed(reply, context, true)).toBe(true);
    const widened = { ...reply, replacementLayers: [{ ...patch, where: { pick: 2 } }] };
    const movedFrame = { ...reply, reframe };
    expect(generalImageLayerProgramReplyAllowed(widened, context, true)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(movedFrame, context, true)).toBe(false);
  });

  it('parses and admits a multi-layer plan with queries, adjust, patch, and reframe', () => {
    const reply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [
        { id: 'int-1', say: 'Remove the corner badge cleanly.', layerId: 'l-badge' },
        { id: 'int-2', say: 'Brighten the locker slightly.', layerId: 'l-tone' },
        { id: 'int-3', say: 'Center the locker in a square frame.', layerId: 'reframe' },
      ],
      queries: [
        { id: 'hardware', query: { kind: 'auto-hardware', inside: { pick: 1 } } },
      ],
      pre: [
        {
          id: 'l-badge',
          kind: 'patch',
          where: { pick: 3 },
          protect: { pick: 1 },
          source: { fill: 'match-ring' },
          detail: 'none',
        },
        {
          id: 'l-tone',
          kind: 'adjust',
          where: { pick: 1 },
          protect: { part: 'hardware' },
          node: { type: 'exposure', params: { exposure: 0.45 }, opacity: 1 },
        },
      ],
      reframe: {
        kind: 'frame',
        width: 1000,
        height: 1000,
        square: true,
        margin: 0.08,
        marginPixels: null,
        subject: { pick: 1 },
        padding: [255, 255, 255],
      },
      post: [],
      summary: 'Remove the corner badge, lift the locker exposure, and center it in a square frame.',
    });

    expect(reply).not.toBeNull();
    expect(reply && generalImageLayerProgramReplyAllowed(reply, planContext, false)).toBe(true);
    expect(reply && generalImageLayerProgramReplyAllowed(reply, undefined, false)).toBe(false);
  });

  it('rejects generative sources when imageServicesAllowed is false or generative is refused', () => {
    const genReply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Generate realistic interior behind glass.', layerId: 'l-gen' }],
      queries: [],
      pre: [
        {
          id: 'l-gen',
          kind: 'patch',
          where: { pick: 1 },
          source: { generative: { prompt: 'Realistic dim locker interior', refs: [] } },
          detail: 'preserve-hf',
        },
      ],
      reframe: null,
      post: [],
      summary: 'Update the interior behind the glass.',
    });

    expect(genReply).not.toBeNull();
    expect(genReply && generalImageLayerProgramReplyAllowed(genReply, planContext, false)).toBe(false);
    expect(genReply && generalImageLayerProgramReplyAllowed(genReply, planContext, true)).toBe(true);
    expect(
      genReply && generalImageLayerProgramReplyAllowed(
        genReply,
        { ...planContext, refusedRungs: ['source:generative'] },
        true,
      ),
    ).toBe(false);
  });

  it('rejects unknown part references, unknown numbered picks, and refused sources', () => {
    const badPick = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Fill unknown pick.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'patch', where: { pick: 9 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      summary: 'Invalid pick.',
    });
    expect(badPick && generalImageLayerProgramReplyAllowed(badPick, planContext, false)).toBe(false);

    const badPart = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Fill unknown part.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'patch', where: { part: 'phantom_door' }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      summary: 'Invalid part.',
    });
    expect(badPart && generalImageLayerProgramReplyAllowed(badPart, planContext, false)).toBe(false);

    const refusedInpaint = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Inpaint badge.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { inpaint: 'donor' }, detail: 'none' }],
      reframe: null,
      post: [],
      summary: 'Donor inpaint.',
    });
    expect(
      refusedInpaint && generalImageLayerProgramReplyAllowed(
        refusedInpaint,
        { ...planContext, refusedRungs: ['source:inpaint:donor'] },
        false,
      ),
    ).toBe(false);
  });

  it('narrows adjust ops to the tone subset when narrowAdjustSubset is enabled', () => {
    const clarityPlan = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Add clarity.', layerId: 'l-1' }],
      queries: [],
      pre: [
        {
          id: 'l-1',
          kind: 'adjust',
          where: { pick: 1 },
          node: { type: 'clarity', params: { amount: 0.25, radius: 12 } },
        },
      ],
      reframe: null,
      post: [],
      summary: 'Increase clarity.',
    });
    expect(clarityPlan && generalImageLayerProgramReplyAllowed(clarityPlan, planContext, false)).toBe(true);
    expect(clarityPlan && generalImageLayerProgramReplyAllowed(clarityPlan, { ...planContext, narrowAdjustSubset: true }, false)).toBe(false);
    expect(LAYER_PROGRAM_ADJUST_OPS.length).toBeGreaterThan(LAYER_PROGRAM_TONE_ADJUST_OPS.length);
  });

  it('round-trips LayerProgram context through parseGeneralImageModelRequest and parseGeneralImageProposalForRole', () => {
    const request: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'lp-task-1',
      intentEpoch: 0,
      role: 'planner',
      goal: 'Remove the corner badge.',
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      shareEvidence: false,
      planAllowed: false,
      imageServicesAllowed: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 100_000,
      previousProgram: null,
      feedback: '',
      userDirections: [],
      journal: [],
      observations: [],
      step: 1,
      requirements: [{ id: 'req-1', text: 'Remove the corner badge.', status: 'open' }],
      remainingInspections: 0,
      remainingExperiments: 4,
      assets: [{ id: 'source', role: 'source', name: 'Photo', width: 1200, height: 900 }],
      previews: [],
      layerProgram: planContext,
    };
    const parsedReq = parseGeneralImageModelRequest(request);
    expect(parsedReq?.layerProgram?.mode).toBe('plan');
    expect(parseGeneralImageLayerProgramContext(planContext)?.scene.parts).toHaveLength(3);

    const parsedProposal = parseGeneralImageProposalForRole({
      kind: 'layer-program-cannot-meet',
      layerId: null,
      reason: 'No matching target exists.',
      deliverBestDraft: false,
      summary: 'Cannot meet request.',
    }, 'planner');
    expect(parsedProposal?.kind).toBe('layer-program-cannot-meet');
    expect(parseGeneralImageProposalForRole(parsedProposal, 'critic')).toBeNull();
  });

  it('builds a finite non-cyclic JSON schema for all five LayerProgram modes (including review)', () => {
    for (const mode of ['plan', 'point', 'repair', 'diff', 'review'] as const) {
      const ctx: GeneralImageLayerProgramContext = mode === 'plan'
        ? planContext
        : mode === 'review'
          ? {
              mode: 'review',
              scene: baseScene,
              refusedRungs: [],
              review: { instructions: 'Inspect before/after pairs.', allowedLayerIds: ['l-1'] },
            }
          : mode === 'point'
          ? {
              mode: 'point',
              scene: baseScene,
              refusedRungs: [],
              point: {
                queryId: 'sticker',
                query: { kind: 'find', noun: 'sticker', count: 'one' },
                candidatePicks: [{ pick: 3, label: 'Corner badge', box: { left: 7800, top: 8400, right: 9800, bottom: 9800 } }],
              },
            }
          : {
              mode,
              scene: baseScene,
              refusedRungs: [],
              currentProgram: {
                programId: 'prog-1',
                sourceSha256: 'a'.repeat(64),
                steerEpoch: 0,
                intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-1' }],
                queries: [],
                pre: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none' }],
                reframe: null,
                post: [],
                attempts: [],
              },
              ...(mode === 'repair'
                ? {
                    repair: {
                      targetLayerId: 'l-1',
                      doubt: { layerId: 'l-1', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Faint halo.' },
                      triedRungs: ['host:adjust-matte'],
                      frozenLayerIds: [],
                      replayLayerIds: [],
                    },
                  }
                : { steer: { direction: 'Make it brighter', steerEpoch: 1 } }),
            };
      const schema = generalImageLayerProgramSchema(ctx, false);
      const serialized = JSON.stringify(schema);
      expect(serialized.length).toBeGreaterThan(200);
      // Plan, diff and repair share local $defs so strict schemas stay well under the 65,536-byte wire cap.
      expect(Buffer.byteLength(serialized)).toBeLessThan(35 * 1024);
      expect(Buffer.byteLength(JSON.stringify(generalImageLayerProgramSchema(ctx, false, true)))).toBeLessThan(48_000);
    }

    const reviewCtx: GeneralImageLayerProgramContext = {
      mode: 'review',
      scene: baseScene,
      refusedRungs: [],
      review: { instructions: 'Inspect pairs.', allowedLayerIds: ['l-1'] },
    };
    const okReview = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-review',
      findings: [{
        layerId: 'l-1',
        primitive: 'surface',
        about: 'what',
        result: 'pass',
        box: null,
        preExisting: false,
        matchesControl: false,
        note: 'Clean.',
      }],
      summary: 'Clean draft.',
    });
    expect(okReview && generalImageLayerProgramReplyAllowed(okReview, reviewCtx, false)).toBe(true);
    const badReview = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-review',
      findings: [{
        layerId: 'l-invented',
        primitive: 'surface',
        about: 'what',
        result: 'fail',
        box: null,
        preExisting: false,
        matchesControl: false,
        note: 'Bad.',
      }],
      summary: 'Bad.',
    });
    expect(badReview && generalImageLayerProgramReplyAllowed(badReview, reviewCtx, false)).toBe(false);
  });

  it('lists every property as required, as strict OpenAI structured outputs demand', () => {
    // The Codex planner sends this schema with strict structured outputs, which reject the whole turn with a
    // 400 when any object leaves a property out of `required`; optional fields must be required and nullable.
    const violations: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) { node.forEach((child, index) => walk(child, `${path}[${index}]`)); return; }
      if (typeof node !== 'object' || node === null) return;
      const record = node as Record<string, unknown>;
      if (typeof record.properties === 'object' && record.properties !== null) {
        const required = Array.isArray(record.required) ? record.required : [];
        for (const key of Object.keys(record.properties)) if (!required.includes(key)) violations.push(`${path}.${key}`);
      }
      if (record.type === 'object' && record.additionalProperties !== false) violations.push(`${path} additionalProperties`);
      for (const [key, child] of Object.entries(record)) walk(child, `${path}.${key}`);
    };
    const fullStrictScene = {
      ...baseScene,
      logoReference: true,
      toneReference: true as const,
      perspective: true as const,
      upscale: true,
      markRemoval: true as const,
      localSkills: 'qualified' as const,
      localSkillSegmentation: true as const,
      inpaintDonorAvailable: true as const,
      inpaintLamaAvailable: true as const,
      generativeEditAvailable: true as const,
    };
    const sampleProgram: LayerProgram = {
      programId: 'strict-prog',
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-1', say: 'Clean badge.', layerId: 'l-1' }],
      queries: [],
      pre: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const sampleDoubt: Doubt = {
      layerId: 'l-1', primitive: 'seam', about: 'what', box: null, from: 'review', gating: true, note: 'Faint edge.',
    };
    const contexts: GeneralImageLayerProgramContext[] = [
      { ...planContext, scene: fullStrictScene },
      { ...planContext, scene: fullStrictScene, startingProgram: sampleProgram },
      { mode: 'diff', scene: fullStrictScene, refusedRungs: [], currentProgram: sampleProgram, steer: { direction: 'Brighten slightly.', steerEpoch: 1 } },
      {
        mode: 'repair', scene: fullStrictScene, refusedRungs: [], currentProgram: sampleProgram,
        repair: { targetLayerId: 'l-1', doubt: sampleDoubt, triedRungs: [], frozenLayerIds: [], replayLayerIds: [] },
      },
      {
        mode: 'repair', scene: fullStrictScene, refusedRungs: [], currentProgram: sampleProgram,
        repair: {
          targetLayerId: 'l-1', doubt: sampleDoubt,
          openFindings: [{ findingId: 'f-1', targetLayerId: 'l-1', doubt: sampleDoubt }],
          triedRungs: [], frozenLayerIds: [], replayLayerIds: [],
        },
      },
      { mode: 'point', scene: fullStrictScene, refusedRungs: [], point: { queryId: 'sticker', query: { kind: 'find', noun: 'sticker', count: 'one' }, candidatePicks: [{ pick: 1, label: 'Door', box: { left: 0, top: 0, right: 5000, bottom: 5000 } }] } },
      { mode: 'review', scene: fullStrictScene, refusedRungs: [], review: { instructions: 'Inspect pairs.', allowedLayerIds: ['l-1'] } },
      {
        mode: 'review', scene: fullStrictScene, refusedRungs: [],
        review: {
          instructions: 'Check delta.', allowedLayerIds: ['l-1'],
          deltaReview: { openFindings: [{ findingId: 'f-1', layerId: 'l-1', primitive: 'seam', about: 'what', box: null, note: 'Edge.' }], changedBox: { left: 0, top: 0, right: 2000, bottom: 2000 } },
          groundingQuestions: [{ queryId: 'q-1', layerId: 'l-1', noun: 'label', candidates: [{ pick: 3, label: 'Label', box: { left: 7000, top: 7000, right: 9000, bottom: 9000 } }] }],
        },
      },
      {
        mode: 'review', scene: fullStrictScene, refusedRungs: [],
        review: { instructions: 'Rank A and B.', allowedLayerIds: ['l-1'], candidateLabels: ['A', 'B'], candidateRejections: true },
      },
    ];
    // The compact schema is the agy prompt, which is read as text and stays as it was.
    for (const ctx of contexts) {
      for (const imageServicesAllowed of [false, true]) {
        const built = generalImageLayerProgramSchema(ctx, imageServicesAllowed);
        walk(built, `${ctx.mode}:${String(imageServicesAllowed)}`);
        expect(Buffer.byteLength(JSON.stringify(built))).toBeLessThan(35 * 1024);
      }
    }
    expect([...new Set(violations)]).toEqual([]);
    // Strict adjust schema keeps numeric bounds so out-of-range values cannot bypass generation and fail parsing.
    const strictPlanJson = JSON.stringify(generalImageLayerProgramSchema({ ...planContext, scene: fullStrictScene }, true));
    expect(strictPlanJson).toContain('"exposure":{"type":["number","null"],"minimum":-8,"maximum":8}');
    expect(strictPlanJson).toContain('"midtone":{"type":["number","null"],"minimum":0.25,"maximum":4}');
    // The artistic ops left the schema (posterize carried an integer levels parameter).
    expect(strictPlanJson).not.toContain('"posterize"');
    const compact = JSON.stringify(generalImageLayerProgramSchema(planContext, true, true));
    expect(compact).toContain('"additionalProperties":{"anyOf"');

    // The parsers read the nulls a strict reply must now carry as absent fields, including asset-patch and frame-expand.
    const strictReply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-plan',
      intent: [{ id: 'i-1', say: 'Brighten the locker.', layerId: 'l-1' }, { id: 'i-2', say: 'Clean the badge.', layerId: 'l-2' }],
      queries: [{ id: 'q-1', query: { kind: 'find', noun: 'badge', count: 'one', within: null, near: null } }],
      pre: [
        { id: 'l-1', kind: 'adjust', where: { part: 'subject' }, protect: null, node: { type: 'exposure', params: { exposure: 0.3, blackLevel: null }, opacity: null } },
        { id: 'l-2', kind: 'patch', where: { pick: 3 }, protect: null, over: null, source: { fill: 'match-ring' }, detail: 'none', blend: { matteDecontaminate: null, poissonSeam: true, illuminationWrap: null, detailTransfer: null, grainMatch: null } },
      ],
      reframe: { kind: 'crop', box: { left: 0, top: 0, right: 9000, bottom: 10_000 }, width: 900, height: 900, native: null, margin: 0, padding: 'auto' },
      post: [],
      summary: 'Brighten and clean.',
    });
    expect(strictReply).not.toBeNull();
    const plan = strictReply as unknown as LayerProgram & { pre: Layer[] };
    expect(plan.pre[0]).toMatchObject({ node: { type: 'exposure', params: { exposure: 0.3 } } });
    expect(plan.pre[0] && 'node' in plan.pre[0] ? Object.keys(plan.pre[0].node.params) : []).toEqual(['exposure']);
    expect(plan.pre[1] && 'blend' in plan.pre[1] ? plan.pre[1].blend : null).toEqual({ poissonSeam: true });

    const strictAssetAndFrameRepair = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-repair',
      targetLayerId: 'l-1',
      queries: [],
      replacementLayers: [
        { id: 'l-1', kind: 'patch', where: { pick: 3 }, protect: null, over: null, source: { asset: 'logo', fit: 'contain' }, detail: 'none', blend: null },
      ],
      reframe: {
        kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null,
        subject: null, padding: 'auto', expand: { left: 0, top: 0, right: 120, bottom: 0 },
      },
      summary: 'Place logo and expand frame.',
    });
    expect(strictAssetAndFrameRepair).not.toBeNull();

    // Closed diagnostic reasons name out-of-range adjust params and overly long summaries without echoing raw values.
    const badAdjustRepair = {
      kind: 'layer-program-repair',
      targetLayerId: 'l-1',
      queries: [],
      replacementLayers: [
        { id: 'l-1', kind: 'adjust', where: { pick: 1 }, protect: null, node: { type: 'brightness-contrast', params: { brightness: 25, contrast: null }, opacity: null } },
      ],
      reframe: null,
      summary: 'Brighten.',
    };
    expect(parseGeneralImageLayerProgramReply(badAdjustRepair)).toBeNull();
    expect(describeLayerProgramReplyRejection(badAdjustRepair)).toBe('replacementLayers[0].node.params.brightness out of range -1..1');
    const longSummaryRepair = {
      kind: 'layer-program-repair',
      targetLayerId: 'l-1',
      queries: [],
      replacementLayers: [],
      reframe: null,
      summary: 'x'.repeat(401),
    };
    expect(parseGeneralImageLayerProgramReply(longSummaryRepair)).toBeNull();
    expect(describeLayerProgramReplyRejection(longSummaryRepair)).toBe('summary must be 1..400 chars');
  });

  it('emits the legacy ranking shape unless the browser negotiates explicit rejections', () => {
    const review = { instructions: 'Rank A and B.', allowedLayerIds: ['patch'], candidateLabels: ['A', 'B'] };
    const request = { mode: 'review', scene: baseScene, refusedRungs: [], review };
    const legacy = parseGeneralImageLayerProgramContext(request)!;
    const upgraded = parseGeneralImageLayerProgramContext({ ...request, review: { ...review, candidateRejections: true } })!;
    const reply = {
      kind: 'layer-program-rank', decision: { winner: 'A', ranking: ['A', 'B'], reason: 'A keeps the edge.', defectBox: null },
    } as const;
    const richReply = { ...reply, decision: { ...reply.decision, rejected: ['B'] as const } };
    expect(generalImageLayerProgramReplyAllowed(reply, legacy, false)).toBe(true);
    expect(generalImageLayerProgramReplyAllowed(richReply, legacy, false)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(richReply, upgraded, false)).toBe(true);
    expect(JSON.stringify(generalImageLayerProgramSchema(legacy, false))).not.toContain('"rejected"');
    expect(JSON.stringify(generalImageLayerProgramSchema(upgraded, false))).toContain('"rejected"');
  });

  it('requires one resolution for every named finding and bounds new delta defects to the changed area', () => {
    const changedBox = { left: 1000, top: 2000, right: 4000, bottom: 6000 };
    const context: GeneralImageLayerProgramContext = {
      mode: 'review', scene: baseScene, refusedRungs: [],
      review: {
        instructions: 'Check the repair.', allowedLayerIds: ['patch'],
        deltaReview: {
          changedBox,
          openFindings: [{ findingId: 'f1', layerId: 'patch', primitive: 'seam', about: 'where', box: changedBox, note: 'Halo.' }],
        },
      },
    };
    const parsed = parseGeneralImageLayerProgramContext(context)!;
    expect(parsed).toEqual(context);
    const reply = {
      kind: 'layer-program-review', summary: 'Fixed.', findings: [],
      resolutions: [{ findingId: 'f1', status: 'resolved' }],
    };
    expect(generalImageLayerProgramReplyAllowed(reply, parsed, false)).toBe(true);
    const unknownResolution = { ...reply, resolutions: [{ findingId: 'f2', status: 'resolved' }] };
    expect(generalImageLayerProgramReplyAllowed(unknownResolution, parsed, false)).toBe(false);
    const boundaryDefect = { ...reply, findings: [{
      layerId: 'patch', primitive: 'seam', about: 'where', result: 'fail', note: 'New halo.',
      box: { ...changedBox, left: changedBox.left - 1 }, preExisting: false, matchesControl: false,
    }] };
    expect(generalImageLayerProgramReplyAllowed(boundaryDefect, parsed, false)).toBe(true);
    const outsideDefect = { ...boundaryDefect, findings: boundaryDefect.findings.map(finding => ({
      ...finding, box: { ...changedBox, left: 0, right: 900 },
    })) };
    expect(generalImageLayerProgramReplyAllowed(outsideDefect, parsed, false)).toBe(false);
    expect(parseGeneralImageLayerProgramReply({ ...reply, resolutions: [{ ...reply.resolutions[0], extra: true }] })).toBeNull();
    expect(JSON.stringify(generalImageLayerProgramSchema(parsed, false))).toContain('"resolutions"');
  });

  it('refuses an identical patch on a tracked finding and admits a distinct grounded matte', () => {
    const layer = { id: 'patch', kind: 'patch', source: { inpaint: 'lama' }, where: { pick: 1 }, detail: 'none' } as const;
    const currentProgram: LayerProgram = {
      programId: 'repair', sourceSha256: 'b'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'remove', layerId: 'patch', say: 'Remove the mark.' }], queries: [],
      pre: [layer], post: [], reframe: null, attempts: [],
    };
    const context: GeneralImageLayerProgramContext = {
      mode: 'repair', scene: baseScene, refusedRungs: [], currentProgram,
      repair: {
        targetLayerId: 'patch', openFindingId: 'f1', failedSources: ['source:inpaint:lama'],
        triedRungs: [], frozenLayerIds: [], replayLayerIds: [],
        doubt: { layerId: 'patch', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, note: 'Disrupted texture.' },
      },
    };
    const parsed = parseGeneralImageLayerProgramContext(context)!;
    expect(parsed.repair?.failedSources).toEqual(['source:inpaint:lama']);
    const reply = { kind: 'layer-program-repair', targetLayerId: 'patch', replacementLayers: [layer], reframe: null, queries: [], summary: 'Repair.' };
    expect(generalImageLayerProgramReplyAllowed(reply, parsed, false)).toBe(false);
    const shiftedMatte = { ...reply, replacementLayers: [{ ...layer, where: { pick: 3 } }] };
    expect(generalImageLayerProgramReplyAllowed(shiftedMatte, parsed, false)).toBe(true);
  });

  it('requires one typed feasibility decision per open finding and admits its operation on the assigned layer', () => {
    const layer = { id: 'paint', kind: 'patch', source: { inpaint: 'lama' }, where: { pick: 1 }, detail: 'none' } as const;
    const later = { ...layer, id: 'later', where: { pick: 3 } } as const;
    const currentProgram: LayerProgram = {
      programId: 'repair', sourceSha256: 'b'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'remove', layerId: 'paint', say: 'Remove the mark.' }],
      queries: [{ id: 'shared', query: { kind: 'find', noun: 'Cabinet door', count: 'one' } }],
      pre: [layer, later], post: [], reframe: null, attempts: [],
    };
    const doubt: Doubt = { layerId: 'paint', primitive: 'surface', about: 'what', box: null,
      from: 'review', gating: true, note: 'Disrupted texture.' };
    const first = { findingId: 'f1', targetLayerId: 'paint', doubt };
    const second = { findingId: 'f2', targetLayerId: 'later', doubt: { ...doubt, layerId: 'later' } };
    const context: GeneralImageLayerProgramContext = {
      ...planContext, mode: 'repair', currentProgram,
      repair: { targetLayerId: 'paint', doubt, openFindingId: 'f1', triedRungs: [], frozenLayerIds: [], replayLayerIds: ['later'],
        openFindings: [first, second] },
    };
    const parsed = parseGeneralImageLayerProgramContext(context)!;
    expect(parsed).toEqual(context);
    const cannot = { findingId: 'f1', decision: 'cannot', reason: 'The detail is missing.' };
    const fix = { findingId: 'f2', decision: 'fix-with-operation',
      operation: { queries: [], reframe: null, replacementLayers: [{ ...later, source: { fill: 'match-ring' } }] } };
    const reply = { kind: 'layer-program-repair-findings', summary: 'Repair the independent region.', decisions: [cannot, fix] };
    expect(parseGeneralImageProposalForRole(reply, 'planner')).toEqual(reply);
    expect(generalImageLayerProgramReplyAllowed(reply, parsed, false)).toBe(true);
    for (const decisions of [[cannot], [cannot, cannot], [cannot, { ...fix, findingId: 'unknown' }]]) {
      const invalid = { ...reply, decisions };
      expect(generalImageLayerProgramReplyAllowed(invalid, parsed, false)).toBe(false);
    }
    const withLayer = (replacement: unknown) => ({
      ...reply, decisions: [cannot, { ...fix, operation: { ...fix.operation, replacementLayers: [replacement] } }],
    });
    expect(generalImageLayerProgramReplyAllowed(withLayer(layer), parsed, true)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(withLayer(later), parsed, true)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(withLayer({
      ...later, source: { generative: { prompt: 'Rebuild the missing pixels.', refs: [] } },
    }), parsed, false)).toBe(false);
    const requested = (openFindings: unknown) =>
      parseGeneralImageLayerProgramContext({ ...context, repair: { ...context.repair, openFindings } });
    expect(requested([first, first])).toBeNull();
    expect(requested([first, { ...second, targetLayerId: 'paint' }])).toBeNull();
    const changesSharedQuery = { ...reply, decisions: [cannot, {
      ...fix, operation: { ...fix.operation, queries: [{ id: 'shared', query: { kind: 'find', noun: 'Label', count: 'one' } }] },
    }] };
    expect(generalImageLayerProgramReplyAllowed(changesSharedQuery, parsed, false)).toBe(false);
    for (const compact of [false, true]) {
      const schema = JSON.stringify(generalImageLayerProgramSchema(parsed, false, compact));
      expect(schema).toContain('"layer-program-repair-findings"');
      expect(schema).toContain('"minItems":2,"maxItems":2');
      expect(schema.length).toBeLessThan(48 * 1024);
    }
  });

  it('parses startingProgram on mode=plan, admits layer-program-diff against it, and stays under the 48 KiB schema cap', () => {
    const startingProgram = {
      programId: 'lp-mem-1',
      sourceSha256: 'b'.repeat(64),
      intent: [{ id: 'i-1', say: 'Remove the corner badge.', layerId: 'l-badge' }],
      queries: [],
      pre: [{ id: 'l-badge', kind: 'patch' as const, where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
      reframe: null,
      post: [],
      attempts: [],
      steerEpoch: 0,
    };
    const planWithMemory: GeneralImageLayerProgramContext = {
      mode: 'plan',
      scene: baseScene,
      refusedRungs: [],
      startingProgram,
      startingProgramInfo: {
        templateId: 'mem-cleanup',
        name: 'Corner Cleanup',
        summary: 'Remove corner badge cleanly.',
        matchScore: 0.78,
        matchedRoles: ['subject', 'backdrop', 'corner-marks'],
      },
    };
    const parsedCtx = parseGeneralImageLayerProgramContext(planWithMemory);
    expect(parsedCtx?.startingProgram?.programId).toBe('lp-mem-1');
    expect(parsedCtx?.startingProgramInfo?.templateId).toBe('mem-cleanup');
    const { startingProgram: _unbound, ...referenceOnly } = planWithMemory;
    expect(parseGeneralImageLayerProgramContext(referenceOnly)).toEqual(referenceOnly);
    expect(parseGeneralImageLayerProgramContext({ ...referenceOnly, mode: 'review' })).toBeNull();

    const schema = generalImageLayerProgramSchema(planWithMemory, false);
    const serialized = JSON.stringify(schema);
    expect(Buffer.byteLength(serialized)).toBeLessThan(35 * 1024);
    expect(Buffer.byteLength(JSON.stringify(generalImageLayerProgramSchema(planWithMemory, false, true)))).toBeLessThan(48_000);

    const diffReply = parseGeneralImageLayerProgramReply({
      kind: 'layer-program-diff',
      intent: [{ id: 'i-2', say: 'Brighten the product.', layerId: 'l-tone' }],
      queries: [],
      removeLayerIds: [],
      upsertPre: [
        { id: 'l-tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.25 }, opacity: 1 } },
      ],
      reframe: null,
      keepReframe: true,
      upsertPost: [],
      summary: 'Reuse badge cleanup and brighten the product.',
    });
    expect(diffReply).not.toBeNull();
    expect(diffReply && generalImageLayerProgramReplyAllowed(diffReply, planWithMemory, false)).toBe(true);
    // Without startingProgram, layer-program-diff is NOT allowed during mode=plan.
    expect(diffReply && generalImageLayerProgramReplyAllowed(diffReply, planContext, false)).toBe(false);
  });

  it('preserves bounded competition and repair tuning params when serializing currentProgram into repair turns', () => {
    const tunedProgram = {
      programId: 'lp-tuned-1',
      sourceSha256: 'c'.repeat(64),
      steerEpoch: 0,
      intent: [
        { id: 'i-1', say: 'Ground the lockers on the concrete floor.', layerId: 'ground-lockers' },
        { id: 'i-2', say: 'Recolor the painted doors.', layerId: 'recolor-doors' },
      ],
      queries: [],
      pre: [
        {
          id: 'ground-lockers',
          kind: 'patch' as const,
          where: { pick: 1 },
          source: {
            op: 'ground-composite' as const,
            params: {
              left: 0, top: 850, right: 6080, bottom: 10000,
              floorLeft: 2100, floorTop: 5500, floorRight: 10000, floorBottom: 10000,
              harmonize: 0, contact: 0.65,
            },
          },
          detail: 'none' as const,
        },
        {
          id: 'recolor-doors',
          kind: 'patch' as const,
          where: { pick: 1 },
          source: {
            op: 'recolor-surface' as const,
            params: {
              left: 2440, top: 420, right: 7580, bottom: 9310,
              red: 28, green: 52, blue: 96,
              protectHardware: true, unmixEdges: false, featherPx: 1,
            },
          },
          detail: 'none' as const,
        },
      ],
      reframe: null,
      post: [],
      attempts: [{
        attemptId: 'att-1',
        layerId: 'ground-lockers',
        rung: 'host:retry-source:composite-shadow-only',
        sourceKind: 'source:op:ground-composite',
        outcome: 'applied' as const,
      }],
    };
    const repairCtx: GeneralImageLayerProgramContext = {
      mode: 'repair',
      scene: baseScene,
      refusedRungs: ['source:generative'],
      currentProgram: tunedProgram,
      repair: {
        targetLayerId: 'ground-lockers',
        doubt: {
          layerId: 'ground-lockers',
          primitive: 'edit-effect',
          about: 'what',
          box: null,
          from: 'measured',
          gating: true,
          note: 'Layer matte changed across only 0.12% of its area.',
        },
        triedRungs: ['host:retry-source:composite-shadow-only'],
        frozenLayerIds: [],
        replayLayerIds: ['recolor-doors'],
      },
    };
    const parsedCtx = parseGeneralImageLayerProgramContext(repairCtx);
    expect(parsedCtx?.currentProgram?.pre[0]).toMatchObject({
      id: 'ground-lockers',
      source: { op: 'ground-composite', params: { harmonize: 0, contact: 0.65 } },
    });
    expect(parsedCtx?.currentProgram?.pre[1]).toMatchObject({
      id: 'recolor-doors',
      source: { op: 'recolor-surface', params: { protectHardware: true, unmixEdges: false, featherPx: 1 } },
    });

    const wireRequest: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-repair-1',
      intentEpoch: 0,
      role: 'planner',
      goal: 'Ground the lockers on the floor.',
      assets: [{ id: 'source', name: 'Original', role: 'source', width: 1200, height: 900 }],
      journal: [],
      previews: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: false,
      remainingExperiments: 1,
      remainingInspections: 0,
      observations: [],
      userDirections: [],
      imageServicesAllowed: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 0,
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      routing: { route: 'repair', reason: 'candidate-revision' },
      requirements: [{ id: 'req-1', text: 'Ground the lockers.', status: 'open' }],
      step: 1,
      planAllowed: false,
      layerProgram: repairCtx,
    };
    expect(parseGeneralImageModelRequest(wireRequest)).not.toBeNull();

    // Unknown or out-of-range optional op params still fail closed.
    const badRange = {
      ...repairCtx,
      currentProgram: {
        ...tunedProgram,
        pre: [{
          ...tunedProgram.pre[0]!,
          source: {
            op: 'ground-composite' as const,
            params: { ...tunedProgram.pre[0]!.source.params, contact: 5 },
          },
        }],
      },
    };
    expect(parseGeneralImageLayerProgramContext(badRange)).toBeNull();
    const badUnknown = {
      ...repairCtx,
      currentProgram: {
        ...tunedProgram,
        pre: [{
          ...tunedProgram.pre[0]!,
          source: {
            op: 'ground-composite' as const,
            params: { ...tunedProgram.pre[0]!.source.params, arbitraryKey: true },
          },
        }],
      },
    };
    expect(parseGeneralImageLayerProgramContext(badUnknown)).toBeNull();
  });

  it('offers no blend operator on the patch wire schema and counts blend changes in repair no-op checks', () => {
    // tl10-offertrim: blend left the offered schema (undescribed, it switched off the guided patch); saved programs and
    // replies that carry it still parse, run and are admitted.
    const schema = JSON.stringify(generalImageLayerProgramSchema(planContext, false));
    for (const op of ['blend', 'matteDecontaminate', 'poissonSeam', 'illuminationWrap', 'detailTransfer', 'grainMatch']) {
      expect(schema).not.toContain(`"${op}"`);
    }
    expect(schema).not.toContain('shadowSpec');
    expect(Buffer.byteLength(schema)).toBeLessThan(60 * 1024);

    const repairCtx: GeneralImageLayerProgramContext = {
      mode: 'repair',
      scene: baseScene,
      refusedRungs: [],
      currentProgram: {
        programId: 'prog-blend',
        sourceSha256: 'a'.repeat(64),
        steerEpoch: 0,
        intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        attempts: [],
      },
      repair: {
        targetLayerId: 'l-1',
        openFindingId: 'f-1',
        doubt: { layerId: 'l-1', primitive: 'seam', about: 'what', box: null, from: 'review', gating: true, note: 'Visible seam.' },
        triedRungs: [],
        frozenLayerIds: [],
        replayLayerIds: [],
      },
    };
    const makeReply = (blend?: Record<string, unknown> | null) => parseGeneralImageLayerProgramReply({
      kind: 'layer-program-repair',
      targetLayerId: 'l-1',
      queries: [],
      replacementLayers: [{
        id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none',
        ...(blend !== undefined ? { blend } : {}),
      }],
      reframe: null,
      summary: 'Blend seam.',
    });
    const noOp = makeReply(null);
    const emptyBlend = makeReply({});
    const withBlend = makeReply({ poissonSeam: true });
    expect(noOp).not.toBeNull();
    expect(emptyBlend).not.toBeNull();
    expect(withBlend).not.toBeNull();
    expect(generalImageLayerProgramReplyAllowed(noOp!, repairCtx, false)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(emptyBlend!, repairCtx, false)).toBe(false);
    expect(generalImageLayerProgramReplyAllowed(withBlend!, repairCtx, false)).toBe(true);
  });

  it('exposes fit:mark and nullable box on asset sources in strict and compact schemas within size budgets', () => {
    const logoScene = { ...baseScene, logoReference: true };
    const logoCtx: GeneralImageLayerProgramContext = { mode: 'plan', scene: logoScene, refusedRungs: [] };
    const strictSchema = generalImageLayerProgramSchema(logoCtx, true, false);
    const compactSchema = generalImageLayerProgramSchema(logoCtx, true, true);
    const strictSerialized = JSON.stringify(strictSchema);
    const compactSerialized = JSON.stringify(compactSchema);
    expect(strictSerialized).toContain('"mark"');
    expect(compactSerialized).toContain('"mark"');
    expect(Buffer.byteLength(strictSerialized)).toBeLessThan(60 * 1024);
    expect(Buffer.byteLength(compactSerialized)).toBeLessThan(48_000);
    console.log(`asset schema bytes strict=${Buffer.byteLength(strictSerialized)} compact=${Buffer.byteLength(compactSerialized)}`);

    const parsedNullBox = parseSource({ asset: 'logo', fit: 'mark', box: null });
    expect(parsedNullBox).toEqual({ asset: 'logo', fit: 'mark' });
    const parsedWithBox = parseSource({
      asset: 'logo',
      fit: 'mark',
      box: { left: 3800, top: 3800, right: 6800, bottom: 4850 },
    });
    expect(parsedWithBox).toEqual({
      asset: 'logo',
      fit: 'mark',
      box: { left: 3800, top: 3800, right: 6800, bottom: 4850 },
    });
    expect(parseSource({ asset: 'logo', fit: 'mark', box: { left: 6000, top: 1000, right: 4000, bottom: 2000 } })).toBeNull();
  });
});

describe('repair admission rejection reasons', () => {
  const layer = { id: 'paint', kind: 'patch', source: { inpaint: 'lama' }, where: { pick: 1 }, detail: 'none' } as const;
  const later = { ...layer, id: 'later', where: { pick: 3 } } as const;
  const currentProgram: LayerProgram = {
    programId: 'repair', sourceSha256: 'b'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'remove', layerId: 'paint', say: 'Remove the mark.' }],
    queries: [{ id: 'shared', query: { kind: 'find', noun: 'Cabinet door', count: 'one' } }],
    pre: [layer, later], post: [], reframe: null, attempts: [],
  };
  const doubt: Doubt = { layerId: 'paint', primitive: 'surface', about: 'what', box: null,
    from: 'review', gating: true, note: 'Disrupted texture.' };
  const first = { findingId: 'f1', targetLayerId: 'paint', doubt };
  const second = { findingId: 'f2', targetLayerId: 'later', doubt: { ...doubt, layerId: 'later' } };
  const single: GeneralImageLayerProgramContext = {
    ...planContext, mode: 'repair', currentProgram,
    repair: { targetLayerId: 'paint', doubt, openFindingId: 'f1', triedRungs: [], frozenLayerIds: [], replayLayerIds: ['later'] },
  };
  const grouped: GeneralImageLayerProgramContext = { ...single, repair: { ...single.repair!, openFindings: [first, second] } };
  // Provider prose that must never be echoed into a rejection reason.
  const PROSE = 'PROVIDER-PROSE-7f3a';
  const cannot = { findingId: 'f1', decision: 'cannot', reason: `${PROSE} reason` };
  const fix = { findingId: 'f2', decision: 'fix-with-operation',
    operation: { queries: [], reframe: null, replacementLayers: [{ ...later, source: { fill: 'match-ring' } }] } };
  const groupedReply = { kind: 'layer-program-repair-findings', summary: `${PROSE} summary`, decisions: [cannot, fix] };
  const repairReply = (replacementLayers: readonly unknown[], extra: Record<string, unknown> = {}) => ({
    kind: 'layer-program-repair', targetLayerId: 'paint', replacementLayers, reframe: null, queries: [],
    summary: `${PROSE} summary`, ...extra,
  });
  const fresh = { ...layer, where: { pick: 3 } } as const;
  const withFix = (operation: Record<string, unknown>) => ({ ...groupedReply, decisions: [cannot, { ...fix, operation: { ...fix.operation, ...operation } }] });

  type Case = Readonly<{ name: string; reply: unknown; context: GeneralImageLayerProgramContext; paid?: boolean; reason: string }>;
  const cases: readonly Case[] = [
    { name: 'grouped decision count', context: grouped, reply: { ...groupedReply, decisions: [cannot] },
      reason: 'decision count does not match open findings' },
    { name: 'grouped reply kind', context: grouped, reply: repairReply([fresh]),
      reason: 'expected layer-program-repair-findings for open findings' },
    { name: 'grouped reply outside grouped repair', context: single, reply: { ...groupedReply },
      reason: 'grouped repair is not allowed in this mode' },
    { name: 'grouped unknown finding', context: grouped, reply: { ...groupedReply, decisions: [cannot, { ...fix, findingId: 'unknown' }] },
      reason: 'unknown findingId in decisions' },
    { name: 'grouped changed existing query', context: grouped,
      reply: withFix({ queries: [{ id: 'shared', query: { kind: 'find', noun: 'Label', count: 'one' } }] }),
      reason: 'changed existing query shared; use a fresh query id' },
    { name: 'grouped frozen layer id', context: grouped, reply: withFix({ replacementLayers: [layer] }),
      reason: 'replacement reuses frozen layer id' },
    { name: 'replay layer id', context: single, reply: repairReply([{ ...later, source: { fill: 'match-ring' } }]),
      reason: 'replacement reuses replay layer id' },
    { name: 'identical replacement', context: single, reply: repairReply([layer]),
      reason: 'replacement is identical to the current layer' },
    { name: 'refused source', context: { ...single, refusedRungs: ['source:inpaint:lama'] }, reply: repairReply([fresh]),
      reason: 'source inpaint:lama refused or unavailable for this layer' },
    { name: 'generative without image services', context: single,
      reply: repairReply([{ ...fresh, source: { generative: { prompt: `${PROSE} prompt`, refs: [] } } }]),
      reason: 'source generative refused or unavailable for this layer' },
    { name: 'unknown part', context: single, reply: repairReply([{ ...fresh, where: { part: 'missing_part' } }]),
      reason: 'unknown part missing_part' },
    { name: 'unknown pick in a query', context: single,
      reply: repairReply([fresh], { queries: [{ id: 'q_new', query: { kind: 'find', noun: `${PROSE} noun`, count: 'one', within: { pick: 9 } } }] }),
      reason: 'unknown pick 9' },
    { name: 'target mismatch', context: single, reply: { ...repairReply([fresh]), targetLayerId: 'later' },
      reason: 'targetLayerId does not match the requested repair target' },
    { name: 'empty repair', context: single, reply: repairReply([]),
      reason: 'repair must supply replacementLayers or reframe' },
    { name: 'repair outside repair mode', context: { ...single, mode: 'plan' }, reply: repairReply([fresh]),
      reason: 'repair is not allowed in this mode' },
    { name: 'duplicate replacement id', context: single,
      reply: repairReply([{ ...fresh, id: 'n1' }, { ...fresh, id: 'n1', where: { pick: 2 } }]),
      reason: 'duplicate replacement layer id' },
    { name: 'disallowed adjust op', context: { ...single, narrowAdjustSubset: true },
      reply: repairReply([{ id: 'paint', kind: 'adjust', where: { pick: 1 }, node: { type: 'clarity', params: { amount: 0.25, radius: 12 } } }]),
      reason: 'adjust op clarity is not allowed for this request' },
  ];

  it.each(cases)('names the structural cause of a $name rejection', ({ reply, context, paid, reason }) => {
    const reasons: string[] = [];
    expect(generalImageLayerProgramReplyAllowed(parseGeneralImageLayerProgramReply(reply)!, context, paid ?? false, value => reasons.push(value))).toBe(false);
    expect(reasons).toEqual([reason]);
    expect(reasons.join(' ')).not.toContain(PROSE);
  });

  it('keeps every admission boolean whether or not a rejection callback is given', () => {
    const admitted = [
      { reply: groupedReply, context: grouped },
      { reply: repairReply([fresh]), context: single },
      { reply: repairReply([{ ...fresh, source: { generative: { prompt: 'Rebuild.', refs: [] } } }]), context: single, paid: true },
    ];
    for (const { reply, context, paid } of [...admitted, ...cases]) {
      const parsed = parseGeneralImageLayerProgramReply(reply);
      expect(parsed).not.toBeNull();
      const silent = generalImageLayerProgramReplyAllowed(parsed!, context, paid ?? false);
      const reasons: string[] = [];
      expect(generalImageLayerProgramReplyAllowed(parsed!, context, paid ?? false, value => reasons.push(value))).toBe(silent);
      expect(silent).toBe(admitted.some(entry => entry.reply === reply));
      if (silent) expect(reasons).toEqual([]);
    }
  });

  it('requires a non-empty grouped repair summary and cannot reason in the wire schema', () => {
    for (const compact of [false, true]) {
      const schema = generalImageLayerProgramSchema(grouped, false, compact) as { anyOf?: unknown[]; properties?: Record<string, unknown> };
      const text = JSON.stringify(schema);
      const findings = JSON.parse(text, (_key, value) => value) as unknown;
      const branches: Record<string, unknown>[] = [];
      const visit = (node: unknown) => {
        if (Array.isArray(node)) { node.forEach(visit); return; }
        if (!node || typeof node !== 'object') return;
        const record = node as Record<string, unknown>;
        const kind = (record.properties as Record<string, { enum?: unknown[] }> | undefined)?.kind;
        if (kind?.enum?.includes('layer-program-repair-findings')) branches.push(record);
        Object.values(record).forEach(visit);
      };
      visit(findings);
      expect(branches).toHaveLength(1);
      const properties = branches[0]!.properties as Record<string, Record<string, unknown>>;
      expect(properties.summary).toMatchObject({ type: 'string', minLength: 1 });
      const items = (properties.decisions as { items: { anyOf: { properties: Record<string, Record<string, unknown>> }[] } }).items.anyOf;
      const cannotBranch = items.find(item => (item.properties.decision as { enum: string[] }).enum.includes('cannot'))!;
      expect(cannotBranch.properties.reason).toMatchObject({ type: 'string', minLength: 1 });
      expect(text.length).toBeLessThan(48 * 1024);
    }
  });

  it('names a duplicated findingId before the generic decisions fallback', () => {
    expect(describeLayerProgramReplyRejection({ ...groupedReply, decisions: [cannot, { ...cannot }] }))
      .toBe('decisions[1].findingId duplicated');
    expect(describeLayerProgramReplyRejection({ ...groupedReply, decisions: [{ ...cannot, extra: true }, fix] }))
      .toBe('decisions invalid');
  });
});

describe('replies the schema accepts but that name a degenerate result', () => {
  // A 2:1 photo: a 3000-wide upscale keeps its shape only at 1500 high.
  const wideScene: LayerProgramWireScene = { ...baseScene, native: { width: 2000, height: 1000 }, working: { width: 2000, height: 1000 } };
  const widePlan: GeneralImageLayerProgramContext = { ...planContext, scene: wideScene };
  const planWith = (fields: Record<string, unknown>) => ({
    kind: 'layer-program-plan', intent: [{ id: 'i1', say: 'Edit it.', layerId: 'reframe' }], queries: [], pre: [], reframe: null, post: [],
    summary: 'Edit it.', ...fields,
  });
  const adjustPlan = (layer: Record<string, unknown>) => planWith({ intent: [{ id: 'i1', say: 'Edit it.', layerId: 'a' }], pre: [{ id: 'a', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 } }, ...layer }] });
  const verdict = (reply: unknown, context: GeneralImageLayerProgramContext) => {
    const reasons: string[] = [];
    const admitted = generalImageLayerProgramReplyAllowed(reply as { kind: string }, context, true, reason => reasons.push(reason));
    return { admitted, reasons };
  };

  it('refuses an upscale that names one side, so a 2:1 photo is never stretched to 3000 wide at its old height', () => {
    // On main this reply was admitted and the runner made a 3000 x 2500 photo (the missing side from scale): a stretch.
    // Now it produces no photo: the planner is told the side that keeps the shape.
    expect(verdict(planWith({ reframe: { kind: 'upscale', scale: 2.5, width: 3000, height: 0 } }), widePlan)).toEqual({
      admitted: false, reasons: ['upscale sets width 3000 but height 0, which would stretch the photo; set height 1500 to keep its shape, or set both to 0'],
    });
    expect(verdict(planWith({ reframe: { kind: 'upscale', scale: 2.5, width: 0, height: 0 } }), widePlan)).toEqual({ admitted: true, reasons: [] });
    expect(verdict(planWith({ reframe: { kind: 'upscale', scale: 1.5, width: 3000, height: 1500 } }), widePlan)).toEqual({ admitted: true, reasons: [] });
  });

  it('says what to send for a one-sided frame, straighten and crop', () => {
    expect(verdict(planWith({ reframe: { kind: 'straighten', width: 0, height: 600, rotationDegrees: 2 } }), widePlan).reasons).toEqual([
      'straighten sets height 600 but width 0, which would stretch the photo; set width 1200 to keep its shape, or set both to 0',
    ]);
    expect(verdict(planWith({ reframe: { kind: 'frame', width: 900, height: 0, square: false, margin: 0.05, marginPixels: null, padding: 'auto' } }), widePlan).reasons).toEqual([
      'frame sets width 900 but height 0, which would stretch the photo; set height 450 to keep its shape, or set both to 0',
    ]);
    expect(verdict(planWith({ reframe: { ...studioFrame, height: 0 } }), widePlan).reasons).toEqual([
      'crop sets one of width and height but not the other; set both, or both to 0 to keep the size of the box',
    ]);
  });

  it('refuses levels whose black and white points meet, and a matte that subtracts itself', () => {
    expect(verdict(adjustPlan({ node: { type: 'levels', params: { blackPoint: 0.5, midtone: 1, whitePoint: 0.5 } } }), planContext).reasons).toEqual([
      'levels blackPoint must be below whitePoint; equal points leave no tonal range',
    ]);
    expect(verdict(adjustPlan({ node: { type: 'levels', params: { blackPoint: 0.1, midtone: 1, whitePoint: 0.9 } } }), planContext).admitted).toBe(true);
    expect(verdict(adjustPlan({ where: { minus: [{ pick: 1 }, { pick: 1 }] } }), planContext).reasons).toEqual([
      'matte minus subtracts a term from itself and selects nothing; subtract a different part',
    ]);
  });

  it('names the cause of a reply that parses to nothing usable', () => {
    const diffContext: GeneralImageLayerProgramContext = { ...planContext, mode: 'diff', currentProgram: {
      programId: 'p', sourceSha256: 'c'.repeat(64), steerEpoch: 0, intent: [{ id: 'i0', say: 'Brighten.', layerId: 'a' }], queries: [],
      pre: [{ id: 'a', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 } } }], reframe: null, post: [], attempts: [],
    }, steer: { direction: 'Also the spot.', steerEpoch: 1 } };
    const diffWith = (fields: Record<string, unknown>) => ({
      kind: 'layer-program-diff', intent: [], queries: [], removeLayerIds: [], upsertPre: [], reframe: null, keepReframe: true, upsertPost: [], summary: 'Edit.', ...fields,
    });
    const withQuery = (query: unknown) => diffWith({ queries: [{ id: 'q', query }] });
    expect(verdict(withQuery({ kind: 'sam-points', foreground: [], background: [], box: null, within: null, label: null }), diffContext).reasons).toEqual([
      'queries[0]: sam-points needs at least one foreground point or a box',
    ]);
    expect(verdict(withQuery({ kind: 'color-region', seed: [100, 100], near: { left: 2000, top: 2000, right: 8000, bottom: 8000 } }), diffContext).reasons).toEqual([
      'queries[0]: color-region seed must sit inside its near box',
    ]);
    expect(verdict(planWith({ reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto', expand: { left: 0, top: 0, right: 0, bottom: 0 } } }), planContext).reasons).toEqual([
      'reframe.expand adds no pixels; give at least one side a positive width, or drop the reframe',
    ]);
    expect(verdict(diffWith({ keepReframe: false, reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: 0.05, marginPixels: null, padding: 'auto', subject: { ring: { pick: 1 }, px: -8 } } }), diffContext).reasons).toEqual([
      'reframe.subject cannot use an inner ring (negative px); frame the part itself or an outward ring',
    ]);
    const perspectiveDiff = { ...diffContext, scene: { ...baseScene, perspective: true as const } };
    expect(verdict(diffWith({ keepReframe: false, reframe: { kind: 'perspective', width: 0, height: 0 } }), perspectiveDiff).reasons).toEqual([
      'perspective reframe runs alone here; remove the other layers and queries, or drop the perspective reframe',
    ]);
    const pointContext: GeneralImageLayerProgramContext = { ...planContext, mode: 'point', point: {
      queryId: 'stain', query: { kind: 'find', noun: 'stain', count: 'one' }, candidatePicks: [{ pick: 1, label: 'Locker', box: baseScene.parts[0]!.box }],
    } };
    expect(verdict({ kind: 'layer-program-point', queryId: 'stain', selectedPick: null, near: null, summary: 'None.' }, pointContext).reasons).toEqual([
      'point reply needs selectedPick or near; give the candidate pick, or a box around the part',
    ]);
  });

  it('admits an in-place upsert listed before the layer it sits over, and merges to the program the planner meant', () => {
    const fix: Layer = { id: 'fix', kind: 'patch', where: { pick: 3 }, source: { inpaint: 'lama' }, detail: 'none' };
    const glaze: Layer = { id: 'glaze', kind: 'patch', where: { pick: 1 }, over: 'fix', source: { fill: 'match-ring' }, detail: 'none' };
    const current: LayerProgram = { programId: 'p', sourceSha256: 'c'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'i0', say: 'Clean it.', layerId: 'fix' }], queries: [], pre: [fix, glaze], reframe: null, post: [], attempts: [] };
    const diffContext: GeneralImageLayerProgramContext = { ...planContext, mode: 'diff', currentProgram: current, steer: { direction: 'Softer.', steerEpoch: 1 } };
    const softer = (layer: Layer): Layer => ({ ...layer, detail: 'match-grain' } as Layer);
    const reply = { kind: 'layer-program-diff', intent: [], queries: [], removeLayerIds: [], upsertPre: [softer(glaze), softer(fix)],
      reframe: null, keepReframe: true, upsertPost: [], summary: 'Softer.' };
    expect(verdict(reply, diffContext)).toEqual({ admitted: true, reasons: [] });
    // Upserts replace their layer in place, so the merged order is the current one: fix, then glaze over it.
    const parsed = parseGeneralImageLayerProgramReply(reply);
    if (parsed?.kind !== 'layer-program-diff') throw new Error('diff did not parse');
    expect(applyLayerProgramDiff(current, parsed, 1).pre).toEqual([softer(fix), softer(glaze)]);
    // A glaze over a layer the diff removes still has nothing to sit on.
    expect(verdict({ ...reply, removeLayerIds: ['fix'], upsertPre: [softer(glaze)] }, diffContext).reasons).toEqual([
      'layer.over must reference a layer that survives the diff',
    ]);
  });
});

describe('layerProgramContract.schemaAgreement', () => {
  // Every source and query variant a turn's schema offers must be something the parser admits: a reply that obeys the
  // schema and then fails admission wastes the turn. Instances are built from the generated schema itself, so a variant
  // added later is covered without editing this file.

  type Schema = Record<string, unknown>;

  const scene: LayerProgramWireScene = {
    native: { width: 1000, height: 800 },
    working: { width: 1000, height: 800 },
    backdrop: 'plain',
    subject: { x: 150, y: 100, width: 500, height: 600 },
    tilt: 0.8,
    corners: ['bottom-right'],
    logoReference: true,
    toneReference: true,
    upscale: true,
    markRemoval: true,
    localSkills: 'qualified',
    localSkillSegmentation: true,
    inpaintDonorAvailable: true,
    inpaintLamaAvailable: true,
    generativeEditAvailable: true,
    parts: [{ pick: 1, id: 'subject', kind: 'product', label: 'Locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true }],
  };
  const familyLayers: Readonly<Record<string, Layer>> = {
    removal: { id: 'fix', kind: 'patch', where: { part: 'stain' }, source: { inpaint: 'lama' }, detail: 'none' },
    tone: { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } },
    mark: { id: 'logo', kind: 'patch', where: { pick: 1 }, source: { asset: 'logo', fit: 'contain' }, detail: 'none' },
    background: { id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none' },
    unscoped: { id: 'gen', kind: 'patch', where: { pick: 1 }, source: { generative: { prompt: 'Clean the corner.', refs: [] } }, detail: 'none' },
  };
  const program: LayerProgram = {
    programId: 'lp-agree', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'i1', say: 'Remove the stain.', layerId: 'fix' }],
    queries: [{ id: 'stain', query: { kind: 'find', noun: 'stain', count: 'one' } }],
    pre: Object.values(familyLayers), reframe: null, post: [], attempts: [],
  };
  const geometryProgram: LayerProgram = { ...program, reframe: { kind: 'crop', box: { left: 1000, top: 500, right: 7000, bottom: 9500 }, width: 0, height: 0, margin: 0.05, padding: 'auto' } };
  const doubt = (layerId: string) => ({ layerId, primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Missed.' } as const);
  const repairBase = { triedRungs: [], frozenLayerIds: [], replayLayerIds: [] };
  const repair = (targetLayerId: string, currentProgram = program): GeneralImageLayerProgramContext => ({
    mode: 'repair', scene, refusedRungs: [], currentProgram, repair: { ...repairBase, targetLayerId, doubt: doubt(targetLayerId) },
  });
  const contexts: Readonly<Record<string, GeneralImageLayerProgramContext>> = {
    plan: { mode: 'plan', scene, refusedRungs: [] },
    'plan-narrow': { mode: 'plan', scene, refusedRungs: [], narrowAdjustSubset: true },
    'plan-starting': { mode: 'plan', scene, refusedRungs: [], startingProgram: program },
    diff: { mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Also the spot.', steerEpoch: 1 } },
    ...Object.fromEntries(Object.values(familyLayers).map(layer => [`repair:${layer.id}`, repair(layer.id)])),
    'repair:geometry': repair('reframe', geometryProgram),
    'repair-findings': { ...repair('tone'), repair: { ...repair('tone').repair!, openFindings: [
      { findingId: 'f-tone', targetLayerId: 'tone', doubt: doubt('tone') },
      { findingId: 'f-fix', targetLayerId: 'fix', doubt: doubt('fix') },
    ] } },
  };

  const RECT = { left: 2000, top: 2000, right: 8000, bottom: 8000 };
  const MAX_ALTERNATIVES = 64;

  /** Values that satisfy `schema`: a base value first, then one-factor-at-a-time variations of each property and branch. */
  function instances(schema: unknown, defs: Schema): unknown[] {
    if (!isRecord(schema)) return [];
    if (typeof schema.$ref === 'string') return instances(defs[schema.$ref.replace('#/$defs/', '')], defs);
    if (Array.isArray(schema.anyOf)) {
      // Non-null branches first, so a nullable field's base value is present rather than null.
      const branches = [...schema.anyOf].sort((a, b) => Number(isRecord(a) && a.type === 'null') - Number(isRecord(b) && b.type === 'null'));
      return branches.flatMap(branch => instances(branch, defs));
    }
    if (Array.isArray(schema.enum)) return [...schema.enum];
    if (Array.isArray(schema.type)) {
      return [...schema.type].sort((a, b) => Number(a === 'null') - Number(b === 'null')).flatMap(type => instances({ ...schema, type }, defs));
    }
    switch (schema.type) {
      case 'null': return [null];
      case 'boolean': return [true, false];
      case 'integer':
      case 'number': {
        const min = typeof schema.minimum === 'number' ? schema.minimum : 0;
        const max = typeof schema.maximum === 'number' ? schema.maximum : min + 2;
        const mid = (min + max) / 2;
        return [schema.type === 'integer' ? Math.round(mid) : mid];
      }
      case 'string': return ['p1'.padEnd(typeof schema.minLength === 'number' ? schema.minLength : 2, 'x')];
      case 'array': {
        const items = instances(schema.items, defs);
        const max = typeof schema.maxItems === 'number' ? schema.maxItems : 1;
        const length = Math.min(max, Math.max(typeof schema.minItems === 'number' ? schema.minItems : 0, 1));
        return items.length === 0 || max === 0 ? [[]] : [Array.from({ length }, () => items[0])];
      }
      case 'object': {
        const properties = isRecord(schema.properties) ? schema.properties : {};
        const names = Object.keys(properties);
        const rect = ['left', 'top', 'right', 'bottom'] as const;
        if (rect.every(name => names.includes(name))) {
          // A box: a well-ordered one, beside whatever else the object carries.
          const rest = names.filter(name => !(rect as readonly string[]).includes(name));
          if (rest.length === 0) return [RECT];
          return instances({ ...schema, properties: Object.fromEntries(rest.map(name => [name, properties[name]])), required: (Array.isArray(schema.required) ? schema.required as string[] : []).filter(name => rest.includes(name)) }, defs)
            .map(value => ({ ...RECT, ...(value as Schema) }));
        }
        const options = Object.fromEntries(names.map(name => [name, instances(properties[name], defs).slice(0, MAX_ALTERNATIVES)]));
        const base = Object.fromEntries(names.filter(name => options[name]!.length > 0).map(name => [name, options[name]![0]]));
        const required = Array.isArray(schema.required) ? schema.required as string[] : [];
        const out: unknown[] = [base, Object.fromEntries(Object.entries(base).filter(([name]) => required.includes(name)))];
        for (const name of names) for (const option of options[name]!.slice(1)) out.push({ ...base, [name]: option });
        return out;
      }
      default: return [];
    }
  }

  /** Every `source` and `query` sub-schema reachable from the turn schema, with `$ref`s resolved. */
  function collect(schema: unknown, defs: Schema, key: 'source' | 'query', out: Set<unknown>, seen = new Set<unknown>()): Set<unknown> {
    if (!isRecord(schema) && !Array.isArray(schema)) return out;
    if (seen.has(schema)) return out;
    seen.add(schema);
    if (isRecord(schema)) {
      if (typeof schema.$ref === 'string') collect(defs[schema.$ref.replace('#/$defs/', '')], defs, key, out, seen);
      if (isRecord(schema.properties) && schema.properties[key] !== undefined) out.add(schema.properties[key]);
    }
    for (const child of Object.values(schema)) collect(child, defs, key, out, seen);
    return out;
  }

  function programWith(source: unknown, query: unknown): unknown {
    return {
      programId: 'lp-agree', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'i1', say: 'Edit it.', layerId: 'p' }],
      queries: query === undefined ? [] : [{ id: 'q', query }],
      pre: source === undefined ? [] : [{ id: 'p', kind: 'patch', where: { pick: 1 }, source, detail: 'none' }],
      reframe: null, post: [], attempts: [],
    };
  }

  function disagreements(): { checked: Record<string, number>; refused: string[] } {
    const checked: Record<string, number> = {};
    const refused = new Set<string>();
    for (const [name, context] of Object.entries(contexts)) {
      for (const compact of [true, false]) {
        const schema = generalImageLayerProgramSchema(context, true, compact);
        const defs = isRecord(schema.$defs) ? schema.$defs : {};
        for (const key of ['source', 'query'] as const) {
          for (const sub of collect(schema, defs, key, new Set())) {
            for (const value of instances(sub, defs)) {
              if (value === null) continue; // a nullable wrapper's null branch, not a variant
              checked[key] = (checked[key] ?? 0) + 1;
              const parsed = parseLayerProgram(key === 'source' ? programWith(value, undefined) : programWith(undefined, value));
              if (!parsed) refused.add(`${name}${compact ? '' : ' strict'} ${key} ${JSON.stringify(value)}`);
            }
          }
        }
      }
    }
    return { checked, refused: [...refused].sort() };
  }

  describe('LayerProgram schema and parser agreement', () => {
    it('admits every source and query variant the generated schema offers, in every mode', () => {
      const { checked, refused } = disagreements();
      console.info(`[schema-agreement] checked=${JSON.stringify(checked)} refused=${refused.length}`);
      expect(checked.source).toBeGreaterThan(100);
      expect(checked.query).toBeGreaterThan(50);
      expect(refused).toEqual([]);
    });

    it('offers capability-mask in no mode, and still parses it in a saved program', () => {
      for (const [name, context] of Object.entries(contexts)) {
        for (const compact of [true, false]) {
          expect(JSON.stringify(generalImageLayerProgramSchema(context, true, compact)), name).not.toContain('capability-mask');
        }
      }
      const saved = parseLayerProgram(programWith(undefined, { kind: 'capability-mask', capabilityId: 'plain-backdrop' }));
      expect(saved?.queries[0]?.query).toEqual({ kind: 'capability-mask', capabilityId: 'plain-backdrop' });
    });
  });

  /** The schema with every `$ref` replaced by its definition and `$defs` dropped; a lone nested `anyOf` joins its parent's. */
  function inlineRefs(schema: unknown, defs: Schema): unknown {
    if (Array.isArray(schema)) return schema.map(child => inlineRefs(child, defs));
    if (!isRecord(schema)) return schema;
    if (typeof schema.$ref === 'string') return inlineRefs(defs[schema.$ref.replace('#/$defs/', '')], defs);
    const out: Schema = {};
    for (const key of Object.keys(schema).sort()) {
      if (key === '$defs') continue;
      out[key] = key === 'enum' || key === 'const' ? schema[key] : inlineRefs(schema[key], defs);
    }
    if (Array.isArray(out.anyOf)) {
      out.anyOf = out.anyOf.flatMap(branch => isRecord(branch) && Object.keys(branch).length === 1 && Array.isArray(branch.anyOf) ? branch.anyOf : [branch]);
    }
    return out;
  }

  const equivalenceContexts: Readonly<Record<string, GeneralImageLayerProgramContext>> = {
    ...contexts,
    point: { mode: 'point', scene, refusedRungs: [], point: {
      queryId: 'stain', query: { kind: 'find', noun: 'stain', count: 'one' },
      candidatePicks: [{ pick: 1, label: 'Locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 } }],
    } },
    review: { mode: 'review', scene, refusedRungs: [], review: { instructions: 'Review the patch.', allowedLayerIds: ['fix'] } },
  };

  /** sha256 of each turn's fully inlined schema (key-sorted), by context, image services and strictness. */
  function inlinedSchemaHashes(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [name, context] of Object.entries(equivalenceContexts)) {
      for (const imageServices of [true, false]) {
        for (const compact of [true, false]) {
          // ag-partialdecline: the plan's optional `declined` list is pinned in layerProgramDeclined.test.ts; without it every
          // turn's schema is the one these hashes were captured from.
          const schema = withoutDeclined(generalImageLayerProgramSchema(context, imageServices, compact)) as Schema;
          const inlined = JSON.stringify(inlineRefs(schema, isRecord(schema.$defs) ? schema.$defs : {}));
          out[`${name}${imageServices ? '' : ' no-image'}${compact ? '' : ' strict'}`] = createHash('sha256').update(inlined).digest('hex').slice(0, 16);
        }
      }
    }
    return out;
  }

  /** The schema with the plan's `declined` and `coverage` properties (and their strict `required` entries) taken out. */
  function withoutDeclined(schema: unknown): unknown {
    if (Array.isArray(schema)) return schema.map(withoutDeclined);
    if (!isRecord(schema)) return schema;
    const out: Schema = {};
    for (const [key, value] of Object.entries(schema)) out[key] = key === 'enum' || key === 'const' ? value : withoutDeclined(value);
    if (isRecord(out.properties) && 'declined' in out.properties) {
      out.properties = Object.fromEntries(Object.entries(out.properties).filter(([name]) => name !== 'declined' && name !== 'coverage'));
      if (Array.isArray(out.required)) out.required = out.required.filter(name => name !== 'declined' && name !== 'coverage');
    }
    return out;
  }

  const occurrences = (text: string, needle: string) => text.split(needle).length - 1;

  describe('LayerProgram shared schema definitions', () => {
    it('names part refs, rects and colours once under $defs on a plan turn', () => {
      for (const name of ['plan', 'plan-narrow', 'plan-starting'] as const) {
        for (const compact of [true, false]) {
          const schema = generalImageLayerProgramSchema(contexts[name]!, true, compact);
          const defs = isRecord(schema.$defs) ? schema.$defs : {};
          const wire = JSON.stringify(schema);
          for (const shared of ['ref', 'rect', 'rgb']) {
            expect(defs[shared], `${name} ${shared}`).toBeDefined();
            const definition = JSON.stringify(defs[shared]);
            // remove-mark's box params happen to spell a rect; they are an op's parameters, not a shared leaf.
            expect(occurrences(wire, definition) - occurrences(wire, `"params":${definition}`), `${name} ${shared}`).toBe(1);
            expect(occurrences(wire, `"#/$defs/${shared}"`), `${name} ${shared} refs`).toBeGreaterThan(1);
          }
          // PART_REF_SCHEMA's two variants appear only inside $defs.ref.
          expect(occurrences(wire, '"required":["pick"]'), name).toBe(1);
          expect(occurrences(wire, '"required":["part"]'), name).toBe(1);
          // A plan turn offers no point query, so it defines no point.
          expect(defs.point, name).toBeUndefined();
        }
      }
    });

    it('shares each leaf a sharing turn uses twice or more, and writes a once-used leaf inline', () => {
      const leaves: Record<string, Schema> = {
        ref: { anyOf: [
          { type: 'object', additionalProperties: false, required: ['pick'], properties: { pick: { type: 'integer', minimum: 1, maximum: 32 } } },
          { type: 'object', additionalProperties: false, required: ['part'], properties: { part: { type: 'string' } } },
        ] },
        rgb: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'integer', minimum: 0, maximum: 255 } },
        point: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'integer', minimum: 0, maximum: 10000 } },
      };
      const shared: Record<string, string[]> = {};
      for (const [name, context] of Object.entries(equivalenceContexts)) {
        for (const compact of [true, false]) {
          const schema = generalImageLayerProgramSchema(context, true, compact);
          const wire = JSON.stringify(schema);
          if (!isRecord(schema.$defs)) {
            expect(wire, name).not.toContain('$defs');
            continue;
          }
          if (compact) shared[name] = Object.keys(schema.$defs);
          for (const [leaf, definition] of Object.entries(leaves)) {
            const refs = occurrences(wire, `"#/$defs/${leaf}"`);
            const inline = occurrences(wire, JSON.stringify(definition));
            if (schema.$defs[leaf] !== undefined) {
              expect(schema.$defs[leaf], `${name} ${leaf}`).toEqual(definition);
              expect([refs > 1, inline], `${name} ${leaf}`).toEqual([true, 1]);
            } else {
              expect([refs, inline <= 1], `${name} ${leaf}`).toEqual([0, true]);
            }
          }
        }
      }
      console.info(`[shared-leaves] ${JSON.stringify(shared)}`);
      expect(shared.plan).toEqual(['matte', 'layer', 'ref', 'rect', 'rgb']);
      expect(shared.diff).toEqual(['matte', 'layer', 'ref', 'rect', 'point', 'rgb']);
    });

    it('gives the shared definitions the strict treatment matte and layer get', () => {
      const unrequired: string[] = [];
      const walk = (node: unknown, path: string): void => {
        if (Array.isArray(node)) { node.forEach((child, index) => walk(child, `${path}[${index}]`)); return; }
        if (!isRecord(node)) return;
        if (isRecord(node.properties)) {
          const required = Array.isArray(node.required) ? node.required : [];
          if (Object.keys(node.properties).some(name => !required.includes(name))) unrequired.push(path);
        }
        for (const [key, child] of Object.entries(node)) if (key !== 'enum' && key !== 'const') walk(child, `${path}.${key}`);
      };
      let definitionsChecked = 0;
      for (const [name, context] of Object.entries(contexts)) {
        const compact = generalImageLayerProgramSchema(context, true, true);
        const strict = generalImageLayerProgramSchema(context, true, false);
        const compactDefs = isRecord(compact.$defs) ? compact.$defs : {};
        const strictDefs = isRecord(strict.$defs) ? strict.$defs : {};
        expect(Object.keys(strictDefs), name).toEqual(Object.keys(compactDefs));
        // The strict layer also names each adjust op's parameters, so it is checked by the walk below, not against compact.
        for (const shared of ['matte', 'ref', 'rect', 'point', 'rgb']) {
          if (compactDefs[shared] === undefined) continue;
          definitionsChecked += 1;
          expect(strictDefs[shared], `${name} ${shared}`).toEqual(requireEveryProperty(compactDefs[shared]));
        }
        walk(strict, name);
      }
      console.info(`[shared-defs] strict definitions checked=${definitionsChecked}`);
      expect(definitionsChecked).toBeGreaterThan(Object.keys(contexts).length * 3);
      expect(unrequired).toEqual([]);
    });

    it('accepts exactly the values the fully inlined schema accepted before the definitions were shared', () => {
      const hashes = inlinedSchemaHashes();
      console.info(`[inlined-schema] ${JSON.stringify(hashes)}`);
      expect(hashes).toEqual(INLINED_SCHEMA_SHA256);
    });
  });

  // Captured on main 869f02fbc (before plan turns shared ref, rect and rgb): each turn's schema with every $ref resolved,
  // so sharing a definition leaves these unchanged and only a change to what a turn accepts moves one.
  // tl10-offertrim (2026-12-08): `blend` left every patch layer schema; plan, plan-narrow, plan-starting, diff, tone,
  // unscoped and grouped repairs, point and review are otherwise identical to main 5d4a2a42d. Removal, mark and
  // background repairs offer the five tone adjust ops; the reframe repair also drops fill and inpaint.
  // tl11-personselgate (2026-12-08): this scene has no person's mark, so plan, plan-narrow, plan-starting, tone and shadow
  // (background) repairs leave out the person-selection query; every other turn is identical to main 88a6443f5.
  // ag-mirrorplan (2026-12-11): plan, diff and the reframe repair offer mirror and keepReadable on a frame reframe.
  // cx-mb-textoverlay (2026-12-18): plan, diff and the repairs that offer mark-stroke also offer the overlay-strokes query.
  const INLINED_SCHEMA_SHA256: Record<string, string> = {
    'plan': '94c366721794d950', 'plan strict': 'a89481eed06082bc', 'plan no-image': '0928d1fb70996003', 'plan no-image strict': '6212b8287bc5163b',
    'plan-narrow': '66609cf585e7ea74', 'plan-narrow strict': '91303bd837f0fb66', 'plan-narrow no-image': 'e77eb59b3225b15c', 'plan-narrow no-image strict': '0055defcf5466900',
    'plan-starting': '6bc3aa01d1dc441d', 'plan-starting strict': 'd4a6db7e6412e2e7', 'plan-starting no-image': '116559a6a09ca524', 'plan-starting no-image strict': 'df81b665c0aa6309',
    'diff': 'b3917793fa13b836', 'diff strict': 'a46aab60973e418b', 'diff no-image': '973789e0ccbb55cb', 'diff no-image strict': 'f4d32ff968dae6e8',
    'repair:fix': 'b2dd363944e70ab4', 'repair:fix strict': 'f935ddfa4a6efad2', 'repair:fix no-image': 'bc3943e65123e9a7', 'repair:fix no-image strict': '4bdc50eccd23976b',
    'repair:tone': '01957c95ee526048', 'repair:tone strict': '46a0927fdee57820', 'repair:tone no-image': 'f82261ec7fa37af6', 'repair:tone no-image strict': '0b782b539a72dd40',
    'repair:logo': 'c4be355e98ec3f5f', 'repair:logo strict': '9bf4a0683595271a', 'repair:logo no-image': '1fa40178502f91b5', 'repair:logo no-image strict': 'd5258c251f2aa76e',
    'repair:shadow': '9867839fd3a60f1e', 'repair:shadow strict': 'fec2236b2336ed6e', 'repair:shadow no-image': 'd13e9418c195e58b', 'repair:shadow no-image strict': '6c0c742a00d99e4e',
    'repair:gen': '2b0600dd3d7eb6ff', 'repair:gen strict': 'fad3cd3e856288f8', 'repair:gen no-image': '079ab620f8e2688c', 'repair:gen no-image strict': 'b0e3418b27e82c2f',
    'repair:geometry': '20d8aab3f6eb82d9', 'repair:geometry strict': '283956abeea088b3', 'repair:geometry no-image': '1677340f11f0ec65', 'repair:geometry no-image strict': '57284913c5cd983d',
    'repair-findings': '50745fd4fb07a0be', 'repair-findings strict': '5fecde9c5b401bb7', 'repair-findings no-image': 'dd36df5a3d371be7', 'repair-findings no-image strict': 'e5aff6c456b30dd5',
    'point': '33e85c97a27803fe', 'point strict': '33e85c97a27803fe', 'point no-image': '33e85c97a27803fe', 'point no-image strict': '33e85c97a27803fe',
    'review': '3b40b5c6ab0eb93c', 'review strict': 'dbb67f0d30cbb958', 'review no-image': '3b40b5c6ab0eb93c', 'review no-image strict': 'dbb67f0d30cbb958',
  };

  // ── Reframes, adjust nodes, mattes, queries and the point turn, at their bounds and degenerate values ──────────────
  // A reply the schema accepts must either be admitted to a sensible program or refused with a reason sentence the
  // planner can act on. Two failure kinds are reported: the turn refuses with no reason (or only "<field> invalid"),
  // and the turn admits a reply that normalises to a degenerate result (a zero dimension, a zero-width range, an empty
  // selection). Every generated reply is first checked against the turn's own schema, so the list is never the
  // generator's mistake.

  /** Values for `schema` at its middle, its bounds and its degenerate values (zero, equal pairs, empty arrays, null). */
  function boundedInstances(schema: unknown, defs: Schema): unknown[] {
    if (!isRecord(schema)) return [];
    if (typeof schema.$ref === 'string') return boundedInstances(defs[schema.$ref.replace('#/$defs/', '')], defs);
    if (Array.isArray(schema.anyOf)) {
      const branches = [...schema.anyOf].sort((a, b) => Number(isRecord(a) && a.type === 'null') - Number(isRecord(b) && b.type === 'null'));
      return branches.flatMap(branch => boundedInstances(branch, defs));
    }
    if (Array.isArray(schema.enum)) return [...schema.enum];
    switch (schema.type) {
      case 'null': return [null];
      case 'boolean': return [true, false];
      case 'integer':
      case 'number': {
        const min = typeof schema.minimum === 'number' ? schema.minimum : 0;
        const max = typeof schema.maximum === 'number' ? schema.maximum : min + 2;
        const mid = schema.type === 'integer' ? Math.round((min + max) / 2) : (min + max) / 2;
        return [...new Set([mid, min, max, ...(min <= 0 && max >= 0 ? [0] : [])])];
      }
      case 'string': return ['p1'.padEnd(typeof schema.minLength === 'number' ? schema.minLength : 2, 'x')];
      case 'array': {
        const items = boundedInstances(schema.items, defs).filter(item => item !== null).slice(0, MAX_ALTERNATIVES);
        const max = typeof schema.maxItems === 'number' ? schema.maxItems : 1;
        const minItems = typeof schema.minItems === 'number' ? schema.minItems : 0;
        if (items.length === 0 || max === 0) return [[]];
        const length = Math.min(max, Math.max(minItems, 1));
        // Each alternative in the first slot (the rest repeat the first), then the empty array where it is allowed.
        return [...items.map(item => [item, ...Array.from({ length: length - 1 }, () => items[0])]), ...(minItems === 0 ? [[]] : [])];
      }
      case 'object': {
        const properties = isRecord(schema.properties) ? schema.properties : {};
        const names = Object.keys(properties);
        // A box stays well-ordered, as above: its order is a rule no JSON schema bound can state (follow-up, not this list).
        if (['left', 'top', 'right', 'bottom'].every(name => names.includes(name)) && names.length === 4 && !isExpansion(schema)) return [RECT];
        const options = Object.fromEntries(names.map(name => [name, boundedInstances(properties[name], defs).slice(0, MAX_ALTERNATIVES)]));
        const present = names.filter(name => options[name]!.length > 0);
        const base = Object.fromEntries(present.map(name => [name, options[name]![0]]));
        const required = Array.isArray(schema.required) ? schema.required as string[] : [];
        const out: unknown[] = [base, Object.fromEntries(Object.entries(base).filter(([name]) => required.includes(name)))];
        for (const name of present) for (const option of options[name]!.slice(1)) out.push({ ...base, [name]: option });
        // Every property at its most degenerate value at once: null, the empty array, the minimum.
        out.push(Object.fromEntries(present.map(name => [name, degenerateValue(options[name]!)])));
        // Equal pairs: two bounded numbers whose ranges meet, both at the lowest shared value.
        const ranges = present.flatMap(name => {
          const leaf = resolve(properties[name], defs);
          return isRecord(leaf) && (leaf.type === 'number' || leaf.type === 'integer') && typeof leaf.minimum === 'number' && typeof leaf.maximum === 'number'
            ? [{ name, min: leaf.minimum, max: leaf.maximum }] : [];
        });
        for (let i = 0; i < ranges.length; i++) {
          for (let j = i + 1; j < ranges.length; j++) {
            const value = Math.max(ranges[i]!.min, ranges[j]!.min);
            if (value <= Math.min(ranges[i]!.max, ranges[j]!.max)) out.push({ ...base, [ranges[i]!.name]: value, [ranges[j]!.name]: value });
          }
        }
        return out;
      }
      default: return [];
    }
  }

  /** A frame expansion's four sides are pixel counts, not a box: their bounds and their all-zero value are checked. */
  const isExpansion = (schema: Schema): boolean => isRecord(schema.properties) && isRecord(schema.properties.left) && schema.properties.left.maximum !== 10000;

  function resolve(schema: unknown, defs: Schema): unknown {
    return isRecord(schema) && typeof schema.$ref === 'string' ? resolve(defs[schema.$ref.replace('#/$defs/', '')], defs) : schema;
  }

  function degenerateValue(options: readonly unknown[]): unknown {
    if (options.includes(null)) return null;
    const empty = options.find(option => Array.isArray(option) && option.length === 0);
    if (empty) return empty;
    const numbers = options.filter((option): option is number => typeof option === 'number');
    return numbers.length > 0 ? Math.min(...numbers) : options[0];
  }

  /** The compact adjust node leaves its parameters open; the planner is told them by the rule table, so expand them. */
  function adjustNodeSchemas(node: unknown, defs: Schema): unknown[] {
    const resolved = resolve(node, defs);
    if (!isRecord(resolved)) return [];
    if (Array.isArray(resolved.anyOf)) return resolved.anyOf;
    const properties = isRecord(resolved.properties) ? resolved.properties : {};
    const ops = isRecord(properties.type) && Array.isArray(properties.type.enum) ? properties.type.enum as LayerProgramAdjustOp[] : [];
    return ops.map(op => ({
      type: 'object', additionalProperties: false, required: ['type', 'params'],
      properties: {
        type: { type: 'string', enum: [op] },
        params: { type: 'object', additionalProperties: false, required: [], properties: Object.fromEntries(Object.entries(LAYER_PROGRAM_ADJUST_PARAM_RULES[op])
          .map(([name, rule]) => [name, rule.kind === 'choice' ? { type: 'string', enum: [...rule.values] } : { type: rule.kind, minimum: rule.min, maximum: rule.max }])) },
        opacity: properties.opacity,
      },
    }));
  }

  type AgreementKey = 'reframe' | 'node' | 'where' | 'query' | 'point' | 'order';

  function collectKey(schema: unknown, defs: Schema, key: string): unknown[] {
    return [...collect(schema, defs, key as 'source', new Set())];
  }

  // Every pick and part the generator can name is on the scene, so an unknown reference never hides a disagreement.
  const agreementScene: LayerProgramWireScene = { ...scene, perspective: true, parts: [
    ...scene.parts,
    { pick: 17, id: 'p1', kind: 'product', label: 'Door', box: RECT, reliable: true },
    { pick: 32, id: 'p32', kind: 'product', label: 'Handle', box: RECT, reliable: true },
  ] };
  // A program whose second layer sits over its first: a diff that rewrites both in place, in either order, merges to it.
  const stackedProgram: LayerProgram = { ...program, intent: [{ id: 'i1', say: 'Clean the door.', layerId: 'fix' }], pre: [
    familyLayers.removal!,
    { id: 'glaze', kind: 'patch', where: { part: 'subject' }, over: 'fix', source: { fill: 'match-ring' }, detail: 'none' },
  ] };
  const agreementContexts: Readonly<Record<string, GeneralImageLayerProgramContext>> = {
    plan: { mode: 'plan', scene: agreementScene, refusedRungs: [] },
    'plan-narrow': { mode: 'plan', scene: agreementScene, refusedRungs: [], narrowAdjustSubset: true },
    diff: { mode: 'diff', scene: agreementScene, refusedRungs: [], currentProgram: program, steer: { direction: 'Also the spot.', steerEpoch: 1 } },
    'diff-stacked': { mode: 'diff', scene: agreementScene, refusedRungs: [], currentProgram: stackedProgram, steer: { direction: 'Softer.', steerEpoch: 1 } },
    'repair:tone': { ...repair('tone'), scene: agreementScene },
    point: equivalenceContexts.point!,
  };

  const adjustLayer = (patch: Record<string, unknown>) => ({ id: 'a', kind: 'adjust', where: { part: 'subject' }, node: { type: 'exposure', params: { exposure: 0.2 } }, ...patch });

  /** A whole reply for `context` that carries one generated value in the slot `key` names. */
  function replyWith(context: GeneralImageLayerProgramContext, key: AgreementKey, value: unknown): unknown {
    if (key === 'point') return value;
    if (key === 'order') {
      return { kind: 'layer-program-diff', intent: [], queries: [], removeLayerIds: [], upsertPre: value, reframe: null, keepReframe: true, upsertPost: [], summary: 'Softer.' };
    }
    const layers = key === 'node' ? [adjustLayer({ node: value })] : key === 'where' ? [adjustLayer({ where: value })] : key === 'query' ? [adjustLayer({ where: { part: 'q' } })] : [];
    const queries = key === 'query' ? [{ id: 'q', query: value }] : [];
    const reframe = key === 'reframe' ? value : null;
    const layerId = layers[0]?.id ?? 'reframe';
    const summary = 'Edit it.';
    if (context.mode === 'repair') {
      return { kind: 'layer-program-repair', targetLayerId: context.repair!.targetLayerId, queries, replacementLayers: layers.map(layer => ({ ...layer, id: 'tone' })), reframe, summary };
    }
    const intent = [{ id: 'i1', say: 'Edit it.', layerId }];
    if (context.mode === 'diff') {
      return { kind: 'layer-program-diff', intent, queries, removeLayerIds: [], upsertPre: layers, reframe, keepReframe: false, upsertPost: [], summary };
    }
    return { kind: 'layer-program-plan', intent, queries, pre: layers, reframe, post: [], summary };
  }

  /** Each layer of `base` rewritten in place (a softer detail), listed in every order: all merge to the same stack. */
  function inPlaceOrders(base: LayerProgram): unknown[] {
    const rewritten = base.pre.map(layer => layer.kind === 'patch' ? { protect: null, over: null, ...layer, detail: 'match-grain' } : layer);
    return [rewritten, [...rewritten].reverse()];
  }

  /** The degenerate result an admitted reply normalises to, or null when it is sensible. */
  function degenerateResult(reply: GeneralImageLayerProgramReply): string | null {
    const reframe = 'reframe' in reply ? reply.reframe : null;
    if (reframe && 'width' in reframe && !(reframe.kind === 'frame' && reframe.expand) && (reframe.width === 0) !== (reframe.height === 0)) {
      return `${reframe.kind} with one zero side`;
    }
    const layers = reply.kind === 'layer-program-plan' ? [...reply.pre, ...reply.post]
      : reply.kind === 'layer-program-diff' ? [...reply.upsertPre, ...reply.upsertPost]
        : reply.kind === 'layer-program-repair' ? reply.replacementLayers : [];
    for (const layer of layers) {
      if (layer.kind === 'adjust' && layer.node.type === 'levels') {
        const value = (layer.node.params.levels as { value: { lowInput: number; highInput: number } }).value;
        if (value.lowInput >= value.highInput) return 'levels with no range between black and white points';
      }
      const empty = (matte: MatteExpr): boolean => 'minus' in matte && JSON.stringify(matte.minus[0]) === JSON.stringify(matte.minus[1]);
      if (empty(layer.where)) return 'matte that subtracts itself';
    }
    const queries = 'queries' in reply ? reply.queries : [];
    for (const { query } of queries) if (query.kind === 'sam-points' && query.foreground.length === 0 && !query.box) return 'sam-points with nothing to grow from';
    return null;
  }

  /** A reason the planner cannot act on: none, or only a field name with "invalid". */
  const bareReason = (reason: string | undefined): boolean => reason === undefined || /^\S+ invalid( object)?$/.test(reason);

  interface ExtendedAgreement {
    checked: Record<string, number>;
    reasoned: Record<string, number>;
    found: string[];
    /** sha256 over every sensible parsed reply (in generation order), and over each sensible reply's admission verdict. */
    parsedDigest: string;
    verdictDigest: string;
    sensible: number;
  }

  function extendedDisagreements(): ExtendedAgreement {
    const checked: Record<string, number> = {};
    const reasoned: Record<string, number> = {};
    const found = new Set<string>();
    const parsedHash = createHash('sha256');
    const verdictHash = createHash('sha256');
    let sensible = 0;
    const ajv = new Ajv();
    for (const [name, context] of Object.entries(agreementContexts)) {
      for (const compact of [true, false]) {
        const schema = generalImageLayerProgramSchema(context, true, compact);
        const defs = isRecord(schema.$defs) ? schema.$defs : {};
        const validate = ajv.compile(schema);
        const seen = new Set<string>();
        const subs: [AgreementKey, unknown][] = context.mode === 'point'
          ? [['point', (schema.properties as Schema).proposal]]
          : name === 'diff-stacked'
            ? [['order', { enum: inPlaceOrders(stackedProgram) }]]
            : [
            ...collectKey(schema, defs, 'reframe').map(sub => ['reframe', sub] as [AgreementKey, unknown]),
            ...collectKey(schema, defs, 'node').flatMap(sub => adjustNodeSchemas(sub, defs).map(node => ['node', node] as [AgreementKey, unknown])),
            ...collectKey(schema, defs, 'where').map(sub => ['where', sub] as [AgreementKey, unknown]),
            ...collectKey(schema, defs, 'query').map(sub => ['query', sub] as [AgreementKey, unknown]),
          ];
        for (const [key, sub] of subs) {
          for (const value of boundedInstances(sub, defs)) {
            if (value === null) continue;
            const built = replyWith(context, key, value);
            // ag-partialdecline: a strict plan reply spells the absent `declined` and `coverage` lists as null, which parses as absent.
            const reply = !compact && isRecord(built) && built.kind === 'layer-program-plan' ? { ...built, declined: null, coverage: null } : built;
            const label = `${name}${compact ? '' : ' strict'} ${key} ${JSON.stringify(value)}`;
            if (seen.has(`${key} ${JSON.stringify(value)}`)) continue;
            seen.add(`${key} ${JSON.stringify(value)}`);
            // The compact node expansion is the rule table, not the wire schema: its params are checked by the parser alone.
            if (!validate({ proposal: reply })) continue;
            checked[key] = (checked[key] ?? 0) + 1;
            let reason: string | undefined;
            const admitted = generalImageLayerProgramReplyAllowed(reply as { kind: string }, context, true, why => { reason ??= why; });
            const parsed = parseGeneralImageLayerProgramReply(reply);
            // Sensible: parses and normalises to no degenerate result. Its parse and its verdict must not move (the
            // in-place order probe is the one verdict this lane changes on purpose).
            if (parsed && !degenerateResult(parsed)) {
              sensible += 1;
              parsedHash.update(`${label}\n${JSON.stringify(parsed)}\n`);
              if (key !== 'order') verdictHash.update(`${label}\n${admitted}\n`);
            }
            if (key === 'order' && !admitted) {
              found.add(`refused an upsert order whose merged program is valid: ${label}${reason ? ` (${reason})` : ''}`);
              continue;
            }
            if (!admitted) {
              if (bareReason(reason)) found.add(`refused without a reason: ${label}${reason ? ` (${reason})` : ''}`);
              else reasoned[key] = (reasoned[key] ?? 0) + 1;
              continue;
            }
            const degenerate = degenerateResult(parsed!);
            if (degenerate) found.add(`admitted ${degenerate}: ${label}`);
          }
        }
      }
    }
    return { checked, reasoned, found: [...found].sort(), parsedDigest: parsedHash.digest('hex').slice(0, 16), verdictDigest: verdictHash.digest('hex').slice(0, 16), sensible };
  }

  describe('LayerProgram schema and admission agreement on reframes, adjust nodes, mattes, queries and the point turn', () => {
    it('refuses with a reason, or admits to a sensible program, every reply the schema accepts', () => {
      const { checked, reasoned, found, parsedDigest, verdictDigest, sensible } = extendedDisagreements();
      console.info(`[schema-agreement-extended] checked=${JSON.stringify(checked)} reasoned=${JSON.stringify(reasoned)} found=${found.length}`);
      console.info(`[schema-agreement-extended] sensible=${sensible} parsed=${parsedDigest} verdicts=${verdictDigest}`);
      for (const line of found) console.info(`[schema-agreement-extended] ${line}`);
      expect(checked.reframe).toBeGreaterThan(50);
      expect(checked.node).toBeGreaterThan(100);
      expect(checked.where).toBeGreaterThan(20);
      expect(checked.query).toBeGreaterThan(20);
      expect(checked.point).toBeGreaterThan(2);
      expect(checked.order).toBe(4);
      expect({ sensible, parsedDigest, verdictDigest }).toEqual(MAIN_SENSIBLE_REPLIES);
      expect(found).toEqual([]);
    });
  });

  // Captured on main 71b913c93 before this lane's rules: every generated reply that parses to a sensible program, its
  // parsed form and its admission verdict. The lane only refuses degenerate replies (with a reason) and admits the
  // in-place upsert order, so neither digest may move.
  // ag-mirrorplan (2026-12-11) re-pinned: the frame now offers mirror and keepReadable, which adds 379 mirrored instances and
  // changes which bounded variations are generated; the 1,159 instances both trees generate parse and admit identically.
  // cx-mb-textoverlay (2026-12-18) re-pinned: the schemas carry the new overlay-strokes query variant, 3 more sensible replies.
  const MAIN_SENSIBLE_REPLIES = { sensible: 1541, parsedDigest: '928b60bae986a5f6', verdictDigest: '1dee2497e10b52dc' };
});
