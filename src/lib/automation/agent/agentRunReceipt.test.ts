import { describe, expect, it } from "vitest";

import {
  AGENT_RUN_RECEIPT_FILENAME,
  agentRunReceiptJsonV1,
  agentRunReceiptMarkdownV1,
  buildAgentRunReceiptV1,
} from "./agentRunReceipt";

const digest = "a".repeat(64);
const input = () => ({
  model: "gemini-3.6-flash",
  profile: "agentic-reasoning-v1",
  budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
  counts: { turns: 1, mutations: 1, visualObservations: 2 },
  terminal: { stage: "paused", status: "visual-check-required" },
  journal: [
    {
      turn: 1,
      actionId: "inspection-action-id",
      kind: "execution",
      tool: "gimpshop.inspect_image",
      outcome: "ok",
      sideEffect: "none",
      revisionBefore: 3,
      revisionAfter: 3,
      summaryCode: "executed",
      errorCode: null,
    },
    {
      turn: 1,
      actionId: "local-action-id",
      kind: "execution",
      tool: "gimpshop.add_adjustment",
      outcome: "ok",
      sideEffect: "mutation",
      revisionBefore: 3,
      revisionAfter: 4,
      summaryCode: "executed",
      errorCode: null,
    },
  ],
  readResults: [
    {
      actionId: "inspection-action-id",
      observationDigest: digest,
      documentRevision: 3,
      result: {
        version: "agent-image-inspection-v1",
        scope: "document",
        sampleCount: 12,
        metrics: { contrast: { p01ToP99: 5000 } },
        digest,
      },
    },
  ],
});

