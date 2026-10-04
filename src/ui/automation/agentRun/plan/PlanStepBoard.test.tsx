// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';

import { identityAgentPlanEditV1, withAgentPlanStepPostureV1 } from '@/lib/automation/agent/plan/agentPlanEdit';
import { PlanStepBoard } from './PlanStepBoard';
import { AGENT_PLAN_DROPPED_STEP_COPY } from '@/ui/automation/agentRun/workspace/copy';

afterEach(cleanup);

describe('PlanStepBoard', () => {
  it('renders nothing for a read-only step below the boundary floor', () => {
    const edit = identityAgentPlanEditV1(3);
    const { container } = render(
      <PlanStepBoard stepId="step-1" edit={edit} index={0} mutates={false} onEditChange={() => undefined} stepCount={3} />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('offers a posture checkbox and a boundary radio for a kept mutating step', () => {
    const edit = identityAgentPlanEditV1(3);
    const onEditChange = vi.fn();
    const { getByTestId } = render(
      <PlanStepBoard stepId="step-1" edit={edit} index={1} mutates onEditChange={onEditChange} stepCount={3} />,
    );
    const checkbox = getByTestId('agent-run-plan-step-posture') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(checkbox);
    expect(onEditChange).toHaveBeenCalledWith(withAgentPlanStepPostureV1(edit, 1, 'review-now'));

    const radio = getByTestId('agent-run-plan-step-stop-after') as HTMLInputElement;
    expect(radio.checked).toBe(false);
  });

  it('reflects a review-now posture as checked', () => {
    const edit = withAgentPlanStepPostureV1(identityAgentPlanEditV1(3), 1, 'review-now');
    const { getByTestId } = render(
      <PlanStepBoard stepId="step-1" edit={edit} index={1} mutates onEditChange={() => undefined} stepCount={3} />,
    );
    expect((getByTestId('agent-run-plan-step-posture') as HTMLInputElement).checked).toBe(true);
  });

  it('unchecking the posture checkbox reports plan-timing', () => {
    const edit = withAgentPlanStepPostureV1(identityAgentPlanEditV1(3), 1, 'review-now');
    const onEditChange = vi.fn();
    const { getByTestId } = render(
      <PlanStepBoard stepId="step-1" edit={edit} index={1} mutates onEditChange={onEditChange} stepCount={3} />,
    );
    fireEvent.click(getByTestId('agent-run-plan-step-posture'));
    expect(onEditChange).toHaveBeenCalledWith(withAgentPlanStepPostureV1(edit, 1, 'plan-timing'));
  });

  it('offers no posture checkbox for a non-mutating step even when it offers the boundary', () => {
    // A degenerate but well-typed case: a non-mutating step at or past the
    // boundary floor still offers the boundary choice, never a posture
    // checkbox — `showPosture` requires `mutates`.
    const edit = identityAgentPlanEditV1(3);
    const { queryByTestId, getByTestId } = render(
      <PlanStepBoard stepId="step-1" edit={edit} index={1} mutates={false} onEditChange={() => undefined} stepCount={3} />,
    );
    expect(queryByTestId('agent-run-plan-step-posture')).toBeNull();
    expect(getByTestId('agent-run-plan-step-stop-after')).toBeTruthy();
  });

  it('offers no boundary choice below AGENT_PLAN_MIN_STEPS_V1 - 1', () => {
    const edit = identityAgentPlanEditV1(4);
    const { container } = render(
      <PlanStepBoard stepId="step-1" edit={edit} index={0} mutates onEditChange={() => undefined} stepCount={4} />,
    );
    // index 0 is below the floor (AGENT_PLAN_MIN_STEPS_V1 - 1 = 1), but it
    // DOES mutate and IS kept, so the posture checkbox still renders; only
    // the boundary radio is withheld.
    expect(container.querySelector('[data-testid="agent-run-plan-step-stop-after"]')).toBeNull();
    expect(container.querySelector('[data-testid="agent-run-plan-step-posture"]')).not.toBeNull();
  });

  it('choosing a boundary reports the new keptStepCount', () => {
    const edit = identityAgentPlanEditV1(4);
    const onEditChange = vi.fn();
    const { getByTestId } = render(
      <PlanStepBoard stepId="step-1" edit={edit} index={1} mutates onEditChange={onEditChange} stepCount={4} />,
    );
    fireEvent.click(getByTestId('agent-run-plan-step-stop-after'));
    expect(onEditChange.mock.calls[0]![0]).toMatchObject({ keptStepCount: 2 });
  });

  it('renders the dropped note, and no posture control, for a step past the kept prefix', () => {
    const edit = { ...identityAgentPlanEditV1(4), keptStepCount: 2 };
    const { getByTestId, queryByTestId } = render(
      <PlanStepBoard stepId="step-1" edit={edit} index={2} mutates onEditChange={() => undefined} stepCount={4} />,
    );
    expect(getByTestId('agent-run-plan-step-dropped').textContent).toBe(
      AGENT_PLAN_DROPPED_STEP_COPY,
    );
    expect(queryByTestId('agent-run-plan-step-posture')).toBeNull();
    // The boundary choice remains offered — it is how the boundary is moved back out.
    expect(getByTestId('agent-run-plan-step-stop-after')).toBeTruthy();
  });
});
