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
  type LayerProgramWireScene,
} from './layerProgramContract';
import { parseGeneralImageModelRequest, parseGeneralImageProposalForRole } from './protocol';
import type { Doubt, Layer, LayerProgram, ReframeSpec } from './layerProgramTypes';
import { applyLayerProgramDiff, nextRepair } from './layerProgramRepair';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from './types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';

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
