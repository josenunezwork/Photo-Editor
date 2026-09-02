import { assertLookPresetSnapshotCoverage, type LookPresetSnapshotV1 } from './lookPresetSnapshots';
import { type AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import { inspectPortableStringSafety } from '@/lib/automation/core/planningGoalSafety';

export const PROJECT_INTENT_PLAN_V1_KIND = 'gimpshop-project-intent-plan' as const;
export const PROJECT_INTENT_PLAN_V1_VERSION = 1 as const;
export const PROJECT_INTENT_PLAN_V1_MAX_BYTES = 256 * 1024;
const PROJECT_INTENT_PLAN_V1_SIZE_ERROR = 'Project intent plan exceeds the encoded byte limit.';
const PROJECT_INTENT_PLAN_V1_EMPTY_ERROR = 'Project intent plan must include a replayable batch, one-off action, or capability gap.';

export type ProjectIntentScope = 'read' | 'project' | 'active-document' | 'global';
export type ProjectIntentReplay = 'batch-safe' | 'foreground-once' | 'interactive' | 'never';
export type ProjectIntentConsent = 'none' | 'remote-content' | 'confirm-side-effect';
export type ProjectIntentCanary = 'required' | 'not-applicable' | 'unsupported';
export type ProjectIntentRetry = 'safe-before-dispatch' | 'never-after-dispatch';

export interface ProjectIntentCapabilityClassification {
  canary: ProjectIntentCanary;
  consent: ProjectIntentConsent;
  replay: ProjectIntentReplay;
  retry: ProjectIntentRetry;
  scope: ProjectIntentScope;
  toolName: string;
}

export interface ProjectIntentProjectV1 {
  id: string;
  version: number;
}

export interface ProjectIntentTargetV1 {
  id: string;
  /** The Library revision captured at add time, when one exists. */
  version: number | null;
}

export interface ProjectIntentReplayableBatchV1 {
  classification: ProjectIntentCapabilityClassification;
  lookPresetSnapshots: LookPresetSnapshotV1[];
  recipe: AutomationRecipe;
}

export interface ProjectIntentOneOffActionV1 {
  /**
   * Bounded, detached proposal data only. Dispatch must still validate this
   * object against the current local tool schema before any execution.
   */
  arguments: Record<string, unknown>;
  classification: ProjectIntentCapabilityClassification;
  id: string;
  toolName: string;
}

export interface ProjectIntentCapabilityGapV1 {
  capability: string;
  id: string;
}

export interface ProjectIntentPlanV1 {
  capabilityGaps: ProjectIntentCapabilityGapV1[];
  kind: typeof PROJECT_INTENT_PLAN_V1_KIND;
  oneOffActions: ProjectIntentOneOffActionV1[];
  planFingerprint: string;
  project: ProjectIntentProjectV1;
  representativeTargetId: string;
  replayableBatch?: ProjectIntentReplayableBatchV1;
  targets: ProjectIntentTargetV1[];
  version: typeof PROJECT_INTENT_PLAN_V1_VERSION;
}

export type ProjectIntentPlanV1Input = Omit<ProjectIntentPlanV1, 'kind' | 'planFingerprint' | 'version'>;

export interface ProjectIntentPlanParseResult {
  errors: string[];
  plan: ProjectIntentPlanV1 | null;
}

const MAX_ID_CHARS = 128;
const MAX_ACTIONS = 16;
const MAX_CAPABILITY_GAPS = 16;
const MAX_CAPABILITY_CHARS = 512;
const MAX_TARGETS = 1_000;
export const PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS = {
  descriptionChars: 2_048,
  idChars: 128,
  nameChars: 256,
  stepCount: 64,
  stepJsonChars: 8_192,
  tagCount: 16,
  textChars: 4_096,
} as const;
/**
 * Project Intent V1 has no durable per-target selection or layer-topology
 * witness. These actions therefore cannot honestly be classified batch-safe:
 * two require target-local preconditions and one mutates shared workspace
 * swatches rather than producing a per-target output. A future plan version may
 * admit the conditional actions only after it carries and revalidates evidence.
 */
export const PROJECT_INTENT_REPLAYABLE_BATCH_FORBIDDEN_PHOTO_ACTION_IDS = [
  'content-aware-fill',
  'extract-palette',
  'match-color-to-below',
] as const;
const PROJECT_INTENT_REPLAYABLE_BATCH_FORBIDDEN_PHOTO_ACTIONS = new Set<string>(
  PROJECT_INTENT_REPLAYABLE_BATCH_FORBIDDEN_PHOTO_ACTION_IDS,
);
const MAX_RECIPE_STEPS = PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.stepCount;
const MAX_RECIPE_TAGS = PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.tagCount;
const MAX_RECIPE_TEXT = PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.textChars;
const MAX_RECIPE_DESCRIPTION = PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.descriptionChars;
const MAX_RECIPE_NAME = PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.nameChars;
const MAX_RECIPE_ID = PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.idChars;
const MAX_VERSION = Number.MAX_SAFE_INTEGER;
const MAX_ONE_OFF_ARGUMENT_BYTES = 32 * 1024;
const MAX_ONE_OFF_ARGUMENT_DEPTH = 8;
const MAX_ONE_OFF_ARGUMENT_PROPERTIES = 128;
const MAX_ONE_OFF_ARGUMENT_STRING = 4_096;
const MAX_ONE_OFF_ARGUMENT_ERROR_PATH_CHARS = 512;
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const FORBIDDEN_ARGUMENT_KEY = /(?:allow[_-]?ui|confirmed|api[_-]?key|authorization|credential|password|secret|token|prompt|provider(?:[_-]?(?:output|response))?|response|reasoning|thought|pixel|image|data[_-]?(?:url|uri|base64)|base64|blob|bytes|handle)/i;
const FORBIDDEN_ARGUMENT_STRUCTURE_KEY = new Set(['__proto__', 'prototype', 'constructor']);

function classification(
  toolName: string,
  scope: ProjectIntentScope,
  replay: ProjectIntentReplay,
  consent: ProjectIntentConsent,
  canary: ProjectIntentCanary,
  retry: ProjectIntentRetry,
): ProjectIntentCapabilityClassification {
  return { toolName, scope, replay, consent, canary, retry };
}

/** The manifest's 19 canonical tools are deliberately classified here, rather than inferred from labels. */
export const PROJECT_INTENT_CANONICAL_TOOL_CLASSIFICATIONS: readonly ProjectIntentCapabilityClassification[] = [
  classification('gimpshop.get_status', 'read', 'never', 'none', 'not-applicable', 'safe-before-dispatch'),
  classification('gimpshop.list_editor_commands', 'read', 'never', 'none', 'not-applicable', 'safe-before-dispatch'),
  classification('gimpshop.preview_editor_command', 'read', 'never', 'none', 'not-applicable', 'safe-before-dispatch'),
  classification('gimpshop.run_editor_command', 'active-document', 'interactive', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.get_creative_brief_example', 'read', 'never', 'none', 'not-applicable', 'safe-before-dispatch'),
  classification('gimpshop.plan_creative_brief', 'read', 'never', 'none', 'not-applicable', 'safe-before-dispatch'),
  classification('gimpshop.list_task_packs', 'read', 'never', 'none', 'not-applicable', 'safe-before-dispatch'),
  classification('gimpshop.get_task_pack_command', 'read', 'never', 'none', 'not-applicable', 'safe-before-dispatch'),
  classification('gimpshop.run_task_pack', 'global', 'foreground-once', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.create_blank_document', 'global', 'foreground-once', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.create_and_apply_recipe', 'global', 'foreground-once', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.create_and_apply_recipe_variant_queue', 'global', 'foreground-once', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.validate_recipe', 'read', 'never', 'none', 'not-applicable', 'safe-before-dispatch'),
  classification('gimpshop.import_recipe', 'global', 'foreground-once', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.apply_recipe', 'active-document', 'foreground-once', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.apply_photo_action', 'active-document', 'foreground-once', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.apply_recipe_with_variables', 'active-document', 'foreground-once', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.apply_recipe_variant_queue', 'active-document', 'foreground-once', 'confirm-side-effect', 'unsupported', 'never-after-dispatch'),
  classification('gimpshop.run_project_batch', 'project', 'batch-safe', 'confirm-side-effect', 'required', 'safe-before-dispatch'),
];

const classificationsByTool = new Map(PROJECT_INTENT_CANONICAL_TOOL_CLASSIFICATIONS.map((item) => [item.toolName, item]));

/** Unknown and dynamic tools can never acquire batch authority by omission. */
export function projectIntentToolClassification(toolName: string): ProjectIntentCapabilityClassification {
  const known = classificationsByTool.get(toolName);
  return known ? { ...known } : classification(toolName, 'active-document', 'interactive', 'confirm-side-effect', 'unsupported', 'never-after-dispatch');
}

/**
 * Deliberately kept local rather than repointed at `@/lib/automation/guards`
 * (IMP56 B1). It is stricter than that module's `isPlainRecord` on the prototype:
 * the shared tier accepts `Object.create(null)` — the codebase's opaque-DTO idiom —
 * while this one requires `Object.prototype` **exactly**, so a null-prototype bag is
 * rejected. It is also not `isExactDataRecord`: the two are incomparable, because
 * that tier accepts a null prototype but rejects a non-enumerable data property,
 * whereas this one rejects the null prototype and accepts the non-enumerable
 * property. A durable plan is a canonical JSON document; neither shared tier can
 * stand in for this without changing which plans parse.
 */
// eslint-disable-next-line no-restricted-syntax -- deliberately STRICTER than @/lib/automation/guards' isPlainRecord: it requires Object.prototype exactly and so rejects a null-prototype bag, which the shared tier accepts. Folding it in would be a weakening. See the comment above.
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value)).every((descriptor) => 'value' in descriptor);
}

