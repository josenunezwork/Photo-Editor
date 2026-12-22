import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { isRecord } from '@/lib/guards';
import {
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  LAYER_PROGRAM_PARSED_ADJUST_OPS,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import type { Layer, LayerProgram, OperationKind } from './layerProgramTypes';
import { GENERAL_IMAGE_LAYER_OPERATIONS } from './operationRegistry';

// The converse of layerProgramContract.schemaAgreement.test.ts: every reply admission accepts must fit the schema the
// same turn sent. Candidate layers cover every patch op, every non-op source, every parsed adjust op and both ring
// signs; each is wrapped in every mode's reply, admitted against that mode's context, and checked against the
// turn's compact (agy) schema. A gap is a reply admitted but never offered. The gaps left are pinned below by name.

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
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
    { id: 'whole-photo', kind: 'whole-photo', label: 'Whole photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
  ],
};
const RECT = { left: 2000, top: 2000, right: 8000, bottom: 8000 };

const familyLayers: Readonly<Record<string, Layer>> = {
  removal: { id: 'fix', kind: 'patch', where: { pick: 1 }, source: { inpaint: 'lama' }, detail: 'none' },
  tone: { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } },
  mark: { id: 'logo', kind: 'patch', where: { pick: 1 }, source: { asset: 'logo', fit: 'contain' }, detail: 'none' },
  background: { id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none' },
  unscoped: { id: 'gen', kind: 'patch', where: { pick: 1 }, source: { generative: { prompt: 'Clean the corner.', refs: [] } }, detail: 'none' },
};
const program: LayerProgram = {
  programId: 'lp-converse', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
  intent: Object.values(familyLayers).map(layer => ({ id: `i-${layer.id}`, say: 'Edit it.', layerId: layer.id })),
  pre: Object.values(familyLayers), reframe: null, post: [],
};
const crop = { kind: 'crop', box: { left: 1000, top: 500, right: 7000, bottom: 9500 }, width: 0, height: 0, margin: 0.05, padding: 'auto' } as const;
const geometryProgram: LayerProgram = { ...program, reframe: crop };
const doubt = (layerId: string) => ({ layerId, primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Missed.' } as const);
const repair = (targetLayerId: string, currentProgram = program): GeneralImageLayerProgramContext => ({
  mode: 'repair', scene, refusedRungs: [], currentProgram,
  repair: { targetLayerId, doubt: doubt(targetLayerId), triedRungs: [], frozenLayerIds: [], replayLayerIds: [] },
});
const contexts: Readonly<Record<string, GeneralImageLayerProgramContext>> = {
  plan: { mode: 'plan', scene, refusedRungs: [] },
  'plan-starting': { mode: 'plan', scene, refusedRungs: [], startingProgram: program },
  diff: { mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Also the spot.', steerEpoch: 1 } },
  ...Object.fromEntries(Object.entries(familyLayers).map(([family, layer]) => [`repair:${family}`, repair(layer.id)])),
  'repair:geometry': repair('reframe', geometryProgram),
  'repair-findings': { ...repair('tone'), repair: { ...repair('tone').repair!, openFindings: [
    { findingId: 'f-tone', targetLayerId: 'tone', doubt: doubt('tone') },
    { findingId: 'f-fix', targetLayerId: 'fix', doubt: doubt('fix') },
  ] } },
};

/** A value each operation parameter accepts: a box on the 0..10000 grid, the first choice, the middle of a range. */
function opParams(op: OperationKind): Schema {
  const params: Schema = {};
  for (const [name, rule] of Object.entries(GENERAL_IMAGE_LAYER_OPERATIONS[op].parameters as Record<string, Schema>)) {
    if (name in RECT) params[name] = RECT[name as keyof typeof RECT];
    else if (Array.isArray(rule.enum)) params[name] = rule.enum[0];
    else if (rule.type === 'boolean') params[name] = true;
    else {
      const mid = ((rule.minimum as number) + (rule.maximum as number)) / 2;
      params[name] = rule.type === 'integer' ? Math.round(mid) : mid;
    }
  }
  return params;
}

interface Candidate { readonly name: string; readonly layer: Record<string, unknown> }
const patch = (name: string, source: unknown, where: unknown = { pick: 1 }): Candidate =>
  ({ name, layer: { id: 'cand', kind: 'patch', where, source, detail: 'none' } });
const opWhere = (op: OperationKind) => op === 'match-reference-look' || op === 'repair-compression' || op === 'repair-glare'
  ? { part: 'whole-photo' } : op === 'studio-shadow' || op === 'replace-background' ? { part: 'backdrop' } : { pick: 1 };
const candidates: readonly Candidate[] = [
  ...(Object.keys(GENERAL_IMAGE_LAYER_OPERATIONS) as OperationKind[]).map(op => patch(`op:${op}`, { op, params: opParams(op) }, opWhere(op))),
  patch('fill:rgb', { fill: [255, 255, 255] }),
  patch('fill:match-ring', { fill: 'match-ring' }),
  patch('fill:transparent', { fill: 'transparent' }),
  patch('inpaint:donor', { inpaint: 'donor' }),
  patch('inpaint:lama', { inpaint: 'lama' }),
  patch('asset:contain', { asset: 'logo', fit: 'contain' }),
  patch('asset:corner-inset', { asset: 'logo', fit: 'corner-inset' }),
  patch('generative', { generative: { prompt: 'Clean the corner.', refs: [] } }),
  ...LAYER_PROGRAM_PARSED_ADJUST_OPS.map(type => ({ name: `adjust:${type}`, layer: { id: 'cand', kind: 'adjust', where: { pick: 1 }, node: { type, params: {} } } })),
  { name: 'protect:outer-ring', layer: { ...patch('', { fill: 'match-ring' }).layer, protect: { ring: { pick: 1 }, px: 3 } } },
  { name: 'protect:inner-ring', layer: { ...patch('', { fill: 'match-ring' }).layer, protect: { ring: { pick: 1 }, px: -3 } } },
  { name: 'where:inner-ring', layer: { id: 'cand', kind: 'adjust', where: { ring: { pick: 1 }, px: -3 }, node: { type: 'exposure', params: { exposure: 0.2 } } } },
];

/** The reply each mode sends, carrying `layer` (or, with `reframe`, a reframe and no layer). */
function replies(name: string, context: GeneralImageLayerProgramContext, layer: Record<string, unknown> | null): Record<string, unknown>[] {
  const intent = (layerId: string) => [{ id: 'i-cand', say: 'Edit it.', layerId }];
  if (name === 'plan') {
    return [{ kind: 'layer-program-plan', intent: intent('cand'), queries: [], pre: layer ? [layer] : [], reframe: layer ? null : crop, post: [], summary: 'Edit.' }];
  }
  if (name === 'plan-starting' || name === 'diff') {
    return [{ kind: 'layer-program-diff', intent: intent(layer ? 'cand' : 'reframe'), queries: [], removeLayerIds: [], upsertPre: layer ? [layer] : [],
      reframe: layer ? null : crop, keepReframe: false, upsertPost: [], summary: 'Edit.' }];
  }
  const findings = context.repair?.openFindings;
  if (findings) {
    return findings.map(target => ({
      kind: 'layer-program-repair-findings', summary: 'Repair.',
      decisions: findings.map(finding => finding === target
        ? { findingId: finding.findingId, decision: 'fix-with-operation',
          operation: { queries: [], replacementLayers: layer ? [{ ...layer, id: finding.targetLayerId }] : [], reframe: layer ? null : crop } }
        : { findingId: finding.findingId, decision: 'cannot', reason: 'Not this one.' }),
    }));
  }
  const target = context.repair!.targetLayerId;
  const replacement = layer ? [{ ...layer, id: target === 'reframe' ? 'cand' : target }] : [];
  return [{ kind: 'layer-program-repair', targetLayerId: target, queries: [], replacementLayers: replacement, reframe: layer ? null : crop, summary: 'Repair.' }];
}

/** A JSON Schema check for the keywords the LayerProgram schema uses. */
function fits(value: unknown, schema: unknown, defs: Schema): boolean {
  if (!isRecord(schema)) return false;
  if (typeof schema.$ref === 'string') return fits(value, defs[schema.$ref.replace('#/$defs/', '')], defs);
  if (Array.isArray(schema.anyOf)) return schema.anyOf.some(branch => fits(value, branch, defs));
  if (Array.isArray(schema.enum) && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) return false;
  if (Array.isArray(schema.type)) return schema.type.some(type => fits(value, { ...schema, type }, defs));
  switch (schema.type) {
    case undefined: return true;
    case 'null': return value === null;
    case 'boolean': return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string' && (typeof schema.minLength !== 'number' || value.length >= schema.minLength)
        && (typeof schema.maxLength !== 'number' || value.length <= schema.maxLength);
    case 'integer':
    case 'number':
      return typeof value === 'number' && (schema.type === 'number' || Number.isInteger(value))
        && (typeof schema.minimum !== 'number' || value >= schema.minimum) && (typeof schema.maximum !== 'number' || value <= schema.maximum);
    case 'array':
      return Array.isArray(value) && (typeof schema.minItems !== 'number' || value.length >= schema.minItems)
        && (typeof schema.maxItems !== 'number' || value.length <= schema.maxItems) && value.every(item => fits(item, schema.items, defs));
    case 'object': {
      if (!isRecord(value)) return false;
      const properties = isRecord(schema.properties) ? schema.properties : {};
      if (Array.isArray(schema.required) && schema.required.some(key => !Object.hasOwn(value, key as string))) return false;
      return Object.entries(value).every(([key, item]) => Object.hasOwn(properties, key) ? fits(item, properties[key], defs)
        : schema.additionalProperties === false ? false : isRecord(schema.additionalProperties) ? fits(item, schema.additionalProperties, defs) : true);
    }
    default: return false;
  }
}

/** Every candidate in every mode: admitted, offered, and the gaps (admitted, not offered) by mode and candidate. */
function converse() {
  const gaps = new Set<string>();
  const reasons = new Map<string, number>();
  let admitted = 0;
  let offered = 0;
  for (const [mode, context] of Object.entries(contexts)) {
    const schema = generalImageLayerProgramSchema(context, true, true);
    const defs = isRecord(schema.$defs) ? schema.$defs : {};
    for (const { name, layer } of [...candidates, { name: 'reframe:crop', layer: null }]) {
      for (const raw of replies(mode, context, layer)) {
        const reply = parseGeneralImageLayerProgramReply(raw);
        if (!reply) continue;
        const allowed = generalImageLayerProgramReplyAllowed(reply, context, true, reason => {
          if (reason.includes('not offered')) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
        });
        if (!allowed) continue;
        admitted += 1;
        if (fits({ proposal: raw }, schema, defs)) offered += 1;
        else gaps.add(`${mode} ${name}`);
      }
    }
  }
  return { admitted, offered, gaps: [...gaps].sort(), reasons: Object.fromEntries([...reasons].sort()) };
}

// Admitted but not offered, out of this rule's scope: legacy adjust ops parse on new replies (their schema enum is the
// offered set), and a reframe reaches a non-geometry repair (its schema sends reframe:null). Both are follow-ups.
// tl10-offertrim (2026-12-08): a repair with no tone target admits only the tone ops and those its program runs, so the
// legacy gaps left repair:removal, repair:mark, repair:background and repair:geometry (45 gaps to 29).
const LEGACY_ADJUST = ['sepia', 'posterize', 'threshold', 'invert-perceptual'];
const WHOLE_ADJUST_MENU = ['plan', 'plan-starting', 'diff', 'repair:tone', 'repair:unscoped', 'repair-findings'];
const KNOWN_GAPS = [
  ...WHOLE_ADJUST_MENU.flatMap(mode => LEGACY_ADJUST.map(type => `${mode} adjust:${type}`)),
  ...['repair:removal', 'repair:tone', 'repair:mark', 'repair:background', 'repair-findings'].map(mode => `${mode} reframe:crop`),
].sort();

describe('LayerProgram admission admits only what the turn offered', () => {
  it('admits no reply that the same turn\'s schema did not offer, in every mode', () => {
    const { admitted, offered, gaps, reasons } = converse();
    console.info(`[admitted-offered] candidates=${candidates.length + 1} modes=${Object.keys(contexts).length} admitted=${admitted} offered=${offered} gaps=${gaps.length} reasons=${JSON.stringify(reasons)}`);
    expect(admitted).toBeGreaterThan(200);
    expect(gaps.filter(gap => !KNOWN_GAPS.includes(gap))).toEqual([]);
    expect(gaps).toEqual(KNOWN_GAPS);
  });

  it('parses every candidate in the widest mode, so a refusal is admission and never a broken fixture', () => {
    const unparsed = candidates.filter(({ layer }) => parseGeneralImageLayerProgramReply(replies('diff', contexts.diff!, layer)[0]) === null);
    expect(unparsed.map(({ name }) => name)).toEqual([]);
  });
});

describe('closed reasons for what the turn did not offer', () => {
  const reasonsFor = (mode: string, layer: Record<string, unknown>) => {
    const context = contexts[mode]!;
    const reasons: string[] = [];
    const reply = parseGeneralImageLayerProgramReply(replies(mode, context, layer)[0]);
    const admitted = generalImageLayerProgramReplyAllowed(reply!, context, true, reason => reasons.push(reason));
    return { admitted, reasons };
  };

  it('refuses a geometry op as a patch source in plan, diff and repair', () => {
    for (const op of ['frame', 'straighten', 'upscale', 'adjust-tone-colour'] as const) {
      for (const mode of ['plan', 'diff', 'repair:unscoped']) {
        expect(reasonsFor(mode, patch('', { op, params: opParams(op) }).layer), `${mode} ${op}`)
          .toEqual({ admitted: false, reasons: [`source op:${op} is not offered as a patch source`] });
      }
    }
  });

  it('refuses an op or source outside the repair target\'s family', () => {
    expect(reasonsFor('repair:removal', patch('', { op: 'studio-shadow', params: opParams('studio-shadow') }, { part: 'backdrop' }).layer))
      .toEqual({ admitted: false, reasons: ['source op:studio-shadow is not offered for this repair target'] });
    expect(reasonsFor('repair:tone', patch('', { fill: 'match-ring' }).layer))
      .toEqual({ admitted: false, reasons: ['source fill is not offered for this repair target'] });
    expect(reasonsFor('repair:removal', patch('', { asset: 'logo', fit: 'contain' }).layer))
      .toEqual({ admitted: false, reasons: ['source asset is not offered for this repair target'] });
  });

  it('refuses the inner ring on a plan turn and keeps it on repair and diff turns', () => {
    const inner = candidates.find(({ name }) => name === 'protect:inner-ring')!.layer;
    for (const mode of ['plan', 'plan-starting']) {
      expect(reasonsFor(mode, inner), mode).toEqual({ admitted: false, reasons: ['inner ring (negative px) is not offered on a plan turn'] });
    }
    for (const mode of ['diff', 'repair:removal']) expect(reasonsFor(mode, inner).admitted, mode).toBe(true);
  });

  it('admits a grouped decision for any family the turn offered, as the shared schema does', () => {
    // The turn offers tone and removal together; the tone finding may take a removal op, as its schema allows.
    const removeMark = patch('', { op: 'remove-mark', params: opParams('remove-mark') }).layer;
    expect(reasonsFor('repair-findings', removeMark).admitted).toBe(true);
    expect(reasonsFor('repair-findings', patch('', { op: 'studio-shadow', params: opParams('studio-shadow') }, { part: 'backdrop' }).layer))
      .toEqual({ admitted: false, reasons: ['source op:studio-shadow is not offered for this repair target'] });
  });

  it('keeps a wording-gated op the current program holds: admission never applies the wording gate', () => {
    // The schema keeps repair-glare and harmonize-appearance on offer when the program already runs them
    // (modelContract.ts programOps); admission cannot see the wording, so it admits them in every scoped family that lists them.
    const glare: Layer = { id: 'glare', kind: 'patch', where: { part: 'whole-photo' }, source: { op: 'repair-glare', params: opParams('repair-glare') as never }, detail: 'none' };
    const harmonize: Layer = { id: 'blend', kind: 'patch', where: { pick: 1 }, source: { op: 'harmonize-appearance', params: opParams('harmonize-appearance') as never }, detail: 'none' };
    const held: LayerProgram = { ...program, pre: [...program.pre, glare, harmonize],
      intent: [...program.intent, { id: 'i-g', say: 'Glare.', layerId: 'glare' }, { id: 'i-h', say: 'Blend.', layerId: 'blend' }] };
    for (const layer of [glare, harmonize]) {
      const context = repair(layer.id, held);
      const reply = parseGeneralImageLayerProgramReply({ kind: 'layer-program-repair', targetLayerId: layer.id, queries: [], replacementLayers: [layer], reframe: null, summary: 'Again.' });
      expect(generalImageLayerProgramReplyAllowed(reply!, context, false), layer.id).toBe(true);
      const diffContext: GeneralImageLayerProgramContext = { mode: 'diff', scene, refusedRungs: [], currentProgram: held, steer: { direction: 'Again.', steerEpoch: 1 } };
      const diff = parseGeneralImageLayerProgramReply({ kind: 'layer-program-diff', intent: [], queries: [], removeLayerIds: [], upsertPre: [layer],
        reframe: null, keepReframe: true, upsertPost: [], summary: 'Again.' });
      expect(generalImageLayerProgramReplyAllowed(diff!, diffContext, false), `diff ${layer.id}`).toBe(true);
    }
  });
});

// tl11-personselgate: person-selection resolves only from the person's own mark, so a plan turn on an unmarked photo
// leaves it out of its schema and admission refuses a reply that uses it. With a mark every schema is main's, byte for byte.
describe('person-selection is offered only with the person\'s mark', () => {
  const marked: LayerProgramWireScene = { ...scene, hasUserMask: true };
  const withScene = (context: GeneralImageLayerProgramContext, next: LayerProgramWireScene): GeneralImageLayerProgramContext => ({ ...context, scene: next });
  // ag-partialdecline: the plan's optional `declined` and `coverage` lists are covered in layerProgramDeclined.test.ts; digests leave them out.
  const withoutDeclined = (schema: unknown): unknown => JSON.parse(JSON.stringify(schema), (key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !('properties' in value)) return value;
    const node = value as { properties: Record<string, unknown>; required?: unknown };
    if (!node.properties || typeof node.properties !== 'object' || !('declined' in node.properties)) return value;
    const { declined: _declined, coverage: _coverage, ...properties } = node.properties;
    return { ...node, properties, ...(Array.isArray(node.required) ? { required: node.required.filter(name => name !== 'declined' && name !== 'coverage') } : {}) };
  });
  const digest = (context: GeneralImageLayerProgramContext, compact: boolean) =>
    createHash('sha256').update(JSON.stringify(withoutDeclined(generalImageLayerProgramSchema(context, true, compact)))).digest('hex').slice(0, 16);
  const selection = { id: 'person', query: { kind: 'person-selection', regionKey: 'person-mask' } };
  const planReply = { kind: 'layer-program-plan', intent: [{ id: 'i', say: 'Brighten them.', layerId: 'lift' }], queries: [selection],
    pre: [{ id: 'lift', kind: 'adjust', where: { part: 'person' }, node: { type: 'exposure', params: { exposure: 0.2 } } }],
    reframe: null, post: [], summary: 'Brighten.' };

  it('leaves person-selection out of an unmarked plan schema and refuses a reply that uses it', () => {
    const unmarked = contexts.plan!;
    for (const compact of [true, false]) {
      expect(JSON.stringify(generalImageLayerProgramSchema(unmarked, true, compact)), `compact ${compact}`).not.toContain('"person-selection"');
      expect(JSON.stringify(generalImageLayerProgramSchema(withScene(unmarked, marked), true, compact)), `compact ${compact}`).toContain('"person-selection"');
    }
    const reasons: string[] = [];
    const reply = parseGeneralImageLayerProgramReply(planReply);
    expect(reply).not.toBeNull();
    expect(generalImageLayerProgramReplyAllowed(reply!, unmarked, true, reason => reasons.push(reason))).toBe(false);
    expect(reasons).toEqual(['query kind person-selection is not offered on this turn']);
    expect(generalImageLayerProgramReplyAllowed(reply!, withScene(unmarked, marked), true)).toBe(true);
  });

  it('keeps every marked schema, and every unmarked schema outside plan, tone and background, byte-identical to main', () => {
    const measured: Record<string, string> = {};
    for (const [mode, context] of Object.entries(contexts)) {
      for (const compact of [true, false]) measured[`marked ${mode} ${compact ? 'compact' : 'strict'}`] = digest(withScene(context, marked), compact);
    }
    for (const mode of ['diff', 'repair:removal', 'repair:mark', 'repair:unscoped', 'repair:geometry', 'repair-findings']) {
      for (const compact of [true, false]) measured[`unmarked ${mode} ${compact ? 'compact' : 'strict'}`] = digest(contexts[mode]!, compact);
    }
    console.info(`[personsel-digests] ${JSON.stringify(measured)}`);
    expect(measured).toEqual(MAIN_SCHEMA_DIGESTS);
  });
});

// sha256 (first 16 hex) of each schema on main 88a6443f5, before this lane; plan, diff and geometry repair re-pinned by
// ag-mirrorplan (frame reframe offers mirror and keepReadable); plan, diff and removal/mark/unscoped/findings repair re-pinned
// by cx-mb-textoverlay (the overlay-strokes query kind).
const MAIN_SCHEMA_DIGESTS: Record<string, string> = {
  'marked plan compact': '0da2653d3d2dd9d4',
  'marked plan strict': '05820d58b7af18c4',
  'marked plan-starting compact': 'b05035a6d5a6495e',
  'marked plan-starting strict': 'a22e4afe168895ba',
  'marked diff compact': 'e62590499d8f2f61',
  'marked diff strict': 'e69391b844c6cfe1',
  'marked repair:removal compact': '7ea93899875da2a1',
  'marked repair:removal strict': 'd9c4791d314662d9',
  'marked repair:tone compact': 'b4466c6e670858dd',
  'marked repair:tone strict': 'd369caa8df9cc40a',
  'marked repair:mark compact': '9b826facfe863f48',
  'marked repair:mark strict': 'dea255ba43471ddd',
  'marked repair:background compact': 'de7cca28a9fb519c',
  'marked repair:background strict': '4626c83f78b8ad75',
  'marked repair:unscoped compact': '56b598ce61681b78',
  'marked repair:unscoped strict': '04ea062f569d1e75',
  'marked repair:geometry compact': '5543002201b43337',
  'marked repair:geometry strict': 'f61cc6fd2cf3ac98',
  'marked repair-findings compact': '159c20459b2a0ced',
  'marked repair-findings strict': 'c18977075836ee97',
  'unmarked diff compact': 'e62590499d8f2f61',
  'unmarked diff strict': 'e69391b844c6cfe1',
  'unmarked repair:removal compact': '7ea93899875da2a1',
  'unmarked repair:removal strict': 'd9c4791d314662d9',
  'unmarked repair:mark compact': '9b826facfe863f48',
  'unmarked repair:mark strict': 'dea255ba43471ddd',
  'unmarked repair:unscoped compact': '56b598ce61681b78',
  'unmarked repair:unscoped strict': '04ea062f569d1e75',
  'unmarked repair:geometry compact': '5543002201b43337',
  'unmarked repair:geometry strict': 'f61cc6fd2cf3ac98',
  'unmarked repair-findings compact': '159c20459b2a0ced',
  'unmarked repair-findings strict': 'c18977075836ee97',
};
