/**
 * Validation, cloning, and the JSON parsers.
 *
 * The minted-step grammar lives here rather than in its own module because
 * `validateStep` and `automationRecipeMintedStepIngestionErrors` share the same
 * validators; splitting them would only buy an import cycle.
 */

import type { ExportFormat } from '@/lib/export/exportFormats';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationCanvasAnchor, type AutomationExportBackground, type AutomationLoopKind, type AutomationMintedRecipeStep, type AutomationRecipe, type AutomationRecipeStep, type AutomationRecipeVariableValue, type AutomationTextLayerStep, type AutomationValidationResult } from './recipeTypes';
import { errorMessage } from '@/lib/platform/errors';
import { isRecord } from '@/lib/guards';
import { validateLookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';

const HEX_COLOR_PATTERN = /^#[\da-f]{6}$/i;
// The editor's own range of type sizes (`textStateHelpers.ts`): what a person can type, a recipe can hold.
export const MIN_AUTOMATION_TEXT_FONT_SIZE = 6;
export const MAX_AUTOMATION_TEXT_FONT_SIZE = 2_000;
// Documents are limited to 16,384 px per side; text positions use zero-based pixels.
export const MAX_AUTOMATION_TEXT_POSITION = 16_383;
const VALID_STEP_TYPES = new Set<AutomationRecipeStep['type']>([
  'apply-photo-action',
  'apply-look-preset',
  'apply-layer-style-preset',
  'apply-text-style-preset',
  'add-text-layer',
  'set-foreground-color',
  'set-background-color',
  'resize-canvas',
  'fit-to-window',
  'isolate-subject',
  'export',
  'operator-note',
  'minted-effect-add',
  'minted-adjustment-add',
  'minted-layer-property',
]);

/**
 * ADR 0030: the closed mint provenance tag. It is the same value as the
 * mint's `AGENT_RUN_MINTED_RECIPE_TAG` (defined here to avoid an import
 * cycle; the mint re-exports it). The shared validator refuses `minted-*`
 * steps in any recipe that does not carry it — and every provider/import
 * ingestion path refuses them regardless of the tag, so a forged tag never
 * smuggles minted steps past an ingestion boundary.
 */
export const AUTOMATION_MINTED_RECIPE_TAG = 'agent-run-recipe-mint-v1';
export const AUTOMATION_MINTED_STEP_TYPES = [
  'minted-effect-add',
  'minted-adjustment-add',
  'minted-layer-property',
] as const satisfies readonly AutomationMintedRecipeStep['type'][];
const MINTED_STEP_TYPES = new Set<string>(AUTOMATION_MINTED_STEP_TYPES);
/** Closed, named refusal code every provider-plan/import ingestion path uses for minted steps. */
export const AUTOMATION_MINTED_STEP_INGESTION_ERROR_CODE = 'minted-step-not-ingestible';
const MINTED_OP_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
const MINTED_BLEND_MODE_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const MINTED_PARAM_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const MAX_MINTED_PARAM_COUNT = 32;
const MAX_MINTED_STRING_PARAM_CHARS = 256;
const MAX_MINTED_NUMBER_ARRAY_ITEMS = 32;
const MAX_MINTED_NESTED_RECORD_KEYS = 16;

export function isAutomationMintedStepType(type: string): type is AutomationMintedRecipeStep['type'] {
  return MINTED_STEP_TYPES.has(type);
}

export function isAutomationMintedRecipeStep(step: AutomationRecipeStep): step is AutomationMintedRecipeStep {
  return MINTED_STEP_TYPES.has(step.type);
}

/**
 * ADR 0030 ingestion belt: scans a candidate recipe value for `minted-*` step
 * types and returns one named, closed refusal per finding — unconditionally,
 * before (and independent of) tag validation. Every path that ingests
 * provider output or imported plans calls this (directly or through
 * `parseAutomationRecipeJson`); only trusted device-local stores (the custom
 * recipe library and durable Jobs snapshots) skip it.
 */
export function automationRecipeMintedStepIngestionErrors(value: unknown): string[] {
  if (!isRecord(value) || !Array.isArray(value.steps)) {
    return [];
  }

  const errors: string[] = [];

  value.steps.forEach((step, index) => {
    if (isRecord(step) && typeof step.type === 'string' && MINTED_STEP_TYPES.has(step.type)) {
      errors.push(
        AUTOMATION_MINTED_STEP_INGESTION_ERROR_CODE + ': steps[' + index.toString() + '] uses the reserved step type "'
        + step.type + '". Minted agent-run steps are created only by the local mint from a reviewed interactive run; provider plans and imported recipes cannot carry them.',
      );
    }
    if (isRecord(step) && step.type === 'apply-look-preset' && (Object.prototype.hasOwnProperty.call(step, 'snapshot') || Object.prototype.hasOwnProperty.call(step, 'snapshotDigest'))) {
      errors.push('captured-look-step-not-ingestible: steps[' + index.toString() + '] carries a local history look snapshot. Provider plans and imported recipes cannot supply captured look semantics.');
    }
  });

  return errors;
}
const VALID_PHOTO_ACTIONS = new Set<string>(AUTOMATION_PHOTO_ACTIONS.map((action) => action.id));
const VALID_LOOP_KINDS = new Set<AutomationLoopKind>([
  'social-variants',
  'product-cleanup',
  'thumbnail-cover',
  'watermark-branding',
  'proofing-handoff',
]);
const VALID_EXPORT_FORMATS = new Set<ExportFormat>(['png', 'jpeg', 'webp', 'avif', 'tiff', 'bmp', 'pdf']);
const VALID_EXPORT_BACKGROUNDS = new Set<AutomationExportBackground>(['transparent', 'white', 'black']);
const VALID_TEXT_ALIGNS = new Set<NonNullable<AutomationTextLayerStep['align']>>(['left', 'center', 'right']);
export const PARAMETER_ID_PATTERN = /^[a-z][a-z0-9._-]*$/i;
const PARAMETER_TOKEN_PATTERN = /{{\s*([a-z][a-z0-9._-]*)\s*}}/gi;
const VALID_ANCHORS = new Set<AutomationCanvasAnchor>([
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right',
]);
function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isTemplateString(value: unknown): value is string {
  return typeof value === 'string' && /{{\s*[a-z][a-z0-9._-]*\s*}}/i.test(value);
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isFiniteNumberInRange(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
}

function validateExactObjectKeys(value: Record<string, unknown>, allowedKeys: readonly string[], path: string, errors: string[]): void {
  const allowed = new Set(allowedKeys);

  Object.keys(value).forEach((key) => {
    if (!allowed.has(key)) {
      errors.push(path + '.' + key + ' is not supported.');
    }
  });
}

function validateHexColor(value: unknown, path: string, errors: string[], options: { allowTemplate: boolean } = { allowTemplate: false }): void {
  if (options.allowTemplate && isTemplateString(value)) {
    return;
  }

  if (typeof value !== 'string' || !HEX_COLOR_PATTERN.test(value)) {
    errors.push(path + ' must be a 6-digit hex color like #3b82f6.');
  }
}

function validateRecipeParameters(parameters: unknown, errors: string[]): void {
  if (parameters === undefined) {
    return;
  }

  if (!Array.isArray(parameters)) {
    errors.push('parameters must be an array when provided.');
    return;
  }

  const ids = new Set<string>();

  parameters.forEach((parameter, index) => {
    const path = 'parameters[' + index.toString() + ']';

    if (!isRecord(parameter)) {
      errors.push(path + ' must be an object.');
      return;
    }

    if (!isNonEmptyString(parameter.id) || !PARAMETER_ID_PATTERN.test(parameter.id)) {
      errors.push(path + '.id must use letters, numbers, dots, underscores, or dashes and start with a letter.');
    } else if (ids.has(parameter.id)) {
      errors.push(path + '.id must be unique.');
    } else {
      ids.add(parameter.id);
    }

    if (!isNonEmptyString(parameter.label)) {
      errors.push(path + '.label must be a non-empty string.');
    }
    if (parameter.description !== undefined && typeof parameter.description !== 'string') {
      errors.push(path + '.description must be a string.');
    }
    if (parameter.defaultValue !== undefined && typeof parameter.defaultValue !== 'string') {
      errors.push(path + '.defaultValue must be a string.');
    }
    if (parameter.required !== undefined && typeof parameter.required !== 'boolean') {
      errors.push(path + '.required must be a boolean.');
    }
  });
}

function validateStep(step: unknown, index: number, errors: string[]): void {
  const path = 'steps[' + index.toString() + ']';

  if (!isRecord(step)) {
    errors.push(path + ' must be an object.');
    return;
  }

  const type = step.type;

  if (typeof type !== 'string' || !VALID_STEP_TYPES.has(type as AutomationRecipeStep['type'])) {
    errors.push(path + '.type is not a supported automation step.');
    return;
  }

  if ((type === 'apply-look-preset' || type === 'apply-layer-style-preset' || type === 'apply-text-style-preset') && !isNonEmptyString(step.presetId)) {
    errors.push(path + '.presetId must be a non-empty string.');
  }

  if (type === 'isolate-subject') {
    validateExactObjectKeys(step, ['type'], path, errors);
    if (index !== 0) errors.push(path + ' subject isolation must be the first step, before any mutation or export.');
  }

  if (type === 'apply-look-preset') {
    validateExactObjectKeys(step, ['type', 'presetId', 'snapshot', 'snapshotDigest'], path, errors);
    const hasSnapshot = step.snapshot !== undefined || step.snapshotDigest !== undefined;
    if (hasSnapshot) {
      if (step.snapshot === undefined || typeof step.snapshotDigest !== 'string' || !/^[a-f0-9]{64}$/.test(step.snapshotDigest)) {
        errors.push(path + ' captured look snapshots require a snapshot and SHA-256 digest.');
      } else {
        const validated = validateLookPresetSnapshotV1(step.snapshot);
        if (!validated.snapshot || validated.snapshot.id !== step.presetId) errors.push(path + ' captured look snapshot is invalid or does not match presetId.');
      }
    }
  }

  if (type === 'apply-photo-action' && (typeof step.action !== 'string' || !VALID_PHOTO_ACTIONS.has(step.action))) {
    errors.push(path + '.action is not a supported photo action.');
  }

  if ((type === 'set-foreground-color' || type === 'set-background-color')) {
    validateHexColor(step.color, path + '.color', errors, { allowTemplate: true });
  }

  if (type === 'add-text-layer') {
    validateExactObjectKeys(step, ['type', 'text'], path, errors);

    if (!isRecord(step.text)) {
      errors.push(path + '.text must be an object.');
    } else {
      validateExactObjectKeys(step.text, ['align', 'bold', 'color', 'content', 'fontSize', 'italic', 'name', 'position'], path + '.text', errors);

      if (!isNonEmptyString(step.text.content)) {
        errors.push(path + '.text.content must be non-empty.');
      }
      if (step.text.name !== undefined && !isNonEmptyString(step.text.name)) {
        errors.push(path + '.text.name must be a non-empty string when provided.');
      }
      if (step.text.align !== undefined && (typeof step.text.align !== 'string' || !VALID_TEXT_ALIGNS.has(step.text.align as NonNullable<AutomationTextLayerStep['align']>))) {
        errors.push(path + '.text.align must be left, center, or right.');
      }
      if (step.text.color !== undefined) {
        validateHexColor(step.text.color, path + '.text.color', errors, { allowTemplate: true });
      }
      if (step.text.fontSize !== undefined && !isFiniteNumberInRange(step.text.fontSize, MIN_AUTOMATION_TEXT_FONT_SIZE, MAX_AUTOMATION_TEXT_FONT_SIZE)) {
        errors.push(path + '.text.fontSize must be a finite number between ' + MIN_AUTOMATION_TEXT_FONT_SIZE.toString() + ' and ' + MAX_AUTOMATION_TEXT_FONT_SIZE.toString() + '.');
      }
      if (step.text.bold !== undefined && typeof step.text.bold !== 'boolean') {
        errors.push(path + '.text.bold must be a boolean.');
      }
      if (step.text.italic !== undefined && typeof step.text.italic !== 'boolean') {
        errors.push(path + '.text.italic must be a boolean.');
      }
      if (step.text.position !== undefined) {
        if (!isRecord(step.text.position)) {
          errors.push(path + '.text.position must be an object.');
        } else {
          validateExactObjectKeys(step.text.position, ['x', 'y'], path + '.text.position', errors);

          if (!isFiniteNumberInRange(step.text.position.x, 0, MAX_AUTOMATION_TEXT_POSITION)) {
            errors.push(path + '.text.position.x must be a finite pixel coordinate between 0 and 16383.');
          }
          if (!isFiniteNumberInRange(step.text.position.y, 0, MAX_AUTOMATION_TEXT_POSITION)) {
            errors.push(path + '.text.position.y must be a finite pixel coordinate between 0 and 16383.');
          }
        }
      }
    }
  }

  if (type === 'resize-canvas') {
    if (!isPositiveFiniteNumber(step.width) || !isPositiveFiniteNumber(step.height)) {
      errors.push(path + ' width and height must be positive numbers.');
    }
    if (step.anchor !== undefined && (typeof step.anchor !== 'string' || !VALID_ANCHORS.has(step.anchor as AutomationCanvasAnchor))) {
      errors.push(path + '.anchor is not supported.');
    }
  }

  if (type === 'export') {
    if (!isRecord(step.export)) {
      errors.push(path + '.export must be an object.');
    } else {
      if (!isNonEmptyString(step.export.fileSuffix)) {
        errors.push(path + '.export.fileSuffix must be non-empty.');
      }
      if (typeof step.export.format !== 'string' || !VALID_EXPORT_FORMATS.has(step.export.format as ExportFormat)) {
        errors.push(path + '.export.format is not supported.');
      }
      if (step.export.background !== undefined && (typeof step.export.background !== 'string' || !VALID_EXPORT_BACKGROUNDS.has(step.export.background as AutomationExportBackground))) {
        errors.push(path + '.export.background is not supported.');
      }
      if (step.export.preset !== undefined && step.export.preset !== 'web' && step.export.preset !== 'full-quality') errors.push(path + '.export.preset is not supported.');
      if (step.export.metadataPolicy !== undefined && !['keep', 'strip-location', 'strip-all'].includes(String(step.export.metadataPolicy))) errors.push(path + '.export.metadataPolicy is not supported.');
      if (step.export.resize !== undefined) {
        const resize = step.export.resize;
        if (!isRecord(resize) || !['long-edge', 'percent', 'pixels'].includes(String(resize.mode))
          || Object.keys(resize).some((key) => !(resize.mode === 'pixels' ? ['mode', 'width', 'height'] : ['mode', 'value']).includes(key))) {
          errors.push(path + '.export.resize is not supported.');
        } else if (resize.mode === 'pixels'
          ? !isPositiveFiniteNumber(resize.width) || !Number.isInteger(resize.width) || !isPositiveFiniteNumber(resize.height) || !Number.isInteger(resize.height)
          : !isPositiveFiniteNumber(resize.value)) errors.push(path + '.export.resize must have a positive size.');
      }
      if (step.export.scale !== undefined && !isPositiveFiniteNumber(step.export.scale)) {
        errors.push(path + '.export.scale must be a positive number.');
      }
      if (step.export.quality !== undefined && (typeof step.export.quality !== 'number' || !Number.isFinite(step.export.quality) || step.export.quality <= 0 || step.export.quality > 1)) {
        errors.push(path + '.export.quality must be between 0 and 1.');
      }
    }
  }

  if (type === 'operator-note' && !isNonEmptyString(step.note)) {
    errors.push(path + '.note must be non-empty.');
  }

  if (type === 'minted-effect-add' || type === 'minted-adjustment-add') {
    validateExactObjectKeys(step, ['type', 'op', 'scope', 'params', 'opacityBps'], path, errors);
    validateMintedOp(step.op, path, errors);
    if (step.scope !== 'document' && step.scope !== 'layer') {
      errors.push(path + '.scope must be document or layer.');
    }
    if (step.params !== undefined) {
      validateMintedParams(step.params, path + '.params', errors);
    }
    validateMintedOpacityBps(step.opacityBps, path, errors);
  }

  if (type === 'minted-layer-property') {
    validateExactObjectKeys(step, ['type', 'visible', 'opacityBps', 'blendMode'], path, errors);
    if (step.visible === undefined && step.opacityBps === undefined && step.blendMode === undefined) {
      errors.push(path + ' must set at least one of visible, opacityBps, or blendMode.');
    }
    if (step.visible !== undefined && typeof step.visible !== 'boolean') {
      errors.push(path + '.visible must be a boolean.');
    }
    validateMintedOpacityBps(step.opacityBps, path, errors);
    if (step.blendMode !== undefined && (typeof step.blendMode !== 'string' || !MINTED_BLEND_MODE_PATTERN.test(step.blendMode))) {
      errors.push(path + '.blendMode must be a closed lowercase blend-mode id.');
    }
  }
}

function validateMintedOp(value: unknown, path: string, errors: string[]): void {
  if (typeof value !== 'string' || !MINTED_OP_PATTERN.test(value)) {
    errors.push(path + '.op must be a closed lowercase operation id.');
  }
}

function validateMintedOpacityBps(value: unknown, path: string, errors: string[]): void {
  if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 10_000)) {
    errors.push(path + '.opacityBps must be an integer between 0 and 10000.');
  }
}

