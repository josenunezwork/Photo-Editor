// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentRepairFailureContextEntryV1 } from '@/lib/automation/agent/review/agentRepairLoop';
import { agentShortfallSummary } from '@/ui/automation/agentRun/agentProposalHumanization';
import { AgentRepairOfferCard } from './AgentRepairOfferCard';
import { agentRepairDistanceSummary } from './agentRepairMeasurementCopy';
import {
  AGENT_REPAIR_NON_CONVERGENCE_STOP_COPY,
  AGENT_REPAIR_OFFER_AUTHORITY_COPY,
  AGENT_REPAIR_TREND_COPY,
  agentRepairCorrectionSentenceV1,
} from '@/ui/automation/agentRun/workspace/copy';

const OVERSHOOT: AgentRepairFailureContextEntryV1 = Object.freeze({
  metric: 'luminance-p50',
  comparator: 'increase',
  targetBp: [100, 500] as const,
  observedBp: 1000,
  deltaBp: 1000,
  shortfallBp: -500,
});

const UNDERSHOOT: AgentRepairFailureContextEntryV1 = Object.freeze({
  metric: 'alpha-nontransparent-coverage',
  comparator: 'decrease',
  targetBp: [200, 900] as const,
  observedBp: 50,
  deltaBp: -50,
  shortfallBp: 150,
});

function renderCard(
  overrides: Partial<Parameters<typeof AgentRepairOfferCard>[0]> = {},
) {
  const props = {
    attemptsUsed: 1,
    maxAttempts: 3,
    onKeepReviewing: vi.fn(),
    onUndoAndRetry: vi.fn(),
    shortfall: [OVERSHOOT],
    ...overrides,
  };
  render(<AgentRepairOfferCard {...props} />);
  return props;
}

