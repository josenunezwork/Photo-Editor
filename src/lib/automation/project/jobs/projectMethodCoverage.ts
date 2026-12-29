import { matchesProjectPhotoHead, photoReplacementEpoch, postReplaceTileDocumentIds, readPhotoReplacement } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { installedLocalMethodCatalog, localMethodCapabilitiesMatch } from '@/lib/automation/generalImage/methodLocalCompatibility';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { AutomationJobsDatabase } from './database';
import { PROJECT_METHOD_JOB_KIND, projectMethodRunIsLive, type ProjectMethodKeepJournal, type ProjectMethodTarget } from './projectMethodTypes';
import { projectMethodItemHasStaleLook } from './projectMethodStaleResult';
import { isTerminalAutomationJob, type AutomationJobItem, type AutomationJobRecord } from './types';

export interface ProjectMethodCoverage {
  readonly kept: number;
  readonly prepared: number;
  readonly total: number;
  readonly newPhotoIds: readonly string[];
}

export interface ProjectMethodCoverageQuery {
  readonly methodId: string;
  readonly contentDigest?: string;
  readonly currentVersion?: GeneralImageMethodVersion;
}

type ParseStoredMethodVersion = (value: unknown) => GeneralImageMethodVersion | null;

function readJobLookVersion(
  job: AutomationJobRecord,
  parseStoredVersion: ParseStoredMethodVersion,
): {
  readonly contentDigest: string;
  readonly version: GeneralImageMethodVersion | null;
} | null {
  const versionJson = job.plan.projectMethod?.versionJson;
  if (!versionJson) return null;
  try {
    const raw: unknown = JSON.parse(versionJson);
    const version = parseStoredVersion(raw);
    if (version) return { contentDigest: version.contentDigest, version };
    if (raw && typeof raw === 'object' && 'contentDigest' in raw
      && typeof (raw as { contentDigest?: unknown }).contentDigest === 'string'
      && (raw as { contentDigest: string }).contentDigest.length > 0) {
      return { contentDigest: (raw as { contentDigest: string }).contentDigest, version: null };
    }
  } catch { /* Malformed version JSON cannot match a current look digest. */ }
  return null;
}

export function projectMethodPhotos(project: LibraryProject): LibraryDocumentRef[] {
  const counts = new Map<string, number>();
  for (const ref of project.documents) counts.set(ref.id, (counts.get(ref.id) ?? 0) + 1);
  return project.documents.filter(ref => ref.source.kind !== 'placeholder' && counts.get(ref.id) === 1);
}

export function projectMethodJobs(jobs: readonly AutomationJobRecord[], project: Pick<LibraryProject, 'id' | 'createdAt'>): AutomationJobRecord[] {
  return jobs.filter(({ plan }) => plan.kind === PROJECT_METHOD_JOB_KIND && plan.target.kind === 'project'
    && plan.target.projectId === project.id && plan.projectMethod?.projectCreatedAt === project.createdAt);
}

/** Coverage leaves untried and changed heads eligible. Arrival copy also needs evidence that a photo arrived after a run. */
export function projectMethodArrivalPhotoIds(
  photos: readonly LibraryDocumentRef[],
  jobs: readonly AutomationJobRecord[],
  methodId?: string,
): ReadonlySet<string> {
  let firstRunAt = Infinity;
  const lastTargetedAt = new Map<string, number>();
  for (const job of jobs) {
    if (!Number.isFinite(job.createdAt) || (methodId !== undefined && job.plan.recipeId !== methodId)) continue;
    firstRunAt = Math.min(firstRunAt, job.createdAt);
    for (const target of job.plan.projectMethod?.targets ?? []) {
      const previous = lastTargetedAt.get(target.documentRefId) ?? -Infinity;
      lastTargetedAt.set(target.documentRefId, Math.max(previous, job.createdAt));
    }
  }
  const arrivals = new Set<string>();
  if (!Number.isFinite(firstRunAt)) return arrivals;
  for (const photo of photos) {
    const replacement = readPhotoReplacement(photo);
    // The replacement archives the prior head at the time the new original is installed.
    const replacedAt = replacement && (replacement.lineage?.activeEpoch ?? 1) > 0
      ? photo.versions?.find(version => version.id === replacement.archivedVersionId)?.savedAt : undefined;
    const arrivedAt = Math.max(photo.addedAt, replacedAt ?? -Infinity);
    // Once included in a run, later ordinary edits make the photo eligible to try again.
    if (arrivedAt > Math.max(firstRunAt, lastTargetedAt.get(photo.id) ?? -Infinity)) arrivals.add(photo.id);
  }
  return arrivals;
}

