import { AUTOMATION_LLM_TOOL_MANIFEST } from '@/lib/automation/recipe/llmToolManifest';
import { AUTOMATION_AGENT_CAPABILITIES } from '@/lib/automation/recipe/agentCapabilities';
import {
  PROJECT_INTENT_REPLAYABLE_BATCH_FORBIDDEN_PHOTO_ACTION_IDS,
  PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS,
} from './projectIntentPlan';
import { countNoun } from '@/lib/shell/copyFormat';

const MAX_ACTIONS = 16;
const MAX_GAPS = 16;

type JsonSchema = {
  additionalProperties?: boolean | JsonSchema;
  anyOf?: readonly JsonSchema[];
  const?: unknown;
  enum?: readonly unknown[];
  exclusiveMinimum?: number;
  items?: JsonSchema;
  maximum?: number;
  maxItems?: number;
  maxLength?: number;
  minimum?: number;
  minItems?: number;
  minLength?: number;
  oneOf?: readonly JsonSchema[];
  pattern?: string;
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  type?: string;
};

function cloneJsonSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneJsonSchema);
  if (!isPlainRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cloneJsonSchema(entry)]));
}

function boundedPortableRecipeSchema(value: JsonSchema): JsonSchema {
  const anyOf = value.anyOf
    ?.filter((candidate) => !(typeof candidate.pattern === 'string' && candidate.pattern.includes('{{')))
    .map(boundedPortableRecipeSchema);
  const oneOf = value.oneOf?.map(boundedPortableRecipeSchema);
  const properties = value.properties
    ? Object.fromEntries(Object.entries(value.properties).map(([key, entry]) => [key, boundedPortableRecipeSchema(entry)]))
    : undefined;
  const items = value.items ? boundedPortableRecipeSchema(value.items) : undefined;
  return {
    ...value,
    ...(anyOf === undefined ? {} : { anyOf }),
    ...(oneOf === undefined ? {} : { oneOf }),
    ...(properties === undefined ? {} : { properties }),
    ...(items === undefined ? {} : { items }),
    ...(value.type === 'string'
      ? { maxLength: Math.min(value.maxLength ?? 2_048, 2_048) }
      : {}),
  };
}

function projectIntentReplayableStepsSchema(source: JsonSchema | undefined): JsonSchema {
  if (!source) throw new Error('The canonical recipe steps schema is unavailable.');
  const items = source.items;
  let foundPhotoActionVariant = false;
  const oneOf = items?.oneOf?.map((variant) => {
    if (variant.properties?.type?.const !== 'apply-photo-action') return variant;
    foundPhotoActionVariant = true;
    const action = variant.properties.action;
    if (!action?.enum) throw new Error('The canonical apply-photo-action enum is unavailable.');
    return {
      ...variant,
      properties: {
        ...variant.properties,
        action: {
          ...action,
          enum: action?.enum?.filter((candidate) => (
            typeof candidate !== 'string'
            || !PROJECT_INTENT_REPLAYABLE_BATCH_FORBIDDEN_PHOTO_ACTION_IDS.includes(
              candidate as (typeof PROJECT_INTENT_REPLAYABLE_BATCH_FORBIDDEN_PHOTO_ACTION_IDS)[number],
            )
          )),
        },
      },
    };
  });
  if (!foundPhotoActionVariant) throw new Error('The canonical apply-photo-action recipe variant is unavailable.');
  return {
    ...source,
    items: items ? { ...items, ...(oneOf === undefined ? {} : { oneOf }) } : undefined,
    maxItems: PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.stepCount,
  };
}

function buildProjectIntentReplayableRecipeSchema(): JsonSchema {
  const tool = AUTOMATION_LLM_TOOL_MANIFEST.tools.find((candidate) => candidate.name === 'gimpshop.run_project_batch');
  const source = (tool?.inputSchema as JsonSchema | undefined)?.properties?.recipe;
  if (!source) throw new Error('The canonical project batch recipe schema is unavailable.');
  const bounded = boundedPortableRecipeSchema(cloneJsonSchema(source) as JsonSchema);
  const properties = bounded.properties ?? {};
  return {
    additionalProperties: false,
    properties: {
      description: {
        ...properties.description,
        maxLength: PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.descriptionChars,
      },
      id: {
        ...properties.id,
        maxLength: PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.idChars,
      },
      loop: properties.loop ?? { type: 'string' },
      name: {
        ...properties.name,
        maxLength: PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.nameChars,
      },
      steps: projectIntentReplayableStepsSchema(properties.steps),
      tags: {
        ...properties.tags,
        maxItems: PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.tagCount,
      },
    },
    required: ['id', 'name', 'description', 'loop', 'tags', 'steps'],
    type: 'object',
  };
}

/**
 * One schema object is shared by the direct terminal tool and lazy describe
 * path, so provider guidance cannot drift from the durable local subset.
 */
export const PROJECT_INTENT_REPLAYABLE_RECIPE_SCHEMA = buildProjectIntentReplayableRecipeSchema();

/**
 * Deliberately stricter than `isPlainRecord` in `@/lib/automation/guards`, and kept
 * local for that reason (IMP56 B1). The shared tier accepts a null prototype —
 * `Object.create(null)` is this codebase's opaque-DTO idiom — whereas this one
 * requires `Object.prototype` **exactly**, so a null-prototype bag is rejected.
 * The values validated here are JSON Schema documents and `JSON.parse`d provider
 * arguments, both of which always carry `Object.prototype`; repointing this at the
 * shared tier would widen the grammar for no caller that needs it.
 */