/**
 * The container tier used while walking one-off action arguments: same prototype
 * and symbol rules as {@link isPlainRecord} above, but the descriptor check is
 * deferred to `cloneOneOffArgument`, which inspects each property individually so it
 * can report the offending path. Also deliberately not `@/lib/automation/guards`'s
 * `isPlainRecord`, which accepts a null prototype and own symbol keys that this
 * rejects — repointing it there would weaken the argument boundary.
 */
// eslint-disable-next-line no-restricted-syntax -- deliberately STRICTER than @/lib/automation/guards' isPlainRecord: it requires Object.prototype exactly and so rejects a null-prototype bag, which the shared tier accepts. Folding it in would be a weakening. See the comment above.
function isPlainRecordContainer(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype && Object.getOwnPropertySymbols(value).length === 0;
}

function isDenseArray(value: unknown): value is unknown[] {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && Object.getOwnPropertySymbols(value).length === 0
    && Object.keys(value).length === value.length && Object.keys(value).every((key, index) => key === index.toString())
    && Object.values(Object.getOwnPropertyDescriptors(value)).every((descriptor) => 'value' in descriptor);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], path: string, errors: string[]): boolean {
  const actual = Object.keys(value);
  const extra = actual.filter((key) => !keys.includes(key));
  const missing = keys.filter((key) => !Object.prototype.hasOwnProperty.call(value, key));
  if (extra.length > 0) errors.push(path + ' contains unsupported fields: ' + extra.join(', ') + '.');
  if (missing.length > 0) errors.push(path + ' is missing fields: ' + missing.join(', ') + '.');
  return extra.length === 0 && missing.length === 0;
}

