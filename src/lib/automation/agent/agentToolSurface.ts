/**
 * The closed per-tool facts for Agent Run.
 *
 * Keep every member of `AGENT_TOOL_NAMES` in this table.  Consumers
 * deliberately read it instead of maintaining a second per-tool side-effect,
 * parser, explanation, capability-class, or execution-policy list.  The name
 * tuple itself is declared once in `./agentToolNames` and re-exported below —
 * adding a tool still means adding it there *and* giving it its facts here.
 */
import type { AgentToolNameV1 } from './agentToolNames';
import type { AgentOperationClassV1 } from './agentOperationAllowlist';
import type { AgentImageInspectionMetric } from './agentImageInspection';
import { AGENT_LAYER_BLEND_MODE_IDS } from './agentDocumentGraph';
import { AGENT_ADJUSTMENT_OPS_V1 } from './agentAdjustment';
import { AGENT_EFFECT_OPS_V1 } from './agentEffect';
import { AGENT_LAYER_TRANSFORM_ANCHORS_V1, AGENT_LAYER_TRANSFORM_OPERATIONS_V1 } from './agentLayerTransform';
import { AGENT_LAYER_STACK_ACTIONS_V1, AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1 } from './agentLayerStack';
import { AGENT_LAYER_MASK_OPERATIONS_V1 } from './agentLayerMask';
import { AGENT_RECIPE_ACTION_LIMITS_V1, AGENT_TEXT_FONT_FAMILIES_V1 } from './agentRecipeActions';
import { AGENT_RASTER_TRANSFORM_OPERATIONS_V1 } from './agentRasterTransform';
import { AGENT_SAVED_SELECTION_MAX_SLOT_V1, AGENT_SAVED_SELECTION_MIN_SLOT_V1, AGENT_SELECTION_COMBINE_MODES_V1, AGENT_SELECTION_OPERATIONS_V1 } from './agentSelection';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '../project/aiTreatmentPlan';
import { AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1 } from './agentCapabilityCatalog';
import { OP_DEFINITIONS } from '@/engine/ops/registry';

// The name tuple itself lives in the dependency-light `./agentToolNames` leaf
// so a consumer that needs only the names does not drag every per-tool parser
// below across a chunk boundary. It is re-exported here because this module
// stays the place the rest of the codebase reads the tool surface from.
export { AGENT_TOOL_NAMES, type AgentToolNameV1 } from './agentToolNames';

export type AgentToolArgsParserV1 =
  | 'empty'
  | 'plain'
  | 'single-recipe'
  | 'set-layer-properties'
  | 'inspect-image'
  | 'inspect-rect'
  | 'add-adjustment'
  | 'transform-layer'
  | 'transform-raster-layer'
  | 'resize-canvas'
  | 'apply-portable-look'
  | 'add-text-layer'
  | 'manage-effect'
  | 'manage-selection'
  | 'manage-layer-stack'
  | 'manage-layer-mask'
  | 'request-export';

/** Stable labels identify the pre-existing branch, never grant authority. */
export type AgentToolExecutionPolicyBranchV1 =
  | 'get-status'
  | 'inspect-image-or-rect'
  | 'apply-or-validate-recipe'
  | 'set-layer-properties'
  | 'add-adjustment'
  | 'transform-layer'
  | 'transform-raster-layer'
  | 'revert-last-agent-change'
  | 'resize-canvas'
  | 'apply-portable-look'
  | 'add-text-layer'
  | 'manage-effect'
  | 'manage-selection'
  | 'manage-layer-stack'
  | 'manage-layer-mask'
  | 'request-export';

export type AgentToolSideEffectV1 = 'none' | 'mutation';

/** JSON-schema subset sent as a provider function's base parameter grammar. */
export interface AgentProviderToolSchemaV1 {
  readonly additionalProperties: false;
  /**
   * ADR 0032/D10: a top-level `anyOf` of bare `required` alternatives is the
   * one union form admitted here — it expresses an either/or argument grammar
   * (resize_canvas) without a discriminated union of whole shapes, which the
   * live provider handles unreliably. The strict local parser stays
   * authoritative for true exclusivity.
   */
  readonly anyOf?: readonly Readonly<{ required: readonly string[] }>[];
  readonly description?: string;
  readonly properties: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
  readonly type: 'object';
}

/**
 * D10: the one declared layer-handle grammar, adopted from the widest
 * pre-existing spelling (transform_layer's, up to `layer-9999`). Declared
 * patterns may be wider than a local parser's acceptance — a handle only ever
 * comes from the current `documentGraph`, and the parser stays authoritative —
 * but they must not disagree with each other.
 */
