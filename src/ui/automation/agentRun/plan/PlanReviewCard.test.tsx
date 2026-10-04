// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import {
  admitAgentRunPlanV1,
  agentRunPlanViewModelV1,
  approveAgentRunPlanV1,
  type AgentRunPlanViewV1,
  type AgentRunPlanAdmissionInputV1,
} from '@/lib/automation/agent/run/agentRunPlan';
import {
  createDefaultAgentOperationPolicyV1,
  type AgentOperationPolicyResolutionV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
} from '@/lib/automation/agent/agentRunProtocol';

import {
  AGENT_RUN_PLAN_REFUSAL_CODES_V1,
  AGENT_RUN_PLAN_TEARDOWN_CODES_V1,
} from '@/lib/automation/agent/run/agentRunPlan';

import { AGENT_PLAN_PRESETS_V1 } from '@/lib/automation/agent/plan/agentPlanPresets';
import type { AgentPlanStepV1 } from '@/lib/automation/agent/agentRunProtocol';
import { identityAgentPlanEditV1, withAgentPlanKeptStepCountV1 } from '@/lib/automation/agent/plan/agentPlanEdit';

import {
  AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
  AGENT_PLAN_NO_DIRECTION_PREDICTION_COPY,
  AGENT_PLAN_PREDICTION_NOTE_COPY,
  AGENT_PLAN_STEP_PRESET_REFERENCE_COPY,
  AGENT_PLAN_STEP_RELEASED_VALUES_COPY,
  AGENT_PLAN_STEPS_HEADING_COPY,
  agentPlanEditedScopeSentenceV1,
  agentPlanApprovalAuthoritySentenceV1,
  AGENT_PLAN_DROPPED_STEP_COPY,
  agentPlanReviewTimingSentenceV1,
  agentPlanStepReleasedAtV1,
  statusMessage,
} from '@/ui/automation/agentRun/workspace/copy';
import { admitAgentPresetPlanStepV1 } from './presetPlanAdmission';
import { agentPlanReviewCandidateV1, type AgentPlanReviewSourceV1 } from './agentPlanReviewCandidate';
import { PlanReviewCard } from './PlanReviewCard';

afterEach(cleanup);

const readyPolicy: AgentOperationPolicyResolutionV1 = Object.freeze({
  status: 'ready' as const,
  origin: 'catalog-default' as const,
  policy: createDefaultAgentOperationPolicyV1(),
});

