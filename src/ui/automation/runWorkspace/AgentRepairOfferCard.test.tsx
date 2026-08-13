// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRepairFailureContextEntryV1 } from "@/lib/automation/agent/agentRepairLoop";
import { AgentRepairOfferCard } from "./AgentRepairOfferCard";

const OVERSHOOT: AgentRepairFailureContextEntryV1 = Object.freeze({
  metric: "luminance-p50",
  comparator: "increase",
  targetBp: [100, 500] as const,
  observedBp: 1000,
  deltaBp: 1000,
  shortfallBp: -500,
});

const UNDERSHOOT: AgentRepairFailureContextEntryV1 = Object.freeze({
  metric: "alpha-nontransparent-coverage",
  comparator: "decrease",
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

describe("AgentRepairOfferCard", () => {
  afterEach(() => {
    cleanup();
  });

  it("explains the offer in the operator's terms, not refund economics", () => {
    // J1 deliberate copy change: the earlier paragraph explained ledger
    // mechanics ("returns the edit allowance it used…"). The decision copy now
    // states what happened and what the choice costs; the economics live in
    // the receipts and the manual. This pin exists to stop drive-by copy
    // drift — change it only on purpose, with the manual updated to match.
    renderCard();
    const card = screen.getByTestId("agent-run-repair-offer");
    expect(
      within(card).getByText(/didn’t do what it said it would/),
    ).toBeTruthy();
    expect(
      within(card).getByText(
        /an undone attempt doesn’t count against this run’s edit limit/,
      ),
    ).toBeTruthy();
    expect(
      within(card).getByText(/a new attempt still waits for your review/),
    ).toBeTruthy();
  });

  it("states that nothing is undone until the person chooses", () => {
    // The whole reason this card exists instead of an automatic revert: the
    // operator's Keep/Undo decision is not deleted, and their click is what
    // makes the revert proven.
    renderCard();
    expect(
      screen.getByText(/Nothing is undone until you choose/),
    ).toBeTruthy();
  });

  it("shows the attempt count against the per-target ceiling", () => {
    renderCard({ attemptsUsed: 2 });
    expect(
      screen.getByTestId("agent-run-repair-offer-attempts").textContent,
    ).toBe("Attempt 2 of 3 for this expectation.");
  });

  it("renders one signed shortfall row per failed metric, in percent", () => {
    // The sign is the point: "that failed" cannot be turned into a parameter
    // change, but "5% past" and "1.5% short" can. J1 deliberate presentation
    // change: the visible row speaks percent in the photographer's
    // vocabulary; the raw basis points stay in `data-*` attributes and behind
    // the Measurement details disclosure below.
    renderCard({ shortfall: [OVERSHOOT, UNDERSHOOT] });
    const card = screen.getByTestId("agent-run-repair-offer");
    const rows = card.querySelectorAll(
      'ul[aria-label="Measured shortfall per metric"] [data-metric]',
    );
    expect(rows).toHaveLength(2);
    const over = card.querySelector('[data-metric="luminance-p50"]');
    expect(over?.getAttribute("data-shortfall-bp")).toBe("-500");
    expect(over?.textContent).toContain("median brightness");
    expect(over?.textContent).toContain("5% past the expected change");
    const short = card.querySelector(
      '[data-metric="alpha-nontransparent-coverage"]',
    );
    expect(short?.getAttribute("data-shortfall-bp")).toBe("150");
    expect(short?.textContent).toContain("non-transparent area");
    expect(short?.textContent).toContain("1.5% short of the expected change");
  });

  it("keeps the raw basis-point telemetry behind a collapsed disclosure", () => {
    // The audit trail stays bp-resolution; it just stops being the headline.
    renderCard({ shortfall: [OVERSHOOT, UNDERSHOOT] });
    const card = screen.getByTestId("agent-run-repair-offer");
    const details = within(card)
      .getByText("Measurement details")
      .closest("details");
    expect(details).toBeTruthy();
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain(
      "luminance-p50 · increase · 1000 bp against 100–500 bp · 500 bp over",
    );
    expect(details?.textContent).toContain(
      "alpha-nontransparent-coverage · decrease · 50 bp against 200–900 bp · 150 bp short",
    );
  });

  it("omits the shortfall list rather than rendering an empty one", () => {
    renderCard({ shortfall: [] });
    expect(
      screen.queryByRole("list", { name: "Measured shortfall per metric" }),
    ).toBeNull();
  });

  it("routes each button to its own callback and calls neither on render", async () => {
    const user = userEvent.setup();
    const props = renderCard();
    expect(props.onUndoAndRetry).not.toHaveBeenCalled();
    expect(props.onKeepReviewing).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Undo & Try Again" }));
    expect(props.onUndoAndRetry).toHaveBeenCalledOnce();
    expect(props.onKeepReviewing).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep Reviewing" }));
    expect(props.onKeepReviewing).toHaveBeenCalledOnce();
  });

  it("keeps every control focusable and at the 44px touch target", () => {
    renderCard();
    for (const button of screen.getAllByRole("button")) {
      expect(button.className).toContain("focus-ring");
      expect(button.className).toContain("min-h-11");
    }
  });
});
