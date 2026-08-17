import { errorMessage } from '@/lib/errors';
import { isRecord } from '@/lib/guards';
import type { ExportFormat } from '@/lib/export/encode';
import { validateLookPresetSnapshotV1, type LookPresetSnapshotV1 } from '../project/lookPresetSnapshots';

import {
  AUTOMATION_BROWSER_API_METHODS,
  AUTOMATION_BROWSER_GLOBAL,
  AUTOMATION_COMMAND_EVENT,
  AUTOMATION_EVENT_COMMANDS,
  AUTOMATION_MANIFEST_ELEMENT_ID,
  OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
  AUTOMATION_READY_ATTRIBUTE,
  AUTOMATION_REPORT_EVENT,
  AUTOMATION_RESULT_EVENT,
} from './bridge';
import { AUTOMATION_CREATIVE_BRIEF_SCHEMA, automationCreativeBriefExample } from './briefs';
import {
  AUTOMATION_EDITOR_COMMAND_LIST_SCHEMA,
  AUTOMATION_EDITOR_COMMAND_PREVIEW_SCHEMA,
  AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA,
} from './editorCommands';

export type AutomationLoopKind =
  | 'social-variants'
  | 'product-cleanup'
  | 'thumbnail-cover'
  | 'watermark-branding'
  | 'proofing-handoff';

export type AutomationCanvasAnchor =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'center'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right';

export type AutomationExportBackground = 'transparent' | 'white' | 'black';

export interface AutomationTextLayerStep {
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  color?: string;
  content: string;
  fontSize?: number;
  italic?: boolean;
  name?: string;
  position?: { x: number; y: number };
}

export interface AutomationExportStep {
  background?: AutomationExportBackground;
  fileSuffix: string;
  format: ExportFormat;
  quality?: number;
  scale?: number;
}

export interface AutomationApplyLookPresetStep {
  type: 'apply-look-preset';
  presetId: string;
  /** Present only for a local history capture; never provider/import input. */
  snapshot?: LookPresetSnapshotV1;
  snapshotDigest?: string;
}

export const AUTOMATION_PHOTO_ACTIONS = [
  { id: 'adaptive-equalize', label: 'Adaptive Equalize', method: 'adaptiveEqualize' },
  { id: 'anisotropic-smooth', label: 'Anisotropic Smooth', method: 'anisotropicSmooth' },
  { id: 'canny-edges', label: 'Canny Edges', method: 'cannyEdges' },
  { id: 'content-aware-fill', label: 'Content-Aware Fill', method: 'contentAwareFill' },
  { id: 'crosshatch', label: 'Crosshatch', method: 'crosshatchImage' },
  { id: 'dehaze', label: 'Dehaze', method: 'dehazeImage' },
  { id: 'dither', label: 'Dither', method: 'ditherImage' },
  { id: 'denoise', label: 'Denoise', method: 'denoiseImage' },
  { id: 'equalize', label: 'Equalize', method: 'equalizeImage' },
  { id: 'extract-palette', label: 'Extract Palette', method: 'extractImagePalette' },
  { id: 'halftone', label: 'Halftone', method: 'halftoneImage' },
  { id: 'ink-sketch', label: 'Ink Sketch', method: 'inkSketch' },
  { id: 'low-poly', label: 'Low Poly', method: 'lowPolyImage' },
  { id: 'match-color-to-below', label: 'Match Color To Below', method: 'matchColorToBelow' },
  { id: 'median-denoise', label: 'Median Denoise', method: 'medianDenoise' },
  { id: 'normal-map', label: 'Generate Normal Map', method: 'generateNormalMap' },
  { id: 'oil-paint', label: 'Oil Paint', method: 'oilPaintImage' },
  { id: 'pixel-art', label: 'Pixel Art', method: 'pixelArtImage' },
  { id: 'pixel-sort', label: 'Pixel Sort', method: 'pixelSortImage' },
  { id: 'quantize-colors', label: 'Quantize Colors', method: 'quantizeColors' },
  { id: 'retinex', label: 'Retinex', method: 'retinexImage' },
  { id: 'stipple', label: 'Stipple', method: 'stippleImage' },
  { id: 'surface-blur', label: 'Surface Blur', method: 'surfaceBlur' },
  { id: 'superpixel-mosaic', label: 'Superpixel Mosaic', method: 'superpixelMosaic' },
  { id: 'total-variation-denoise', label: 'Total Variation Denoise', method: 'tvDenoise' },
] as const;

export type AutomationPhotoActionId = (typeof AUTOMATION_PHOTO_ACTIONS)[number]['id'];
export type AutomationPhotoActionMethod = (typeof AUTOMATION_PHOTO_ACTIONS)[number]['method'];

export const AUTOMATION_PHOTO_ACTION_TOOL_SCHEMA = {
  type: 'object',
  required: ['action'],
  additionalProperties: false,
  properties: {
    action: { type: 'string', enum: AUTOMATION_PHOTO_ACTIONS.map((action) => action.id) },
    note: { type: 'string', minLength: 1 },
  },
} as const;

/**
 * ADR 0030 — the mint-only step namespace.
 *
 * `minted-*` steps replay committed, human-reviewed values from a settled
 * Interactive Agent Run. They are producible ONLY by the local mint
 * (`mintAgentRunRecipeV1`): every provider-plan and import ingestion path
 * rejects them structurally (see `automationRecipeMintedStepIngestionErrors`),
 * they are deliberately absent from `AUTOMATION_RECIPE_SCHEMA`, and the shared
 * validator additionally requires the closed mint provenance tag
 * (`AUTOMATION_MINTED_RECIPE_TAG`). Params are frozen at mint time; they are
 * never parameter tokens, and never provider-authored.
 */
export type AutomationMintedStepScope = 'document' | 'layer';
export type AutomationMintedStepParamValue =
  | number
  | boolean
  | string
  | number[]
  | Record<string, Record<string, number | boolean>>;
export type AutomationMintedStepParams = Record<string, AutomationMintedStepParamValue>;

export interface AutomationMintedEffectAddStep {
  type: 'minted-effect-add';
  op: string;
  scope: AutomationMintedStepScope;
  params?: AutomationMintedStepParams;
  opacityBps?: number;
}

export interface AutomationMintedAdjustmentAddStep {
  type: 'minted-adjustment-add';
  op: string;
  scope: AutomationMintedStepScope;
  params?: AutomationMintedStepParams;
  opacityBps?: number;
}

export interface AutomationMintedLayerPropertyStep {
  type: 'minted-layer-property';
  visible?: boolean;
  opacityBps?: number;
  blendMode?: string;
}

export type AutomationMintedRecipeStep =
  | AutomationMintedEffectAddStep
  | AutomationMintedAdjustmentAddStep
  | AutomationMintedLayerPropertyStep;

export type AutomationRecipeStep =
  | { type: 'apply-photo-action'; action: AutomationPhotoActionId }
  | AutomationApplyLookPresetStep
  | { type: 'apply-layer-style-preset'; presetId: string }
  | { type: 'apply-text-style-preset'; presetId: string }
  | { type: 'add-text-layer'; text: AutomationTextLayerStep }
  | { type: 'set-foreground-color'; color: string }
  | { type: 'set-background-color'; color: string }
  | { type: 'resize-canvas'; width: number; height: number; anchor?: AutomationCanvasAnchor }
  | { type: 'fit-to-window' }
  | { type: 'export'; export: AutomationExportStep }
  | { type: 'operator-note'; note: string }
  | AutomationMintedRecipeStep;

export interface AutomationRecipe {
  description: string;
  id: string;
  loop: AutomationLoopKind;
  name: string;
  parameters?: AutomationRecipeParameter[];
  steps: AutomationRecipeStep[];
  tags: string[];
}

export interface AutomationRecipeParameter {
  defaultValue?: string;
  description?: string;
  id: string;
  label: string;
  required?: boolean;
}

export type AutomationRecipeVariableValue = boolean | number | string;
export type AutomationRecipeVariables = Record<string, AutomationRecipeVariableValue>;

export interface AutomationRecipeBinding {
  recipe: AutomationRecipe;
  variables: Record<string, string>;
}

export interface AutomationVariantJob {
  name?: string;
  variables: AutomationRecipeVariables;
}

export interface AutomationTaskPackDocument {
  dpi?: number;
  height: number;
  name: string;
  width: number;
}

export type AutomationTaskPackCommand =
  | {
    command: 'create-and-run-recipe-json';
    payload: {
      document: AutomationTaskPackDocument;
      json: AutomationRecipe;
      variables?: AutomationRecipeVariables;
    };
  }
  | {
    command: 'create-and-run-recipe-json-variants';
    payload: {
      document: AutomationTaskPackDocument;
      jobs: AutomationVariantJob[];
      json: AutomationRecipe;
    };
  };

export interface AutomationDesignerLoopTaskPack {
  command: AutomationTaskPackCommand;
  description: string;
  handoffChecks: string[];
  id: string;
  loop: AutomationLoopKind;
  task: string;
  title: string;
}

export interface AutomationRecipeStats {
  editableStepCount: number;
  exportStepCount: number;
  noteCount: number;
  parameterCount: number;
  totalStepCount: number;
}

export interface AutomationValidationResult {
  errors: string[];
  ok: boolean;
}

const HEX_COLOR_PATTERN = /^#[\da-f]{6}$/i;
const MIN_AUTOMATION_TEXT_FONT_SIZE = 6;
const MAX_AUTOMATION_TEXT_FONT_SIZE = 400;
// Documents are limited to 16,384 px per side; text positions use zero-based pixels.
const MAX_AUTOMATION_TEXT_POSITION = 16_383;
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
const VALID_EXPORT_FORMATS = new Set<ExportFormat>(['png', 'jpeg', 'webp']);
const VALID_EXPORT_BACKGROUNDS = new Set<AutomationExportBackground>(['transparent', 'white', 'black']);
const VALID_TEXT_ALIGNS = new Set<NonNullable<AutomationTextLayerStep['align']>>(['left', 'center', 'right']);
const PARAMETER_ID_PATTERN = /^[a-z][a-z0-9._-]*$/i;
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
const CUSTOM_AUTOMATION_RECIPES_KEY = 'gimpshop:customAutomationRecipes';
export const CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT = 'gimpshop:customAutomationRecipesChanged';