/** Frozen reviewed values only: bounded, JSON-plain, and never parameter tokens. */
function validateMintedParams(value: unknown, path: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(path + ' must be an object.');
    return;
  }

  const entries = Object.entries(value);

  if (entries.length > MAX_MINTED_PARAM_COUNT) {
    errors.push(path + ' must contain at most ' + MAX_MINTED_PARAM_COUNT.toString() + ' entries.');
    return;
  }

  entries.forEach(([key, entry]) => {
    if (!MINTED_PARAM_KEY_PATTERN.test(key)) {
      errors.push(path + ' contains an unsupported parameter key.');
      return;
    }
    validateMintedParamValue(entry, path + '.' + key, errors);
  });
}

function validateMintedParamValue(value: unknown, path: string, errors: string[]): void {
  if (typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) errors.push(path + ' must be a finite number.');
    return;
  }
  if (typeof value === 'string') {
    if (value.length > MAX_MINTED_STRING_PARAM_CHARS || isTemplateString(value)) {
      errors.push(path + ' must be a short literal string without parameter tokens.');
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_MINTED_NUMBER_ARRAY_ITEMS || !value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))) {
      errors.push(path + ' must be a bounded array of finite numbers.');
    }
    return;
  }
  if (isRecord(value)) {
    const nested = Object.entries(value);
    if (nested.length > MAX_MINTED_NESTED_RECORD_KEYS) {
      errors.push(path + ' must contain at most ' + MAX_MINTED_NESTED_RECORD_KEYS.toString() + ' entries.');
      return;
    }
    nested.forEach(([key, entry]) => {
      if (!MINTED_PARAM_KEY_PATTERN.test(key) || !isRecord(entry)) {
        errors.push(path + '.' + key + ' must be a bounded record.');
        return;
      }
      const leaves = Object.entries(entry);
      if (leaves.length > MAX_MINTED_NESTED_RECORD_KEYS) {
        errors.push(path + '.' + key + ' must contain at most ' + MAX_MINTED_NESTED_RECORD_KEYS.toString() + ' entries.');
        return;
      }
      leaves.forEach(([leafKey, leaf]) => {
        if (!MINTED_PARAM_KEY_PATTERN.test(leafKey) || !(typeof leaf === 'boolean' || (typeof leaf === 'number' && Number.isFinite(leaf)))) {
          errors.push(path + '.' + key + '.' + leafKey + ' must be a finite number or boolean.');
        }
      });
    });
    return;
  }
  errors.push(path + ' must be a number, boolean, string, number array, or bounded record.');
}

