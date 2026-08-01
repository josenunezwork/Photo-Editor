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

  it("turns hydrated durable data into an interrupted fresh-review projection with no live authority", () => {
    const parsed = parseAgentConversationInputV1({ ...input(), state: { phase: "running", hydrated: true, actions: { ...input().state.actions, continueFreshSegment: true } } });
    const view = projectAgentConversationV1(parsed!);
    expect(view.phaseLabel).toBe("Interrupted — Needs Fresh Review");
    expect(view.actions).toEqual({ approve: false, revise: false, stop: false, keepResult: false, revert: false, undo: false, continueFreshSegment: true });
  });
});
