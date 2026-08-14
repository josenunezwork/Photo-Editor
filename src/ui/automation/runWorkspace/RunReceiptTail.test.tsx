// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentJournalEntryV1 } from "@/lib/automation/agent/agentRunProtocol";
import { buildAgentRunReceiptV1 } from "@/lib/automation/agent/agentRunReceipt";
import { RunReceiptTail } from "./RunReceiptTail";

function mutation(
  turn: number,
  actionId: string,
  revisionBefore: number,
  revisionAfter: number,
): AgentJournalEntryV1 {
  return {
    turn,
    actionId,
    kind: "execution",
    tool: "gimpshop.add_adjustment",
    outcome: "ok",
    sideEffect: "mutation",
    revisionBefore,
    revisionAfter,
    summaryCode: "executed",
    errorCode: null,
  };
}

function provenRevert(
  turn: number,
  actionId: string,
  revisionBefore: number,
): AgentJournalEntryV1 {
  return {
    turn,
    actionId,
    kind: "execution",
    tool: "gimpshop.revert_last_agent_change",
    outcome: "ok",
    sideEffect: "mutation",
    revisionBefore,
    revisionAfter: revisionBefore - 1,
    summaryCode: "repair-attempt-reverted",
    errorCode: null,
  };
}

function receiptFor(
  journal: readonly AgentJournalEntryV1[],
  mutations: number,
) {
  const receipt = buildAgentRunReceiptV1({
    model: "gemini-3.6-flash",
    profile: "agentic-reasoning-v1",
    budget: { maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 },
    counts: { turns: 3, mutations, visualObservations: 0 },
    terminal: { stage: "finished", status: "agent-completed" },
    journal,
    readResults: [],
  });
  if (!receipt) throw new Error("fixture receipt did not parse");
  return receipt;
}

function renderTail(
  receipt: ReturnType<typeof receiptFor> | null,
  journal: readonly AgentJournalEntryV1[] = [],
) {
  render(
    <RunReceiptTail
      copyBusy={false}
      feedback={null}
      hasReceipt
      journal={journal}
      onCopy={vi.fn()}
      onDownload={vi.fn()}
      receipt={receipt}
      telemetry={null}
      timeline={[]}
    />,
  );
}

describe("RunReceiptTail repair accounting (ADR 0026)", () => {
  afterEach(() => {
    cleanup();
  });

  it("states the reverted attempts and returned allowances in the handoff line", () => {
    // 3 -> 4 -> 3 -> 4: one attempt undone, one committed, one net unit spent.
    const receipt = receiptFor(
      [
        mutation(1, "attempt-1", 3, 4),
        provenRevert(1, "attempt-1-revert", 4),
        mutation(2, "attempt-2", 3, 4),
      ],
      1,
    );
    expect(receipt.counts.attemptsReverted).toBe(1);
    renderTail(receipt);
    expect(screen.getByTestId("agent-run-receipt-repair").textContent).toBe(
      "Repair: 1 reverted attempt, 1 edit allowance returned. Each was proven undone and left nothing to review.",
    );
  });

  it("pluralizes both figures for a multi-attempt repair", () => {
    const receipt = receiptFor(
      [
        mutation(1, "attempt-1", 3, 4),
        provenRevert(1, "attempt-1-revert", 4),
        mutation(2, "attempt-2", 3, 4),
        provenRevert(2, "attempt-2-revert", 4),
        mutation(3, "attempt-3", 3, 4),
      ],
      1,
    );
    expect(receipt.counts.attemptsReverted).toBe(2);
    renderTail(receipt);
    expect(
      screen.getByTestId("agent-run-receipt-repair").textContent,
    ).toContain("2 reverted attempts, 2 edit allowances returned");
  });

  it("renders the figures with the numeric type feature", () => {
    renderTail(
      receiptFor(
        [
          mutation(1, "attempt-1", 3, 4),
          provenRevert(1, "attempt-1-revert", 4),
          mutation(2, "attempt-2", 3, 4),
        ],
        1,
      ),
    );
    expect(
      screen.getByTestId("agent-run-receipt-repair").className,
    ).toContain("numeric");
  });

  it("says nothing about repair on a run that reverted no attempt", () => {
    // A line reading "0 reverted attempts" on every ordinary run would be
    // noise; the receipt already carries the count for anyone who exports it.
    renderTail(receiptFor([mutation(1, "attempt-1", 3, 4)], 1));
    expect(screen.queryByTestId("agent-run-receipt-repair")).toBeNull();
  });

  it("keeps every reverted attempt visible in the raw journal", () => {
    // A refund moves a budget; it never erases a record.
    const journal = [
      mutation(1, "attempt-1", 3, 4),
      provenRevert(1, "attempt-1-revert", 4),
      mutation(2, "attempt-2", 3, 4),
    ];
    renderTail(receiptFor(journal, 1), journal);
    const rows = screen
      .getAllByRole("listitem")
      .map((item) => item.textContent ?? "");
    expect(rows).toHaveLength(3);
    expect(
      rows.filter((row) => row.includes("repair-attempt-reverted")),
    ).toHaveLength(1);
    expect(
      rows.some((row) => row.includes("revision 4 → 3")),
    ).toBe(true);
  });

  it("marks the reverted attempt's own journal row rather than only counting it", () => {
    const journal = [
      mutation(1, "attempt-1", 3, 4),
      provenRevert(1, "attempt-1-revert", 4),
      mutation(2, "attempt-2", 3, 4),
    ];
    renderTail(receiptFor(journal, 1), journal);
    const marked = document.querySelectorAll(
      '[data-journal-summary="repair-attempt-reverted"]',
    );
    expect(marked).toHaveLength(1);
    expect(marked[0]?.className).toContain("border-warn-border");
  });
});