export function validateAutomationRecipe(value: unknown): AutomationValidationResult {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return { ok: false, errors: ['Recipe must be an object.'] };
  }

  if (!isNonEmptyString(value.id)) {
    errors.push('id must be a non-empty string.');
  }
  if (!isNonEmptyString(value.name)) {
    errors.push('name must be a non-empty string.');
  }
  if (!isNonEmptyString(value.description)) {
    errors.push('description must be a non-empty string.');
  }
  if (typeof value.loop !== 'string') {
    errors.push('loop must be a string.');
  } else if (!VALID_LOOP_KINDS.has(value.loop as AutomationLoopKind)) {
    errors.push('loop must be one of the supported designer loop kinds.');
  }
  if (!Array.isArray(value.tags) || !value.tags.every(isNonEmptyString)) {
    errors.push('tags must be an array of strings.');
  }
  validateRecipeParameters(value.parameters, errors);
  if (!Array.isArray(value.steps) || value.steps.length === 0) {
    errors.push('steps must be a non-empty array.');
  } else {
    value.steps.forEach((step, index) => validateStep(step, index, errors));
    // ADR 0030: minted steps are valid only under the closed mint provenance
    // tag. This gate is the library/batch-lane check; ingestion paths for
    // provider output and imports additionally refuse minted steps outright,
    // so this tag is required but never sufficient to import them.
    const hasMintedStep = value.steps.some((step) => isRecord(step) && typeof step.type === 'string' && MINTED_STEP_TYPES.has(step.type));
    if (hasMintedStep && !(Array.isArray(value.tags) && value.tags.includes(AUTOMATION_MINTED_RECIPE_TAG))) {
      errors.push('minted-* steps require the ' + AUTOMATION_MINTED_RECIPE_TAG + ' mint provenance tag.');
    }
  }

  return { ok: errors.length === 0, errors };
}

