/**
 * ADR 0087's deliberately closed Autopilot call vocabulary.
 *
 * This is a second, narrower fence over the ordinary Agent Run parsers.  It
 * is intentionally literal: adding a tool or registry entry elsewhere does
 * not expand an initial-submit task grant.
 */
import { parseAgentAddAdjustmentV1, type AgentAdjustmentOpV1 } from '@/lib/automation/agent/agentAdjustment';
import { parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { parseAgentManageEffectV1, type AgentEffectActionV1, type AgentEffectOpV1 } from '@/lib/automation/agent/agentEffect';
import { parseAgentImageInspectionRequestV1, parseAgentRectInspectionRequestV2 } from '@/lib/automation/agent/agentImageInspectionProtocol';
import { parseAgentRasterTransformV1, type AgentRasterTransformOperationV1 } from '@/lib/automation/agent/agentRasterTransform';
import { parseAgentManageLayerMaskV1, type AgentLayerMaskOperationV1 } from '@/lib/automation/agent/layer/agentLayerMask';
import { parseAgentLayerTransformV1, type AgentLayerTransformOperationIdV1 } from '@/lib/automation/agent/layer/agentLayerTransform';
import { parseAgentManageLayerStackV1, type AgentLayerStackActionIdV1, type AgentLayerStackStylePresetIdV1 } from '@/lib/automation/agent/layer/agentLayerStack';
import { parseAgentAddTextLayerV1, parseAgentApplyPortableLookV1, parseAgentResizeCanvasV1, type AgentApplyPortableLookV1, type AgentDocumentGeometryOperationV1 } from '@/lib/automation/agent/recipe/agentRecipeActions';
import { extractAgentPhotoActionFromArgumentsV1 } from '@/lib/automation/agent/recipe/agentPhotoAction';
import { parseAgentManageSelectionV1, type AgentSelectionOperationV1 } from '@/lib/automation/agent/selection/agentSelection';
import type { AgentToolNameV1 } from '@/lib/automation/agent/capability/agentToolNames';
import { canonicalStableJson } from '@/lib/automation/agent/agentProtocolJson';
import type { AgentOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import { automationCanonicalToolName } from '@/lib/automation/recipe/llmToolManifest';
import { automationToolCallFromUnknown } from '@/lib/automation/recipe/toolCalls';
import type { AutomationPhotoActionId } from '@/lib/automation/recipe/recipeTypes';

export type AgentAutopilotCallDomainV1 = Readonly<{
  readonly canonicalCall: string;
  readonly mutating: boolean;
  readonly operationClass: AgentOperationClassV1 | null;
}>;

const AUTOPILOT_TOOLS_V1 = [
  'gimpshop.get_status', 'gimpshop.inspect_image', 'gimpshop.inspect_rect', 'gimpshop.apply_recipe', 'gimpshop.set_layer_properties', 'gimpshop.add_adjustment', 'gimpshop.transform_layer', 'gimpshop.revert_last_agent_change', 'gimpshop.resize_canvas', 'gimpshop.apply_portable_look', 'gimpshop.add_text_layer', 'gimpshop.manage_effect', 'gimpshop.manage_selection', 'gimpshop.manage_layer_stack', 'gimpshop.manage_layer_mask', 'gimpshop.transform_raster_layer',
] as const satisfies readonly AgentToolNameV1[];
const AUTOPILOT_TOOL_SET_V1 = new Set<string>(AUTOPILOT_TOOLS_V1);
const AUTOPILOT_EFFECT_IDS_V1 = [
  'brightness-contrast', 'levels', 'exposure', 'threshold', 'invert-perceptual', 'invert-linear', 'desaturate', 'posterize', 'hue-saturation', 'color-balance', 'selective-color', 'gaussian-blur', 'unsharp-mask', 'sharpen', 'pixelize', 'vibrance', 'color-temperature', 'black-white', 'channel-mixer', 'solarize', 'box-blur', 'motion-blur', 'radial-blur', 'vignette', 'emboss', 'edge-detect', 'glow', 'halftone', 'twirl', 'ripple', 'waves', 'pinch', 'lens-distortion', 'lens-correction', 'polar-coords', 'gradient-map', 'tritone', 'sepia', 'photo-filter', 'color-fill', 'clarity', 'split-toning', 'chromatic-aberration', 'kaleidoscope', 'oil-paint', 'tilt-shift', 'scanlines', 'high-pass', 'comic', 'sketch', 'dither', 'lens-flare', 'light-leak',
] as const satisfies readonly AgentEffectOpV1[];
const AUTOPILOT_EFFECT_ID_SET_V1 = new Set<string>(AUTOPILOT_EFFECT_IDS_V1);
const AUTOPILOT_ADJUSTMENT_IDS_V1 = ['brightness-contrast', 'exposure', 'vibrance', 'color-temperature', 'sharpen'] as const satisfies readonly AgentAdjustmentOpV1[];
const AUTOPILOT_ADJUSTMENT_ID_SET_V1 = new Set<string>(AUTOPILOT_ADJUSTMENT_IDS_V1);
const AUTOPILOT_LOOK_IDS_V1 = ['vivid', 'dramatic', 'warm-sunset', 'cool-cinema', 'vintage', 'matte-fade', 'portra-soft', 'bw-film', 'sepia', 'dreamy-glow', 'cross-process', 'teal-orange', 'bleach-bypass', 'clarity-pop', 'pencil-sketch', 'comic-book', 'oil-painting', 'lomo', 'tilt-shift-mini', 'cinematic-flare', 'retro-dither', 'vintage-sepia', 'cyanotype', 'risograph'] as const satisfies readonly AgentApplyPortableLookV1['presetId'][];
const AUTOPILOT_LOOK_ID_SET_V1 = new Set<string>(AUTOPILOT_LOOK_IDS_V1);
const AUTOPILOT_STYLE_IDS_V1 = ['soft-shadow', 'hard-shadow', 'outline', 'neon', 'sticker', 'glow-pop', 'embossed', 'chrome', 'gold-foil', 'beveled-button', 'frosted-glass'] as const satisfies readonly AgentLayerStackStylePresetIdV1[];
const AUTOPILOT_STYLE_ID_SET_V1 = new Set<string>(AUTOPILOT_STYLE_IDS_V1);
const AUTOPILOT_PHOTO_ACTION_IDS_V1 = ['adaptive-equalize', 'anisotropic-smooth', 'canny-edges', 'crosshatch', 'dehaze', 'dither', 'denoise', 'equalize', 'halftone', 'ink-sketch', 'low-poly', 'median-denoise', 'normal-map', 'oil-paint', 'pixel-art', 'pixel-sort', 'quantize-colors', 'retinex', 'stipple', 'surface-blur', 'superpixel-mosaic', 'total-variation-denoise'] as const satisfies readonly AutomationPhotoActionId[];
const AUTOPILOT_PHOTO_ACTION_ID_SET_V1 = new Set<string>(AUTOPILOT_PHOTO_ACTION_IDS_V1);
const AUTOPILOT_EFFECT_ACTIONS_V1 = ['add', 'update', 'remove', 'toggle'] as const satisfies readonly AgentEffectActionV1[];
const AUTOPILOT_EFFECT_ACTION_SET_V1 = new Set<string>(AUTOPILOT_EFFECT_ACTIONS_V1);
const AUTOPILOT_LAYER_TRANSFORM_OPERATIONS_V1 = ['set-position', 'rotate', 'center', 'align', 'anchor', 'fit', 'fill'] as const satisfies readonly AgentLayerTransformOperationIdV1[];
const AUTOPILOT_LAYER_TRANSFORM_OPERATION_SET_V1 = new Set<string>(AUTOPILOT_LAYER_TRANSFORM_OPERATIONS_V1);
const AUTOPILOT_RASTER_TRANSFORM_OPERATIONS_V1 = ['flip-horizontal', 'flip-vertical'] as const satisfies readonly AgentRasterTransformOperationV1[];
const AUTOPILOT_RASTER_TRANSFORM_OPERATION_SET_V1 = new Set<string>(AUTOPILOT_RASTER_TRANSFORM_OPERATIONS_V1);
const AUTOPILOT_DOCUMENT_GEOMETRY_OPERATIONS_V1 = ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw'] as const satisfies readonly AgentDocumentGeometryOperationV1[];
const AUTOPILOT_DOCUMENT_GEOMETRY_OPERATION_SET_V1 = new Set<string>(AUTOPILOT_DOCUMENT_GEOMETRY_OPERATIONS_V1);
const AUTOPILOT_SELECTION_OPERATIONS_V1 = ['select-all', 'clear', 'invert', 'feather', 'grow', 'shrink', 'border', 'load-saved-selection', 'color-range', 'selection-from-geometry'] as const satisfies readonly AgentSelectionOperationV1[];
const AUTOPILOT_SELECTION_OPERATION_SET_V1 = new Set<string>(AUTOPILOT_SELECTION_OPERATIONS_V1);
const AUTOPILOT_LAYER_STACK_ACTIONS_V1 = ['rename', 'set-lock', 'set-color-label', 'set-clipping', 'set-mask-enabled', 'set-adjustment-scope', 'move', 'group', 'ungroup', 'add-group', 'apply-style-preset', 'add-layer', 'add-adjustment-layer'] as const satisfies readonly AgentLayerStackActionIdV1[];
const AUTOPILOT_LAYER_STACK_ACTION_SET_V1 = new Set<string>(AUTOPILOT_LAYER_STACK_ACTIONS_V1);
const AUTOPILOT_LAYER_MASK_OPERATIONS_V1 = ['add-white-mask', 'add-black-mask', 'add-mask-from-selection', 'set-mask-enabled'] as const satisfies readonly AgentLayerMaskOperationV1[];
const AUTOPILOT_LAYER_MASK_OPERATION_SET_V1 = new Set<string>(AUTOPILOT_LAYER_MASK_OPERATIONS_V1);
const LAYER_STYLE_ACTION = 'apply-style-preset';

function ownDataRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return null;
  if (Object.getOwnPropertySymbols(value).length !== 0) return null;
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) return null;
  }
  return value as Record<string, unknown>;
}