export const ATTEMPTED = 1, PREPARED = 2, KEPT = 3;

interface PhotoReplacementLineageState {
  readonly activeEpoch: number;
  readonly tileDocumentIds: ReadonlySet<string> | null;
}

function readPhotoReplacementLineageState(ref: LibraryDocumentRef): PhotoReplacementLineageState {
  return {
    activeEpoch: photoReplacementEpoch(ref),
    tileDocumentIds: postReplaceTileDocumentIds(ref),
  };
}

/**
 * A finished Keep covers the photo across later looks, manual saves, and version
 * evictions within the same replacement epoch; only a photo head in a different
 * replacement epoch uncovers it. Legacy receipts without `replacementEpoch` fall
 * back to active-epoch snapshot tile membership.
 */
export function projectItemKeptCoversPhoto(
  keep: ProjectMethodKeepJournal | undefined,
  target: ProjectMethodTarget | undefined,
  ref: LibraryDocumentRef,
  lineage: PhotoReplacementLineageState = readPhotoReplacementLineageState(ref),
): boolean {
  const isKept = keep?.state === 'kept'
    || ((keep?.state === 'undo-intent' || keep?.state === 'uncertain')
      && Boolean(keep.publication)
      && ref.source.kind === 'snapshot'
      && ref.source.tileDocumentId === keep.publication!.headTileDocumentId);
  if (!isKept) return false;
  if (!lineage.tileDocumentIds) return true;
  const keepEpoch = keep?.publication?.replacementEpoch;
  if (keepEpoch !== undefined) return keepEpoch === lineage.activeEpoch;
  const publishedTile = keep?.publication?.headTileDocumentId;
  if (publishedTile) return lineage.tileDocumentIds.has(publishedTile);
  return target?.headTileDocumentId != null && lineage.tileDocumentIds.has(target.headTileDocumentId);
}

/**
 * Unkept results (`PREPARED`, `needs-check`, queued) remain valid only while
 * the photo stays on the exact target head and version count that `projectMethodTargetCurrent`
 * requires for Keep; any head or version-shelf change makes the draft stale.
 */
function itemMatchesTargetCurrent(
  target: ProjectMethodTarget | undefined,
  ref: LibraryDocumentRef,
  item?: Pick<AutomationJobItem, 'methodResult' | 'methodFailureSourceHead'>,
): boolean {
  if (!target) return false;
  const head = item?.methodResult?.sourceHead ?? item?.methodFailureSourceHead;
  const tileDocumentId = head ? head.headTileDocumentId : target.headTileDocumentId;
  const revisionAtAdd = head ? head.revisionAtAdd : target.revisionAtAdd;
  const versionCount = head ? head.versionCount : target.versionCount;
  return matchesProjectPhotoHead(ref, { tileDocumentId, revisionAtAdd })
    && (versionCount === undefined || (ref.versions?.length ?? 0) === versionCount);
}

function itemCoverage(
  item: AutomationJobItem,
  target: ProjectMethodTarget | undefined,
  ref: LibraryDocumentRef,
  active: boolean,
  lineage: PhotoReplacementLineageState,
  unkeptAllowed: boolean,
): number {
  const keep = item.methodKeep;
  if (projectItemKeptCoversPhoto(keep, target, ref, lineage)) return KEPT;
  if (!unkeptAllowed) return 0;
  if (!itemMatchesTargetCurrent(target, ref, item)) return 0;
  if (item.status === 'succeeded' && item.methodResult && !keep) return PREPARED;
  if (projectMethodItemHasStaleLook(item)) return 0;
  // An unfinished run already owns its queued targets. A stopped run can leave untouched items in the ledger.
  return active || item.startedAt !== null || keep || item.methodResult ? ATTEMPTED : 0;
}

