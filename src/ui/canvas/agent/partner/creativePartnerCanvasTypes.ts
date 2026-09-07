import type { CreativeAssignmentClientV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type {
  CreativeAssignmentPublicationOutcomeV1,
  CreativeAssignmentPublicationReviewV1,
  CreativeAssignmentRefusedV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { Document } from '@/model/Document';
import type { RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';

export interface CreativePartnerRegionReviewV1 {
  readonly decisionId: string;
  readonly controller: RegionReviewControllerV1;
}

/**
 * The Canvas owns admission, native frames and the one Keep closure. The Ask
 * host can request these specific actions but never receives a resource bridge,
 * source witness, execution grant or general document mutation function.
 */
export interface CreativePartnerCanvasSessionV1 {
  readonly client: CreativeAssignmentClientV1;
  /** Explicit first submission or Continue From This Photo; never on document-open alone. */
  admitSource(expectedDocument: Document): Promise<Readonly<{ code: 'admitted' }> | CreativeAssignmentRefusedV1>;
  /** Consumes only the exact live review prepared by the private native host. */
  keep(review: CreativeAssignmentPublicationReviewV1): Promise<CreativeAssignmentPublicationOutcomeV1>;
  createRegionReview(): CreativePartnerRegionReviewV1 | null;
  markRegion(review: CreativePartnerRegionReviewV1): Promise<boolean>;
  cancelRegionReview(review: CreativePartnerRegionReviewV1): void;
  /** Ends this assignment; collapsing Ask only detaches its presentation. */
  dispose(): void;
}