function onlyAllowedKeys(value: Record<string, unknown>, keys: readonly string[], path: string, errors: string[]): boolean {
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  if (extra.length > 0) errors.push(path + ' contains unsupported fields: ' + extra.join(', ') + '.');
  return extra.length === 0;
}

function safeText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= maximum && !UNSAFE_TEXT.test(value);
}

/** Metadata-only plans must not become a side channel for credentials, pixels, or provider transcripts. */
function portableMetadataText(value: unknown, maximum: number): value is string {
  return safeText(value, maximum) && inspectPortableStringSafety(value, maximum).safe;
}

function executableTextContent(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(value)
    && inspectPortableStringSafety(value, maximum).safe;
}

function isBinaryLikeNumericArray(value: unknown[]): boolean {
  return value.length > 0 && value.every((entry) => typeof entry === 'number' && Number.isSafeInteger(entry) && entry >= 0 && entry <= 255);
}

function compactOneOffArgumentPath(path: string): string {
  return path.length <= MAX_ONE_OFF_ARGUMENT_ERROR_PATH_CHARS ? path : path.slice(0, MAX_ONE_OFF_ARGUMENT_ERROR_PATH_CHARS - 1) + '…';
}

function scanPortableMetadata(value: unknown, path: string, errors: string[]): void {
  if (typeof value === 'string') {
    const permitsExecutableWhitespace = /^replayableBatch\.recipe\.steps\[\d+\]\.text\.content$/.test(path);
    if (!(permitsExecutableWhitespace ? executableTextContent(value, MAX_RECIPE_TEXT) : portableMetadataText(value, MAX_RECIPE_TEXT))) errors.push(path + ' contains non-portable sensitive or binary-like payload data.');
    return;
  }
  if (isDenseArray(value)) {
    if (isBinaryLikeNumericArray(value)) { errors.push(path + ' contains a binary-like numeric payload array.'); return; }
    value.forEach((entry, index) => scanPortableMetadata(entry, path + '[' + index.toString() + ']', errors));
    return;
  }
  if (!isPlainRecord(value)) return;
  Object.entries(value).forEach(([key, entry]) => {
    if (FORBIDDEN_ARGUMENT_STRUCTURE_KEY.has(key)) errors.push(path + '.' + key + ' is not permitted in portable metadata.');
    if (FORBIDDEN_ARGUMENT_KEY.test(key)) errors.push(path + '.' + key + ' is not permitted in portable metadata.');
    scanPortableMetadata(entry, path + '.' + key, errors);
  });
}

