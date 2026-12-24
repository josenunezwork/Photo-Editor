/** Plain data the group card and the board line render; shared by the driver and the UI. Types only. */
import type { GroupApprovalRefusal } from './groupApproval';
import type { GroupRunPhase, GroupRunState } from './groupRun';

export interface GroupEngineMemberView {
  /** Its number in the review, where the person can tell two photos with one name apart. */
  readonly ordinal?: number;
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

/** The first result as the card shows it, beside the photo it was made from (`thumbUrl`). */
export interface GroupEngineFirstView extends GroupEngineMemberView {
  /** The result's picture once it exists. */
  readonly resultUrl: string | null;
  /** True only after the card reported that this exact picture loaded. "Send the Other N" waits for this, never for the result alone. */
  readonly shown: boolean;
  /** The engine did not pass this one as ready: its own note on what to check, '' when it left none a person can use. */
  readonly toCheck?: string | null;
  /** The photo may have changed since: `thumbUrl` shows it as it is now, and this result was made from the version before. */
  readonly photoChanged?: boolean;
}

/** What a correction of one draft would send and cost, and what became of the last one. */
export interface GroupEngineCorrectionView {
  /** 'open': one more round of the photo's own task. 'closed': the photo would go again from the start, and this result ends. */
  readonly send: 'open' | 'closed';
  /**
   * Why it is 'closed'. 'time': its task is over. 'photo': the photo may have changed. The others are words the task
   * holds and cannot forget: 'unchanged' a correction that gave nothing new, 'words' ones the person took back since.
   */
  readonly closedBy?: 'time' | 'photo' | 'unchanged' | 'words' | null;
  /** The open task also holds the person's answer to its question, which goes with the words shown. */
  readonly answered?: boolean;
  /** What one round of this photo has cost; null when that is not known. */
  readonly aboutMicros: number | null;
  /** What is left of the spending limit; null when it cannot cover another call, so no correction is offered. */
  readonly mostMicros: number | null;
  /**
   * The last press, until the next one: a new result, the same result as before, or nothing sent. 'stopped', 'limit' and
   * 'replaced' (another set took this one's place) ended it before it was sent.
   */
  readonly last: 'corrected' | 'unchanged' | 'closed' | 'changed' | 'not-sent' | 'stopped' | 'limit' | 'replaced' | null;
}

/** Why no photo may be sent. 'short': what is left of the limit does not cover one. 'blocked': nothing more goes on this limit, whatever is left. */
export type GroupEngineNothingLeft = 'short' | 'blocked';

export interface GroupEngineCardView {
  readonly phase: GroupRunPhase;
  /** The words the next yes would send, exactly: the request, with the person's edits and every correction that gave a new result. */
  readonly words: string;
  /** The person may change `words` here: for the rest after a first result, and in the offer made again after a stop. */
  readonly wordsEditable?: boolean;
  readonly members: readonly GroupEngineMemberView[];
  /** The member that would be sent first; null until the fixed pick is known. */
  readonly goesFirst?: string | null;
  readonly recipients: string | null;
  readonly sharePreviews: boolean;
  readonly wholePhotos: boolean;
  /** What one photo is estimated to cost; null when no estimate is known. */
  readonly aboutMicros?: number | null;
  /** min(the limit, what is left of it); null when the engine is not connected or reports no limit. */
  readonly mostMicros: number | null;
  /** While this is set the card has no button that sends. */
  readonly nothingLeft?: GroupEngineNothingLeft | null;
  /** The spending limit itself; null or omitted when unavailable. */
  readonly limitMicros?: number | null;
  /** Why Approve is not offered. */
  readonly refusal: GroupApprovalRefusal | null;
  readonly first: GroupEngineFirstView | null;
  /** Results still to keep that the engine did not pass as ready. */
  readonly toCheck?: number;
  /** In `first-shown`; null when the first photo takes no correction (the person already kept it). */
  readonly correction?: GroupEngineCorrectionView | null;
  /** What the person has typed is wrong with the first result. While it is not sent, the rest cannot go. */
  readonly wrong?: string;
  /** In `first-sending`: the first photo is out again with a correction. */
  readonly correcting?: boolean;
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
