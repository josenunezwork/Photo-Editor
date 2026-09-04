// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_INSTANT_ADMISSION_PENDING_COPY,
  AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY,
  AGENT_INSTANT_ADMISSION_REFUSED_COPY,
  AGENT_INSTANT_POSTURE_ASK_COPY,
  AGENT_INSTANT_POSTURE_DETAIL_COPY,
  AGENT_INSTANT_POSTURE_INSTANT_COPY,
  AGENT_INSTANT_POSTURE_LEGEND_COPY,
  AGENT_INSTANT_RUN_ACTION_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

import {
  AgentInstantPostureControl,
  type AgentInstantPostureControlProps,
} from './AgentInstantPostureControl';

afterEach(cleanup);

function renderControl(overrides: Partial<AgentInstantPostureControlProps> = {}) {
  const onChoosePosture = vi.fn();
  const onRunInstantly = vi.fn();
  render(
    <AgentInstantPostureControl
      admitting={false}
      availability={{ kind: 'available' }}
      disabled={false}
      onChoosePosture={onChoosePosture}
      onRunInstantly={onRunInstantly}
      posture="ask"
      refusal={null}
      runInstantlyEnabled
      {...overrides}
    />,
  );
  return { onChoosePosture, onRunInstantly };
}

describe('AgentInstantPostureControl', () => {
  it('renders the legend, both postures, and the detail sentence from copy', () => {
    renderControl();
    expect(screen.getByText(AGENT_INSTANT_POSTURE_LEGEND_COPY)).toBeTruthy();
    expect(screen.getByText(AGENT_INSTANT_POSTURE_ASK_COPY)).toBeTruthy();
    expect(screen.getByText(AGENT_INSTANT_POSTURE_INSTANT_COPY)).toBeTruthy();
    expect(screen.getByText(AGENT_INSTANT_POSTURE_DETAIL_COPY)).toBeTruthy();
  });

  it('selects Ask by default and offers no run gesture until Instant is chosen', () => {
    renderControl();
    expect(
      screen.getByTestId<HTMLInputElement>('agent-instant-posture-ask').checked,
    ).toBe(true);
    expect(
      screen.getByTestId<HTMLInputElement>('agent-instant-posture-instant').checked,
    ).toBe(false);
    expect(screen.queryByTestId('agent-instant-run')).toBeNull();
  });

  it('choosing the radio reports the posture and grants nothing on its own', () => {
    const { onChoosePosture, onRunInstantly } = renderControl();
    fireEvent.click(screen.getByTestId('agent-instant-posture-instant'));
    expect(onChoosePosture).toHaveBeenCalledWith('instant');
    expect(onRunInstantly).not.toHaveBeenCalled();
  });

  it('shows Run Instantly only once Instant is the selected posture', () => {
    const { onRunInstantly } = renderControl({ posture: 'instant' });
    const button = screen.getByTestId('agent-instant-run');
    expect(button.textContent).toContain(AGENT_INSTANT_RUN_ACTION_COPY);
    fireEvent.click(button);
    expect(onRunInstantly).toHaveBeenCalledTimes(1);
  });

  it('reads Saving Restore Point… and disables every input while admitting', () => {
    renderControl({ posture: 'instant', admitting: true });
    const button = screen.getByTestId<HTMLButtonElement>('agent-instant-run');
    expect(button.textContent).toContain(AGENT_INSTANT_ADMISSION_PENDING_COPY);
    expect(button.disabled).toBe(true);
    expect(
      screen.getByTestId<HTMLInputElement>('agent-instant-posture-ask').disabled,
    ).toBe(true);
    expect(
      screen.getByTestId<HTMLInputElement>('agent-instant-posture-instant').disabled,
    ).toBe(true);
  });

  it('cannot be run while the goal is empty or the seat is not ready', () => {
    renderControl({ posture: 'instant', runInstantlyEnabled: false });
    expect(
      screen.getByTestId<HTMLButtonElement>('agent-instant-run').disabled,
    ).toBe(true);
  });

  it('disables Instant with a specific explanation for a persisted policy', () => {
    renderControl({
      availability: { kind: 'unavailable', reason: 'persisted-ask-not-overridable' },
    });
    expect(
      screen.getByTestId<HTMLInputElement>('agent-instant-posture-instant').disabled,
    ).toBe(true);
    expect(screen.getByTestId('agent-instant-posture-unavailable').textContent).toBe(
      AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY['persisted-ask-not-overridable'],
    );
    // Ask stays choosable: an unavailable Instant must never trap the operator.
    expect(
      screen.getByTestId<HTMLInputElement>('agent-instant-posture-ask').disabled,
    ).toBe(false);
  });

  it('disables Instant with a specific explanation for a non-Library document', () => {
    renderControl({ availability: { kind: 'unavailable', reason: 'document-not-in-library' } });
    expect(screen.getByTestId('agent-instant-posture-unavailable').textContent).toBe(
      AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY['document-not-in-library'],
    );
  });

  it('never presents Instant as selected while it is unavailable', () => {
    renderControl({
      posture: 'instant',
      availability: { kind: 'unavailable', reason: 'version-slots-full' },
    });
    expect(
      screen.getByTestId<HTMLInputElement>('agent-instant-posture-instant').checked,
    ).toBe(false);
    expect(screen.queryByTestId('agent-instant-run')).toBeNull();
  });

  it('states the complete fallback sentence plus the known detail after a refusal', () => {
    renderControl({ refusal: 'version-slots-full' });
    const notice = screen.getByTestId('agent-instant-admission-refused');
    expect(notice.textContent).toContain(AGENT_INSTANT_ADMISSION_REFUSED_COPY);
    expect(notice.textContent).toContain(
      AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY['version-slots-full'],
    );
  });

  it('keeps the whole control inert while a run is live', () => {
    renderControl({ posture: 'instant', disabled: true });
    expect(
      screen.getByTestId<HTMLInputElement>('agent-instant-posture-instant').disabled,
    ).toBe(true);
    expect(
      screen.getByTestId<HTMLButtonElement>('agent-instant-run').disabled,
    ).toBe(true);
  });
});
