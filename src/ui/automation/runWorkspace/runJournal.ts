import type { AutomationEditorStatus } from "@/lib/automation/recipe/status";
import {
  MAX_AGENT_JOURNAL_ENTRIES,
  type AgentJournalEntryV1,
} from "@/lib/automation/agent/agentRunProtocol";
import type { Document as EditorDocument } from "@/model/Document";

export function nowRunId(): string {
  const entropy =
    globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return ("agent-run-" + entropy).replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 96);
}

export function statusFenceMatches(
  before: AutomationEditorStatus,
  after: AutomationEditorStatus,
): boolean {
  return (
    before.document?.id === after.document?.id &&
    before.document?.revision === after.document?.revision
  );
}

export function appendJournal(
  journal: readonly AgentJournalEntryV1[],
  turn: number,
  actionId: string,
  kind: AgentJournalEntryV1["kind"],
  tool: string,
  outcome: AgentJournalEntryV1["outcome"],
  sideEffect: AgentJournalEntryV1["sideEffect"],
  revisionBefore: number,
  revisionAfter: number,
  summaryCode: AgentJournalEntryV1["summaryCode"],
  errorCode: AgentJournalEntryV1["errorCode"],
): readonly AgentJournalEntryV1[] {
  return [
    ...journal,
    {
      actionId,
      errorCode,
      kind,
      outcome,
      revisionAfter,
      revisionBefore,
      sideEffect,
      summaryCode,
      tool,
      turn,
    },
  ].slice(-MAX_AGENT_JOURNAL_ENTRIES);
}

/**
 * The recovery checkpoint owns only its current raw segment. Keep the
 * already-checkpointed prefix in this tab-only bounded journal so handoff
 * receipts remain complete without rehydrating durable projections.
 */
export function combinedRawJournal(
  cumulative: readonly AgentJournalEntryV1[],
  current: readonly AgentJournalEntryV1[],
): readonly AgentJournalEntryV1[] {
  return [...cumulative, ...current].slice(-MAX_AGENT_JOURNAL_ENTRIES);
}

/**
 * Returns a confirmed mutation only when it is also the latest non-skipped
 * mutation attempt. A later failed/partial mutation makes exact visual review
 * untrustworthy even if an earlier mutation had a valid receipt.
 */
export function latestConfirmedMutation(
  journal: readonly AgentJournalEntryV1[],
): AgentJournalEntryV1 | null {
  for (let index = journal.length - 1; index >= 0; index -= 1) {
    const entry = journal[index];
    if (entry.sideEffect !== "mutation" || entry.outcome === "skipped")
      continue;
    if (entry.outcome !== "ok") return null;
    if (entry.tool === "gimpshop.revert_last_agent_change") {
      const isImmutableUndo = entry.revisionAfter === entry.revisionBefore - 1;
      const isResourceRestore =
        entry.revisionAfter === entry.revisionBefore + 1;
      return isImmutableUndo || isResourceRestore ? entry : null;
    }
    return entry.revisionAfter === entry.revisionBefore + 1 ? entry : null;
  }
  return null;
}

export function documentMatchesConfirmedMutation(
  document: EditorDocument,
  mutation: AgentJournalEntryV1,
  runDocumentId: string,
): boolean {
  return (
    document.id === runDocumentId &&
    document.revision === mutation.revisionAfter
  );
}
