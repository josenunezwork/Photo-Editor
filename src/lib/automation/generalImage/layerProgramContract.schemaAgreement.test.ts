import { describe, expect, it } from 'vitest';
import { isRecord } from '@/lib/guards';
import {
  generalImageLayerProgramSchema,
  parseLayerProgram,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import type { Layer, LayerProgram } from './layerProgramTypes';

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
