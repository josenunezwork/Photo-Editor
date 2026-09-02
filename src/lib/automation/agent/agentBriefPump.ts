/**
 * AX5 — the brief pump: promotes the inbox head into the one-slot goal-draft
 * mailbox when — and only when — the mailbox and the workspace can take it.
 *
 * ## The promotion is a draft handoff and nothing more
 * The goal-draft mailbox's contract, restated verbatim
 * (`src/lib/automation/agent/agentWorkspaceGoalDraft.ts`): Publishing a draft starts nothing.
 * No run begins, no plan is prepared, no consent is granted, and no authority
 * of any kind is transferred. The text lands in the goal composer exactly as
 * if the person had typed it, and every existing preview/consent/review step
 * still stands between the draft and any edit. Consumers must route the text
 * through the workspace's ordinary goal-edit path (the same one "Use as New
 * Goal" uses) and nothing else.
 *
 * The pump adds nothing to that: its only two effects are one mailbox publish
 * and one inbox removal. It never opens the workspace, never touches run or
 * plan state, and must never grow a fourth gate state that means "approved" —
 * "the run is over, so start the next brief" is new agent authority and is
 * not this module's, or any lane's, to grant without an ADR.
 *
 * ## Arming
 * The pump arms at the end of a successful enqueue (`queueAgentBriefV1`), so
 * it exists only once someone has actually queued something, and only inside
 * the on-demand `agent-brief` chunk. A brief queued in an earlier page
 * session therefore sits until a later enqueue arms the pump — a real gap,
 * named in the AX5 report, until a Round-2/4 surface lists the inbox.
 *
 * ## Ordering: peek, publish, only then remove
 * If the removal fails the operator sees a brief twice, which is recoverable;
 * the reverse order loses the brief on a failed publish, which is not.
 */
import {
  publishAgentWorkspaceGoalDraft,
  useAgentWorkspaceGoalDraftStore,
} from '@/lib/automation/agent/agentWorkspaceGoalDraft';
import { useAgentWorkspaceStore } from '@/lib/automation/agent/agentWorkspaceLayout';
import {
  enqueueAgentBriefV1,
  peekAgentBriefInboxHeadV1,
  removeAgentBriefV1,
  type AgentBriefInboxOptionsV1,
  type EnqueueAgentBriefInputV1,
  type EnqueueAgentBriefResultV1,
} from './agentBriefInbox';

let disposer: (() => void) | null = null;
let promoting = false;

/**
 * One promotion attempt. Returns the promoted brief id, or `null` when any
 * gate is closed, the inbox is empty, or the publish failed (in which case
 * the brief stays queued). Promotes only when ALL THREE gates are clear:
 * no pending mailbox draft, composer not occupied, no live-run guard.
 */
export function promoteNextAgentBriefV1(storage?: Storage | null): string | null {
  if (promoting) return null;
  promoting = true;
  try {
    const mailbox = useAgentWorkspaceGoalDraftStore.getState();
    if (mailbox.pending !== null) return null;
    if (mailbox.composerOccupied) return null;
    if (useAgentWorkspaceStore.getState().liveRunGuard) return null;
    const head = peekAgentBriefInboxHeadV1(storage);
    if (head === null) return null;
    // Draft handoff only — see the module contract above. If this publish
    // throws, the early return keeps the brief queued: recoverable.
    publishAgentWorkspaceGoalDraft(head.goalText);
    removeAgentBriefV1(head.id, storage);
    return head.id;
  } catch {
    return null;
  } finally {
    promoting = false;
  }
}

/**
 * Idempotent: repeated calls return the standing disposer. Subscribes to the
 * mailbox and workspace stores and attempts one immediate promotion, so a
 * brief queued while the gates happen to be clear does not wait for a store
 * change that may never come. Returns a disposer (tests use it; production
 * never calls it).
 */
export function armAgentBriefPumpV1(storage?: Storage | null): () => void {
  if (disposer) return disposer;
  const attempt = (): void => {
    promoteNextAgentBriefV1(storage);
  };
  const unsubscribeMailbox = useAgentWorkspaceGoalDraftStore.subscribe(attempt);
  const unsubscribeWorkspace = useAgentWorkspaceStore.subscribe(attempt);
  disposer = () => {
    unsubscribeMailbox();
    unsubscribeWorkspace();
    disposer = null;
  };
  attempt();
  return disposer;
}

/**
 * The one call a producer makes: enqueue the brief, and on success arm the
 * pump. Queueing starts nothing — the enqueue is a durable draft, the arm is
 * a subscription, and the only promotion path is the gated one above.
 */
export function queueAgentBriefV1(
  input: EnqueueAgentBriefInputV1,
  options: AgentBriefInboxOptionsV1 = {},
): EnqueueAgentBriefResultV1 {
  const result = enqueueAgentBriefV1(input, options);
  if (result.ok) armAgentBriefPumpV1(options.storage);
  return result;
}