function exactEmpty(value: unknown): boolean {
  const record = ownDataRecord(value);
  return record !== null && Object.keys(record).length === 0;
}

function literalString(value: Record<string, unknown>, key: string): string | null {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && descriptor.enumerable && Object.prototype.hasOwnProperty.call(descriptor, 'value') && typeof descriptor.value === 'string'
    ? descriptor.value
    : null;
}

function admittedEffect(value: unknown): boolean {
  const parsed = parseAgentManageEffectV1(value);
  return parsed !== null && AUTOPILOT_EFFECT_ACTION_SET_V1.has(parsed.action) && AUTOPILOT_EFFECT_ID_SET_V1.has(parsed.op);
}

function admittedAdjustment(value: unknown): boolean {
  const parsed = parseAgentAddAdjustmentV1(value);
  return parsed !== null && AUTOPILOT_ADJUSTMENT_ID_SET_V1.has(parsed.op);
}

function admittedLayerStack(value: unknown): AgentOperationClassV1 | null {
  const parsed = parseAgentManageLayerStackV1(value);
  if (!parsed || !AUTOPILOT_LAYER_STACK_ACTION_SET_V1.has(parsed.action)) return null;
  if (parsed.action === LAYER_STYLE_ACTION) return AUTOPILOT_STYLE_ID_SET_V1.has(parsed.presetId) ? 'layer-style-presets' : null;
  if (parsed.action === 'add-adjustment-layer' && !AUTOPILOT_EFFECT_ID_SET_V1.has(parsed.op)) return null;
  return 'layer-stack';
}

