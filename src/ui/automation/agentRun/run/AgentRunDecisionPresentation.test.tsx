// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_PROCEDURE_RECORDER_VERSION,
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  type AgentAcceptedMutationLedgerV1,
} from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import {
  AgentRepairPreauthorizationOptIn,
  ProposalConfidenceChip,
  RevertedAttemptShortfall,
  RunRefineCard,
} from './AgentRunDecisionPresentation';
import type { AgentRepairFailureContextEntryV1 } from '@/lib/automation/agent/review/agentRepairLoop';
import { agentShortfallSummary } from '@/ui/automation/agentRun/agentProposalHumanization';
import { AGENT_REPAIR_MEASUREMENT_DETAILS_COPY } from '@/ui/automation/agentRun/repair/agentRepairMeasurementCopy';
import {
  deriveProposalConfidenceV1,
  PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1,
  PROPOSAL_CONFIDENCE_REASON_COPY_V1,
} from '@/ui/automation/agentRun/proposal/proposalConfidence';
import { AGENT_PROPOSAL_CONFIDENCE_AUTHORITY_COPY } from '@/ui/automation/agentRun/workspace/copy';
import type { RunRefineSeedV1 } from './runRefineSeed';

afterEach(cleanup);

describe('RevertedAttemptShortfall', () => {
  it('retains tiny opposite signed gaps and exact raw measurements', () => {
    const shortfall: readonly AgentRepairFailureContextEntryV1[] = [
      {
        metric: 'luminance-p50',
        comparator: 'increase',
        targetBp: [100, 500],
        observedBp: 99,
        deltaBp: 99,
        shortfallBp: 1,
      },
      {
        metric: 'alpha-nontransparent-coverage',
        comparator: 'decrease',
        targetBp: [100, 500],
        observedBp: 504,
        deltaBp: -504,
        shortfallBp: -4,
      },
    ];
    render(<RevertedAttemptShortfall shortfall={shortfall} />);
    const list = screen.getByTestId('agent-run-repair-shortfall');
    expect(list.querySelectorAll('[data-metric]')).toHaveLength(2);
    const short = list.querySelector('[data-metric="luminance-p50"]');
    expect(short?.textContent).toContain(agentShortfallSummary(1));
    expect(short?.textContent).toContain('0.01 percentage points short of');
    expect(short?.getAttribute('data-shortfall-bp')).toBe('1');
    expect(short?.getAttribute('data-observed-bp')).toBe('99');
    const over = list.querySelector(
      '[data-metric="alpha-nontransparent-coverage"]',
    );
    expect(over?.textContent).toContain(agentShortfallSummary(-4));
    expect(over?.textContent).toContain('0.04 percentage points past');
    expect(over?.getAttribute('data-shortfall-bp')).toBe('-4');
    expect(over?.getAttribute('data-observed-bp')).toBe('504');
    const details = screen.getByText(AGENT_REPAIR_MEASUREMENT_DETAILS_COPY)
      .closest('details');
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain('99 bp');
    expect(details?.textContent).toContain('504 bp');
  });
});

function ledgerWith(
  entries: number,
  overflowed = false,
): AgentAcceptedMutationLedgerV1 {
  return Object.freeze({
    version: AGENT_RUN_PROCEDURE_RECORDER_VERSION,
    entries: Object.freeze(
      Array.from({ length: entries }, (_, index) =>
        Object.freeze({
          tool: 'set_layer_properties',
          args: Object.freeze({ opacityBps: 8000 }),
          target: null,
          revisionBefore: index + 1,
          revisionAfter: index + 2,
        }),
      ),
    ),
    overflowed,
  });
}