type AutomationRecipeJsonValue = boolean | null | number | string | AutomationRecipeJsonValue[] | { [key: string]: AutomationRecipeJsonValue };

const AUTOMATION_RECIPE_CLONE_ERROR = 'Automation recipe clone rejected non-JSON data.';

function isArrayIndexKey(key: string, length: number): boolean {
  const index = Number(key);

  return Number.isInteger(index) && index >= 0 && index < length && String(index) === key;
}

function cloneAutomationRecipeJsonValue(
  value: unknown,
  ancestors: WeakSet<object>,
  arrayEntry: boolean,
): AutomationRecipeJsonValue | undefined {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol') {
    return arrayEntry ? null : undefined;
  }

  if (typeof value !== 'object' || ancestors.has(value)) {
    throw new Error(AUTOMATION_RECIPE_CLONE_ERROR);
  }

  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
      const length = lengthDescriptor?.value;

      if (
        !lengthDescriptor
        || !('value' in lengthDescriptor)
        || typeof length !== 'number'
        || !Number.isSafeInteger(length)
        || length < 0
      ) {
        throw new Error(AUTOMATION_RECIPE_CLONE_ERROR);
      }

      const entries = new Map<number, PropertyDescriptor>();

      for (const key of Object.keys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);

        if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
          throw new Error(AUTOMATION_RECIPE_CLONE_ERROR);
        }
        if (isArrayIndexKey(key, length)) {
          entries.set(Number(key), descriptor);
        }
      }

      if (entries.size !== length) {
        throw new Error(AUTOMATION_RECIPE_CLONE_ERROR);
      }

      const cloned: AutomationRecipeJsonValue[] = [];

      for (let index = 0; index < length; index += 1) {
        const descriptor = entries.get(index);

        if (!descriptor) {
          throw new Error(AUTOMATION_RECIPE_CLONE_ERROR);
        }
        cloned.push(cloneAutomationRecipeJsonValue(descriptor.value, ancestors, true) ?? null);
      }

      return cloned;
    }

    const prototype = Object.getPrototypeOf(value);

    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error(AUTOMATION_RECIPE_CLONE_ERROR);
    }

    const cloned: { [key: string]: AutomationRecipeJsonValue } = {};

    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);

      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
        throw new Error(AUTOMATION_RECIPE_CLONE_ERROR);
      }

      const clonedValue = cloneAutomationRecipeJsonValue(descriptor.value, ancestors, false);

      if (clonedValue !== undefined) {
        Object.defineProperty(cloned, key, {
          configurable: true,
          enumerable: true,
          value: clonedValue,
          writable: true,
        });
      }
    }

    return cloned;
  } finally {
    ancestors.delete(value);
  }
}

