import { isRecord } from '@/lib/guards';

import { AI_TREATMENT_PORTABLE_LOOK_IDS, AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS } from './aiTreatmentPlan';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationCanvasAnchor, type AutomationPhotoActionId, type AutomationRecipe, type AutomationRecipeStep, type AutomationTextLayerStep } from '@/lib/automation/recipe/recipeTypes';

export const AI_TREATMENT_PROVIDER_RECIPE_ID = 'ai-treatment';
export const AI_TREATMENT_PROVIDER_RECIPE_NAME = 'AI Treatment';
export const AI_TREATMENT_PROVIDER_RECIPE_DESCRIPTION = 'Apply a reviewed AI treatment and export a PNG copy.';
export const AI_TREATMENT_PROVIDER_RECIPE_TAGS = ['ai-treatment'] as const;

const MAX_DIMENSION = 16_384;
const MAX_STEPS = 64;
const MAX_TEXT_CONTENT = 16_384;
const MAX_TEXT_NAME = 512;
/** The editor's largest type size, as in a recipe (`recipeValidation.ts`). */
const MAX_TEXT_FONT_SIZE = 2_000;
const anchors = new Set(['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right']);
const aligns = new Set(['left', 'center', 'right']);
const safePhotoActionIds = new Set<AutomationPhotoActionId>(AUTOMATION_PHOTO_ACTIONS
  .map((action) => action.id)
  .filter((id) => !AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS.includes(id as typeof AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS[number])));
const portableLookIds = new Set<string>(AI_TREATMENT_PORTABLE_LOOK_IDS);

export const AI_TREATMENT_PROVIDER_DTO_SCHEMA = {
  additionalProperties: false,
  properties: {
    lookPresetIds: { type: 'array', minItems: 0, maxItems: 1, items: { type: 'string', enum: [...AI_TREATMENT_PORTABLE_LOOK_IDS] } },
    photoActionIds: { type: 'array', minItems: 0, maxItems: MAX_STEPS, items: { type: 'string', enum: [...safePhotoActionIds] } },
    resizeSteps: {
      type: 'array', minItems: 0, maxItems: 1, items: {
        type: 'object', additionalProperties: false, required: ['height', 'width'], properties: {
          anchor: { type: 'string', enum: [...anchors] },
          height: { type: 'integer', minimum: 1, maximum: MAX_DIMENSION },
          width: { type: 'integer', minimum: 1, maximum: MAX_DIMENSION },
        },
      },
    },
    textLayers: {
      type: 'array', minItems: 0, maxItems: MAX_STEPS, items: {
        type: 'object', additionalProperties: false, required: ['content'], properties: {
          align: { type: 'string', enum: ['left', 'center', 'right'] },
          bold: { type: 'boolean' },
          color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
          content: { type: 'string', minLength: 1, maxLength: MAX_TEXT_CONTENT, pattern: '.*\\S.*' },
          fontSize: { type: 'number', minimum: 6, maximum: MAX_TEXT_FONT_SIZE },
          italic: { type: 'boolean' },
          name: { type: 'string', minLength: 1, maxLength: MAX_TEXT_NAME, pattern: '.*\\S.*' },
          position: { type: 'object', additionalProperties: false, required: ['x', 'y'], properties: { x: { type: 'integer', minimum: 0, maximum: 16383 }, y: { type: 'integer', minimum: 0, maximum: 16383 } } },
        },
      },
    },
  },
  required: ['resizeSteps', 'photoActionIds', 'lookPresetIds', 'textLayers'],
  type: 'object',
} as const;

function exactKeys(value: Record<string, unknown>, keys: readonly string[], path: string, errors: string[]): void {
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  if (extra.length > 0) errors.push(path + ' contains unsupported fields: ' + extra.join(', ') + '.');
}

function finiteInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function parseTextLayer(value: unknown, path: string, errors: string[]): AutomationTextLayerStep | null {
  if (!isRecord(value)) { errors.push(path + ' must be an object.'); return null; }
  exactKeys(value, ['align', 'bold', 'color', 'content', 'fontSize', 'italic', 'name', 'position'], path, errors);
  if (typeof value.content !== 'string' || value.content.length === 0 || value.content.length > MAX_TEXT_CONTENT || value.content.trim().length === 0) errors.push(path + '.content must be non-empty text of at most ' + MAX_TEXT_CONTENT.toString() + ' characters.');
  if (value.name !== undefined && (typeof value.name !== 'string' || value.name.length === 0 || value.name.length > MAX_TEXT_NAME || value.name.trim().length === 0)) errors.push(path + '.name must be non-empty text of at most ' + MAX_TEXT_NAME.toString() + ' characters.');
  if (value.align !== undefined && (typeof value.align !== 'string' || !aligns.has(value.align))) errors.push(path + '.align must be left, center, or right.');
  if (value.color !== undefined && (typeof value.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value.color))) errors.push(path + '.color must be a six-digit hex color.');
  if (value.fontSize !== undefined && (typeof value.fontSize !== 'number' || !Number.isFinite(value.fontSize) || value.fontSize < 6 || value.fontSize > MAX_TEXT_FONT_SIZE)) errors.push(path + '.fontSize must be a finite number from 6 through ' + MAX_TEXT_FONT_SIZE.toString() + '.');
  if (value.bold !== undefined && typeof value.bold !== 'boolean') errors.push(path + '.bold must be a boolean.');
  if (value.italic !== undefined && typeof value.italic !== 'boolean') errors.push(path + '.italic must be a boolean.');
  let position: { x: number; y: number } | undefined;
  if (value.position !== undefined) {
    if (!isRecord(value.position)) errors.push(path + '.position must be an object.');
    else {
      exactKeys(value.position, ['x', 'y'], path + '.position', errors);
      if (!finiteInteger(value.position.x, 0, 16_383) || !finiteInteger(value.position.y, 0, 16_383)) errors.push(path + '.position.x and .y must be integer pixels from 0 through 16383.');
      else position = { x: value.position.x, y: value.position.y };
    }
  }
  if (errors.some((error) => error.startsWith(path))) return null;
  return { ...(value.align !== undefined ? { align: value.align as AutomationTextLayerStep['align'] } : {}), ...(value.bold !== undefined ? { bold: value.bold as boolean } : {}), ...(value.color !== undefined ? { color: value.color as string } : {}), content: value.content as string, ...(value.fontSize !== undefined ? { fontSize: value.fontSize as number } : {}), ...(value.italic !== undefined ? { italic: value.italic as boolean } : {}), ...(value.name !== undefined ? { name: value.name as string } : {}), ...(position ? { position } : {}) };
}

