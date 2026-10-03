import type { ReactNode } from 'react';
import type { ContextDependencyV1, ProjectContextManifestV1, ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentActionAvailabilityV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { ProjectContextSelectionReview } from './useProjectContextSelectionReview';

/** Labels/assets are presentation only. Payloads and dependency identity stay canonical. */
export interface ContextRecordPresentation {
  readonly dependency: ContextDependencyV1;
  readonly payload: ProjectContextPayloadV1;
  readonly savedAtLabel: string;
  readonly referenceLabel: string | null;
  readonly previewUrl: string | null;
  /** Authoritative resolver's explanation, including missing/revoked/unresolved evidence. */
  readonly disposition: ReactNode;
  /** Storage's answer to whether Delete would also destroy this record's preview. */
  readonly ownsPreview?: boolean;
  readonly inspect: CreativeAssignmentActionAvailabilityV1;
  readonly include: CreativeAssignmentActionAvailabilityV1;
  readonly remove: CreativeAssignmentActionAvailabilityV1;
  readonly delete: CreativeAssignmentActionAvailabilityV1;
}

export interface ContextRecordCardProps {
  readonly record: ContextRecordPresentation;
  readonly included: boolean;
  readonly consumed: boolean;
  readonly selection?: Readonly<{ selected: boolean; enabled: boolean; onChange: (selected: boolean) => void }>;
  readonly onInspect: (dependency: ContextDependencyV1) => void;
  readonly onSetIncluded: (dependency: ContextDependencyV1, included: boolean) => void;
  readonly onDelete: (dependency: ContextDependencyV1, activation?: Readonly<{ trigger: HTMLButtonElement; detail: 0 }>) => void;
}

export interface AskContextPanelProps {
  readonly projectId: string | null;
  readonly records: readonly ContextRecordPresentation[];
  /** CP12 current selection; no manifest means no admitted inclusion. */
  readonly includedManifest: ProjectContextManifestV1 | null;
  /** Manifest identity for the displayed draft's explicit selected context. */
  readonly consumedManifest: ProjectContextManifestV1 | null;
  /** Actual supported clause provenance; selection alone never proves use. */
  readonly consumedDependencies?: readonly ContextDependencyV1[];
  /** Storage's content-free Forget fence; an empty list alone never implies it. */
  readonly forgotten?: boolean;
  readonly currentness: CreativeAssignmentActionAvailabilityV1;
  readonly showStartFresh?: boolean;
  readonly startFreshAvailability?: CreativeAssignmentActionAvailabilityV1;
  readonly needsContextReset?: boolean;
  readonly startFreshProjectId?: string | null;
  readonly operationStatus?: ReactNode;
  readonly brief?: ReactNode;
  readonly sharing?: ReactNode;
  readonly selection?: ProjectContextSelectionReview;
  readonly onInspect: ContextRecordCardProps['onInspect'];
  readonly onSetIncluded: ContextRecordCardProps['onSetIncluded'];
  readonly onDelete: ContextRecordCardProps['onDelete'];
  readonly onStartFresh: (manifest: ProjectContextManifestV1) => void;
  readonly onStartFreshWithoutContext?: () => void;
  readonly onEditProjectBrief: () => void;
  readonly onReturnToConversation: () => void;
}

export function contextContainsDependency(manifest: ProjectContextManifestV1 | null, projectId: string | null, dependency: ContextDependencyV1): boolean {
  return manifest !== null && manifest.projectId === projectId && contextDependenciesContain(manifest.dependencies, dependency);
}

export function contextDependenciesContain(dependencies: readonly ContextDependencyV1[], dependency: ContextDependencyV1): boolean {
  return dependencies.some(item => item.kind === dependency.kind
    && item.id === dependency.id && item.revision === dependency.revision && item.digest === dependency.digest);
}

/** Equality labels consumption, never authorizes a request or publication. */
export function contextConsumptionIsCurrent(included: ProjectContextManifestV1 | null, consumed: ProjectContextManifestV1 | null): boolean {
  return included !== null && consumed !== null && included.projectId === consumed.projectId
    && included.projectRevision === consumed.projectRevision && included.lifecycleDigest === consumed.lifecycleDigest
    && included.manifestDigest === consumed.manifestDigest;
}