describe('AgentRepairOfferCard', () => {
  afterEach(() => {
    cleanup();
  });

  it("explains the offer in the operator's terms, not refund economics", () => {
    // J1 deliberate copy change: the earlier paragraph explained ledger
    // mechanics ("returns the edit allowance it used…"). The decision copy now
    // states what happened and what the choice costs; the economics live in
    // the receipts and the manual. This pin exists to stop drive-by copy
    // drift — change it only on purpose, with the manual updated to match.
    const props = renderCard();
    const card = screen.getByTestId('agent-run-repair-offer');
    const paragraph = within(card).getByText(AGENT_REPAIR_OFFER_AUTHORITY_COPY);
    expect(paragraph.tagName).toBe('P');
    expect(paragraph.id).toBeTruthy();
    expect(paragraph.textContent).toBe(AGENT_REPAIR_OFFER_AUTHORITY_COPY);
    expect(paragraph.textContent?.trim()).not.toBe('');
    for (const name of ['Undo & Try Again', 'Keep Reviewing']) {
      const button = within(card).getByRole('button', {
        name,
        description: AGENT_REPAIR_OFFER_AUTHORITY_COPY,
      });
      expect(button.getAttribute('aria-describedby')).toBe(paragraph.id);
      expect(
        document.getElementById(button.getAttribute('aria-describedby') ?? ''),
      ).toBe(paragraph);
    }
    expect(props.onUndoAndRetry).not.toHaveBeenCalled();
    expect(props.onKeepReviewing).not.toHaveBeenCalled();
  });

  it('states that nothing is undone until the person chooses', () => {
    // The whole reason this card exists instead of an automatic revert: the
    // operator's Keep/Undo decision is not deleted, and their click is what
    // makes the revert proven.
    renderCard();
    expect(
      screen.getByText(/Nothing is undone until you choose/),
    ).toBeTruthy();
  });

  it('shows the attempt count against the per-target ceiling', () => {
    renderCard({ attemptsUsed: 2 });
    expect(
      screen.getByTestId('agent-run-repair-offer-attempts').textContent,
    ).toBe('Attempt 2 of 3 for this expectation.');
  });

  it('renders one signed shortfall row per failed metric, in percentage points', () => {
    // Opposite signed gaps retain both their visible directions and exact
    // governing values; tiny nonzero misses must remain distinguishable.
    for (const [overBp, shortBp, overMagnitude, shortMagnitude] of [
      [500, 150, '5 percentage points', '1.5 percentage points'],
      [1, 1, '0.01 percentage points', '0.01 percentage points'],
      [4, 4, '0.04 percentage points', '0.04 percentage points'],
      [100, 100, '1 percentage point', '1 percentage point'],
      [125, 125, '1.25 percentage points', '1.25 percentage points'],
    ] as const) {
      const props = renderCard({
        shortfall: [
          {
            ...OVERSHOOT,
            observedBp: 500 + overBp,
            deltaBp: 500 + overBp,
            shortfallBp: -overBp,
          },
          {
            ...UNDERSHOOT,
            observedBp: 200 - shortBp,
            deltaBp: -(200 - shortBp),
            shortfallBp: shortBp,
          },
        ],
      });
      const card = screen.getByTestId('agent-run-repair-offer');
      const rows = card.querySelectorAll(
        'ul[aria-label="Measured shortfall per metric"] [data-metric]',
      );
      expect(rows).toHaveLength(2);
      const over = card.querySelector('[data-metric="luminance-p50"]');
      expect(over?.getAttribute('data-shortfall-bp')).toBe(String(-overBp));
      expect(over?.getAttribute('data-observed-bp')).toBe(String(500 + overBp));
      expect(over?.textContent).toContain('median brightness');
      expect(over?.textContent).toContain(agentShortfallSummary(-overBp));
      expect(over?.textContent).toContain(`${overMagnitude} past`);
      const short = card.querySelector(
        '[data-metric="alpha-nontransparent-coverage"]',
      );
      expect(short?.getAttribute('data-shortfall-bp')).toBe(String(shortBp));
      expect(short?.getAttribute('data-observed-bp')).toBe(String(200 - shortBp));
      expect(short?.textContent).toContain('non-transparent area');
      expect(short?.textContent).toContain(agentShortfallSummary(shortBp));
      expect(short?.textContent).toContain(`${shortMagnitude} short of`);
      expect(props.onUndoAndRetry).not.toHaveBeenCalled();
      expect(props.onKeepReviewing).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('keeps the raw basis-point telemetry behind a collapsed disclosure', () => {
    // The audit trail stays bp-resolution; it just stops being the headline.
    renderCard({ shortfall: [OVERSHOOT, UNDERSHOOT] });
    const card = screen.getByTestId('agent-run-repair-offer');
    const details = within(card)
      .getByText('Measurement details')
      .closest('details');
    expect(details).toBeTruthy();
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain(
      'luminance-p50 · increase · 1000 bp against 100–500 bp · 500 bp over',
    );
    expect(details?.textContent).toContain(
      'alpha-nontransparent-coverage · decrease · 50 bp against 200–900 bp · 150 bp short',
    );
  });

  it('distinguishes a missing observation from an actual zero in measurement details', () => {
    renderCard({
      shortfall: [
        { ...OVERSHOOT, observedBp: null },
        { ...UNDERSHOOT, observedBp: 0 },
      ],
    });
    const details = screen.getByText('Measurement details').closest('details');
    expect(details?.textContent).toContain('luminance-p50 · increase · not measured against 100–500 bp');
    expect(details?.textContent).toContain('alpha-nontransparent-coverage · decrease · 0 bp against 200–900 bp');
    const missing = screen.getByTestId('agent-run-repair-offer').querySelector('[data-metric="luminance-p50"]');
    const zero = screen.getByTestId('agent-run-repair-offer').querySelector('[data-metric="alpha-nontransparent-coverage"]');
    expect(missing?.hasAttribute('data-observed-bp')).toBe(false);
    expect(zero?.getAttribute('data-observed-bp')).toBe('0');
  });

  it('omits the shortfall list rather than rendering an empty one', () => {
    renderCard({ shortfall: [] });
    expect(
      screen.queryByRole('list', { name: 'Measured shortfall per metric' }),
    ).toBeNull();
  });

  it('routes each button to its own callback and calls neither on render', async () => {
    const user = userEvent.setup();
    const props = renderCard();
    expect(props.onUndoAndRetry).not.toHaveBeenCalled();
    expect(props.onKeepReviewing).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Undo & Try Again' }));
    expect(props.onUndoAndRetry).toHaveBeenCalledOnce();
    expect(props.onKeepReviewing).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Keep Reviewing' }));
    expect(props.onKeepReviewing).toHaveBeenCalledOnce();
  });

  it('keeps every control focusable and at the 44px touch target', () => {
    renderCard();
    for (const button of screen.getAllByRole('button')) {
      expect(button.className).toContain('focus-ring');
      expect(button.className).toContain('min-h-11');
    }
  });

  // AX25 — the retry outlook block. The corrective does not exist at offer
  // time (the next provider turn authors it), so the block phrases only the
  // trend, the direction each missed metric will be pushed, and the
  // convergence stop-rule; it never predicts a value.
  it('renders a distance figure only when the aggregate is a number, never a fabricated 0', () => {
    for (const [distanceBp, measure] of [
      [0, '0 percentage points.'],
      [1, '0.01 percentage points.'],
      [4, '0.04 percentage points.'],
      [99, '0.99 percentage points.'],
      [100, '1 percentage point.'],
      [101, '1.01 percentage points.'],
      [125, '1.25 percentage points.'],
      [150, '1.5 percentage points.'],
      [650, '6.5 percentage points.'],
      [20_000, '200 percentage points.'],
    ] as const) {
      const props = renderCard({ distanceBp, shortfall: [] });
      const distance = screen.getByTestId('agent-run-repair-outlook-distance');
      expect(distance.textContent).toBe(agentRepairDistanceSummary(distanceBp));
      expect(distance.textContent?.endsWith(measure)).toBe(true);
      expect(distance.getAttribute('data-distance-bp')).toBe(String(distanceBp));
      expect(props.onUndoAndRetry).not.toHaveBeenCalled();
      expect(props.onKeepReviewing).not.toHaveBeenCalled();
      cleanup();
    }
    const props = renderCard({ distanceBp: null, shortfall: [] });
    expect(screen.queryByText(/bp/)).toBeNull();
    expect(
      screen.queryByTestId('agent-run-repair-outlook-distance'),
    ).toBeNull();
    expect(props.onUndoAndRetry).not.toHaveBeenCalled();
    expect(props.onKeepReviewing).not.toHaveBeenCalled();
  });

  it('says there is no earlier measurement when no previous distance was supplied', () => {
    // `previousDistanceBp` arrives only once the workspace threads it; until
    // then (and on a genuine first attempt) the null must read as absence.
    renderCard({ distanceBp: 500 });
    expect(
      screen.getByText(
        AGENT_REPAIR_TREND_COPY['first-attempt'],
      ),
    ).toBeTruthy();
  });

  it('names the trend against the previous attempt when both distances are measured', () => {
    renderCard({ distanceBp: 150, previousDistanceBp: 400 });
    expect(
      screen.getByText(
        AGENT_REPAIR_TREND_COPY.closer,
      ),
    ).toBeTruthy();
    cleanup();
    renderCard({ distanceBp: 400, previousDistanceBp: 400 });
    expect(
      screen.getByText(
        AGENT_REPAIR_TREND_COPY['no-closer'],
      ),
    ).toBeTruthy();
  });

  it('renders one sign-correct instruction line per shortfall entry', () => {
    // The undershoot (shortfallBp: 150) must raise; the overshoot
    // (shortfallBp: -500) must lower. Both wrong-sign renders must fail.
    renderCard({ shortfall: [OVERSHOOT, UNDERSHOOT] });
    const outlook = screen.getByTestId('agent-run-repair-outlook');
    expect(outlook.textContent).toContain(
      agentRepairCorrectionSentenceV1('lower', 'median brightness'),
    );
    expect(outlook.textContent).toContain(
      agentRepairCorrectionSentenceV1('raise', 'non-transparent area'),
    );
  });

  it('states the convergence stop-rule so "will this loop forever?" is answered', () => {
    renderCard();
    expect(
      screen.getByText(AGENT_REPAIR_NON_CONVERGENCE_STOP_COPY),
    ).toBeTruthy();
  });

  /*
    R6-H item 5 — three nodes on this card sit inside a `bg-panel-raised` fill,
    where the repo's own CARRIES_PROSE table records `text-muted` at 4.27:1 and
    NOT admissible for prose. This is the card that decides whether an agent
    retries against the operator's picture; its measured-shortfall sentence,
    its raw-bp list and its stop-rule must be legible. Asserted on the rendered
    nodes, not on an import count.
  */
  it('carries its raised-surface prose in an admissible token', () => {
    renderCard({
      distanceBp: 400,
      previousDistanceBp: 900,
      shortfall: [OVERSHOOT, UNDERSHOOT],
    });
    const distance = screen.getByTestId('agent-run-repair-outlook-distance');
    expect(distance.className).toContain('text-secondary');
    expect(distance.className).not.toContain('text-muted');

    const stopRule = screen.getByText(AGENT_REPAIR_NON_CONVERGENCE_STOP_COPY);
    expect(stopRule.className).toContain('text-secondary');
    expect(stopRule.className).not.toContain('text-muted');

    const rawList = screen.getByRole('list', {
      name: 'Raw basis-point measurements',
    });
    const rows = rawList.querySelectorAll('li');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.className).toContain('text-secondary');
      expect(row.className).not.toContain('text-muted');
    }
  });

  it('keeps the two decision buttons as the last two focusable elements', () => {
    // The outlook block may make the destructive click easier to recognize,
    // never easier to reach: it adds no focusable control, and DOM order
    // keeps Undo & Try Again then Keep Reviewing at the tail.
    renderCard({ distanceBp: 500, previousDistanceBp: 400 });
    const card = screen.getByTestId('agent-run-repair-offer');
    const focusables = [
      ...card.querySelectorAll('button, summary, a[href], input, select'),
    ];
    expect(focusables.slice(-2).map((el) => el.textContent)).toEqual([
      'Undo & Try Again',
      'Keep Reviewing',
    ]);
  });
});
