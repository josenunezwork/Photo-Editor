import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { CapabilitySandboxSession } from '@/lib/automation/generalImage/capability/capabilityProof';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { MethodSamRequest, MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import type { ProjectPhotoPrepLocator } from '@/lib/library/projectPhotoPrepStore';
import type { BrandMarkPhotoSummary } from '@/lib/marketplace/brandMarks';
import type { ProjectMethodMarkError, ProjectMethodSkip } from './projectMethodPrepareItem';
import type { ProjectMethodSourceInput } from './projectMethodSourceReader';
import type { ProjectMethodCandidateRecord } from './projectMethodTypes';
import type { AutomationJobPlan } from './types';

export interface ProjectMethodWorkerConfig {
  readonly jobId: string;
  readonly plan: AutomationJobPlan;
  readonly markSet: BrandMarkSet | null;
  readonly useBrowserSubject: boolean;
  readonly capabilitySummaries: readonly { readonly id: string; readonly setSummary?: Uint8Array }[];
}

export type ProjectMethodWorkerOutcome = ProjectMethodSkip | ProjectMethodMarkError
  | { readonly kind: 'candidate'; readonly record: ProjectMethodCandidateRecord };

export type ProjectMethodWorkerTask =
  | { readonly kind: 'witness'; readonly source: ProjectMethodSourceInput; readonly cacheBytes: number }
  | { readonly kind: 'brand-summary'; readonly source: Extract<ProjectMethodSourceInput, { kind: 'snapshot' }>; readonly cacheBytes: number }
  | { readonly kind: 'prepare'; readonly source: ProjectMethodSourceInput; readonly ordinal: number; readonly usePairedSam: boolean;
      readonly preparedPhoto?: ProjectPhotoPrepLocator };

export type ProjectMethodWorkerResult = ProjectMethodWorkerOutcome
  | { readonly kind: 'brand-summary'; readonly summary: BrandMarkPhotoSummary | null }
  | { readonly kind: 'witness'; readonly witness: MethodSampleWitness | null };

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
