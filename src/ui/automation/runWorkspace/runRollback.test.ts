import { describe, expect, it } from "vitest";

import { planAgentRunRollbackV1 } from "@/lib/automation/agent/agentRunRollback";
import type { AgentJournalEntryV1 } from "@/lib/automation/agent/agentRunProtocol";
import {
  buildRunRollbackPlanInput,
  nextRunRollbackContext,
  type RunRollbackContextView,
  type RunRollbackDocumentWitness,
  type RunRollbackWorkspaceContext,
} from "./runRollback";

function mutationEntry(
  actionId: string,
  revisionBefore: number,
  overrides: Partial<AgentJournalEntryV1> = {},
): AgentJournalEntryV1 {
  return {
    turn: 1,
    actionId,
    kind: "execution",
    tool: "gimpshop.add_adjustment",
    outcome: "ok",
    sideEffect: "mutation",
    revisionBefore,
    revisionAfter: revisionBefore + 1,
    summaryCode: "executed",
    errorCode: null,
    ...overrides,
  };
}

function witness(revision: number): RunRollbackDocumentWitness {
  return { id: "doc-1", revision };
}

function view(
  overrides: Partial<RunRollbackContextView>,
): RunRollbackContextView {
  const document = witness(6);
  return {
    journal: [mutationEntry("mutation-1", 5)],
    document,
    runDocument: document,
    epochSnapshot: { document, epoch: 7 },
    undoableCommandCount: 3,
    readGeneration: () => 11,
    ...overrides,
  };
}

describe("nextRunRollbackContext", () => {
  it("captures the fence and stack depth while witnessing the first proven commit", () => {
    const document = witness(6);
    const context = nextRunRollbackContext(
      null,
      view({ document, runDocument: document, epochSnapshot: { document, epoch: 7 } }),
    );
    expect(context).toEqual({
      runDocument: document,
      fence: { documentId: "doc-1", epoch: 7, generation: 11 },
      firstMutationActionId: "mutation-1",
      lastMutationActionId: "mutation-1",
      undoDepthAfterFirstMutation: 3,
    });
    expect(context?.runDocument).toBe(document);
    expect(Object.isFrozen(context)).toBe(true);
  });

  it("clears the context when the proven ledger is empty (a new run may begin)", () => {
    const prior = nextRunRollbackContext(null, view({}));
    expect(nextRunRollbackContext(prior, view({ journal: [] }))).toBeNull();
  });

  it("never captures without the exact live-run successor object", () => {
    const document = witness(6);
    const stranger = witness(6);
    expect(
      nextRunRollbackContext(
        null,
        view({ document, runDocument: stranger, epochSnapshot: { document, epoch: 7 } }),
      ),
    ).toBeNull();
  });

  it("never captures when the epoch tracker names a different document", () => {
    const document = witness(6);
    const stale = witness(6);
    expect(
      nextRunRollbackContext(
        null,
        view({ document, epochSnapshot: { document: stale, epoch: 7 } }),
      ),
    ).toBeNull();
  });

  it("never captures when the revision does not match the last proven commit", () => {
    const document = witness(9);
    expect(
      nextRunRollbackContext(
        null,
        view({ document, runDocument: document, epochSnapshot: { document, epoch: 7 } }),
      ),
    ).toBeNull();
  });

  it("stays unproven forever when the first commit was never witnessed", () => {
    const document = witness(7);
    expect(
      nextRunRollbackContext(
        null,
        view({
          journal: [mutationEntry("mutation-1", 5), mutationEntry("mutation-2", 6)],
          document,
          runDocument: document,
          epochSnapshot: { document, epoch: 9 },
        }),
      ),
    ).toBeNull();
  });

  it("advances the fence at each further proven commit, keeping the first depth", () => {
    const first = witness(6);
    const captured = nextRunRollbackContext(
      null,
      view({ document: first, runDocument: first, epochSnapshot: { document: first, epoch: 7 } }),
    );
    const second = witness(7);
    const advanced = nextRunRollbackContext(captured, {
      journal: [mutationEntry("mutation-1", 5), mutationEntry("mutation-2", 6)],
      document: second,
      runDocument: second,
      epochSnapshot: { document: second, epoch: 9 },
      undoableCommandCount: 4,
      readGeneration: () => 12,
    });
    expect(advanced).toEqual({
      runDocument: second,
      fence: { documentId: "doc-1", epoch: 9, generation: 12 },
      firstMutationActionId: "mutation-1",
      lastMutationActionId: "mutation-2",
      undoDepthAfterFirstMutation: 3,
    });
  });

  it("keeps the stale fence when a later commit cannot be witnessed exactly", () => {
    const first = witness(6);
    const captured = nextRunRollbackContext(
      null,
      view({ document: first, runDocument: first, epochSnapshot: { document: first, epoch: 7 } }),
    );
    const second = witness(7);
    const kept = nextRunRollbackContext(captured, {
      journal: [mutationEntry("mutation-1", 5), mutationEntry("mutation-2", 6)],
      document: second,
      runDocument: first,
      epochSnapshot: { document: second, epoch: 9 },
      undoableCommandCount: 4,
      readGeneration: () => 12,
    });
    expect(kept).toBe(captured);
  });

  it("never re-anchors to a truncated journal with a different first mutation", () => {
    const captured = nextRunRollbackContext(null, view({}));
    const document = witness(9);
    const kept = nextRunRollbackContext(captured, {
      journal: [mutationEntry("mutation-evicted", 8)],
      document,
      runDocument: document,
      epochSnapshot: { document, epoch: 12 },
      undoableCommandCount: 5,
      readGeneration: () => 20,
    });
    expect(kept).toBe(captured);
  });

  it("refreshes only the epoch for the exact same settled object, else keeps the fence", () => {
    const document = witness(6);
    const captured = nextRunRollbackContext(
      null,
      view({ document, runDocument: document, epochSnapshot: { document, epoch: 7 } }),
    );
    // A settled disposable branch republished the same object twice.
    const refreshed = nextRunRollbackContext(captured, {
      journal: [mutationEntry("mutation-1", 5)],
      document,
      runDocument: null,
      epochSnapshot: { document, epoch: 9 },
      undoableCommandCount: 3,
      readGeneration: () => 11,
    });
    expect(refreshed).toEqual({
      runDocument: document,
      fence: { documentId: "doc-1", epoch: 9, generation: 11 },
      firstMutationActionId: "mutation-1",
      lastMutationActionId: "mutation-1",
      undoDepthAfterFirstMutation: 3,
    });
    // A same-id, same-revision clone is a different object: the fence stays.
    const clone = witness(6);
    const kept = nextRunRollbackContext(refreshed, {
      journal: [mutationEntry("mutation-1", 5)],
      document: clone,
      runDocument: null,
      epochSnapshot: { document: clone, epoch: 11 },
      undoableCommandCount: 3,
      readGeneration: () => 30,
    });
    expect(kept).toBe(refreshed);
    // An unchanged epoch returns the identical context object.
    const unchanged = nextRunRollbackContext(refreshed, {
      journal: [mutationEntry("mutation-1", 5)],
      document,
      runDocument: null,
      epochSnapshot: { document, epoch: 9 },
      undoableCommandCount: 3,
      readGeneration: () => 99,
    });
    expect(unchanged).toBe(refreshed);
  });
});