/** Parse the closed provider DTO and attach all replay-critical metadata locally. */
export function parseAiTreatmentPlanningDto(value: unknown): { errors: string[]; recipe: AutomationRecipe | null } {
  const errors: string[] = [];
  if (!isRecord(value)) return { errors: ['AI Treatment DTO must be an object.'], recipe: null };
  exactKeys(value, ['resizeSteps', 'photoActionIds', 'lookPresetIds', 'textLayers'], 'AI Treatment DTO', errors);
  const arrays = ['resizeSteps', 'photoActionIds', 'lookPresetIds', 'textLayers'] as const;
  arrays.forEach((key) => { if (!Array.isArray(value[key])) errors.push('AI Treatment DTO.' + key + ' must be an array.'); });
  if (errors.length > 0) return { errors, recipe: null };
  const resizeSteps = value.resizeSteps as unknown[];
  const photoActionIds = value.photoActionIds as unknown[];
  const lookPresetIds = value.lookPresetIds as unknown[];
  const textLayers = value.textLayers as unknown[];
  if (resizeSteps.length > 1) errors.push('AI Treatment DTO.resizeSteps may contain at most one item.');
  if (lookPresetIds.length > 1) errors.push('AI Treatment DTO.lookPresetIds may contain at most one item.');
  if (resizeSteps.length + photoActionIds.length + lookPresetIds.length + textLayers.length > MAX_STEPS - 1) errors.push('AI Treatment DTO exceeds the ' + (MAX_STEPS - 1).toString() + '-step planning limit.');
  let resize: { anchor?: AutomationCanvasAnchor; height: number; width: number } | null = null;
  if (resizeSteps[0] !== undefined) {
    const step = resizeSteps[0];
    if (!isRecord(step)) errors.push('AI Treatment DTO.resizeSteps[0] must be an object.');
    else {
      exactKeys(step, ['anchor', 'height', 'width'], 'AI Treatment DTO.resizeSteps[0]', errors);
      if (!finiteInteger(step.width, 1, MAX_DIMENSION) || !finiteInteger(step.height, 1, MAX_DIMENSION)) errors.push('AI Treatment DTO.resizeSteps[0] dimensions must be integers from 1 through ' + MAX_DIMENSION.toString() + '.');
      else if (step.width * step.height > 134_217_728) errors.push('AI Treatment DTO.resizeSteps[0] exceeds the AI Treatment pixel budget.');
      else if (step.anchor !== undefined && (typeof step.anchor !== 'string' || !anchors.has(step.anchor))) errors.push('AI Treatment DTO.resizeSteps[0].anchor is not supported.');
      else resize = { ...(step.anchor !== undefined ? { anchor: step.anchor as AutomationCanvasAnchor } : {}), height: step.height, width: step.width };
    }
  }
  const actions = photoActionIds.filter((id): id is AutomationPhotoActionId => typeof id === 'string' && safePhotoActionIds.has(id as AutomationPhotoActionId));
  if (actions.length !== photoActionIds.length) errors.push('AI Treatment DTO.photoActionIds must contain only supported safe photo actions.');
  const looks = lookPresetIds.filter((id): id is string => typeof id === 'string' && portableLookIds.has(id));
  if (looks.length !== lookPresetIds.length) errors.push('AI Treatment DTO.lookPresetIds must contain only audited portable looks.');
  const texts = textLayers.map((layer, index) => parseTextLayer(layer, 'AI Treatment DTO.textLayers[' + index.toString() + ']', errors));
  if (textLayers.length > 0 && !resize) errors.push('AI Treatment DTO.textLayers requires one leading resize step.');
  if (resize && texts.some((text) => text?.position && (text.position.x >= resize!.width || text.position.y >= resize!.height))) errors.push('AI Treatment DTO text position must fit the leading resized canvas.');
  if (errors.length > 0 || texts.some((text) => text === null)) return { errors, recipe: null };
  const steps: AutomationRecipeStep[] = [
    ...(resize ? [{ type: 'resize-canvas' as const, ...resize }] : []),
    ...actions.map((action) => ({ action, type: 'apply-photo-action' as const })),
    ...looks.map((presetId) => ({ presetId, type: 'apply-look-preset' as const })),
    ...texts.map((text) => ({ text: text!, type: 'add-text-layer' as const })),
    { export: { fileSuffix: 'ai-treatment', format: 'png' as const }, type: 'export' as const },
  ];
  return { errors: [], recipe: { description: AI_TREATMENT_PROVIDER_RECIPE_DESCRIPTION, id: AI_TREATMENT_PROVIDER_RECIPE_ID, loop: 'product-cleanup', name: AI_TREATMENT_PROVIDER_RECIPE_NAME, tags: [...AI_TREATMENT_PROVIDER_RECIPE_TAGS], steps } };
}
