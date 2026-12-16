import type {
  CreativeAssignmentAllowanceV1, CreativeAssignmentDemonstrationV1, CreativeAssignmentFrameV1, CreativeAssignmentInputContextV1, CreativeAssignmentInvolvementV1,
  CreativeAssignmentPublicationOutcomeV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentRegionV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1, ProjectContextManifestV1, ProjectContextMaterialV1,
} from './assignmentTypes';

/** UI inputs cannot report publication, mint grants or convert an answer into Keep. */
export type CreativeAssignmentInputV1 =
  | Readonly<{ type: 'submit'; text: string; context: CreativeAssignmentInputContextV1 | null }>
  | Readonly<{ type: 'steer'; text: string; context: CreativeAssignmentInputContextV1 }>
  | Readonly<{ type: 'accept-demonstration'; reviewId: string; context: CreativeAssignmentInputContextV1 }>
  | Readonly<{ type: 'view-taste'; decisionId: string; branchId: string; context: CreativeAssignmentInputContextV1 }>
  | Readonly<{ type: 'finish-taste'; decisionId: string; context: CreativeAssignmentInputContextV1 }>
  | Readonly<{ type: 'start-taste'; context: CreativeAssignmentInputContextV1; instanceId?: string }>
  | Readonly<{ type: 'answer-taste'; decisionId: string; answer: 'prefer-a' | 'prefer-b' | 'neither' | 'too-similar'; context: CreativeAssignmentInputContextV1 }>
  | Readonly<{ type: 'choose-direction'; decisionId: string; branchId: string; context: CreativeAssignmentInputContextV1 }>
  | Readonly<{ type: 'accept-region'; region: CreativeAssignmentRegionV1; context: CreativeAssignmentInputContextV1; /** False retains whole-photo scope; otherwise only unkept work authored under the live selection moves. */ moveWholePhotoOperations?: boolean }>
  | Readonly<{ type: 'set-scope'; scope: CreativeAssignmentScopeV1; context: CreativeAssignmentInputContextV1 }>
  | Readonly<{ type: 'set-involvement'; involvement: CreativeAssignmentInvolvementV1 }>
  /**
   * `.codex/cp1-ask-experience.md` § 5: "ignore the dress constraint" removes only that clause. This is
   * the same correction as
   * a control rather than as wording: it drops one listed clause the workflow never made, and it
   * neither undoes kept work nor changes the graph — a clause that owns an operation is not one of
   * these. Explicit withdrawal is the only way an unmet clause leaves the brief.
   */
  | Readonly<{ type: 'withdraw-clause'; clauseId: string; context: CreativeAssignmentInputContextV1 }>
  /**
   * MAGIC1 L2: set the current draft to `percent` (an integer 0–200) of what its request asked, so a
   * surface can offer − / + and a slider without composing sentences. It replaces the draft through
   * the ordinary observe → propose → render → check path, so Keep's guarantees are unchanged; it never
   * keeps. While a strength draft is rendering, a newer one supersedes it and only the latest renders.
   */
  | Readonly<{ type: 'set-strength'; percent: number; context: CreativeAssignmentInputContextV1 }>
  | Readonly<{ type: 'dismiss-preview' | 'pause' | 'continue' | 'stop' }>
  | Readonly<{ type: 'reconcile-source'; source: CreativeAssignmentSourceV1 }>;

/** Trusted composition channel, withheld from ordinary UI and provider inputs. */
export type CreativeAssignmentHostEventV1 =
  | Readonly<{ type: 'context-installed'; manifest: ProjectContextManifestV1; material: ProjectContextMaterialV1 }>
  | Readonly<{ type: 'context-installed'; manifest: null; material: null }>
  | Readonly<{ type: 'context-invalidated'; manifestDigest: string }>
  | Readonly<{ type: 'demonstration-ready'; demonstration: CreativeAssignmentDemonstrationV1 }>
  | Readonly<{ type: 'source-invalidated'; available: boolean }>
  | Readonly<{ type: 'source-changed'; source: CreativeAssignmentSourceV1 | null }>
  | Readonly<{ type: 'region-review-started'; decisionId: string; frame: CreativeAssignmentFrameV1 }>
  | Readonly<{ type: 'region-review-cancelled'; decisionId: string }>
  | Readonly<{ type: 'publication-review-prepared'; review: CreativeAssignmentPublicationReviewV1 }>
  | Readonly<{ /** The draft on the photo still has no review: the photo cannot be read. */ type: 'publication-review-unavailable'; frameId: string }>
  | Readonly<{ type: 'publication-started'; reviewId: string; branchId: string }>
  | Readonly<{ type: 'publication-settled'; outcome: CreativeAssignmentPublicationOutcomeV1;
    /** A refused Keep had already taken the draft off the photo, so it must be shown and checked again. */ draftHidden?: true }>
  | Readonly<{ type: 'coverage-changed'; allowance: CreativeAssignmentAllowanceV1 }>;
