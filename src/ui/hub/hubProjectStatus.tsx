import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import {
  diffProjectDeliveryState,
  type ProjectDeliveryHeads,
} from '@/lib/library/projectDeliveryLedger';
import {
  projectExportReceiptStatus,
  type ProjectExportReceipt,
} from '@/lib/library/projectExportActivity';
import { withoutSameContent } from '@/lib/library/exportRecord/exportChanged';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useExportRecord } from '@/ui/projects/export-record/useExportRecord';
import { projectCardDocumentSummary } from '@/ui/projects/browserModel';
import { projectNextStep, projectStageParts, sortingIsNext, type ProjectStage } from '@/ui/projects/overview/projectOverview';
import { projectNextStepWords } from '@/ui/projects/overview/projectOverviewCopy';
import { useProjectOverview } from '@/ui/projects/overview/useProjectOverview';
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
  /** Absent or null until the records it counts are read. */
  readonly standing?: HubProjectStanding | null;
}

export type HubProjectStatusSummary = Readonly<Record<HubProjectStatusKind, number>>;

/**
 * True only when this project's newest local export receipt is a full success and every photo's
 * saved version still matches what that export delivered. A partial, failed, stopped or unconfirmed
 * receipt, a missing or older ledger, or any changed or new photo is not "Exported".
 */
export function projectIsExported({ project, documents: allDocuments, receipts, heads, decisions, sameContent }: {
  project: Pick<LibraryProject, 'id' | 'createdAt'>;
  documents: readonly LibraryDocumentRef[];
  receipts: readonly ProjectExportReceipt[];
  heads: ProjectDeliveryHeads | null;
  /** Held photos and photos left out are not delivered by an export, so they never take away "Exported". */
  decisions: PhotoDecisions;
  /** Photos that would come out the same as they were last written (`useExportRecord`); they do not take away "Exported". */
  sameContent?: ReadonlySet<string>;
}): boolean {
  const documents = projectDeliverableDocuments(allDocuments, decisions);
  if (documents.length === 0 || !heads) return false;
  const latest = receipts.reduce<ProjectExportReceipt | null>((best, entry) =>
    entry.projectId === project.id && entry.projectCreatedAt === project.createdAt && (!best || entry.at > best.at) ? entry : best, null);
  if (!latest || projectExportReceiptStatus(latest) !== 'complete' || heads.receiptId !== latest.id) return false;
  return withoutSameContent(diffProjectDeliveryState(projectDeliveryDiffDocuments(allDocuments, decisions, heads), heads).changedOrNew, sameContent ?? new Set()).length === 0;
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

/** What a tile draws from the project's overview: plain values, so the status can be compared as text. */
export interface HubProjectStanding {
  readonly counts: Readonly<Record<ProjectStage, number>>;
  /** The same photos counted once each, for the bar; null when delivery counts are unknown (unrecorded interrupted export). */
  readonly parts: Readonly<Record<ProjectStage, number>> | null;
  /** The next step where no waiting item says it; null when there is none to say. */
  readonly nextStep: string | null;
}

function useProjectStanding(project: LibraryProject, waiting: ProjectWaiting | null) {
  const looks = useProjectPhotoLookSnapshot(project);
  const { sameContent, writtenByReceipt } = useExportRecord(project, project.documents);
  const { overview, receipt, heads } = useProjectOverview(project, looks, sameContent, writtenByReceipt);
  const cull = useMemo(
    () => projectCullWaiting(projectCardDocumentSummary(project.documents), project.documents.length),
    [project.documents],
  );
  const { states, fixKinds } = looks;
  const exported = useMemo(
    () => projectIsExported({ project, documents: project.documents, receipts: receipt ? [receipt] : [], heads, decisions: { lookStates: states, fixKinds }, sameContent }),
    [project, receipt, heads, states, fixKinds, sameContent],
  );
  const standing = useMemo((): HubProjectStanding | null => {
    if (!overview.looksKnown) return null;
    if (!overview.deliveryKnown) {
      if (waiting || overview.lastExport !== 'interrupted') return null;
      const step = projectNextStep({ overview, waiting, cull });
      const { ids } = overview;
      return step ? {
        counts: { chosen: ids.chosen.size, edited: ids.edited.size, checked: ids.checked.size, delivered: 0 },
        parts: null,
        nextStep: projectNextStepWords(step),
      } : null;
    }
    const step = waiting ? null : projectNextStep({ overview, waiting, cull });
    const { ids } = overview;
    return {
      counts: { chosen: ids.chosen.size, edited: ids.edited.size, checked: ids.checked.size, delivered: ids.delivered.size },
      parts: projectStageParts(ids),
      nextStep: step && step.kind !== 'add' && step.kind !== 'sort' ? projectNextStepWords(step) : null,
    };
  }, [cull, overview, waiting]);
  return { exported, standing, cull: sortingIsNext(overview) ? cull : null };
}

function useReportStatus(project: LibraryProject, waiting: ProjectWaiting | null, secondaryWaiting: ProjectWaiting | null) {
  const { exported, standing, cull } = useProjectStanding(project, waiting);
  const primary = waiting ?? cull;
  const status: HubProjectStatus = {
    projectId: project.id,
    projectCreatedAt: project.createdAt,
    kind: hubProjectStatusKind(primary, exported),
    waiting: primary,
    secondaryWaiting,
    standing,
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

const PROBES_AT_ONCE = 8;

/**
 * How many projects have a probe so far. A probe goes through every photo of its project, so they start once the
 * cards are on screen, a few whenever the page has nothing else to do: a year of projects does not hold up the first.
 */
function useProbedCount(total: number): number {
  const [count, setCount] = useState(() => typeof requestIdleCallback === 'function' ? 0 : Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (count >= total || typeof requestIdleCallback !== 'function') return undefined;
    const id = requestIdleCallback(() => setCount(current => current + PROBES_AT_ONCE), { timeout: 500 });
    return () => cancelIdleCallback(id);
  }, [count, total]);
  return count;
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
  const probed = useProbedCount(projects.length);
  return <>{projects.slice(0, probed).map(project => {
    const jobs = jobsByProject.get(project.id);
    const looks = lookLabels?.get(project.id);
    return jobs?.length || looks?.length
      ? <WaitingProbe inputs={{ jobs, looks }} key={`${project.id}:${project.createdAt}:waiting`} project={project} />
      : <CullProbe key={`${project.id}:${project.createdAt}:cull`} project={project} />;
  })}</>;
}
