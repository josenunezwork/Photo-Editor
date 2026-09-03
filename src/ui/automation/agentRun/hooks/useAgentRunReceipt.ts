import { useMemo, type MutableRefObject } from 'react';

import {
  AGENT_LOCAL_PLANNER_VERSION,
  type AgentRunSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import {
  buildAgentRunReceiptV1,
  type AgentRunReceiptV1,
} from '@/lib/automation/agent/run/agentRunReceipt';
import {
  AGENT_RUN_PROFILE,
  type AgentJournalEntryV1,
  type AgentReadResultV1,
} from '@/lib/automation/agent/agentRunProtocol';
import type {
  AgentRunTelemetryLiveViewV1,
  AgentRunTelemetryRecorder,
} from '@/lib/automation/agent/run/agentRunTelemetry';
import { GEMINI_AGENT_RUN_MODEL } from '@/lib/automation/provider/providerDefaults';

import { combinedRawJournal } from '@/ui/automation/agentRun/run/runJournal';
import type { AgentRunStage } from '@/ui/automation/agentRun/workspace/types';

/**
 * The model id a receipt names, per run source. A provider run — dev companion
 * OR the ADR 0029 hosted transport — always stamps the fixed provider model,
 * because both transports refuse any envelope naming another model; a keyless
 * run names the stable local planner id. Before the hosted wiring this could
 * fold on the compile-time flag alone (a production build had no provider
 * path); a hosted production run made that fold dishonest.
 *
 * Exported for the workspace's history-persist path, which builds the same
 * receipt shape for the durable stored record.
 */
export const agentRunReceiptModelFor = (source: AgentRunSourceV1): string =>
  source === 'local-planner' ? AGENT_LOCAL_PLANNER_VERSION : GEMINI_AGENT_RUN_MODEL;

/** The workspace refs and live state the receipt view derives from. */
export interface AgentRunReceiptInputsV1 {
  readonly activeRunBudgetRef: MutableRefObject<
    typeof AGENT_RUN_OPERATIONAL_BUDGET
  >;
  readonly cumulativeRawJournalRef: MutableRefObject<
    readonly AgentJournalEntryV1[]
  >;
  readonly journalRef: MutableRefObject<readonly AgentJournalEntryV1[]>;
  readonly mutations: number;
  readonly readResultsRef: MutableRefObject<readonly AgentReadResultV1[]>;
  /** Terminal stage passthrough, `'active'`/`'paused'` while the run lives. */
  readonly receiptStage: AgentRunStage | 'active';
  readonly runIdRef: MutableRefObject<string | null>;
  readonly runSourceLive: AgentRunSourceV1;
  readonly runUnservedClauses: readonly { text: string; reason: string }[] | null;
  readonly stage: AgentRunStage;
  readonly statusCode: string;
  readonly telemetryRef: MutableRefObject<AgentRunTelemetryRecorder | null>;
  readonly terminalStage: boolean;
  readonly turns: number;
  readonly visuals: number;
}

export interface AgentRunReceiptViewV1 {
  /** Whether the budget meter has anything honest to show right now. */
  readonly budgetMeterVisible: boolean;
  /** The whole run's journal: the persisted prefix plus the live segment. */
  readonly fullRawJournal: readonly AgentJournalEntryV1[];
  readonly hasRunReceipt: boolean;
  readonly runReceipt: AgentRunReceiptV1 | null;
  readonly telemetryLive: AgentRunTelemetryLiveViewV1 | null;
}

/**
 * The run receipt and telemetry projections, extracted verbatim from
 * `AgentRunWorkspace.tsx` (IMP61D E2).
 *
 * Invariant this module owns: the receipt is **derived, never accumulated** —
 * it is rebuilt from the same immutable journal identities the workspace
 * publishes with each state update, so it can never disagree with the journal
 * it summarises, and its model line names the planner that actually ran.
 */
export function useAgentRunReceipt(
  inputs: AgentRunReceiptInputsV1,
): AgentRunReceiptViewV1 {
  const {
    activeRunBudgetRef,
    cumulativeRawJournalRef,
    journalRef,
    mutations,
    readResultsRef,
    receiptStage,
    runIdRef,
    runSourceLive,
    runUnservedClauses,
    stage,
    statusCode,
    telemetryRef,
    terminalStage,
    turns,
    visuals,
  } = inputs;
  // The journal and read-result refs are reassigned immutably, and every
  // reassignment is accompanied by a state update, so the identities read
  // here are valid memo inputs: the receipt is rebuilt only when its inputs
  // change instead of on every render (streaming re-renders ~64×/turn).
  const rawJournalPrefix = cumulativeRawJournalRef.current;
  const rawJournalSegment = journalRef.current;
  const readResults = readResultsRef.current;
  const fullRawJournal = useMemo(
    () => combinedRawJournal(rawJournalPrefix, rawJournalSegment),
    [rawJournalPrefix, rawJournalSegment],
  );
  const runReceipt = useMemo(
    () =>
      buildAgentRunReceiptV1({
        // IMP15 lane E — the receipt names the planner that actually ran:
        // the stable local id for local runs, never a Gemini model id.
        model: agentRunReceiptModelFor(runSourceLive),
        profile: AGENT_RUN_PROFILE,
        budget: activeRunBudgetRef.current,
        counts: { turns, mutations, visualObservations: visuals },
        terminal: { stage: receiptStage, status: statusCode },
        journal: fullRawJournal,
        readResults,
        // ADR 0024 amendment: a partitioned run's receipt carries the clauses
        // its plan did NOT serve, so "partially done" never reads as "done".
        ...(runUnservedClauses && runUnservedClauses.length > 0
          ? { unservedClauses: runUnservedClauses }
          : {}),
      }),
    [
      // `activeRunBudgetRef` is a stable ref; it appears here only because
      // the hook receives it as a parameter, which exhaustive-deps cannot
      // recognise as a ref (IMP61D — mechanical, identity never changes).
      activeRunBudgetRef,
      fullRawJournal,
      mutations,
      readResults,
      receiptStage,
      runSourceLive,
      runUnservedClauses,
      statusCode,
      turns,
      visuals,
    ],
  );
  const hasRunReceipt = Boolean(
    runReceipt &&
    (runReceipt.journal.length > 0 || runReceipt.inspections.length > 0),
  );
  // Live telemetry view for the budget meter and the journal latency line.
  // observeJournal has replacement semantics, so refreshing it inside this
  // memo is idempotent; the recorder lives in a ref and never re-renders by
  // itself, and the projection recomputes only when its inputs change. (The
  // recorder is created at run start; `stage` covers that transition.)
  const telemetryLive: AgentRunTelemetryLiveViewV1 | null = useMemo(() => {
    // These values deliberately invalidate the projection even when the
    // immutable journal identity holds: recorder creation, status updates,
    // and turn accounting can each change liveView() independently.
    void stage;
    void statusCode;
    void turns;
    const telemetryRecorder = telemetryRef.current;
    if (!telemetryRecorder) return null;
    telemetryRecorder.observeJournal(fullRawJournal);
    return telemetryRecorder.liveView();
    // `telemetryRef` is a stable ref, listed only because a hook parameter is
    // not statically recognisable as one (IMP61D — mechanical).
  }, [fullRawJournal, stage, statusCode, telemetryRef, turns]);
  const budgetMeterVisible =
    telemetryLive !== null && runIdRef.current !== null && !terminalStage;
  return {
    budgetMeterVisible,
    fullRawJournal,
    hasRunReceipt,
    runReceipt,
    telemetryLive,
  };
}
