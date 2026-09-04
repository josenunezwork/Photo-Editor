import { useEffect, useMemo } from 'react';

import type {
  AgentCanvasReplyFrameDescriptor,
  AgentCanvasReplyFrameGroup,
} from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';
import { installAgentInstantHistorySurfaceV1 } from '@/automationRuntime/agentInstantSurfacePort';

/**
 * CR4 § 3.8 — the run-history filmstrip, as a FRAME GROUP inside CR1's one
 * on-canvas chip host.
 *
 * This is not a chip. It renders no trigger, no listbox, no accessible name,
 * and no DOM of its own: it projects the native History rows this Instant
 * window witnessed into CR1's `AgentCanvasReplyFrameGroup` shape and hands
 * that up. The host owns the button, the listbox, the option semantics, and
 * the keyboard contract; a second chip would be a second consent surface, and
 * this program adds none.
 *
 * It also owns no image cache. Thumbnails are the ones native History already
 * captured and bounded (112 px, 32 MiB); a missing one says so rather than
 * substituting a neighbouring frame, and no frame here is ever rewind proof.
 * Exact rewind is proven separately from command objects, commit witnesses,
 * revisions and action ids (`agentRunLiveRewind.ts`).
 *
 * ## Selection is not execution (AX33, § 4.12)
 * Every interaction this group exposes — hover, focus, arrow keys, drag,
 * tap, and the host's own `onCommit` — **previews or selects a rewind
 * target and stops there**. That matters especially inside a shared host
 * whose other callers legitimately do commit on selection: the safety of the
 * gesture is a property of this group's callbacks, not of the host. Rewind
 * happens only through the labelled "Rewind to This Point…" action and its
 * second explicit confirmation, which this module supplies copy for and does
 * not perform.
 */

export const AGENT_INSTANT_RUN_HISTORY_GROUP_ID_V1 = 'agent-instant-run-history';

/** The before-checkpoint descriptor's stable id, so callers can address it. */
export const AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1 = 'agent-instant-run-history-before';

export const AGENT_INSTANT_FRAMES_IDLE_LABEL_V1 = 'Instant is on';
export const AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1 = 'Before this window';
export const AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1 = 'Preview unavailable for this edit.';
export const AGENT_INSTANT_HAND_BOUNDARY_COPY_V1 =
  'Hand edit after this — agent rewind ends here. Native History is still available.';
export const AGENT_INSTANT_REWIND_ACTION_LABEL_V1 = 'Rewind to This Point…';
export const AGENT_INSTANT_REWIND_CONFIRM_LABEL_V1 = 'Rewind to This Point';

/** “1 agent edit · undoable · hold to compare”, and its plural and zero forms. */
export function agentInstantRunHistoryGroupLabelV1(appliedEditCount: number): string {
  if (!Number.isSafeInteger(appliedEditCount) || appliedEditCount <= 0) {
    return AGENT_INSTANT_FRAMES_IDLE_LABEL_V1;
  }
  const noun = appliedEditCount === 1 ? 'agent edit' : 'agent edits';
  return appliedEditCount.toString() + ' ' + noun + ' · undoable · hold to compare';
}

/** The second explicit confirmation's question. Never says “Undo”. */
export function agentInstantRewindConfirmationCopyV1(
  removedEditCount: number,
  checkpointLabel: string,
): string {
  const noun = removedEditCount === 1 ? 'agent edit' : 'agent edits';
  return 'Rewind ' + removedEditCount.toString() + ' ' + noun + ' to ' + checkpointLabel
    + '? This ends Instant. You can still use Redo in History.';
}

export type AgentInstantRunHistoryThumbnailStatusV1 = 'ready' | 'pending' | 'missing';

/**
 * One still-applied, marked edit of this window, as the caller observed it.
 *
 * `pastHandBoundary` is the caller's answer to "did a hand or foreign command
 * land after this one". Those frames stay auditionable — comparing is always
 * safe — but they can never be selected as a rewind target, because rewinding
 * across them would eat an edit the agent never made.
 */
export interface AgentInstantRunHistoryEditV1 {
  readonly historyLabel: string;
  readonly historyCommandId: string;
  readonly pastHandBoundary: boolean;
  readonly thumbnailStatus: AgentInstantRunHistoryThumbnailStatusV1;
  readonly thumbnailUrl?: string;
}

export interface AgentInstantRunHistoryFrameGroupInputV1 {
  readonly edits: readonly AgentInstantRunHistoryEditV1[];
  /** Previews the exact run-checkpoint before-source. Shows; never selects. */
  readonly onAuditionCheckpoint: () => void;
  /** Previews one History state through the existing scrub path. */
  readonly onAuditionEdit: (checkpointIndex: number) => void;
  /** Records a rewind TARGET. Must not undo, keep, approve, or dispatch. */
  readonly onSelectRewindTarget: (checkpointIndex: number) => void;
}

