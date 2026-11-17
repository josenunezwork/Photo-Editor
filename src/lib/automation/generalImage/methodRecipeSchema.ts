import { AUTOMATION_RECIPE_SCHEMA } from '@/lib/automation/recipe/recipeSchemas';
import { GENERAL_IMAGE_METHOD_RECIPE_LIMITS as LIMIT } from './methodRecipeTypes';

const { $schema: _recipeDialect, ...recipeSchema } = AUTOMATION_RECIPE_SCHEMA;
const object = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
const enumeration = (...values: readonly string[]) => ({ type: 'string', enum: values });
const integer = (maximum: number) => ({ type: 'integer', minimum: 1, maximum });
const hash = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const parameter = object({ parameter: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}$' } });
const numeric = (maximum: number) => ({ anyOf: [{ type: 'number', minimum: 0, maximum }, parameter] });
const boolean = { anyOf: [{ type: 'boolean' }, parameter] };
const helper = (op: string, fields: Record<string, unknown>) => object({ op: enumeration(op), revision: enumeration(`${op}-v1`), digest: hash, ...fields });
const check = (metric: string, scope: string, unit: string, fields: Record<string, unknown> = {}) => object({ metric: enumeration(metric), revision: enumeration(`${metric}-v1`), digest: hash, scope: enumeration(scope), unit: enumeration(unit), required: { type: 'boolean' }, ...fields });

/** Storage/inspection schema only; method-create never advertises this artifact before a local runner exists. */
export const GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA = object({
  kind: enumeration('recipe'), execution: enumeration('device-local'), capabilityRevision: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,100}$' },
  referenceProfileDigest: { anyOf: [hash, { type: 'null' }] },
  targetProfile: object({ width: integer(16384), height: integer(16384), background: { type: 'string', pattern: '^#[a-fA-F0-9]{6}$' }, shadow: enumeration('keep', 'remove'), tone: { anyOf: [
    object({ mode: enumeration('preserve') }),
    object({ mode: enumeration('reference'), evidence: enumeration('same-product', 'neutral-reference'), linearRgb: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', minimum: 0, maximum: 1 } }, luminance: { type: 'number', minimum: 0, maximum: 1 } }),
  ] } }),
  limits: object({ steps: integer(LIMIT.steps), pixels: integer(LIMIT.pixels), bytes: integer(LIMIT.bytes), memoryBytes: integer(LIMIT.memoryBytes), checks: integer(LIMIT.checks), milliseconds: integer(LIMIT.milliseconds) }),
  helpers: { type: 'array', minItems: 1, maxItems: LIMIT.helpers, items: { anyOf: [
    helper('measure-source', { measurement: enumeration('subject-bounds', 'background', 'tone') }),
    helper('subject-evidence', { policy: enumeration('plain-or-admitted-matte', 'admitted-matte') }),
    helper('cutout-subject', { policy: enumeration('admitted-matte'), minimumConfidence: numeric(1) }),
    helper('frame-subject', { margin: numeric(0.45) }),
    helper('background-fill', { mode: enumeration('plain-or-admitted-matte') }),
    helper('shadow', { preserve: boolean }),
    helper('reference-tone', { profileDigest: hash, evidence: enumeration('same-product', 'neutral-reference'), maximumEv: numeric(2) }),
  ] } },
  recipe: { ...recipeSchema, properties: { ...AUTOMATION_RECIPE_SCHEMA.properties, tags: { ...AUTOMATION_RECIPE_SCHEMA.properties.tags, maxItems: 32 }, parameters: { ...AUTOMATION_RECIPE_SCHEMA.properties.parameters, maxItems: 8 }, steps: { ...AUTOMATION_RECIPE_SCHEMA.properties.steps, maxItems: LIMIT.steps } } },
  checks: { type: 'array', minItems: 1, maxItems: LIMIT.checks, items: { anyOf: [
    check('subject-position', 'subject', 'fraction', { tolerance: numeric(1) }),
    check('subject-fill', 'subject', 'fraction', { tolerance: numeric(1) }),
    check('background-evenness', 'background', 'channel-rms', { maximum: numeric(255) }),
    check('background-residual', 'background', 'channel-rms', { maximum: numeric(255) }),
    check('tone-clipping', 'output', 'fraction', { maximum: numeric(1) }),
    check('source-preservation', 'subject', 'fraction', { maximum: numeric(1) }),
    check('output-size', 'output', 'pixels'),
  ] } },
  onCheckFailure: enumeration('needs-check'),
});