function cloneOneOffArgument(
  value: unknown,
  path: string,
  depth: number,
  propertyCount: { value: number },
  errors: string[],
): unknown {
  if (depth > MAX_ONE_OFF_ARGUMENT_DEPTH) { errors.push(compactOneOffArgumentPath(path) + ' exceeds the maximum nesting depth.'); return null; }
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) errors.push(compactOneOffArgumentPath(path) + ' must not contain a non-finite number.');
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    if (value.length > MAX_ONE_OFF_ARGUMENT_STRING || UNSAFE_TEXT.test(value) || !inspectPortableStringSafety(value, MAX_ONE_OFF_ARGUMENT_STRING).safe) errors.push(compactOneOffArgumentPath(path) + ' contains unsafe or oversized text.');
    return value;
  }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Object.getOwnPropertySymbols(value).length > 0) { errors.push(compactOneOffArgumentPath(path) + ' must contain JSON-safe plain records, dense arrays, or primitive values only.'); return null; }
    if (value.length > MAX_ONE_OFF_ARGUMENT_PROPERTIES - propertyCount.value) {
      propertyCount.value = MAX_ONE_OFF_ARGUMENT_PROPERTIES + 1;
      errors.push('oneOffActions arguments exceed the property limit.');
      return [];
    }
    const entries: unknown[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, index.toString());
      if (!descriptor || !('value' in descriptor)) { errors.push(compactOneOffArgumentPath(path) + ' must contain JSON-safe plain records, dense arrays, or primitive values only.'); return []; }
      entries.push(descriptor.value);
    }
    if (isBinaryLikeNumericArray(entries)) { errors.push(compactOneOffArgumentPath(path) + ' contains a binary-like numeric payload array.'); return []; }
    return entries.map((entry, index) => {
      propertyCount.value += 1;
      return cloneOneOffArgument(entry, compactOneOffArgumentPath(path + '[' + index.toString() + ']'), depth + 1, propertyCount, errors);
    });
  }
  if (!isPlainRecordContainer(value)) { errors.push(compactOneOffArgumentPath(path) + ' must contain JSON-safe plain records, dense arrays, or primitive values only.'); return null; }
  const result: Record<string, unknown> = {};
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    propertyCount.value += 1;
    if (propertyCount.value > MAX_ONE_OFF_ARGUMENT_PROPERTIES) { errors.push('oneOffActions arguments exceed the property limit.'); return result; }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !('value' in descriptor)) { errors.push(compactOneOffArgumentPath(path) + ' must contain JSON-safe plain records, dense arrays, or primitive values only.'); return result; }
    const entry = descriptor.value;
    const childPath = compactOneOffArgumentPath(path + '.' + key);
    if (FORBIDDEN_ARGUMENT_STRUCTURE_KEY.has(key)) { errors.push(childPath + ' is not permitted in one-off action arguments.'); continue; }
    if (!safeText(key, MAX_ID_CHARS) || FORBIDDEN_ARGUMENT_KEY.test(key)) errors.push(childPath + ' is not permitted in one-off action arguments.');
    result[key] = cloneOneOffArgument(entry, childPath, depth + 1, propertyCount, errors);
  }
  return result;
}