// eslint-disable-next-line no-restricted-syntax -- deliberately STRICTER than @/lib/automation/guards' isPlainRecord: it requires Object.prototype exactly and so rejects a null-prototype bag, which the shared tier accepts. Folding it in would be a weakening. See the comment above.
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function schemaMatches(value: unknown, schema: JsonSchema, path: string): string[] {
  const errors: string[] = [];
  if (schema.const !== undefined && value !== schema.const) errors.push(`${path} must equal ${JSON.stringify(schema.const)}.`);
  if (schema.enum && !schema.enum.some((candidate) => candidate === value)) errors.push(`${path} must be one of the declared values.`);
  if (schema.anyOf && !schema.anyOf.some((candidate) => schemaMatches(value, candidate, path).length === 0)) errors.push(`${path} must match one declared schema.`);
  if (schema.oneOf && schema.oneOf.filter((candidate) => schemaMatches(value, candidate, path).length === 0).length !== 1) errors.push(`${path} must match exactly one declared schema.`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path} is too short.`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path} is too long.`);
    if (schema.pattern && !(new RegExp(schema.pattern).test(value))) errors.push(`${path} does not match the required pattern.`);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} is below the minimum.`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} is above the maximum.`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errors.push(`${path} must exceed the minimum.`);
  }

  if (schema.type === 'object') {
    if (!isPlainRecord(value)) return [...errors, `${path} must be an object.`];
    for (const key of schema.required ?? []) if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(`${path}.${key} is required.`);
    const properties = schema.properties ?? {};
    for (const [key, entry] of Object.entries(value)) {
      const propertySchema = properties[key];
      if (propertySchema) errors.push(...schemaMatches(entry, propertySchema, `${path}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${key} is not allowed.`);
      else if (typeof schema.additionalProperties === 'object') errors.push(...schemaMatches(entry, schema.additionalProperties, `${path}.${key}`));
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) return [...errors, `${path} must be an array.`];
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path} must contain at least ${countNoun(schema.minItems, 'item')}.`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path} must contain at most ${countNoun(schema.maxItems, 'item')}.`);
    if (schema.items) value.forEach((entry, index) => errors.push(...schemaMatches(entry, schema.items!, `${path}[${index}]`)));
  } else if (schema.type === 'string') {
    if (typeof value !== 'string') return [...errors, `${path} must be a string.`];
  } else if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isInteger(value))) return [...errors, `${path} must be a finite ${schema.type}.`];
  } else if (schema.type === 'boolean' && typeof value !== 'boolean') {
    errors.push(`${path} must be a boolean.`);
  }
  return errors;
}

const PROJECT_OR_DOCUMENT_ID_KEY = /^(?:project|document)Ids?$/;

/**
 * Project Intent plans without IDs and never executes, so a tool that acts on the Library or needs a
 * project/document ID is not planning vocabulary. The batch lane is the exception: the local app binds
 * its project scope after review, and the provider only ever writes its recipe.
 */
export function projectIntentDisclosesTool(tool: { name: string; inputSchema?: unknown }): boolean {
  if (tool.name === 'gimpshop.run_project_batch') return true;
  const capability = AUTOMATION_AGENT_CAPABILITIES.find((entry) => ('toolName' in entry ? entry.toolName : undefined) === tool.name)
    ?? AUTOMATION_AGENT_CAPABILITIES.find((entry) => `gimpshop.${entry.command.replaceAll('-', '_')}` === tool.name);
  if (capability?.sideEffect === 'project-library') return false;
  const required = (tool.inputSchema as { required?: readonly string[] } | undefined)?.required ?? [];
  return !required.some((key) => PROJECT_OR_DOCUMENT_ID_KEY.test(key));
}

/** The manifest tools Project Intent may describe or propose, in manifest order. */
export const PROJECT_INTENT_DISCLOSED_TOOL_NAMES = AUTOMATION_LLM_TOOL_MANIFEST.tools
  .filter(projectIntentDisclosesTool)
  .map((tool) => tool.name);

export const PROJECT_INTENT_ONE_OFF_TOOL_NAMES = PROJECT_INTENT_DISCLOSED_TOOL_NAMES
  .filter((toolName) => toolName !== 'gimpshop.run_project_batch');

/** Provider-safe terminal DTO. The project batch lane is exclusively batchRecipe. */
export const PROJECT_INTENT_PROVIDER_DTO_SCHEMA = {
  additionalProperties: false,
  properties: {
    batchRecipe: PROJECT_INTENT_REPLAYABLE_RECIPE_SCHEMA,
    capabilityGaps: { type: 'array', minItems: 0, maxItems: MAX_GAPS, items: { additionalProperties: false, required: ['capability'], properties: { capability: { type: 'string', minLength: 1, maxLength: 512 } }, type: 'object' } },
    oneOffActions: { type: 'array', minItems: 0, maxItems: MAX_ACTIONS, items: { additionalProperties: false, required: ['toolName', 'arguments'], properties: { arguments: { additionalProperties: true, type: 'object' }, toolName: { enum: PROJECT_INTENT_ONE_OFF_TOOL_NAMES, type: 'string' } }, type: 'object' } },
  },
  required: ['oneOffActions', 'capabilityGaps'],
  type: 'object',
} as const;

/** Validates the unmodified provider arguments against the published canonical tool schema. */
export function validateProjectIntentOneOffArguments(toolName: string, argumentsValue: Record<string, unknown>): string[] {
  const tool = AUTOMATION_LLM_TOOL_MANIFEST.tools.find((candidate) => candidate.name === toolName);
  if (!tool || toolName === 'gimpshop.run_project_batch') return [`${toolName} is not available in the one-off lane.`];
  return schemaMatches(argumentsValue, tool.inputSchema as JsonSchema, `${toolName}.arguments`);
}