describe('ProposalConfidenceChip', () => {
  it('renders no digit in any band', () => {
    const bands = [
      // well-supported
      deriveProposalConfidenceV1({
        planRelation: 'matched',
        expectationOk: true,
        shortfallEntries: 0,
        deferredVerdicts: ['pass'],
        keptThisKindBefore: true,
        preflightScore: null,
        repeatedPolicyRejections: null,
      }),
      // mixed
      deriveProposalConfidenceV1({
        planRelation: 'matched',
        expectationOk: true,
        shortfallEntries: 0,
        deferredVerdicts: ['fail'],
        keptThisKindBefore: false,
        preflightScore: null,
        repeatedPolicyRejections: null,
      }),
      // thin
      deriveProposalConfidenceV1({
        planRelation: 'departed',
        expectationOk: false,
        shortfallEntries: 3,
        deferredVerdicts: ['fail'],
        keptThisKindBefore: false,
        preflightScore: null,
        repeatedPolicyRejections: null,
      }),
    ];
    expect(bands.map((confidence) => confidence.band)).toEqual([
      'well-supported',
      'mixed',
      'thin',
    ]);
    for (const confidence of bands) {
      const { unmount } = render(
        <ProposalConfidenceChip confidence={confidence} />,
      );
      const chip = screen.getByTestId('agent-run-proposal-confidence');
      expect(chip.textContent).not.toMatch(/[0-9]/);
      unmount();
    }
  });

  it('is worded as a guess and stays quiet secondary chrome', () => {
    render(
      <ProposalConfidenceChip
        confidence={deriveProposalConfidenceV1({
          planRelation: 'none',
          expectationOk: false,
          shortfallEntries: 0,
          deferredVerdicts: [],
          keptThisKindBefore: false,
          preflightScore: null,
          repeatedPolicyRejections: null,
        })}
      />,
    );
    const chip = screen.getByTestId('agent-run-proposal-confidence');
    expect(chip.textContent).toContain('Local guess:');
    expect(chip.textContent).toContain(
      'it approves nothing and blocks nothing',
    );
    expect(chip.className).toContain('text-secondary');
  });

  it.each([
    ['well-supported', deriveProposalConfidenceV1({ planRelation: 'matched', expectationOk: true, shortfallEntries: 0, deferredVerdicts: ['pass'], keptThisKindBefore: true, preflightScore: null, repeatedPolicyRejections: null })],
    ['mixed', deriveProposalConfidenceV1({ planRelation: 'matched', expectationOk: false, shortfallEntries: 0, deferredVerdicts: [], keptThisKindBefore: true, preflightScore: null, repeatedPolicyRejections: null })],
    ['thin', deriveProposalConfidenceV1({ planRelation: 'departed', expectationOk: false, shortfallEntries: 1, deferredVerdicts: ['fail'], keptThisKindBefore: false, preflightScore: null, repeatedPolicyRejections: null })],
  ] as const)('keeps %s band, authority and quiet treatment stable across copy contexts', (_name, confidence) => {
    const { rerender } = render(<ProposalConfidenceChip confidence={confidence} />);
    const defaultChip = screen.getByTestId('agent-run-proposal-confidence');
    const defaultClassName = defaultChip.className;
    expect(defaultChip.getAttribute('data-band')).toBe(confidence.band);
    expect(defaultChip.textContent).toContain(AGENT_PROPOSAL_CONFIDENCE_AUTHORITY_COPY);
    if (confidence.reasons.includes('outcome-unasserted')) {
      expect(defaultChip.textContent).toContain(
        PROPOSAL_CONFIDENCE_REASON_COPY_V1['outcome-unasserted'],
      );
    }

    rerender(
      <ProposalConfidenceChip
        confidence={confidence}
        copyContext="exact-local-visibility"
      />,
    );
    const contextualChip = screen.getByTestId('agent-run-proposal-confidence');
    expect(contextualChip.getAttribute('data-band')).toBe(confidence.band);
    expect(contextualChip.className).toBe(defaultClassName);
    expect(contextualChip.textContent).toContain(AGENT_PROPOSAL_CONFIDENCE_AUTHORITY_COPY);
    if (confidence.reasons.includes('outcome-unasserted')) {
      expect(contextualChip.textContent).toContain(
        PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1,
      );
    }
  });
});

describe('RunRefineCard gate', () => {
  it('does not render when onRefine is absent', () => {
    render(<RunRefineCard goal="warmer" ledger={ledgerWith(2)} />);
    expect(screen.queryByTestId('agent-run-refine')).toBeNull();
  });

  it('does not render when the ledger is empty', () => {
    render(
      <RunRefineCard
        goal="warmer"
        ledger={EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1}
        onRefine={() => undefined}
      />,
    );
    expect(screen.queryByTestId('agent-run-refine')).toBeNull();
  });

  it('does not render when the ledger overflowed', () => {
    render(
      <RunRefineCard
        goal="warmer"
        ledger={ledgerWith(2, true)}
        onRefine={() => undefined}
      />,
    );
    expect(screen.queryByTestId('agent-run-refine')).toBeNull();
  });

  it('does not render without the verbatim prior goal', () => {
    render(<RunRefineCard ledger={ledgerWith(2)} onRefine={() => undefined} />);
    expect(screen.queryByTestId('agent-run-refine')).toBeNull();
  });
});