describe("RunReceiptTail evidence disclosures", () => {
  afterEach(() => {
    cleanup();
  });

  it("states how many steps the journal holds and starts open, so nothing is hidden by default", () => {
    const journal = [mutation(1, "attempt-1", 3, 4), mutation(2, "attempt-2", 4, 5)];
    renderTail(receiptFor(journal, 2), journal);
    const disclosure = screen.getByTestId(
      "agent-run-journal-disclosure",
    ) as HTMLDetailsElement;
    expect(disclosure.open).toBe(true);
    expect(disclosure.textContent).toContain("2 steps");
    expect(
      screen.getByRole("list", { name: "Full bounded Agent Run journal" }),
    ).toBeTruthy();
  });

  it("collapses on demand and keeps the count readable while closed", async () => {
    const user = userEvent.setup();
    const journal = [mutation(1, "attempt-1", 3, 4)];
    renderTail(receiptFor(journal, 1), journal);
    const disclosure = screen.getByTestId(
      "agent-run-journal-disclosure",
    ) as HTMLDetailsElement;
    await user.click(screen.getByText("Step journal"));
    expect(disclosure.open).toBe(false);
    expect(disclosure.textContent).toContain("1 step");
  });

  it("gives the operator-facing timeline its own counted disclosure", () => {
    render(
      <RunReceiptTail
        copyBusy={false}
        feedback={null}
        hasReceipt={false}
        journal={[]}
        onCopy={vi.fn()}
        onDownload={vi.fn()}
        receipt={null}
        telemetry={null}
        timeline={[
          { code: "agent-completed", outcome: "ok", turn: 2 },
          { code: "agent-proposal-rejected", outcome: "rejected", turn: 3 },
        ]}
      />,
    );
    const disclosure = screen.getByTestId(
      "agent-run-timeline-disclosure",
    ) as HTMLDetailsElement;
    expect(disclosure.open).toBe(true);
    expect(disclosure.textContent).toContain("2 receipts");
    expect(
      screen.getByRole("list", { name: "Agent Run receipts" }),
    ).toBeTruthy();
  });

  it("keeps local-run timeline receipts free of provider-transfer claims", () => {
    render(
      <RunReceiptTail
        copyBusy={false}
        feedback={null}
        hasReceipt={false}
        journal={[]}
        onCopy={vi.fn()}
        onDownload={vi.fn()}
        receipt={null}
        runSource="local-planner"
        telemetry={null}
        timeline={[
          { code: "exact-preview-prepared", outcome: "ok", turn: 1 },
          { code: "visual-check-required", outcome: "ok", turn: 2 },
          { code: "stop-requested", outcome: "rejected", turn: 3 },
        ]}
      />,
    );
    const timeline = screen.getByRole("list", { name: "Agent Run receipts" });
    expect(timeline.textContent).toContain("on-device planner");
    expect(timeline.textContent).toContain("Nothing leaves this browser");
    expect(timeline.textContent).not.toContain("sent to Google");
    expect(timeline.textContent).not.toContain("anything already sent");
  });
});
