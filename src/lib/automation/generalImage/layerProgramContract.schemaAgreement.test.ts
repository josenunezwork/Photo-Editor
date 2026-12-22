import { createHash } from 'node:crypto';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { isRecord } from '@/lib/guards';
import {
  LAYER_PROGRAM_ADJUST_PARAM_RULES,
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  parseGeneralImageLayerProgramReply,
  parseLayerProgram,
  requireEveryProperty,
  type GeneralImageLayerProgramContext,
  type GeneralImageLayerProgramReply,
  type LayerProgramAdjustOp,
  type LayerProgramWireScene,
} from './layerProgramContract';
import type { Layer, LayerProgram, MatteExpr } from './layerProgramTypes';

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