export const BUILT_IN_AUTOMATION_RECIPES: AutomationRecipe[] = [
  {
    id: 'social-pack-starter',
    name: 'Social Pack Starter',
    loop: 'social-variants',
    description: 'Create an editable campaign look, add a reusable headline layer, and export square plus high-res proofs.',
    tags: ['social', 'campaign', 'variant'],
    steps: [
      { type: 'apply-look-preset', presetId: 'teal-orange' },
      {
        type: 'add-text-layer',
        text: {
          name: 'Campaign headline',
          content: 'Campaign headline',
          position: { x: 96, y: 144 },
          fontSize: 72,
          color: '#ffffff',
          bold: true,
          align: 'left',
        },
      },
      { type: 'apply-layer-style-preset', presetId: 'sticker' },
      { type: 'export', export: { fileSuffix: 'social-square', format: 'jpeg', quality: 0.9, scale: 1, background: 'white' } },
      { type: 'export', export: { fileSuffix: 'social-retina', format: 'png', scale: 2, background: 'transparent' } },
    ],
  },
  {
    id: 'product-cleanup-white-bg',
    name: 'Product Cleanup White BG',
    loop: 'product-cleanup',
    description: 'Run fast catalog corrections, keep them editable, and export marketplace-ready white background assets.',
    tags: ['product', 'catalog', 'marketplace'],
    steps: [
      { type: 'apply-look-preset', presetId: 'clarity-pop' },
      { type: 'apply-photo-action', action: 'adaptive-equalize' },
      { type: 'apply-photo-action', action: 'denoise' },
      { type: 'set-background-color', color: '#ffffff' },
      { type: 'operator-note', note: 'Use Select > Crop to Selection first when the product needs tighter framing.' },
      { type: 'export', export: { fileSuffix: 'marketplace-white', format: 'jpeg', quality: 0.92, scale: 1, background: 'white' } },
      { type: 'export', export: { fileSuffix: 'transparent-source', format: 'png', scale: 1, background: 'transparent' } },
    ],
  },
  {
    id: 'thumbnail-cover-system',
    name: 'Thumbnail Cover System',
    loop: 'thumbnail-cover',
    description: 'Build a high-contrast cover image with editable title text, pop styling, and web export settings.',
    tags: ['thumbnail', 'cover', 'title'],
    steps: [
      { type: 'apply-look-preset', presetId: 'dramatic' },
      { type: 'apply-photo-action', action: 'oil-paint' },
      {
        type: 'add-text-layer',
        text: {
          name: 'Thumbnail title',
          content: 'BIG IDEA',
          position: { x: 84, y: 108 },
          fontSize: 96,
          color: '#ffffff',
          bold: true,
          align: 'left',
        },
      },
      { type: 'apply-layer-style-preset', presetId: 'neon' },
      { type: 'export', export: { fileSuffix: 'thumbnail', format: 'jpeg', quality: 0.88, scale: 1, background: 'black' } },
    ],
  },
  {
    id: 'brand-watermark-export',
    name: 'Brand Watermark Export',
    loop: 'watermark-branding',
    description: 'Add a placeholder brand mark that can be edited, style it consistently, and export client-safe proofs.',
    tags: ['brand', 'watermark', 'client'],
    steps: [
      {
        type: 'add-text-layer',
        text: {
          name: 'Watermark',
          content: 'BRAND',
          position: { x: 64, y: 64 },
          fontSize: 32,
          color: '#ffffff',
          bold: true,
          align: 'left',
        },
      },
      { type: 'apply-layer-style-preset', presetId: 'soft-shadow' },
      { type: 'export', export: { fileSuffix: 'client-proof', format: 'jpeg', quality: 0.86, scale: 1, background: 'white' } },
      { type: 'operator-note', note: 'Replace the placeholder text with the client logo layer before final delivery.' },
    ],
  },
  {
    id: 'proof-sheet-handoff',
    name: 'Proof Sheet Handoff',
    loop: 'proofing-handoff',
    description: 'Prepare an editable proof version and package a predictable export for review conversations.',
    tags: ['proof', 'handoff', 'review'],
    steps: [
      { type: 'apply-look-preset', presetId: 'portra-soft' },
      { type: 'fit-to-window' },
      { type: 'export', export: { fileSuffix: 'proof', format: 'webp', quality: 0.82, scale: 0.5, background: 'white' } },
      { type: 'operator-note', note: 'Copy the Editor Handoff Pack after export to include document status, layers, and history.' },
    ],
  },
];

export function automationRecipeStats(recipe: Pick<AutomationRecipe, 'parameters' | 'steps'>): AutomationRecipeStats {
  let exportStepCount = 0;
  let noteCount = 0;

  for (const step of recipe.steps) {
    if (step.type === 'export') {
      exportStepCount += 1;
    } else if (step.type === 'operator-note') {
      noteCount += 1;
    }
  }

  return {
    editableStepCount: recipe.steps.length - exportStepCount - noteCount,
    exportStepCount,
    noteCount,
    parameterCount: recipe.parameters?.length ?? 0,
    totalStepCount: recipe.steps.length,
  };
}

export function automationRecipeStepLabel(step: AutomationRecipeStep): string {
  if (step.type === 'apply-photo-action') {
    const action = AUTOMATION_PHOTO_ACTIONS.find((candidate) => candidate.id === step.action);

    return 'Apply photo action: ' + (action?.label ?? step.action);
  }

  if (step.type === 'apply-look-preset') {
    return 'Apply look preset: ' + step.presetId;
  }

  if (step.type === 'apply-layer-style-preset') {
    return 'Apply layer style preset: ' + step.presetId;
  }

  if (step.type === 'apply-text-style-preset') {
    return 'Apply text style preset: ' + step.presetId;
  }

  if (step.type === 'add-text-layer') {
    return 'Add text layer: ' + step.text.content;
  }

  if (step.type === 'set-foreground-color') {
    return 'Set foreground color: ' + step.color;
  }

  if (step.type === 'set-background-color') {
    return 'Set background color: ' + step.color;
  }

  if (step.type === 'resize-canvas') {
    return 'Resize canvas: ' + step.width.toString() + 'x' + step.height.toString();
  }

  if (step.type === 'fit-to-window') {
    return 'Fit document to window';
  }

  if (step.type === 'export') {
    return 'Export ' + step.export.fileSuffix + ' as ' + step.export.format.toUpperCase();
  }

  if (step.type === 'minted-effect-add') {
    return 'Replay reviewed agent-run effect: ' + step.op;
  }

  if (step.type === 'minted-adjustment-add') {
    return 'Replay reviewed agent-run adjustment: ' + step.op;
  }

  if (step.type === 'minted-layer-property') {
    const parts = [
      ...(step.visible !== undefined ? [step.visible ? 'visible' : 'hidden'] : []),
      ...(step.opacityBps !== undefined ? ['opacity ' + (step.opacityBps / 100).toString() + '%'] : []),
      ...(step.blendMode !== undefined ? ['blend ' + step.blendMode] : []),
    ];

    return 'Replay reviewed agent-run layer properties: ' + parts.join(', ');
  }

  return 'Note: ' + step.note;
}

export function automationRecipeJson(recipe: AutomationRecipe): string {
  return JSON.stringify(recipe, null, 2);
}

export function automationRecipeMarkdown(recipe: AutomationRecipe): string {
  const stats = automationRecipeStats(recipe);
  const lines = [
    '# ' + recipe.name,
    '',
    recipe.description,
    '',
    '- Recipe id: ' + recipe.id,
    '- Loop: ' + recipe.loop,
    '- Steps: ' + stats.totalStepCount.toString() + ' total, ' + stats.editableStepCount.toString() + ' editable, ' + stats.exportStepCount.toString() + ' export',
    '- Tags: ' + recipe.tags.join(', '),
    '',
    '## Steps',
    '',
  ];

  recipe.steps.forEach((step, index) => {
    lines.push((index + 1).toString() + '. ' + automationRecipeStepLabel(step));
  });

  return lines.join('\n');
}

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
        errors.push(path + '.text.fontSize must be a finite number between 6 and 400.');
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
        errors.push(path + '.export.format must be png, jpeg, or webp.');
      }
      if (step.export.background !== undefined && (typeof step.export.background !== 'string' || !VALID_EXPORT_BACKGROUNDS.has(step.export.background as AutomationExportBackground))) {
        errors.push(path + '.export.background is not supported.');
      }
      if (step.export.scale !== undefined && !isPositiveFiniteNumber(step.export.scale)) {
        errors.push(path + '.export.scale must be a positive number.');
      }
      if (step.export.quality !== undefined && (typeof step.export.quality !== 'number' || step.export.quality <= 0 || step.export.quality > 1)) {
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

function cloneAutomationRecipe(recipe: AutomationRecipe): AutomationRecipe {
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

function stringValue(value: AutomationRecipeVariableValue): string {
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

function recipeTokenIds(recipe: AutomationRecipe): string[] {
  const ids = new Set<string>();

  collectRecipeTokenIds(recipe, ids);

  return Array.from(ids).sort((a, b) => a.localeCompare(b));
}

function replaceRecipeTokens(value: unknown, variables: Record<string, string>, missingIds: Set<string>): unknown {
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

export function automationRecipeDefaultVariables(recipe: Pick<AutomationRecipe, 'parameters'>): AutomationRecipeVariables {
  const variables: AutomationRecipeVariables = {};

  recipe.parameters?.forEach((parameter) => {
    if (parameter.defaultValue !== undefined) {
      variables[parameter.id] = parameter.defaultValue;
    }
  });

  return variables;
}

export function automationRecipeParameterIds(recipe: Pick<AutomationRecipe, 'parameters'>): string[] {
  return recipe.parameters?.map((parameter) => parameter.id) ?? [];
}

export function parseAutomationVariablesJson(text: string): { errors: string[]; variables: AutomationRecipeVariables } {
  if (text.trim().length === 0) {
    return { errors: [], variables: {} };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      errors: [errorMessage(error, 'Parameter JSON could not be parsed.')],
      variables: {},
    };
  }

  if (!isRecord(parsed)) {
    return { errors: ['Parameters must be a JSON object.'], variables: {} };
  }

  const variables: AutomationRecipeVariables = {};
  const errors: string[] = [];

  Object.entries(parsed).forEach(([key, value]) => {
    if (!PARAMETER_ID_PATTERN.test(key)) {
      errors.push('Parameter key "' + key + '" is not supported.');
      return;
    }

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      variables[key] = value;
      return;
    }

    errors.push('Parameter "' + key + '" must be a string, number, or boolean.');
  });

  return { errors, variables: errors.length === 0 ? variables : {} };
}

function automationVariablesFromRecord(record: Record<string, unknown>, path: string, errors: string[]): AutomationRecipeVariables {
  const variables: AutomationRecipeVariables = {};

  Object.entries(record).forEach(([key, value]) => {
    if (!PARAMETER_ID_PATTERN.test(key)) {
      errors.push(path + '.' + key + ' is not a supported parameter key.');
      return;
    }

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      variables[key] = value;
      return;
    }

    errors.push(path + '.' + key + ' must be a string, number, or boolean.');
  });

  return variables;
}

export function parseAutomationVariantQueueJson(text: string): { errors: string[]; jobs: AutomationVariantJob[] } {
  if (text.trim().length === 0) {
    return { errors: [], jobs: [] };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      errors: [errorMessage(error, 'Variant queue JSON could not be parsed.')],
      jobs: [],
    };
  }

  if (!Array.isArray(parsed)) {
    return { errors: ['Variant queue must be a JSON array.'], jobs: [] };
  }

  const errors: string[] = [];
  const jobs = parsed.map((item, index): AutomationVariantJob | null => {
    const path = 'variants[' + index.toString() + ']';

    if (!isRecord(item)) {
      errors.push(path + ' must be an object.');
      return null;
    }

    if (Object.prototype.hasOwnProperty.call(item, 'variables')) {
      if (!isRecord(item.variables)) {
        errors.push(path + '.variables must be an object.');
        return null;
      }

      if (item.name !== undefined && typeof item.name !== 'string') {
        errors.push(path + '.name must be a string.');
      }

      return {
        name: typeof item.name === 'string' && item.name.trim().length > 0 ? item.name.trim() : undefined,
        variables: automationVariablesFromRecord(item.variables, path + '.variables', errors),
      };
    }

    return {
      variables: automationVariablesFromRecord(item, path, errors),
    };
  }).filter((job): job is AutomationVariantJob => job !== null);

  return { errors, jobs: errors.length === 0 ? jobs : [] };
}