function parseOneOffArguments(value: unknown, path: string, errors: string[]): Record<string, unknown> | null {
  if (!isPlainRecordContainer(value)) { errors.push(path + ' must be a plain object.'); return null; }
  const before = errors.length;
  const cloned = cloneOneOffArgument(value, path, 0, { value: 0 }, errors);
  if (!isPlainRecord(cloned) || errors.length !== before) {
    if (errors.length === before) errors.push(path + ' could not be detached as a JSON-safe object.');
    return null;
  }
  const serialized = canonicalJson(cloned);
  if (new TextEncoder().encode(serialized).byteLength > MAX_ONE_OFF_ARGUMENT_BYTES) { errors.push(path + ' exceeds the serialized byte limit.'); return null; }
  return cloned;
}

function parseProject(value: unknown, path: string, errors: string[]): ProjectIntentProjectV1 | null {
  if (!isPlainRecord(value) || !exactKeys(value, ['id', 'version'], path, errors)) return null;
  if (!safeText(value.id, MAX_ID_CHARS)) errors.push(path + '.id must be bounded safe text.');
  if (typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 0 || value.version > MAX_VERSION) errors.push(path + '.version must be a non-negative safe integer.');
  return safeText(value.id, MAX_ID_CHARS) && typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version >= 0 && value.version <= MAX_VERSION
    ? { id: value.id, version: value.version }
    : null;
}

function parseTarget(value: unknown, path: string, errors: string[]): ProjectIntentTargetV1 | null {
  if (!isPlainRecord(value) || !exactKeys(value, ['id', 'version'], path, errors)) return null;
  if (!safeText(value.id, MAX_ID_CHARS)) errors.push(path + '.id must be bounded safe text.');
  if (value.version !== null && (typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 0 || value.version > MAX_VERSION)) errors.push(path + '.version must be null or a non-negative safe integer.');
  return safeText(value.id, MAX_ID_CHARS) && (value.version === null || (typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version >= 0 && value.version <= MAX_VERSION))
    ? { id: value.id, version: value.version }
    : null;
}

function sameClassification(left: ProjectIntentCapabilityClassification, right: ProjectIntentCapabilityClassification): boolean {
  return left.toolName === right.toolName && left.scope === right.scope && left.replay === right.replay && left.consent === right.consent && left.canary === right.canary && left.retry === right.retry;
}

function parseClassification(value: unknown, toolName: string, path: string, errors: string[]): ProjectIntentCapabilityClassification | null {
  if (!isPlainRecord(value) || !exactKeys(value, ['toolName', 'scope', 'replay', 'consent', 'canary', 'retry'], path, errors)) return null;
  const expected = projectIntentToolClassification(toolName);
  const received: ProjectIntentCapabilityClassification = {
    toolName: typeof value.toolName === 'string' ? value.toolName : '',
    scope: value.scope as ProjectIntentScope,
    replay: value.replay as ProjectIntentReplay,
    consent: value.consent as ProjectIntentConsent,
    canary: value.canary as ProjectIntentCanary,
    retry: value.retry as ProjectIntentRetry,
  };
  if (!sameClassification(received, expected)) errors.push(path + ' must exactly match the conservative classification for ' + toolName + '.');
  return sameClassification(received, expected) ? expected : null;
}

