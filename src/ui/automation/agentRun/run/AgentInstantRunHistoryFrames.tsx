import { useCallback, useEffect, useMemo, useState } from 'react';

import type {
  AgentCanvasReplyFrameDescriptor,
  AgentCanvasReplyFrameGroup,
} from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';
import {
  AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1,
  AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1,
  AGENT_INSTANT_HAND_BOUNDARY_COPY_V1,
  AGENT_INSTANT_REWIND_ACTION_LABEL_V1,
  AGENT_INSTANT_REWIND_CONFIRM_LABEL_V1,
  agentInstantRewindConfirmationCopyV1,
  agentInstantRunHistoryCheckpointNameV1,
  agentInstantRunHistoryGroupLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';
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
 * Every interaction the *frames* expose — hover, focus, arrow keys, drag,
 * tap, the host's own `onCommit`, and the press-and-hold audition — **previews
 * or selects a rewind target and stops there**. That matters especially inside
 * a shared host whose other callers legitimately do commit on selection: the
 * safety of the gesture is a property of this group's callbacks, not of the
 * host.
 *
 * Reversal has exactly one route, and it is two labelled presses on the host's
 * group action: the first asks the question, the second answers it, and only
 * the second reaches `onConfirmRewind` — the caller's live-rewind proof. A
 * captured release can never arrive there, because the hold's callbacks and
 * the action's are different callbacks (AX33 § 3.5).
 */

export const AGENT_INSTANT_RUN_HISTORY_GROUP_ID_V1 = 'agent-instant-run-history';

/** The before-checkpoint descriptor's stable id, so callers can address it. */
export const AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1 = 'agent-instant-run-history-before';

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
  /** The rewind target this window has recorded, or `null` while there is none. */
  readonly selectedCheckpointIndex: number | null;
  /** True once the first press has asked the confirmation question. */
  readonly armed: boolean;
  /** Previews the exact run-checkpoint before-source. Shows; never selects. */
  readonly onAuditionCheckpoint: () => void;
  /** Previews one History state through the existing scrub path. */
  readonly onAuditionEdit: (checkpointIndex: number) => void;
  /** Ends any audition of the checkpoint and restores the current pixels. */
  readonly onReleaseCheckpoint: () => void;
  /** Records a rewind TARGET. Must not undo, keep, approve, or dispatch. */
  readonly onSelectRewindTarget: (checkpointIndex: number) => void;
  /** The first press. Asks the question; changes no document. */
  readonly onArmRewind: () => void;
  /** The question is withdrawn — focus left the control, or the window moved. */
  readonly onDisarmRewind: () => void;
  /** The confirmed second press. The caller owns the live-rewind proof. */
  readonly onConfirmRewind: (checkpointIndex: number) => void;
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
  const {
    armed,
    edits,
    onArmRewind,
    onAuditionCheckpoint,
    onAuditionEdit,
    onConfirmRewind,
    onDisarmRewind,
    onReleaseCheckpoint,
    onSelectRewindTarget,
    selectedCheckpointIndex,
  } = input;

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
    onSelectRewindTarget(checkpointIndex);
  };

  /**
   * Past a hand edit there is no agent rewind to target. The frame is marked
   * `disabled` rather than refusing inside its own `onCommit`, so the host
   * announces the boundary, steps the arrows over it, and never delivers the
   * commit at all — a refusal the person only discovers *after* pressing reads
   * as a broken control, and the label already says why.
   */
  const pastBoundary = (checkpointIndex: number): boolean =>
    checkpointIndex > 0 && edits[checkpointIndex - 1]?.pastHandBoundary === true;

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
    const parts = [agentInstantRunHistoryCheckpointNameV1(checkpointIndex), edit.historyLabel];
    if (edit.thumbnailStatus === 'missing') parts.push(AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1);
    if (edit.pastHandBoundary) parts.push(AGENT_INSTANT_HAND_BOUNDARY_COPY_V1);
    frames.push(Object.freeze({
      id: frameId(checkpointIndex),
      label: parts.join(' · '),
      onAudition: () => { audition(checkpointIndex); },
      onCommit: () => { select(checkpointIndex); },
      ...(edit.pastHandBoundary ? { disabled: true } : {}),
      ...(edit.thumbnailUrl === undefined ? {} : { thumbnailUrl: edit.thumbnailUrl }),
    }));
  });

  const target = selectedCheckpointIndex;
  const removedEditCount = target === null ? 0 : edits.length - target;
  // The action is available only for a target this window can actually reach:
  // one that exists, removes at least one edit, and is not itself past a hand
  // boundary. The same predicate the frames use, asked once more here.
  const unavailable = target === null
    || !Number.isSafeInteger(target)
    || target < 0
    || removedEditCount <= 0
    || pastBoundary(target);

  const confirmOrArm = (): void => {
    if (unavailable || target === null) return;
    if (!armed) {
      onArmRewind();
      return;
    }
    onConfirmRewind(target);
  };

  return Object.freeze({
    action: Object.freeze({
      disabled: unavailable,
      label: armed ? AGENT_INSTANT_REWIND_CONFIRM_LABEL_V1 : AGENT_INSTANT_REWIND_ACTION_LABEL_V1,
      onDismiss: () => { onDisarmRewind(); },
      onInvoke: () => { confirmOrArm(); },
      ...(armed && !unavailable && target !== null
        ? {
          description: agentInstantRewindConfirmationCopyV1(
            removedEditCount,
            agentInstantRunHistoryCheckpointNameV1(target),
          ),
        }
        : {}),
    }),
    frames: Object.freeze(frames),
    // Holding the chip shows the exact run-checkpoint before-source for as
    // long as the press lasts, and every way the press can end restores the
    // current pixels. It shows; it selects nothing and confirms nothing.
    hold: Object.freeze({
      frameId: frameId(0),
      onHoldEnd: () => { onReleaseCheckpoint(); },
      onHoldStart: () => { audition(0); },
    }),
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
 * is the projection, the two-press confirmation's own state, and the port's
 * lifetime, nothing else.
 */
export function AgentInstantRunHistoryFrames({
  edits,
  onAuditionCheckpoint,
  onAuditionEdit,
  onConfirmRewind,
  onGroupChange,
  onReleaseCheckpoint,
  onSelectRewindTarget,
  selectedCheckpointIndex,
}: Omit<AgentInstantRunHistoryFrameGroupInputV1, 'armed' | 'onArmRewind' | 'onDisarmRewind'> & {
  readonly onGroupChange: (group: AgentCanvasReplyFrameGroup | null) => void;
}): null {
  const [armed, setArmed] = useState(false);
  const onArmRewind = useCallback(() => { setArmed(true); }, []);
  const onDisarmRewind = useCallback(() => { setArmed(false); }, []);

  // The second press must answer the question the first press asked. A moved
  // target or a changed window is a different question, so it starts over.
  useEffect(() => { setArmed(false); }, [edits, selectedCheckpointIndex]);

  const group = useMemo(
    () => buildAgentInstantRunHistoryFrameGroupV1({
      armed,
      edits,
      onArmRewind,
      onAuditionCheckpoint,
      onAuditionEdit,
      onConfirmRewind,
      onDisarmRewind,
      onReleaseCheckpoint,
      onSelectRewindTarget,
      selectedCheckpointIndex,
    }),
    [
      armed,
      edits,
      onArmRewind,
      onAuditionCheckpoint,
      onAuditionEdit,
      onConfirmRewind,
      onDisarmRewind,
      onReleaseCheckpoint,
      onSelectRewindTarget,
      selectedCheckpointIndex,
    ],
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