export function cloneAutomationRecipe(recipe: AutomationRecipe): AutomationRecipe {
  try {
    const cloned = cloneAutomationRecipeJsonValue(recipe, new WeakSet<object>(), false);

    if (!cloned || Array.isArray(cloned) || typeof cloned !== 'object') {
      throw new Error(AUTOMATION_RECIPE_CLONE_ERROR);
    }

    return cloned as unknown as AutomationRecipe;
  } catch {
    throw new Error(AUTOMATION_RECIPE_CLONE_ERROR);
  }
}

function recipeIdBase(id: string): string {
  const base = id.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');

  return base || 'custom-recipe';
}

function uniqueRecipeId(id: string, recipes: readonly Pick<AutomationRecipe, 'id'>[]): string {
  const ids = new Set(recipes.map((recipe) => recipe.id));
  const base = recipeIdBase(id);

  if (!ids.has(base)) {
    return base;
  }

  let index = 2;
  let candidate = base + '-' + index.toString();

  while (ids.has(candidate)) {
    index += 1;
    candidate = base + '-' + index.toString();
  }

  return candidate;
}

export function automationRecipeWithUniqueId(
  recipe: AutomationRecipe,
  existingRecipes: readonly Pick<AutomationRecipe, 'id'>[],
): AutomationRecipe {
  const cloned = cloneAutomationRecipe(recipe);

  return {
    ...cloned,
    id: uniqueRecipeId(cloned.id, existingRecipes),
  };
}

