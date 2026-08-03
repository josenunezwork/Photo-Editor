import { describe, expect, it } from "vitest";

import { AGENT_CONVERSATION_VERSION, parseAgentConversationInputV1, projectAgentConversationV1 } from "./agentConversation";

function input() {
  return {
    version: AGENT_CONVERSATION_VERSION,
    goal: "Make the active layer a little softer.",
    state: { phase: "proposal-review", hydrated: false, actions: { approve: true, revise: true, stop: true, keepResult: false, revert: false, undo: false, continueFreshSegment: false } },
    proposal: [{ kind: "effect", predictedEffect: "add-or-change-effect", reviewReason: "one-reversible-local-edit" }],
    milestone: null,
    receipt: null,
    capabilityGap: null,
    lintHints: [{ code: "ambiguous-target" }],
  };
}

describe("agent conversation projection", () => {
  it("projects only bounded human-readable local facts", () => {
    const parsed = parseAgentConversationInputV1(input());
    expect(parsed).not.toBeNull();
    const view = projectAgentConversationV1(parsed!);
    expect(view.steps[0]).toMatchObject({ title: "Update a non-destructive effect" });
    expect(view.steps[0]?.predictedEffect).toMatch(/reversible/i);
    expect(view.lintHints[0]).toMatch(/clear local target/i);
    expect(Object.isFrozen(view)).toBe(true);
  });

  it("rejects raw provider prose, IDs, metadata, and callbacks through exact keys", () => {
    expect(parseAgentConversationInputV1({ ...input(), providerResponse: "hidden reasoning" })).toBeNull();
    expect(parseAgentConversationInputV1({ ...input(), proposal: [{ ...input().proposal[0], actionId: "provider-call-1" }] })).toBeNull();
    expect(parseAgentConversationInputV1({ ...input(), state: { ...input().state, actions: { ...input().state.actions, approve: () => undefined } } })).toBeNull();
  });

  it("projects sanitized model narration only into the dedicated agent-says slot", () => {
    const withoutNarration = projectAgentConversationV1(parseAgentConversationInputV1(input())!);
    expect(withoutNarration.agentSays).toBeNull();
    const parsed = parseAgentConversationInputV1({ ...input(), agentIntent: "Checking contrast before proposing an edit." });
    expect(parsed?.agentIntent).toBe("Checking contrast before proposing an edit.");
    const view = projectAgentConversationV1(parsed!);
    expect(view.agentSays).toBe("Checking contrast before proposing an edit.");
    // Enum-driven local copy never comes from the model text.
    expect(view.phaseLabel).toBe("Proposal Ready for Review");
    expect(JSON.stringify(view.steps)).not.toContain("Checking contrast");
  });

  it("rejects non-canonical or unsafe narration instead of repairing it", () => {
    expect(parseAgentConversationInputV1({ ...input(), agentIntent: " padded " })).toBeNull();
    expect(parseAgentConversationInputV1({ ...input(), agentIntent: "bidi\u202etext" })).toBeNull();
    expect(parseAgentConversationInputV1({ ...input(), agentIntent: "" })).toBeNull();
    expect(parseAgentConversationInputV1({ ...input(), agentIntent: "a".repeat(281) })).toBeNull();
    expect(parseAgentConversationInputV1({ ...input(), agentIntent: null })?.agentIntent).toBeNull();
  });

  it("turns hydrated durable data into an interrupted fresh-review projection with no live authority", () => {
    const parsed = parseAgentConversationInputV1({ ...input(), state: { phase: "running", hydrated: true, actions: { ...input().state.actions, continueFreshSegment: true } } });
    const view = projectAgentConversationV1(parsed!);
    expect(view.phaseLabel).toBe("Interrupted — Needs Fresh Review");
    expect(view.actions).toEqual({ approve: false, revise: false, stop: false, keepResult: false, revert: false, undo: false, continueFreshSegment: true });
  });
});