function recipeHasExactShape(recipe: Record<string, unknown>, errors: string[]): boolean {
  const allowed = ['id', 'name', 'description', 'loop', 'tags', 'steps'];
  let valid = exactKeys(recipe, allowed, 'replayableBatch.recipe', errors);
  if (!safeText(recipe.id, MAX_RECIPE_ID) || !safeText(recipe.name, MAX_RECIPE_NAME) || !safeText(recipe.description, MAX_RECIPE_DESCRIPTION)) {
    errors.push('replayableBatch.recipe metadata must be bounded safe text.'); valid = false;
  }
  if (!isDenseArray(recipe.tags) || recipe.tags.length > MAX_RECIPE_TAGS || !recipe.tags.every((tag) => safeText(tag, MAX_RECIPE_TEXT))) { errors.push('replayableBatch.recipe.tags must be a bounded dense string array.'); valid = false; }
  if (!isDenseArray(recipe.steps) || recipe.steps.length === 0 || recipe.steps.length > MAX_RECIPE_STEPS) { errors.push('replayableBatch.recipe.steps must contain 1 through 64 dense steps.'); return false; }
  recipe.steps.forEach((step, index) => {
    if (!isPlainRecord(step) || typeof step.type !== 'string') { errors.push('replayableBatch.recipe.steps[' + index.toString() + '] must be a plain recipe step.'); valid = false; return; }
    const keysByType: Record<string, readonly string[]> = {
      'apply-photo-action': ['type', 'action'], 'apply-look-preset': ['type', 'presetId'], 'apply-layer-style-preset': ['type', 'presetId'], 'apply-text-style-preset': ['type', 'presetId'],
      'add-text-layer': ['type', 'text'], 'set-foreground-color': ['type', 'color'], 'set-background-color': ['type', 'color'], 'resize-canvas': ['type', 'width', 'height', 'anchor'],
      'fit-to-window': ['type'], export: ['type', 'export'], 'operator-note': ['type', 'note'],
    };
    const required = keysByType[step.type];
    if (!required) { errors.push('replayableBatch.recipe.steps[' + index.toString() + '] has an unsupported type.'); valid = false; return; }
    const optional = step.type === 'resize-canvas' ? ['anchor'] : [];
    const actual = Object.keys(step);
    const extras = actual.filter((key) => !required.includes(key));
    const missing = required.filter((key) => !optional.includes(key) && !Object.prototype.hasOwnProperty.call(step, key));
    if (extras.length || missing.length) { errors.push('replayableBatch.recipe.steps[' + index.toString() + '] must not contain unknown fields.'); valid = false; }
    if (step.type === 'export' && (!isPlainRecord(step.export) || !onlyAllowedKeys(step.export, ['background', 'fileSuffix', 'format', 'quality', 'scale'], 'replayableBatch.recipe.steps[' + index.toString() + '].export', errors))) valid = false;
    if (JSON.stringify(step).length > PROJECT_INTENT_REPLAYABLE_RECIPE_LIMITS.stepJsonChars) { errors.push('replayableBatch.recipe.steps[' + index.toString() + '] is too large.'); valid = false; }
  });
  return valid;
}

/** Central import/compile invariant for context-free Project Intent V1 batches. */
function projectIntentReplayableRecipePolicyErrors(recipe: AutomationRecipe): string[] {
  const forbidden = [...new Set(recipe.steps.flatMap((step) => (
    step.type === 'apply-photo-action' && PROJECT_INTENT_REPLAYABLE_BATCH_FORBIDDEN_PHOTO_ACTIONS.has(step.action)
      ? [step.action]
      : []
  )))];
  if (forbidden.length === 0) return [];
  return [
    'replayableBatch.recipe cannot classify these photo actions as batch-safe without durable per-target evidence: '
      + forbidden.join(', ')
      + '. content-aware-fill requires a valid selection on every target; match-color-to-below requires compatible raster-layer topology on every target; extract-palette changes shared workspace swatches instead of producing a durable per-target result. Record capability gaps instead.',
  ];
}

function parseFrozenRecipe(value: unknown, errors: string[]): AutomationRecipe | null {
  if (!isPlainRecord(value) || !recipeHasExactShape(value, errors)) return null;
  const validation = validateAutomationRecipe(value);
  if (!validation.ok) { errors.push(...validation.errors.map((error) => 'replayableBatch.recipe ' + error)); return null; }
  const validatedRecipe = value as unknown as AutomationRecipe;
  const policyErrors = projectIntentReplayableRecipePolicyErrors(validatedRecipe);
  if (policyErrors.length > 0) { errors.push(...policyErrors); return null; }
  const errorCount = errors.length;
  scanPortableMetadata(value, 'replayableBatch.recipe', errors);
  if (errors.length !== errorCount) return null;
  const serialized = JSON.stringify(value);
  if (serialized.includes('{{')) { errors.push('replayableBatch.recipe must be fully bound and contain no parameter tokens.'); return null; }
  return JSON.parse(serialized) as AutomationRecipe;
}

function parseReplayableBatch(value: unknown, errors: string[]): ProjectIntentReplayableBatchV1 | null {
  if (!isPlainRecord(value) || !exactKeys(value, ['recipe', 'lookPresetSnapshots', 'classification'], 'replayableBatch', errors)) return null;
  const recipe = parseFrozenRecipe(value.recipe, errors);
  const classification = parseClassification(value.classification, 'gimpshop.run_project_batch', 'replayableBatch.classification', errors);
  if (!recipe || !classification || classification.replay !== 'batch-safe') return null;
  try {
    const lookPresetSnapshots = assertLookPresetSnapshotCoverage(recipe, value.lookPresetSnapshots);
    return { recipe, lookPresetSnapshots, classification };
  } catch (error) {
    errors.push(error instanceof Error ? error.message : 'replayableBatch.lookPresetSnapshots are invalid.');
    return null;
  }
}

