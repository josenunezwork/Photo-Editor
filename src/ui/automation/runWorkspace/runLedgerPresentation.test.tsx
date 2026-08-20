// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentRunReceiptV1 } from '@/lib/automation/agent/agentRunReceipt';

import {
  LedgerDisclosure,
  LedgerFact,
  LedgerFacts,
  RepairAccountingNotice,
} from './runLedgerPresentation';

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
    render(
      <RepairAccountingNotice
        counts={counts({ attemptsReverted: 3, mutationAuthorityRefunded: 3 })}
        testId="figures"
      />,
    );
    expect(screen.getByTestId('figures').textContent).toBe(
      'Repair: 3 reverted attempts, 3 edit allowances returned. Each was proven undone and left nothing to review.',
    );
    expect(
      screen.getByText(
        'Every attempt, including each reverted one, is still recorded in this run’s step journal.',
      ),
    ).toBeTruthy();
  });

  it('uses the singular for a one-attempt repair', () => {
    render(
      <RepairAccountingNotice
        counts={counts({ attemptsReverted: 1, mutationAuthorityRefunded: 1 })}
        testId="figures"
      />,
    );
    expect(screen.getByTestId('figures').textContent).toContain(
      '1 reverted attempt, 1 edit allowance returned',
    );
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