/**
 * The ingestion parse. Every provider-output and import lane (agent command
 * inbox, browser bridge, tool calls, AI Treatment artifacts, Full Project
 * plans, hand-pasted recipe JSON) reaches recipes through this function, so
 * ADR 0030's unconditional minted-step refusal lives here: a `minted-*` step
 * refuses with the named `minted-step-not-ingestible` code even when the mint
 * provenance tag is forged. Trusted device-local stores use
 * `parseStoredAutomationRecipeJson` instead.
 */
export function parseAutomationRecipeJson(text: string): { errors: string[]; recipe: AutomationRecipe | null } {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      errors: [errorMessage(error, 'Recipe JSON could not be parsed.')],
      recipe: null,
    };
  }

  const mintedErrors = automationRecipeMintedStepIngestionErrors(parsed);

  if (mintedErrors.length > 0) {
    return { errors: mintedErrors, recipe: null };
  }

  return parseTrustedAutomationRecipeValue(parsed);
}

/**
 * ADR 0030 trusted-store parse: identical validation (including the mint
 * provenance tag gate) but without the ingestion refusal, so genuinely minted
 * recipes survive the custom recipe library and durable Jobs snapshot
 * round-trips. Never call this on provider output or imported JSON.
 */
export function parseStoredAutomationRecipeJson(text: string): { errors: string[]; recipe: AutomationRecipe | null } {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      errors: [errorMessage(error, 'Recipe JSON could not be parsed.')],
      recipe: null,
    };
  }

  return parseTrustedAutomationRecipeValue(parsed);
}