describe('RunRefineCard seed emission', () => {
  it('emits the seed with the goal verbatim on one press, and starts nothing', () => {
    const onRefine = vi.fn<(seed: RunRefineSeedV1) => void>();
    const goal = '  keep the grass\nwarm the sky ';
    render(
      <RunRefineCard goal={goal} ledger={ledgerWith(2)} onRefine={onRefine} />,
    );
    expect(onRefine).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Refine This Run…' }));
    expect(onRefine).toHaveBeenCalledTimes(1);
    const seed = onRefine.mock.calls[0]![0];
    expect(seed.goal).toBe(goal);
    expect(seed.advisoryOnly).toBe(true);
    expect(seed.kept).toHaveLength(2);
  });

  it('says a fresh preview and consent still follow', () => {
    render(
      <RunRefineCard
        goal="warmer"
        ledger={ledgerWith(1)}
        onRefine={() => undefined}
      />,
    );
    expect(
      screen.getByTestId('agent-run-refine').textContent,
    ).toContain('review a new exact preview and consent again');
  });
});

describe('AgentRepairPreauthorizationOptIn', () => {
  const OFFERABLE = {
    checked: false,
    deferredToMilestone: false,
    expectationPresent: true,
    retryEligible: true,
  } as const;

  it('renders nothing when no consumer is wired', () => {
    // The workspace lane supplies `onPreauthorizeRepairChange`; until then
    // the control ships dark rather than emitting into nothing.
    render(<AgentRepairPreauthorizationOptIn {...OFFERABLE} />);
    expect(
      screen.queryByTestId('agent-run-repair-preauthorization'),
    ).toBeNull();
  });

  it('renders nothing when the offerable predicate refuses', () => {
    // One render per refused conjunct, through the shared predicate — the
    // component must call `agentPreauthorizedRepairOfferableV1`, not
    // duplicate it. No displayed prediction → no checkbox (ADR 0062's
    // grant-time condition); a non-retry-eligible (destructive/external)
    // step never sees the control; the milestone posture needs no grant.
    for (const overrides of [
      { expectationPresent: false },
      { retryEligible: false },
      { deferredToMilestone: true },
    ] as const) {
      const { unmount } = render(
        <AgentRepairPreauthorizationOptIn
          {...OFFERABLE}
          {...overrides}
          onPreauthorizeRepairChange={() => undefined}
        />,
      );
      expect(
        screen.queryByTestId('agent-run-repair-preauthorization'),
      ).toBeNull();
      unmount();
    }
  });

  it('renders an unticked opt-in whose copy promises review and no standing permission', () => {
    render(
      <AgentRepairPreauthorizationOptIn
        {...OFFERABLE}
        onPreauthorizeRepairChange={() => undefined}
      />,
    );
    const control = screen.getByTestId('agent-run-repair-preauthorization');
    const checkbox = control.querySelector('input[type="checkbox"]');
    expect(checkbox).toBeTruthy();
    expect((checkbox as HTMLInputElement).checked).toBe(false);
    // The three binding copy clauses: conditional on the DISPLAYED
    // prediction, the retry still reviewed, never standing.
    expect(control.textContent).toContain('misses the prediction above');
    expect(control.textContent).toContain(
      'still comes back to you for review',
    );
    expect(control.textContent).toContain(
      'Applies to this one proposal only and never carries over',
    );
    expect(control.textContent).toContain('Optional and off by default');
  });

  it('routes the checkbox change to the consumer without resolving anything', () => {
    const onPreauthorizeRepairChange = vi.fn<(checked: boolean) => void>();
    render(
      <AgentRepairPreauthorizationOptIn
        {...OFFERABLE}
        onPreauthorizeRepairChange={onPreauthorizeRepairChange}
      />,
    );
    expect(onPreauthorizeRepairChange).not.toHaveBeenCalled();
    fireEvent.click(
      screen
        .getByTestId('agent-run-repair-preauthorization')
        .querySelector('input[type="checkbox"]')!,
    );
    expect(onPreauthorizeRepairChange).toHaveBeenCalledExactlyOnceWith(true);
  });
});
