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

  it("says the edit allowance comes back so another attempt costs a turn, not an edit", () => {
    renderCard();
    const card = screen.getByTestId("agent-run-repair-offer");
    expect(
      within(card).getByText(/returns the edit allowance it used/),
    ).toBeTruthy();
    expect(
      within(card).getByText(/costs a turn rather than one of this run/),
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

  it("renders one signed shortfall row per failed metric", () => {
    // The sign is the point: "that failed" cannot be turned into a parameter
    // change, but "500 bp over" and "150 bp short" can.
    renderCard({ shortfall: [OVERSHOOT, UNDERSHOOT] });
    const card = screen.getByTestId("agent-run-repair-offer");
    const rows = card.querySelectorAll("[data-metric]");
    expect(rows).toHaveLength(2);
    const over = card.querySelector('[data-metric="luminance-p50"]');
    expect(over?.getAttribute("data-shortfall-bp")).toBe("-500");
    expect(over?.textContent).toContain("500 bp over");
    const short = card.querySelector(
      '[data-metric="alpha-nontransparent-coverage"]',
    );
    expect(short?.getAttribute("data-shortfall-bp")).toBe("150");
    expect(short?.textContent).toContain("150 bp short");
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
