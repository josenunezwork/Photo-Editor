import type { AutomationJobCoordinatorContextValue } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { queryOnlyReadPermission } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { ProjectLookCommand, ProjectLookCommandResults, ProjectLookPhoto, ProjectLookRequests } from '@/lib/automation/recipe/projectManagement';
import { automationJobsDatabase, type AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodJobs, projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { PROJECT_METHOD_COPY as JOB_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { requireCurrentProjectLook } from '@/lib/automation/project/jobs/projectMethodPlan';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { MAX_PROJECT_METHOD_TARGETS } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { photoMeasurementSourceKey, reusablePhotoMeasurements } from '@/lib/library/photoMeasurementCache';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { readValidPhotoPreps } from '@/lib/library/projectPhotoPrepStore';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_MANAGEMENT_COPY } from '@/ui/automation/shared/automationProjectManagementCopy';
import { PROJECT_DETAIL_COPY } from '@/ui/projects/projectDetailCopy';
import { projectMethodImportBusy } from '@/ui/projects/projectMethodsRequest';
import { projectMethodReviewIsLive, projectMethodReviewItemUnfinished } from '@/ui/projects/projectMethodReviewModel';
import { projectMethodRowsFromItems, projectMethodRunSubmission } from './projectMethodFlow';
import { readSavedProjectMethods, savedLookDeleted, type SavedProjectMethod } from './projectMethodSavedLooks';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

type Submit = AutomationJobCoordinatorContextValue['submitProjectMethod'];
type ResultState = ProjectLookPhoto['state'];
const stateRank: Record<ResultState, number> = { 'no-look-yet': 0, preparing: 1, 'needs-check': 2, ready: 3, kept: 4 };
const coverageKey = { 'no-look-yet': 'noLookYet', preparing: 'preparing', 'needs-check': 'needsCheck', ready: 'ready', kept: 'kept' } as const;
const startingLookRuns = new Set<string>();
function coverage(photos: Iterable<ProjectLookPhoto>, total: number) {
  const summary = { kept: 0, ready: 0, needsCheck: 0, noLookYet: total, preparing: 0 };
  for (const photo of photos) {
    summary[coverageKey[photo.state]]++;
    summary.noLookYet--;
  }
  return summary;
}

/** The same review sentences as the screen, from job metadata only. In particular, a read cannot reconcile a Keep. */
async function readLookResults(project: LibraryProject, jobs: readonly AutomationJobRecord[],
  database: Pick<AutomationJobsDatabase, 'listItems'>, exactJob: boolean) {
  const ids = new Set(projectMethodPhotos(project).map(photo => photo.id));
  const byLook = new Map<string, Map<string, ProjectLookPhoto>>();
  for (const job of jobs) {
    const targets = job.plan.projectMethod!.targets;
    const { items, corruptCount } = await database.listItems(job.id);
    if (corruptCount || items.length !== targets.length
      || items.some((item, ordinal) => item.ordinal !== ordinal || item.documentRefId !== targets[ordinal]?.documentRefId)) {
      throw new Error(JOB_COPY.ledgerCheck);
    }
    const rows = await projectMethodRowsFromItems(items, {
      finishedTargets: targets,
      project,
      projectCreatedAt: job.plan.projectMethod?.projectCreatedAt,
    });
    const live = projectMethodReviewIsLive(job);
    const staleError = job.outcome?.kind === 'failed'
      && (job.outcome.error === COPY.staleLook || job.outcome.error === COPY.staleRun)
      ? job.outcome.error
      : null;
    const stale = staleError !== null;
    const results = byLook.get(job.plan.recipeId) ?? new Map<string, ProjectLookPhoto>();
    byLook.set(job.plan.recipeId, results);
    for (const row of rows) {
      if (!ids.has(row.documentRefId)) continue;
      const unfinished = projectMethodReviewItemUnfinished(row.state);
      if (unfinished && !live && !stale && job.status !== 'succeeded') continue;
      if (!exactJob && (row.staleLook || unfinished && (!live || stale))) continue;
      const state = row.state === 'kept' ? 'kept' : row.state === 'changed' ? 'ready'
        : live && unfinished ? 'preparing' : 'needs-check';
      if (stateRank[state] <= stateRank[results.get(row.documentRefId)?.state ?? 'no-look-yet']) continue;
      const reason = state !== 'needs-check' ? null : row.staleLook ? COPY.staleLook : stale && unfinished ? staleError
        : row.missing ? COPY.noResult : row.state === 'undone' ? COPY.undone : row.state === 'uncertain' ? COPY.uncertain
          : unfinished ? COPY.notProcessed : row.reason ?? COPY.checkFailed;
      results.set(row.documentRefId, { documentId: row.documentRefId, state, reason, jobId: job.id, version: Number(job.plan.recipeVersion) });
    }
  }
  return byLook;
}

export function cachedProjectLookMeasurements(project: LibraryProject) {
  return { projectId: project.id, photos: projectMethodPhotos(project).map(ref => {
    const { width, height } = ref;
    const key = photoMeasurementSourceKey(ref);
    // Linked files can change outside the editor. Their saved measurement does not prove the current background.
    const plainBackground = ref.source.kind === 'snapshot' && reusablePhotoMeasurements(ref.photoMeasurements, key, key)
      && ref.photoMeasurements.evidence.subject?.method === 'plain-background' ? true as const : null;
    const shape = width <= 0 || height <= 0 ? null : width === height ? 'square' as const : width > height ? 'landscape' as const : 'portrait' as const;
    return { documentId: ref.id, width, height, shape, plainBackground };
  }) };
}

async function requireProject(projectId: string): Promise<LibraryProject> {
  const project = await loadProjectStrict(projectId);
  if (!project) throw new Error(PROJECT_MANAGEMENT_COPY.projectMissing);
  if (project.deletedAt !== undefined) throw new Error(PROJECT_MANAGEMENT_COPY.projectDeleted);
  return project;
}

function requireRunnableProject(project: LibraryProject): void {
  if (project.documents.length < 3) throw new Error(PROJECT_DETAIL_COPY.methodsNeedsPhotos);
  if (projectMethodImportBusy(project.id)) throw new Error(PROJECT_DETAIL_COPY.methodsIngestBusy);
}

async function runLook(project: LibraryProject, request: ProjectLookRequests['run-project-look'],
  entry: SavedProjectMethod['versions'][number],
  submit?: Submit) {
  await requireCurrentProjectLook(entry.version);
  requireRunnableProject(project);
  if (!submit) throw new Error(COPY.runnerUnavailable);
  automationExecutionGate.assertAvailable();
  const selection = request.documentIds && new Set(request.documentIds);
  const targets = projectMethodPhotos(project).filter(ref => !selection || selection.has(ref.id));
  if (selection && targets.length !== selection.size) throw new Error(PROJECT_MANAGEMENT_COPY.documentMissing);
  if (targets.length > MAX_PROJECT_METHOD_TARGETS) throw new Error(PROJECT_MANAGEMENT_COPY.lookTooManyPhotos(MAX_PROJECT_METHOD_TARGETS));
  if (!targets.length) throw new Error(JOB_COPY.noReadablePhotos);
  if (startingLookRuns.has(project.id)) throw new Error(PROJECT_MANAGEMENT_COPY.lookAlreadyStarting);

  const lifetime = new AbortController();
  const stop = () => lifetime.abort(new Error(PROJECT_MANAGEMENT_COPY.lookStartAborted));
  startingLookRuns.add(project.id);
  window.addEventListener('pagehide', stop, { once: true });
  try {
    const { submission, unreadable } = await projectMethodRunSubmission(project, entry.version, entry.proof,
      targets.map(ref => ref.id), (source, id) => readProjectMethodSource(source, id, { ensureReadPermission: queryOnlyReadPermission }),
      undefined, { browserOnly: true }, lifetime.signal, readValidPhotoPreps, queryOnlyReadPermission);
    const current = await loadProjectStrict(project.id);
    lifetime.signal.throwIfAborted();
    if (!current || current.createdAt !== project.createdAt) throw new Error(PROJECT_MANAGEMENT_COPY.lookProjectReplaced);
    if (current.deletedAt !== undefined) throw new Error(PROJECT_MANAGEMENT_COPY.projectDeleted);
    requireRunnableProject(current);
    if (await savedLookDeleted(project.id, entry.version.methodId)) throw new Error(COPY.retryUnavailable);
    const receipt = await submit(submission);
    if (receipt.status === 'conflict') throw new Error(PROJECT_MANAGEMENT_COPY.lookStartConflict);
    return { projectId: project.id, methodId: entry.version.methodId, version: entry.version.version,
      jobId: receipt.job.id, unreadableDocumentIds: unreadable };
  } finally {
    window.removeEventListener('pagehide', stop);
    startingLookRuns.delete(project.id);
  }
}

export async function automationProjectLooks(command: ProjectLookCommand, submit?: Submit): Promise<ProjectLookCommandResults[keyof ProjectLookCommandResults]> {
  const { request } = command;
  const project = await requireProject(request.projectId);
  if (command.command === 'list-project-photo-measurements') return cachedProjectLookMeasurements(project);
  const saved = await readSavedProjectMethods(project.id);
  if (!saved) throw new Error(COPY.runFailed);
  if (command.command === 'run-project-look') {
    const { methodId, version } = command.request;
    const method = saved.methods.find(look => look.methodId === methodId);
    const entry = version === undefined ? method?.versions.at(-1) : method?.versions.find(item => item.version.version === version);
    if (!entry) throw new Error(COPY.retryUnavailable);
    return runLook(project, command.request, entry, submit);
  }

  const database = automationJobsDatabase;
  const photos = projectMethodPhotos(project);
  if (command.command === 'get-project-look-results') {
    const { methodId, version, jobId } = command.request;
    const candidates = jobId === undefined ? (await database.list()).jobs : [(await database.load(jobId)).job].filter(job => job !== null);
    const jobs = projectMethodJobs(candidates, project).filter(job => job.plan.recipeId === methodId
      && (version === undefined || job.plan.recipeVersion === String(version)));
    if (jobId !== undefined && !jobs.length) throw new Error(PROJECT_MANAGEMENT_COPY.jobMissing);
    const method = saved.methods.find(look => look.methodId === methodId);
    if (!jobs.length && !method?.versions.some(entry => version === undefined || entry.version.version === version)) throw new Error(COPY.retryUnavailable);
    const results = (await readLookResults(project, jobs, database, jobId !== undefined)).get(methodId);
    const rows = photos.map(({ id }): ProjectLookPhoto => results?.get(id) ?? { documentId: id, state: 'no-look-yet', reason: null });
    return { projectId: project.id, methodId, coverage: coverage(rows, rows.length), photos: rows };
  }

  const lookIds = new Set(saved.methods.map(look => look.methodId));
  const jobs = lookIds.size ? projectMethodJobs((await database.list()).jobs, project).filter(job => lookIds.has(job.plan.recipeId)) : [];
  const results = await readLookResults(project, jobs, database, false);
  const unreadableLooks = (saved.unavailableCount ?? 0) + (saved.unreadableMethodIds?.length ?? 0);
  return { projectId: project.id, ...(unreadableLooks ? { unreadableLooks } : {}), looks: saved.methods.map(look => ({
    methodId: look.methodId, name: look.name,
    versions: look.versions.flatMap(({ version, stale }) => {
      const { definition } = version;
      if (definition.schema !== 'general-image-method-v6') return [];
      const { targetProfile, helpers, subjectPrompt } = definition.artifact;
      const frame = helpers.find(helper => helper.op === 'frame-subject');
      const margin = typeof frame?.margin === 'number' ? frame.margin
        : definition.parameters.find(parameter => typeof frame?.margin === 'object' && parameter.name === frame.margin.parameter)?.default;
      return [{ name: definition.name, version: version.version, compatible: !stale,
        settings: { ...targetProfile, margin: typeof margin === 'number' ? margin : null,
          anchorClipped: frame?.edgeClipped === 'anchor-flush', subjectPrompt: subjectPrompt ?? null,
          parameters: Object.fromEntries(definition.parameters.map(parameter => [parameter.name, parameter.default])) } }];
    }),
    coverage: coverage(results.get(look.methodId)?.values() ?? [], photos.length),
  })) };
}