/** Uses only saved Job metadata. Samples, detached pixels, and source files are never loaded here. */
export async function readProjectMethodStates(project: LibraryProject, methodQueries: readonly (string | ProjectMethodCoverageQuery)[] | null,
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>, signal?: AbortSignal) {
  const photos = projectMethodPhotos(project);
  const states = new Map<string, Map<string, number>>();
  const expectedDigests = new Map<string, string | undefined>();
  const expectedVersions = new Map<string, GeneralImageMethodVersion | undefined>();
  if (methodQueries !== null) {
    for (const query of methodQueries) {
      const methodId = typeof query === 'string' ? query : query.methodId;
      const contentDigest = typeof query === 'string' ? undefined : (query.contentDigest ?? query.currentVersion?.contentDigest);
      const currentVersion = typeof query === 'string' ? undefined : query.currentVersion;
      if (!states.has(methodId)) states.set(methodId, new Map<string, number>());
      if (contentDigest !== undefined) expectedDigests.set(methodId, contentDigest);
      if (currentVersion !== undefined) expectedVersions.set(methodId, currentVersion);
    }
  }
  let loadOnlyRenamed: Promise<(earlier: GeneralImageMethodVersion, later: GeneralImageMethodVersion) => Promise<boolean>> | null = null;
  const refs = new Map(photos.map(ref => [ref.id, ref]));
  const lineageById = new Map(photos.map(ref => [ref.id, readPhotoReplacementLineageState(ref)]));
  const jobs = projectMethodJobs((await database.list()).jobs, project);
  // Load the stored-version parser on demand so the install-precached project screen never statically imports the lazy contracts root.
  const [catalog, parseStoredVersion] = jobs.length > 0
    ? await Promise.all([
        installedLocalMethodCatalog(),
        import('@/lib/automation/generalImage/methodProtocol').then(m => m.parseStoredGeneralImageMethodVersion),
      ])
    : [null, null];
  for (const job of jobs) {
    signal?.throwIfAborted();
    const methodKey = methodQueries === null ? JSON.stringify([job.plan.recipeId, job.plan.recipeVersion]) : job.plan.recipeId;
    let method = states.get(methodKey);
    if (!method && methodQueries === null) { method = new Map(); states.set(methodKey, method); }
    const targets = job.plan.projectMethod!.targets;
    if (!method || !targets.some(target => refs.has(target.documentRefId))) continue;
    const { items, corruptCount } = await database.listItems(job.id);
    if (corruptCount || items.length !== targets.length
      || items.some((item, ordinal) => item.ordinal !== ordinal || item.documentRefId !== targets[ordinal]?.documentRefId)) {
      throw new Error('Project look coverage is unavailable.');
    }
    const active = !isTerminalAutomationJob(job.status);
    const jobVersion = parseStoredVersion ? readJobLookVersion(job, parseStoredVersion) : null;
    const versionCurrent = !jobVersion?.version || !catalog
      || (jobVersion.version.definition.schema === 'general-image-method-v6'
        && localMethodCapabilitiesMatch(jobVersion.version.definition.artifact, catalog));
    const expectedDigest = methodQueries === null ? undefined : expectedDigests.get(methodKey);
    const expectedVersion = methodQueries === null ? undefined : expectedVersions.get(methodKey);
    let digestMatches = expectedDigest === undefined || jobVersion?.contentDigest === expectedDigest;
    if (!digestMatches && expectedVersion && jobVersion?.version
      && expectedVersion.methodId === jobVersion.version.methodId) {
      const before = jobVersion.version.definition;
      const after = expectedVersion.definition;
      const nameChanged = before.name !== after.name
        || (before.schema === 'general-image-method-v6' && after.schema === 'general-image-method-v6'
          && before.artifact.recipe.name !== after.artifact.recipe.name);
      if (nameChanged) {
        // Load on demand so the install-precached project screen never statically imports the lazy project-method chunk.
        loadOnlyRenamed ??= import('./projectMethodKeep').then(m => m.savedLookOnlyRenamed);
        digestMatches = await (await loadOnlyRenamed)(jobVersion.version, expectedVersion);
      }
    }
    const unkeptAllowed = versionCurrent && digestMatches;
    for (const item of items) {
      const ref = refs.get(item.documentRefId);
      if (!ref) continue;
      const lineage = lineageById.get(ref.id)!;
      method.set(ref.id, Math.max(method.get(ref.id) ?? 0, itemCoverage(item, targets[item.ordinal], ref, active, lineage, unkeptAllowed)));
    }
  }
  return { photos, states };
}

