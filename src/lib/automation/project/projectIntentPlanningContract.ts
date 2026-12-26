import { OP_PRESETS } from '@/engine/ops/presets';

import { captureLookPresetSnapshotV1 } from './captureLookPresetSnapshot';
import { firstReferencedLookPresetIds } from './lookPresetSnapshots';
import {
  createProjectIntentPlanV1,
  projectIntentToolClassification,
  type ProjectIntentCapabilityClassification,
  type ProjectIntentPlanV1,
  type ProjectIntentProjectV1,
  type ProjectIntentTargetV1,
} from './projectIntentPlan';
import { AUTOMATION_LLM_TOOL_MANIFEST } from '@/lib/automation/recipe/llmToolManifest';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { automationRecipeMintedStepIngestionErrors, validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import {
  PROJECT_INTENT_ONE_OFF_TOOL_NAMES,
  PROJECT_INTENT_REPLAYABLE_RECIPE_SCHEMA,
  projectIntentDisclosesTool,
  validateProjectIntentOneOffArguments,
} from './projectIntentPlanningSchema';
import { automationToolCallToAgentCommand } from '@/lib/automation/recipe/toolCalls';

const MAX_ACTIONS = 16;
const MAX_GAPS = 16;
const MAX_BYTES = 96 * 1024;
const MAX_DEPTH = 8;
const MAX_PORTABLE_ENTRIES = 512;
const MAX_ARRAY_ITEMS = 128;
const MAX_STRING = 4_096;
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const FORBIDDEN_KEY = /(?:idempotency|fingerprint|project|target|version|classification|consent|confirmed|allow[_-]?ui|canary|witness|snapshot|authority|api[_-]?key|authorization|credential|password|secret|token|prompt|provider|response|reasoning|thought|pixel|image|data[_-]?(?:url|uri|base64)|base64|blob|bytes|handle)/i;
const FORBIDDEN_VALUE = /(?:^data:|\b(?:bearer|basic)\s+[\w.~+/=-]{12,}|\b(?:sk|AIza)[-_\w]{16,}|-----BEGIN [A-Z ]+-----|\b(?:base64|data:image|blob:)|^[A-Za-z0-9+/]{80,}={0,2}$)/i;
const PROTOTYPE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const ONE_OFF_TOOL_NAMES = new Set<string>(PROJECT_INTENT_ONE_OFF_TOOL_NAMES);
/** The planner's own words. Its prompt is measured, so a change to the manifest's descriptions must not reach it. */
const PROJECT_INTENT_SAFE_CAPABILITY_DESCRIPTIONS: Readonly<Record<string, string>> = {
  'gimpshop.run_editor_command': 'Propose one reviewed semantic editor command by id. GIMPshop Web performs any required preview and human confirmation separately.',
  'gimpshop.run_project_batch': 'Propose one reusable recipe for the locally selected project targets. GIMPshop Web binds project scope and any future durable queue request after separate review.',
  'gimpshop.list_editor_commands': 'Search the live GIMPshop menu, tool, preset, and command-palette surface. Returns semantic ids, current availability, disabled reasons, dialog requirements, side effects, and confirmation requirements.',
  'gimpshop.validate_recipe': 'Validate a GIMPshop automation recipe before asking the browser editor to run it.',
};

export interface ProjectIntentProviderActionDto { toolName: string; arguments: Record<string, unknown> }
export interface ProjectIntentProviderGapDto { capability: string }
export interface ProjectIntentProviderDto { batchRecipe?: Record<string, unknown>; oneOffActions: ProjectIntentProviderActionDto[]; capabilityGaps: ProjectIntentProviderGapDto[] }
export interface ProjectIntentPlanningContext { project: ProjectIntentProjectV1; targets: readonly ProjectIntentTargetV1[]; representativeTargetId: string }
export interface ProjectIntentBatchRecipeHint {
  direct: true;
  examplePolicy: string;
  example: {
    description: string;
    id: string;
    loop: string;
    name: string;
    steps: Array<Record<string, unknown>>;
    tags: string[];
  };
  lookPresetIds: string[];
  loopValues: string[];
  optional: string[];
  parameterTokens: false;
  photoActionIds: string[];
  photoActionPolicy: Record<string, string>;
  required: string[];
  stepForms: Record<string, string[]>;
}
export interface ProjectIntentCapabilityIndexEntry {
  toolName: string;
  description: string;
  classification: ProjectIntentCapabilityClassification;
  executable: boolean;
  argumentHint: { closed: boolean; optional: string[]; required: string[]; enums: Record<string, string[]> };
  batchRecipeHint?: ProjectIntentBatchRecipeHint;
}
export interface ProjectIntentPlanningCompileResult { errors: string[]; plan: ProjectIntentPlanV1 | null; nonExecutableActions: readonly { id: string; toolName: string }[] }
export interface ProjectIntentDescribeResult {
  contract?: { description: string; name: string; parameters: unknown };
  ok: boolean;
  readOnly: true;
}

export { PROJECT_INTENT_PROVIDER_DTO_SCHEMA } from './projectIntentPlanningSchema';

/**
 * Deliberately kept local rather than repointed at `@/lib/automation/guards`
 * (IMP56 B1). It is stricter than that module's `isPlainRecord` on the prototype:
 * the shared tier accepts `Object.create(null)` — the codebase's opaque-DTO idiom —
 * while this one requires `Object.prototype` **exactly**, so a null-prototype bag is
 * rejected. It is also not `isExactDataRecord`: the two are incomparable, because
 * that tier accepts a null prototype but rejects a non-enumerable data property,
 * whereas this one rejects the null prototype and accepts the non-enumerable
 * property. Neither shared tier can replace it without changing what a provider DTO
 * is allowed to be.
 */
// eslint-disable-next-line no-restricted-syntax -- deliberately STRICTER than @/lib/automation/guards' isPlainRecord: it requires Object.prototype exactly and so rejects a null-prototype bag, which the shared tier accepts. Folding it in would be a weakening. See the comment above.
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
    && Object.getOwnPropertySymbols(value).length === 0 && Object.values(Object.getOwnPropertyDescriptors(value)).every((entry) => 'value' in entry);
}
function isDenseArray(value: unknown): value is unknown[] {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && Object.getOwnPropertySymbols(value).length === 0
    && Object.keys(value).length === value.length && Object.keys(value).every((key, index) => key === String(index));
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[], path: string, errors: string[]): boolean {
  const actual = Object.keys(value);
  const extra = actual.filter((key) => !keys.includes(key));
  const missing = keys.filter((key) => !Object.prototype.hasOwnProperty.call(value, key));
  if (extra.length || missing.length) errors.push(`${path} must contain exactly ${keys.join(', ')}.`);
  return extra.length === 0 && missing.length === 0;
}
function safeText(value: unknown, maximum = MAX_STRING): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= maximum && !UNSAFE_TEXT.test(value) && !FORBIDDEN_VALUE.test(value);
}
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isPlainRecord(value)) return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
function idFor(prefix: string, value: unknown): string {
  let hash = 2166136261;
  for (const char of canonicalJson(value)) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return `${prefix}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
function clonePortable(value: unknown, path: string, depth: number, count: { value: number }, errors: string[]): unknown {
  if (depth > MAX_DEPTH) { errors.push(`${path} exceeds the maximum nesting depth.`); return null; }
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') { if (!Number.isFinite(value)) errors.push(`${path} must not contain non-finite numbers.`); return value; }
  if (typeof value === 'string') { if (!safeText(value)) errors.push(`${path} contains unsafe or oversized text.`); return value; }
  if (isDenseArray(value)) {
    if (value.length > MAX_ARRAY_ITEMS) { errors.push(`${path} exceeds the array item limit.`); return []; }
    if (value.length > 0 && value.every((entry) => typeof entry === 'number' && Number.isInteger(entry) && entry >= 0 && entry <= 255)) {
      errors.push(`${path} must not contain binary-like numeric arrays.`); return [];
    }
    return value.map((entry, index) => {
      count.value += 1;
      if (count.value > MAX_PORTABLE_ENTRIES) { if (count.value === MAX_PORTABLE_ENTRIES + 1) errors.push(`${path} exceeds the portable entry limit.`); return null; }
      return clonePortable(entry, `${path}[${index}]`, depth + 1, count, errors);
    });
  }
  if (!isPlainRecord(value)) { errors.push(`${path} must be JSON-safe plain data.`); return null; }
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    count.value += 1;
    if (count.value > MAX_PORTABLE_ENTRIES) { if (count.value === MAX_PORTABLE_ENTRIES + 1) errors.push(`${path} exceeds the portable entry limit.`); continue; }
    if (!safeText(key, 128) || PROTOTYPE_KEYS.has(key) || FORBIDDEN_KEY.test(key)) { errors.push(`${path}.${key} is not permitted.`); continue; }
    output[key] = clonePortable(entry, `${path}.${key}`, depth + 1, count, errors);
  }
  return output;
}
function parsePortableObject(value: unknown, path: string, errors: string[]): Record<string, unknown> | null {
  if (!isPlainRecord(value)) { errors.push(`${path} must be a plain object.`); return null; }
  const before = errors.length;
  const cloned = clonePortable(value, path, 0, { value: 0 }, errors);
  if (!isPlainRecord(cloned) || errors.length !== before) return null;
  if (new TextEncoder().encode(canonicalJson(cloned)).byteLength > MAX_BYTES) { errors.push(`${path} exceeds the byte limit.`); return null; }
  return cloned;
}

type CapabilitySchema = {
  additionalProperties?: boolean | CapabilitySchema;
  anyOf?: CapabilitySchema[];
  const?: unknown;
  description?: string;
  enum?: unknown[];
  exclusiveMinimum?: number;
  items?: CapabilitySchema;
  maximum?: number;
  maxItems?: number;
  maxLength?: number;
  minimum?: number;
  minItems?: number;
  minLength?: number;
  oneOf?: CapabilitySchema[];
  pattern?: string;
  properties?: Record<string, CapabilitySchema>;
  required?: string[];
  title?: string;
  type?: string;
};

function cloneJsonSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneJsonSchema);
  if (!isPlainRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cloneJsonSchema(entry)]));
}

function providerPlanningSchema(tool: (typeof AUTOMATION_LLM_TOOL_MANIFEST.tools)[number]): CapabilitySchema {
  const schema = tool.inputSchema as CapabilitySchema;
  if (tool.name === 'gimpshop.run_project_batch') {
    return cloneJsonSchema(PROJECT_INTENT_REPLAYABLE_RECIPE_SCHEMA) as CapabilitySchema;
  }
  if (tool.name !== 'gimpshop.run_editor_command') return cloneJsonSchema(schema) as CapabilitySchema;
  const cloned = cloneJsonSchema(schema) as CapabilitySchema;
  const properties = Object.fromEntries(
    Object.entries(cloned.properties ?? {}).filter(([key]) => key !== 'allowUi' && key !== 'confirmed'),
  );
  return {
    ...cloned,
    properties,
    required: (cloned.required ?? []).filter((key) => key !== 'allowUi' && key !== 'confirmed'),
  };
}

function nestedRequiredPaths(key: string, schema: CapabilitySchema | undefined): string[] {
  const required = schema?.required ?? [];
  return required.length > 0 ? required.map((nested) => `${key}.${nested}`) : [key];
}

function projectIntentRecipeStepForms(schema: CapabilitySchema): Record<string, string[]> {
  const variants = schema.properties?.steps?.items?.oneOf ?? [];
  const forms: Record<string, string[]> = {};
  variants.forEach((variant) => {
    const typeSchema = variant.properties?.type;
    const types = typeof typeSchema?.const === 'string'
      ? [typeSchema.const]
      : (typeSchema?.enum ?? []).filter((value): value is string => typeof value === 'string');
    const fields = (variant.required ?? [])
      .filter((key) => key !== 'type')
      .flatMap((key) => nestedRequiredPaths(key, variant.properties?.[key]));
    types.forEach((type) => { forms[type] = fields; });
  });
  return forms;
}

function projectIntentBatchRecipeHint(schema: CapabilitySchema): ProjectIntentBatchRecipeHint {
  return {
    direct: true,
    examplePolicy: 'Structure only. Replace every semantic value and operation with choices independently justified by the user goal; never copy this example by default.',
    example: {
      description: 'Structure-only example recipe.',
      id: 'example-recipe-shape',
      loop: 'proofing-handoff',
      name: 'Example recipe shape',
      steps: [{ type: 'fit-to-window' }],
      tags: ['example'],
    },
    lookPresetIds: OP_PRESETS.map((preset) => preset.id),
    loopValues: (schema.properties?.loop?.enum ?? []).filter((value): value is string => typeof value === 'string'),
    optional: Object.keys(schema.properties ?? {}).filter((key) => !(schema.required ?? []).includes(key)),
    parameterTokens: false,
    photoActionIds: AUTOMATION_PHOTO_ACTIONS.map((action) => action.id),
    photoActionPolicy: {
      'content-aware-fill': 'Requires a valid selection on every target; otherwise record a capability gap.',
      'extract-palette': 'Writes shared workspace swatches rather than a durable per-target image result; keep it out of the replayable batch and record the review limitation.',
      'match-color-to-below': 'Requires compatible raster-layer topology on every target; otherwise record a capability gap.',
    },
    required: [...(schema.required ?? [])],
    stepForms: projectIntentRecipeStepForms(schema),
  };
}

export { projectIntentDisclosesTool };

/** Local-only manifest metadata for a describe response; no provider handle or dispatch authority. */
export function projectIntentCapabilityIndex(): ProjectIntentCapabilityIndexEntry[] {
  return AUTOMATION_LLM_TOOL_MANIFEST.tools.filter(projectIntentDisclosesTool).map((tool) => {
    const classification = projectIntentToolClassification(tool.name);
    const schema = providerPlanningSchema(tool);
    const safeKey = (key: string) => !FORBIDDEN_KEY.test(key) && !/^(?:tool|toolName|confirmed|allowUi|idempotency)$/i.test(key);
    const properties = Object.keys(schema.properties ?? {}).filter(safeKey).slice(0, 12);
    const enums = Object.fromEntries(properties.flatMap((key) => {
      const values = schema.properties?.[key]?.enum;
      return Array.isArray(values) && values.length <= 12 && values.every((value) => typeof value === 'string' || typeof value === 'number')
        ? [[key, values.map(String)]] : [];
    }));
    return {
      toolName: tool.name,
      description: PROJECT_INTENT_SAFE_CAPABILITY_DESCRIPTIONS[tool.name] ?? tool.description,
      classification,
      executable: classification.replay !== 'never',
      argumentHint: {
        closed: schema.additionalProperties === false,
        optional: properties.filter((key) => !(schema.required ?? []).includes(key)),
        required: (schema.required ?? []).filter(safeKey),
        enums,
      },
      ...(tool.name === 'gimpshop.run_project_batch' ? { batchRecipeHint: projectIntentBatchRecipeHint(schema) } : {}),
    };
  });
}

/** One planning-safe contract for the read-only describe turn; never an execution wrapper. */
export function projectIntentDescribeToolResult(toolName: string): ProjectIntentDescribeResult {
  const tool = AUTOMATION_LLM_TOOL_MANIFEST.tools.find((candidate) => candidate.name === toolName);
  if (!tool) return { ok: false, readOnly: true };
  const capability = projectIntentCapabilityIndex().find((entry) => entry.toolName === toolName);
  if (!capability) return { ok: false, readOnly: true };
  return {
    contract: {
      description: capability.description,
      name: toolName,
      parameters: providerPlanningSchema(tool),
    },
    ok: true,
    readOnly: true,
  };
}

export function parseProjectIntentPlanningDto(value: unknown): { errors: string[]; dto: ProjectIntentProviderDto | null } {
  const errors: string[] = [];
  if (!isPlainRecord(value) || !exactKeys(value, ['batchRecipe', 'oneOffActions', 'capabilityGaps'].filter((key) => key !== 'batchRecipe' || Object.prototype.hasOwnProperty.call(value, key)), 'Project Intent DTO', errors)) return { errors, dto: null };
  if (!isDenseArray(value.oneOffActions) || value.oneOffActions.length > MAX_ACTIONS) errors.push('oneOffActions must be a bounded dense array.');
  if (!isDenseArray(value.capabilityGaps) || value.capabilityGaps.length > MAX_GAPS) errors.push('capabilityGaps must be a bounded dense array.');
  const hasBatchRecipe = Object.prototype.hasOwnProperty.call(value, 'batchRecipe');
  const batchRecipe = hasBatchRecipe ? parsePortableObject(value.batchRecipe, 'batchRecipe', errors) : undefined;
  const actions: ProjectIntentProviderActionDto[] = [];
  if (isDenseArray(value.oneOffActions)) value.oneOffActions.forEach((action, index) => {
    const path = `oneOffActions[${index}]`;
    if (!isPlainRecord(action) || !exactKeys(action, ['toolName', 'arguments'], path, errors)) return;
    if (typeof action.toolName !== 'string' || !ONE_OFF_TOOL_NAMES.has(action.toolName)) { errors.push(`${path}.toolName is not an available one-off GIMPshop tool.`); return; }
    const argumentsValue = parsePortableObject(action.arguments, `${path}.arguments`, errors);
    if (!argumentsValue) return;
    const schemaErrors = validateProjectIntentOneOffArguments(action.toolName, argumentsValue);
    if (schemaErrors.length) { errors.push(...schemaErrors.map((error) => `${path} ${error}`)); return; }
    actions.push({ toolName: action.toolName, arguments: argumentsValue });
  });
  const gaps: ProjectIntentProviderGapDto[] = [];
  if (isDenseArray(value.capabilityGaps)) value.capabilityGaps.forEach((gap, index) => {
    const path = `capabilityGaps[${index}]`;
    if (!isPlainRecord(gap) || !exactKeys(gap, ['capability'], path, errors) || !safeText(gap.capability, 512)) { errors.push(`${path}.capability must be bounded portable text.`); return; }
    gaps.push({ capability: gap.capability });
  });
  if (errors.length || actions.length !== (isDenseArray(value.oneOffActions) ? value.oneOffActions.length : 0) || gaps.length !== (isDenseArray(value.capabilityGaps) ? value.capabilityGaps.length : 0)) return { errors, dto: null };
  if (!batchRecipe && actions.length === 0 && gaps.length === 0) return { errors: ['Project Intent DTO must include a batch recipe, one-off action, or capability gap.'], dto: null };
  return { errors: [], dto: { ...(batchRecipe ? { batchRecipe } : {}), oneOffActions: actions, capabilityGaps: gaps } };
}

/** Compiles a provider proposal into the durable local plan, without dispatching any command. */
export function compileProjectIntentPlanningDto(value: unknown, context: ProjectIntentPlanningContext): ProjectIntentPlanningCompileResult {
  const parsed = parseProjectIntentPlanningDto(value);
  if (!parsed.dto) return { errors: parsed.errors, plan: null, nonExecutableActions: [] };
  const errors: string[] = [];
  const actions = parsed.dto.oneOffActions.map((action, index) => {
    const converted = automationToolCallToAgentCommand({ name: action.toolName, arguments: action.arguments });
    if (!converted.result || converted.errors.length) { errors.push(...converted.errors.map((error) => `oneOffActions[${index}] ${error}`)); return null; }
    const classification = projectIntentToolClassification(action.toolName);
    return { id: idFor('action', { index, toolName: action.toolName, arguments: action.arguments }), toolName: action.toolName, arguments: action.arguments, classification };
  });
  if (actions.some((action) => action === null)) return { errors, plan: null, nonExecutableActions: [] };
  let replayableBatch: ProjectIntentPlanV1['replayableBatch'];
  try {
    if (parsed.dto.batchRecipe) {
      const recipe = parsed.dto.batchRecipe as unknown as AutomationRecipe;
      // ADR 0030: the provider path refuses minted-* step types
      // unconditionally, before tag-gated validation — a forged mint
      // provenance tag can never carry mint-only steps through this lane.
      const mintedErrors = automationRecipeMintedStepIngestionErrors(recipe);
      if (mintedErrors.length > 0) return { errors: mintedErrors.map((error) => 'batchRecipe ' + error), plan: null, nonExecutableActions: [] };
      if (!validateAutomationRecipe(recipe).ok) return { errors: ['batchRecipe must be a valid automation recipe.'], plan: null, nonExecutableActions: [] };
      const snapshots = firstReferencedLookPresetIds(recipe).map((presetId) => {
        const preset = OP_PRESETS.find((candidate) => candidate.id === presetId);
        if (!preset) { errors.push(`batchRecipe references unavailable look preset ${presetId}.`); return null; }
        return captureLookPresetSnapshotV1(preset);
      });
      if (snapshots.some((snapshot) => snapshot === null)) return { errors, plan: null, nonExecutableActions: [] };
      replayableBatch = { recipe, lookPresetSnapshots: snapshots.filter((snapshot): snapshot is NonNullable<typeof snapshot> => snapshot !== null), classification: projectIntentToolClassification('gimpshop.run_project_batch') };
    }
    const plan = createProjectIntentPlanV1({ project: context.project, targets: [...context.targets], representativeTargetId: context.representativeTargetId, ...(replayableBatch ? { replayableBatch } : {}), oneOffActions: actions as NonNullable<typeof actions[number]>[], capabilityGaps: parsed.dto.capabilityGaps.map((gap, index) => ({ id: idFor('gap', { index, capability: gap.capability }), capability: gap.capability })) });
    return { errors: [], plan, nonExecutableActions: plan.oneOffActions.filter((action) => action.classification.replay === 'never').map((action) => ({ id: action.id, toolName: action.toolName })) };
  } catch (error) {
    return { errors: [error instanceof Error ? error.message : 'Project intent plan could not be compiled.'], plan: null, nonExecutableActions: [] };
  }
}