function admittedPhotoAction(value: unknown): boolean {
  const parsed = extractAgentPhotoActionFromArgumentsV1(value);
  return parsed !== null && AUTOPILOT_PHOTO_ACTION_ID_SET_V1.has(parsed.action);
}

function normalizedProviderPhotoActionArgs(value: Record<string, unknown>): Record<string, unknown> | null {
  if (Object.keys(value).length !== 1) return null;
  const action = literalString(value, 'action');
  if (!action || !AUTOPILOT_PHOTO_ACTION_ID_SET_V1.has(action)) return null;
  const step = Object.freeze(Object.assign(Object.create(null), { action, type: 'apply-photo-action' }));
  const recipe = Object.freeze(Object.assign(Object.create(null), { steps: Object.freeze([step]) }));
  return Object.freeze(Object.assign(Object.create(null), { recipe }));
}

function admittedLayerTransform(value: unknown): boolean {
  const parsed = parseAgentLayerTransformV1(value);
  return parsed !== null && AUTOPILOT_LAYER_TRANSFORM_OPERATION_SET_V1.has(parsed.operation);
}

function admittedResizeCanvas(value: unknown): boolean {
  const parsed = parseAgentResizeCanvasV1(value);
  return parsed !== null && (!('operation' in parsed) || AUTOPILOT_DOCUMENT_GEOMETRY_OPERATION_SET_V1.has(parsed.operation));
}

function admittedSelection(value: unknown): boolean {
  const parsed = parseAgentManageSelectionV1(value);
  return parsed !== null && AUTOPILOT_SELECTION_OPERATION_SET_V1.has(parsed.operation);
}

function admittedLayerMask(value: unknown): boolean {
  const parsed = parseAgentManageLayerMaskV1(value);
  return parsed !== null && AUTOPILOT_LAYER_MASK_OPERATION_SET_V1.has(parsed.operation);
}