export async function readProjectMethodCoverage(project: LibraryProject, methodQueries: readonly (string | ProjectMethodCoverageQuery)[],
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>): Promise<ReadonlyMap<string, ProjectMethodCoverage>> {
  const { photos, states } = await readProjectMethodStates(project, methodQueries, database);
  return new Map([...states].map(([id, coverage]) => {
    let kept = 0, prepared = 0;
    const newPhotoIds = photos.filter(ref => {
      const state = coverage.get(ref.id) ?? 0;
      if (state === KEPT) kept++;
      if (state === PREPARED) prepared++;
      return state === 0;
    }).map(ref => ref.id);
    return [id, { kept, prepared, total: photos.length, newPhotoIds }];
  }));
}

export type ProjectPhotoLookState = 'kept' | 'ready' | 'needs-check' | 'none';

export const LOOK_STATE_RANK: Record<ProjectPhotoLookState, number> = { none: 0, 'needs-check': 1, ready: 2, kept: 3 };
const RANK_TO_LOOK_STATE: readonly ProjectPhotoLookState[] = ['none', 'needs-check', 'ready', 'kept'];

function itemLookStateRank(
  item: AutomationJobItem,
  target: ProjectMethodTarget | undefined,
  ref: LibraryDocumentRef,
  active: boolean,
  lineage: PhotoReplacementLineageState,
  unkeptAllowed: boolean,
): number {
  const keep = item.methodKeep;
  if (projectItemKeptCoversPhoto(keep, target, ref, lineage)) {
    return LOOK_STATE_RANK.kept;
  }
  if (!unkeptAllowed) return LOOK_STATE_RANK.none;
  if (!itemMatchesTargetCurrent(target, ref, item)) return LOOK_STATE_RANK.none;
  if (item.status === 'succeeded' && item.methodResult && !keep) return LOOK_STATE_RANK.ready;
  if (projectMethodItemHasStaleLook(item) || keep?.state === 'undone') return LOOK_STATE_RANK.none;
  // A skipped photo is final the moment it commits (a run never revisits it), so it reads as needing a check while
  // the run goes on. An uncertain boundary or an unfinished Keep can still be settled by the live run or its recovery,
  // so those wait until the run is no longer live.
  if (item.status === 'skipped') return LOOK_STATE_RANK['needs-check'];
  if (!active && (item.status === 'uncertain'
    || keep?.state === 'intent' || keep?.state === 'uncertain'
    || (item.status === 'succeeded' && !item.methodResult))) {
    return LOOK_STATE_RANK['needs-check'];
  }
  return LOOK_STATE_RANK.none;
}

/**
 * Visits every saved item of `project`'s method runs with the look-state rank `readProjectPhotoLooks` gives it.
 * One walk for both readers below, so "held" means the same photo in the grid and in a fix recorded from Ask.
 */
