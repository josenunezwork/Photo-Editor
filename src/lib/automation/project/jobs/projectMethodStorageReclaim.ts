// Read-only accounting of the prepared results (method candidates) held in the Jobs database: how many bytes
// could be freed, for which reason, and what a person would lose by freeing them. Nothing here deletes or
// writes; freeing stored results is a separate, owner-approved step (docs/adr, "storage reclaim").
import { PROJECT_METHOD_JOB_KIND, type ProjectMethodSourceHead } from './projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from './types';

/** Priority order: a prepared result is counted under the first reason that applies to it, and only once. */
export const PROJECT_METHOD_STORAGE_RECLAIM_REASONS = ['project-deleted', 'job-ended', 'kept', 'superseded'] as const;
export type ProjectMethodStorageReclaimReason = typeof PROJECT_METHOD_STORAGE_RECLAIM_REASONS[number];

/** What a person gives up when results held for this reason are freed. */
export const PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE: Readonly<Record<ProjectMethodStorageReclaimReason, string>> = {
  'project-deleted': 'The project was deleted, so these prepared results can no longer be kept.',
  'job-ended': 'The run stopped before finishing. Its prepared results are dropped, and a new run prepares those photos again.',
  kept: 'After Undo, this photo is prepared again before it can be kept.',
  superseded: 'A newer run already holds a prepared result for the same photo, so only the older copy is dropped.',
};

/** Why bytes that are not reclaimable are held back. */
export type ProjectMethodStorageHeldCause = 'active-job' | 'keep-in-flight' | 'ready';

export type ProjectMethodStorageReclaimJob = Pick<AutomationJobRecord, 'id' | 'createdAt' | 'status' | 'plan'>
  & { readonly lease?: AutomationJobRecord['lease'] };
export type ProjectMethodStorageReclaimItem = Pick<AutomationJobItem, 'ordinal' | 'documentRefId' | 'methodResult' | 'methodKeep'>;

export interface ProjectMethodStorageReclaimInput {
  readonly jobs: readonly ProjectMethodStorageReclaimJob[];
  readonly itemsByJob: ReadonlyMap<string, readonly ProjectMethodStorageReclaimItem[]>;
  /** Project id to the `createdAt` of the project that currently holds that id. A recreated project has a new one. */
  readonly liveProjects: ReadonlyMap<string, number>;
  /** Optional live project id to display name; applied only to jobs matching that live project incarnation. */
  readonly projectNames?: ReadonlyMap<string, string>;
  readonly now: number;
}

export interface ProjectMethodStorageReclaimRow {
  readonly reason: ProjectMethodStorageReclaimReason;
  readonly jobId: string;
  readonly projectId: string;
  /** Live project display name when known; omitted for deleted or recreated projects. */
  readonly projectName?: string;
  /** Look display name from the run's stored Look version or recipe snapshot, when known. */
  readonly lookName?: string;
  readonly ordinals: readonly number[];
  readonly bytes: number;
  readonly consequence: string;
}

export interface ProjectMethodStorageClassification {
  readonly generatedAt: number;
  /** Sum of `methodResult.storageBytes` over every readable item; equals `keepBytes` plus every reclaimable row. */
  readonly totalBytes: number;
  readonly keepBytes: number;
  readonly keepByCause: Readonly<Record<ProjectMethodStorageHeldCause, number>>;
  readonly reclaimableBytes: number;
  readonly reclaimable: readonly ProjectMethodStorageReclaimRow[];
  readonly byReason: Readonly<Record<ProjectMethodStorageReclaimReason, number>>;
}

type Verdict = ProjectMethodStorageReclaimReason | ProjectMethodStorageHeldCause;

interface Entry {
  readonly job: ProjectMethodStorageReclaimJob;
  readonly projectId: string;
  readonly projectName?: string;
  readonly lookName?: string;
  readonly item: ProjectMethodStorageReclaimItem;
  readonly bytes: number;
  /** Same project incarnation, photo and source head; null when any of them is unknown. */
  readonly photoKey: string | null;
  verdict: Verdict;
}

function normalizeLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readJobLookName(job: ProjectMethodStorageReclaimJob): string | undefined {
  const versionJson = job.plan.projectMethod?.versionJson;
  if (typeof versionJson === 'string' && versionJson.length > 0) {
    try {
      const parsed = JSON.parse(versionJson) as { definition?: { name?: unknown } } | null;
      const name = normalizeLabel(parsed?.definition?.name);
      if (name) return name;
    } catch { /* Malformed version JSON falls back to the plan's recipe snapshot name. */ }
  }
  return normalizeLabel(job.plan.recipeSnapshot?.name);
}

