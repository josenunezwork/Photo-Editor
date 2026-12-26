import type {
  CreativeAssignmentAllowanceV1, CreativeAssignmentBriefV1, CreativeAssignmentDecisionV1,
  CreativeAssignmentDraftV1, CreativeAssignmentFrameV1, CreativeAssignmentInputContextV1,
  CreativeAssignmentInvolvementV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentRefusalV1,
  CreativeAssignmentScopeV1, CreativeAssignmentSourceV1,
} from './assignmentTypes';

export type CreativeAssignmentExecutionPhaseV1 = 'idle' | 'interpreting' | 'proposing' | 'rendering' | 'evaluating' | 'awaiting-choice' | 'pause-requested' | 'paused' | 'stopping' | 'stopped';
export type CreativeAssignmentPublicationPhaseV1 = 'none' | 'preparing-review' | 'committing' | 'committed' | 'refused' | 'uncertain';
export type CreativeAssignmentPresentationV1 = 'live-document' | 'progressive-draft' | 'exact-draft' | 'comparison';
export type CreativeAssignmentActionV1 = 'submit' | 'steer' | 'set-strength' | 'choose-direction' | 'accept-demonstration' | 'answer-taste' | 'start-taste' | 'view-taste' | 'finish-taste' | 'accept-region' | 'set-scope' | 'set-involvement' | 'dismiss-preview' | 'withdraw-clause' | 'pause' | 'continue' | 'stop' | 'reconcile-source' | 'keep';
/** MAGIC1 L5: one quality a reply line names, and which way the draft moved it. */
export type CreativeAssignmentReplyPartV1 = Readonly<{ quality: string; direction: 'more' | 'less' }>;
/** Plain-word follow-up choice derived from the draft's changed qualities when Ask asks "More/Less of which?". */
export type CreativeAssignmentReplyChoiceV1 = Readonly<{ label: string; words: string }>;
/**
 * MAGIC1 L5: Ask's own reply, derived from the request's words and the graph it produced, never from
 * a model. `draft` describes the change on the photo ("Warmer, +48%", "Brighter and more contrast",
 * "Matte Fade look", "A little less warm"); `hint` says what to ask instead when nothing changed
 * ("Say what to change first, …"). The text is the one product sentence the domain writes
 * (`replyLine.ts` holds all of it); a surface shows it as given.
 */
export type CreativeAssignmentReplyV1 =
  /**
   * MAGIC1 L2: `skipped` lists, in the person's words, the parts of a partly understood request that
   * Ask did not do; the text already names them. Absent when everything asked for was done.
   * `change` is then the text without them: what is on the photo.
   */
  | Readonly<{ kind: 'draft'; text: string; parts: readonly CreativeAssignmentReplyPartV1[]; skipped?: readonly string[]; change?: string }>
  /**
   * A hint means the request changed nothing: the draft on the photo (if any) is still shown and
   * still keepable, and no decision was raised. MAGIC1 L2 adds `needs-area`, `unclear` (nothing could
   * be done), `at-limit` and `already-there` (understood, but the draft would not move).
   */
  | Readonly<{ kind: 'hint'; reason: 'no-last-change' | 'nothing-to-undo' | 'already-kept' | 'which-quality' | 'look-elsewhere' | 'not-understood'
    | 'needs-area' | 'unclear' | 'at-limit' | 'already-there'; text: string; choices?: readonly CreativeAssignmentReplyChoiceV1[] }>;
export type CreativeAssignmentActionAvailabilityV1 = Readonly<{ enabled: true }> | Readonly<{ enabled: false; reason: CreativeAssignmentRefusalV1 }>;
export interface CreativeAssignmentViewV1 {
  /** A failed local follow-up returned to the earlier checked, unkept draft. */
  readonly retainedDraftAfterRefusal?: true;
  /** The photo under the current draft has layers, or an edge beyond the canvas, that centring and a floor shadow cannot use. */
  readonly photoNeedsFlattening?: boolean;
  readonly sessionId: string;
  readonly assignmentId: string;
  readonly viewRevision: number;
  readonly brief: CreativeAssignmentBriefV1 | null;
  readonly source: CreativeAssignmentSourceV1 | null;
  readonly sourceStatus: 'current' | 'changed' | 'unavailable';
  readonly scope: CreativeAssignmentScopeV1;
  readonly execution: CreativeAssignmentExecutionPhaseV1;
  readonly publication: CreativeAssignmentPublicationPhaseV1;
  /** Last asynchronous refusal remains visible until a new input is accepted. */
  readonly refusal: CreativeAssignmentRefusalV1 | null;
  readonly presentation: CreativeAssignmentPresentationV1;
  readonly currentDraft: CreativeAssignmentDraftV1 | null;
  readonly retainedDrafts: readonly CreativeAssignmentDraftV1[];
  readonly displayedFrame: CreativeAssignmentFrameV1 | null;
  readonly publicationReview: CreativeAssignmentPublicationReviewV1 | null;
  readonly inputContext: CreativeAssignmentInputContextV1 | null;
  readonly decision: CreativeAssignmentDecisionV1 | null;
  readonly involvement: Readonly<{
    selected: CreativeAssignmentInvolvementV1;
    effective: CreativeAssignmentInvolvementV1;
    pending: CreativeAssignmentInvolvementV1 | null;
    revision: number;
    qualified: readonly CreativeAssignmentInvolvementV1[];
  }>;
  readonly actions: Readonly<Record<CreativeAssignmentActionV1, CreativeAssignmentActionAvailabilityV1>>;
  readonly successor: Readonly<{ text: string; context: CreativeAssignmentInputContextV1; status: 'queued' | 'blocked' }> | null;
  readonly allowance: CreativeAssignmentAllowanceV1;
  /**
   * MAGIC1 L5: the reply line for the latest request — a description of the draft it produced, or a
   * hint when it produced none. Null while work runs and when there is nothing Ask's own words add.
   */
  readonly reply: CreativeAssignmentReplyV1 | null;
  /**
   * MAGIC1 L2: the current draft's strength, as a percentage (0–200) of what its request asked. Null
   * when there is no unkept change to scale; then `set-strength` is refused.
   * `earlierLook` describes the change it scales, and is there only when the newest request is not that change (a
   * straighten after "brighten"): words then act on the newest request, and the strength on this look.
   */
  readonly strength: Readonly<{ percent: number; earlierLook?: string }> | null;
  /** UI copy maps the closed state code; domain modules contain no product sentences. */
  readonly announcement: Readonly<{ id: string; code: 'idle' | 'working' | 'draft-ready' | 'choice-required' | 'paused' | 'stopped' | 'committed' | 'partial' | 'clause-withdrawn' | 'source-changed' | 'recovery-required' }> | null;
}
