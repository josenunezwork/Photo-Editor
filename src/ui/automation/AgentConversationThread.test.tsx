// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AGENT_CONVERSATION_VERSION, type AgentConversationInputV1 } from "@/lib/automation/agent/agentConversation";

import { AgentConversationThread } from "./AgentConversationThread";

const conversation: AgentConversationInputV1 = {
  version: AGENT_CONVERSATION_VERSION,
  goal: "Soften the active layer while keeping the result reviewable.",
  state: { phase: "review-result", hydrated: false, actions: { approve: false, revise: true, stop: false, keepResult: true, revert: true, undo: true, continueFreshSegment: false } },
  proposal: [{ kind: "effect", predictedEffect: "add-or-change-effect", reviewReason: "one-reversible-local-edit" }],
  milestone: { kind: "result-review", before: null, after: null },
  receipt: { status: "applied", mutationCount: 1, undoAvailable: true },
  capabilityGap: { code: "manual-editor-required" },
  lintHints: [{ code: "review-boundary-required" }],
};

afterEach(cleanup);

describe("AgentConversationThread", () => {
  it("renders approachable review facts and exposes only state-allowed callbacks", async () => {
    const user = userEvent.setup();
    const revise = vi.fn(); const keep = vi.fn(); const revert = vi.fn(); const undo = vi.fn();
    render(<AgentConversationThread conversation={conversation} onApprove={vi.fn()} onRevise={revise} onKeepResult={keep} onRevert={revert} onUndo={undo} onStop={vi.fn()} />);
    // This is deliberately not named just "Agent Run": the outer workspace
    // owns that landmark, while this nested review surface needs its own
    // navigation target.
    expect(screen.getAllByRole("region", { name: "Agent Run Conversation" })).toHaveLength(1);
    expect(screen.queryAllByRole("region", { name: "Interactive Agent Run" })).toHaveLength(0);
    expect(screen.getByText(/Predicted effect: Adds or changes/i)).toBeTruthy();
    expect(screen.getByText(/Plan repair hints/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Keep Result" }));
    await user.click(screen.getByRole("button", { name: "Revert" }));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(keep).toHaveBeenCalledOnce(); expect(revert).toHaveBeenCalledOnce(); expect(undo).toHaveBeenCalledOnce();
  });

  it("renders hydrated data as interrupted and only permits an explicit fresh segment callback", () => {
    const fresh = vi.fn();
    render(<AgentConversationThread conversation={{ ...conversation, state: { phase: "running", hydrated: true, actions: { ...conversation.state.actions, continueFreshSegment: true } } }} onKeepResult={vi.fn()} onContinueFreshSegment={fresh} />);
    expect(screen.getByText("Interrupted — Needs Fresh Review")).toBeTruthy();
    expect(screen.getByText(/cannot resume edit authority/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Keep Result" })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue Fresh Segment" })).toBeTruthy();
  });

  it("renders optional local before-and-after milestone thumbnails without widening the layout", () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==";
    render(<div className="w-[360px]"><AgentConversationThread conversation={{ ...conversation, milestone: { kind: "result-review", before: { dataUrl: png, alt: "Local before preview" }, after: { dataUrl: png, alt: "Local after preview" } } }} /></div>);
    expect(screen.getByRole("img", { name: "Local before preview" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Local after preview" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Agent Run Conversation" }).className).toMatch(/min-w-0/);
  });
});