export function bindAutomationRecipeParameters(
  recipe: AutomationRecipe,
  variables: AutomationRecipeVariables = {},
): AutomationRecipeBinding {
  const clonedRecipe = cloneAutomationRecipe(recipe);
  const mergedVariables: Record<string, string> = {};

  clonedRecipe.parameters?.forEach((parameter) => {
    if (parameter.defaultValue !== undefined) {
      mergedVariables[parameter.id] = parameter.defaultValue;
    }
  });

  Object.entries(variables).forEach(([key, value]) => {
    mergedVariables[key] = stringValue(value);
  });

  const tokenIds = recipeTokenIds(clonedRecipe);
  const missingIds = new Set<string>();

  clonedRecipe.parameters?.forEach((parameter) => {
    if (parameter.required && (!Object.prototype.hasOwnProperty.call(mergedVariables, parameter.id) || mergedVariables[parameter.id].trim().length === 0)) {
      missingIds.add(parameter.id);
    }
  });
  tokenIds.forEach((id) => {
    if (!Object.prototype.hasOwnProperty.call(mergedVariables, id) || mergedVariables[id].trim().length === 0) {
      missingIds.add(id);
    }
  });

  if (missingIds.size > 0) {
    throw new Error('Missing automation parameters: ' + Array.from(missingIds).sort((a, b) => a.localeCompare(b)).join(', '));
  }

  const replaced = replaceRecipeTokens(clonedRecipe, mergedVariables, missingIds);

  if (missingIds.size > 0) {
    throw new Error('Missing automation parameters: ' + Array.from(missingIds).sort((a, b) => a.localeCompare(b)).join(', '));
  }

  const validation = validateAutomationRecipe(replaced);

  if (!validation.ok) {
    throw new Error('Resolved automation recipe is invalid:\n' + validation.errors.join('\n'));
  }

  const usedVariableIds = new Set([...automationRecipeParameterIds(clonedRecipe), ...tokenIds]);
  const usedVariables: Record<string, string> = {};

  Array.from(usedVariableIds).sort((a, b) => a.localeCompare(b)).forEach((id) => {
    if (Object.prototype.hasOwnProperty.call(mergedVariables, id)) {
      usedVariables[id] = mergedVariables[id] ?? '';
    }
  });

  return {
    recipe: cloneAutomationRecipe(replaced as AutomationRecipe),
    variables: usedVariables,
  };
}

export function loadCustomAutomationRecipes(): AutomationRecipe[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY) : null;

    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      // The library is a trusted device-local store: minted recipes saved by
      // the ADR 0028 offer must load back (ADR 0030), so this skips the
      // ingestion-path minted-step refusal while keeping full validation.
      .map((value) => parseStoredAutomationRecipeJson(JSON.stringify(value)).recipe)
      .filter((recipe): recipe is AutomationRecipe => recipe !== null);
  } catch {
    return [];
  }
}

export function persistCustomAutomationRecipes(recipes: readonly AutomationRecipe[]): void {
  persistCustomAutomationRecipesChecked(recipes);
}

export type CustomAutomationRecipePersistenceResult =
  | { readonly status: 'saved' }
  | { readonly status: 'rolled-back' }
  | { readonly status: 'uncertain' };

/** Returns false for unavailable/quota/security storage; callers can fail closed. */
export function persistCustomAutomationRecipesChecked(recipes: readonly AutomationRecipe[]): boolean {
  return persistCustomAutomationRecipesResult(recipes).status === 'saved';
}

/**
 * Persists only fully valid detached recipes. A failure either proves that the
 * exact prior bytes are back (`rolled-back`) or reports `uncertain`; it never
 * deletes a key whose prior value was not successfully read.
 */
export function persistCustomAutomationRecipesResult(recipes: readonly AutomationRecipe[]): CustomAutomationRecipePersistenceResult {
  let encoded: string;
  try {
    const detached = recipes.map((recipe) => cloneAutomationRecipe(recipe));
    if (detached.some((recipe) => !validateAutomationRecipe(recipe).ok)) return { status: 'rolled-back' };
    encoded = JSON.stringify(detached);
  } catch {
    return { status: 'rolled-back' };
  }

  let previous: string | null = null;
  let priorRead = false;
  try {
    if (typeof localStorage === 'undefined') return { status: 'uncertain' };
    previous = localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY);
    priorRead = true;
    if (previous === encoded) return { status: 'saved' };
    localStorage.setItem(CUSTOM_AUTOMATION_RECIPES_KEY, encoded);
    const readBack = localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY);
    if (readBack === null) throw new Error('Custom recipe storage did not retain the write.');
    const parsed = JSON.parse(readBack);
    if (!Array.isArray(parsed)) throw new Error('Custom recipe storage returned a non-array.');
    const restored = parsed.map((value) => parseStoredAutomationRecipeJson(JSON.stringify(value)).recipe);
    if (restored.some((recipe) => recipe === null)
      || JSON.stringify(restored.map((recipe) => cloneAutomationRecipe(recipe!))) !== encoded) {
      throw new Error('Custom recipe storage changed recipe semantics.');
    }
  } catch {
    // Restore the exact previously observed bytes; only remove the key when
    // the key was absent before this failed attempt. Verify the restoration
    // before returning a failure to the caller.
    try {
      if (!priorRead || typeof localStorage === 'undefined') return { status: 'uncertain' };
      if (typeof localStorage !== 'undefined') {
        if (previous === null) localStorage.removeItem(CUSTOM_AUTOMATION_RECIPES_KEY);
        else localStorage.setItem(CUSTOM_AUTOMATION_RECIPES_KEY, previous);
        if (localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY) !== previous) return { status: 'uncertain' };
      }
    } catch { return { status: 'uncertain' }; }
    return { status: 'rolled-back' };
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT));
  }
  return { status: 'saved' };
}

export const AUTOMATION_RECIPE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'GIMPshop Automation Recipe',
  type: 'object',
  required: ['id', 'name', 'description', 'loop', 'tags', 'steps'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1 },
    name: { type: 'string', minLength: 1 },
    description: { type: 'string', minLength: 1 },
    loop: {
      type: 'string',
      enum: ['social-variants', 'product-cleanup', 'thumbnail-cover', 'watermark-branding', 'proofing-handoff'],
    },
    tags: { type: 'array', items: { type: 'string', minLength: 1 } },
    parameters: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'label'],
        additionalProperties: false,
        properties: {
          defaultValue: { type: 'string' },
          description: { type: 'string' },
          id: { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9._-]*$' },
          label: { type: 'string', minLength: 1 },
          required: { type: 'boolean' },
        },
      },
    },
    steps: {
      type: 'array',
      minItems: 1,
      items: {
        oneOf: [
          { type: 'object', required: ['type', 'presetId'], properties: { type: { const: 'apply-look-preset' }, presetId: { type: 'string', minLength: 1 } }, additionalProperties: false },
          { type: 'object', required: ['type', 'action'], properties: { type: { const: 'apply-photo-action' }, action: { type: 'string', enum: AUTOMATION_PHOTO_ACTIONS.map((action) => action.id) } }, additionalProperties: false },
          { type: 'object', required: ['type', 'presetId'], properties: { type: { const: 'apply-layer-style-preset' }, presetId: { type: 'string', minLength: 1 } }, additionalProperties: false },
          { type: 'object', required: ['type', 'presetId'], properties: { type: { const: 'apply-text-style-preset' }, presetId: { type: 'string', minLength: 1 } }, additionalProperties: false },
          {
            type: 'object',
            required: ['type', 'text'],
            additionalProperties: false,
            properties: {
              type: { const: 'add-text-layer' },
              text: {
                type: 'object',
                required: ['content'],
                additionalProperties: false,
                properties: {
                  align: { type: 'string', enum: ['left', 'center', 'right'] },
                  bold: { type: 'boolean' },
                  color: { type: 'string', anyOf: [{ pattern: '^#[0-9a-fA-F]{6}$' }, { pattern: '{{\\s*[a-zA-Z][a-zA-Z0-9._-]*\\s*}}' }] },
                  content: { type: 'string', minLength: 1, pattern: '.*\\S.*' },
                  fontSize: { type: 'number', minimum: MIN_AUTOMATION_TEXT_FONT_SIZE, maximum: MAX_AUTOMATION_TEXT_FONT_SIZE },
                  italic: { type: 'boolean' },
                  name: { type: 'string', minLength: 1, pattern: '.*\\S.*' },
                  position: {
                    type: 'object',
                    required: ['x', 'y'],
                    properties: {
                      x: { type: 'number', minimum: 0, maximum: MAX_AUTOMATION_TEXT_POSITION, description: 'Zero-based document pixel coordinate; documents are limited to 16,384 px per side.' },
                      y: { type: 'number', minimum: 0, maximum: MAX_AUTOMATION_TEXT_POSITION, description: 'Zero-based document pixel coordinate; documents are limited to 16,384 px per side.' },
                    },
                    additionalProperties: false,
                  },
                },
              },
            },
          },
          { type: 'object', required: ['type', 'color'], properties: { type: { enum: ['set-foreground-color', 'set-background-color'] }, color: { type: 'string', anyOf: [{ pattern: '^#[0-9a-fA-F]{6}$' }, { pattern: '{{\\s*[a-zA-Z][a-zA-Z0-9._-]*\\s*}}' }] } }, additionalProperties: false },
          { type: 'object', required: ['type', 'width', 'height'], properties: { type: { const: 'resize-canvas' }, width: { type: 'number', exclusiveMinimum: 0 }, height: { type: 'number', exclusiveMinimum: 0 }, anchor: { type: 'string' } }, additionalProperties: false },
          { type: 'object', required: ['type'], properties: { type: { const: 'fit-to-window' } }, additionalProperties: false },
          {
            type: 'object',
            required: ['type', 'export'],
            additionalProperties: false,
            properties: {
              type: { const: 'export' },
              export: {
                type: 'object',
                required: ['fileSuffix', 'format'],
                additionalProperties: false,
                properties: {
                  background: { type: 'string', enum: ['transparent', 'white', 'black'] },
                  fileSuffix: { type: 'string', minLength: 1 },
                  format: { type: 'string', enum: ['png', 'jpeg', 'webp'] },
                  quality: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
                  scale: { type: 'number', exclusiveMinimum: 0 },
                },
              },
            },
          },
          { type: 'object', required: ['type', 'note'], properties: { type: { const: 'operator-note' }, note: { type: 'string', minLength: 1 } }, additionalProperties: false },
        ],
      },
    },
  },
} as const;