function frameId(checkpointIndex: number): string {
  return checkpointIndex === 0
    ? AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1
    : 'agent-instant-run-history-edit-' + checkpointIndex.toString();
}

/**
 * Builds the frozen frame group.
 *
 * Checkpoint `i` is "the document after the first `i` edits of this window",
 * which is why the before-checkpoint is index 0 and edit `n` (1-based) is
 * index `n`. That is the same indexing the live-rewind proof uses, so the
 * index a person selects here is literally the index the planner is asked
 * about — no translation layer to get wrong.
 */
export function buildAgentInstantRunHistoryFrameGroupV1(
  input: AgentInstantRunHistoryFrameGroupInputV1,
): AgentCanvasReplyFrameGroup {
  const { edits, onAuditionCheckpoint, onAuditionEdit, onSelectRewindTarget } = input;

  // ONE audition path and ONE selection path for every descriptor in the
  // group. A per-frame callback would be a place for a future edit to make
  // one frame behave differently from its neighbours, which is exactly the
  // regression AX33 exists to prevent.
  const audition = (checkpointIndex: number): void => {
    if (checkpointIndex === 0) {
      onAuditionCheckpoint();
      return;
    }
    onAuditionEdit(checkpointIndex);
  };
  const select = (checkpointIndex: number): void => {
    // Past a hand edit there is no agent rewind to target. The frame stays
    // auditionable above; selecting it would offer a rewind that the live
    // proof will refuse anyway, and offering it would be the lie.
    if (checkpointIndex > 0 && edits[checkpointIndex - 1]?.pastHandBoundary === true) return;
    onSelectRewindTarget(checkpointIndex);
  };

  const frames: AgentCanvasReplyFrameDescriptor[] = [
    Object.freeze({
      id: frameId(0),
      label: AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1,
      onAudition: () => { audition(0); },
      onCommit: () => { select(0); },
    }),
  ];

  edits.forEach((edit, index) => {
    const checkpointIndex = index + 1;
    // The descriptor carries one string, and it is the accessible name the
    // host reads out. It therefore has to say both things a person needs:
    // which agent edit this is, and what the edit was.
    const parts = ['Agent edit ' + checkpointIndex.toString(), edit.historyLabel];
    if (edit.thumbnailStatus === 'missing') parts.push(AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1);
    if (edit.pastHandBoundary) parts.push(AGENT_INSTANT_HAND_BOUNDARY_COPY_V1);
    frames.push(Object.freeze({
      id: frameId(checkpointIndex),
      label: parts.join(' · '),
      onAudition: () => { audition(checkpointIndex); },
      onCommit: () => { select(checkpointIndex); },
      ...(edit.thumbnailUrl === undefined ? {} : { thumbnailUrl: edit.thumbnailUrl }),
    }));
  });

  return Object.freeze({
    frames: Object.freeze(frames),
    id: AGENT_INSTANT_RUN_HISTORY_GROUP_ID_V1,
    // N counts the still-applied marked edits of the ACTIVE parent session,
    // not every agent command that has ever been in this History.
    label: agentInstantRunHistoryGroupLabelV1(edits.length),
  });
}

/**
 * Publishes the current frame group to whoever renders CR1's host, and keeps
 * the History row badge installed for as long as this surface is mounted.
 *
 * It renders `null` on purpose. Everything visible belongs to the host; this
 * is the projection and the port's lifetime, nothing else.
 */
export function AgentInstantRunHistoryFrames({
  edits,
  onAuditionCheckpoint,
  onAuditionEdit,
  onGroupChange,
  onSelectRewindTarget,
}: AgentInstantRunHistoryFrameGroupInputV1 & {
  readonly onGroupChange: (group: AgentCanvasReplyFrameGroup | null) => void;
}): null {
  const group = useMemo(
    () => buildAgentInstantRunHistoryFrameGroupV1({
      edits,
      onAuditionCheckpoint,
      onAuditionEdit,
      onSelectRewindTarget,
    }),
    [edits, onAuditionCheckpoint, onAuditionEdit, onSelectRewindTarget],
  );

  useEffect(() => {
    onGroupChange(group);
    return () => { onGroupChange(null); };
  }, [group, onGroupChange]);

  // The eager History slot is filled only while this surface exists, so a
  // visit that never opens Agent Run renders History exactly as it always has.
  useEffect(() => installAgentInstantHistorySurfaceV1(), []);

  return null;
}