export const AGENT_LAYER_HANDLE_PATTERN_V1 = '^layer-(?:[1-9]|[1-9][0-9]{0,3})$';
const LAYER_HANDLE = { pattern: AGENT_LAYER_HANDLE_PATTERN_V1, type: 'string' } as const;

/**
 * ADR 0032: the full closed inspection metric vocabulary (the ADR 0031
 * perception metrics included) is declared on the one inspection door.
 */
const AGENT_INSPECT_METRIC_IDS_V1 = [
  'luminance-percentiles', 'channel-means', 'clipping', 'contrast', 'noise', 'edge-sharpness', 'alpha-coverage',
  'luminance-histogram', 'zone-stats', 'white-balance', 'saturation', 'selection-coverage',
] as const satisfies readonly AgentImageInspectionMetric[];

const EMPTY_AGENT_TOOL_SCHEMA = { additionalProperties: false, properties: {}, type: 'object' } as const;
const AGENT_PROVIDER_PHOTO_ACTION_IDS: readonly string[] = AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1;
const AGENT_PROVIDER_PHOTO_ACTION_SCHEMA = { additionalProperties: false, properties: { action: { enum: AGENT_PROVIDER_PHOTO_ACTION_IDS, type: 'string' } }, required: ['action'], type: 'object' } as const;
const AGENT_SET_LAYER_PROPERTIES_SCHEMA = { additionalProperties: false, properties: { blendMode: { enum: AGENT_LAYER_BLEND_MODE_IDS, type: 'string' }, layer: LAYER_HANDLE, opacityBps: { maximum: 10_000, minimum: 0, type: 'integer' }, visible: { type: 'boolean' } }, required: ['layer'], type: 'object' } as const;
const AGENT_INSPECT_METRICS_PROPERTY = { items: { enum: AGENT_INSPECT_METRIC_IDS_V1, type: 'string' }, maxItems: AGENT_INSPECT_METRIC_IDS_V1.length, minItems: 1, type: 'array' } as const;
const AGENT_INSPECT_RECT_PROPERTY = { additionalProperties: false, properties: { x: { minimum: 0, type: 'integer' }, y: { minimum: 0, type: 'integer' }, width: { minimum: 1, type: 'integer' }, height: { minimum: 1, type: 'integer' } }, required: ['x', 'y', 'width', 'height'], type: 'object' } as const;
const AGENT_INSPECT_IMAGE_SCHEMA = { additionalProperties: false, properties: { metrics: AGENT_INSPECT_METRICS_PROPERTY, rect: { ...AGENT_INSPECT_RECT_PROPERTY, description: 'Document-pixel rectangle. Supply exactly when scope is "rect", never otherwise.' }, scope: { description: 'Whole document, active layer, current selection, or "rect" — a bounded read of one explicit document rectangle.', enum: ['document', 'active-layer', 'selection', 'rect'], type: 'string' } }, required: ['scope', 'metrics'], type: 'object' } as const;
const AGENT_INSPECT_RECT_SCHEMA = { additionalProperties: false, properties: { metrics: AGENT_INSPECT_METRICS_PROPERTY, rect: AGENT_INSPECT_RECT_PROPERTY, scope: { enum: ['rect'], type: 'string' } }, required: ['scope', 'rect', 'metrics'], type: 'object' } as const;
const AGENT_ADD_ADJUSTMENT_SCHEMA = { additionalProperties: false, properties: { action: { enum: ['add'], type: 'string' }, layer: LAYER_HANDLE, op: { enum: AGENT_ADJUSTMENT_OPS_V1, type: 'string' }, opacityBps: { maximum: 10_000, minimum: 1, type: 'integer' }, params: { additionalProperties: false, minProperties: 1, properties: { blackLevel: { maximum: 0.95, minimum: -0.25, type: 'number' }, brightness: { maximum: 1, minimum: -1, type: 'number' }, contrast: { maximum: 1, minimum: -1, type: 'number' }, exposure: { maximum: 8, minimum: -8, type: 'number' }, saturation: { maximum: 1, minimum: -1, type: 'number' }, scale: { maximum: 3, minimum: 0, type: 'number' }, stdDev: { maximum: 4, minimum: 0.24, type: 'number' }, temperature: { maximum: 1, minimum: -1, type: 'number' }, threshold: { maximum: 1, minimum: 0, type: 'number' }, tint: { maximum: 1, minimum: -1, type: 'number' }, vibrance: { maximum: 1, minimum: -1, type: 'number' } }, type: 'object' }, target: { enum: ['document', 'layer'], type: 'string' } }, required: ['action', 'target', 'op', 'params'], type: 'object' } as const;
// ADR 0032: transform_layer's declared operation enum folds in the whole-layer
// raster flips, so one transform door is taught once. A flip call is collapsed
// back onto the unchanged transform_raster_layer parser/policy branch.
const AGENT_TRANSFORM_LAYER_SCHEMA = { additionalProperties: false, properties: { anchor: { enum: AGENT_LAYER_TRANSFORM_ANCHORS_V1, type: 'string' }, edge: { enum: ['left', 'horizontal-center', 'right', 'top', 'vertical-center', 'bottom'], type: 'string' }, layer: LAYER_HANDLE, milliDegrees: { description: 'Absolute target rotation in degrees × 1,000 (for example 90° = 90000, one full turn = 360000). Never a relative delta.', maximum: 360_000, minimum: -360_000, type: 'integer' }, operation: { description: 'flip-horizontal and flip-vertical are whole-layer raster flips of the current editable raster layer and take only layer plus operation.', enum: [...AGENT_LAYER_TRANSFORM_OPERATIONS_V1, ...AGENT_RASTER_TRANSFORM_OPERATIONS_V1], type: 'string' }, target: { enum: ['canvas', 'selection'], type: 'string' }, x: { maximum: 1_000_000, minimum: -1_000_000, type: 'integer' }, y: { maximum: 1_000_000, minimum: -1_000_000, type: 'integer' } }, required: ['layer', 'operation'], type: 'object' } as const;
const AGENT_RASTER_TRANSFORM_SCHEMA = { additionalProperties: false, properties: { layer: LAYER_HANDLE, operation: { enum: AGENT_RASTER_TRANSFORM_OPERATIONS_V1, type: 'string' } }, required: ['layer', 'operation'], type: 'object' } as const;
const AGENT_RESIZE_CANVAS_SCHEMA = { additionalProperties: false, anyOf: [{ required: ['width', 'height', 'anchor'] }, { required: ['operation'] }], description: 'Exactly one of two argument shapes: an anchored resize (width, height, and anchor together, nothing else) OR a single whole-document operation alone — never both in one call.', properties: { anchor: { enum: ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'], type: 'string' }, height: { maximum: AGENT_RECIPE_ACTION_LIMITS_V1.maxCanvasEdge, minimum: 1, type: 'integer' }, operation: { enum: ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw'], type: 'string' }, width: { maximum: AGENT_RECIPE_ACTION_LIMITS_V1.maxCanvasEdge, minimum: 1, type: 'integer' } }, type: 'object' } as const;
const AGENT_PORTABLE_LOOK_SCHEMA = { additionalProperties: false, properties: { layer: LAYER_HANDLE, presetId: { enum: AI_TREATMENT_PORTABLE_LOOK_IDS, type: 'string' } }, required: ['layer', 'presetId'], type: 'object' } as const;
const AGENT_ADD_TEXT_LAYER_SCHEMA = { additionalProperties: false, properties: { align: { enum: ['left', 'center', 'right'], type: 'string' }, bold: { type: 'boolean' }, color: { pattern: '^#[0-9a-fA-F]{6}$', type: 'string' }, content: { maxLength: AGENT_RECIPE_ACTION_LIMITS_V1.maxTextCharacters, minLength: 1, type: 'string' }, fontFamily: { enum: AGENT_TEXT_FONT_FAMILIES_V1, type: 'string' }, fontSize: { maximum: AGENT_RECIPE_ACTION_LIMITS_V1.maxFontSize, minimum: AGENT_RECIPE_ACTION_LIMITS_V1.minFontSize, type: 'integer' }, fontStretch: { maximum: AGENT_RECIPE_ACTION_LIMITS_V1.maxFontStretch, minimum: AGENT_RECIPE_ACTION_LIMITS_V1.minFontStretch, type: 'integer' }, fontWeight: { maximum: AGENT_RECIPE_ACTION_LIMITS_V1.maxFontWeight, minimum: AGENT_RECIPE_ACTION_LIMITS_V1.minFontWeight, type: 'integer' }, italic: { type: 'boolean' }, letterSpacing: { maximum: AGENT_RECIPE_ACTION_LIMITS_V1.maxLetterSpacing, minimum: AGENT_RECIPE_ACTION_LIMITS_V1.minLetterSpacing, multipleOf: 0.1, type: 'number' }, lineHeight: { maximum: AGENT_RECIPE_ACTION_LIMITS_V1.maxLineHeight, minimum: AGENT_RECIPE_ACTION_LIMITS_V1.minLineHeight, multipleOf: 0.01, type: 'number' } }, required: ['content'], type: 'object' } as const;
const AGENT_EFFECT_PARAM_PROPERTIES = Object.freeze(Object.fromEntries(OP_DEFINITIONS.filter((definition) => AGENT_EFFECT_OPS_V1.includes(definition.type)).flatMap((definition) => definition.params.map((param) => [param.name, Array.isArray(param.defaultValue) && (param.kind === 'slider' || param.kind === 'angle') ? { items: { maximum: param.max, minimum: param.min, type: 'number' }, maxItems: param.defaultValue.length, minItems: param.defaultValue.length, type: 'array' } : param.kind === 'levels' ? { additionalProperties: false, properties: Object.fromEntries(['value', 'red', 'green', 'blue', 'alpha'].map((channel) => [channel, { additionalProperties: false, properties: { clampInput: { type: 'boolean' }, clampOutput: { type: 'boolean' }, gamma: { maximum: 10, minimum: 0.1, type: 'number' }, highInput: { maximum: 1, minimum: 0, type: 'number' }, highOutput: { maximum: 1, minimum: 0, type: 'number' }, lowInput: { maximum: 1, minimum: 0, type: 'number' }, lowOutput: { maximum: 1, minimum: 0, type: 'number' } }, required: ['lowInput', 'highInput', 'gamma', 'lowOutput', 'highOutput', 'clampInput', 'clampOutput'], type: 'object' }])), required: ['value', 'red', 'green', 'blue', 'alpha'], type: 'object' } : {}]))));
const AGENT_MANAGE_EFFECT_SCHEMA = { additionalProperties: false, properties: { action: { enum: ['add', 'update', 'remove', 'toggle'], type: 'string' }, enabled: { type: 'boolean' }, effectIndex: { maximum: 255, minimum: 0, type: 'integer' }, layer: LAYER_HANDLE, op: { enum: AGENT_EFFECT_OPS_V1, type: 'string' }, opacityBps: { maximum: 10_000, minimum: 1, type: 'integer' }, params: { additionalProperties: false, maxProperties: 32, properties: AGENT_EFFECT_PARAM_PROPERTIES, type: 'object' }, target: { enum: ['document', 'layer'], type: 'string' } }, required: ['action', 'target', 'op'], type: 'object' } as const;
const AGENT_MANAGE_SELECTION_SCHEMA = { additionalProperties: false, properties: { combine: { enum: AGENT_SELECTION_COMBINE_MODES_V1, type: 'string' }, criterion: { enum: ['composite', 'red', 'green', 'blue', 'alpha', 'hue', 'saturation', 'value'], type: 'string' }, feather: { maximum: 256, minimum: 0, type: 'integer' }, invert: { type: 'boolean' }, mode: { enum: AGENT_SELECTION_COMBINE_MODES_V1, type: 'string' }, operation: { enum: AGENT_SELECTION_OPERATIONS_V1, type: 'string' }, radius: { maximum: 512, minimum: 1, type: 'integer' }, reference: { enum: ['foreground', 'background', 'last-picked'], type: 'string' }, source: { enum: ['layer-bounds', 'text-outline'], type: 'string' }, slot: { maximum: AGENT_SAVED_SELECTION_MAX_SLOT_V1, minimum: AGENT_SAVED_SELECTION_MIN_SLOT_V1, type: 'integer' }, threshold: { maximum: 255, minimum: 0, type: 'integer' } }, required: ['operation'], type: 'object' } as const;
const AGENT_MANAGE_LAYER_MASK_SCHEMA = { additionalProperties: false, properties: { operation: { enum: AGENT_LAYER_MASK_OPERATIONS_V1, type: 'string' }, enabled: { type: 'boolean' } }, required: ['operation'], type: 'object' } as const;
const AGENT_MANAGE_LAYER_STACK_SCHEMA = { additionalProperties: false, properties: { action: { enum: AGENT_LAYER_STACK_ACTIONS_V1, type: 'string' }, adjustmentScope: { enum: ['backdrop', 'group', 'clipping-base'], type: 'string' }, clipToBelow: { type: 'boolean' }, colorLabel: { enum: ['none', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'], type: 'string' }, direction: { enum: ['up', 'down', 'top', 'bottom'], type: 'string' }, layer: LAYER_HANDLE, locked: { type: 'boolean' }, maskEnabled: { type: 'boolean' }, name: { maxLength: 128, minLength: 1, type: 'string' }, op: { enum: AGENT_EFFECT_OPS_V1, type: 'string' }, presetId: { enum: AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1, type: 'string' } }, required: ['layer', 'action'], type: 'object' } as const;
// D10: only format, scope, and background are decisions the goal must supply;
// every bound and naming input is optional with a documented default that the
// local parser (parseAgentExportRequestV1) applies harness-side.
const AGENT_EXPORT_REQUEST_SCHEMA = { additionalProperties: false, properties: { background: { enum: ['transparent', 'white', 'black'], type: 'string' }, count: { const: 1, description: 'Optional; always 1 in Agent V1.', type: 'integer' }, filenamePattern: { description: 'Optional; default "<filenamePrefix>-{index}.{format}". Must start with filenamePrefix and contain {index} and {format} exactly once each.', maxLength: 160, minLength: 1, type: 'string' }, filenamePrefix: { description: 'Optional; default "export".', maxLength: 80, minLength: 1, type: 'string' }, format: { enum: ['png', 'jpeg', 'webp', 'avif', 'tiff'], type: 'string' }, maxBytes: { description: 'Optional; default 52428800 (50 MiB).', maximum: 1_073_741_824, minimum: 1, type: 'integer' }, maxPixels: { description: 'Optional; default 50000000 (50 megapixels).', maximum: 268_435_456, minimum: 1, type: 'integer' }, quality: { description: 'Optional; default 0.9.', maximum: 1, minimum: 0, type: 'number' }, scale: { description: 'Optional; default 1.', maximum: 8, minimum: 0.01, type: 'number' }, scope: { enum: ['document', 'active-layer', 'selection'], type: 'string' } }, required: ['format', 'scope', 'background'], type: 'object' } as const;

export interface AgentToolSurfaceEntryV1 {
  readonly argsParser: AgentToolArgsParserV1;
  readonly executionPolicyBranch: AgentToolExecutionPolicyBranchV1;
  readonly sideEffect: AgentToolSideEffectV1;
  readonly stepCapabilityClass: AgentOperationClassV1 | null;
  readonly stepCopy: string;
  readonly providerSchema: AgentProviderToolSchemaV1 | null;
}

/**
 * Exhaustive by construction: removing any tool's side effect, parser, copy,
 * class, or policy identity is a TypeScript error.
 */
export const AGENT_TOOL_SURFACE_V1: Readonly<Record<AgentToolNameV1, AgentToolSurfaceEntryV1>> = Object.freeze({
  'gimpshop.get_status': { argsParser: 'empty', executionPolicyBranch: 'get-status', sideEffect: 'none', stepCapabilityClass: 'inspect-document', stepCopy: 'Read the current local document status.', providerSchema: EMPTY_AGENT_TOOL_SCHEMA },
  'gimpshop.inspect_image': { argsParser: 'inspect-image', executionPolicyBranch: 'inspect-image-or-rect', sideEffect: 'none', stepCapabilityClass: 'inspect-document', stepCopy: 'Take a bounded local numeric measurement of the image.', providerSchema: AGENT_INSPECT_IMAGE_SCHEMA },
  'gimpshop.inspect_rect': { argsParser: 'inspect-rect', executionPolicyBranch: 'inspect-image-or-rect', sideEffect: 'none', stepCapabilityClass: 'inspect-document', stepCopy: 'Take a bounded local numeric measurement inside one rectangle.', providerSchema: AGENT_INSPECT_RECT_SCHEMA },
  'gimpshop.validate_recipe': { argsParser: 'single-recipe', executionPolicyBranch: 'apply-or-validate-recipe', sideEffect: 'none', stepCapabilityClass: 'photo-actions', stepCopy: 'Check one closed local recipe step without applying it.', providerSchema: null },
  'gimpshop.apply_recipe': { argsParser: 'single-recipe', executionPolicyBranch: 'apply-or-validate-recipe', sideEffect: 'mutation', stepCapabilityClass: 'photo-actions', stepCopy: 'Apply one validated closed local recipe step.', providerSchema: AGENT_PROVIDER_PHOTO_ACTION_SCHEMA },
  'gimpshop.set_layer_properties': { argsParser: 'set-layer-properties', executionPolicyBranch: 'set-layer-properties', sideEffect: 'mutation', stepCapabilityClass: 'layer-properties', stepCopy: 'Change layer opacity, blend mode, or visibility.', providerSchema: AGENT_SET_LAYER_PROPERTIES_SCHEMA },
  'gimpshop.add_adjustment': { argsParser: 'add-adjustment', executionPolicyBranch: 'add-adjustment', sideEffect: 'mutation', stepCapabilityClass: 'non-destructive-effects', stepCopy: 'Add one non-destructive adjustment to the editable node stack.', providerSchema: AGENT_ADD_ADJUSTMENT_SCHEMA },
  'gimpshop.transform_layer': { argsParser: 'transform-layer', executionPolicyBranch: 'transform-layer', sideEffect: 'mutation', stepCapabilityClass: 'layer-transform', stepCopy: 'Position, rotate, align, snap, centre, fit, or fill a layer.', providerSchema: AGENT_TRANSFORM_LAYER_SCHEMA },
  'gimpshop.revert_last_agent_change': { argsParser: 'empty', executionPolicyBranch: 'revert-last-agent-change', sideEffect: 'mutation', stepCapabilityClass: null, stepCopy: 'Revert the previous Agent Run edit through native undo.', providerSchema: EMPTY_AGENT_TOOL_SCHEMA },
  'gimpshop.resize_canvas': { argsParser: 'resize-canvas', executionPolicyBranch: 'resize-canvas', sideEffect: 'mutation', stepCapabilityClass: 'canvas-size', stepCopy: 'Resize the document canvas.', providerSchema: AGENT_RESIZE_CANVAS_SCHEMA },
  'gimpshop.apply_portable_look': { argsParser: 'apply-portable-look', executionPolicyBranch: 'apply-portable-look', sideEffect: 'mutation', stepCapabilityClass: 'portable-looks', stepCopy: 'Apply one reviewed portable look as editable local effects.', providerSchema: AGENT_PORTABLE_LOOK_SCHEMA },
  'gimpshop.add_text_layer': { argsParser: 'add-text-layer', executionPolicyBranch: 'add-text-layer', sideEffect: 'mutation', stepCapabilityClass: 'text-creation', stepCopy: 'Add one reviewed text layer.', providerSchema: AGENT_ADD_TEXT_LAYER_SCHEMA },
  'gimpshop.manage_effect': { argsParser: 'manage-effect', executionPolicyBranch: 'manage-effect', sideEffect: 'mutation', stepCapabilityClass: 'non-destructive-effects', stepCopy: 'Add, tune, disable, or remove one non-destructive effect.', providerSchema: AGENT_MANAGE_EFFECT_SCHEMA },
  'gimpshop.manage_selection': { argsParser: 'manage-selection', executionPolicyBranch: 'manage-selection', sideEffect: 'mutation', stepCapabilityClass: 'selection-algebra', stepCopy: 'Change the document selection.', providerSchema: AGENT_MANAGE_SELECTION_SCHEMA },
  'gimpshop.manage_layer_stack': { argsParser: 'manage-layer-stack', executionPolicyBranch: 'manage-layer-stack', sideEffect: 'mutation', stepCapabilityClass: 'layer-stack', stepCopy: 'Rename, reorganize, or add a supported layer in the layer stack.', providerSchema: AGENT_MANAGE_LAYER_STACK_SCHEMA },
  'gimpshop.manage_layer_mask': { argsParser: 'manage-layer-mask', executionPolicyBranch: 'manage-layer-mask', sideEffect: 'mutation', stepCapabilityClass: 'layer-mask-authoring', stepCopy: 'Add or set the enabled state of the active layer mask.', providerSchema: AGENT_MANAGE_LAYER_MASK_SCHEMA },
  'gimpshop.transform_raster_layer': { argsParser: 'transform-raster-layer', executionPolicyBranch: 'transform-raster-layer', sideEffect: 'mutation', stepCapabilityClass: 'raster-layer-flip', stepCopy: 'Flip the active raster layer.', providerSchema: AGENT_RASTER_TRANSFORM_SCHEMA },
  'gimpshop.request_export': { argsParser: 'request-export', executionPolicyBranch: 'request-export', sideEffect: 'none', stepCapabilityClass: null, stepCopy: 'Request human review of one bounded local export.', providerSchema: AGENT_EXPORT_REQUEST_SCHEMA },
});

export function agentToolSurfaceV1(tool: AgentToolNameV1): AgentToolSurfaceEntryV1 {
  return AGENT_TOOL_SURFACE_V1[tool];
}