const isReclaimReason = (verdict: Verdict): verdict is ProjectMethodStorageReclaimReason =>
  (PROJECT_METHOD_STORAGE_RECLAIM_REASONS as readonly string[]).includes(verdict);

/** A job that can still run, resume, or is held by a worker. Its results are never offered, whatever else is true. */
function jobIsActive(job: ProjectMethodStorageReclaimJob): boolean {
  return !!job.lease || job.status === 'queued' || job.status === 'running' || job.status === 'paused' || job.status === 'interrupted';
}

function headKey(head: ProjectMethodSourceHead | undefined): string | null {
  return head ? JSON.stringify([head.headTileDocumentId, head.revisionAtAdd, head.versionCount]) : null;
}

/** Later-created job is newer; the id breaks a tie so the order is total and stable. */
function isNewer(left: ProjectMethodStorageReclaimJob, right: ProjectMethodStorageReclaimJob): boolean {
  return left.createdAt !== right.createdAt ? left.createdAt > right.createdAt : left.id > right.id;
}

/**
 * Sorts every prepared result into "could be freed" (with one reason) or "held back". The rules err toward
 * holding back: an unknown Keep state, an unknown source head or an unsettled job never makes a result reclaimable.
 */
export function classifyProjectMethodStorage(input: ProjectMethodStorageReclaimInput): ProjectMethodStorageClassification {
  const entries: Entry[] = [];
  const seenCandidates = new Set<string>();
  for (const job of input.jobs) {
    const scope = job.plan.kind === PROJECT_METHOD_JOB_KIND ? job.plan.projectMethod : undefined;
    const projectId = job.plan.target.kind === 'project' ? job.plan.target.projectId : null;
    const active = jobIsActive(job);
    const projectLive = !!scope && projectId !== null && input.liveProjects.get(projectId) === scope.projectCreatedAt;
    const projectName = projectLive
      ? normalizeLabel(input.projectNames?.get(projectId))
        ?? (job.plan.target.kind === 'project' ? normalizeLabel(job.plan.target.projectName) : undefined)
      : undefined;
    const lookName = readJobLookName(job);
    for (const item of input.itemsByJob.get(job.id) ?? []) {
      const result = item.methodResult;
      if (!result || seenCandidates.has(result.candidateId)) continue;
      seenCandidates.add(result.candidateId);
      const target = scope?.targets[item.ordinal];
      const head = target?.documentRefId === item.documentRefId
        ? headKey(result.sourceHead ?? target) : null;
      const keep = item.methodKeep?.state;
      let verdict: Verdict = 'ready';
      if (active || !scope || projectId === null) verdict = active ? 'active-job' : 'ready';
      // An intent, undo-intent or uncertain Keep still reads its prepared result to settle.
      else if (keep === 'intent' || keep === 'undo-intent' || keep === 'uncertain') verdict = 'keep-in-flight';
      else if (!projectLive) verdict = 'project-deleted';
      else if (job.status === 'failed' || job.status === 'cancelled') verdict = 'job-ended';
      else if (keep === 'kept') verdict = 'kept';
      entries.push({
        job, projectId: projectId ?? '', projectName, lookName, item, bytes: result.storageBytes, verdict,
        photoKey: scope && projectId !== null && head !== null
          ? JSON.stringify([projectId, scope.projectCreatedAt, item.documentRefId, head]) : null,
      });
    }
  }

  // Only a result that is itself staying (ready to keep, in a finished job of a live project) can supersede
  // an older one, so freeing every listed row always leaves the newest prepared result for a photo in place.
  const newestReady = new Map<string, Entry>();
  for (const entry of entries) {
    if (entry.verdict !== 'ready' || entry.photoKey === null || entry.job.status !== 'succeeded') continue;
    const current = newestReady.get(entry.photoKey);
    if (!current || isNewer(entry.job, current.job)) newestReady.set(entry.photoKey, entry);
  }
  for (const entry of entries) {
    if (entry.verdict !== 'ready' || entry.photoKey === null || entry.job.status !== 'succeeded') continue;
    const newest = newestReady.get(entry.photoKey);
    if (newest && newest !== entry && newest.job.id !== entry.job.id && isNewer(newest.job, entry.job)) entry.verdict = 'superseded';
  }

  const byReason: Record<ProjectMethodStorageReclaimReason, number> = { 'project-deleted': 0, 'job-ended': 0, kept: 0, superseded: 0 };
  const keepByCause: Record<ProjectMethodStorageHeldCause, number> = { 'active-job': 0, 'keep-in-flight': 0, ready: 0 };
  const rows = new Map<string, { reason: ProjectMethodStorageReclaimReason; jobId: string; projectId: string; projectName?: string; lookName?: string; ordinals: number[]; bytes: number }>();
  let totalBytes = 0;
  for (const entry of entries) {
    totalBytes += entry.bytes;
    const verdict = entry.verdict;
    if (!isReclaimReason(verdict)) { keepByCause[verdict] += entry.bytes; continue; }
    byReason[verdict] += entry.bytes;
    const key = JSON.stringify([verdict, entry.job.id]);
    const row = rows.get(key) ?? {
      reason: verdict, jobId: entry.job.id, projectId: entry.projectId,
      projectName: entry.projectName, lookName: entry.lookName, ordinals: [], bytes: 0,
    };
    row.ordinals.push(entry.item.ordinal);
    row.bytes += entry.bytes;
    rows.set(key, row);
  }
  const order = (reason: ProjectMethodStorageReclaimReason): number => PROJECT_METHOD_STORAGE_RECLAIM_REASONS.indexOf(reason);
  const reclaimable = [...rows.values()]
    .sort((left, right) => order(left.reason) - order(right.reason) || (left.jobId < right.jobId ? -1 : left.jobId > right.jobId ? 1 : 0))
    .map((row): ProjectMethodStorageReclaimRow => ({
      reason: row.reason, jobId: row.jobId, projectId: row.projectId,
      ...(row.projectName ? { projectName: row.projectName } : {}),
      ...(row.lookName ? { lookName: row.lookName } : {}),
      ordinals: [...row.ordinals].sort((left, right) => left - right),
      bytes: row.bytes,
      consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE[row.reason],
    }));
  const reclaimableBytes = reclaimable.reduce((sum, row) => sum + row.bytes, 0);
  return { generatedAt: input.now, totalBytes, keepBytes: totalBytes - reclaimableBytes, keepByCause, reclaimableBytes, reclaimable, byReason };
}

