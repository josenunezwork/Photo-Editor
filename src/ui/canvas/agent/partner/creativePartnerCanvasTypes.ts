import type { AskPhotoFacts } from './askPhotoFacts';
import type { AskSpotlightImage } from '@/lib/automation/agent/creativePartner/askSpotlight';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { CreativeAssignmentClientV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { SquareCropChoiceV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import type {
  CreativeAssignmentGraphV1,
  CreativeAssignmentPublicationOutcomeV1,
  CreativeAssignmentPublicationReviewV1,
  CreativeAssignmentRefusedV1,
  CreativeAssignmentRefusalV1,
  CreativeAssignmentRegionV1,
  CreativeAssignmentAllowanceV1, ProjectContextManifestV1, ContextDependencyV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerProviderV1, CreativePartnerSharingScopeV1, CreativePartnerProviderImageV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import type { TastePreviewV1 } from '@/ui/automation/agentRun/creative/partner/taste/tastePresentationTypes';
import type { DemonstrationWorkspaceControllerV1 } from '@/ui/automation/agentRun/creative/partner/demonstration/demonstrationWorkspaceController';
import type { ContextRecoveryControlsV1, ProjectContextAdmissionV1, ProjectContextControllerOptions } from '@/ui/automation/agentRun/creative/partner/context/projectContextController';
import type { Document } from '@/model/Document';
import type { Command } from '@/state/history';
import type { TransientDocumentPreviewPresentation } from '@/lib/shell/transientDocumentPreview';
import type { RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import type { ReviewedAreasControlsV1 } from '@/ui/automation/agentRun/creative/partner/regions/reviewedAreasTypes';
import type { AskRefusalCause } from './creativePartnerSubjectBackgroundCopy';
import type { SubjectBackgroundStatus } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';

/** Local result carrying the native command that this Keep published. */
export type CreativePartnerKeepOutcomeV1 =
  | Exclude<CreativeAssignmentPublicationOutcomeV1, { code: 'committed' }>
  | Readonly<Extract<CreativeAssignmentPublicationOutcomeV1, { code: 'committed' }> & { historyCommand: Command }>;

export interface CreativePartnerRegionReviewV1 {
  readonly decisionId: string;
  readonly controller: RegionReviewControllerV1;
}

export interface CreativePartnerSubjectBackgroundControls {
  /** True when the last cutout stopped because standalone browser mode refuses cutting out an opaque photo. */
  isWebCutoutRefused?(): boolean;
  /** Permits one browser-side simpler cut-out turn after the person explicitly presses Use Simpler Cut-Out. */
  allowSimplerCutoutForNextTurn?(): void;
  /** Latest typed-request limitation; no mask or execution authority leaves the host. */
  getFailure?(): string | null;
  /** What stopped a request answered with plain `unsupported`, when known. It only words the answer. */
  getRefusalCause?(): AskRefusalCause | null;
  hasDraft?(): boolean;
  /** Schedules local inference; never accepts a region or changes the document. */
  prepare(): Promise<SubjectBackgroundStatus>;
  /** Warms the private working cutout concurrently with source admission without publishing a region. */
  warmWorking?(): Promise<void>;
  /** Clears any pre-download cached cutout so the newly downloaded object finder runs fresh. */
  invalidateForFinder?(): void;
  /** True while a request on a light backdrop has waited over a second for the product cutout. */
  readonly findingProduct?: Readonly<{ get(): boolean; subscribe(listener: () => void): () => void }>;
  /** Stages the computed coverage in the existing visible region review. */
  propose(target: 'subject' | 'background'): Promise<Readonly<{ code: 'proposed'; review: CreativePartnerRegionReviewV1 }>
    | Readonly<{ code: 'refused'; message: string; reason: 'no-subject' | 'too-large' | 'unsupported' | 'unavailable' | 'needs-draft' | 'stale-source' }>>;
}

/**
 * The appearance a protection preserves. It is always an appearance the person
 * inspected and kept — the live commit anchor — never the immutable admitted
 * source and never an unkept draft (CP0 §3, CP1 §9).
 */
export interface CreativePartnerProtectedAppearanceV1 {
  readonly regionId: string;
  readonly branchId: string;
  readonly graphDigest: string;
  /** The private native reference frame; a proposed appearance has not frozen one yet. */
  readonly referenceFrameId: string | null;
  /** Bounded local PNG data URL of that exact appearance; never sent anywhere. */
  readonly thumbnailUrl: string;
  readonly thumbnailWidth: number;
  readonly thumbnailHeight: number;
}

export type CreativePartnerProtectionUnavailableV1 =
  | 'not-admitted' | 'no-area' | 'no-kept-appearance' | 'busy' | 'source-changed';

export interface CreativePartnerProtectionViewV1 {
  readonly held: CreativePartnerProtectedAppearanceV1 | null;
  /** A newer inspected appearance offered for an explicit visual decision; holds nothing. */
  readonly pending: CreativePartnerProtectedAppearanceV1 | null;
  readonly canProtect: boolean;
  /** True only when a newer kept appearance exists and a protection is already held. */
  readonly canUpdate: boolean;
  readonly unavailable: CreativePartnerProtectionUnavailableV1 | null;
  readonly failure: CreativeAssignmentRefusalV1 | null;
  readonly working: boolean;
}

/**
 * Protection is an ongoing constraint, so it lives beside the assignment rather
 * than inside one correction. Every member here either reads state or performs an
 * explicit gesture; none of them can publish, keep, or advance the reference on
 * its own.
 */
export interface CreativePartnerProtectionControlsV1 {
  getView(): CreativePartnerProtectionViewV1;
  subscribe(listener: () => void): () => void;
  /** Freezes the active reviewed area against the appearance last kept. */
  protect(): Promise<boolean>;
  /** Offers the newer kept appearance for a decision. Changes no reference. */
  proposeUpdate(): Promise<boolean>;
  /** The explicit visual decision CP1 §9 requires before a reference may advance. */
  acceptUpdate(): Promise<boolean>;
  cancelUpdate(): void;
  release(): boolean;
}

export interface CreativePartnerTasteReviewV1 {
  readonly decisionId: string;
  readonly axis: 'temperature' | 'exposure';
  readonly previews: readonly [TastePreviewV1, TastePreviewV1];
  readonly answeredQuestions: number;
}

export interface CreativePartnerProviderViewV1 {
  readonly route: 'local' | 'model';
  readonly provider: CreativePartnerProviderV1;
  readonly model: string;
  readonly available: boolean;
  readonly status: 'idle' | 'preparing' | 'ready' | 'failed';
  readonly failure: CreativeAssignmentRefusalV1 | null;
  readonly review: Readonly<{ reviewId: string; scope: CreativePartnerSharingScopeV1;
    images: readonly (CreativePartnerProviderImageV1 & Readonly<{ dataUrl: string }>)[];
    allowance: CreativeAssignmentAllowanceV1 }> | null;
}
export interface CreativePartnerProviderControlsV1 {
  getView(): CreativePartnerProviderViewV1;
  subscribe(listener: () => void): () => void;
  setRoute(route: 'local' | 'model'): void;
  setProvider(provider: CreativePartnerProviderV1): void;
  /** Explicit send gesture consumes the private matching review then resumes that permission gate. */
  approve(reviewId: string): boolean;
  cancel(): void;
}

/**
 * MAGIC1 S3 — a render-only audition (the Looks hover is the precedent, ADR 0072).
 *
 * Contract:
 * - It shows a whole-photo graph in the canvas's one speculative slot and nothing else: no
 *   assignment input, no History, no native resource, no frame, no review, no proof. It can never
 *   enable Keep, and while it is showing no draft can be kept: a draft it displaced is not
 *   displayed-current, so its Keep refuses.
 * - It is exclusive with a draft. If a proven draft is showing, the audition displaces it and
 *   `clear()` restores it: the same draft is displayed again and its exhaustive proof re-runs on the
 *   new display; the draft's existing review becomes keepable again only when that proof reproduces
 *   the very proof digest the review names. Until `clear()` resolves `restored`, keep Keep disabled.
 * - One audition at a time. A newer audition supersedes this one (and inherits the draft to
 *   restore); a real draft, or any other speculative preview, ends it without restoring anything.
 */
export interface CreativePartnerAuditionV1 {
  readonly code: 'auditioning';
  /** True while this audition's pixels are the ones on the canvas. */
  isShowing(): boolean;
  /**
   * Ends the audition. `restored`: the displaced draft is back and proven again (Keep may be
   * re-enabled). `cleared`: no draft was displaced; the canvas shows the photo. `superseded`: a newer
   * audition or a real draft already took the slot; nothing was done. `failed`: the displaced draft
   * could not be restored and proven and has been cleared; it cannot be kept.
   */
  clear(): Promise<'restored' | 'cleared' | 'superseded' | 'failed'>;
}

/**
 * MAGIC1 S3 — the photo WITHOUT any draft or audition (the live committed document), rendered at
 * the size it is displayed, for a DOM overlay that wipes from before to after.
 *
 * `image` is detached, top-left, sRGB and opaque, at most the document's own resolution; the caller
 * owns it and must `close()` it. `placement` is where the canvas draws the whole photo, in CSS pixels
 * relative to the canvas element's top-left corner, at capture time; draw `image` stretched into it.
 * `isCurrent()` turns false when the photo or the view (zoom, pan, canvas size) changes — capture
 * again then. Capturing reads nothing back from the draft, changes nothing and grants nothing.
 */
export interface CreativePartnerBeforeImageV1 {
  readonly code: 'captured';
  readonly image: ImageBitmap;
  /** Pixel size of `image`. */
  readonly width: number;
  readonly height: number;
  readonly placement: Readonly<{ left: number; top: number; width: number; height: number }>;
  readonly documentId: string;
  readonly revision: number;
  isCurrent(): boolean;
}

/**
 * MAGIC1 T — the person's ordinary selection as Ask's target.
 *
 * Two honest things, read from the live canvas, never from the words:
 *
 * - `clipsDraft`: the bound photo has a selection, so the editor's own selection clip (the same one
 *   that confines the Inspector's adjustments) confines every whole-photo draft to it, feathered as
 *   the selection is. The draft shown, its check and its one Keep command all carry that selection
 *   unchanged. Like an Inspector adjustment, the kept change follows the selection while it exists.
 * - `accept()`: copies the selection, once, into the request as a reviewed area — the same binding
 *   **Use This Area** produces from a marked rectangle or lasso (ADR 0082: one explicit acceptance;
 *   the ordinary selection is neither mutated nor cleared). It needs a shown, checked draft, exactly
 *   as Mark Area does. The caller dispatches `accept-region` with the returned region, as the region
 *   review panel's `onAccepted` does. A draft made in that area is a masked adjustment that keeps
 *   to the area after the selection is gone.
 *
 * `target` is what Ask's scope label can say: `selected-area` while the scope is the area accepted
 * from the selection, or while a whole-photo draft is confined by a live selection; `null` otherwise
 * (the panel keeps its own label).
 */
export type CreativePartnerSelectedAreaStatusV1 =
  | 'none' | 'available' | 'covers-nothing' | 'covers-everything' | 'too-large' | 'needs-draft' | 'busy';
export interface CreativePartnerSelectedAreaViewV1 {
  readonly status: CreativePartnerSelectedAreaStatusV1;
  readonly clipsDraft: boolean;
  readonly regionId: string | null;
  readonly target: 'selected-area' | null;
}
export interface CreativePartnerSelectedAreaControlsV1 {
  getView(): CreativePartnerSelectedAreaViewV1;
  accept(): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1 }> | CreativeAssignmentRefusedV1>;
}

/**
 * MAGIC1 T — why the photo, not the request, was refused. `translucent`: transparent pixels the
 * on-device proof cannot cover. `nothing-visible`: several layers whose picture is empty, such as a multiply layer over
 * nothing. `layered`: more than the one or two plain raster layers Ask's quick
 * edits can add a change to; `editableLayers` counts the text, vector, adjustment, group and smart
 * layers a flatten would destroy, and `layerReason` is the first unsupported part found.
 */
export type CreativePartnerSourceRefusalDetailV1 =
  | Readonly<{ source: 'translucent' }>
  | Readonly<{ source: 'nothing-visible' }>
  | Readonly<{ source: 'layered'; layers: number; editableLayers: number;
    layerReason: 'layer-count' | 'layer-topology' | 'geometry' | 'base-coverage' | 'effect-count' | 'effect-type' | 'effect-parameters' }>;

export interface CreativePartnerStarterThumbnailsJobV1 {
  readonly starters: readonly Readonly<{ text: string; group?: 'fixes' | 'moods' | 'finishing' | 'background' }>[];
  readonly subjectStarters?: readonly Readonly<{ text: string; group?: 'fixes' | 'moods' | 'finishing' | 'background' }>[];
  readonly dpr?: number;
  readonly signal: AbortSignal;
  readonly onPlain?: (plainUrl: string) => void;
  readonly onFacts?: (facts: AskPhotoFacts) => void;
  readonly onLook: (starterText: string, url: string | null) => void;
  readonly onRanked?: (texts: readonly string[]) => void;
  readonly onSubjectStatus?: (status: 'ready' | 'no-subject' | 'unavailable') => void;
}

/**
 * The Canvas owns admission, native frames and the one Keep closure. The Ask
 * host can request these specific actions but never receives a resource bridge,
 * source witness, execution grant or general document mutation function.
 */
export interface CreativePartnerCanvasSessionV1 {
  prepareSource?: () => void;
  pausePreparation?: () => void;
  readonly subjectBackground?: CreativePartnerSubjectBackgroundControls;
  readonly reviewedAreas: ReviewedAreasControlsV1;
  readonly client: CreativeAssignmentClientV1;
  readonly provider: CreativePartnerProviderControlsV1;
  readonly protection: CreativePartnerProtectionControlsV1;
  readonly demonstration: DemonstrationWorkspaceControllerV1;
  readonly context: Readonly<{ getConsumed: () => Readonly<{ manifest: ProjectContextManifestV1; dependencies: readonly ContextDependencyV1[] }> | null; install: ProjectContextControllerOptions['installContext']; invalidate: () => void;
    canCaptureDirection: () => boolean;
    captureDirection: (projectId: string) => ReturnType<NonNullable<ProjectContextControllerOptions['captureDirection']>>;
    admission: ProjectContextAdmissionV1;
    recovery: ContextRecoveryControlsV1 }>;
  getTasteReview(decisionId: string): CreativePartnerTasteReviewV1 | null;
  /**
   * Binds the photo to the assignment: explicit first submission or Continue From This Photo; never
   * on document-open alone. MAGIC1 S1: the costly part — reading the photo back and identifying it —
   * is prepared in the background while Ask is open on a photo (on open and after each photo change),
   * so this call normally only binds. A call while that preparation is in flight awaits it instead of
   * starting a second; a preparation for a photo that has since changed is discarded, never bound.
   * `source` says the photo, not the request, was refused (see `CreativePartnerSourceRefusalDetailV1`).
   * `wanted` turns false when the person stops the request; a photo check still running then ends at once.
   */
  admitSource(expectedDocument: Document, wanted?: () => boolean): Promise<Readonly<{ code: 'admitted' }> | Readonly<CreativeAssignmentRefusedV1 & Partial<CreativePartnerSourceRefusalDetailV1>>>;
  /**
   * True when the bound photo and the live one differ only by editor selection steps. A selection marks the area
   * to change, so the host admits the live photo itself instead of waiting for Continue From This Photo.
   */
  selectionOnlyChange?(): boolean;
  /** True while the browser graphics context is lost and waiting to return. */
  contextLost?(): boolean;
  /** True once a lost graphics context has returned, so the host takes the restored photo up on its own. */
  contextRestored?(): boolean;
  /** MAGIC1 T — see `CreativePartnerSelectedAreaControlsV1`. Optional only for fakes; the canvas host always provides it. */
  readonly selectedArea?: CreativePartnerSelectedAreaControlsV1;
  /**
   * MAGIC1 S3 — see `CreativePartnerAuditionV1`. Only whole-photo graphs; anything else refuses
   * `unsupported`. Optional only so existing session fakes outside the canvas still type-check; the
   * canvas host always provides it (and `captureBeforeImage`).
   */
  audition?(graph: CreativeAssignmentGraphV1, options?: Readonly<{ presentation?: TransientDocumentPreviewPresentation; text?: string }>): Promise<CreativePartnerAuditionV1 | CreativeAssignmentRefusedV1>;
  /** Compiles, in the renderer's idle time, what a first draft of `graph` would draw with. Draws and shows nothing. */
  warmAudition?(graph: CreativeAssignmentGraphV1): void;
  /** Cached current-photo estimates only; this read never samples or waits (ADR 0103). */
  peekPhotoStatistics?(): PhotoStatistics | null;
  subscribePhotoStatistics?(listener: () => void): () => void;
  /** Content-addressed visual identity of the live photo for Ask starter thumbnails; null when unavailable or mid-edit. */
  peekStarterThumbnailKey?(): string | null;
  /** Renders small local look thumbnails from one downscaled source without mutating document, History, or source witnesses. */
  renderStarterThumbnails?(job: CreativePartnerStarterThumbnailsJobV1): Promise<void>;
  /**
   * The whole photo with the on-device version of `text` applied, as an image URL at `longEdge` pixels, rendered
   * off-screen for display only: no document, History, canvas or Keep is touched. Null when it cannot be drafted.
   */
  renderQuickVersion?(text: string, longEdge: number, signal: AbortSignal): Promise<string | null>;
  /** MAGIC1 S3 — see `CreativePartnerBeforeImageV1`. */
  captureSpotlight?(frameId: string, signal: AbortSignal): Promise<AskSpotlightImage | null>;
  captureBeforeImage?(signal?: AbortSignal): Promise<CreativePartnerBeforeImageV1 | CreativeAssignmentRefusedV1>;
  /** Detached native values of the kept whole-photo nodes, including their original pixel units. */
  readKeptLookEffects?(): readonly import('@/model/AdjustmentNode').AdjustmentNode[] | null;
  /** Repositions the active whole-photo crop draft while keeping its dimensions and aspect ratio. */
  repositionCrop?(position: Readonly<{ x: number; y: number }>): boolean;
  /** The graph these words would leave the open draft with, read on this device; it changes nothing. See the coordinator's port. */
  previewLocalWords?(text: string): CreativeAssignmentGraphV1 | null;
  /** The available alternative for the current checked square draft, using source-bound product bounds. */
  peekSquareCropChoice?(): SquareCropChoiceV1 | null;
  /** See the assignment controller's `refersToKeep`, `peekRestorableKeep` and `restoreUndoneKeep`. */
  refersToKeep?(text: string): boolean;
  peekRestorableKeep?(): import('@/lib/automation/agent/creativePartner/assignmentPorts').CreativeAssignmentRestorableKeepV1 | null;
  /** A Keep with a marked area resolves later: its area is bound afresh to the restored photo first. */
  restoreUndoneKeep?(snapshot: import('@/lib/automation/agent/creativePartner/assignmentPorts').CreativeAssignmentRestorableKeepV1 | null): boolean | Promise<boolean>;
  /** See the assignment controller's `rememberEarlierKeep`. */
  rememberEarlierKeep?(read: (() => import('@/lib/automation/agent/creativePartner/intentCompiler').CreativeAssignmentEarlierKeepV1 | null) | null): void;
  /** Consumes only the exact live review prepared by the private native host. */
  keep(review: CreativeAssignmentPublicationReviewV1): Promise<CreativePartnerKeepOutcomeV1>;
  createRegionReview(): CreativePartnerRegionReviewV1 | null;
  markRegion(review: CreativePartnerRegionReviewV1): Promise<boolean>;
  cancelRegionMark(review: CreativePartnerRegionReviewV1): boolean;
  cancelRegionReview(review: CreativePartnerRegionReviewV1): void;
  /** Ends this assignment; collapsing Ask only detaches its presentation. */
  dispose(): void;
}
