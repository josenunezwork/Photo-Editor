// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import {
  createAgentOperationAllowlistV1,
  grantAgentOperationClassV1,
  type AgentOperationAllowlistStateV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  AGENT_OUTCOME_EXPECTATION_V1,
  parseAgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_STEP_TOOL_COPY_V1 } from '@/lib/automation/agent/capability/agentStepExplanation';
import type { AgentTrustModeV1 } from '@/lib/automation/agent/trust/agentTrustPolicy';

import {
  StepExplanationCard,
  resetStepExplanationDisclosureSessionState,
} from './StepExplanationCard';
import { AGENT_STEP_PREDICTION_ATTRIBUTION_COPY } from './copy';

const DOCUMENT_ID = 'doc-1';
const RUN_ID = 'run-1';
const GRANTED_AT = 1_000;

afterEach(cleanup);
beforeEach(resetStepExplanationDisclosureSessionState);

function effectProposal(): AgentProposalV1 {
  return {
    kind: 'tool-call',
    tool: 'gimpshop.manage_effect',
    args: { action: 'add', target: 'layer', layer: 'layer-2', op: AGENT_EFFECT_OPS_V1[0] },
  };
}

function allowlistWith(operationClass: string): AgentOperationAllowlistStateV1 {
  const result = grantAgentOperationClassV1(
    createAgentOperationAllowlistV1(DOCUMENT_ID, RUN_ID),
    operationClass,
    { nowMs: () => GRANTED_AT },
  );
  if (!result.granted) throw new Error('test setup expected a grant');
  return result.state;
}

function renderCard(
  overrides: {
    readonly allowlist?: AgentOperationAllowlistStateV1 | null;
    readonly expectation?: ReturnType<typeof parseAgentOutcomeExpectationV1> | null;
    readonly nowMs?: number;
    readonly proposal?: AgentProposalV1;
    readonly trustMode?: AgentTrustModeV1;
  } = {},
) {
  return render(
    <StepExplanationCard
      allowlist={overrides.allowlist ?? null}
      documentId={DOCUMENT_ID}
      expectation={overrides.expectation ?? null}
      now={() => overrides.nowMs ?? GRANTED_AT + 1}
      proposal={overrides.proposal ?? effectProposal()}
      runId={RUN_ID}
      trustMode={overrides.trustMode ?? 'review-every-change'}
    />,
  );
}

function disclosure(): HTMLDetailsElement {
  return screen.getByTestId('agent-run-step-explanation') as HTMLDetailsElement;
}

describe('Why this step? disclosure', () => {
  it('is collapsed by default so the review card does not grow taller', () => {
    renderCard();
    expect(disclosure().open).toBe(false);
    expect(screen.getByText('Why this step?')).toBeTruthy();
  });

  it('is reachable and operable from the keyboard through its native summary', () => {
    renderCard();
    const summary = screen.getByLabelText('Why this step?');
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary.className).toContain('focus-ring');
    summary.focus();
    expect(document.activeElement).toBe(summary);
    fireEvent.click(summary);
    expect(disclosure().open).toBe(true);
  });

  it('remembers the open state for the session only, in memory', () => {
    const first = renderCard();
    fireEvent.click(screen.getByLabelText('Why this step?'));
    expect(disclosure().open).toBe(true);
    first.unmount();

    renderCard();
    expect(disclosure().open).toBe(true);
    expect(window.localStorage.length).toBe(0);

    fireEvent.click(screen.getByLabelText('Why this step?'));
    expect(disclosure().open).toBe(false);
    cleanup();
    renderCard();
    expect(disclosure().open).toBe(false);
  });

  it('never elides the sentence that says the card is not model text', () => {
    renderCard();
    const claim = screen.getByText(
      /Derived locally from the capability catalog/,
    );
    expect(claim.className).not.toContain('truncate');
    expect(claim.textContent).toContain('not from the model');
  });

  it('carries a visible disclosure affordance, since flex suppresses the marker', () => {
    renderCard();
    const marker = screen
      .getByLabelText('Why this step?')
      .querySelector("[aria-hidden='true']");
    expect(marker).not.toBeNull();
    expect(marker?.getAttribute('class')).toContain('group-open:');
  });

  it('resets to collapsed once the session preference is cleared', () => {
    renderCard();
    fireEvent.click(screen.getByLabelText('Why this step?'));
    cleanup();
    resetStepExplanationDisclosureSessionState();
    renderCard();
    expect(disclosure().open).toBe(false);
  });
});