/** The two Jobs-database reads the report needs. Both open read-only transactions. */
export interface ProjectMethodStorageReclaimDatabase {
  list(): Promise<{ jobs: ProjectMethodStorageReclaimJob[]; corruptCount: number }>;
  listItems(jobId: string): Promise<{ items: ProjectMethodStorageReclaimItem[]; corruptCount: number }>;
}

export interface ProjectMethodStorageReclaimPorts {
  readonly database: ProjectMethodStorageReclaimDatabase;
  /** Must throw when the Library cannot be read: an empty list would report every project as deleted. */
  readonly loadProjects: () => Promise<readonly { readonly id: string; readonly createdAt: number; readonly name?: string }[]>;
  readonly now: () => number;
}

export interface ProjectMethodStorageReclaimReport extends ProjectMethodStorageClassification {
  /** Records that could not be decoded. Their prepared results are in neither total: they are not offered. */
  readonly unreadable: { readonly jobs: number; readonly items: number };
}

async function defaultPorts(): Promise<ProjectMethodStorageReclaimPorts> {
  const [{ automationJobsDatabase }, { loadProjectsStrict }] = await Promise.all([import('./database'), import('@/lib/library/libraryDbLazyReads')]);
  return { database: automationJobsDatabase, loadProjects: loadProjectsStrict, now: () => Date.now() };
}

/**
 * Gathers jobs, their items and the live projects through the public readers and classifies them. It calls no
 * mutating method. Jobs are read before projects so a project created meanwhile is never mistaken for a deleted
 * one; the reads are still separate transactions, so a later delete step must classify again inside its own.
 */
export async function projectMethodStorageReclaimReport(ports?: ProjectMethodStorageReclaimPorts): Promise<ProjectMethodStorageReclaimReport> {
  const { database, loadProjects, now } = ports ?? await defaultPorts();
  const listed = await database.list();
  const jobs = listed.jobs.filter(job => job.plan.kind === PROJECT_METHOD_JOB_KIND);
  const itemsByJob = new Map<string, readonly ProjectMethodStorageReclaimItem[]>();
  let unreadableItems = 0;
  for (const job of jobs) {
    const result = await database.listItems(job.id);
    itemsByJob.set(job.id, result.items);
    unreadableItems += result.corruptCount;
  }
  const liveProjects = new Map<string, number>();
  const projectNames = new Map<string, string>();
  for (const project of await loadProjects()) {
    liveProjects.set(project.id, project.createdAt);
    const name = normalizeLabel(project.name);
    if (name) projectNames.set(project.id, name);
  }
  return {
    ...classifyProjectMethodStorage({ jobs, itemsByJob, liveProjects, projectNames, now: now() }),
    unreadable: { jobs: listed.corruptCount, items: unreadableItems },
  };
}
