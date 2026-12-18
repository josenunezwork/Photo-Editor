import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import {
  diffProjectDeliveryState,
  readProjectDeliveryHeads,
  subscribeProjectDeliveryLedger,
  type ProjectDeliveryHeads,
} from '@/lib/library/projectDeliveryLedger';
import {
  projectExportReceiptStatus,
  readProjectExportActivity,
  subscribeProjectExportActivity,
  type ProjectExportReceipt,
} from '@/lib/library/projectExportActivity';
import { withoutSameContent } from '@/lib/library/exportRecord/exportChanged';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useExportRecord } from '@/ui/projects/export-record/useExportRecord';
import { projectCardDocumentSummary } from '@/ui/projects/browserModel';
import { projectDeliverableDocuments, projectDeliveryDiffDocuments } from '@/ui/projects/projectDeliverableDocuments';
import { projectCullWaiting, type ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { useProjectPhotoLookSnapshot } from '@/ui/projects/useProjectPhotoLookStates';
import { useProjectWaiting, type ProjectWaitingInputs } from '@/ui/projects/useProjectWaiting';

/**
 * One status per project for the whole hub, so the hub can count, filter and sort by it and a
 * card that is filtered out or scrolled away does not lose it. Each kind maps one-to-one from the
 * strip the card already shows (`resolveProjectWaitingPair`, then the cull fallback); no new rules.
 */
export const HUB_PROJECT_STATUS_KINDS = ['running', 'stopped', 'review', 'new-photos', 'stale-look', 'cull', 'exported', 'idle'] as const;
export type HubProjectStatusKind = typeof HUB_PROJECT_STATUS_KINDS[number];

export interface HubProjectStatus {
  readonly projectId: string;
  /** A project recreated under the same id is a different project: its old status does not apply. */
  readonly projectCreatedAt: number;
  readonly kind: HubProjectStatusKind;
  /** What the card strip shows first: the waiting signal, else the cull prompt, else nothing. */
  readonly waiting: ProjectWaiting | null;
  readonly secondaryWaiting: ProjectWaiting | null;
}

export type HubProjectStatusSummary = Readonly<Record<HubProjectStatusKind, number>>;

/**
 * True only when this project's newest local export receipt is a full success and every photo's
 * saved version still matches what that export delivered. A partial, failed, stopped or unconfirmed
 * receipt, a missing or older ledger, or any changed or new photo is not "Exported".
 */
export function projectIsExported({ project, documents: allDocuments, receipts, heads, lookStates, sameContent }: {
  project: Pick<LibraryProject, 'id' | 'createdAt'>;
  documents: readonly LibraryDocumentRef[];
  receipts: readonly ProjectExportReceipt[];
  heads: ProjectDeliveryHeads | null;
  /** Held and need-a-check photos are not delivered by an export, so they never take away "Exported". */
  lookStates?: ReadonlyMap<string, ProjectPhotoLookState>;
  /** Photos that would come out the same as they were last written (`useExportRecord`); they do not take away "Exported". */
  sameContent?: ReadonlySet<string>;
}): boolean {
  const documents = projectDeliverableDocuments(allDocuments, lookStates);
  if (documents.length === 0 || !heads) return false;
  const latest = receipts.reduce<ProjectExportReceipt | null>((best, entry) =>
    entry.projectId === project.id && entry.projectCreatedAt === project.createdAt && (!best || entry.at > best.at) ? entry : best, null);
  if (!latest || projectExportReceiptStatus(latest) !== 'complete' || heads.receiptId !== latest.id) return false;
  return withoutSameContent(diffProjectDeliveryState(projectDeliveryDiffDocuments(allDocuments, lookStates, heads), heads).changedOrNew, sameContent ?? new Set()).length === 0;
}

/** Waiting signals win; a project with none is "exported" only when `exported`, else idle. */
export function hubProjectStatusKind(waiting: ProjectWaiting | null, exported = false): HubProjectStatusKind {
  if (!waiting) return exported ? 'exported' : 'idle';
  const { destination } = waiting;
  switch (destination.kind) {
    case 'review':
      return destination.section === 'progress' ? 'running' : destination.section === 'stopped' ? 'stopped' : 'review';
    case 'new-photos': return 'new-photos';
    case 'stale-look': return 'stale-look';
    case 'cull': return 'cull';
  }
}

export function summarizeProjectStatuses(statuses: Iterable<HubProjectStatus>): HubProjectStatusSummary {
  const counts = Object.fromEntries(HUB_PROJECT_STATUS_KINDS.map(kind => [kind, 0])) as Record<HubProjectStatusKind, number>;
  for (const status of statuses) counts[status.kind] += 1;
  return counts;
}

interface HubProjectStatusState {
  readonly statuses: Readonly<Record<string, HubProjectStatus>>;
}

export const useHubProjectStatusStore = create<HubProjectStatusState>(() => ({ statuses: {} }));

function publishStatus(status: HubProjectStatus) {
  useHubProjectStatusStore.setState(state => ({ statuses: { ...state.statuses, [status.projectId]: status } }));
}

function retractStatus(projectId: string, projectCreatedAt: number) {
  useHubProjectStatusStore.setState(state => {
    if (state.statuses[projectId]?.projectCreatedAt !== projectCreatedAt) return state;
    const { [projectId]: _removed, ...rest } = state.statuses;
    return { statuses: rest };
  });
}

/** The stored status of this exact project, or null before its probe has reported. */
export function useHubProjectStatus(project: Pick<LibraryProject, 'id' | 'createdAt'>): HubProjectStatus | null {
  const status = useHubProjectStatusStore(state => state.statuses[project.id]);
  return status && status.projectCreatedAt === project.createdAt ? status : null;
}

/** Every reported status and their counts per kind, for hub rollups. */
export function useHubProjectStatuses(): { statuses: readonly HubProjectStatus[]; summary: HubProjectStatusSummary } {
  const record = useHubProjectStatusStore(state => state.statuses);
  return useMemo(() => {
    const statuses = Object.values(record);
    return { statuses, summary: summarizeProjectStatuses(statuses) };
  }, [record]);
}

const subscribeExportSources = (listener: () => void) => {
  const offActivity = subscribeProjectExportActivity(listener);
  const offLedger = subscribeProjectDeliveryLedger(listener);
  return () => { offActivity(); offLedger(); };
};

function useProjectExported(project: LibraryProject): boolean {
  const receipts = useSyncExternalStore(subscribeExportSources, readProjectExportActivity, readProjectExportActivity);
  const read = () => readProjectDeliveryHeads(project.id, project.createdAt);
  const heads = useSyncExternalStore(subscribeExportSources, read, read);
  const { states } = useProjectPhotoLookSnapshot(project);
  const { sameContent } = useExportRecord(project, project.documents);
  return useMemo(
    () => projectIsExported({ project, documents: project.documents, receipts, heads, lookStates: states, sameContent }),
    [project, receipts, heads, states, sameContent],
  );
}

function useReportStatus(project: LibraryProject, waiting: ProjectWaiting | null, secondaryWaiting: ProjectWaiting | null) {
  const cull = useMemo(
    () => projectCullWaiting(projectCardDocumentSummary(project.documents), project.documents.length),
    [project.documents],
  );
  const primary = waiting ?? cull;
  const exported = useProjectExported(project);
  const status: HubProjectStatus = {
    projectId: project.id,
    projectCreatedAt: project.createdAt,
    kind: hubProjectStatusKind(primary, exported),
    waiting: primary,
    secondaryWaiting,
  };
  // The hook builds fresh objects on many renders; publish only when the content changes.
  const key = JSON.stringify(status);
  useEffect(() => {
    publishStatus(JSON.parse(key) as HubProjectStatus);
  }, [key]);
  useEffect(() => () => retractStatus(project.id, project.createdAt), [project.id, project.createdAt]);
}

function WaitingProbe({ project, inputs }: { project: LibraryProject; inputs: ProjectWaitingInputs }) {
  const { waiting, secondaryWaiting } = useProjectWaiting(project, inputs);
  useReportStatus(project, waiting, secondaryWaiting);
  return null;
}

function CullProbe({ project }: { project: LibraryProject }) {
  useReportStatus(project, null, null);
  return null;
}

/**
 * Renders one invisible probe per project. A project with Looks or runs runs the card's waiting hook,
 * exactly as its card used to; any other project only has the cull prompt, as on its card.
 */
export function ProjectStatusProbes({ projects, jobsByProject, lookLabels }: {
  projects: readonly LibraryProject[];
  jobsByProject: ReadonlyMap<string, readonly AutomationJobRecord[]>;
  lookLabels: ReadonlyMap<string, readonly ProjectLookLabel[]> | undefined;
}) {
  return <>{projects.map(project => {
    const jobs = jobsByProject.get(project.id);
    const looks = lookLabels?.get(project.id);
    return jobs?.length || looks?.length
      ? <WaitingProbe inputs={{ jobs, looks }} key={`${project.id}:${project.createdAt}:waiting`} project={project} />
      : <CullProbe key={`${project.id}:${project.createdAt}:cull`} project={project} />;
  })}</>;
}
