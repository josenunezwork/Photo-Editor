import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET,
  defaultAgentRunHistoryStore,
  type AgentRunHistoryStore,
  type AgentRunHistoryEntryV1,
} from "@/lib/automation/agent/agentRunHistoryStore";
import { canonicalStableJson } from "@/lib/automation/core/index";
import { humanizeAgentCode } from "./agentProposalHumanization";
import {
  clipboardErrorMessage,
  copyTextToClipboard,
} from "@/lib/clipboardText";
import { downloadBlob } from "@/lib/export/encode";
import { formatRecentRelativeTime } from "@/lib/library/recentAssetView";
import { ConfirmDialog } from "@/ui/primitives/ConfirmDialog";
// IMP15 lane J
import {
  AGENT_RUN_TERMINAL_TONE_LABELS,
  agentRunTerminalTone as terminalStatusTone,
  type AgentRunTerminalToneV1 as TerminalStatusTone,
} from "@/lib/automation/agent/agentRunInsights";
import { AgentRunInsightsDisclosure } from "./AgentRunInsightsDisclosure";

// IMP15 lane B
import { Suspense, lazy } from "react";

/**
 * The replay dialog is only ever needed once a stored run's Replay action is
 * used, so it stays out of this panel's chunk until then — the same deferral
 * the rest of the app applies to heavy surfaces.
 */
const AgentRunReplayDialog = lazy(async () => ({
  default: (await import("./AgentRunReplayDialog")).AgentRunReplayDialog,
}));

// IMP15 lane C — Run Compare (A/B two stored runs). `Suspense`/`lazy` are
// already imported above for lane B's replay dialog.
import { compareAgentRuns } from "@/lib/automation/agent/agentRunComparison";

/** The compare dialog is only ever needed once Compare mode is used. */
const AgentRunCompareDialog = lazy(async () => ({
  default: (await import("./AgentRunCompareDialog")).AgentRunCompareDialog,
}));

/** Exactly two runs compare at a time; a third choice replaces the oldest. */
const MAX_COMPARE_SELECTION = 2;

const COMPARE_LEFT_TITLE = "Earlier run";
const COMPARE_RIGHT_TITLE = "Later run";

/**
 * The read/delete surface this panel needs. `AgentRunHistoryStore` satisfies it;
 * tests inject a deterministic fake.
 */
export type AgentRunHistoryPanelStore = Pick<
  AgentRunHistoryStore,
  "list" | "deleteEntry" | "clearAll"
>;

export interface AgentRunHistoryPanelProps {
  /** Defaults to the shared local IndexedDB-backed store. */
  readonly store?: AgentRunHistoryPanelStore;
  /**
   * "Use as New Goal" hands the stored, user-authored goal text back to the
   * caller and does nothing else: no run starts, no consent is granted, and no
   * authority of any kind is transferred. Drafting and focus are the caller's
   * job. When omitted, the action is not rendered.
   */
  readonly onUseAsGoal?: (goalText: string) => void;
  /** Injectable clock for relative end-time labels (defaults to `Date.now`). */
  readonly now?: () => number;
}

/**
 * Terminal-status presentation tone. Enum-driven local classification only —
 * the status code is a validated lowercase code, never model text. The tones
 * and their row classes mirror the existing Agent Run receipts timeline
 * (failed → danger, rejected/stopped → yellow, everything else → neutral).
 *
 * IMP15 lane J: the classification and its headings moved to
 * `agentRunInsights.ts` so this panel and the insight aggregates share one
 * source. Only the row classes below remain panel presentation.
 */
// IMP15 lane J owns the classification itself (it moved to
// `agentRunInsights.ts` so the panel and the insight aggregates share one
// source). IMP15 lane G re-exports it here — keyword only, no second mapping —
// so the goal composer's recent-goal list shows the same tone for the same
// status.
export type { TerminalStatusTone };
export { terminalStatusTone };

export const TONE_HEADINGS: Readonly<Record<TerminalStatusTone, string>> =
  AGENT_RUN_TERMINAL_TONE_LABELS;

/** Row classes copied from the existing receipts timeline color coding. */
export const TONE_ROW_CLASSES: Readonly<Record<TerminalStatusTone, string>> =
  Object.freeze({
    completed: "border-border bg-panel text-secondary",
    stopped: "border-yellow-400/30 bg-yellow-400/10 text-yellow-100",
    attention: "border-danger/60 bg-danger/10 text-primary",
    update: "border-border bg-panel text-secondary",
  });

