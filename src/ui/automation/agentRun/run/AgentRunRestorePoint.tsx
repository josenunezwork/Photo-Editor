import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';

import {
  AGENT_RUN_RESTORE_POINT_REFUSAL_COPY,
  type AgentRunRestorePointRefusalV1,
  type AgentRunRestorePointV1,
} from '@/lib/automation/agent/run/agentRunRestorePoint';
import {
  defaultAgentRunHistoryStore,
  type AgentRunHistoryStore,
} from '@/lib/automation/agent/run/agentRunHistoryStore';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

import type { AgentRunWorkspaceHistoryStore } from '@/ui/automation/agentRun/AgentRunWorkspace';
import { mintAgentRunRestorePointV1 } from './agentRunRestorePointMint';
import { AGENT_RUN_RESTORE_POINT_SAVED_COPY } from '@/ui/automation/agentRun/workspace/copy';
import type { AgentRunStage } from '@/ui/automation/agentRun/workspace/types';

/*
 * AX21 — the run-time restore-point trigger and its status notice.
 *
 * Fires ONCE per run id, on the first render in which `stage` is
 * `'requesting'` and the run id differs from the last id it minted for. That
 * is the observable form of "the operator consented and the run is now
 * going": after the press, before any proposal exists, therefore before any
 * accepted edit can have altered the document. Continuations reuse the run id
 * and are skipped; they must not burn a second version slot.
 *
 * The mint is asynchronous BY DESIGN and the run never waits on it: a slow
 * readback cannot delay dispatch, and every refusal degrades to exactly
 * today's behaviour with a persistent visible notice. The capture itself is
 * fenced on the exact document object and revision, so a document that moves
 * mid-capture throws (→ a visible refusal) rather than storing mislabelled
 * bytes.
 *
 * The durable half: the run-history row is appended by the workspace at the
 * run's first terminal stage, AFTER the mint, so on `finished`/`stopped` this
 * component repairs the freshly appended row with the held point via the
 * store's narrow `setRestorePoint` write, retrying briefly while the append
 * settles. A store injected without `setRestorePoint` simply never gains the
 * durable offer — the in-session notice still stands, and the minted version
 * remains an ordinary saved version in the Library either way.
 *
 * Until the workspace lane passes `stage`/`runIdRef`/`capture` at the
 * `<AgentRunHistoryRegion>` mount (the AX19 handoff), every prop is undefined
 * and this component renders nothing and mints nothing.
 *
 * CR4-restore (north-star § 11.25) adds ONE branch in front of the mint: a run
 * whose Instant admission already saved this document's pre-run version adopts
 * that version instead of writing a second one. Everything else — the once-per-
 * run-id rule, the refusal copy, the durable repair, the non-blocking shape —
 * is unchanged, and a run with no such proof takes exactly the path it always
 * took.
 */

const PERSIST_MAX_ATTEMPTS = 5;
const PERSIST_RETRY_DELAY_MS = 400;

type RestorePointHistoryStore = AgentRunWorkspaceHistoryStore &
  Partial<Pick<AgentRunHistoryStore, 'setRestorePoint'>>;

type RestorePointNotice =
  | { readonly kind: 'minted' }
  | { readonly kind: 'refused'; readonly reason: AgentRunRestorePointRefusalV1 };

/**
 * Whether an admitted window's restore point still describes the ref the LIVE
 * document is tracked by.
 *
 * The caller answers "this proof belongs to this run id"; only this trigger can
 * answer "…and to the document about to be edited", because the linkage is the
 * same in-memory map the mint itself resolves. If they disagree — a different
 * document is live, or it is tracked nowhere — the proof is not this run's
 * restore point and the ordinary mint decides, refusal included.
 */
function admittedPointTracksLiveDocument(point: AgentRunRestorePointV1): boolean {
  const document = useEditorStore.getState().document;
  if (!document) return false;
  const link = getProjectDocumentLink(document.id);
  if (!link) return false;
  return link.projectId === point.projectId && link.refId === point.refId;
}

export interface AgentRunRestorePointProps {
  readonly stage?: AgentRunStage;
  readonly runIdRef?: MutableRefObject<string | null>;
  readonly capture?: CanvasActions['captureLibrarySnapshot'];
  readonly historyStore?: RestorePointHistoryStore;
  readonly now?: () => number;
  /** Test seam; production uses the real mint. */
  readonly mint?: typeof mintAgentRunRestorePointV1;
  /**
   * CR4-restore § 11.25 — the version this run's own Instant admission already
   * minted, or `null`.
   *
   * ADR 0070 decision 3 says an admitted window saves EXACTLY ONE editable
   * Library version, and § 3.3's awaited coordinator saves it before the first
   * unreviewed edit. Absent this prop the trigger then wrote a SECOND one for
   * the same run, spending two of the five capacity slots per Instant run.
   *
   * The workspace owns the run-id half of the claim (a proof is handed to the
   * first run that asks for it and to no other); this component owns the
   * document half. Every non-Instant run leaves this undefined.
   */
  readonly readAdmittedRestorePoint?: (runId: string) => AgentRunRestorePointV1 | null;
}