function parseOneOffActions(value: unknown, errors: string[]): ProjectIntentOneOffActionV1[] | null {
  if (!isDenseArray(value) || value.length > MAX_ACTIONS) { errors.push('oneOffActions must be a dense array of at most 16 actions.'); return null; }
  const errorCount = errors.length;
  const seen = new Set<string>();
  const actions: ProjectIntentOneOffActionV1[] = [];
  value.forEach((item, index) => {
    const path = 'oneOffActions[' + index.toString() + ']';
    if (!isPlainRecord(item) || !exactKeys(item, ['id', 'toolName', 'arguments', 'classification'], path, errors) || !safeText(item.id, MAX_ID_CHARS) || !safeText(item.toolName, MAX_ID_CHARS)) { errors.push(path + ' must contain bounded id and toolName.'); return; }
    if (seen.has(item.id)) { errors.push(path + '.id must be unique.'); return; }
    const itemClassification = parseClassification(item.classification, item.toolName, path + '.classification', errors);
    const argumentsValue = parseOneOffArguments(item.arguments, path + '.arguments', errors);
    if (!itemClassification || !argumentsValue) return;
    if (itemClassification.replay === 'batch-safe') { errors.push(path + ' cannot place a batch-safe tool in the one-off lane.'); return; }
    seen.add(item.id); actions.push({ id: item.id, toolName: item.toolName, arguments: argumentsValue, classification: itemClassification });
  });
  if (actions.length !== value.length && errors.length === errorCount) errors.push('oneOffActions contains an invalid action.');
  return errors.length === errorCount && actions.length === value.length ? actions : null;
}

function parseCapabilityGaps(value: unknown, errors: string[]): ProjectIntentCapabilityGapV1[] | null {
  if (!isDenseArray(value) || value.length > MAX_CAPABILITY_GAPS) { errors.push('capabilityGaps must be a dense array of at most 16 gaps.'); return null; }
  const seen = new Set<string>();
  const gaps: ProjectIntentCapabilityGapV1[] = [];
  value.forEach((item, index) => {
    const path = 'capabilityGaps[' + index.toString() + ']';
    if (!isPlainRecord(item) || !exactKeys(item, ['id', 'capability'], path, errors) || !safeText(item.id, MAX_ID_CHARS) || !portableMetadataText(item.capability, MAX_CAPABILITY_CHARS)) { errors.push(path + ' must contain bounded portable capability text.'); return; }
    if (seen.has(item.id)) { errors.push(path + '.id must be unique.'); return; }
    seen.add(item.id); gaps.push({ id: item.id, capability: item.capability });
  });
  return errors.some((error) => error.startsWith('capabilityGaps')) ? null : gaps;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isPlainRecord(value)) return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

function encodedCanonicalBytes(value: unknown): number {
  return new TextEncoder().encode(canonicalJson(value)).byteLength;
}

function fnv1a64(source: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < source.length; index += 1) { hash ^= BigInt(source.charCodeAt(index)); hash = BigInt.asUintN(64, hash * 0x100000001b3n); }
  return hash.toString(16).padStart(16, '0');
}

function unsignedPlan(plan: Omit<ProjectIntentPlanV1, 'planFingerprint'>): Omit<ProjectIntentPlanV1, 'planFingerprint'> { return plan; }

/** Deterministic correlation aid, not an approval, authenticity, or execution token. */
export function buildProjectIntentPlanV1Fingerprint(plan: Omit<ProjectIntentPlanV1, 'planFingerprint'>): string {
  return 'project-intent-plan-v1:' + fnv1a64(canonicalJson(unsignedPlan(plan)));
}