export async function visitProjectItemRanks(
  project: LibraryProject,
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>,
  signal: AbortSignal | undefined,
  visit: (job: AutomationJobRecord, item: AutomationJobItem, target: ProjectMethodTarget | undefined, rank: number) => void,
): Promise<void> {
  const photos = projectMethodPhotos(project);
  const refs = new Map(photos.map(ref => [ref.id, ref]));
  const lineageById = new Map(photos.map(ref => [ref.id, readPhotoReplacementLineageState(ref)]));
  const jobs = projectMethodJobs((await database.list()).jobs, project);
  const [catalog, parseStoredVersion] = jobs.length > 0
    ? await Promise.all([
        installedLocalMethodCatalog(),
        import('@/lib/automation/generalImage/methodProtocol').then(m => m.parseStoredGeneralImageMethodVersion),
      ])
    : [null, null];
  for (const job of jobs) {
    signal?.throwIfAborted();
    const targets = job.plan.projectMethod?.targets;
    if (!targets?.some(target => refs.has(target.documentRefId))) continue;
    const { items, corruptCount } = await database.listItems(job.id);
    if (corruptCount || items.length !== targets.length
      || items.some((item, ordinal) => item.ordinal !== ordinal || item.documentRefId !== targets[ordinal]?.documentRefId)) {
      continue;
    }
    const active = projectMethodRunIsLive(job);
    const jobVersion = parseStoredVersion ? readJobLookVersion(job, parseStoredVersion) : null;
    const unkeptAllowed = !jobVersion?.version || !catalog
      || (jobVersion.version.definition.schema === 'general-image-method-v6'
        && localMethodCapabilitiesMatch(jobVersion.version.definition.artifact, catalog));
    for (const item of items) {
      const ref = refs.get(item.documentRefId);
      if (!ref) continue;
      const lineage = lineageById.get(ref.id)!;
      visit(job, item, targets[item.ordinal], itemLookStateRank(item, targets[item.ordinal], ref, active, lineage, unkeptAllowed));
    }
  }
}

/** When a run ended: `Infinity` while it is going, paused or stopped, `-Infinity` for a finished record that does not say. */
export function projectMethodRunEndedAt({ status, outcome }: Pick<AutomationJobRecord, 'status' | 'outcome'>): number {
  return outcome?.completedAt ?? (isTerminalAutomationJob(status) ? -Infinity : Infinity);
}

/** A run that left the photo, as it is now, for the person to settle. */
export interface ProjectPhotoOpenRun {
  readonly jobId: string;
  readonly createdAt: number;
  /** `projectMethodRunEndedAt` of the run. */
  readonly endedAt: number;
  /** When the run finished with the photo; the run's own time for a record that does not say. */
  readonly madeAt: number;
  /** True for a result nobody has kept; false for a photo the run held for a check. */
  readonly ready: boolean;
}

/** Each photo's look state, and the runs that left it to the person. */
export interface ProjectPhotoLooks {
  /** Photos with no matching job record are absent and read as `'none'`. */
  readonly states: ReadonlyMap<string, ProjectPhotoLookState>;
  /** By photo id; whether the person has answered since is not known here (`photoAnswers.ts`). */
  readonly openRuns: ReadonlyMap<string, readonly ProjectPhotoOpenRun[]>;
  /** When each run that was read was created, by job id. */
  readonly runCreatedAt: ReadonlyMap<string, number>;
}

/**
 * Summarizes each project photo's look state across saved job ledgers. An open run result (`ready` or `needs-check`)
 * matching the photo's head as it is now is always later than an earlier Keep (a Keep changes the head), so it takes
 * precedence over `kept` — unless every Keep in that run was undone, which means the person went back from it.
 */
