// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_PROCEDURE_RECORDER_VERSION,
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  type AgentAcceptedMutationLedgerV1,
} from '@/lib/automation/agent/agentRunProcedureRecorder';
import {
  ProposalConfidenceChip,
  RunRefineCard,
} from './AgentRunDecisionPresentation';
import { deriveProposalConfidenceV1 } from './proposalConfidence';
import type { RunRefineSeedV1 } from './runRefineSeed';

afterEach(cleanup);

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
