/** Plain data the group card and the board line render; shared by the driver and the UI. Types only. */
import type { GroupApprovalRefusal } from './groupApproval';
import type { GroupRunPhase, GroupRunState } from './groupRun';

export interface GroupEngineMemberView {
  readonly refId: string;
  readonly tileId: string;
  readonly name: string;
  readonly thumbUrl: string | null;
}

/** A group member whose open image engine task is waiting on the person's answer before the group can move on. */
export interface GroupEngineQuestionMemberView {
  readonly refId: string;
  readonly tileId: string;
  readonly ordinal: number;
  readonly name: string;
}

export interface GroupEngineCardView {
  readonly phase: GroupRunPhase;
  readonly words: string;
  readonly members: readonly GroupEngineMemberView[];
  readonly recipients: string | null;
  readonly sharePreviews: boolean;
  readonly wholePhotos: boolean;
  /** min(the limit, what is left of it); null when the engine is not connected or reports no limit. */
  readonly mostMicros: number | null;
  /** The spending limit itself; null or omitted when unavailable. */
  readonly limitMicros?: number | null;
  /** Why Approve is not offered. */
  readonly refusal: GroupApprovalRefusal | null;
  /**
   * `resultUrl` is the first result's picture once it exists; `shown` is true only after the card reported that this
   * exact picture loaded on screen. "Send the Other N" waits for `shown`, never for the result alone.
   */
  readonly first: (GroupEngineMemberView & { readonly resultUrl: string | null; readonly shown: boolean }) | null;
  readonly cameBack: number;
  /** Results from this run currently kept by the person. */
  readonly kept?: number;
  /** Results from this run still waiting to be kept (excludes kept, skipped, undone and failed). */
  readonly leftToKeep?: number;
  /** Photos in this run that cannot be kept (failed, skipped or undone). */
  readonly notKept?: number;
  readonly failed: number;
  /** Dispatched to the image engine and stopped before a result came back or failed. */
  readonly stoppedWithEngine: number;
  readonly notSent: number;
  readonly spentMicros: number | null;
  readonly stop: GroupRunState['stop'];
  /** Members in flight whose image engine task is waiting on the person's answer; empty or omitted when none. */
  readonly needsAnswer?: readonly GroupEngineQuestionMemberView[];
}

export interface GroupEngineBoardView {
  readonly projectId: string;
  readonly jobId: string;
  readonly phase: GroupRunPhase;
  readonly count: number;
  /** Photos the set has actually dispatched to the image engine so far. */
  readonly sent: number;
  readonly cameBack: number;
  /** Results from this run currently kept by the person. */
  readonly kept?: number;
  /** Results from this run still waiting to be kept (excludes kept, skipped, undone and failed). */
  readonly leftToKeep?: number;
  /** Photos in this run that cannot be kept (failed, skipped or undone). */
  readonly notKept?: number;
}