function admittedRasterTransform(value: unknown): boolean {
  const parsed = parseAgentRasterTransformV1(value);
  return parsed !== null && AUTOPILOT_RASTER_TRANSFORM_OPERATION_SET_V1.has(parsed.operation);
}

function classify(name: string, args: Record<string, unknown>): Omit<AgentAutopilotCallDomainV1, 'canonicalCall'> | null {
  switch (name) {
    case 'gimpshop.get_status':
      return exactEmpty(args) ? { mutating: false, operationClass: 'inspect-document' } : null;
    case 'gimpshop.inspect_image':
      return parseAgentImageInspectionRequestV1(args) ? { mutating: false, operationClass: 'inspect-document' } : null;
    case 'gimpshop.inspect_rect':
      return parseAgentRectInspectionRequestV2(args) ? { mutating: false, operationClass: 'inspect-document' } : null;
    case 'gimpshop.apply_recipe':
      return admittedPhotoAction(args) ? { mutating: true, operationClass: 'photo-actions' } : null;
    case 'gimpshop.set_layer_properties':
      return parseAgentSetLayerPropertiesV1(args) ? { mutating: true, operationClass: 'layer-properties' } : null;
    case 'gimpshop.add_adjustment':
      return admittedAdjustment(args) ? { mutating: true, operationClass: 'non-destructive-effects' } : null;
    case 'gimpshop.transform_layer':
      return admittedLayerTransform(args) ? { mutating: true, operationClass: 'layer-transform' } : null;
    case 'gimpshop.revert_last_agent_change':
      return exactEmpty(args) ? { mutating: true, operationClass: null } : null;
    case 'gimpshop.resize_canvas':
      return admittedResizeCanvas(args) ? { mutating: true, operationClass: 'canvas-size' } : null;
    case 'gimpshop.apply_portable_look': {
      const parsed = parseAgentApplyPortableLookV1(args);
      return parsed && AUTOPILOT_LOOK_ID_SET_V1.has(parsed.presetId) ? { mutating: true, operationClass: 'portable-looks' } : null;
    }
    case 'gimpshop.add_text_layer':
      return parseAgentAddTextLayerV1(args) ? { mutating: true, operationClass: 'text-creation' } : null;
    case 'gimpshop.update_text_content':
      return null;
    case 'gimpshop.manage_effect':
      return admittedEffect(args) ? { mutating: true, operationClass: 'non-destructive-effects' } : null;
    case 'gimpshop.manage_selection':
      return admittedSelection(args) ? { mutating: true, operationClass: 'selection-algebra' } : null;
    case 'gimpshop.manage_layer_stack': {
      const operationClass = admittedLayerStack(args);
      return operationClass ? { mutating: true, operationClass } : null;
    }
    case 'gimpshop.manage_layer_mask':
      return admittedLayerMask(args) ? { mutating: true, operationClass: 'layer-mask-authoring' } : null;
    case 'gimpshop.transform_raster_layer':
      return admittedRasterTransform(args) ? { mutating: true, operationClass: 'raster-layer-flip' } : null;
    default:
      return null;
  }
}

/**
 * Parses an untrusted provider call, aliases only a manifest-declared name,
 * and intersects it with ADR 0087's frozen literal domain. The ordinary
 * executor must still re-parse and apply all currentness/resource checks.
 */
export function classifyAgentAutopilotCallDomainV1(value: unknown): AgentAutopilotCallDomainV1 | null {
  try {
    const parsed = automationToolCallFromUnknown(value);
    if (!parsed.toolCall || parsed.errors.length !== 0) return null;
    const initialName = automationCanonicalToolName(parsed.toolCall.name);
    const isProviderPhotoAction = initialName === 'gimpshop.apply_photo_action' || initialName === 'gimpshop_apply_photo_action';
    const canonicalName = isProviderPhotoAction ? 'gimpshop.apply_recipe' : initialName;
    if (!AUTOPILOT_TOOL_SET_V1.has(canonicalName)) return null;
    const canonicalArgs = isProviderPhotoAction
      ? normalizedProviderPhotoActionArgs(parsed.toolCall.arguments)
      : parsed.toolCall.arguments;
    if (!canonicalArgs) return null;
    const domain = classify(canonicalName, canonicalArgs);
    if (!domain) return null;
    return Object.freeze({
      canonicalCall: canonicalStableJson({ arguments: canonicalArgs, name: canonicalName }),
      ...domain,
    });
  } catch {
    return null;
  }
}
