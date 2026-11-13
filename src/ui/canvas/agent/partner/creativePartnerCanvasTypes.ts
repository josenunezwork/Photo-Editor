import type { CreativeAssignmentClientV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type {
  CreativeAssignmentPublicationOutcomeV1,
  CreativeAssignmentPublicationReviewV1,
  CreativeAssignmentRefusedV1,
  CreativeAssignmentRefusalV1,
  CreativeAssignmentAllowanceV1, ProjectContextManifestV1, ContextDependencyV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerProviderV1, CreativePartnerSharingScopeV1, CreativePartnerProviderImageV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import type { TastePreviewV1 } from '@/ui/automation/agentRun/creative/partner/taste/tastePresentationTypes';
import type { DemonstrationWorkspaceControllerV1 } from '@/ui/automation/agentRun/creative/partner/demonstration/demonstrationWorkspaceController';
import type { ContextRecoveryControlsV1, ProjectContextAdmissionV1, ProjectContextControllerOptions } from '@/ui/automation/agentRun/creative/partner/context/projectContextController';
import type { Document } from '@/model/Document';
import type { RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import type { ReviewedAreasControlsV1 } from '@/ui/automation/agentRun/creative/partner/regions/reviewedAreasTypes';

export interface CreativePartnerRegionReviewV1 {
  readonly decisionId: string;
  readonly controller: RegionReviewControllerV1;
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
 * The Canvas owns admission, native frames and the one Keep closure. The Ask
 * host can request these specific actions but never receives a resource bridge,
 * source witness, execution grant or general document mutation function.
 */
export interface CreativePartnerCanvasSessionV1 {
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
   * Explicit first submission or Continue From This Photo; never on document-open alone. `source: 'translucent'`
   * (UX14 A) says the photo, not the request, was refused: it has transparent pixels the on-device proof cannot cover.
   */
  admitSource(expectedDocument: Document): Promise<Readonly<{ code: 'admitted' }> | Readonly<CreativeAssignmentRefusedV1 & { source?: 'translucent' }>>;
  /** Consumes only the exact live review prepared by the private native host. */
  keep(review: CreativeAssignmentPublicationReviewV1): Promise<CreativeAssignmentPublicationOutcomeV1>;
  createRegionReview(): CreativePartnerRegionReviewV1 | null;
  markRegion(review: CreativePartnerRegionReviewV1): Promise<boolean>;
  cancelRegionMark(review: CreativePartnerRegionReviewV1): boolean;
  cancelRegionReview(review: CreativePartnerRegionReviewV1): void;
  /** Ends this assignment; collapsing Ask only detaches its presentation. */
  dispose(): void;
}