function parsePlan(value: unknown, requireFingerprint: boolean): ProjectIntentPlanParseResult {
  const errors: string[] = [];
  const requiredKeys = requireFingerprint
    ? ['kind', 'version', 'project', 'targets', 'representativeTargetId', 'oneOffActions', 'capabilityGaps', 'planFingerprint']
    : ['project', 'targets', 'representativeTargetId', 'oneOffActions', 'capabilityGaps'];
  const allowedKeys = [...requiredKeys, 'replayableBatch'];
  if (!isPlainRecord(value)) return { errors: ['Project intent plan must be a plain object.'], plan: null };
  const unexpected = Object.keys(value).filter((key) => !allowedKeys.includes(key));
  const missing = requiredKeys.filter((key) => !Object.prototype.hasOwnProperty.call(value, key));
  if (unexpected.length > 0) errors.push('Project intent plan contains unsupported fields: ' + unexpected.join(', ') + '.');
  if (missing.length > 0) errors.push('Project intent plan is missing fields: ' + missing.join(', ') + '.');
  if (errors.length > 0) return { errors, plan: null };
  if (requireFingerprint && (value.kind !== PROJECT_INTENT_PLAN_V1_KIND || value.version !== PROJECT_INTENT_PLAN_V1_VERSION)) errors.push('Project intent plan kind or version is unsupported.');
  const project = parseProject(value.project, 'project', errors);
  if (!isDenseArray(value.targets) || value.targets.length === 0 || value.targets.length > MAX_TARGETS) errors.push('targets must be a dense ordered array with 1 through 1000 targets.');
  const targets = isDenseArray(value.targets) ? value.targets.map((target, index) => parseTarget(target, 'targets[' + index.toString() + ']', errors)) : [];
  const targetIds = new Set<string>();
  targets.forEach((target) => { if (target && targetIds.has(target.id)) errors.push('targets must have unique ids.'); else if (target) targetIds.add(target.id); });
  const representativeTargetId = safeText(value.representativeTargetId, MAX_ID_CHARS) ? value.representativeTargetId : '';
  if (!representativeTargetId || !targetIds.has(representativeTargetId)) errors.push('representativeTargetId must identify one ordered target.');
  const replayableBatch = value.replayableBatch === undefined ? undefined : parseReplayableBatch(value.replayableBatch, errors);
  const oneOffActions = parseOneOffActions(value.oneOffActions, errors);
  const capabilityGaps = parseCapabilityGaps(value.capabilityGaps, errors);
  if (oneOffActions && oneOffActions.some((action) => action.classification.replay === 'batch-safe')) errors.push('One-off actions cannot enter project-batch-v1.');
  const declaresIntentContent = Object.prototype.hasOwnProperty.call(value, 'replayableBatch')
    || (Array.isArray(value.oneOffActions) && value.oneOffActions.length > 0)
    || (Array.isArray(value.capabilityGaps) && value.capabilityGaps.length > 0);
  if (!declaresIntentContent) errors.push(PROJECT_INTENT_PLAN_V1_EMPTY_ERROR);
  if (!project || targets.some((target) => target === null) || !oneOffActions || !capabilityGaps || errors.length > 0) return { errors, plan: null };
  const base = { kind: PROJECT_INTENT_PLAN_V1_KIND, version: PROJECT_INTENT_PLAN_V1_VERSION, project, targets: targets as ProjectIntentTargetV1[], representativeTargetId, ...(replayableBatch ? { replayableBatch } : {}), oneOffActions, capabilityGaps };
  const fingerprint = buildProjectIntentPlanV1Fingerprint(base);
  const plan = { ...base, planFingerprint: fingerprint };
  if (encodedCanonicalBytes(plan) > PROJECT_INTENT_PLAN_V1_MAX_BYTES) return { errors: [...errors, PROJECT_INTENT_PLAN_V1_SIZE_ERROR], plan: null };
  if (requireFingerprint && value.planFingerprint !== fingerprint) return { errors: [...errors, 'planFingerprint does not match the plan contents.'], plan: null };
  return { errors: [], plan };
}

export function createProjectIntentPlanV1(input: ProjectIntentPlanV1Input): ProjectIntentPlanV1 {
  const parsed = parsePlan(input, false);
  if (!parsed.plan) throw new Error(parsed.errors.join(' '));
  return parsed.plan;
}

export function parseProjectIntentPlanV1(value: unknown): ProjectIntentPlanParseResult { return parsePlan(value, true); }

export function parseProjectIntentPlanV1Json(text: string): ProjectIntentPlanParseResult {
  if (new TextEncoder().encode(text).byteLength > PROJECT_INTENT_PLAN_V1_MAX_BYTES) return { errors: [PROJECT_INTENT_PLAN_V1_SIZE_ERROR], plan: null };
  try { return parseProjectIntentPlanV1(JSON.parse(text)); } catch { return { errors: ['Project intent plan JSON could not be parsed.'], plan: null }; }
}

export function serializeProjectIntentPlanV1(plan: ProjectIntentPlanV1): string {
  const parsed = parseProjectIntentPlanV1(plan);
  if (!parsed.plan) throw new Error(parsed.errors.join(' '));
  return canonicalJson(parsed.plan);
}
