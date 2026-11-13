import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET,
  defaultAgentRunHistoryStore,
  type AgentRunHistoryStore,
  type AgentRunHistoryEntryV1,
} from '@/lib/automation/agent/run/agentRunHistoryStore';
import { canonicalStableJson } from '@/lib/automation/core/index';
import { humanizeAgentCode } from './agentProposalHumanization';
import {
  clipboardErrorMessage,
  copyTextToClipboard,
} from '@/lib/clipboard/clipboardText';
import { downloadBlob } from '@/lib/export/encode';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import {
  TONE_HEADINGS,
  TONE_ROW_CLASSES,
  terminalStatusTone,
  type TerminalStatusTone,
} from '@/ui/automation/agentRun/run/runHistoryTone';
// IMP30 R0-P4 — one copy of the run-duration formatter, shared with the compare
// dialog. The insights panel's `formatMs` is a different formatter on purpose;
// see the note in `runDurationFormat.ts`.
import { formatDurationMs } from '@/ui/automation/agentRun/run/runDurationFormat';
// IMP30 lane E — shared LEDGER presentation: fact grids, counted disclosures,
// and the ADR 0026 repair notice, all also used by the run surface's receipt
// tail so a stored receipt and a fresh one read the same way.
import {
  LedgerDisclosure,
  LedgerFact,
  LedgerFacts,
  RepairAccountingNotice,
  UnservedClausesNotice,
} from '@/ui/automation/agentRun/run/runLedgerPresentation';
import { repairAccountingPresentationV1 } from '@/ui/automation/agentRun/repair/repairLedgerCopy';
import {
  agentOutcomeMetCountV1,
  type AgentOutcomeRecordV1,
} from '@/lib/automation/agent/review/agentOutcomeRecord';
// AX21 — the stored pre-run version offer. The header probe and the reopen
// call both live behind the existing Library APIs; nothing here writes.
import type { AgentRunRestorePointV1 } from '@/lib/automation/agent/run/agentRunRestorePoint';
import { loadProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { AgentOutcomeVerdictV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import { expectationAssertionLine } from '@/ui/automation/agentRun/workspace/OutcomeVerdictBadge';
import { AgentRunInsightsDisclosure } from './AgentRunInsightsDisclosure';
import {
  AGENT_STORED_JOURNAL_TECHNICAL_DETAILS_COPY,
  agentStoredJournalSummary,
} from './agentStoredJournalCopy';
import { AGENT_RUN_HISTORY_EMPTY_COPY } from './agentRunHistoryEmptyCopy';
import { AGENT_RUN_HISTORY_RECEIPT_COPY } from './agentRunHistoryReceiptCopy';
import { AGENT_RUN_HISTORY_REPLAY_LOADING_COPY } from './agentRunHistoryReplayCopy';
import {
  AGENT_RUN_HISTORY_COMPARE_LOADING_COPY,
  agentRunHistoryCompareCheckboxLabel,
  agentRunHistoryCompareSelectionCount,
} from './agentRunHistoryCompareCopy';
import {
  AGENT_RUN_HISTORY_GOAL_ACTION_COPY,
  AGENT_RUN_HISTORY_GOAL_COPY,
  type AgentRunHistoryGoalOutcome,
} from './agentRunHistoryGoalCopy';
import {
  AGENT_LOCAL_PLANNER_HISTORY_LABEL_COPY,
  AGENT_LOCAL_PLANNER_REFUSAL_EARLIER_EDITS_COPY,
  RECEIPT_FEEDBACK_COPY,
  localPlannerRefusalExplanation,
} from '@/ui/automation/agentRun/workspace/copy';

import { Suspense, lazy } from 'react';

/**
 * The replay dialog is only ever needed once a stored run's Replay action is
 * used, so it stays out of this panel's chunk until then — the same deferral
 * the rest of the app applies to heavy surfaces.
 */
const AgentRunReplayDialog = lazy(async () => ({
  default: (await import('./AgentRunReplayDialog')).AgentRunReplayDialog,
}));

import { compareAgentRuns } from '@/lib/automation/agent/run/agentRunComparison';

/** The compare dialog is only ever needed once Compare mode is used. */
const AgentRunCompareDialog = lazy(async () => ({
  default: (await import('./AgentRunCompareDialog')).AgentRunCompareDialog,
}));

/** Exactly two runs compare at a time; a third choice replaces the oldest. */
const MAX_COMPARE_SELECTION = 2;

const COMPARE_LEFT_TITLE = 'Earlier run';
const COMPARE_RIGHT_TITLE = 'Later run';

/**
 * The read/delete surface this panel needs. `AgentRunHistoryStore` satisfies it;
 * tests inject a deterministic fake.
 */
export type AgentRunHistoryPanelStore = Pick<
  AgentRunHistoryStore,
  'list' | 'deleteEntry' | 'clearAll'
>;

export interface AgentRunHistoryPanelProps {
  /** Defaults to the shared local IndexedDB-backed store. */
  readonly store?: AgentRunHistoryPanelStore;
  /**
   * "Use as New Goal" hands the stored, user-authored goal text back to the
   * caller and reports whether the caller drafted, queued, or refused it. The
   * callback starts no run, grants no consent, and transfers no authority.
   * When omitted, the action is not rendered.
   */
  readonly onUseAsGoal?: (
    goalText: string,
  ) => AgentRunHistoryGoalOutcome | Promise<AgentRunHistoryGoalOutcome>;
  /**
   * An optional owner retains pending goal identity across panel unmount.
   * Supply it for the panel's entire lifetime; settlement clears that
   * captured owner even after its detail is closed.
   */
  readonly goalHandoffState?: {
    readonly entryId: string | null;
    readonly setEntryId: (entryId: string | null) => void;
  };
  /** Injectable clock for relative end-time labels (defaults to `Date.now`). */
  readonly now?: () => number;
}

/**
 * Terminal-status presentation tone, re-exported so the goal composer's
 * recent-goal list shows one tone per status. Enum-driven local classification
 * only — the status code is a validated lowercase code, never model text.
 * Classification, headings and row classes are declared in
 * `agentRun/run/runHistoryTone.ts`, which renames `agentRunInsights.ts`'s
 * `agentRunTerminalTone` / `AGENT_RUN_TERMINAL_TONE_LABELS`; this file adds no
 * second mapping.
 */
export type { TerminalStatusTone };
export { terminalStatusTone, TONE_HEADINGS, TONE_ROW_CLASSES };

/** One closed copy record per destructive confirmation flow. */
const CONFIRM_COPY = Object.freeze({
  delete: Object.freeze({
    title: 'Delete Stored Run?',
    body: 'Delete this stored Agent Run? Its receipt and stored goal text are removed permanently. Applied edits in your documents are not affected. This cannot be undone.',
    cancelLabel: 'Keep Stored Run',
    confirmLabel: 'Delete Run',
    unavailable:
      'History is unavailable right now. The stored run was not deleted.',
    done: 'Deleted the stored run, including its goal text.',
  }),
  clear: Object.freeze({
    title: 'Delete All Stored Runs?',
    body: 'Delete every stored Agent Run on this device? Their receipts and stored goal text are removed permanently. Applied edits in your documents are not affected. This cannot be undone.',
    cancelLabel: 'Keep Stored Runs',
    confirmLabel: 'Delete All Runs',
    unavailable:
      'History is unavailable right now. No stored runs were deleted.',
    done: 'Deleted all stored runs, including their goal text.',
  }),
});

const MAX_GOAL_PREFIX_CHARS = 80;

function goalPrefix(goalText: string): string | null {
  const trimmed = goalText.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= MAX_GOAL_PREFIX_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_GOAL_PREFIX_CHARS - 1).trimEnd()}…`;
}

function receiptFileName(entryId: string): string {
  return `gimpshop-agent-run-receipt-${entryId.replace(/[^A-Za-z0-9._-]/g, '-')}.json`;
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
  | { readonly kind: 'loading' }
  | { readonly kind: 'unavailable' }
  | {
      readonly kind: 'ready';
      readonly entries: readonly AgentRunHistoryEntryV1[];
      readonly corruptCount: number;
    };

type PendingConfirm =
  | { readonly kind: 'delete'; readonly entry: AgentRunHistoryEntryV1 }
  | { readonly kind: 'clear' };

/**
 * IMP30 lane E — the stored outcome verdict (`agentOutcomeRecord.ts`, written
 * by IMP30 lane R0-P2) had no reader anywhere in history: a stored run could
 * say it FINISHED but never whether it ACHIEVED what it said it would.
 *
 * Wording matches the live run's `OutcomeVerdictBadge` except for its
 * "undo recommended" clause, which is advice about a change still on screen and
 * is not true of a run that ended some time ago.
 */
const OUTCOME_VERDICT_LABEL: Readonly<Record<AgentOutcomeVerdictV1, string>> =
  Object.freeze({
    pass: 'Matched expectation',
    fail: 'Did not match expectation',
    unverifiable: 'Not verifiable',
  });

const OUTCOME_VERDICT_CLASSES: Readonly<Record<AgentOutcomeVerdictV1, string>> =
  Object.freeze({
    pass: 'border-success-border bg-success-surface text-primary',
    fail: 'border-warn-border bg-warn-surface text-primary',
    unverifiable: 'border-border bg-panel text-secondary',
  });

/** Basis points, signed, with an explicit "no change" rather than a bare 0. */
function deltaBpText(deltaBp: number | null): string {
  if (deltaBp === null) return 'not measured';
  if (deltaBp === 0) return 'no change';
  return `${deltaBp > 0 ? '+' : '−'}${Math.abs(deltaBp)} bp`;
}

function observationText(
  beforeBp: number | null,
  afterBp: number | null,
): string {
  if (beforeBp === null && afterBp === null) return 'no reading';
  if (beforeBp === null) return `measured ${afterBp} bp`;
  if (afterBp === null) return `started at ${beforeBp} bp`;
  return `${beforeBp} bp → ${afterBp} bp`;
}

/**
 * The stored outcome record, in full. Every assertion is listed with the range
 * it asked for, the readings taken, the signed delta, and whether it held —
 * nothing is collapsed into the verdict, because the verdict is precisely the
 * claim a reader may want to check.
 */
function StoredOutcomeCard({
  record,
}: {
  readonly record: AgentOutcomeRecordV1;
}) {
  const counts = agentOutcomeMetCountV1(record);
  return (
    <section
      aria-label="Stored outcome check"
      className={
        'mt-2 rounded border p-3 ' + OUTCOME_VERDICT_CLASSES[record.verdict]
      }
      data-agent-outcome-verdict={record.verdict}
    >
      <p className="text-[13px] font-medium">
        {OUTCOME_VERDICT_LABEL[record.verdict]}
      </p>
      <p className="numeric mt-1 text-[11px] opacity-80">
        {counts.met} met · {counts.missed} missed · {counts.unmeasured} not
        measured
      </p>
      {record.assertions.length === 0 ? (
        <p className="mt-2 text-[12px] opacity-80">
          This run declared an outcome expectation with no assertions in it, so
          there was nothing to measure.
        </p>
      ) : (
        <ul
          aria-label="Stored outcome assertions"
          className="mt-2 space-y-2 text-[11px]"
        >
          {record.assertions.map((assertion, index) => (
            <li
              className="rounded border border-border bg-panel px-2 py-2 text-secondary"
              data-outcome-assertion={
                assertion.unverifiable
                  ? 'unmeasured'
                  : assertion.ok
                    ? 'met'
                    : 'missed'
              }
              key={`${assertion.metric}-${index}`}
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="text-[12px] font-medium text-primary">
                  {expectationAssertionLine(assertion)}
                </span>
                <span className="shrink-0 text-muted">
                  {assertion.unverifiable
                    ? 'Not measured'
                    : assertion.ok
                      ? 'Met'
                      : 'Missed'}
                </span>
              </span>
              <span className="numeric mt-1 block text-muted">
                {observationText(assertion.beforeBp, assertion.afterBp)} ·{' '}
                {deltaBpText(assertion.deltaBp)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] opacity-80">
        This check is advisory. It never kept or reverted an edit by itself.
      </p>
    </section>
  );
}

/** The fixed fallback when the Library ref no longer resolves a title. */
const PRE_RUN_VERSION_FALLBACK_TITLE = 'Pre-run version';

/** Mirrors the reopen path's own copy for a tile that no longer resolves. */
const SNAPSHOT_UNAVAILABLE_REASON =
  'This Library snapshot is unavailable on this device.';

type OfferProbe =
  | { readonly kind: 'checking' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'unavailable'; readonly reason: string };

/**
 * AX21 — the per-row "Reopen pre-run version" offer, rendered only on a
 * stored row that carries a `restorePoint`.
 *
 * The wording is deliberate and bounded: reopening a Library version is NOT a
 * same-document in-place restore. It opens a NEW document tab under remapped
 * document and layer identities, it does not change the document the operator
 * is working in, and edits made after the run started are not in it. The
 * button therefore reads "Reopen pre-run version" — never anything that
 * claims restoration in place.
 *
 * The tile is probed header-first before the button is enabled: a row whose
 * tile no longer resolves (version eviction, aggregate-cap GC, the operator's
 * own Library edits) shows the offer as unavailable WITH the reason rather
 * than hiding it — the same principle as the rewind-rehydration refusal line.
 */
function StoredRunRestorePointOffer({
  point,
}: {
  readonly point: AgentRunRestorePointV1;
}) {
  const actions = useCanvasActions();
  const projects = useLibraryStore((state) => state.projects);
  const [probe, setProbe] = useState<OfferProbe>({ kind: 'checking' });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const offerMountedRef = useRef(true);

  useEffect(() => {
    offerMountedRef.current = true;
    return () => {
      offerMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setProbe({ kind: 'checking' });
    setFeedback(null);
    void loadProjectDocumentSnapshotHeader(point.tileDocumentId)
      .then((header) => {
        if (cancelled) return;
        setProbe(
          header
            ? { kind: 'ready' }
            : { kind: 'unavailable', reason: SNAPSHOT_UNAVAILABLE_REASON },
        );
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setProbe({
          kind: 'unavailable',
          reason:
            error instanceof Error && error.message.length > 0
              ? error.message
              : SNAPSHOT_UNAVAILABLE_REASON,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [point.tileDocumentId]);

  // The title comes from the LIVE Library ref at press time (the stored
  // record deliberately carries ids only, never a second copy of user text).
  const title =
    projects
      .find((project) => project.id === point.projectId)
      ?.documents.find((ref) => ref.id === point.refId)
      ?.title.trim() || PRE_RUN_VERSION_FALLBACK_TITLE;

  const reopen = async () => {
    if (busy || probe.kind !== 'ready') return;
    if (!actions) {
      setFeedback('The WebGL editor is not ready.');
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const result = await actions.openLibrarySnapshotInTab(point.tileDocumentId, title);
      if (!offerMountedRef.current) return;
      setFeedback(
        result.opened
          ? 'Opened the pre-run version in a new document tab.'
          : result.reason,
      );
    } catch {
      if (offerMountedRef.current)
        setFeedback('The pre-run version could not be opened.');
    } finally {
      if (offerMountedRef.current) setBusy(false);
    }
  };

  return (
    <div
      className="mt-2 rounded border border-border bg-input p-3"
      data-testid="stored-run-restore-point-offer"
    >
      <p className="text-[11px] text-muted">Saved before this run</p>
      {/* Not truncated: these are the offer's honest limits, and a sentence
          clipped mid-word is a bug rather than a density win. */}
      <p className="mt-1 text-[12px] text-secondary">
        Opens the saved pre-run version as a new document tab. It does not
        change the document you are working in, and edits made after the run
        started are not in it.
      </p>
      <button
        className="focus-ring mt-2 min-h-11 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
        disabled={busy || probe.kind !== 'ready'}
        onClick={() => void reopen()}
        type="button"
      >
        {busy ? 'Opening pre-run version…' : 'Reopen pre-run version'}
      </button>
      {probe.kind === 'unavailable' ? (
        <p
          className="mt-2 text-[11px] text-secondary"
          data-testid="stored-run-restore-point-unavailable"
          role="status"
        >
          {probe.reason}
        </p>
      ) : null}
      {feedback ? (
        <p className="mt-2 text-[11px] text-secondary" role="status">
          {feedback}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Browsable local Agent Run history. Everything rendered here is either an
 * enum-driven local string, a validated status/count from the stored entry, or
 * the user's own goal text rendered as plain text. Nothing in this panel
 * starts a run, grants consent, or leaves the device; it is reachable only
 * from the existing `__AGENT_RUNS__`-gated Agent Run surfaces.
 */
export function AgentRunHistoryPanel({
  store = defaultAgentRunHistoryStore(),
  onUseAsGoal,
  goalHandoffState,
  now = Date.now,
}: AgentRunHistoryPanelProps) {
  const [view, setView] = useState<HistoryViewState>({ kind: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copyEntryId, setCopyEntryId] = useState<string | null>(null);
  const copyBusy = copyEntryId !== null;
  const [localGoalEntryId, setLocalGoalEntryId] = useState<string | null>(null);
  const goalEntryId = goalHandoffState
    ? goalHandoffState.entryId
    : localGoalEntryId;
  const setGoalEntryId = goalHandoffState?.setEntryId ?? setLocalGoalEntryId;
  const goalBusy = goalEntryId !== null;
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(
    null,
  );
  // Navigation, reload and new review gestures retire replay so a returning
  // entry needs a fresh gesture even if its lazy module is still loading.
  const [replayEntryId, setReplayEntryId] = useState<string | null>(null);
  const mountedRef = useRef(true);
  // Only the current store's latest read may replace History after a Refresh.
  const loadGenerationRef = useRef(0);
  const currentStoreRef = useRef(store);
  currentStoreRef.current = store;
  // Late clipboard and goal outcomes may describe only the detail action that
  // started them. Navigation, refresh, and newer actions invalidate them.
  const selectedIdRef = useRef<string | null>(null);
  const receiptActionGenerationRef = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  // IMP15 lane C — Compare mode. Selection lives only in this component: it is
  // never persisted, never leaves the device, and grants no authority.
  const [compareMode, setCompareMode] = useState(false);
  const [compareSelection, setCompareSelection] = useState<readonly string[]>([]);
  // Changed targets and newer review gestures retire the request; lazy
  // completion cannot open a comparison for a different pair.
  const [compareOpen, setCompareOpen] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadGenerationRef.current += 1;
      receiptActionGenerationRef.current += 1;
    };
  }, []);

  const load = useCallback(async () => {
    const generation = ++loadGenerationRef.current;
    const isCurrentLoad = () => mountedRef.current && loadGenerationRef.current === generation
      && currentStoreRef.current === store;
    receiptActionGenerationRef.current += 1;
    setReplayEntryId(null);
    setCompareOpen(false);
    setFeedback(null);
    setView({ kind: 'loading' });
    try {
      const result = await store.list();
      if (!isCurrentLoad()) return;
      if (result.status !== 'listed') {
        setView({ kind: 'unavailable' });
        return;
      }
      setCompareSelection((current) =>
        current.filter((id) => result.entries.some((entry) => entry.id === id)),
      );
      setView({
        kind: 'ready',
        entries: result.entries,
        corruptCount: result.corruptCount,
      });
    } catch {
      if (!isCurrentLoad()) return;
      setView({ kind: 'unavailable' });
    }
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
    receiptActionGenerationRef.current += 1;
    setReplayEntryId(null);
    setCompareOpen(false);
    selectedIdRef.current = entryId;
    setFeedback(null);
    setSelectedId(entryId);
    window.requestAnimationFrame(() =>
      backButtonRef.current?.focus({ preventScroll: true }),
    );
  };

  const closeDetail = () => {
    receiptActionGenerationRef.current += 1;
    setReplayEntryId(null);
    setCompareOpen(false);
    selectedIdRef.current = null;
    setFeedback(null);
    setSelectedId(null);
    focusHeading();
  };

  const copyReceipt = async (entry: AgentRunHistoryEntryV1) => {
    if (copyBusy) return;
    const generation = ++receiptActionGenerationRef.current;
    const isCurrentAction = () =>
      mountedRef.current &&
      receiptActionGenerationRef.current === generation &&
      selectedIdRef.current === entry.id;
    const json = safeCanonicalJson(entry.receipt);
    if (json === null) {
      if (isCurrentAction())
        setFeedback('This stored receipt could not be prepared for copying.');
      return;
    }
    setCopyEntryId(entry.id);
    setFeedback(null);
    try {
      await copyTextToClipboard(json);
      if (isCurrentAction()) setFeedback(RECEIPT_FEEDBACK_COPY['receipt-copied']);
    } catch (error) {
      if (isCurrentAction())
        setFeedback(
          clipboardErrorMessage(
            error,
            RECEIPT_FEEDBACK_COPY['receipt-copy-failed'],
          ),
        );
    } finally {
      if (mountedRef.current) setCopyEntryId(null);
    }
  };

  const downloadReceipt = (entry: AgentRunHistoryEntryV1) => {
    receiptActionGenerationRef.current += 1;
    const json = safeCanonicalJson(entry.receipt);
    if (json === null) {
      setFeedback('This stored receipt could not be prepared for download.');
      return;
    }
    try {
      downloadBlob(
        new Blob([json], { type: 'application/json' }),
        receiptFileName(entry.id),
      );
      setFeedback(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
    } catch {
      setFeedback(RECEIPT_FEEDBACK_COPY['receipt-download-failed']);
    }
  };

  const applyAsGoal = async (entry: AgentRunHistoryEntryV1) => {
    if (!onUseAsGoal || goalBusy) return;
    const generation = ++receiptActionGenerationRef.current;
    const isCurrentAction = () =>
      mountedRef.current &&
      receiptActionGenerationRef.current === generation &&
      selectedIdRef.current === entry.id;
    setGoalEntryId(entry.id);
    setFeedback(null);
    try {
      const outcome = await onUseAsGoal(entry.goalText);
      if (!isCurrentAction()) return;
      setFeedback(
        outcome === 'drafted' || outcome === 'queued' || outcome === 'refused'
          ? AGENT_RUN_HISTORY_GOAL_COPY[outcome]
          : AGENT_RUN_HISTORY_GOAL_COPY.unconfirmed,
      );
    } catch {
      if (isCurrentAction()) setFeedback(AGENT_RUN_HISTORY_GOAL_COPY.unconfirmed);
    } finally {
      if (goalHandoffState || mountedRef.current) setGoalEntryId(null);
    }
  };

  const openConfirm = (next: PendingConfirm) => {
    receiptActionGenerationRef.current += 1;
    setCompareOpen(false);
    setReplayEntryId(null);
    setFeedback(null);
    setPendingConfirm(next);
  };

  const openReplay = (entryId: string) => {
    receiptActionGenerationRef.current += 1;
    setCompareOpen(false);
    setFeedback(null);
    setReplayEntryId(entryId);
  };

  const confirmPending = async () => {
    if (!pendingConfirm) return;
    receiptActionGenerationRef.current += 1;
    setFeedback(null);
    const copy = CONFIRM_COPY[pendingConfirm.kind];
    const result =
      pendingConfirm.kind === 'delete'
        ? await store.deleteEntry(pendingConfirm.entry.id)
        : await store.clearAll();
    if (result.status === 'unavailable') throw new Error(copy.unavailable);
    if (!mountedRef.current) return;
    selectedIdRef.current = null;
    setSelectedId(null);
    setFeedback(copy.done);
    // The store confirmed the removal; update the already-loaded list in
    // place. A full reload stays behind the explicit Refresh/Retry actions.
    const confirmed = pendingConfirm;
    setCompareSelection((current) =>
      confirmed.kind === 'delete'
        ? current.filter((id) => id !== confirmed.entry.id)
        : [],
    );
    setView((current) =>
      current.kind === 'ready'
        ? {
            kind: 'ready',
            entries:
              confirmed.kind === 'delete'
                ? current.entries.filter(
                    (entry) => entry.id !== confirmed.entry.id,
                  )
                : [],
            corruptCount: confirmed.kind === 'delete' ? current.corruptCount : 0,
          }
        : current,
    );
    setPendingConfirm(null);
    focusHeading();
  };

  const selectedEntry =
    view.kind === 'ready' && selectedId !== null
      ? (view.entries.find((entry) => entry.id === selectedId) ?? null)
      : null;
  const selectedLocalRefusalExplanation =
    selectedEntry === null
      ? null
      : localPlannerRefusalExplanation(selectedEntry.terminalStatus);

  /** Bounded canonicalization is not free; project once per selected entry. */
  const selectedInspectionJson = useMemo(
    () =>
      (selectedEntry?.receipt.inspections ?? []).map(
        (inspection) =>
          safeCanonicalJson(inspection.metrics) ?? 'metrics unavailable',
      ),
    [selectedEntry],
  );

  // IMP15 lane C — the two chosen runs, oldest first, and their comparison.
  const compareEntries = useMemo(() => {
    if (view.kind !== 'ready') return null;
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
    receiptActionGenerationRef.current += 1;
    setFeedback(null);
    setCompareSelection([]);
    setCompareOpen(false);
    setCompareMode((current) => !current);
  };

  const toggleCompareSelection = (entryId: string) => {
    setCompareOpen(false);
    setCompareSelection((current) => {
      if (current.includes(entryId))
        return current.filter((candidate) => candidate !== entryId);
      // A third choice replaces the oldest selection rather than being refused.
      return current.length < MAX_COMPARE_SELECTION
        ? [...current, entryId]
        : [...current.slice(1), entryId];
    });
  };

  const confirmCopy = CONFIRM_COPY[pendingConfirm?.kind ?? 'delete'];
  /** One clock read per render; every relative time label shares it. */
  const renderedAt = now();

  return (
    <section
      aria-label="Agent Run History"
      className="rounded border border-border bg-panel p-4"
      data-agent-run-history
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-64">
          <h3
            className="text-[15px] font-medium text-primary focus:outline-none"
            ref={headingRef}
            tabIndex={-1}
          >
            Agent Run History
          </h3>
          <p className="mt-1 text-[11px] text-muted">
            Stored on this device only. Receipts and goal text never leave this
            browser and can be deleted at any time.
          </p>
        </div>
        <div className="flex max-w-full flex-wrap items-start gap-2">
          <button
            aria-pressed={compareMode}
            className="focus-ring min-h-11 shrink-0 rounded border border-border bg-input px-2 text-[11px] text-primary hover:bg-hover aria-pressed:bg-active"
            onClick={toggleCompareMode}
            type="button"
          >
            {compareMode ? 'Exit Compare' : 'Compare Runs'}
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
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded border border-border bg-input p-3">
          <p className="text-[12px] text-muted">
            Choose two stored runs to compare. Receipts carry no document
            identity, so this compares run shape, not the same image.
          </p>
          <button
            className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
            disabled={compareResult === null}
            onClick={() => {
              setReplayEntryId(null);
              setCompareOpen(true);
            }}
            type="button"
          >
            Compare Selected Runs
          </button>
          <span className="numeric text-[11px] text-muted" role="status">
            {agentRunHistoryCompareSelectionCount(compareSelection.length, MAX_COMPARE_SELECTION)}
          </span>
        </div>
      ) : null}

      {view.kind === 'loading' ? (
        <p className="mt-2 text-[11px] text-secondary" role="status">
          Loading stored runs…
        </p>
      ) : null}

      {view.kind === 'unavailable' ? (
        <div
          className="mt-2 rounded border border-border bg-input p-3"
          role="status"
        >
          <p className="text-[11px] text-secondary">
            History unavailable. Stored runs could not be opened on this
            device; the editor and any applied edits are unaffected.
          </p>
          <button
            className="focus-ring mt-2 min-h-11 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover"
            onClick={() => void load()}
            type="button"
          >
            Retry
          </button>
        </div>
      ) : null}

      {view.kind === 'ready' && selectedEntry === null ? (
        <>
          {view.corruptCount > 0 ? (
            <p className="mt-2 text-[11px] text-muted" role="status">
              {view.corruptCount} stored{' '}
              {view.corruptCount === 1 ? 'run' : 'runs'} could not be read and{' '}
              {view.corruptCount === 1 ? 'was' : 'were'} skipped.
            </p>
          ) : null}
          {view.entries.length === 0 ? (
            <p className="mt-2 rounded border border-dashed border-border p-3 text-[12px] text-secondary">
              {view.corruptCount > 0
                ? AGENT_RUN_HISTORY_EMPTY_COPY.unreadableOnly
                : AGENT_RUN_HISTORY_EMPTY_COPY.confirmedEmpty}
            </p>
          ) : (
            <>
              <AgentRunInsightsDisclosure entries={view.entries} />
              <ul
                aria-label="Stored Agent Runs"
                className="mt-2 space-y-2 text-[11px] text-muted"
              >
                {view.entries.map((entry, index) => {
                  const tone = terminalStatusTone(entry.terminalStatus);
                  const prefix = goalPrefix(entry.goalText);
                  const localRefusalExplanation = localPlannerRefusalExplanation(
                    entry.terminalStatus,
                  );
                  const attemptsReverted =
                    entry.receipt.counts.attemptsReverted;
                  const repairPresentation =
                    attemptsReverted > 0
                      ? repairAccountingPresentationV1({
                          attemptsReverted,
                          mutationAuthorityRefunded:
                            entry.receipt.counts.mutationAuthorityRefunded,
                          outcomeVerdict: entry.outcome?.verdict,
                          terminalStatus: entry.terminalStatus,
                        })
                      : null;
                  return (
                    <li
                      className={compareMode ? 'flex items-stretch gap-2' : undefined}
                      key={entry.id}
                    >
                      {compareMode ? (
                        <label className="flex min-h-11 shrink-0 items-center rounded border border-border bg-input px-2">
                          <input
                            aria-label={agentRunHistoryCompareCheckboxLabel(
                              index + 1,
                              view.entries.length,
                              TONE_HEADINGS[tone],
                              prefix,
                              formatRecentRelativeTime(entry.endedAt, renderedAt),
                            )}
                            checked={compareSelection.includes(entry.id)}
                            className="focus-ring h-4 w-4 accent-accent"
                            onChange={() => toggleCompareSelection(entry.id)}
                            type="checkbox"
                          />
                        </label>
                      ) : null}
                      <button
                        className={
                          'focus-ring min-h-11 min-w-0 w-full rounded border px-2 py-2 text-left ' +
                          TONE_ROW_CLASSES[tone]
                        }
                        data-run-tone={tone}
                        onClick={() => openDetail(entry.id)}
                        type="button"
                      >
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="text-[13px] font-medium text-primary">
                            {TONE_HEADINGS[tone]}
                          </span>
                          <span className="numeric shrink-0 text-[11px]">
                            {formatRecentRelativeTime(entry.endedAt, renderedAt)}
                          </span>
                        </span>
                        <span className="numeric mt-1 block text-[11px]">
                          {localRefusalExplanation === null
                            ? humanizeAgentCode(entry.terminalStatus)
                            : AGENT_LOCAL_PLANNER_HISTORY_LABEL_COPY}{' '}
                          ·{' '}
                          {entry.telemetry.provenMutations} proven{' '}
                          {entry.telemetry.provenMutations === 1
                            ? 'edit'
                            : 'edits'}
                        </span>
                        {/* Two facts a person scanning history must not have to
                            open a run to learn: whether it hit what it aimed
                            at, and whether it got there first try (ADR 0026). */}
                        {entry.outcome || repairPresentation ? (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {entry.outcome ? (
                              <span
                                className={
                                  'rounded border px-1.5 py-0.5 text-[11px] ' +
                                  OUTCOME_VERDICT_CLASSES[entry.outcome.verdict]
                                }
                                data-agent-outcome-verdict={
                                  entry.outcome.verdict
                                }
                              >
                                {OUTCOME_VERDICT_LABEL[entry.outcome.verdict]}
                              </span>
                            ) : null}
                            {repairPresentation ? (
                              <span
                                className={
                                  'numeric rounded border px-1.5 py-0.5 text-[11px] text-primary ' +
                                  (repairPresentation.state === 'attention'
                                    ? 'border-danger bg-danger-surface'
                                    : 'border-warn-border bg-warn-surface')
                                }
                                data-agent-run-repair-state={
                                  repairPresentation.state
                                }
                              >
                                {repairPresentation.badge}
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                        {prefix ? (
                          <span className="mt-1 block break-words text-[12px]">
                            {prefix}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {view.entries.length > 0 || view.corruptCount > 0 ? (
            <button
              className="focus-ring mt-3 min-h-11 rounded border border-danger px-2 text-[12px] text-primary hover:bg-hover"
              onClick={() => openConfirm({ kind: 'clear' })}
              type="button"
            >
              Clear All Stored Runs
            </button>
          ) : null}
        </>
      ) : null}

      {selectedEntry ? (
        <div className="mt-2">
          <div className="flex items-center justify-between gap-2">
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover"
              onClick={closeDetail}
              ref={backButtonRef}
              type="button"
            >
              Back to Stored Runs
            </button>
            <span className="numeric text-[11px] text-muted">
              Ended {formatRecentRelativeTime(selectedEntry.endedAt, renderedAt)}
            </span>
          </div>
          <div
            className={
              'mt-2 rounded border px-2 py-2 text-[12px] ' +
              TONE_ROW_CLASSES[terminalStatusTone(selectedEntry.terminalStatus)]
            }
            data-run-tone={terminalStatusTone(selectedEntry.terminalStatus)}
          >
            <span className="text-[13px] font-medium text-primary">
              {TONE_HEADINGS[terminalStatusTone(selectedEntry.terminalStatus)]}
            </span>
            {selectedLocalRefusalExplanation !== null &&
            selectedEntry.receipt.counts.provenMutations > 0 ? (
              <span className="mt-1 block text-[11px] text-secondary">
                {AGENT_LOCAL_PLANNER_REFUSAL_EARLIER_EDITS_COPY}
              </span>
            ) : null}
            <span className="mt-1 block">
              {selectedLocalRefusalExplanation === null
                ? humanizeAgentCode(selectedEntry.terminalStatus)
                : selectedLocalRefusalExplanation}
            </span>
          </div>
          {/* Whether it achieved what it said, then whether it got there first
              try. Both sit above the evidence, because they are the two
              questions the evidence is usually opened to answer. */}
          {selectedEntry.outcome ? (
            <StoredOutcomeCard record={selectedEntry.outcome} />
          ) : null}
          <RepairAccountingNotice
            counts={selectedEntry.receipt.counts}
            outcomeVerdict={selectedEntry.outcome?.verdict}
            terminalStatus={selectedEntry.terminalStatus}
          />
          {/* ADR 0024 amendment: a stored partitioned run states the clauses
              it did NOT serve, in the plan card's own wording. */}
          <UnservedClausesNotice
            testId="stored-run-unserved"
            unservedClauses={selectedEntry.receipt.unservedClauses}
          />
          {selectedEntry.goalText.trim().length > 0 ? (
            <div className="mt-2 rounded border border-border bg-input p-3">
              <p className="text-[11px] text-muted">
                Your goal (stored on this device only)
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-[12px] text-secondary">
                {selectedEntry.goalText}
              </p>
            </div>
          ) : null}
          {/* AX21 — rendered ONLY on a row carrying a restorePoint; a row
              without one offers nothing here. */}
          {selectedEntry.restorePoint ? (
            <StoredRunRestorePointOffer point={selectedEntry.restorePoint} />
          ) : null}
          <LedgerFacts label="Stored run measures" testId="stored-run-measures">
            <LedgerFact
              hint={`of ${selectedEntry.receipt.budget.maxTurns} allowed`}
              label="Turns"
              value={selectedEntry.receipt.counts.turns}
            />
            <LedgerFact
              hint="with revision evidence"
              label={
                selectedEntry.receipt.counts.provenMutations === 1
                  ? 'Proven edit'
                  : 'Proven edits'
              }
              value={selectedEntry.receipt.counts.provenMutations}
            />
            <LedgerFact
              hint={`of ${selectedEntry.receipt.budget.maxMutations} allowed`}
              label="Mutation authority"
              value={selectedEntry.receipt.counts.mutationAuthorityConsumed}
            />
            <LedgerFact
              hint={`of ${selectedEntry.receipt.budget.maxVisualObservations} allowed`}
              label="Visual observations"
              value={selectedEntry.receipt.counts.visualObservations}
            />
            <LedgerFact
              label="Elapsed"
              value={formatDurationMs(selectedEntry.telemetry.elapsedMs)}
            />
            <LedgerFact
              hint={
                selectedEntry.telemetry.provider.lastLatencyMs === null
                  ? undefined
                  : `last ${formatDurationMs(selectedEntry.telemetry.provider.lastLatencyMs)} · max ${formatDurationMs(selectedEntry.telemetry.provider.maxLatencyMs)}`
              }
              label="Provider requests"
              value={selectedEntry.telemetry.provider.requestCount}
            />
          </LedgerFacts>
          {selectedEntry.receipt.journal.length === 0 ? (
            <p className="mt-2 border-t border-border pt-2 text-[11px] text-muted">
              No journal entries.
            </p>
          ) : (
            <LedgerDisclosure
              count={`${selectedEntry.receipt.journal.length} ${selectedEntry.receipt.journal.length === 1 ? 'step' : 'steps'}`}
              summary="Step journal"
              testId="stored-run-journal-disclosure"
            >
              <ol
                aria-label="Stored run journal"
                className="space-y-2 text-[11px] text-muted"
              >
                {selectedEntry.receipt.journal.map((entry, index) => (
                  <li
                    className={
                      'rounded border bg-panel px-2 py-2 text-secondary ' +
                      (entry.summaryCode === 'repair-attempt-reverted'
                        ? 'border-warn-border bg-warn-surface'
                        : 'border-border')
                    }
                    data-journal-summary={entry.summaryCode}
                    key={`${entry.turn}-${entry.kind}-${index}`}
                  >
                    <span className="block font-medium text-primary">
                      Turn {entry.turn} · {agentStoredJournalSummary(entry)}
                    </span>
                    <details className="mt-1">
                      <summary className="focus-ring min-h-11 cursor-pointer content-center text-[11px] text-secondary">
                        {AGENT_STORED_JOURNAL_TECHNICAL_DETAILS_COPY}
                      </summary>
                      <span className="numeric block break-words text-[10px] leading-4 text-muted">
                        Turn {entry.turn} · {entry.kind} · {entry.tool} ·{' '}
                        {entry.outcome} · {entry.sideEffect} · revision{' '}
                        {entry.revisionBefore} → {entry.revisionAfter} ·{' '}
                        {entry.summaryCode} · error code:{' '}
                        {entry.errorCode ?? 'none'}
                      </span>
                    </details>
                  </li>
                ))}
              </ol>
            </LedgerDisclosure>
          )}
          {selectedEntry.receipt.inspections.length > 0 ? (
            <LedgerDisclosure
              count={`${selectedEntry.receipt.inspections.length} ${selectedEntry.receipt.inspections.length === 1 ? 'reading' : 'readings'}`}
              summary="Numeric inspections"
              testId="stored-run-inspections-disclosure"
            >
              <ol
                aria-label="Stored run numeric inspections"
                className="space-y-2 text-[11px] text-muted"
              >
                {selectedEntry.receipt.inspections.map((inspection, index) => (
                  <li
                    className="rounded border border-border bg-panel px-2 py-2 text-secondary"
                    key={`${inspection.documentRevision}-${index}`}
                  >
                    <span className="font-medium text-primary">
                      Revision {inspection.documentRevision}: {inspection.scope},{' '}
                      {inspection.sampleCount} samples
                    </span>
                    <code className="numeric mt-1 block break-all">
                      {selectedInspectionJson[index]}
                    </code>
                  </li>
                ))}
              </ol>
            </LedgerDisclosure>
          ) : null}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
              disabled={copyBusy}
              onClick={() => void copyReceipt(selectedEntry)}
              type="button"
            >
              {copyBusy
                ? copyEntryId === selectedEntry.id
                  ? AGENT_RUN_HISTORY_RECEIPT_COPY.copying
                  : AGENT_RUN_HISTORY_RECEIPT_COPY.copyingAnother
                : AGENT_RUN_HISTORY_RECEIPT_COPY.idle}
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover"
              onClick={() => downloadReceipt(selectedEntry)}
              type="button"
            >
              Download Run Receipt
            </button>
            {onUseAsGoal && selectedEntry.goalText.trim().length > 0 ? (
              <button
                className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                disabled={goalBusy}
                onClick={() => {
                  void applyAsGoal(selectedEntry);
                }}
                type="button"
              >
                {goalBusy
                  ? goalEntryId === selectedEntry.id
                    ? AGENT_RUN_HISTORY_GOAL_ACTION_COPY.adding
                    : AGENT_RUN_HISTORY_GOAL_ACTION_COPY.addingAnother
                  : AGENT_RUN_HISTORY_GOAL_ACTION_COPY.idle}
              </button>
            ) : null}
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] text-primary hover:bg-hover"
              onClick={() => openReplay(selectedEntry.id)}
              type="button"
            >
              Replay Stored Run
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-danger px-2 text-[12px] text-primary hover:bg-hover"
              onClick={() =>
                openConfirm({ kind: 'delete', entry: selectedEntry })
              }
              type="button"
            >
              Delete Stored Run
            </button>
          </div>
          {replayEntryId === selectedEntry.id ? (
            <Suspense fallback={<p className="mt-2 text-[11px] text-secondary" role="status">{AGENT_RUN_HISTORY_REPLAY_LOADING_COPY}</p>}>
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
        <p className="mt-2 text-[11px] text-muted" role="status">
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
        <Suspense fallback={<p className="mt-2 text-[11px] text-secondary" role="status">{AGENT_RUN_HISTORY_COMPARE_LOADING_COPY}</p>}>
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