export function AgentRunRestorePoint({
  stage,
  runIdRef,
  capture,
  historyStore,
  now = Date.now,
  mint = mintAgentRunRestorePointV1,
  readAdmittedRestorePoint,
}: AgentRunRestorePointProps) {
  const [notice, setNotice] = useState<RestorePointNotice | null>(null);
  const lastMintRunIdRef = useRef<string | null>(null);
  const heldRef = useRef<{ runId: string; point: AgentRunRestorePointV1; persisted: boolean } | null>(
    null,
  );
  const terminalRunIdRef = useRef<string | null>(null);
  const persistTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
    };
  }, []);

  const persistHeldPoint = useCallback(
    (attempt: number) => {
      const held = heldRef.current;
      if (!held || held.persisted || terminalRunIdRef.current !== held.runId) return;
      const store = historyStore ?? defaultAgentRunHistoryStore();
      const setRestorePoint = store.setRestorePoint?.bind(store);
      if (!setRestorePoint) return;
      void setRestorePoint(held.runId, held.point)
        .then((result) => {
          if (!mountedRef.current || heldRef.current !== held) return;
          if (result.status === 'updated') {
            held.persisted = true;
            return;
          }
          // `missing` means the workspace's own append has not settled yet;
          // give it a moment and repair again. Anything else is final — the
          // Library version still exists, only the per-row offer is lost.
          if (result.status === 'missing' && attempt < PERSIST_MAX_ATTEMPTS) {
            persistTimerRef.current = window.setTimeout(
              () => persistHeldPoint(attempt + 1),
              PERSIST_RETRY_DELAY_MS,
            );
          }
        })
        .catch(() => undefined);
    },
    [historyStore],
  );

  useEffect(() => {
    if (stage === undefined) return;
    if (stage === 'idle') {
      // Pre-run state: nothing to report yet (and a cleared run's notice
      // must not describe the next one).
      if (notice !== null) setNotice(null);
      return;
    }
    if (stage === 'requesting') {
      const runId = runIdRef?.current ?? null;
      if (!runId || runId === lastMintRunIdRef.current) return;
      lastMintRunIdRef.current = runId;
      setNotice(null);
      /*
       * CR4-restore (north-star § 11.25) — ADR 0070 decision 3's "exactly one
       * editable Library version" per run, made true.
       *
       * An Instant run's awaited admission has already saved this document's
       * pre-run version by the time this branch runs, so the version this run
       * is protected by EXISTS; minting a second one protected nothing extra
       * and cost a second of the five capacity slots, bringing the admission's
       * own `version-slots-full` refusal twice as close.
       *
       * Adoption is not a weaker mint. The adopted point is the one the
       * coordinator's capacity-safe write returned, it is recorded on this
       * run's history row by exactly the code below, and it is claimed for one
       * run id and proved against the live document's ref. When either half is
       * absent — every non-Instant run, where the prop itself is undefined —
       * control reaches the mint on the path it always took.
       */
      const admitted = readAdmittedRestorePoint?.(runId) ?? null;
      if (admitted && admittedPointTracksLiveDocument(admitted)) {
        heldRef.current = { runId, point: admitted, persisted: false };
        setNotice({ kind: 'minted' });
        // Same late-terminal repair the mint branch does: a run that ended
        // while this render was pending still owns the row.
        if (terminalRunIdRef.current === runId) persistHeldPoint(1);
        return;
      }
      void (async () => {
        const document = useEditorStore.getState().document;
        const result = !document
          ? ({ status: 'refused', reason: 'document-not-in-library' } as const)
          : !capture
            ? ({ status: 'refused', reason: 'capture-failed' } as const)
            : await mint({
                document,
                findLink: getProjectDocumentLink,
                readProjects: () => useLibraryStore.getState().projects,
                assessCapacity: assessProjectSnapshotCapacity,
                capture,
                pushVersion: useLibraryStore.getState().pushDocumentVersion,
                now,
              });
        if (!mountedRef.current || lastMintRunIdRef.current !== runId) return;
        if (result.status === 'minted') {
          heldRef.current = { runId, point: result.point, persisted: false };
          setNotice({ kind: 'minted' });
          // The run may already have ended while the capture was in flight;
          // the held point still belongs on that run's row.
          if (terminalRunIdRef.current === runId) persistHeldPoint(1);
        } else {
          setNotice({ kind: 'refused', reason: result.reason });
        }
      })();
      return;
    }
    if (stage === 'finished' || stage === 'stopped') {
      terminalRunIdRef.current = lastMintRunIdRef.current;
      persistHeldPoint(1);
    }
  }, [
    stage,
    runIdRef,
    capture,
    mint,
    now,
    notice,
    persistHeldPoint,
    readAdmittedRestorePoint,
  ]);

  if (!notice) return null;
  return (
    <p
      className={
        'mb-2 rounded border px-3 py-2 text-[12px] text-primary ' +
        (notice.kind === 'minted'
          ? 'border-success-border bg-success-surface'
          : 'border-warn-border bg-warn-surface')
      }
      data-testid="agent-run-restore-point-notice"
      role="status"
    >
      {notice.kind === 'minted'
        ? AGENT_RUN_RESTORE_POINT_SAVED_COPY
        : 'This run is not snapshot-protected — ' +
          AGENT_RUN_RESTORE_POINT_REFUSAL_COPY[notice.reason]}
    </p>
  );
}