function parseTrustedAutomationRecipeValue(parsed: unknown): { errors: string[]; recipe: AutomationRecipe | null } {
  const validation = validateAutomationRecipe(parsed);

  if (!validation.ok) {
    return { errors: validation.errors, recipe: null };
  }

  return { errors: [], recipe: cloneAutomationRecipe(parsed as AutomationRecipe) };
}

export function stringValue(value: AutomationRecipeVariableValue): string {
  return String(value);
}

function collectRecipeTokenIds(value: unknown, ids: Set<string>): void {
  if (typeof value === 'string') {
    for (const match of value.matchAll(PARAMETER_TOKEN_PATTERN)) {
      if (match[1]) {
        ids.add(match[1]);
      }
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => collectRecipeTokenIds(item, ids));
    return;
  }

  if (isRecord(value)) {
    Object.values(value).forEach((item) => collectRecipeTokenIds(item, ids));
  }
}

export function recipeTokenIds(recipe: AutomationRecipe): string[] {
  const ids = new Set<string>();

  collectRecipeTokenIds(recipe, ids);

  return Array.from(ids).sort((a, b) => a.localeCompare(b));
}

export function replaceRecipeTokens(value: unknown, variables: Record<string, string>, missingIds: Set<string>): unknown {
  if (typeof value === 'string') {
    return value.replace(PARAMETER_TOKEN_PATTERN, (_token, id: string) => {
      if (!Object.prototype.hasOwnProperty.call(variables, id)) {
        missingIds.add(id);
        return '';
      }

      return variables[id] ?? '';
    });
  }

  if (Array.isArray(value)) {
    return value.map((item) => replaceRecipeTokens(item, variables, missingIds));
  }

  if (isRecord(value)) {
    const next: Record<string, unknown> = {};

    Object.entries(value).forEach(([key, item]) => {
      next[key] = replaceRecipeTokens(item, variables, missingIds);
    });

    return next;
  }

  return value;
}
