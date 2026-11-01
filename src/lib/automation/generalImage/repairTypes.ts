import type { DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import type { GeneralImageCohortFence } from './cohortStoreTypes';
import type { GeneralImageCapture } from './types';

export interface RepairSourceRequest {
  readonly fence: GeneralImageCohortFence;
  readonly itemId: string;
  readonly expectedRevision: number;
}
export interface RepairSourceContext {
  readonly projectId: string;
  readonly goal: string;
  readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[];
  readonly methodHint: Readonly<{ methodId: string; contentDigest: string }>;
  readonly failureReason: string | null;
}
export interface CheckedRepairSource extends RepairSourceRequest {
  readonly manifestDigest: string;
  readonly png: Blob;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly sourcePngDigest: string;
  readonly sourcePixelDigest: string;
  readonly context: RepairSourceContext;
}
export type RepairOpenReason = 'busy' | 'source-unavailable' | 'source-changed' | 'open-failed' | 'capture-unavailable' | 'document-changed' | 'capture-mismatch';
export type OpenGeneralImageRepairSourceResult =
  | Readonly<{ status: 'ready'; owner: DocumentTabTransitionOwner; capture: GeneralImageCapture; context: RepairSourceContext; isCurrent: () => boolean }>
  | Readonly<{ status: 'opened-without-capture'; owner: DocumentTabTransitionOwner; reason: RepairOpenReason }>
  | Readonly<{ status: 'not-opened'; reason: RepairOpenReason }>;
