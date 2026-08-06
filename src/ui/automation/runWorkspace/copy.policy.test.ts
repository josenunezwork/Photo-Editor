import { describe, expect, it } from "vitest";

import { STATUS_COPY, statusMessage } from "./copy";

/**
 * IMP18 lane F review fix. `statusMessage` falls through to
 * `code.replace(/[_-]/g, " ")`, so a code with no `STATUS_COPY` entry renders
 * in the run status banner and the receipt tail as a de-hyphenated machine
 * code. These four codes are the entire user-facing signal ADR 0014 produces —
 * including the one that stands in for "the policy required this review" — so
 * a missing entry is a silently broken feature, not a cosmetic gap.
 */
const ADR_0014_STATUS_CODES = [
  "agent-operation-policy-review-required",
  "agent-operation-policy-unreadable",
  "agent-operation-policy-blocked",
  "repeated-policy-blocked-proposal",
] as const;

describe("ADR 0014 operation-policy status copy", () => {
  it("gives every policy status code real prose rather than the de-hyphenated fallback", () => {
    for (const code of ADR_0014_STATUS_CODES) {
      const message = statusMessage(code);
      expect(STATUS_COPY[code]).toBeTruthy();
      expect(message).not.toBe(code.replace(/[_-]/g, " "));
      // A standalone sentence shown on its own ends with a period (AGENTS.md
      // §Copy conventions).
      expect(message.endsWith(".")).toBe(true);
      expect(message.length).toBeGreaterThan(code.length);
    }
  });

  it("names the policy as the reason, so a live session grant never reads as having silently failed", () => {
    expect(statusMessage("agent-operation-policy-review-required")).toMatch(
      /Agent Operation Policy/,
    );
    expect(statusMessage("agent-operation-policy-review-required")).toMatch(
      /deferred/,
    );
    // A block is not a mutation: the copy says so in words.
    expect(statusMessage("agent-operation-policy-blocked")).toMatch(
      /no budget was used/i,
    );
    // The degraded read blocks nothing and rewrites nothing.
    expect(statusMessage("agent-operation-policy-unreadable")).toMatch(
      /nothing is blocked/i,
    );
    expect(statusMessage("agent-operation-policy-unreadable")).toMatch(
      /left untouched/i,
    );
  });
});
