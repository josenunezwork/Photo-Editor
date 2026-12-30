import { AGENT_TOOL_NAMES, type AgentPlanStepV1, type AgentToolNameV1, type AgentRunBudgetV1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import { AGENT_STEP_TOOL_CLASS_V1 } from '@/lib/automation/agent/capability/agentStepExplanation';
import { AGENT_ADJUSTMENT_OPS_V1 } from '@/lib/automation/agent/agentAdjustment';
import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import { AGENT_LAYER_MASK_OPERATIONS_V1 } from '@/lib/automation/agent/layer/agentLayerMask';
import { AGENT_LAYER_STACK_ACTIONS_V1 } from '@/lib/automation/agent/layer/agentLayerStack';
import { AGENT_LAYER_TRANSFORM_OPERATIONS_V1 } from '@/lib/automation/agent/layer/agentLayerTransform';
import { AGENT_RASTER_TRANSFORM_OPERATIONS_V1 } from '@/lib/automation/agent/agentRasterTransform';
import { AGENT_DOCUMENT_GEOMETRY_OPERATIONS_V1 } from '@/lib/automation/agent/recipe/agentRecipeActions';
import { AGENT_SELECTION_OPERATIONS_V1 } from '@/lib/automation/agent/selection/agentSelection';
import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import { AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';

export const AGENT_RUN_PLAN_VERSION = 'agent-run-plan-v1' as const;

/** Closed per-tool operation vocabulary for ADR 0021 plan steps. */
export const AGENT_PLAN_STEP_OPERATIONS_V1: Readonly<Record<AgentToolNameV1, readonly string[]>> = Object.freeze({
  'gimpshop.get_status': [],
  'gimpshop.inspect_image': [],
  'gimpshop.inspect_rect': [],
  'gimpshop.validate_recipe': AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1,
  'gimpshop.apply_recipe': AGENT_PROVIDER_SAFE_PHOTO_ACTION_IDS_V1,
  'gimpshop.set_layer_properties': [],
  'gimpshop.add_adjustment': AGENT_ADJUSTMENT_OPS_V1,
  'gimpshop.transform_layer': AGENT_LAYER_TRANSFORM_OPERATIONS_V1,
  'gimpshop.revert_last_agent_change': [],
  'gimpshop.resize_canvas': AGENT_DOCUMENT_GEOMETRY_OPERATIONS_V1,
  'gimpshop.apply_portable_look': AI_TREATMENT_PORTABLE_LOOK_IDS,
  'gimpshop.add_text_layer': [],
  'gimpshop.update_text_content': [],
  'gimpshop.manage_effect': AGENT_EFFECT_OPS_V1,
  'gimpshop.manage_selection': AGENT_SELECTION_OPERATIONS_V1,
  'gimpshop.manage_layer_stack': AGENT_LAYER_STACK_ACTIONS_V1,
  'gimpshop.manage_layer_mask': AGENT_LAYER_MASK_OPERATIONS_V1,
  'gimpshop.transform_raster_layer': AGENT_RASTER_TRANSFORM_OPERATIONS_V1,
  'gimpshop.request_export': [],
});

/**
 * Inspection plus the live ADR 0010 allowlistable intersection. This is the
 * whole of the relief envelope; a class outside it refuses the plan at review
 * rather than silently reviewing every change under a plan that claimed
 * otherwise. Expanding this requires a new ADR, not a code change — and the
 * allowlistable half already fails closed against the capability catalog.
 */
/**
 * The literal deferrable vocabulary. It is spelled out rather than derived so
 * the class set is a *closed union* at compile time: `AGENT_PLAN_CLASS_COPY_V1`
 * is keyed off it, so a class cannot join the plan surface without copy, and
 * `agentRunPlanViewModelV1` needs no "no description" fallback branch. Widening
 * the live ADR 0010 intersection beyond this literal set therefore does not
 * silently degrade the card — the new class simply is not plan-deferrable until
 * it is added here.
 */
const AGENT_PLAN_DEFERRABLE_CLASS_IDS_V1 = Object.freeze([
  'inspect-document',
  'non-destructive-effects',
  'layer-properties',
  'selection-algebra',
  'layer-mask-authoring',
  'text-creation',
] as const satisfies readonly AgentOperationClassV1[]);

export type AgentPlanDeferrableClassV1 = (typeof AGENT_PLAN_DEFERRABLE_CLASS_IDS_V1)[number];

export const AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1: readonly AgentPlanDeferrableClassV1[] =
  Object.freeze(
    AGENT_PLAN_DEFERRABLE_CLASS_IDS_V1.filter(
      (id) => id === 'inspect-document' || AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.includes(id),
    ),
  );

/** Narrows an operation class to the closed deferrable union, or null. */
export function agentPlanDeferrableClassV1(
  operationClass: AgentOperationClassV1 | null,
): AgentPlanDeferrableClassV1 | null {
  if (operationClass === null) return null;
  return AGENT_PLAN_DEFERRABLE_OPERATION_CLASSES_V1
    .find((candidate) => candidate === operationClass) ?? null;
}

function classIsDeferrable(operationClass: AgentOperationClassV1 | null): boolean {
  return agentPlanDeferrableClassV1(operationClass) !== null;
}

/** The exhaustive tool→class map decides this; no tool name is spelled twice. */
export const AGENT_PLAN_ELIGIBLE_TOOLS_V1: readonly AgentToolNameV1[] = Object.freeze(
  AGENT_TOOL_NAMES.filter((tool) => classIsDeferrable(AGENT_STEP_TOOL_CLASS_V1[tool])),
);

/** Why an approved plan stopped applying. Never an abort, never an undo. */
export type AgentRunPlanTeardownCodeV1 = 'plan-drift' | 'plan-capability-gap';

export type AgentRunPlanStatusV1 =
  | 'proposed'
  | 'approved'
  | 'declined'
  | 'completed'
  | 'torn-down';

export interface AgentRunPlanStateV1 {
  readonly version: typeof AGENT_RUN_PLAN_VERSION;
  readonly status: AgentRunPlanStatusV1;
  readonly steps: readonly AgentPlanStepV1[];
  /** Index of the next step this plan expects; equals `steps.length` when done. */
  readonly cursor: number;
  /** The exact document this plan is scoped to. */
  readonly documentId: string;
  /** The exact run this plan is scoped to. */
  readonly runId: string;
  readonly proposedAtMs: number;
  readonly approvedAtMs: number | null;
  readonly teardownCode: AgentRunPlanTeardownCodeV1 | null;
  /** Structural marker: this state must never reach durable storage. */
  readonly durability: 'in-memory-session-only';
  /**
   * Always false: this state object is not executable authority. Human
   * approval separately installs the exact capped plan budget below; every
   * step still passes the ordinary consent, policy, checkpoint, and witness
   * gates.
   */
  readonly authorityGranted: false;
  /** Installed exactly at approval; never persisted or restored after teardown. */
  readonly budget: Readonly<AgentRunBudgetV1> | null;
}
