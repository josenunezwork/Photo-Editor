import { describe, expect, it } from "vitest";

import {
  agentRunContinuationOutcomeFromStatusV1,
  buildAgentRunContinuationSeedV1,
  isAgentRunContinuationEligibleV1,
  parseAgentRunContinuationSeedV1,
} from "./agentRunContinuation";

const journal = [
  { summaryCode: "observed", errorCode: null, sideEffect: "visual-observation", outcome: "ok" },
  { summaryCode: "executed", errorCode: null, sideEffect: "mutation", outcome: "ok" },
  { summaryCode: "validated", errorCode: "budget-exhausted", sideEffect: "none", outcome: "rejected" },
] as const;

describe("Agent Run continuation seed", () => {
  it.each(["budget-exhausted", "needs-user-input"])("offers a seed for %s", (outcomeCode) => {
    expect(isAgentRunContinuationEligibleV1(outcomeCode)).toBe(true);
    expect(buildAgentRunContinuationSeedV1({ goal: "Continue improving the photo.", journal, outcomeCode })).toMatchObject({ outcomeCode, mutationCount: 1 });
  });

  it.each(["completed", "no-safe-action"])("refuses %s", (outcomeCode) => {
    expect(isAgentRunContinuationEligibleV1(outcomeCode)).toBe(false);
    expect(buildAgentRunContinuationSeedV1({ goal: "Continue improving the photo.", journal, outcomeCode })).toBeNull();
  });

  it("rejects identity, narration, free text, and over-cap additions", () => {
    const valid = buildAgentRunContinuationSeedV1({ goal: "Continue improving the photo.", journal, outcomeCode: "budget-exhausted" });
    expect(valid).not.toBeNull();
    for (const forbidden of ["handle", "coordinate", "revision", "intent", "expectation"]) {
      expect(parseAgentRunContinuationSeedV1({ ...valid!, [forbidden]: forbidden === "intent" ? "Provider narration" : 1 })).toBeNull();
    }
    expect(parseAgentRunContinuationSeedV1({ ...valid!, summaryCodes: Array.from({ length: 12 }, () => ({ code: "observed", count: 1 })) })).toBeNull();
  });

  it("builds only the prior goal plus closed codes, counts, and protocol literals", () => {
    const seed = buildAgentRunContinuationSeedV1({ goal: "Continue improving the photo.", journal, outcomeCode: "budget-exhausted" });
    expect(seed).not.toBeNull();
    const allowedStrings = new Set(["agent-run-continuation-v1", "Continue improving the photo.", "budget-exhausted", "observed", "executed", "validated"]);
    const visit = (value: unknown): void => {
      if (typeof value === "string") expect(allowedStrings.has(value)).toBe(true);
      else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") Object.values(value).forEach(visit);
    };
    visit(seed);
  });

  it("maps only the terminal workspace statuses that can continue", () => {
    expect(agentRunContinuationOutcomeFromStatusV1("agent-needs-user-input")).toBe("needs-user-input");
    expect(agentRunContinuationOutcomeFromStatusV1("turn-budget-exhausted")).toBe("budget-exhausted");
    expect(agentRunContinuationOutcomeFromStatusV1("agent-completed")).toBeNull();
    expect(agentRunContinuationOutcomeFromStatusV1("agent-no-safe-action")).toBeNull();
  });
});
