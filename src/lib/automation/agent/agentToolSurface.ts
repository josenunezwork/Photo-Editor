/**
 * The closed per-tool facts for Agent Run.
 *
 * Keep every member of `AGENT_TOOL_NAMES` here.  Consumers deliberately read
 * this table instead of maintaining a second per-tool side-effect, parser,
 * explanation, capability-class, or execution-policy list.
 */
import { AGENT_RASTER_TRANSFORM_TOOL_V1 } from './agentRasterTransform';
import type { AgentOperationClassV1 } from './agentOperationAllowlist';

export const AGENT_TOOL_NAMES = [
  'gimpshop.get_status',
  'gimpshop.inspect_image',
  'gimpshop.inspect_rect',
  'gimpshop.validate_recipe',
  'gimpshop.apply_recipe',
  'gimpshop.set_layer_properties',
  'gimpshop.add_adjustment',
  'gimpshop.transform_layer',
  'gimpshop.revert_last_agent_change',
  'gimpshop.resize_canvas',
  'gimpshop.apply_portable_look',
  'gimpshop.add_text_layer',
  'gimpshop.manage_effect',
  'gimpshop.manage_selection',
  'gimpshop.manage_layer_stack',
  'gimpshop.manage_layer_mask',
  AGENT_RASTER_TRANSFORM_TOOL_V1,
  'gimpshop.request_export',
] as const;
export type AgentToolNameV1 = typeof AGENT_TOOL_NAMES[number];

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

export interface AgentToolSurfaceEntryV1 {
  readonly argsParser: AgentToolArgsParserV1;
  readonly executionPolicyBranch: AgentToolExecutionPolicyBranchV1;
  readonly sideEffect: AgentToolSideEffectV1;
  readonly stepCapabilityClass: AgentOperationClassV1 | null;
  readonly stepCopy: string;
}

/**
 * Exhaustive by construction: removing any tool's side effect, parser, copy,
 * class, or policy identity is a TypeScript error.
 */
export const AGENT_TOOL_SURFACE_V1: Readonly<Record<AgentToolNameV1, AgentToolSurfaceEntryV1>> = Object.freeze({
  'gimpshop.get_status': { argsParser: 'empty', executionPolicyBranch: 'get-status', sideEffect: 'none', stepCapabilityClass: 'inspect-document', stepCopy: 'Read the current local document status.' },
  'gimpshop.inspect_image': { argsParser: 'inspect-image', executionPolicyBranch: 'inspect-image-or-rect', sideEffect: 'none', stepCapabilityClass: 'inspect-document', stepCopy: 'Take a bounded local numeric measurement of the image.' },
  'gimpshop.inspect_rect': { argsParser: 'inspect-rect', executionPolicyBranch: 'inspect-image-or-rect', sideEffect: 'none', stepCapabilityClass: 'inspect-document', stepCopy: 'Take a bounded local numeric measurement inside one rectangle.' },
  'gimpshop.validate_recipe': { argsParser: 'single-recipe', executionPolicyBranch: 'apply-or-validate-recipe', sideEffect: 'none', stepCapabilityClass: 'photo-actions', stepCopy: 'Check one closed local recipe step without applying it.' },
  'gimpshop.apply_recipe': { argsParser: 'single-recipe', executionPolicyBranch: 'apply-or-validate-recipe', sideEffect: 'mutation', stepCapabilityClass: 'photo-actions', stepCopy: 'Apply one validated closed local recipe step.' },
  'gimpshop.set_layer_properties': { argsParser: 'set-layer-properties', executionPolicyBranch: 'set-layer-properties', sideEffect: 'mutation', stepCapabilityClass: 'layer-properties', stepCopy: 'Change layer opacity, blend mode, or visibility.' },
  'gimpshop.add_adjustment': { argsParser: 'add-adjustment', executionPolicyBranch: 'add-adjustment', sideEffect: 'mutation', stepCapabilityClass: 'non-destructive-effects', stepCopy: 'Add one non-destructive adjustment to the editable node stack.' },
  'gimpshop.transform_layer': { argsParser: 'transform-layer', executionPolicyBranch: 'transform-layer', sideEffect: 'mutation', stepCapabilityClass: 'layer-transform', stepCopy: 'Position, rotate, align, snap, centre, fit, or fill a layer.' },
  'gimpshop.revert_last_agent_change': { argsParser: 'empty', executionPolicyBranch: 'revert-last-agent-change', sideEffect: 'mutation', stepCapabilityClass: null, stepCopy: 'Revert the previous Agent Run edit through native undo.' },
  'gimpshop.resize_canvas': { argsParser: 'resize-canvas', executionPolicyBranch: 'resize-canvas', sideEffect: 'mutation', stepCapabilityClass: 'canvas-size', stepCopy: 'Resize the document canvas.' },
  'gimpshop.apply_portable_look': { argsParser: 'apply-portable-look', executionPolicyBranch: 'apply-portable-look', sideEffect: 'mutation', stepCapabilityClass: 'portable-looks', stepCopy: 'Apply one reviewed portable look as editable local effects.' },
  'gimpshop.add_text_layer': { argsParser: 'add-text-layer', executionPolicyBranch: 'add-text-layer', sideEffect: 'mutation', stepCapabilityClass: 'text-creation', stepCopy: 'Add one reviewed text layer.' },
  'gimpshop.manage_effect': { argsParser: 'manage-effect', executionPolicyBranch: 'manage-effect', sideEffect: 'mutation', stepCapabilityClass: 'non-destructive-effects', stepCopy: 'Add, tune, disable, or remove one non-destructive effect.' },
  'gimpshop.manage_selection': { argsParser: 'manage-selection', executionPolicyBranch: 'manage-selection', sideEffect: 'mutation', stepCapabilityClass: 'selection-algebra', stepCopy: 'Change the document selection.' },
  'gimpshop.manage_layer_stack': { argsParser: 'manage-layer-stack', executionPolicyBranch: 'manage-layer-stack', sideEffect: 'mutation', stepCapabilityClass: 'layer-stack', stepCopy: 'Rename, reorganize, or add a supported layer in the layer stack.' },
  'gimpshop.manage_layer_mask': { argsParser: 'manage-layer-mask', executionPolicyBranch: 'manage-layer-mask', sideEffect: 'mutation', stepCapabilityClass: 'layer-mask-authoring', stepCopy: 'Add or set the enabled state of the active layer mask.' },
  'gimpshop.transform_raster_layer': { argsParser: 'transform-raster-layer', executionPolicyBranch: 'transform-raster-layer', sideEffect: 'mutation', stepCapabilityClass: 'raster-layer-flip', stepCopy: 'Flip the active raster layer.' },
  'gimpshop.request_export': { argsParser: 'request-export', executionPolicyBranch: 'request-export', sideEffect: 'none', stepCapabilityClass: null, stepCopy: 'Request human review of one bounded local export.' },
});

export function agentToolSurfaceV1(tool: AgentToolNameV1): AgentToolSurfaceEntryV1 {
  return AGENT_TOOL_SURFACE_V1[tool];
}
