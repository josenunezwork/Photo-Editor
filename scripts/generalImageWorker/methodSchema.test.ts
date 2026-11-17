import { describe, expect, it } from 'vitest';
import { isRecord } from '@/lib/guards';
import { parseGeneralImageProposalForRole } from '@/lib/automation/generalImage/protocol';
import { generalImageMethodSchemas } from './methodSchema';

const composition = { anyOf: [] }, requirementIds = { type: ['array', 'null'], items: { type: 'string' } };
const model = { modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-v1' };
const capability = { version: 'general-image-method-support-set-v1', executionRevision: 'sam-support-set-preparation-v1', ready: true, models: [model] };
function field(value: unknown, key: string): unknown { if (!isRecord(value)) throw new Error('A schema object is required.'); return value[key]; }
function array(value: unknown): readonly unknown[] { if (!Array.isArray(value)) throw new Error('A schema array is required.'); return value; }
function definitions(schemas: readonly Record<string, unknown>[]): readonly unknown[] { return array(field(field(field(schemas[0], 'properties'), 'definition'), 'anyOf')); }
function schemaName(definition: unknown): unknown { return array(field(field(field(definition, 'properties'), 'schema'), 'enum'))[0]; }
function v5(image = false) { const found = definitions(generalImageMethodSchemas(composition, requirementIds, image, true, true, true)).find(definition => schemaName(definition) === 'general-image-method-v5'); if (!found) throw new Error('A V5 schema is required.'); return found; }
const definition = { schema: 'general-image-method-v5', name: 'Recolor objects', purpose: 'Recolor complete named groups', appliesWhen: 'Named groups are visible', excludes: '', guidance: '', parameters: [], referenceSlots: [],
  artifact: { kind: 'python', program: 'def edit(images, context): return images[0]' }, regionPreparation: { kind: 'sam-support-set', model, target: 'outside',
    groups: [{ name: 'people', queryParts: [{ kind: 'literal', text: 'people' }], matches: 'all-complete' }, { name: 'equipment', queryParts: [{ kind: 'literal', text: 'equipment' }], matches: 'all-complete' }] } };
const proposal = { kind: 'method-create', definition, invocation: { parameters: [], referenceBindings: [], targetRegionId: null }, parentDigest: null, requirementIds: null };

describe('capability-gated V5 planner method grammar', () => {
  it('omits V5 by default and preserves every existing definition branch when enabled', () => {
    const before = generalImageMethodSchemas(composition, requirementIds, true, true, true);
    expect(definitions(before).map(schemaName)).toEqual(['general-image-method-v1', 'general-image-method-v2', 'general-image-method-v3', 'general-image-method-v4']);
    expect(JSON.stringify(before)).toBe(JSON.stringify(generalImageMethodSchemas(composition, requirementIds, true, true, true, false)));
    const enabled = generalImageMethodSchemas(composition, requirementIds, true, true, true, true);
    expect(definitions(enabled).filter(value => schemaName(value) !== 'general-image-method-v5')).toEqual(definitions(before));
    expect(enabled.slice(1)).toEqual(before.slice(1));
  });

  it('provides a closed source-only grammar with one to three ordered named groups', () => {
    const schema = v5(), properties = field(schema, 'properties'), preparation = field(properties, 'regionPreparation'), prep = field(preparation, 'properties');
    expect(field(schema, 'additionalProperties')).toBe(false); expect(field(preparation, 'additionalProperties')).toBe(false);
    expect(field(field(properties, 'referenceSlots'), 'maxItems')).toBe(0);
    expect(field(field(prep, 'kind'), 'enum')).toEqual(['sam-support-set']); expect(field(field(prep, 'target'), 'enum')).toEqual(['inside', 'outside']);
    const groups = field(prep, 'groups'), group = field(groups, 'items'), fields = field(group, 'properties');
    expect(field(groups, 'minItems')).toBe(1); expect(field(groups, 'maxItems')).toBe(3); expect(field(group, 'additionalProperties')).toBe(false);
    expect(field(field(fields, 'name'), 'pattern')).toBe('^[A-Za-z0-9_-]{1,40}$');
    expect(field(field(fields, 'queryParts'), 'maxItems')).toBe(32); expect(field(field(fields, 'matches'), 'enum')).toEqual(['exactly-one', 'all-complete']);
    expect(array(field(field(properties, 'artifact'), 'anyOf')).map(value => array(field(field(field(value, 'properties'), 'kind'), 'enum'))[0])).toEqual(['python']);
    const image = array(field(field(field(v5(true), 'properties'), 'artifact'), 'anyOf'))[1];
    expect(field(field(field(image, 'properties'), 'target'), 'enum')).toEqual(['region-required']);
  });

  it('accepts capable creation semantically and refuses incapable peers or invalid named-group recipes', () => {
    expect(parseGeneralImageProposalForRole(proposal, 'planner')).toBeNull();
    expect(parseGeneralImageProposalForRole(proposal, 'planner', undefined, capability)?.kind).toBe('method-create');
    expect(parseGeneralImageProposalForRole(proposal, 'planner', undefined, { ...capability, ready: false })).toBeNull();
    expect(parseGeneralImageProposalForRole(proposal, 'planner', undefined, { ...capability, models: [{ ...model, checkpointSha256: 'b'.repeat(64) }] })).toBeNull();
    for (const groups of [[], [...definition.regionPreparation.groups, definition.regionPreparation.groups[0]], [{ ...definition.regionPreparation.groups[0], name: 'x'.repeat(41) }],
      [{ ...definition.regionPreparation.groups[0], queryParts: [{ kind: 'literal', text: 'x'.repeat(121) }] }]]) {
      expect(parseGeneralImageProposalForRole({ ...proposal, definition: { ...definition, regionPreparation: { ...definition.regionPreparation, groups } } }, 'planner', undefined, capability)).toBeNull();
    }
    expect(parseGeneralImageProposalForRole({ ...proposal, definition: { ...definition, referenceSlots: [{ name: 'ref', required: true }] } }, 'planner', undefined, capability)).toBeNull();
  });
});

describe('portable method storage schema', () => {
  it('exports the shared recipe grammar without advertising method authoring', async () => {
    const { generalImageStoredRecipeMethodArtifactSchema } = await import('./methodSchema');
    const { GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA } = await import('@/lib/automation/generalImage/methodRecipeSchema');
    expect(generalImageStoredRecipeMethodArtifactSchema).toBe(GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA);
    expect(definitions(generalImageMethodSchemas(composition, requirementIds, true, true, true, true)).map(schemaName)).not.toContain('general-image-method-v6');
    const properties = field(generalImageStoredRecipeMethodArtifactSchema, 'properties');
    expect(field(field(properties, 'execution'), 'enum')).toEqual(['device-local']);
    expect(field(generalImageStoredRecipeMethodArtifactSchema, 'additionalProperties')).toBe(false);
    expect(JSON.stringify(generalImageStoredRecipeMethodArtifactSchema)).not.toContain('minted-');
  });
});
