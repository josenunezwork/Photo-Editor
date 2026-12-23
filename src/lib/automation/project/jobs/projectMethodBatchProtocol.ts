import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { CapabilitySandboxSession } from '@/lib/automation/generalImage/capability/capabilityProof';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { MethodSamRequest, MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import type { ProjectPhotoPrepLocator } from '@/lib/library/projectPhotoPrepStore';
import type { BrandMarkPhotoSummary } from '@/lib/marketplace/brandMarks';
import type { PhotoContextInput } from '@/lib/automation/project/context/photoContext';
import type { ProjectMethodMarkError, ProjectMethodSkip } from './projectMethodPrepareItem';
import type { ProjectMethodSourceInput } from './projectMethodSourceReader';
import type { ProjectMethodMaterialization } from './projectMethodCandidate';
import type { EncodedStoredCandidate, StoredHeldPicture } from './projectMethodCandidateCodec';
import type { ProjectMethodCandidateRecord } from './projectMethodTypes';
import type { AutomationJobPlan } from './types';

export interface ProjectMethodWorkerConfig {
  readonly jobId: string;
  readonly plan: AutomationJobPlan;
  readonly markSet: BrandMarkSet | null;
  readonly useBrowserSubject: boolean;
  readonly reviewDrafts?: boolean;
  readonly capabilitySummaries: readonly { readonly id: string; readonly setSummary?: Uint8Array }[];
  /** The run keeps shadow notes: each prepare reply carries the photo's `context` beside its result. */
  readonly photoContext?: boolean;
}

/**
 * Only with `photoContext` configured: the plain values the prepare step reported for this photo (sizes, short codes
 * and the scene class; no pixels). The main thread builds the run's shadow note from it and never reads it for output.
 */
interface WithPhotoContext { readonly context?: PhotoContextInput }

export type ProjectMethodWorkerOutcome =
  /** `heldPicture` is what the Look drew for a photo it then held, compressed where it was drawn. */
  | (ProjectMethodSkip & { readonly heldPicture?: StoredHeldPicture } & WithPhotoContext) | ProjectMethodMarkError
  /** `stored` is the row the worker compressed for `record`; staging re-checks it and older replies omit it. */
  | ({ readonly kind: 'candidate'; readonly record: ProjectMethodCandidateRecord; readonly stored?: EncodedStoredCandidate }
    & WithPhotoContext);

export type ProjectMethodWorkerTask =
  | { readonly kind: 'witness'; readonly source: ProjectMethodSourceInput; readonly cacheBytes: number }
  | { readonly kind: 'brand-summary'; readonly source: Extract<ProjectMethodSourceInput, { kind: 'snapshot' }>; readonly cacheBytes: number }
  | { readonly kind: 'prepare'; readonly source: ProjectMethodSourceInput; readonly ordinal: number; readonly usePairedSam: boolean;
      readonly preparedPhoto?: ProjectPhotoPrepLocator }
  | { readonly kind: 'materialize'; readonly plan: AutomationJobPlan; readonly record: ProjectMethodCandidateRecord };

export type ProjectMethodWorkerResult = ProjectMethodWorkerOutcome
  | { readonly kind: 'brand-summary'; readonly summary: BrandMarkPhotoSummary | null }
  | { readonly kind: 'witness'; readonly witness: MethodSampleWitness | null }
  | { readonly kind: 'materialized'; readonly result: ProjectMethodMaterialization };

type CapabilityPhoto = Parameters<CapabilitySandboxSession['executePhoto']>[0];
type CapabilityResult = Awaited<ReturnType<CapabilitySandboxSession['executePhoto']>>;

export type ProjectMethodWorkerCall =
  | { readonly service: 'model' }
  | { readonly service: 'sam'; readonly request: MethodSamRequest }
  | { readonly service: 'capability'; readonly capabilityId: string; readonly photo: CapabilityPhoto };

export type ProjectMethodWorkerCallValue = MessagePort | MethodSamResponse | CapabilityResult;

export type ProjectMethodWorkerRequest =
  | { readonly kind: 'configure'; readonly config: ProjectMethodWorkerConfig }
  | { readonly kind: 'task'; readonly id: number; readonly task: ProjectMethodWorkerTask }
  | { readonly kind: 'reply'; readonly id: number; readonly callId: number; readonly value: ProjectMethodWorkerCallValue }
  | { readonly kind: 'reply'; readonly id: number; readonly callId: number; readonly error: { readonly message: string; readonly code?: string } }
  | { readonly kind: 'model-failed'; readonly id: number };

export type ProjectMethodWorkerResponse =
  | { readonly kind: 'result'; readonly id: number; readonly result: ProjectMethodWorkerResult }
  | { readonly kind: 'failed'; readonly id: number; readonly error: string }
  | { readonly kind: 'call'; readonly id: number; readonly callId: number; readonly call: ProjectMethodWorkerCall }
  | { readonly kind: 'call-abort'; readonly id: number; readonly callId: number }
  | { readonly kind: 'ports-done'; readonly id: number };

export function projectMethodCandidateTransfers(record: ProjectMethodCandidateRecord): ArrayBuffer[] {
  const { candidate, nativePixels } = record;
  const buffers = [candidate.source.rgba, candidate.mask, candidate.shadowAlpha, candidate.logo?.rgba, candidate.preview.rgba,
    candidate.deferredRaster?.cleanedRgba, nativePixels?.foreground, nativePixels?.alpha].map(view => view?.buffer);
  return [...new Set(buffers)].filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);
}