function planView(
  predictions: Parameters<typeof agentRunPlanViewModelV1>[3] = null,
): AgentRunPlanViewV1 {
  const admission = admitAgentRunPlanV1({
    steps: [
      { targetKind: 'none', tool: 'gimpshop.inspect_image' },
      { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' },
    ],
    armed: true,
    alreadyProposed: false,
    policy: readyPolicy,
    budget: {
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: MAX_AGENT_MUTATIONS,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
      planTurn: 1,
      mutationsConsumed: 0,
      visualsConsumed: 0,
    },
    documentId: 'doc-1',
    runId: 'run-1',
    now: () => 1_000,
  });
  if (!admission.ok) throw new Error('fixture plan refused: ' + admission.code);
  return agentRunPlanViewModelV1(
    approveAgentRunPlanV1(admission.state, () => 1_000),
    admission.fit,
    null,
    predictions,
  );
}

/** AX26 fixture: an arbitrary admitted, approved plan view over `steps`. */
function planSourceWithSteps(
  steps: readonly AgentPlanStepV1[],
  predictions: Parameters<typeof agentRunPlanViewModelV1>[3] = null,
): AgentPlanReviewSourceV1 {
  const input: AgentRunPlanAdmissionInputV1 = {
    steps,
    armed: true,
    alreadyProposed: false,
    policy: readyPolicy,
    budget: {
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: MAX_AGENT_MUTATIONS,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
      planTurn: 1,
      mutationsConsumed: 0,
      visualsConsumed: 0,
    },
    documentId: 'doc-1',
    runId: 'run-1',
    now: () => 1_000,
  };
  const admission = admitAgentRunPlanV1(input);
  if (!admission.ok) throw new Error('fixture plan refused: ' + admission.code);
  return { input, proposed: admission.state,
    view: agentRunPlanViewModelV1(admission.state, admission.fit, null, predictions),
    resolutions: steps.map(() => null), actionId: 'review-action', document: null, stageCanvas: false };
}

function planViewWithSteps(
  steps: readonly AgentPlanStepV1[],
  predictions: Parameters<typeof agentRunPlanViewModelV1>[3] = null,
): AgentRunPlanViewV1 {
  return planSourceWithSteps(steps, predictions).view;
}

describe('PlanReviewCard', () => {
  it('renders one row per step with its derived class and target', () => {
    render(
      <PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={planView()} />,
    );
    const card = screen.getByTestId('agent-run-plan-review');
    const rows = card.querySelectorAll('li[data-agent-plan-step-tool]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.getAttribute('data-agent-plan-step-tool')).toBe('gimpshop.inspect_image');
    expect(rows[0]?.getAttribute('data-agent-plan-step-class')).toBe('inspect-document');
    expect(rows[0]?.getAttribute('data-agent-plan-step-mutates')).toBe('false');
    expect(rows[1]?.getAttribute('data-agent-plan-step-class')).toBe('non-destructive-effects');
    expect(rows[1]?.getAttribute('data-agent-plan-step-mutates')).toBe('true');
    expect(rows[1]?.textContent).toContain('Gaussian Blur');
  });

  it('shows an honest per-step outcome storyboard before approval', () => {
    render(
      <PlanReviewCard
        onApprove={() => undefined}
        onDecline={() => undefined}
        runSource="local-planner"
        view={planView([
          [],
          [
            { metric: 'channel-mean-red', sign: 1 },
            { metric: 'channel-mean-blue', sign: -1 },
          ],
        ])}
      />,
    );
    const card = screen.getByTestId('agent-run-plan-review');
    expect(card.textContent).toContain(AGENT_PLAN_STEPS_HEADING_COPY);
    const rows = card.querySelectorAll('li[data-agent-plan-step-tool]');
    expect(rows[0]?.getAttribute('data-agent-plan-step-prediction')).toBe(
      'read-only',
    );
    expect(rows[0]?.textContent).toContain('read only · no document change');
    expect(rows[0]?.querySelector("[data-testid='agent-run-plan-step-prediction']")).toBeNull();
    const editPrediction = rows[1]?.querySelector(
      "[data-testid='agent-run-plan-step-prediction']",
    );
    expect(rows[1]?.getAttribute('data-agent-plan-step-prediction')).toBe(
      'directional',
    );
    expect(editPrediction?.textContent).toBe(
      'Agent predicts: average red level increases · average blue level decreases',
    );
    expect(card.textContent).not.toContain('channel-mean-red');
    expect(screen.getByTestId('agent-run-plan-prediction-note').textContent).toBe(
      AGENT_PLAN_PREDICTION_NOTE_COPY,
    );
  });

  /*
    R6-H item 5 — the repo's own CARRIES_PROSE table records `text-muted` on
    `bg-panel-raised` at 4.27:1 and NOT admissible for prose in dark. The table
    is a unit contract over token pairs and never asked a component which pair
    it renders. These three nodes carry the qualifiers that stop an operator
    over-trusting the predictions above them, on the surface that decides
    whether an agent may change their picture; their nearest ancestor fill is
    raised. Asserted on the rendered node, not on an import count.
  */
  it('carries its closing caveat in a token the raised card admits for prose', () => {
    render(
      <PlanReviewCard
        onApprove={() => undefined}
        onDecline={() => undefined}
        view={planView()}
      />,
    );
    const note = screen.getByTestId('agent-run-plan-prediction-note');
    expect(note.className).toContain('text-secondary');
    expect(note.className).not.toContain('text-muted');
  });

  it('promises a later check instead of guessing when a mutation has no template', () => {
    render(
      <PlanReviewCard
        onApprove={() => undefined}
        onDecline={() => undefined}
        view={planView()}
      />,
    );
    const rows = screen
      .getByTestId('agent-run-plan-review')
      .querySelectorAll('li[data-agent-plan-step-tool]');
    const editPrediction = rows[1]?.querySelector(
      "[data-testid='agent-run-plan-step-prediction']",
    );
    expect(rows[1]?.getAttribute('data-agent-plan-step-prediction')).toBe(
      'checked-later',
    );
    expect(editPrediction?.textContent).toBe(
      AGENT_PLAN_NO_DIRECTION_PREDICTION_COPY,
    );
    expect(editPrediction?.textContent).not.toContain('Agent predicts');
  });

  it('does not attribute local shipped predictions to a Gemini plan', () => {
    render(
      <PlanReviewCard
        onApprove={() => undefined}
        onDecline={() => undefined}
        runSource="gemini"
        view={planView([
          [],
          [{ metric: 'channel-mean-red', sign: 1 }],
        ])}
      />,
    );
    const editRow = screen
      .getByTestId('agent-run-plan-review')
      .querySelectorAll('li[data-agent-plan-step-tool]')[1];
    expect(editRow?.getAttribute('data-agent-plan-step-prediction')).toBe(
      'checked-later',
    );
    expect(editRow?.textContent).toContain(
      AGENT_PLAN_NO_DIRECTION_PREDICTION_COPY,
    );
    expect(editRow?.textContent).not.toContain('Agent predicts');
  });

  it('offers exactly two gestures with no edit supplied, and each fires once', () => {
    const onApprove = vi.fn();
    const onDecline = vi.fn();
    render(<PlanReviewCard onApprove={onApprove} onDecline={onDecline} view={planView()} />);
    const card = screen.getByTestId('agent-run-plan-review');
    const buttons = card.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    // No `edit` prop: byte-identical to before this lane. No per-step
    // control exists at all — only the pre-existing consent checkbox.
    expect(card.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(card.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(screen.queryByTestId('agent-run-plan-step-board')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Approve Plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decline Plan' }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  // §6.7 / binding rule 8: the shipped two-gesture test is CONVERTED, not
  // deleted, to the new closed control inventory once an edit is supplied —
  // Approve, Decline, the consent checkbox, and the per-step controls.
  it('offers the closed control inventory with an edit supplied, and each control fires once', () => {
    const threeStepView = planViewWithSteps([
      { targetKind: 'none', tool: 'gimpshop.inspect_image' },
      { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' },
      { operation: 'exposure', targetKind: 'document', tool: 'gimpshop.add_adjustment' },
    ]);
    const onApprove = vi.fn();
    const onDecline = vi.fn();
    const onEditChange = vi.fn();
    const onSharePreviewsChange = vi.fn();
    const identity = identityAgentPlanEditV1(threeStepView.stepCount);
    render(
      <PlanReviewCard
        edit={identity}
        onApprove={onApprove}
        onDecline={onDecline}
        onEditChange={onEditChange}
        onSharePreviewsChange={onSharePreviewsChange}
        view={threeStepView}
      />,
    );
    const card = screen.getByTestId('agent-run-plan-review');

    // The complete closed inventory: 2 buttons, 3 checkboxes (1 consent + 2
    // mutating-step postures), 2 radios (the shared stop-after boundary,
    // offered on steps 1 and 2 — never on step 0, below the minimum).
    expect(card.querySelectorAll('button')).toHaveLength(2);
    expect(card.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
    expect(card.querySelectorAll('input[type="radio"]')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Approve Plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decline Plan' }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDecline).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('agent-run-plan-preview-consent'));
    expect(onSharePreviewsChange).toHaveBeenCalledTimes(1);
    expect(onSharePreviewsChange).toHaveBeenCalledWith(true);

    const postureCheckboxes = card.querySelectorAll(
      '[data-testid="agent-run-plan-step-posture"]',
    );
    expect(postureCheckboxes).toHaveLength(2);
    fireEvent.click(postureCheckboxes[0]!);
    expect(onEditChange).toHaveBeenCalledTimes(1);
    expect(onEditChange).toHaveBeenCalledWith({
      version: 'agent-plan-edit-v1',
      postures: ['plan-timing', 'review-now', 'plan-timing'],
      keptStepCount: 3,
    });

    const boundaryRadios = card.querySelectorAll(
      '[data-testid="agent-run-plan-step-stop-after"]',
    );
    expect(boundaryRadios).toHaveLength(2);
    // The second radio (index 1, step 2) starts unchecked — the identity edit
    // keeps all 3 steps, so only the last boundary radio starts checked.
    expect((boundaryRadios[0] as HTMLInputElement).checked).toBe(false);
    expect((boundaryRadios[1] as HTMLInputElement).checked).toBe(true);
    fireEvent.click(boundaryRadios[0]!);
    expect(onEditChange).toHaveBeenCalledTimes(2);
    expect(onEditChange).toHaveBeenLastCalledWith({
      version: 'agent-plan-edit-v1',
      postures: ['plan-timing', 'plan-timing', 'plan-timing'],
      keptStepCount: 2,
    });
  });

  // §6.5: per-step controls appear only where they can mean something.
  it('shows no posture checkbox on a read-only step, one on a mutating step, and no boundary below the minimum', () => {
    const threeStepView = planViewWithSteps([
      { targetKind: 'none', tool: 'gimpshop.inspect_image' },
      { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' },
      { operation: 'exposure', targetKind: 'document', tool: 'gimpshop.add_adjustment' },
    ]);
    const identity = identityAgentPlanEditV1(threeStepView.stepCount);
    render(
      <PlanReviewCard
        edit={identity}
        onApprove={() => undefined}
        onDecline={() => undefined}
        view={threeStepView}
      />,
    );
    const rows = screen
      .getByTestId('agent-run-plan-review')
      .querySelectorAll('li[data-agent-plan-step-tool]');
    expect(rows).toHaveLength(3);
    // Step 0 (read-only, and below AGENT_PLAN_MIN_STEPS_V1 - 1 = 1): no board at all.
    expect(rows[0]?.querySelector('[data-testid="agent-run-plan-step-board"]')).toBeNull();
    // Step 1 (mutates, at the boundary floor): a posture checkbox AND a boundary radio.
    expect(rows[1]?.querySelector('[data-testid="agent-run-plan-step-posture"]')).not.toBeNull();
    expect(rows[1]?.querySelector('[data-testid="agent-run-plan-step-stop-after"]')).not.toBeNull();
    // Step 2 (mutates, last step): same pair.
    expect(rows[2]?.querySelector('[data-testid="agent-run-plan-step-posture"]')).not.toBeNull();
    expect(rows[2]?.querySelector('[data-testid="agent-run-plan-step-stop-after"]')).not.toBeNull();
  });

  // §6.6: the card's summary counts the EDITED plan, not the proposed one.
  it('names the edited mutation count and reflects the edited step count once a step is dropped', () => {
    const source = planSourceWithSteps([
      { targetKind: 'none', tool: 'gimpshop.inspect_image' },
      { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' },
      { operation: 'exposure', targetKind: 'document', tool: 'gimpshop.add_adjustment' },
    ]);
    // Truncate to the first 2 steps: 1 mutation kept, 1 step dropped.
    const truncated = withAgentPlanKeptStepCountV1(
      identityAgentPlanEditV1(source.view.stepCount),
      2,
    );
    render(
      <PlanReviewCard
        candidate={agentPlanReviewCandidateV1(source, truncated)}
        edit={truncated}
        onApprove={() => undefined}
        onDecline={() => undefined}
        view={source.view}
      />,
    );
    const card = screen.getByTestId('agent-run-plan-review');
    const list = card.querySelector('ol[data-agent-plan-step-count]');
    expect(list?.getAttribute('data-agent-plan-step-count')).toBe('2');
    expect(screen.getByTestId('agent-run-plan-allowance').getAttribute('data-agent-plan-authorized-edits')).toBe('1');
    const text = card.textContent ?? '';
    expect(text).toContain(agentPlanReviewTimingSentenceV1(1));
    expect(text).toContain(
      agentPlanEditedScopeSentenceV1({
        droppedCount: 1,
        editedStepCount: 2,
        proposedStepCount: 3,
      }),
    );
    expect(screen.getByTestId('agent-run-plan-step-dropped').textContent).toBe(AGENT_PLAN_DROPPED_STEP_COPY);
  });

  it('keeps bounded-preview sharing unchecked until an explicit checkbox gesture', () => {
    const onSharePreviewsChange = vi.fn();
    render(
      <PlanReviewCard
        onApprove={() => undefined}
        onDecline={() => undefined}
        onSharePreviewsChange={onSharePreviewsChange}
        sharePreviews={false}
        view={planView()}
      />,
    );
    const checkbox = screen.getByTestId('agent-run-plan-preview-consent') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(checkbox);
    expect(onSharePreviewsChange).toHaveBeenCalledWith(true);
  });

  it('describes standing preview use as on-device for a local plan', () => {
    render(
      <PlanReviewCard
        onApprove={() => undefined}
        onDecline={() => undefined}
        runSource="local-planner"
        view={planView()}
      />,
    );
    const card = screen.getByTestId('agent-run-plan-review');
    expect(card.textContent).toContain(
      AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
    );
    expect(card.textContent).toContain('nothing leaves this browser');
    expect(card.textContent).not.toContain('Keep sharing bounded previews');
    expect(card.textContent).not.toContain('may send the current image');
  });

  it('marks mutating steps with visible words, not only the test attribute', () => {
    render(
      <PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={planView()} />,
    );
    const rows = screen
      .getByTestId('agent-run-plan-review')
      .querySelectorAll('li[data-agent-plan-step-tool]');
    // data-agent-plan-step-mutates is invisible in the rendered card; the
    // operator approving the plan needs the same information on screen. The
    // convention on this surface is state in words, never colour alone.
    expect(rows[0]?.getAttribute('data-agent-plan-step-mutates')).toBe('false');
    expect(rows[0]?.textContent).not.toContain('changes the document');
    expect(rows[1]?.getAttribute('data-agent-plan-step-mutates')).toBe('true');
    expect(rows[1]?.textContent).toContain('· changes the document');
    // The marker is emphasised text, one step up from the muted metadata line.
    const marker = Array.from(rows[1]?.querySelectorAll('span') ?? []).find(
      (span) => (span.textContent ?? '').trim() === '· changes the document',
    );
    expect(marker).toBeTruthy();
    const classes = (marker as HTMLSpanElement).className.split(' ');
    expect(classes).toContain('font-medium');
    expect(classes).toContain('text-secondary');
  });

  it('states the scoped allowance truth and that drift restores per-change review', () => {
    render(
      <PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={planView()} />,
    );
    const text = screen.getByTestId('agent-run-plan-review').textContent ?? '';
    expect(text).toContain('authorizes 1 listed edit');
    expect(text).toContain('grants no new tools or targets');
    expect(text).toContain(agentPlanReviewTimingSentenceV1(1));
    expect(text).toContain(agentPlanApprovalAuthoritySentenceV1(2));
    expect(text).toContain('One of these steps changes the document');
  });

  it('names an eight-edit plan allowance before approval', () => {
    const steps = Array.from({ length: 8 }, () => ({
      operation: 'gaussian-blur' as const,
      targetKind: 'active-layer' as const,
      tool: 'gimpshop.manage_effect' as const,
    }));
    const admission = admitAgentRunPlanV1({
      steps,
      armed: true,
      alreadyProposed: false,
      policy: readyPolicy,
      budget: {
        maxTurns: MAX_AGENT_TURNS,
        maxMutations: MAX_AGENT_MUTATIONS,
        maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
        planTurn: 1,
        mutationsConsumed: 0,
        visualsConsumed: 0,
      },
      documentId: 'doc-1',
      runId: 'run-1',
      now: () => 1_000,
    });
    if (!admission.ok) throw new Error('fixture plan refused: ' + admission.code);
    render(
      <PlanReviewCard
        onApprove={() => undefined}
        onDecline={() => undefined}
        view={agentRunPlanViewModelV1(admission.state, admission.fit)}
      />,
    );
    const allowance = screen.getByTestId('agent-run-plan-allowance');
    expect(allowance.getAttribute('data-agent-plan-authorized-edits')).toBe('8');
    expect(allowance.textContent).toContain('authorizes 8 listed edits');
    expect(allowance.textContent).toContain(
      'up to 16 turns and 9 visual checks remaining',
    );
  });

  it('renders no provider narration: a plan carries no free text at all', () => {
    const view = planView();
    render(<PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={view} />);
    const text = screen.getByTestId('agent-run-plan-review').textContent ?? '';
    // Everything rendered is either local enum copy, a catalog label, or a
    // closed local directional metric. There is no provider `intent`, measured
    // `expectation`, goal text, handle, or executable parameter anywhere.
    expect(JSON.stringify(view)).not.toContain('intent');
    expect(JSON.stringify(view)).not.toContain('expectation');
    expect(text).not.toContain('Agent says');
    expect(text).not.toContain('layer-2');
  });

  // ADR 0034: a preset-born step shows the shipped values the operator is
  // approving; a preset-free plan renders byte-identically to before.
  it("renders a preset step's label and every concrete value row", () => {
    const preset = AGENT_PLAN_PRESETS_V1['warm-subtle'];
    const admission = admitAgentPresetPlanStepV1(
      {
        tool: preset.tool,
        targetKind: preset.targetKind,
        operation: preset.operation,
        presetId: preset.id,
      },
      'Warm this up a bit.',
    );
    if (!admission.ok) throw new Error('fixture preset refused: ' + admission.code);
    const resolution = admission.resolution;
    const planAdmission = admitAgentRunPlanV1({
      steps: [
        { targetKind: 'none', tool: 'gimpshop.inspect_image' },
        resolution.planStep,
      ],
      armed: true,
      alreadyProposed: false,
      policy: readyPolicy,
      budget: {
        maxTurns: MAX_AGENT_TURNS,
        maxMutations: MAX_AGENT_MUTATIONS,
        maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
        planTurn: 1,
        mutationsConsumed: 0,
        visualsConsumed: 0,
      },
      documentId: 'doc-1',
      runId: 'run-1',
      now: () => 1_000,
    });
    if (!planAdmission.ok) throw new Error('fixture plan refused: ' + planAdmission.code);
    const view = agentRunPlanViewModelV1(planAdmission.state, planAdmission.fit, [
      null,
      resolution.display,
    ]);
    render(
      <PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={view} />,
    );
    const card = screen.getByTestId('agent-run-plan-review');
    const presetBlocks = card.querySelectorAll(
      "[data-testid='agent-run-plan-step-preset']",
    );
    // Exactly one block: the read step named no preset.
    expect(presetBlocks).toHaveLength(1);
    const rows = card.querySelectorAll('li[data-agent-plan-step-tool]');
    expect(rows[0]?.querySelector("[data-testid='agent-run-plan-step-preset']")).toBeNull();
    const block = presetBlocks[0] as HTMLElement;
    // The table's own label and every concrete shipped value, on screen.
    expect(block.textContent).toContain('Warm slightly');
    expect(block.textContent).toContain('shipped preset values');
    expect(block.textContent).toContain('temperature');
    expect(block.textContent).toContain('0.18');
    expect(block.textContent).toContain('tint');
    expect(block.textContent).toContain('0.04');
  });

  it('re-displays a released strength in place of the shipped values, keeping them as the 100% reference', () => {
    const preset = AGENT_PLAN_PRESETS_V1['warm-subtle'];
    const admission = admitAgentPresetPlanStepV1(
      {
        tool: preset.tool,
        targetKind: preset.targetKind,
        operation: preset.operation,
        presetId: preset.id,
      },
      'Warm this up a bit.',
    );
    if (!admission.ok) throw new Error('fixture preset refused: ' + admission.code);
    const resolution = admission.resolution;
    const planAdmission = admitAgentRunPlanV1({
      steps: [
        { targetKind: 'none', tool: 'gimpshop.inspect_image' },
        resolution.planStep,
      ],
      armed: true,
      alreadyProposed: false,
      policy: readyPolicy,
      budget: {
        maxTurns: MAX_AGENT_TURNS,
        maxMutations: MAX_AGENT_MUTATIONS,
        maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
        planTurn: 1,
        mutationsConsumed: 0,
        visualsConsumed: 0,
      },
      documentId: 'doc-1',
      runId: 'run-1',
      now: () => 1_000,
    });
    if (!planAdmission.ok) throw new Error('fixture plan refused: ' + planAdmission.code);
    const view = agentRunPlanViewModelV1(planAdmission.state, planAdmission.fit, [
      null,
      resolution.display,
    ]);
    render(
      <PlanReviewCard
        onApprove={() => undefined}
        onDecline={() => undefined}
        releasedStrength={{
          stepIndex: 1,
          values: [
            { name: 'temperature', value: '0.31' },
            { name: 'tint', value: '0.07' },
          ],
          percentText: '170%',
        }}
        view={view}
      />,
    );
    const block = screen.getByTestId('agent-run-plan-step-preset');
    expect(block.getAttribute('data-agent-plan-step-released')).toBe('true');
    // The released values supersede the shipped ones as the statement of the act…
    expect(block.textContent).toContain(AGENT_PLAN_STEP_RELEASED_VALUES_COPY.trim());
    expect(block.textContent).not.toContain('shipped preset values');
    expect(block.textContent).toContain('0.31');
    expect(block.textContent).toContain('0.07');
    expect(block.textContent).toContain(agentPlanStepReleasedAtV1('170%'));
    // …and the shipped ones stay visible as the labelled 100% reference.
    const reference = screen.getByTestId('agent-run-plan-step-preset-reference');
    expect(reference.textContent).toContain(AGENT_PLAN_STEP_PRESET_REFERENCE_COPY);
    expect(reference.textContent).toContain('temperature 0.18');
    expect(reference.textContent).toContain('tint 0.04');
    /*
      R6-H item 5 — both of these sit inside the nested `bg-panel-raised`
      preset box, where the repo's own CARRIES_PROSE table records `text-muted`
      at 4.27:1 and NOT admissible for prose. Read off the rendered nodes.
    */
    expect(reference.className).toContain('text-secondary');
    expect(reference.className).not.toContain('text-muted');
    const releasedValues = screen.getByText(AGENT_PLAN_STEP_RELEASED_VALUES_COPY.trim());
    expect(releasedValues.className).toContain('text-secondary');
    expect(releasedValues.className).not.toContain('text-muted');
  });

  it('leaves every other step\u2019s preset row untouched when one step is released', () => {
    const preset = AGENT_PLAN_PRESETS_V1['warm-subtle'];
    const admission = admitAgentPresetPlanStepV1(
      {
        tool: preset.tool,
        targetKind: preset.targetKind,
        operation: preset.operation,
        presetId: preset.id,
      },
      'Warm this up a bit.',
    );
    if (!admission.ok) throw new Error('fixture preset refused: ' + admission.code);
    const resolution = admission.resolution;
    const planAdmission = admitAgentRunPlanV1({
      steps: [
        { targetKind: 'none', tool: 'gimpshop.inspect_image' },
        resolution.planStep,
      ],
      armed: true,
      alreadyProposed: false,
      policy: readyPolicy,
      budget: {
        maxTurns: MAX_AGENT_TURNS,
        maxMutations: MAX_AGENT_MUTATIONS,
        maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
        planTurn: 1,
        mutationsConsumed: 0,
        visualsConsumed: 0,
      },
      documentId: 'doc-1',
      runId: 'run-1',
      now: () => 1_000,
    });
    if (!planAdmission.ok) throw new Error('fixture plan refused: ' + planAdmission.code);
    const view = agentRunPlanViewModelV1(planAdmission.state, planAdmission.fit, [
      null,
      resolution.display,
    ]);
    // A release bound to a DIFFERENT step index leaves this row exactly as the
    // shipped preset row it has always been.
    render(
      <PlanReviewCard
        onApprove={() => undefined}
        onDecline={() => undefined}
        releasedStrength={{ stepIndex: 0, values: [{ name: 'temperature', value: '9' }], percentText: '900%' }}
        view={view}
      />,
    );
    const block = screen.getByTestId('agent-run-plan-step-preset');
    expect(block.getAttribute('data-agent-plan-step-released')).toBe('false');
    expect(block.textContent).toContain('shipped preset values');
    expect(block.textContent).toContain('0.18');
    expect(block.textContent).not.toContain('900%');
    expect(screen.queryByTestId('agent-run-plan-step-preset-reference')).toBeNull();
  });

  it('renders a preset-free plan without any preset block (unchanged card)', () => {
    render(
      <PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={planView()} />,
    );
    expect(screen.queryByTestId('agent-run-plan-step-preset')).toBeNull();
    // The view-model itself says "no preset" for every step, so the card has
    // nothing preset-shaped to render even by accident.
    for (const step of planView().steps) {
      expect(step.preset).toBeNull();
    }
  });

  it('keeps the card a labelled region with a focusable heading', () => {
    render(
      <PlanReviewCard onApprove={() => undefined} onDecline={() => undefined} view={planView()} />,
    );
    const region = screen.getByRole('region', { name: 'Agent Run plan review' });
    expect(region).toBeTruthy();
    const heading = screen.getByRole('heading', { name: 'Review This Plan' });
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(heading.className.split(' ')).toContain('focus-ring');
    expect(heading.className.split(' ')).toContain('scroll-mt-2');
    expect(
      screen.getByRole('list', { name: AGENT_PLAN_STEPS_HEADING_COPY }),
    ).toBeTruthy();
  });
});

// IMP18 lane C review fix. Every Plan Mode outcome used to fall through
// `statusMessage`'s humanizing fallback, so a drift teardown — the whole safety
// story of the feature — read as the three lowercase words "agent plan drift".
describe('Plan Mode status copy', () => {
  const codes: readonly string[] = [
    ...AGENT_RUN_PLAN_REFUSAL_CODES_V1.map((code) => 'agent-' + code),
    ...AGENT_RUN_PLAN_TEARDOWN_CODES_V1.map((code) => 'agent-' + code),
    'agent-plan-approved',
    'agent-plan-declined',
    'repeated-refused-plan-proposal',
  ];

  it('gives every plan outcome real copy instead of the kebab-flattened code', () => {
    for (const code of codes) {
      const message = statusMessage(code);
      expect(message).not.toBe(code.replace(/[_-]/g, ' '));
      expect(message.length).toBeGreaterThan(code.length);
      expect(message.trim().endsWith('.')).toBe(true);
      // Real prose, not the machine code with its separators swapped for spaces.
      expect(message).not.toContain(code);
      expect(message.trim().split(/\s+/u).length).toBeGreaterThan(8);
    }
  });

  it('says plainly what a drift teardown does and does not do', () => {
    const drift = statusMessage('agent-plan-drift');
    expect(drift).toContain('reviewed one at a time');
    expect(drift).toContain('ordinary four-edit limit');
    expect(drift).toContain('plan allowance was dropped');
    expect(drift).toContain('Nothing was undone');
  });
});