/** One closed copy record per destructive confirmation flow. */
const CONFIRM_COPY = Object.freeze({
  delete: Object.freeze({
    title: "Delete Stored Run?",
    body: "Delete this stored Agent Run? Its receipt and stored goal text are removed permanently. Applied edits in your documents are not affected. This cannot be undone.",
    cancelLabel: "Keep Stored Run",
    confirmLabel: "Delete Run",
    unavailable:
      "History is unavailable right now. The stored run was not deleted.",
    done: "Deleted the stored run, including its goal text.",
  }),
  clear: Object.freeze({
    title: "Delete All Stored Runs?",
    body: "Delete every stored Agent Run on this device? Their receipts and stored goal text are removed permanently. Applied edits in your documents are not affected. This cannot be undone.",
    cancelLabel: "Keep Stored Runs",
    confirmLabel: "Delete All Runs",
    unavailable:
      "History is unavailable right now. No stored runs were deleted.",
    done: "Deleted all stored runs, including their goal text.",
  }),
});

const MAX_GOAL_PREFIX_CHARS = 80;

function goalPrefix(goalText: string): string | null {
  const trimmed = goalText.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= MAX_GOAL_PREFIX_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_GOAL_PREFIX_CHARS - 1).trimEnd()}…`;
}

function formatDurationMs(ms: number): string {
  if (ms < 1_000) return `${ms} ms`;
  const totalSeconds = Math.round(ms / 1_000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60)
    return `${totalMinutes}m ${(totalSeconds % 60).toString().padStart(2, "0")}s`;
  const hours = Math.floor(totalMinutes / 60);
  return `${hours}h ${(totalMinutes % 60).toString().padStart(2, "0")}m`;
}

function receiptFileName(entryId: string): string {
  return `gimpshop-agent-run-receipt-${entryId.replace(/[^A-Za-z0-9._-]/g, "-")}.json`;
}

/**
 * The receipt is opaque stored data; canonicalization runs under the same
 * bound the history store enforces, and failures fail closed to `null`.
 */
function safeCanonicalJson(value: unknown): string | null {
  try {
    return canonicalStableJson(value, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET);
  } catch {
    return null;
  }
}

type HistoryViewState =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "ready";
      readonly entries: readonly AgentRunHistoryEntryV1[];
      readonly corruptCount: number;
    };

type PendingConfirm =
  | { readonly kind: "delete"; readonly entry: AgentRunHistoryEntryV1 }
  | { readonly kind: "clear" };

/**
 * Browsable local Agent Run history. Everything rendered here is either an
 * enum-driven local string, a validated status/count from the stored entry, or
 * the user's own goal text rendered as plain text. Nothing in this panel
 * starts a run, grants consent, or leaves the device; it is reachable only
 * from the existing `__LOCAL_AGENT_RUNS__`-gated Agent Run surfaces.
 */
export function AgentRunHistoryPanel({
  store = defaultAgentRunHistoryStore(),
  onUseAsGoal,
  now = Date.now,
}: AgentRunHistoryPanelProps) {
  const [view, setView] = useState<HistoryViewState>({ kind: "loading" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(
    null,
  );
  // IMP15 lane B — the one stored run whose replay dialog is open, if any.
  // Keying on the entry id (not a boolean) means selecting a different run
  // closes the dialog without touching the panel's existing handlers.
  const [replayEntryId, setReplayEntryId] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  // IMP15 lane C — Compare mode. Selection lives only in this component: it is
  // never persisted, never leaves the device, and grants no authority.
  const [compareMode, setCompareMode] = useState(false);
  const [compareSelection, setCompareSelection] = useState<readonly string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setView({ kind: "loading" });
    const result = await store.list();
    if (!mountedRef.current) return;
    if (result.status !== "listed") {
      setView({ kind: "unavailable" });
      return;
    }
    setView({
      kind: "ready",
      entries: result.entries,
      corruptCount: result.corruptCount,
    });
  }, [store]);

  useEffect(() => {
    void load();
  }, [load]);

  const focusHeading = () => {
    window.requestAnimationFrame(() =>
      headingRef.current?.focus({ preventScroll: true }),
    );
  };

  const openDetail = (entryId: string) => {
    setFeedback(null);
    setSelectedId(entryId);
    window.requestAnimationFrame(() =>
      backButtonRef.current?.focus({ preventScroll: true }),
    );
  };

  const closeDetail = () => {
    setSelectedId(null);
    focusHeading();
  };

  const copyReceipt = async (entry: AgentRunHistoryEntryV1) => {
    if (copyBusy) return;
    const json = safeCanonicalJson(entry.receipt);
    if (json === null) {
      setFeedback("This stored receipt could not be prepared for copying.");
      return;
    }
    setCopyBusy(true);
    setFeedback(null);
    try {
      await copyTextToClipboard(json);
      if (mountedRef.current) setFeedback("Run receipt copied locally.");
    } catch (error) {
      if (mountedRef.current)
        setFeedback(
          clipboardErrorMessage(
            error,
            "Could not copy the run receipt. You can download it instead.",
          ),
        );
    } finally {
      if (mountedRef.current) setCopyBusy(false);
    }
  };

  const downloadReceipt = (entry: AgentRunHistoryEntryV1) => {
    const json = safeCanonicalJson(entry.receipt);
    if (json === null) {
      setFeedback("This stored receipt could not be prepared for download.");
      return;
    }
    try {
      downloadBlob(
        new Blob([json], { type: "application/json" }),
        receiptFileName(entry.id),
      );
      setFeedback("Run receipt download requested. Confirm it saved.");
    } catch {
      setFeedback("Could not download the run receipt.");
    }
  };

  const useAsGoal = (entry: AgentRunHistoryEntryV1) => {
    if (!onUseAsGoal) return;
    onUseAsGoal(entry.goalText);
    setFeedback(
      "Goal text returned for a new draft. No run started and no consent was granted.",
    );
  };

  const confirmPending = async () => {
    if (!pendingConfirm) return;
    const copy = CONFIRM_COPY[pendingConfirm.kind];
    const result =
      pendingConfirm.kind === "delete"
        ? await store.deleteEntry(pendingConfirm.entry.id)
        : await store.clearAll();
    if (result.status === "unavailable") throw new Error(copy.unavailable);
    if (!mountedRef.current) return;
    setSelectedId(null);
    setFeedback(copy.done);
    // The store confirmed the removal; update the already-loaded list in
    // place. A full reload stays behind the explicit Refresh/Retry actions.
    const confirmed = pendingConfirm;
    setView((current) =>
      current.kind === "ready"
        ? {
            kind: "ready",
            entries:
              confirmed.kind === "delete"
                ? current.entries.filter(
                    (entry) => entry.id !== confirmed.entry.id,
                  )
                : [],
            corruptCount: confirmed.kind === "delete" ? current.corruptCount : 0,
          }
        : current,
    );
    setPendingConfirm(null);
    focusHeading();
  };

  const selectedEntry =
    view.kind === "ready" && selectedId !== null
      ? (view.entries.find((entry) => entry.id === selectedId) ?? null)
      : null;

  /** Bounded canonicalization is not free; project once per selected entry. */
  const selectedInspectionJson = useMemo(
    () =>
      (selectedEntry?.receipt.inspections ?? []).map(
        (inspection) =>
          safeCanonicalJson(inspection.metrics) ?? "metrics unavailable",
      ),
    [selectedEntry],
  );

  // IMP15 lane C — the two chosen runs, oldest first, and their comparison.
  const compareEntries = useMemo(() => {
    if (view.kind !== "ready") return null;
    const chosen: AgentRunHistoryEntryV1[] = [];
    for (const id of compareSelection) {
      const found = view.entries.find((candidate) => candidate.id === id);
      if (found) chosen.push(found);
    }
    if (chosen.length !== MAX_COMPARE_SELECTION) return null;
    const [first, second] = chosen as [
      AgentRunHistoryEntryV1,
      AgentRunHistoryEntryV1,
    ];
    return first.endedAt <= second.endedAt
      ? ([first, second] as const)
      : ([second, first] as const);
  }, [compareSelection, view]);

  const compareResult = useMemo(
    () =>
      compareEntries ? compareAgentRuns(compareEntries[0], compareEntries[1]) : null,
    [compareEntries],
  );

  const toggleCompareMode = () => {
    setFeedback(null);
    setCompareSelection([]);
    setCompareOpen(false);
    setCompareMode((current) => !current);
  };

  const toggleCompareSelection = (entryId: string) => {
    setCompareSelection((current) => {
      if (current.includes(entryId))
        return current.filter((candidate) => candidate !== entryId);
      // A third choice replaces the oldest selection rather than being refused.
      return current.length < MAX_COMPARE_SELECTION
        ? [...current, entryId]
        : [...current.slice(1), entryId];
    });
  };

  const confirmCopy = CONFIRM_COPY[pendingConfirm?.kind ?? "delete"];
  /** One clock read per render; every relative time label shares it. */
  const renderedAt = now();

  return (
    <section
      aria-label="Agent Run History"
      className="rounded border border-border bg-panel p-2"
      data-agent-run-history
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3
            className="text-[13px] font-medium text-primary focus:outline-none"
            ref={headingRef}
            tabIndex={-1}
          >
            Agent Run History
          </h3>
          <p className="mt-0.5 text-[11px] text-muted">
            Stored on this device only. Receipts and goal text never leave this
            browser and can be deleted at any time.
          </p>
        </div>
        <div className="flex shrink-0 items-start gap-1">
          {/* IMP15 lane C — Compare mode toggle. */}
          <button
            aria-pressed={compareMode}
            className="focus-ring min-h-11 shrink-0 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover aria-pressed:bg-active"
            onClick={toggleCompareMode}
            type="button"
          >
            {compareMode ? "Exit Compare" : "Compare Runs"}
          </button>
          <button
            className="focus-ring min-h-11 shrink-0 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover"
            onClick={() => {
              setFeedback(null);
              void load();
            }}
            type="button"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* IMP15 lane C — Compare toolbar. Opening the dialog is a read-only,
          on-device projection: no run starts and no authority changes. */}
      {compareMode ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded border border-border bg-input p-2">
          <p className="text-[10px] text-muted">
            Choose two stored runs to compare. Receipts carry no document
            identity, so this compares run shape, not the same image.
          </p>
          <button
            className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
            disabled={compareResult === null}
            onClick={() => setCompareOpen(true)}
            type="button"
          >
            Compare Selected Runs
          </button>
          <span className="text-[10px] text-muted" role="status">
            {compareSelection.length} of {MAX_COMPARE_SELECTION} selected
          </span>
        </div>
      ) : null}

      {view.kind === "loading" ? (
        <p className="mt-2 text-[11px] text-secondary" role="status">
          Loading stored runs…
        </p>
      ) : null}

      {view.kind === "unavailable" ? (
        <div
          className="mt-2 rounded border border-border bg-input p-2"
          role="status"
        >
          <p className="text-[11px] text-secondary">
            History unavailable. Stored runs could not be opened on this
            device; the editor and any applied edits are unaffected.
          </p>
          <button
            className="focus-ring mt-1 min-h-11 rounded border border-border bg-panel px-2 text-[11px] text-primary hover:bg-hover"
            onClick={() => void load()}
            type="button"
          >
            Retry
          </button>
        </div>
      ) : null}

      {view.kind === "ready" && selectedEntry === null ? (
        <>
          {view.corruptCount > 0 ? (
            <p className="mt-2 text-[10px] text-muted" role="status">
              {view.corruptCount} stored{" "}
              {view.corruptCount === 1 ? "run" : "runs"} could not be read and{" "}
              {view.corruptCount === 1 ? "was" : "were"} skipped.
            </p>
          ) : null}
          {view.entries.length === 0 ? (
            <p className="mt-2 rounded border border-dashed border-border p-2 text-[11px] text-secondary">
              No stored runs yet. Finished Agent Runs are kept here, on this
              device, for later review.
            </p>
          ) : (
            <>
              {/* IMP15 lane J */}
              <AgentRunInsightsDisclosure entries={view.entries} />
              <ul
                aria-label="Stored Agent Runs"
                className="mt-2 space-y-1 text-[10px] text-muted"
              >
                {view.entries.map((entry) => {
                  const tone = terminalStatusTone(entry.terminalStatus);
                  const prefix = goalPrefix(entry.goalText);
                  return (
                    <li
                      className={compareMode ? "flex items-stretch gap-1" : undefined}
                      key={entry.id}
                    >
                      {/* IMP15 lane C — per-row selection affordance. */}
                      {compareMode ? (
                        <label className="flex min-h-11 shrink-0 items-center rounded border border-border bg-input px-2">
                          <input
                            aria-label={`Compare the run that ended ${formatRecentRelativeTime(entry.endedAt, renderedAt)}`}
                            checked={compareSelection.includes(entry.id)}
                            className="focus-ring h-4 w-4 accent-accent"
                            onChange={() => toggleCompareSelection(entry.id)}
                            type="checkbox"
                          />
                        </label>
                      ) : null}
                      <button
                        className={
                          "focus-ring min-h-11 w-full rounded border px-2 py-1.5 text-left " +
                          TONE_ROW_CLASSES[tone]
                        }
                        data-run-tone={tone}
                        onClick={() => openDetail(entry.id)}
                        type="button"
                      >
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="font-medium text-primary">
                            {TONE_HEADINGS[tone]}
                          </span>
                          <span className="shrink-0 text-[10px]">
                            {formatRecentRelativeTime(entry.endedAt, renderedAt)}
                          </span>
                        </span>
                        <span className="mt-0.5 block">
                          {humanizeAgentCode(entry.terminalStatus)} ·{" "}
                          {entry.telemetry.provenMutations} proven{" "}
                          {entry.telemetry.provenMutations === 1
                            ? "edit"
                            : "edits"}
                        </span>
                        {prefix ? (
                          <span className="mt-0.5 block truncate">
                            {prefix}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button
                className="focus-ring mt-2 min-h-11 rounded border border-danger px-2 text-[11px] text-danger hover:bg-hover"
                onClick={() => setPendingConfirm({ kind: "clear" })}
                type="button"
              >
                Clear All Stored Runs
              </button>
            </>
          )}
        </>
      ) : null}

      {selectedEntry ? (
        <div className="mt-2">
          <div className="flex items-center justify-between gap-2">
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover"
              onClick={closeDetail}
              ref={backButtonRef}
              type="button"
            >
              Back to Stored Runs
            </button>
            <span className="text-[10px] text-muted">
              Ended {formatRecentRelativeTime(selectedEntry.endedAt, renderedAt)}
            </span>
          </div>
          <div
            className={
              "mt-2 rounded border px-2 py-1.5 text-[10px] " +
              TONE_ROW_CLASSES[terminalStatusTone(selectedEntry.terminalStatus)]
            }
            data-run-tone={terminalStatusTone(selectedEntry.terminalStatus)}
          >
            <span className="font-medium text-primary">
              {TONE_HEADINGS[terminalStatusTone(selectedEntry.terminalStatus)]}
            </span>
            <span className="mt-0.5 block">
              {humanizeAgentCode(selectedEntry.terminalStatus)}
            </span>
          </div>
          {selectedEntry.goalText.trim().length > 0 ? (
            <div className="mt-2 rounded border border-border bg-input p-2">
              <p className="text-[10px] text-muted">
                Your goal (stored on this device only)
              </p>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-[11px] text-secondary">
                {selectedEntry.goalText}
              </p>
            </div>
          ) : null}
          <p className="mt-2 text-[10px] text-secondary">
            {selectedEntry.receipt.counts.turns}/
            {selectedEntry.receipt.budget.maxTurns} turns ·{" "}
            {selectedEntry.receipt.counts.provenMutations} proven{" "}
            {selectedEntry.receipt.counts.provenMutations === 1
              ? "edit"
              : "edits"}{" "}
            · {selectedEntry.receipt.counts.mutationAuthorityConsumed}/
            {selectedEntry.receipt.budget.maxMutations} mutation authority ·{" "}
            {selectedEntry.receipt.counts.visualObservations}/
            {selectedEntry.receipt.budget.maxVisualObservations} visual
            observations
          </p>
          <p className="mt-0.5 text-[10px] text-muted">
            Elapsed {formatDurationMs(selectedEntry.telemetry.elapsedMs)} ·{" "}
            {selectedEntry.telemetry.provider.requestCount} provider{" "}
            {selectedEntry.telemetry.provider.requestCount === 1
              ? "request"
              : "requests"}
            {selectedEntry.telemetry.provider.lastLatencyMs !== null
              ? ` · last latency ${formatDurationMs(selectedEntry.telemetry.provider.lastLatencyMs)} · max latency ${formatDurationMs(selectedEntry.telemetry.provider.maxLatencyMs)}`
              : ""}
          </p>
          {selectedEntry.receipt.journal.length === 0 ? (
            <p className="mt-2 border-t border-border pt-2 text-[10px] text-muted">
              No journal entries.
            </p>
          ) : (
            <ol
              aria-label="Stored run journal"
              className="mt-2 space-y-1 border-t border-border pt-2 text-[10px] text-muted"
            >
              {selectedEntry.receipt.journal.map((entry, index) => (
                <li
                  className="rounded border border-border bg-panel px-2 py-1.5 text-secondary"
                  key={`${entry.turn}-${entry.kind}-${index}`}
                >
                  <span className="font-medium text-primary">
                    Turn {entry.turn} · {entry.kind} · {entry.tool}
                  </span>
                  <span className="mt-0.5 block">
                    {entry.outcome} · {entry.sideEffect} · revision{" "}
                    {entry.revisionBefore} → {entry.revisionAfter} ·{" "}
                    {entry.summaryCode}
                    {entry.errorCode ? ` · ${entry.errorCode}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {selectedEntry.receipt.inspections.length > 0 ? (
            <ol
              aria-label="Stored run numeric inspections"
              className="mt-2 space-y-1 border-t border-border pt-2 text-[10px] text-muted"
            >
              {selectedEntry.receipt.inspections.map((inspection, index) => (
                <li
                  className="rounded border border-border bg-panel px-2 py-1.5 text-secondary"
                  key={`${inspection.documentRevision}-${index}`}
                >
                  <span className="font-medium text-primary">
                    Revision {inspection.documentRevision}: {inspection.scope},{" "}
                    {inspection.sampleCount} samples
                  </span>
                  <code className="mt-0.5 block break-all">
                    {selectedInspectionJson[index]}
                  </code>
                </li>
              ))}
            </ol>
          ) : null}
          <div className="mt-2 grid grid-cols-2 gap-1">
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
              disabled={copyBusy}
              onClick={() => void copyReceipt(selectedEntry)}
              type="button"
            >
              {copyBusy ? "Copying Run Receipt…" : "Copy Run Receipt"}
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover"
              onClick={() => downloadReceipt(selectedEntry)}
              type="button"
            >
              Download Run Receipt
            </button>
            {onUseAsGoal && selectedEntry.goalText.trim().length > 0 ? (
              <button
                className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover"
                onClick={() => useAsGoal(selectedEntry)}
                type="button"
              >
                Use as New Goal
              </button>
            ) : null}
            {/* IMP15 lane B */}
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover"
              onClick={() => setReplayEntryId(selectedEntry.id)}
              type="button"
            >
              Replay Stored Run
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-danger px-2 text-[11px] text-danger hover:bg-hover"
              onClick={() =>
                setPendingConfirm({ kind: "delete", entry: selectedEntry })
              }
              type="button"
            >
              Delete Stored Run
            </button>
          </div>
          {/* IMP15 lane B */}
          {replayEntryId === selectedEntry.id ? (
            <Suspense fallback={null}>
              <AgentRunReplayDialog
                onOpenChange={(open) => {
                  if (!open) setReplayEntryId(null);
                }}
                open
                receipt={selectedEntry.receipt}
                telemetry={selectedEntry.telemetry}
              />
            </Suspense>
          ) : null}
        </div>
      ) : null}

      {feedback ? (
        <p className="mt-1 text-[10px] text-muted" role="status">
          {feedback}
        </p>
      ) : null}

      <ConfirmDialog
        body={confirmCopy.body}
        cancelLabel={confirmCopy.cancelLabel}
        confirmLabel={confirmCopy.confirmLabel}
        onConfirm={confirmPending}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
        open={pendingConfirm !== null}
        title={confirmCopy.title}
      />

      {/* IMP15 lane C — lazily loaded so the comparison code only arrives when
          somebody actually compares two runs. */}
      {compareOpen && compareResult ? (
        <Suspense fallback={null}>
          <AgentRunCompareDialog
            leftTitle={COMPARE_LEFT_TITLE}
            onOpenChange={(next) => setCompareOpen(next)}
            open={compareOpen}
            result={compareResult}
            rightTitle={COMPARE_RIGHT_TITLE}
          />
        </Suspense>
      ) : null}
    </section>
  );
}
