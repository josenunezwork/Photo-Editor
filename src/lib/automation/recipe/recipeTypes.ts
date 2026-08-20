/**
 * Recipe, step, parameter and task-pack types, plus the photo-action table the
 * `AutomationPhotoActionId` union is derived from.
 *
 * Split out of the 3,123-line `recipes.ts` at IMP55; `recipes.ts` re-exports
 * everything so no importer had to change in the same commit that moved it.
 */

import type { ExportFormat } from '@/lib/export/encode';
import { AUTOMATION_MINTED_RECIPE_TAG, automationRecipeMintedStepIngestionErrors } from './recipeValidation';
import { AUTOMATION_RECIPE_SCHEMA } from './recipeSchemas';
import { type LookPresetSnapshotV1 } from '../project/lookPresetSnapshots';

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