export async function readProjectPhotoLooks(
  project: LibraryProject,
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>,
  signal?: AbortSignal,
): Promise<ProjectPhotoLooks> {
  const keptPhotos = new Set<string>();
  const runCreatedAt = new Map<string, number>();
  const runs = new Map<string, {
    kept: boolean;
    undone: boolean;
    readonly open: { readonly documentRefId: string; readonly rank: number; readonly entry: ProjectPhotoOpenRun }[];
  }>();
  await visitProjectItemRanks(project, database, signal, (job, item, _target, rank) => {
    const { id: jobId, createdAt } = job;
    runCreatedAt.set(jobId, createdAt);
    const run = runs.get(jobId) ?? { kept: false, undone: false, open: [] };
    runs.set(jobId, run);
    if (rank === LOOK_STATE_RANK.kept) {
      keptPhotos.add(item.documentRefId);
      run.kept = true;
    } else if (rank === LOOK_STATE_RANK.ready || rank === LOOK_STATE_RANK['needs-check']) {
      run.open.push({
        documentRefId: item.documentRefId,
        rank,
        entry: { jobId, createdAt, endedAt: projectMethodRunEndedAt(job), madeAt: item.endedAt ?? createdAt, ready: rank === LOOK_STATE_RANK.ready },
      });
    }
    if (item.methodKeep?.state === 'undone') run.undone = true;
  });
  const activeRanks = new Map<string, number>();
  const fallbackRanks = new Map<string, number>();
  const activeOpenRuns = new Map<string, ProjectPhotoOpenRun[]>();
  const fallbackOpenRuns = new Map<string, ProjectPhotoOpenRun[]>();
  for (const run of runs.values()) {
    const abandoned = run.undone && !run.kept;
    const ranks = abandoned ? fallbackRanks : activeRanks;
    const open = abandoned ? fallbackOpenRuns : activeOpenRuns;
    for (const { documentRefId, rank, entry } of run.open) {
      if (rank > (ranks.get(documentRefId) ?? 0)) ranks.set(documentRefId, rank);
      open.set(documentRefId, [...open.get(documentRefId) ?? [], entry]);
    }
  }
  const states = new Map<string, ProjectPhotoLookState>();
  const openRuns = new Map<string, ProjectPhotoOpenRun[]>();
  const photoIds = new Set([...keptPhotos, ...activeRanks.keys(), ...fallbackRanks.keys()]);
  for (const id of photoIds) {
    const active = activeRanks.get(id) ?? 0;
    if (active > 0) {
      states.set(id, RANK_TO_LOOK_STATE[active]!);
      openRuns.set(id, activeOpenRuns.get(id)!);
    } else if (keptPhotos.has(id)) {
      states.set(id, 'kept');
    } else {
      const fallback = fallbackRanks.get(id) ?? 0;
      if (fallback > 0) {
        states.set(id, RANK_TO_LOOK_STATE[fallback]!);
        openRuns.set(id, fallbackOpenRuns.get(id)!);
      }
    }
  }
  return { states, openRuns, runCreatedAt };
}

/** The run result that holds a photo for the person: the newest run's needs-check item, with the head it recorded. */
export interface ProjectHeldPhotoRun {
  readonly jobId: string;
  readonly ordinal: number;
  readonly recordedHead: { readonly tileDocumentId: string | null; readonly revisionAtAdd: number | null; readonly versionCount: number };
}

const CONTENT_DIGEST_HEX = /^[a-f0-9]{64}$/;

/**
 * Returns the sorted `contentDigest`s of saved versions of `methodId` in `projectId` that are still
 * referenced by an active job, a staged candidate, or a kept/in-flight photo's Keep/Undo journal.
 * Returns `null` if the jobs database cannot be read so callers fail closed and skip pruning.
 */
export async function readReferencedProjectMethodDigests(
  projectId: string,
  methodId: string,
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>,
): Promise<readonly string[] | null> {
  try {
    const { jobs, corruptCount } = await database.list();
    // A damaged job record may reference a stored Look version; fail closed so callers skip pruning.
    if (corruptCount > 0) return null;
    const referenced = new Set<string>();
    for (const job of jobs) {
      if (job.plan.kind !== PROJECT_METHOD_JOB_KIND
        || job.plan.target.kind !== 'project'
        || job.plan.target.projectId !== projectId
        || job.plan.recipeId !== methodId) {
        continue;
      }
      const versionJson = job.plan.projectMethod?.versionJson;
      if (!versionJson) continue;
      let digest: string | null = null;
      try {
        const parsed = JSON.parse(versionJson) as { contentDigest?: unknown } | null;
        if (typeof parsed?.contentDigest === 'string' && CONTENT_DIGEST_HEX.test(parsed.contentDigest)) {
          digest = parsed.contentDigest;
        }
      } catch {
        // Malformed version JSON cannot match a valid stored digest.
      }
      if (!digest) continue;
      if (!isTerminalAutomationJob(job.status)) {
        referenced.add(digest);
        continue;
      }
      const { items, corruptCount } = await database.listItems(job.id);
      if (corruptCount > 0) {
        referenced.add(digest);
        continue;
      }
      const needsVersion = items.some(item =>
        (item.status === 'succeeded' && Boolean(item.methodResult))
        || Boolean(item.methodKeep && item.methodKeep.state !== 'undone'),
      );
      if (needsVersion) referenced.add(digest);
    }
    return Object.freeze([...referenced].sort());
  } catch {
    return null;
  }
}
