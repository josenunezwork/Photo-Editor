// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentRunReceiptV1 } from '@/lib/automation/agent/run/agentRunReceipt';
import { AGENT_RUN_ATTEMPT_JOURNAL_COPY } from '@/ui/automation/agentRun/workspace/copy';

import {
  LedgerDisclosure,
  LedgerFact,
  LedgerFacts,
  RepairAccountingNotice,
} from './runLedgerPresentation';
import {
  REPAIR_TERMINAL_PRESENTATION_COPY,
  repairAccountingPresentationV1,
} from '@/ui/automation/agentRun/repair/repairLedgerCopy';

afterEach(() => {
  cleanup();
});

function counts(
  overrides: Partial<AgentRunReceiptV1['counts']> = {},
): AgentRunReceiptV1['counts'] {
  return {
    turns: 4,
    provenMutations: 2,
    mutationAuthorityConsumed: 2,
    visualObservations: 1,
    attemptsReverted: 0,
    mutationAuthorityRefunded: 0,
    ...overrides,
  };
}

describe('RepairAccountingNotice', () => {
  it('states both figures and reminds the reader the attempts are still recorded', () => {
    const copy = repairAccountingPresentationV1({
      attemptsReverted: 3,
      mutationAuthorityRefunded: 3,
    });
    render(
      <RepairAccountingNotice
        counts={counts({ attemptsReverted: 3, mutationAuthorityRefunded: 3 })}
        testId="figures"
      />,
    );
    expect(screen.getByTestId('figures').textContent).toBe(copy.figures);
    expect(screen.getByText(copy.heading)).toBeTruthy();
    expect(
      screen.getByText(
        AGENT_RUN_ATTEMPT_JOURNAL_COPY,
      ),
    ).toBeTruthy();
  });

  it('uses the singular for a one-attempt repair', () => {
    const copy = repairAccountingPresentationV1({
      attemptsReverted: 1,
      mutationAuthorityRefunded: 1,
    });
    render(
      <RepairAccountingNotice
        counts={counts({ attemptsReverted: 1, mutationAuthorityRefunded: 1 })}
        testId="figures"
      />,
    );
    expect(screen.getByTestId('figures').textContent).toBe(copy.figures);
  });

  it('renders every closed repair terminal state with its pinned wording', () => {
    for (const [terminalStatus, terminalCopy] of Object.entries(
      REPAIR_TERMINAL_PRESENTATION_COPY,
    )) {
      const copy = repairAccountingPresentationV1({
        attemptsReverted: 2,
        mutationAuthorityRefunded: 2,
        terminalStatus,
      });
      const { unmount } = render(
        <RepairAccountingNotice
          counts={counts({ attemptsReverted: 2, mutationAuthorityRefunded: 2 })}
          terminalStatus={terminalStatus}
          testId="figures"
        />,
      );
      const notice = screen.getByTestId('figures').parentElement;
      expect(notice?.getAttribute('data-agent-run-repair-state')).toBe(
        terminalCopy.disposition,
      );
      expect(notice?.className).toContain(
        terminalCopy.disposition === 'attention'
          ? 'border-danger'
          : 'border-warn-border',
      );
      expect(screen.getByText(copy.heading)).toBeTruthy();
      expect(screen.getByTestId('figures').textContent).toBe(copy.figures);
      if (copy.recovery) {
        expect(screen.getByText(copy.recovery)).toBeTruthy();
      }
      unmount();
    }
  });

  it('renders nothing for a run that reverted no attempt', () => {
    const { container } = render(
      <RepairAccountingNotice counts={counts()} testId="figures" />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing for a receipt stored before ADR 0026 added the counts', () => {
    // Receipts are stored opaquely, so a pre-ADR row reaches this component
    // with the two fields simply absent. `undefined <= 0` is false, which is
    // exactly how a naive guard would print "undefined reverted attempts".
    const legacy = {
      turns: 4,
      provenMutations: 2,
      mutationAuthorityConsumed: 2,
      visualObservations: 1,
    } as unknown as AgentRunReceiptV1['counts'];
    const { container } = render(<RepairAccountingNotice counts={legacy} />);
    expect(container.firstChild).toBeNull();
  });

  it('does not print undefined when only the legacy refund count is absent', () => {
    const partialLegacy = {
      turns: 4,
      provenMutations: 2,
      mutationAuthorityConsumed: 2,
      visualObservations: 1,
      attemptsReverted: 1,
    } as unknown as AgentRunReceiptV1['counts'];
    const copy = repairAccountingPresentationV1({ attemptsReverted: 1 });
    render(
      <RepairAccountingNotice counts={partialLegacy} testId="figures" />,
    );
    expect(screen.getByTestId('figures').textContent).toBe(copy.figures);
    expect(screen.getByTestId('figures').textContent).not.toContain('undefined');
  });
});

describe('LedgerDisclosure', () => {
  it('shows how much it holds whether it is open or closed', async () => {
    const user = userEvent.setup();
    render(
      <LedgerDisclosure count="12 steps" summary="Step journal" testId="d">
        <p>evidence</p>
      </LedgerDisclosure>,
    );
    const disclosure = screen.getByTestId('d') as HTMLDetailsElement;
    expect(disclosure.open).toBe(false);
    expect(disclosure.textContent).toContain('12 steps');

    await user.click(screen.getByText('Step journal'));
    expect(disclosure.open).toBe(true);
    expect(disclosure.textContent).toContain('12 steps');
  });

  it('opens by default when the caller asks, and still closes on demand', async () => {
    const user = userEvent.setup();
    render(
      <LedgerDisclosure count="2 receipts" defaultOpen summary="In order" testId="d">
        <p>evidence</p>
      </LedgerDisclosure>,
    );
    const disclosure = screen.getByTestId('d') as HTMLDetailsElement;
    expect(disclosure.open).toBe(true);
    await user.click(screen.getByText('In order'));
    expect(disclosure.open).toBe(false);
  });

  it('keeps its summary a full-height target', () => {
    render(
      <LedgerDisclosure count="1 step" summary="Step journal" testId="d">
        <p>evidence</p>
      </LedgerDisclosure>,
    );
    const summary = screen.getByTestId('d').querySelector('summary');
    expect(summary?.className).toContain('min-h-11');
    expect(summary?.className).toContain('focus-ring');
  });
});

describe('LedgerFacts', () => {
  it('renders each measure as a term and a value, with the cap as a second line', () => {
    render(
      <LedgerFacts label="Measures" testId="grid">
        <LedgerFact hint="of 12 allowed" label="Turns" value={4} />
        <LedgerFact label="Elapsed" value="1m 05s" />
      </LedgerFacts>,
    );
    const grid = screen.getByTestId('grid');
    const terms = [...grid.querySelectorAll('dt')].map((n) => n.textContent);
    expect(terms).toEqual(['Turns', 'Elapsed']);
    const values = [...grid.querySelectorAll('dd')].map((n) => n.textContent);
    expect(values).toEqual(['4of 12 allowed', '1m 05s']);
  });
});
