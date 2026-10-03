import {
  applyAgentPlanEditV1,
  type AgentPlanEditV1,
  type AgentPlanEditRefusalCodeV1,
} from '@/lib/automation/agent/plan/agentPlanEdit';
import {
  admitAgentRunPlanV1,
  type AgentRunPlanAdmissionInputV1,
  type AgentRunPlanStateV1,
  type AgentRunPlanRefusalCodeV1,
  type AgentRunPlanViewV1,
} from '@/lib/automation/agent/run/agentRunPlan';
import type { Document as EditorDocument } from '@/model/Document';
import { agentPlanCanvasStagingV1 } from './agentPlanCanvasStaging';
import type { PendingPlanCanvasStagingV1 } from './agentPlanCanvasStaging';
import type { AgentPresetPlanResolutionV1 } from './presetPlanAdmission';

/** Borrowed proposal context; edits re-enter native admission with its original clock. */
export interface AgentPlanReviewSourceV1 {
  readonly input: AgentRunPlanAdmissionInputV1;
  readonly proposed: AgentRunPlanStateV1;
  readonly view: AgentRunPlanViewV1;
  readonly resolutions: readonly (AgentPresetPlanResolutionV1 | null)[];
  readonly actionId: string;
  readonly document: EditorDocument | null;
  readonly stageCanvas: boolean;
}

export type AgentPlanReviewCandidateV1 =
  | Readonly<{
      ok: true;
      edit: AgentPlanEditV1;
      state: AgentRunPlanStateV1;
      view: AgentRunPlanViewV1;
      resolutions: readonly (AgentPresetPlanResolutionV1 | null)[];
      canvas: PendingPlanCanvasStagingV1 | null;
    }>
  | Readonly<{ ok: false; edit: AgentPlanEditV1; code: AgentPlanEditRefusalCodeV1 | AgentRunPlanRefusalCodeV1 }>;

export type AgentPlanReviewResultV1 =
  | Readonly<{ kind: 'decline' }>
  | Readonly<{
      kind: 'approve';
      candidate: Extract<AgentPlanReviewCandidateV1, { ok: true }> | null;
    }>;

/** Only the live native transition and proven repair restoration may move this record. */
export interface AgentApprovedPlanReviewV1 {
  readonly actionId: string;
  readonly state: AgentRunPlanStateV1;
  readonly edit: AgentPlanEditV1;
}

export function agentPlanReviewCandidateV1(
  source: AgentPlanReviewSourceV1,
  edit: AgentPlanEditV1,
): AgentPlanReviewCandidateV1 {
  const applied = applyAgentPlanEditV1(source.proposed.steps, edit);
  if (!applied.ok) return Object.freeze({ ok: false, edit, code: applied.code });
  const admission = admitAgentRunPlanV1({
    ...source.input,
    steps: applied.steps,
    now: () => source.proposed.proposedAtMs,
  });
  if (!admission.ok) return Object.freeze({ ok: false, edit, code: admission.code });
  const frozenEdit = Object.freeze({ ...edit, postures: Object.freeze([...edit.postures]) });
  const resolutions = Object.freeze(source.resolutions.slice(0, frozenEdit.keptStepCount));
  const steps = Object.freeze(source.view.steps.slice(0, frozenEdit.keptStepCount));
  const view: AgentRunPlanViewV1 = Object.freeze({
    ...source.view,
    steps,
    stepCount: steps.length,
    mutationStepCount: steps.filter((step) => step.mutates).length,
    budget: admission.fit,
  });
  const staged = source.stageCanvas
    ? agentPlanCanvasStagingV1(source.actionId, view, resolutions, source.document, admission.state)
    : null;
  // A plan-seat release would otherwise supersede the values shown at the
  // later exact proposal review. That review owns its own strength gesture.
  const canvas = staged?.strength && frozenEdit.postures[staged.strength.stepIndex] === 'review-now'
    ? Object.freeze({ ...staged, strength: null })
    : staged;
  return Object.freeze({
    ok: true,
    edit: frozenEdit,
    state: admission.state,
    view,
    resolutions,
    canvas,
  });
}