describe("buildRunRollbackPlanInput", () => {
  function capturedContext(document: RunRollbackDocumentWitness): RunRollbackWorkspaceContext {
    const context = nextRunRollbackContext(
      null,
      view({ document, runDocument: document, epochSnapshot: { document, epoch: 7 } }),
    );
    if (!context) throw new Error("expected a captured context");
    return context;
  }

  it("produces an available plan for the settled, untouched terminal run", () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ["a", "b", "c"], redoStack: [] },
        journal: [mutationEntry("mutation-1", 5)],
        stage: "finished",
      }),
    );
    expect(plan).toEqual({
      status: "available",
      undoSteps: 1,
      fromRevision: 6,
      toRevision: 5,
      mutationCount: 1,
      actionIds: ["mutation-1"],
    });
  });

  it("reads a missing document as a changed identity", () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document: null,
        epochSnapshot: { document: null, epoch: 7 },
        history: { undoStack: ["a", "b", "c"], redoStack: [] },
        journal: [mutationEntry("mutation-1", 5)],
        stage: "finished",
      }),
    );
    expect(plan).toEqual({ status: "unavailable", reason: "document-identity-changed" });
  });

  it("reads a lagging epoch snapshot as one further publication", () => {
    const document = witness(6);
    const context = capturedContext(document);
    const other = witness(6);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document: other, epoch: 7 },
        history: { undoStack: ["a", "b", "c"], redoStack: [] },
        journal: [mutationEntry("mutation-1", 5)],
        stage: "finished",
      }),
    );
    expect(plan).toEqual({ status: "unavailable", reason: "document-epoch-changed" });
  });

  it("reads a same-id clone as a later generation", () => {
    const document = witness(6);
    const context = capturedContext(document);
    const clone = witness(6);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document: clone,
        epochSnapshot: { document: clone, epoch: 7 },
        history: { undoStack: ["a", "b", "c"], redoStack: [] },
        journal: [mutationEntry("mutation-1", 5)],
        stage: "finished",
      }),
    );
    expect(plan).toEqual({ status: "unavailable", reason: "document-generation-changed" });
  });

  it("counts foreign commands stacked above the run from the captured depth", () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ["a", "b", "c", "foreign"], redoStack: [] },
        journal: [mutationEntry("mutation-1", 5)],
        stage: "finished",
      }),
    );
    expect(plan).toEqual({ status: "unavailable", reason: "foreign-commands-after-run" });
  });

  it("reads a trimmed undo stack as history shallower than the run", () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ["b", "c"], redoStack: [] },
        journal: [mutationEntry("mutation-1", 5)],
        stage: "finished",
      }),
    );
    expect(plan).toEqual({ status: "unavailable", reason: "history-shallower-than-run" });
  });

  it("passes the run stage through so a live run stays unavailable", () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ["a", "b", "c"], redoStack: [] },
        journal: [mutationEntry("mutation-1", 5)],
        stage: "executing",
      }),
    );
    expect(plan).toEqual({ status: "unavailable", reason: "run-not-terminal" });
  });

  it("refuses fence-unproven when no context was ever captured", () => {
    const document = witness(6);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context: null,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ["a", "b", "c"], redoStack: [] },
        journal: [mutationEntry("mutation-1", 5)],
        stage: "finished",
      }),
    );
    expect(plan).toEqual({ status: "unavailable", reason: "run-fence-unproven" });
  });

  it("is deterministic over identical snapshots", () => {
    const document = witness(6);
    const context = capturedContext(document);
    const snapshot = () =>
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ["a", "b", "c"], redoStack: ["z"] },
        journal: [mutationEntry("mutation-1", 5)],
        stage: "stopped",
      });
    expect(snapshot()).toEqual(snapshot());
    expect(Object.isFrozen(snapshot())).toBe(true);
    expect(snapshot().history).toEqual({
      totalDepth: 4,
      undoableCommandCount: 3,
      commandsAboveFirstRunMutation: 0,
    });
  });
});