export const AUTOMATION_VARIABLES_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'GIMPshop Automation Variables',
  type: 'object',
  additionalProperties: {
    anyOf: [
      { type: 'string' },
      { type: 'number' },
      { type: 'boolean' },
    ],
  },
} as const;

export const AUTOMATION_VARIANT_QUEUE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'GIMPshop Automation Variant Queue',
  type: 'array',
  minItems: 1,
  items: {
    oneOf: [
      AUTOMATION_VARIABLES_SCHEMA,
      {
        type: 'object',
        required: ['variables'],
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          variables: AUTOMATION_VARIABLES_SCHEMA,
        },
      },
    ],
  },
} as const;

const AUTOMATION_RECIPE_JSON_VALUE_SCHEMA = {
  oneOf: [
    { type: 'string', minLength: 1 },
    AUTOMATION_RECIPE_SCHEMA,
  ],
} as const;

export const AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA = {
  type: 'object',
  required: ['width', 'height'],
  additionalProperties: false,
  properties: {
    dpi: { type: 'number', exclusiveMinimum: 0 },
    height: { type: 'number', exclusiveMinimum: 0, maximum: 16384 },
    name: { type: 'string', minLength: 1 },
    width: { type: 'number', exclusiveMinimum: 0, maximum: 16384 },
  },
} as const;

export const AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA = {
  type: 'object',
  required: ['document', 'json'],
  additionalProperties: false,
  properties: {
    document: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
    json: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
    variables: AUTOMATION_VARIABLES_SCHEMA,
  },
} as const;

export const AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA = {
  type: 'object',
  required: ['document', 'json', 'jobs'],
  additionalProperties: false,
  properties: {
    document: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
    jobs: AUTOMATION_VARIANT_QUEUE_SCHEMA,
    json: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
  },
} as const;

export const AUTOMATION_OPEN_IMAGE_DATA_URL_SCHEMA = {
  type: 'object',
  required: ['dataUrl'],
  additionalProperties: false,
  properties: {
    dataUrl: { type: 'string', pattern: '^data:image/(png|jpe?g|webp);base64,' },
    mode: { type: 'string', enum: ['open', 'place'] },
    name: { type: 'string', minLength: 1 },
  },
} as const;

const AUTOMATION_TASK_PACK_ID_VALUE_SCHEMA = {
  oneOf: [
    { type: 'string', minLength: 1 },
    {
      type: 'object',
      required: ['id'],
      additionalProperties: false,
      properties: {
        id: { type: 'string', minLength: 1 },
      },
    },
  ],
} as const;

export const AUTOMATION_OPENAI_EDIT_SCHEMA = {
  oneOf: [
    { type: 'string', minLength: 1 },
    {
      type: 'object',
      required: ['instruction'],
      additionalProperties: false,
      properties: {
        document: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
        includeImageContext: { type: 'boolean' },
        instruction: { type: 'string', minLength: 1 },
        maxRounds: { type: 'number', minimum: 1, maximum: 8 },
        model: { type: 'string', minLength: 1 },
        sourceImage: AUTOMATION_OPEN_IMAGE_DATA_URL_SCHEMA,
      },
    },
  ],
} as const;