describe("Agent Run receipt V1", () => {
  it("accepts a persisted pre-ADR 0025 three-key budget without changing the receipt grammar", () => {
    const receipt = buildAgentRunReceiptV1(input());
    expect(receipt?.budget).toEqual({
      maxTurns: 8,
      maxMutations: 4,
      maxVisualObservations: 5,
    });
  });

  it("exports only the bounded identity-free journal and numeric inspection projection", () => {
    const receipt = buildAgentRunReceiptV1(input());
    expect(receipt).not.toBeNull();
    const text = agentRunReceiptJsonV1(receipt!);
    expect(text).toContain("gimpshop.add_adjustment");
    expect(text).toContain('"p01ToP99":5000');
    expect(text).toContain('"provenMutations":1');
    expect(text).toContain('"mutationAuthorityConsumed":1');
    for (const forbidden of [
      "local-action-id",
      "inspection-action-id",
      digest,
      "goal",
      "preview",
      "path",
      "provider",
      "thought",
    ])
      expect(text).not.toContain(forbidden);
    expect(AGENT_RUN_RECEIPT_FILENAME).toBe("gimpshop-agent-run-receipt.json");
  });

  it("keeps the receipt byte shape independent of preview-consent tempo", () => {
    // A plan-scoped auto-consent reaches the same observation/journal path as a
    // clicked generation consent. Consent scope is intentionally absent from
    // the receipt grammar, so both produce the same redacted artifact.
    const clicked = buildAgentRunReceiptV1(input());
    const autoConsentedObservation = buildAgentRunReceiptV1(input());
    expect(clicked).not.toBeNull();
    expect(autoConsentedObservation).not.toBeNull();
    expect(agentRunReceiptJsonV1(autoConsentedObservation!)).toBe(
      agentRunReceiptJsonV1(clicked!),
    );
  });

  it("persists only the exact inert turn-zero marker for an approved plan segment", () => {
    const base = input();
    const marker = {
      turn: 0,
      actionId: "approved-plan",
      kind: "proposal",
      tool: "none",
      outcome: "ok",
      sideEffect: "none",
      revisionBefore: 3,
      revisionAfter: 3,
      summaryCode: "proposed",
      errorCode: null,
    } as const;
    const receiptInput = {
      ...base,
      journal: [marker, ...base.journal],
    };
    const receipt = buildAgentRunReceiptV1(receiptInput);
    expect(receipt?.journal[0]).toEqual({
      turn: 0,
      kind: "proposal",
      tool: "none",
      outcome: "ok",
      sideEffect: "none",
      revisionBefore: 3,
      revisionAfter: 3,
      summaryCode: "proposed",
      errorCode: null,
    });

    for (const invalid of [
      { ...marker, kind: "execution" },
      { ...marker, tool: "gimpshop.get_status" },
      { ...marker, outcome: "skipped" },
      { ...marker, sideEffect: "visual-observation" },
      { ...marker, revisionAfter: 4 },
      { ...marker, summaryCode: "executed" },
      { ...marker, errorCode: "validation-failed" },
    ]) {
      expect(
        buildAgentRunReceiptV1({
          ...receiptInput,
          journal: [invalid, ...base.journal],
        }),
      ).toBeNull();
    }
  });

  it("can never carry ADR 0009 intent, expectation, or operator-feedback text at any level", () => {
    const base = input();
    // Top-level smuggling: the closed exact-key grammar rejects the receipt.
    expect(buildAgentRunReceiptV1({ ...base, intent: "Agent says: trimming highlights" })).toBeNull();
    expect(buildAgentRunReceiptV1({ ...base, expectation: '{"revisionDelta":1}' })).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...base,
        operatorFeedback: { consentAcknowledged: true, text: "steer toward the sky" },
      }),
    ).toBeNull();
    // Nested smuggling in every sub-grammar is likewise closed.
    expect(
      buildAgentRunReceiptV1({
        ...base,
        journal: [{ ...base.journal[0], intent: "smuggled narration" }, base.journal[1]],
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...base,
        counts: { ...base.counts, expectation: '{"p50":12}' },
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...base,
        terminal: { ...base.terminal, operatorFeedback: "smuggled feedback" },
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...base,
        readResults: [{ ...base.readResults[0], intent: "smuggled narration" }],
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...base,
        readResults: [
          { ...base.readResults[0], result: { ...base.readResults[0].result, expectation: "x" } },
        ],
      }),
    ).toBeNull();
    // A valid receipt built beside narration-bearing turn state exports none
    // of that text — not even the field names exist in the closed projection.
    const receipt = buildAgentRunReceiptV1(input());
    expect(receipt).not.toBeNull();
    const json = agentRunReceiptJsonV1(receipt!);
    const markdown = agentRunReceiptMarkdownV1(receipt!);
    for (const forbidden of [
      "intent",
      "expectation",
      "operatorFeedback",
      "Agent says",
      "steer toward the sky",
      "smuggled",
    ]) {
      expect(json).not.toContain(forbidden);
      expect(markdown).not.toContain(forbidden);
    }
  });

  it("rejects getters, thenables, extras, and unbounded input", () => {
    const getter = input();
    Object.defineProperty(getter, "model", {
      enumerable: true,
      get: () => "gemini-3.6-flash",
    });
    expect(buildAgentRunReceiptV1(getter)).toBeNull();
    expect(buildAgentRunReceiptV1({ ...input(), extra: "no" })).toBeNull();
    expect(buildAgentRunReceiptV1(Promise.resolve(input()))).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        journal: Array.from({ length: 25 }, () => input().journal[1]),
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        journal: [{ ...input().journal[1], tool: "path/to/private-file" }],
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        journal: [{ ...input().journal[1], kind: "provider-prose" }],
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        counts: { turns: 0, mutations: 0, visualObservations: 0 },
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        journal: [{ ...input().journal[1], revisionAfter: 9 }],
      }),
    ).toBeNull();
    const second = {
      ...input().journal[1],
      turn: 2,
      actionId: "second-action",
      revisionBefore: 4,
      revisionAfter: 5,
    };
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        counts: { turns: 2, mutations: 2, visualObservations: 2 },
        journal: [second, input().journal[1]],
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        counts: { turns: 2, mutations: 2, visualObservations: 2 },
        journal: [
          input().journal[1],
          { ...second, actionId: input().journal[1].actionId },
        ],
      }),
    ).toBeNull();
  });

  it("is immutable and formats deterministically as JSON and privacy-safe Markdown", () => {
    const receipt = buildAgentRunReceiptV1(input())!;
    expect(Object.isFrozen(receipt)).toBe(true);
    expect(Object.isFrozen(receipt.journal)).toBe(true);
    expect(agentRunReceiptJsonV1(receipt)).toBe(agentRunReceiptJsonV1(receipt));
    const markdown = agentRunReceiptMarkdownV1(receipt);
    expect(markdown).toContain("## Journal");
    expect(markdown).toContain("Run state");
    expect(markdown).not.toContain("local-action-id");
    expect(markdown).not.toContain(digest);
  });
  it("labels an in-flight handoff as active rather than terminal or paused", () => {
    const receipt = buildAgentRunReceiptV1({
      ...input(),
      terminal: { stage: "active", status: "provider-turn-requested" },
    });
    expect(receipt?.terminal).toEqual({
      stage: "active",
      status: "provider-turn-requested",
    });
    expect(agentRunReceiptMarkdownV1(receipt!)).toContain(
      "`active` / `provider-turn-requested`",
    );
  });

  it("records a proven native revert as one successful mutation with a backward revision", () => {
    const revert = {
      ...input().journal[1],
      tool: "gimpshop.revert_last_agent_change",
      revisionBefore: 4,
      revisionAfter: 3,
    };
    const receipt = buildAgentRunReceiptV1({
      ...input(),
      journal: [revert],
      readResults: [],
    });
    expect(receipt?.counts.provenMutations).toBe(1);
    expect(receipt?.journal[0]).toMatchObject({
      tool: "gimpshop.revert_last_agent_change",
      revisionBefore: 4,
      revisionAfter: 3,
    });
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        journal: [{ ...revert, revisionAfter: 6 }],
        readResults: [],
      }),
    ).toBeNull();
    const resourceRestore = { ...revert, revisionAfter: 5 };
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        journal: [resourceRestore],
        readResults: [],
      }),
    ).not.toBeNull();
  });

  it("rejects successful journal entries that contradict closed tool semantics", () => {
    const mutation = input().journal[1];
    const cases = [
      {
        label: "get_status-as-mutation",
        entry: {
          ...mutation,
          tool: "gimpshop.get_status",
          revisionAfter: 4,
        },
      },
      {
        label: "mutation-as-read",
        entry: {
          ...mutation,
          sideEffect: "none",
          revisionAfter: 3,
        },
      },
      {
        label: "none-as-mutation",
        entry: { ...mutation, tool: "none" },
      },
      {
        label: "ok-with-error",
        entry: { ...mutation, errorCode: "execution-failed" },
      },
    ];
    for (const { entry, label } of cases)
      expect(buildAgentRunReceiptV1({ ...input(), journal: [entry] }), label)
        .toBeNull();
  });

  it("admits only successful read and visual receipt shapes used by the local journal", () => {
    const statusRead = {
      ...input().journal[1],
      tool: "gimpshop.get_status",
      sideEffect: "none",
      revisionAfter: 3,
    };
    const visual = {
      ...input().journal[1],
      kind: "validation",
      tool: "none",
      sideEffect: "visual-observation",
      revisionAfter: 3,
      summaryCode: "review-required",
    };
    expect(
      buildAgentRunReceiptV1({ ...input(), journal: [statusRead], readResults: [] }),
    ).not.toBeNull();
    expect(
      buildAgentRunReceiptV1({ ...input(), journal: [visual], readResults: [] }),
    ).not.toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        journal: [{ ...statusRead, summaryCode: "validated" }],
      }),
    ).toBeNull();
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        journal: [{ ...visual, kind: "execution" }],
      }),
    ).toBeNull();
  });

  it("requires every numeric inspection to be a unique, matching local execution", () => {
    const valid = input();
    const inspection = valid.journal[0];
    const cases = [
      { label: "orphan", value: { ...valid, readResults: [{ ...valid.readResults[0], actionId: "missing-action" }] } },
      { label: "wrong-tool", value: { ...valid, journal: [{ ...inspection, tool: "gimpshop.get_status" }, valid.journal[1]] } },
      { label: "wrong-revision", value: { ...valid, journal: [{ ...inspection, revisionAfter: 4 }, valid.journal[1]] } },
      { label: "failed-execution", value: { ...valid, journal: [{ ...inspection, outcome: "failed", errorCode: "execution-failed" }, valid.journal[1]] } },
      { label: "duplicate-read", value: { ...valid, readResults: [valid.readResults[0], valid.readResults[0]] } },
      { label: "bad-action-id", value: { ...valid, readResults: [{ ...valid.readResults[0], actionId: "not an id" }] } },
      { label: "bad-observation-digest", value: { ...valid, readResults: [{ ...valid.readResults[0], observationDigest: "not-a-digest" }] } },
      { label: "bad-result-digest", value: { ...valid, readResults: [{ ...valid.readResults[0], result: { ...valid.readResults[0].result, digest: "x" } }] } },
    ];
    for (const { label, value } of cases)
      expect(buildAgentRunReceiptV1(value), label).toBeNull();
  });

  it("keeps inspection evidence private while proving an unbroken mutation chronology", () => {
    const valid = input();
    const ordinaryRevert = { ...valid.journal[1], turn: 2, actionId: "ordinary-revert", tool: "gimpshop.revert_last_agent_change", revisionBefore: 4, revisionAfter: 3 };
    const resourceRestore = { ...ordinaryRevert, turn: 3, actionId: "resource-restore", revisionBefore: 3, revisionAfter: 4 };
    const failedRead = { ...valid.journal[0], turn: 2, actionId: "failed-status-read", tool: "gimpshop.get_status", outcome: "failed", errorCode: "execution-failed" };
    const visualReview = { ...valid.journal[0], turn: 3, actionId: "visual-review", kind: "validation", tool: "none", sideEffect: "visual-observation", revisionBefore: 4, revisionAfter: 4, summaryCode: "review-required" };
    const receipt = buildAgentRunReceiptV1({
      ...valid,
      counts: { turns: 3, mutations: 3, visualObservations: 3 },
      journal: [valid.journal[0], valid.journal[1], ordinaryRevert, failedRead, resourceRestore, visualReview],
    });
    expect(receipt?.counts.provenMutations).toBe(3);
    expect(agentRunReceiptJsonV1(receipt!)).not.toContain("inspection-action-id");
    expect(
      buildAgentRunReceiptV1({
        ...valid,
        counts: { turns: 2, mutations: 2, visualObservations: 2 },
        journal: [valid.journal[0], valid.journal[1], { ...valid.journal[1], turn: 2, actionId: "disjoint-edit", revisionBefore: 9, revisionAfter: 10 }],
      }),
    ).toBeNull();
  });

  it("fails closed when nested reflective values are revoked", () => {
    const journal = Proxy.revocable(input().journal, {});
    journal.revoke();
    expect(() => buildAgentRunReceiptV1({ ...input(), journal: journal.proxy })).not.toThrow();
    expect(buildAgentRunReceiptV1({ ...input(), journal: journal.proxy })).toBeNull();
    const read = Proxy.revocable(input().readResults[0], {});
    read.revoke();
    expect(() => buildAgentRunReceiptV1({ ...input(), readResults: [read.proxy] })).not.toThrow();
    expect(buildAgentRunReceiptV1({ ...input(), readResults: [read.proxy] })).toBeNull();
  });

  it("rejects terminal statuses that claim an impossible receipt stage", () => {
    expect(buildAgentRunReceiptV1({ ...input(), terminal: { stage: "finished", status: "provider-turn-requested" } })).toBeNull();
    expect(buildAgentRunReceiptV1({ ...input(), terminal: { stage: "active", status: "run-stopped" } })).toBeNull();
    expect(buildAgentRunReceiptV1({ ...input(), terminal: { stage: "active", status: "agent-completed" } })).toBeNull();
    expect(buildAgentRunReceiptV1({ ...input(), terminal: { stage: "paused", status: "result-undone" } })).toBeNull();
    expect(buildAgentRunReceiptV1({ ...input(), terminal: { stage: "stopped", status: "result-undone" } })).not.toBeNull();
  });

  it("preserves stopped agent failure handoffs without broad terminal inference", () => {
    expect(
      buildAgentRunReceiptV1({
        ...input(),
        terminal: { stage: "stopped", status: "agent-observation-failed" },
      }),
    ).not.toBeNull();
  });
});