describe('the facts the card shows', () => {
  it('gives the destructive and review-timing facts their own weighted blocks', () => {
    const { container } = renderCard();
    fireEvent.click(screen.getByLabelText('Why this step?'));
    const destructive = container.querySelector('[data-agent-step-destructiveness]');
    const timing = container.querySelector('[data-agent-step-review-timing]');
    expect(destructive?.getAttribute('data-agent-step-destructiveness')).toBe(
      'non-destructive-parameter-change',
    );
    expect(destructive?.textContent).toContain('Destructive?');
    expect(destructive?.textContent).toContain('Not destructive');
    expect(timing?.getAttribute('data-agent-step-review-timing')).toBe('review-now');
    expect(timing?.getAttribute('data-agent-step-review-reason')).toBe(
      'dial-review-every-change',
    );
    expect(timing?.textContent).toContain('Reviewed now, by you');
  });

  it('states every decision-relevant fact in words, never in colour alone', () => {
    const { container } = renderCard({
      allowlist: allowlistWith('non-destructive-effects'),
      trustMode: 'review-at-milestones',
    });
    fireEvent.click(screen.getByLabelText('Why this step?'));
    const timing = container.querySelector('[data-agent-step-review-timing]');
    expect(timing?.getAttribute('data-agent-step-review-timing')).toBe('defer-to-milestone');
    expect(timing?.textContent).toContain('Deferred to the next milestone');
    // The tone class is reinforcement only: strip it and the meaning survives.
    expect(timing?.textContent).toContain('segment end or budget exhaustion');
  });

  it('renders the catalog-derived scope, class, authority, and provenance', () => {
    renderCard();
    fireEvent.click(screen.getByLabelText('Why this step?'));
    const text = disclosure().textContent ?? '';
    expect(text).toContain(AGENT_STEP_TOOL_COPY_V1['gimpshop.manage_effect']);
    expect(text).toContain('Non-Destructive Effects');
    expect(text).toContain('Observed layer 2');
    expect(text).toContain('non-destructive-effects');
    expect(text).toContain('can be session-allowlisted');
    expect(text).toContain('agent-capability-catalog-v1');
    expect(text).toContain('One native undoable command');
  });

  it('says plainly when a step makes no measurable prediction', () => {
    renderCard();
    fireEvent.click(screen.getByLabelText('Why this step?'));
    expect(disclosure().textContent).toContain('no measurable prediction');
  });

  it('renders a structured expectation as metric lines plus its scoring rule', () => {
    const expectation = parseAgentOutcomeExpectationV1(
      JSON.stringify({
        version: AGENT_OUTCOME_EXPECTATION_V1,
        scope: 'whole-image',
        assertions: [
          { metric: 'luminance-p50', comparator: 'increase', rangeBp: [100, 500] },
        ],
      }),
    );
    renderCard({ expectation });
    fireEvent.click(screen.getByLabelText('Why this step?'));
    const text = disclosure().textContent ?? '';
    // J1 deliberate presentation change: expectation lines speak percent in
    // the photographer's vocabulary (100 bp = 1%); receipts stay bp.
    // IMP35 (slate 3.4) deliberate change: the line is spoken in the agent's
    // voice ("Agent predicts …"), and the three-voice nuance is stated once —
    // the prediction is the agent's, the measurement is this device's.
    expect(text).toContain('Agent predicts median brightness +1% to +5%');
    expect(text).toContain('Scored locally after the step');
    expect(text).toContain(
      AGENT_STEP_PREDICTION_ATTRIBUTION_COPY,
    );
  });

  it('renders the unexplained state honestly rather than a vague card', () => {
    const { container } = renderCard({
      proposal: { kind: 'finish', outcomeCode: 'completed' },
    });
    fireEvent.click(screen.getByLabelText('Why this step?'));
    const body = container.querySelector('[data-agent-step-status="unexplained"]');
    expect(body?.getAttribute('data-agent-step-unexplained-reason')).toBe('not-a-tool-call');
    expect(body?.textContent).toContain('No system explanation for this step');
    expect(container.querySelector('[data-agent-step-destructiveness]')).toBeNull();
    expect(container.querySelector('[data-agent-step-review-timing]')).toBeNull();
  });

  it('keeps model narration out of the card entirely', () => {
    const prose = 'Because the sky reads flat to me';
    renderCard({
      proposal: {
        kind: 'tool-call',
        tool: 'gimpshop.add_text_layer',
        args: { content: prose },
      },
    });
    fireEvent.click(screen.getByLabelText('Why this step?'));
    expect(disclosure().textContent).not.toContain(prose);
  });

  it('does not announce itself: a user-driven disclosure warrants no live region', () => {
    const { container } = renderCard();
    fireEvent.click(screen.getByLabelText('Why this step?'));
    expect(container.querySelector('[aria-live]')).toBeNull();
    expect(container.querySelector("[role='status']")).toBeNull();
  });
});