export const AUTOMATION_AGENT_COMMAND_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'GIMPshop Visible Agent Command',
  description: 'A bridge-compatible command JSON object for the visible Automation panel Agent Command inbox.',
  oneOf: [
    {
      type: 'object',
      required: ['command'],
      additionalProperties: false,
      properties: {
        command: { enum: ['list-recipes', 'list-task-packs', 'get-creative-brief-example', 'get-manifest', 'get-prompt', 'get-status', 'list-projects'] },
      },
    },
    {
      type: 'object',
      required: ['command'],
      additionalProperties: false,
      properties: {
        command: { const: 'list-editor-commands' },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'list-editor-commands' },
        payload: AUTOMATION_EDITOR_COMMAND_LIST_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-project-batch' },
        payload: {
          type: 'object',
          required: ['projectId', 'recipe'],
          additionalProperties: false,
          properties: {
            projectId: { type: 'string', minLength: 1 },
            idempotencyKey: { type: 'string', minLength: 8, maxLength: 96, pattern: '^[A-Za-z0-9_-]{8,96}$' },
            recipe: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
            variables: AUTOMATION_VARIABLES_SCHEMA,
          },
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'preview-editor-command' },
        payload: AUTOMATION_EDITOR_COMMAND_PREVIEW_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-editor-command' },
        payload: AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-openai-mock-edit' },
        payload: AUTOMATION_OPENAI_EDIT_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'plan-creative-brief' },
        payload: {
          oneOf: [
            AUTOMATION_CREATIVE_BRIEF_SCHEMA,
            {
              type: 'object',
              required: ['brief'],
              additionalProperties: false,
              properties: {
                brief: AUTOMATION_CREATIVE_BRIEF_SCHEMA,
              },
            },
            { type: 'string', minLength: 1 },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'get-task-pack-command' },
        payload: AUTOMATION_TASK_PACK_ID_VALUE_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'create-blank-document' },
        payload: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'open-image-data-url' },
        payload: AUTOMATION_OPEN_IMAGE_DATA_URL_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'create-and-run-recipe-json' },
        payload: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'create-and-run-recipe-json-variants' },
        payload: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'delete-custom-recipe' },
        payload: { type: 'string', minLength: 1 },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-recipe-by-id' },
        payload: {
          oneOf: [
            { type: 'string', minLength: 1 },
            {
              type: 'object',
              required: ['id'],
              additionalProperties: false,
              properties: {
                id: { type: 'string', minLength: 1 },
                variables: AUTOMATION_VARIABLES_SCHEMA,
              },
            },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { enum: ['validate-recipe', 'import-recipe-json'] },
        payload: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-recipe-variants-by-id' },
        payload: {
          type: 'object',
          required: ['id', 'jobs'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', minLength: 1 },
            jobs: AUTOMATION_VARIANT_QUEUE_SCHEMA,
          },
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-recipe-json' },
        payload: {
          oneOf: [
            AUTOMATION_RECIPE_SCHEMA,
            {
              type: 'object',
              required: ['json'],
              additionalProperties: false,
              properties: {
                json: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
                variables: AUTOMATION_VARIABLES_SCHEMA,
              },
            },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-ai-treatment-artifact' },
        payload: {
          type: 'object',
          required: ['artifact'],
          additionalProperties: false,
          properties: {
            artifact: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-recipe-json-variants' },
        payload: {
          type: 'object',
          required: ['json', 'jobs'],
          additionalProperties: false,
          properties: {
            jobs: AUTOMATION_VARIANT_QUEUE_SCHEMA,
            json: AUTOMATION_RECIPE_JSON_VALUE_SCHEMA,
          },
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'run-task-pack-by-id' },
        payload: AUTOMATION_TASK_PACK_ID_VALUE_SCHEMA,
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'create-project' },
        payload: {
          oneOf: [
            { type: 'string', minLength: 1 },
            {
              type: 'object',
              required: ['name'],
              additionalProperties: false,
              properties: {
                name: { type: 'string', minLength: 1 },
              },
            },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'get-project-analytics' },
        payload: {
          oneOf: [
            { type: 'string', minLength: 1 },
            {
              type: 'object',
              required: ['projectId'],
              additionalProperties: false,
              properties: {
                projectId: { type: 'string', minLength: 1 },
              },
            },
          ],
        },
      },
    },
    {
      type: 'object',
      required: ['command', 'payload'],
      additionalProperties: false,
      properties: {
        command: { const: 'update-project-metadata' },
        payload: {
          type: 'object',
          required: ['projectId'],
          additionalProperties: false,
          properties: {
            colorTag: {
              type: ['string', 'null'],
              description: 'One of the eight project color tags (red, orange, yellow, green, blue, purple, pink, gray), or null to clear it. Validated at execution.',
            },
            notes: { type: 'string' },
            projectId: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  ],
} as const;

const AGENT_COMMAND_EXAMPLE_RECIPE: AutomationRecipe = {
  id: 'agent-command-proof',
  name: 'Agent Command Proof',
  description: 'Run from the visible Agent Command inbox.',
  loop: 'proofing-handoff',
  tags: ['agent', 'command'],
  parameters: [{ id: 'headline', label: 'Headline', required: true, defaultValue: 'Agent proof' }],
  steps: [
    { type: 'add-text-layer', text: { content: '{{headline}}', name: '{{headline}}', color: '#ffffff', fontSize: 42 } },
    { type: 'operator-note', note: 'Agent command completed for {{headline}}.' },
    { type: 'fit-to-window' },
  ],
};

export const AUTOMATION_AGENT_COMMAND_EXAMPLES = [
  {
    label: 'Run one visible command with variables',
    command: {
      command: 'run-recipe-json',
      payload: {
        json: AGENT_COMMAND_EXAMPLE_RECIPE,
        variables: { headline: 'Agent proof' },
      },
    },
  },
  {
    label: 'Run two visible command variants',
    command: {
      command: 'run-recipe-json-variants',
      payload: {
        json: AGENT_COMMAND_EXAMPLE_RECIPE,
        jobs: [
          { name: 'Square proof', variables: { headline: 'Square proof' } },
          { name: 'Story proof', variables: { headline: 'Story proof' } },
        ],
      },
    },
  },
  {
    label: 'Validate a recipe before running it',
    command: {
      command: 'validate-recipe',
      payload: AGENT_COMMAND_EXAMPLE_RECIPE,
    },
  },
  {
    label: 'List available recipes from the visible inbox',
    command: {
      command: 'list-recipes',
    },
  },
  {
    label: 'List designer loop task packs',
    command: {
      command: 'list-task-packs',
    },
  },
  {
    label: 'Get a creative brief example',
    command: {
      command: 'get-creative-brief-example',
    },
  },
  {
    label: 'Plan a creative brief into a job sheet',
    command: {
      command: 'plan-creative-brief',
      payload: automationCreativeBriefExample(),
    },
  },
  {
    label: 'Get a task pack command by id',
    command: {
      command: 'get-task-pack-command',
      payload: 'social-launch-variant-pack',
    },
  },
  {
    label: 'Check editor status before running',
    command: {
      command: 'get-status',
    },
  },
  {
    label: 'Run a mock OpenAI AI edit without a provider key',
    command: {
      command: 'run-openai-mock-edit',
      payload: {
        instruction: 'Remove haze from this foggy product photo.',
        includeImageContext: true,
      },
    },
  },
  {
    label: 'Create a blank document before running',
    command: {
      command: 'create-blank-document',
      payload: {
        width: 1080,
        height: 1080,
        name: 'Agent social canvas',
        dpi: 72,
      },
    },
  },
  {
    label: 'Create a document and run one visible recipe command',
    command: {
      command: 'create-and-run-recipe-json',
      payload: {
        document: {
          width: 1200,
          height: 630,
          name: 'Agent launch proof',
          dpi: 72,
        },
        json: AGENT_COMMAND_EXAMPLE_RECIPE,
        variables: { headline: 'Launch proof' },
      },
    },
  },
  {
    label: 'Run a saved recipe id with variables',
    command: {
      command: 'run-recipe-by-id',
      payload: {
        id: 'social-pack-starter',
        variables: { headline: 'Launch proof' },
      },
    },
  },
  {
    label: 'Run a designer loop task pack by id',
    command: {
      command: 'run-task-pack-by-id',
      payload: 'social-launch-variant-pack',
    },
  },
] as const;

export const AUTOMATION_DESIGNER_LOOP_TASK_PACKS: AutomationDesignerLoopTaskPack[] = [
  {
    id: 'social-launch-variant-pack',
    title: 'Social Launch Variants',
    task: 'Turn one campaign brief into square social proofs across several headline and accent variants.',
    loop: 'social-variants',
    description: 'Creates a 1080 square canvas, applies an editable campaign look, adds templated headline text, and exports named proofs for each variant.',
    handoffChecks: [
      'Confirm headline line breaks and brand color contrast.',
      'Copy the Run Report before sending proofs back to the client.',
    ],
    command: {
      command: 'create-and-run-recipe-json-variants',
      payload: {
        document: { width: 1080, height: 1080, name: 'Agent social launch variants', dpi: 72 },
        json: {
          id: 'agent-social-launch-variants',
          name: 'Agent Social Launch Variants',
          description: 'Generate editable square launch proofs with campaign-specific headlines and accents.',
          loop: 'social-variants',
          tags: ['agent', 'social', 'launch', 'variants'],
          parameters: [
            { id: 'headline', label: 'Headline', required: true, defaultValue: 'Launching Friday' },
            { id: 'accent', label: 'Accent color', required: true, defaultValue: '#3b82f6' },
            { id: 'suffix', label: 'Export suffix', defaultValue: 'launch-square' },
          ],
          steps: [
            { type: 'apply-look-preset', presetId: 'teal-orange' },
            { type: 'apply-photo-action', action: 'dehaze' },
            { type: 'set-foreground-color', color: '{{accent}}' },
            {
              type: 'add-text-layer',
              text: {
                name: '{{headline}} title',
                content: '{{headline}}',
                position: { x: 88, y: 132 },
                fontSize: 70,
                color: '{{accent}}',
                bold: true,
                align: 'left',
              },
            },
            { type: 'apply-layer-style-preset', presetId: 'sticker' },
            { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'jpeg', quality: 0.9, background: 'white' } },
            { type: 'operator-note', note: 'Check final crop and brand contrast for {{headline}} before publishing.' },
          ],
        },
        jobs: [
          { name: 'Launch blue', variables: { headline: 'Launching Friday', accent: '#3b82f6', suffix: 'launch-blue' } },
          { name: 'Launch red', variables: { headline: 'Early Access', accent: '#ef4444', suffix: 'launch-red' } },
          { name: 'Launch green', variables: { headline: 'Try It Today', accent: '#22c55e', suffix: 'launch-green' } },
        ],
      },
    },
  },
  {
    id: 'thumbnail-ab-test-pack',
    title: 'Thumbnail A/B Test',
    task: 'Produce multiple editable YouTube or course-cover thumbnails from one title concept.',
    loop: 'thumbnail-cover',
    description: 'Creates a 16:9 canvas, applies a punchy grade, lays in large editable title text, and exports A/B thumbnail files.',
    handoffChecks: [
      'Open at small size and check whether the title still reads.',
      'Keep the better performing title as editable text for the next round.',
    ],
    command: {
      command: 'create-and-run-recipe-json-variants',
      payload: {
        document: { width: 1280, height: 720, name: 'Agent thumbnail A/B canvas', dpi: 72 },
        json: {
          id: 'agent-thumbnail-ab-test',
          name: 'Agent Thumbnail A/B Test',
          description: 'Create high-contrast editable thumbnail variants from a title and accent color.',
          loop: 'thumbnail-cover',
          tags: ['agent', 'thumbnail', 'ab-test'],
          parameters: [
            { id: 'title', label: 'Title', required: true, defaultValue: 'BIG IDEA' },
            { id: 'accent', label: 'Accent color', required: true, defaultValue: '#ffffff' },
            { id: 'suffix', label: 'Export suffix', defaultValue: 'thumbnail-a' },
          ],
          steps: [
            { type: 'apply-look-preset', presetId: 'dramatic' },
            { type: 'apply-photo-action', action: 'oil-paint' },
            {
              type: 'add-text-layer',
              text: {
                name: '{{title}} title',
                content: '{{title}}',
                position: { x: 72, y: 96 },
                fontSize: 92,
                color: '{{accent}}',
                bold: true,
                align: 'left',
              },
            },
            { type: 'apply-layer-style-preset', presetId: 'neon' },
            { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'jpeg', quality: 0.88, background: 'black' } },
            { type: 'operator-note', note: 'Review {{title}} at mobile thumbnail size before choosing a winner.' },
          ],
        },
        jobs: [
          { name: 'Direct', variables: { title: 'BIG IDEA', accent: '#ffffff', suffix: 'thumbnail-direct' } },
          { name: 'Curiosity', variables: { title: 'WHAT CHANGED?', accent: '#facc15', suffix: 'thumbnail-curiosity' } },
        ],
      },
    },
  },
  {
    id: 'brand-watermark-proof-pack',
    title: 'Brand Watermark Proof',
    task: 'Create a reusable client proof with editable watermark text and export settings already attached.',
    loop: 'watermark-branding',
    description: 'Creates a square proof canvas, adds a placeholder brand mark, applies a soft shadow, and leaves an operator note for logo replacement.',
    handoffChecks: [
      'Replace the placeholder text with the real logo before final delivery.',
      'Verify watermark position does not cover the subject.',
    ],
    command: {
      command: 'create-and-run-recipe-json',
      payload: {
        document: { width: 1200, height: 1200, name: 'Agent brand watermark proof', dpi: 72 },
        json: {
          id: 'agent-brand-watermark-proof',
          name: 'Agent Brand Watermark Proof',
          description: 'Prepare an editable branded proof with placeholder watermark text and client-safe export settings.',
          loop: 'watermark-branding',
          tags: ['agent', 'brand', 'watermark', 'proof'],
          parameters: [
            { id: 'brand', label: 'Brand', required: true, defaultValue: 'BRAND' },
            { id: 'suffix', label: 'Export suffix', defaultValue: 'client-proof' },
          ],
          steps: [
            {
              type: 'add-text-layer',
              text: {
                name: '{{brand}} watermark',
                content: '{{brand}}',
                position: { x: 72, y: 72 },
                fontSize: 34,
                color: '#ffffff',
                bold: true,
                align: 'left',
              },
            },
            { type: 'apply-layer-style-preset', presetId: 'soft-shadow' },
            { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'jpeg', quality: 0.86, background: 'white' } },
            { type: 'operator-note', note: 'Replace {{brand}} text with the final logo layer before delivery.' },
          ],
        },
        variables: { brand: 'NORTHSTAR', suffix: 'northstar-proof' },
      },
    },
  },
  {
    id: 'client-proof-handoff-pack',
    title: 'Client Proof Handoff',
    task: 'Prepare a review-ready proof canvas with clear review labels and a predictable export name.',
    loop: 'proofing-handoff',
    description: 'Creates a wide client proof canvas, applies a soft review look, adds editable proof copy, and exports a lightweight web proof.',
    handoffChecks: [
      'Attach the Run Report to the design review thread.',
      'Confirm the proof label matches the client revision round.',
    ],
    command: {
      command: 'create-and-run-recipe-json',
      payload: {
        document: { width: 1600, height: 1000, name: 'Agent client proof handoff', dpi: 72 },
        json: {
          id: 'agent-client-proof-handoff',
          name: 'Agent Client Proof Handoff',
          description: 'Build an editable proof handoff with review label text and a lightweight export.',
          loop: 'proofing-handoff',
          tags: ['agent', 'client', 'proof', 'handoff'],
          parameters: [
            { id: 'client', label: 'Client', required: true, defaultValue: 'Client' },
            { id: 'label', label: 'Proof label', required: true, defaultValue: 'Round 1 Proof' },
            { id: 'suffix', label: 'Export suffix', defaultValue: 'round-1-proof' },
          ],
          steps: [
            { type: 'apply-look-preset', presetId: 'portra-soft' },
            { type: 'apply-photo-action', action: 'adaptive-equalize' },
            {
              type: 'add-text-layer',
              text: {
                name: '{{client}} proof label',
                content: '{{client}} - {{label}}',
                position: { x: 72, y: 72 },
                fontSize: 44,
                color: '#ffffff',
                bold: true,
                align: 'left',
              },
            },
            { type: 'fit-to-window' },
            { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'webp', quality: 0.82, scale: 0.5, background: 'white' } },
            { type: 'operator-note', note: 'Send {{client}} the proof export and include the copied Run Report for context.' },
          ],
        },
        variables: { client: 'Acme', label: 'Round 1 Proof', suffix: 'acme-round-1-proof' },
      },
    },
  },
];

export function automationDesignerLoopTaskPackCommandJson(pack: AutomationDesignerLoopTaskPack): string {
  return JSON.stringify(pack.command, null, 2);
}

export function automationAgentPlaybookMarkdown(): string {
  return [
    '# GIMPshop Web Automation Agent Playbook',
    '',
    'Use this playbook when an LLM or browser agent needs to run repeatable designer loops in GIMPshop Web.',
    '',
    '## Choose the transport',
    '',
    '1. Prefer ' + AUTOMATION_BROWSER_GLOBAL + ' when the page exposes it.',
    '2. If page globals are hidden, dispatch ' + AUTOMATION_COMMAND_EVENT + ' and listen for ' + AUTOMATION_RESULT_EVENT + ' plus ' + AUTOMATION_REPORT_EVENT + '.',
    '3. If globals and events are unavailable, use the visible fallback: fill the textarea labeled Automation agent command inside data-automation-agent-command="ready", then click Run Agent Command.',
    '',
    '## Required preflight',
    '',
    '- Run get-status first. If hasDocument is false and the source is an image, use open-image-data-url or run-openai-mock-edit payload.sourceImage; for blank-canvas work, use create-blank-document with the required width, height, optional name, and optional dpi before mutating pixels, running recipes, or exporting.',
    '- Use run-openai-mock-edit for deterministic browser proof without a provider key. For external provider work, download the manifest and use the Node CLI handoff; browser command JSON never contains provider credentials.',
    '- Validate every generated recipe before running it.',
    '- Prefer editable steps: apply-photo-action for real image edits, look presets, text layers, style presets, foreground/background colors, canvas resize, fit-to-window, and export.',
    '- In OpenAI/tool-calling sessions, use gimpshop.apply_photo_action for one-step image cleanup or stylization before generating a full custom recipe.',
    '- For the broader live editor surface, call list-editor-commands, preview-editor-command, then run-editor-command. Semantic ids stay stable across dynamic Show/Hide and Undo/Redo labels; disabled reasons reflect current state.',
    '- Do not set confirmed unless the user approved the destructive or external side effect. Set allowUi only when a human is present to finish the visible dialog. When preview-editor-command reports a parameters schema, send every declared parameter instead and the command completes without a dialog; parameters never replace confirmed.',
    '- Use operator-note for human-only work such as file choice, logo replacement, masking judgement, or client approval.',
    '- Use recipe.parameters and {{parameterId}} placeholders for loops across headlines, colors, suffixes, client names, and proof copy.',
    '- For campaign or client intake, prefer get-creative-brief-example and plan-creative-brief before hand-authoring a job sheet.',
    '- Prefer list-task-packs, get-task-pack-command, and run-task-pack-by-id when the user asks for a common social, thumbnail, brand proof, or client handoff loop.',
    '',
    '## Visible fallback command shape',
    '',
    '- Schema: ' + AUTOMATION_AGENT_COMMAND_SCHEMA.title + '.',
    '- Supported commands: list-recipes, list-task-packs, get-creative-brief-example, plan-creative-brief, get-manifest, get-prompt, get-status, list-editor-commands, preview-editor-command, run-editor-command, get-task-pack-command, run-openai-mock-edit, create-blank-document, open-image-data-url, create-and-run-recipe-json, create-and-run-recipe-json-variants, validate-recipe, import-recipe-json, delete-custom-recipe, run-recipe-by-id, run-recipe-json, run-ai-treatment-artifact, run-recipe-variants-by-id, run-recipe-json-variants, run-project-batch, run-task-pack-by-id.',
    '- Run get-status before mutating commands to confirm hasDocument, canRunRecipes, activeLayer, selection, history, viewport, and recipe counts.',
    '- Use run-openai-mock-edit for no-key proof of arbitrary image-edit instructions through the visible command inbox. Include payload.sourceImage when the edit starts from a PNG/JPEG/WebP data URL or payload.document when the session needs a known blank canvas first. Use the external Node CLI handoff for live provider runs.',
    '- Use create-and-run-recipe-json or create-and-run-recipe-json-variants when the session needs a known canvas size and a generated recipe in one atomic visible command.',
    '- Use open-image-data-url when a local script has already embedded the source PNG/JPEG/WebP data URL and a later command will apply the edit.',
    '- Use run-task-pack-by-id when a shipped designer loop task pack already matches the task.',
    '- Use create-blank-document when the session only needs a known canvas size before later commands.',
    '- Use run-recipe-by-id or run-recipe-json for one parameter set, and run-recipe-variants-by-id or run-recipe-json-variants for a queue of named jobs.',
    '- Use run-ai-treatment-artifact only for a serialized AI Treatment plan. It is a low-level, fingerprint- and grammar-verified deterministic plan replay; it does not prove canary review, approval, project revision, or target identity. The caller must establish review and target authority externally; do not synthesize this command in place of normal recipe planning.',
    '- Use run-project-batch with a saved Library project id and a generated recipe when the same recipe should run across every project document.',
    '- Read-only commands write data-automation-agent-command-result="ready" with machine-readable text.',
    '',
    '## Report contract',
    '',
    '- Every successful panel, API, or event run should produce a Run Report.',
    '- The visible report card exposes data-automation-run-report="ready", data-automation-run-report-sources, and data-automation-run-report-exports.',
    '- Reports record the recipe id, document/source count, executed steps, exports, resolved parameters, and operator notes.',
    '- Copy or download the report before continuing a multi-step design handoff.',
    '',
    '## Built-in recipe ids',
    '',
    BUILT_IN_AUTOMATION_RECIPES.map((recipe) => '- ' + recipe.id + ': ' + recipe.name).join('\n'),
    '',
    '## Designer loop task packs',
    '',
    AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => '- ' + pack.id + ': ' + pack.title + ' - ' + pack.task).join('\n'),
  ].join('\n');
}

type AutomationAgentTransport = 'window-api' | 'dom-event' | 'visible-fallback';
type AutomationAgentSideEffect = 'none' | 'planning' | 'document' | 'editor' | 'recipe-library' | 'project-library';

export interface AutomationAgentCapability {
  browserMethod: (typeof AUTOMATION_BROWSER_API_METHODS)[number];
  command: (typeof AUTOMATION_EVENT_COMMANDS)[number];
  description: string;
  input: string;
  producesRunReport: boolean;
  recommendedFor: readonly string[];
  requiresOpenDocument: boolean;
  schemaRef: string;
  sideEffect: AutomationAgentSideEffect;
  toolName?: string;
  transports: readonly AutomationAgentTransport[];
  validatesWith: string;
}

const ALL_AGENT_TRANSPORTS = ['window-api', 'dom-event', 'visible-fallback'] as const satisfies readonly AutomationAgentTransport[];

export const AUTOMATION_AGENT_CAPABILITIES = [
  {
    command: 'list-recipes',
    browserMethod: 'listRecipes()',
    description: 'Read the built-in and saved custom recipe catalog before choosing an existing loop.',
    input: 'none',
    producesRunReport: false,
    recommendedFor: ['discovering reusable recipes', 'avoiding duplicate generated recipes'],
    requiresOpenDocument: false,
    schemaRef: 'none',
    sideEffect: 'none',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'not required; read-only command',
  },
  {
    command: 'get-manifest',
    browserMethod: 'getManifest()',
    description: 'Read the full automation manifest, schemas, task packs, prompt seed, and playbook.',
    input: 'none',
    producesRunReport: false,
    recommendedFor: ['bootstrapping an agent session', 'refreshing the contract from the page'],
    requiresOpenDocument: false,
    schemaRef: 'manifest/gimpshop-automation-tools.json',
    sideEffect: 'none',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --manifest',
  },
  {
    command: 'get-prompt',
    browserMethod: 'getPrompt()',
    description: 'Read the compact LLM prompt seed for writing safe editable recipes.',
    input: 'none',
    producesRunReport: false,
    recommendedFor: ['prompting another model', 'recipe generation guardrails'],
    requiresOpenDocument: false,
    schemaRef: 'prompts/llm-automation-prompt.md',
    sideEffect: 'none',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'not required; read-only command',
  },
  {
    command: 'get-status',
    browserMethod: 'getStatus()',
    description: 'Read document, active layer, selection, history, viewport, color, memory, and recipe readiness before mutating anything.',
    input: 'none',
    producesRunReport: false,
    recommendedFor: ['required preflight', 'checking whether a document is open'],
    requiresOpenDocument: false,
    schemaRef: 'none',
    sideEffect: 'none',
    toolName: 'gimpshop.get_status',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'not required; read-only command',
  },
  {
    command: 'list-editor-commands',
    browserMethod: 'listEditorCommands(request?)',
    description: 'Search the live menu, tool, preset, and command-palette surface with current availability and safety metadata.',
    input: '{ query?, group?, includeDisabled?, limit? }',
    producesRunReport: false,
    recommendedFor: ['discovering current editor capabilities', 'checking disabled reasons before planning an edit'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'none',
    toolName: 'gimpshop.list_editor_commands',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'preview-editor-command',
    browserMethod: 'previewEditorCommand(request)',
    description: 'Read one live editor command, including availability, disabled reason, dialog requirement, side effect, and confirmation requirement, without running it.',
    input: '{ id } returned by list-editor-commands',
    producesRunReport: false,
    recommendedFor: ['dry-run safety checks', 'confirming a command still targets the current editor state'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'none',
    toolName: 'gimpshop.preview_editor_command',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'run-editor-command',
    browserMethod: 'runEditorCommand(request)',
    description: 'Guard and invoke one live editor command by semantic id. Dialog commands require allowUi unless they declare a parameters schema and every declared parameter is supplied; destructive and external commands always require confirmed.',
    input: '{ id, allowUi?, confirmed?, parameters? } after list and preview',
    producesRunReport: false,
    recommendedFor: ['running immediate menu/tool/preset commands', 'opening a reviewed visible dialog for human completion'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'editor',
    toolName: 'gimpshop.run_editor_command',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'run-openai-mock-edit',
    browserMethod: 'runOpenAiMockEdit(payload)',
    description: 'Send a natural-language instruction through the no-key OpenAI AI Edit mock harness, then run the returned editable GIMPshop tool commands through the browser bridge.',
    input: 'instruction string, or { instruction, document?, sourceImage?, model?, maxRounds?, includeImageContext? }; no OpenAI API key is required because the deterministic mock provider is used',
    producesRunReport: true,
    recommendedFor: ['no-key proof of arbitrary AI edit instructions', 'visible Agent Command smoke tests', 'source-image handoff verification'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'get-creative-brief-example',
    browserMethod: 'getCreativeBriefExample()',
    description: 'Return an editable business-language brief for campaign, client, channel, and deliverable intake.',
    input: 'none',
    producesRunReport: false,
    recommendedFor: ['starting a client queue', 'learning the brief schema'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/automation-creative-brief.schema.json',
    sideEffect: 'planning',
    toolName: 'gimpshop.get_creative_brief_example',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --brief ./creative-brief.json',
  },
  {
    command: 'plan-creative-brief',
    browserMethod: 'planCreativeBrief(briefOrJson)',
    description: 'Plan one creative brief into a validated job sheet, handoff queue, warnings, and first Agent Command JSON without editing pixels.',
    input: 'creative brief object, { brief }, or JSON string',
    producesRunReport: false,
    recommendedFor: ['campaign intake', 'multi-deliverable designer loops', 'client proof queues'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/automation-creative-brief.schema.json',
    sideEffect: 'planning',
    toolName: 'gimpshop.plan_creative_brief',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --brief ./creative-brief.json',
  },
  {
    command: 'list-task-packs',
    browserMethod: 'listTaskPacks()',
    description: 'List shipped designer loop packs for social variants, thumbnails, watermark proofs, and client proof handoffs.',
    input: 'none',
    producesRunReport: false,
    recommendedFor: ['choosing a known designer loop', 'avoiding custom recipe generation'],
    requiresOpenDocument: false,
    schemaRef: 'manifest/agent-capabilities.json',
    sideEffect: 'none',
    toolName: 'gimpshop.list_task_packs',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --manifest',
  },
  {
    command: 'get-task-pack-command',
    browserMethod: 'getTaskPackCommand(id)',
    description: 'Return ready visible Agent Command JSON for a shipped designer loop pack.',
    input: 'task pack id string or { id }',
    producesRunReport: false,
    recommendedFor: ['visible fallback runs', 'copying a known task into an agent inbox'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'planning',
    toolName: 'gimpshop.get_task_pack_command',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'create-blank-document',
    browserMethod: 'createBlankDocument(payload)',
    description: 'Create a new named blank canvas with known size and optional dpi for later editable automation.',
    input: '{ width, height, name?, dpi? }',
    producesRunReport: false,
    recommendedFor: ['bootstrapping an empty session', 'preparing a canvas before follow-up commands'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    toolName: 'gimpshop.create_blank_document',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'open-image-data-url',
    browserMethod: 'openImageDataUrl(payload)',
    description: 'Open a PNG, JPEG, or WebP data URL as the active image document, or place it as a new layer in the current document.',
    input: '{ dataUrl, name?, mode? } where mode is open or place',
    producesRunReport: false,
    recommendedFor: ['source image handoff', 'CLI-to-browser OpenAI edit setup', 'opening an image before running a generated edit command'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'create-and-run-recipe-json',
    browserMethod: 'createAndRunRecipeJson(payload)',
    description: 'Create a new canvas, validate a generated recipe, run it, and leave a visible Run Report.',
    input: '{ document, json, variables? }',
    producesRunReport: true,
    recommendedFor: ['cold-start generated jobs', 'single deliverable automation'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    toolName: 'gimpshop.create_and_apply_recipe',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'create-and-run-recipe-json-variants',
    browserMethod: 'createAndRunRecipeJsonVariants(payload)',
    description: 'Create a new canvas and run one generated templated recipe across a variant queue.',
    input: '{ document, json, jobs }',
    producesRunReport: true,
    recommendedFor: ['social variants', 'thumbnail A/B tests', 'batch export queues'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    toolName: 'gimpshop.create_and_apply_recipe_variant_queue',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'validate-recipe',
    browserMethod: 'validateRecipe(recipeOrJson)',
    description: 'Validate recipe JSON against the supported editable step contract before running or saving it.',
    input: 'recipe object or JSON string',
    producesRunReport: false,
    recommendedFor: ['preflight for generated recipes', 'checking template variables'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/automation-recipe.schema.json',
    sideEffect: 'none',
    toolName: 'gimpshop.validate_recipe',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --recipe ./recipe.gimpshop-recipe.json',
  },
  {
    command: 'import-recipe-json',
    browserMethod: 'importRecipeJson(json)',
    description: 'Save a validated custom recipe into the browser recipe library for human and agent reuse.',
    input: 'recipe object or JSON string',
    producesRunReport: false,
    recommendedFor: ['making generated loops reusable', 'saving client-specific recipes'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/automation-recipe.schema.json',
    sideEffect: 'recipe-library',
    toolName: 'gimpshop.import_recipe',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --recipe ./recipe.gimpshop-recipe.json',
  },
  {
    command: 'delete-custom-recipe',
    browserMethod: 'deleteCustomRecipe(id)',
    description: 'Remove a saved custom recipe by id from the browser recipe library.',
    input: 'recipe id string or { id }',
    producesRunReport: false,
    recommendedFor: ['cleaning generated test recipes', 'removing stale client recipes'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'recipe-library',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'run-recipe-by-id',
    browserMethod: 'runRecipeById(id, variables?)',
    description: 'Run a built-in or saved custom recipe on the active document with optional variables.',
    input: 'recipe id string, or { id, variables? }',
    producesRunReport: true,
    recommendedFor: ['reusing an existing recipe on the open document', 'single-job parameterized loops'],
    requiresOpenDocument: true,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'run-recipe-json',
    browserMethod: 'runRecipeJson(json, variables?)',
    description: 'Run one generated recipe on the active document without saving it.',
    input: 'recipe object, recipe JSON string, or { json, variables? }',
    producesRunReport: true,
    recommendedFor: ['one-off generated edits', 'testing a recipe before import'],
    requiresOpenDocument: true,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    toolName: 'gimpshop.apply_recipe_with_variables',
    sideEffect: 'document',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'run-ai-treatment-artifact',
    browserMethod: 'runAiTreatmentArtifact(artifactJson)',
    description: 'Replay one low-level, fingerprint- and grammar-verified deterministic AI Treatment plan. It does not establish canary review, approval, project revision, or target identity; the caller must establish review and target authority externally.',
    input: '{ artifact: serialized AI Treatment plan JSON }',
    producesRunReport: true,
    recommendedFor: ['deterministic AI Treatment plan replays after the caller establishes review and target authority externally'],
    requiresOpenDocument: true,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json; runtime revalidates the embedded artifact fingerprint and grammar',
  },
  {
    command: 'run-recipe-variants-by-id',
    browserMethod: 'runRecipeVariantsById(id, jobs)',
    description: 'Run one existing recipe across a named variable queue on the active document.',
    input: '{ id, jobs }',
    producesRunReport: true,
    recommendedFor: ['batch copy variants', 'recurring open-document queues'],
    requiresOpenDocument: true,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'run-recipe-json-variants',
    browserMethod: 'runRecipeJsonVariants(json, jobs)',
    description: 'Run one generated templated recipe across a named variable queue on the active document.',
    input: '{ json, jobs }',
    producesRunReport: true,
    recommendedFor: ['generated batch loops', 'multi-export content queues'],
    requiresOpenDocument: true,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    toolName: 'gimpshop.apply_recipe_variant_queue',
    sideEffect: 'document',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'run-project-batch',
    browserMethod: 'runProjectBatch(payload)',
    description: 'Queue one generated recipe across every document in a saved local Library project and return a durable job receipt. Reuse idempotencyKey only to retry the identical request.',
    input: '{ projectId, recipe, variables?, idempotencyKey? }',
    producesRunReport: false,
    recommendedFor: ['project-wide cleanup', 'project export recipes', 'saved shoot batches'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    toolName: 'gimpshop.run_project_batch',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'run-task-pack-by-id',
    browserMethod: 'runTaskPackById(id)',
    description: 'Run a shipped designer loop pack by id, creating its intended canvas and visible Run Report.',
    input: 'task pack id string or { id }',
    producesRunReport: true,
    recommendedFor: ['known social, thumbnail, watermark, or proof loops', 'fastest browser execution path'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'document',
    toolName: 'gimpshop.run_task_pack',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'list-projects',
    browserMethod: 'listProjects()',
    description: 'Read the saved local Library projects, newest-updated first, as serializable summaries with document counts, color tag, notes, and sync state.',
    input: 'none',
    producesRunReport: false,
    recommendedFor: ['finding a projectId before run-project-batch', 'reporting on saved local work'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'none',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'create-project',
    browserMethod: 'createProject(name)',
    description: 'Create and persist a new empty local Library project, returning its serializable summary. Nothing is uploaded.',
    input: 'project name string or { name }',
    producesRunReport: false,
    recommendedFor: ['starting a client or shoot folder before adding documents'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'project-library',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'update-project-metadata',
    browserMethod: 'updateProjectMetadata(projectId, patch)',
    description: 'Set a local Library project\'s notes and/or color tag. The color tag is validated against the closed eight-value set at execution; null clears it.',
    input: '{ projectId, notes?, colorTag? }',
    producesRunReport: false,
    recommendedFor: ['labelling a project after a batch', 'recording operator notes on saved work'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'project-library',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
  {
    command: 'get-project-analytics',
    browserMethod: 'getProjectAnalytics(projectId)',
    description: 'Read honest device-local rollup analytics for one Library project: document, layer, pixel, metadata and snapshot totals plus open history. Never uploaded.',
    input: 'project id string or { projectId }',
    producesRunReport: false,
    recommendedFor: ['sizing a project before queueing a batch', 'reporting local storage use'],
    requiresOpenDocument: false,
    schemaRef: 'schemas/visible-agent-command.schema.json',
    sideEffect: 'none',
    transports: ALL_AGENT_TRANSPORTS,
    validatesWith: 'npm run automation:validate -- --command ./agent-command.json',
  },
] as const satisfies readonly AutomationAgentCapability[];

export const AUTOMATION_LLM_TOOL_MANIFEST = {
  name: 'gimpshop-web-automation',
  version: '2.0.0',
  browserApi: {
    global: AUTOMATION_BROWSER_GLOBAL,
    methods: AUTOMATION_BROWSER_API_METHODS,
    domEvents: {
      command: AUTOMATION_COMMAND_EVENT,
      commands: AUTOMATION_EVENT_COMMANDS,
      manifestElementId: AUTOMATION_MANIFEST_ELEMENT_ID,
      openAiRun: OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
      readyAttribute: AUTOMATION_READY_ATTRIBUTE,
      report: AUTOMATION_REPORT_EVENT,
      result: AUTOMATION_RESULT_EVENT,
    },
    visibleFallback: {
      agentCommandAttribute: 'data-automation-agent-command',
      commandSchema: AUTOMATION_AGENT_COMMAND_SCHEMA,
      examples: AUTOMATION_AGENT_COMMAND_EXAMPLES,
      agentCommandTextareaLabel: 'Automation agent command',
      runButtonLabel: 'Run Agent Command',
    },
  },
  agentCapabilities: AUTOMATION_AGENT_CAPABILITIES,
  tools: [
    {
      name: 'gimpshop.get_status',
      description: 'Read the current editor readiness, document, active layer, selection, history, viewport, color, memory, and recipe-count status before choosing a mutating command.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: 'gimpshop.list_editor_commands',
      description: 'Search the live GIMPshop menu, tool, preset, and command-palette surface. Returns semantic ids, current availability, disabled reasons, dialog requirements, side effects, and confirmation requirements.',
      inputSchema: AUTOMATION_EDITOR_COMMAND_LIST_SCHEMA,
    },
    {
      name: 'gimpshop.preview_editor_command',
      description: 'Dry-run one semantic editor command id and return its current availability and safety metadata without invoking it.',
      inputSchema: AUTOMATION_EDITOR_COMMAND_PREVIEW_SCHEMA,
    },
    {
      name: 'gimpshop.run_editor_command',
      description: 'Invoke one reviewed semantic editor command. Set allowUi only for commands that should open a visible dialog, supply parameters to complete a declared dialog command without one, and set confirmed only after reviewing destructive or external side effects.',
      inputSchema: AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA,
    },
    {
      name: 'gimpshop.get_creative_brief_example',
      description: 'Return a valid creative brief object that can be edited for a client, campaign, channel list, or recurring designer queue.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: 'gimpshop.plan_creative_brief',
      description: 'Plan a campaign or client creative brief into a validated job sheet, run manifest, and first visible Agent Command JSON without mutating the document.',
      inputSchema: AUTOMATION_CREATIVE_BRIEF_SCHEMA,
    },
    {
      name: 'gimpshop.list_task_packs',
      description: 'List shipped designer loop task packs with their task brief, loop type, handoff checks, and ready Agent Command payload.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: 'gimpshop.get_task_pack_command',
      description: 'Return the exact visible Agent Command JSON for a shipped designer loop task pack so an agent can adapt or run it.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', enum: AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => pack.id) },
        },
      },
    },
    {
      name: 'gimpshop.run_task_pack',
      description: 'Run a shipped designer loop task pack by id, creating its canvas and leaving the normal visible run report for the operator.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', enum: AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => pack.id) },
        },
      },
    },
    {
      name: 'gimpshop.create_blank_document',
      description: 'Create a new named blank document with a known canvas size so an agent can bootstrap a recipe run without a human opening a file first.',
      inputSchema: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
    },
    {
      name: 'gimpshop.create_and_apply_recipe',
      description: 'Create a new blank document and immediately apply a generated editable recipe, leaving the normal visible run report for the operator.',
      inputSchema: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA,
    },
    {
      name: 'gimpshop.create_and_apply_recipe_variant_queue',
      description: 'Create a new blank document and run one generated templated recipe across a named variant queue, leaving the normal multi-variant report.',
      inputSchema: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA,
    },
    {
      name: 'gimpshop.validate_recipe',
      description: 'Validate a GIMPshop automation recipe before asking the browser editor to run it.',
      inputSchema: AUTOMATION_RECIPE_SCHEMA,
    },
    {
      name: 'gimpshop.import_recipe',
      description: 'Save a validated custom recipe into the browser editor so it can be reused by humans or agents.',
      inputSchema: AUTOMATION_RECIPE_SCHEMA,
    },
    {
      name: 'gimpshop.apply_recipe',
      description: 'Apply editable recipe steps to the active document and run export steps through the browser download path.',
      inputSchema: AUTOMATION_RECIPE_SCHEMA,
    },
    {
      name: 'gimpshop.apply_photo_action',
      description: 'Apply one published photo action such as denoise, dehaze, equalize, content-aware-fill, oil-paint, pixel-sort, retinex, or surface-blur to the active document through the normal recipe/runtime path.',
      inputSchema: AUTOMATION_PHOTO_ACTION_TOOL_SCHEMA,
    },
    {
      name: 'gimpshop.apply_recipe_with_variables',
      description: 'Apply a reusable template recipe with per-job variables such as headline, accent color, client name, and export suffix.',
      inputSchema: {
        type: 'object',
        required: ['recipe'],
        additionalProperties: false,
        properties: {
          recipe: AUTOMATION_RECIPE_SCHEMA,
          variables: AUTOMATION_VARIABLES_SCHEMA,
        },
      },
    },
    {
      name: 'gimpshop.apply_recipe_variant_queue',
      description: 'Run one templated recipe across multiple parameter sets and return a multi-variant report for social, thumbnail, product, or client-proof loops.',
      inputSchema: {
        type: 'object',
        required: ['recipe', 'variants'],
        additionalProperties: false,
        properties: {
          recipe: AUTOMATION_RECIPE_SCHEMA,
          variants: AUTOMATION_VARIANT_QUEUE_SCHEMA,
        },
      },
    },
    {
      name: 'gimpshop.run_project_batch',
      description: 'Queue one recipe across every document in a saved local Library project and return a durable local job receipt. It does not synchronously return a combined batch report. Reuse idempotencyKey only to retry the identical request.',
      inputSchema: {
        type: 'object',
        required: ['projectId', 'recipe'],
        additionalProperties: false,
        properties: {
          projectId: { type: 'string', description: 'Id of the saved Library project whose documents will be batched, in the project document order.' },
          idempotencyKey: { type: 'string', minLength: 8, maxLength: 96, pattern: '^[A-Za-z0-9_-]{8,96}$', description: 'Optional stable key for retrying the identical queued request.' },
          recipe: AUTOMATION_RECIPE_SCHEMA,
          variables: AUTOMATION_VARIABLES_SCHEMA,
        },
      },
    },
  ],
  designerLoopTaskPacks: AUTOMATION_DESIGNER_LOOP_TASK_PACKS,
  builtInRecipeIds: BUILT_IN_AUTOMATION_RECIPES.map((recipe) => recipe.id),
  agentPlaybook: {
    format: 'markdown',
    title: 'GIMPshop Web Automation Agent Playbook',
    content: automationAgentPlaybookMarkdown(),
  },
} as const;

export interface AutomationApiToolDefinition {
  type: 'function';
  name: string;
  description: string;
  parameters: unknown;
  x_gimpshopToolName: string;
}

export function automationApiSafeToolName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

export function automationCanonicalToolName(name: string): string {
  const exact = AUTOMATION_LLM_TOOL_MANIFEST.tools.find((tool) => tool.name === name);

  if (exact) {
    return exact.name;
  }

  const normalized = AUTOMATION_LLM_TOOL_MANIFEST.tools.find((tool) => automationApiSafeToolName(tool.name) === name);

  return normalized?.name ?? name;
}

export function automationApiToolDefinitions(): AutomationApiToolDefinition[] {
  return AUTOMATION_LLM_TOOL_MANIFEST.tools.map((tool) => ({
    type: 'function',
    name: automationApiSafeToolName(tool.name),
    description: tool.description,
    parameters: tool.inputSchema,
    x_gimpshopToolName: tool.name,
  }));
}

export function automationLlmPrompt(): string {
  return [
    'You are preparing a GIMPshop Web automation recipe for a designer.',
    'Return only JSON that matches the GIMPshop Automation Recipe schema.',
    'For repeatable loops, declare recipe.parameters and use {{parameterId}} placeholders in text, colors, file suffixes, and operator notes.',
    'When running a templated recipe through the browser API, pass variables as the second argument or as { id, variables } / { json, variables } in DOM event payloads.',
    'For multiple copy/design variants, pass an array of variable objects or { name, variables } jobs to runRecipeVariantsById or runRecipeJsonVariants.',
    'For a saved Library project, call gimpshop.run_project_batch with its projectId and a recipe; it queues a durable local job receipt rather than returning a combined batch report. Supply idempotencyKey only when retrying the identical request.',
    'If page globals or event constructors are unavailable, fill the Automation panel Agent Command textarea with JSON that matches the GIMPshop Visible Agent Command schema, then click Run Agent Command.',
    'Use the same command names for DOM events and the visible Agent Command inbox.',
    'Run get-status as a preflight before editing so you know whether a document is open and which layer is active; if no document is open, prefer create-and-run-recipe-json or create-and-run-recipe-json-variants for one-step generated jobs, or use create-blank-document before later commands.',
    'For a capability not represented by a recipe step, call list-editor-commands, then preview-editor-command, then run-editor-command with the returned semantic id. Respect enabled, disabledReason, requiresInput, requiresConfirmation, parameters, and sideEffect.',
    'Only set run-editor-command.confirmed after user approval for destructive or external work. Only set allowUi when a human can finish the visible dialog. If preview-editor-command returns a parameters schema, send every declared parameter and no others: values are validated exactly and an out-of-range value is refused, never clamped.',
    'Use run-openai-mock-edit for no-key visible-command proof. For a live provider run, use the external Node CLI handoff; the browser never accepts a provider key.',
    'Use the generated Agent Playbook for transport choice, visible fallback details, and Run Report checks.',
    'When the user describes a campaign, client, channel list, or recurring queue, call get-creative-brief-example or plan-creative-brief before hand-authoring task-pack ids.',
    'For common designer loops, call list-task-packs, get-task-pack-command, or run-task-pack-by-id before generating a new recipe from scratch.',
    'For a single image-processing request such as denoise, dehaze, equalize, oil paint, retinex, halftone, or content-aware fill, prefer gimpshop.apply_photo_action before hand-authoring a full recipe.',
    'Prefer editable steps over destructive edits: apply-photo-action, look presets, text layers, style presets, colors, resize, and export steps.',
    'Use operator-note for actions that still need a person: human file choice, logo replacement, and visual judgement about the image, including masking decided by eye. A command whose preview publishes a parameters schema is not one of those — send its parameters and run it.',
    'Built-in recipe ids: ' + BUILT_IN_AUTOMATION_RECIPES.map((recipe) => recipe.id).join(', '),
  ].join('\n');
}
