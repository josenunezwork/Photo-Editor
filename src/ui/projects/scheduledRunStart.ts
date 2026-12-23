import { publishedAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import {
  ensureRunScheduler,
  RUN_SCHEDULE_STORAGE_KEY,
  type RunScheduler,
  type ScheduledRun,
  type ScheduledRunNotStartedCause,
  type ScheduledRunStartResult,
} from '@/lib/automation/project/schedule/runSchedule';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { createScheduledRunNotifier, scheduledRunNoticeEnvironment } from '@/lib/platform/scheduledRunNotice';
import { useLibraryStore } from '@/state/libraryStore';
import { scheduleIdentity, readUnattendedTick, bindUnattendedRun, unattendedStart } from './away/unattendedRun';

// The app's one scheduler and what it does with a due run. Apart from the schedule dialog, whose parts belong to the
// project page: the app shell loads this file on any screen. A static or dynamic import here of a file stored with the
// desktop panels, or of the look-authoring hook, splits the project page's chunks and costs every install.

export const storage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const currentProject = (projectId: string): LibraryProject | null => useLibraryStore.getState().projects.find(p => p.id === projectId) ?? null;

/** Why a schedule entry did not start, for its row. In memory only: after a relaunch the row says what the state says. */
export const refusals = new Map<string, ScheduledRunNotStartedCause>();
export const projectKey = (project: LibraryProject) => ({ projectId: project.id, projectCreatedAt: project.createdAt });

/**
 * A run nobody started never starts the look model's download: a look that needs it runs only once it is here. A
 * check that fails (its code did not load) reads as not ready, so nothing starts and the photos keep waiting.
 */
async function lookModelReady(definition: GeneralImageMethodDefinition): Promise<boolean> {
  try {
    const { lookNeedsObjectModel, objectModelOnDevice } = await import('./away/objectModelAsk');
    return !(await lookNeedsObjectModel(definition)) || await objectModelOnDevice();
  } catch {
    return false;
  }
}

/** Photos of the project with no result for this look version, or null when that cannot be read (nothing starts). */
async function photosWithoutLook(project: LibraryProject, methodId: string, contentDigest: string): Promise<ReadonlySet<string> | null> {
  try {
    const [{ readProjectMethodCoverage }, { automationJobsDatabase }] = await Promise.all([
      import('@/lib/automation/project/jobs/projectMethodCoverage'),
      import('@/lib/automation/project/jobs/database'),
    ]);
    const coverage = await readProjectMethodCoverage(project, [{ methodId, contentDigest }], automationJobsDatabase);
    return new Set(coverage.get(methodId)?.newPhotoIds ?? []);
  } catch {
    return null;
  }
}

/**
 * The existing Look run entry on the project's photos without the look, after the unattended gate; loaded on first use.
 * Taking the tick away before the run is submitted cancels it: reading the photos can take minutes.
 */
export async function startScheduledRun(entry: ScheduledRun): Promise<ScheduledRunStartResult> {
  const submit = publishedAutomationJobCoordinator()?.submitProjectMethod;
  const due = currentProject(entry.projectId);
  // Its record is there but this version cannot read it: not deleted.
  if (!due && useLibraryStore.getState().closedProjects.some(closed => closed.id === entry.projectId && !closed.inTrash)) return 'project-unreadable';
  if (!due || due.deletedAt !== undefined) return 'project-deleted';
  // Some of its photos cannot be read: nothing may write to this project, so an unattended run leaves it alone.
  if (due.unreadablePhotos?.length) return 'project-unreadable';
  if (!submit) return 'failed';
  const identity = await scheduleIdentity(projectKey(due));
  const tick = () => readUnattendedTick(projectKey(due), identity);
  const wasOn = await tick() === 'on';
  const [{ readSavedProjectMethods, projectMethodRunSubmission, startProjectMethodRun, projectMethodRunStart, consumeProjectMethodRunStart }, { readProjectMethodSource }, { readValidPhotoPreps }] = await Promise.all([
    import('@/ui/projects/project-methods-lazy/projectMethodFlow'),
    import('@/lib/automation/project/jobs/projectMethodSourceReader'),
    import('@/lib/library/projectPhotoPrepStore'),
  ]);
  const project = currentProject(entry.projectId);
  const saved = await readSavedProjectMethods(entry.projectId);
  const latest = saved?.methods.find(method => method.methodId === entry.methodId)?.versions.at(-1);
  if (!project || project.createdAt !== due.createdAt || project.deletedAt !== undefined) return 'project-deleted';
  if (!saved) return 'project-unreadable';
  if (!latest) return saved.unreadableMethodIds?.includes(entry.methodId) ? 'project-unreadable' : 'look-missing';
  if (latest.stale) return 'look-outdated';
  const newIds = await photosWithoutLook(project, entry.methodId, latest.version.contentDigest);
  if (!newIds) return 'project-unreadable';
  const gate = await unattendedStart({
    project: projectKey(project), startedBy: 'schedule', identity,
    targets: project.documents.map(ref => ref.id), newTargets: newIds, modelOnDevice: await lookModelReady(latest.version.definition),
  });
  if (!gate.ok) {
    const { why } = gate;
    // The gate answers an unreadable tick as one that is off, or as refused; only the tick itself tells them apart.
    const now = why === 'not-turned-on' || why === 'refused' ? await tick() : 'on';
    if (why === 'not-turned-on' && wasOn && now === 'off') return 'cancelled';
    const cause = now === 'unreadable' ? 'setting-unreadable' : why === 'refused' ? 'failed' : why;
    refusals.set(entry.id, cause);
    return cause;
  }
  refusals.delete(entry.id);
  const ids = gate.targets;
  // Device only: a schedule approves nothing, so a Look that would need a paid or cloud step is not started.
  let withdrawn = false;
  let cause: ScheduledRunNotStartedCause = 'failed';
  const outcome = await startProjectMethodRun(entry.projectId, ids.length, async (progress, signal) => {
    // This run's own controller, taken now: a check that ends late must never stop a later run of the project.
    const reading = projectMethodRunStart(entry.projectId);
    const withdraw = () => { withdrawn = true; if (reading?.state === 'reading') reading.controller.abort(); };
    let checking = false;
    const checkTick = async () => {
      if (checking) return;
      checking = true;
      if (await tick() === 'off') withdraw();
      checking = false;
    };
    const { submission, unreadable } = await projectMethodRunSubmission(project, latest.version, latest.proof, ids, (source, id) => readProjectMethodSource(source, id, { ensureReadPermission }), (done) => { progress(done); void checkTick(); }, {
      browserOnly: true,
      reviewDrafts: true,
      ...(latest.markLearningDocumentIds?.length ? { markLearningDocumentIds: latest.markLearningDocumentIds } : {}),
      ...(latest.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}),
    }, signal, readValidPhotoPreps, ensureReadPermission);
    const now = await tick();
    if (now === 'off') withdraw();
    signal.throwIfAborted();
    if (now !== 'on') { cause = 'setting-unreadable'; throw new Error('The tick could not be read.'); }
    // Moved to the trash, or removed, while its photos were read.
    const still = currentProject(entry.projectId);
    if (still?.createdAt !== due.createdAt || still.deletedAt !== undefined) { cause = 'project-deleted'; throw new Error('The project is gone.'); }
    // The look, too, may have been deleted meanwhile.
    const looks = await readSavedProjectMethods(entry.projectId);
    if (!looks || looks.unreadableMethodIds?.includes(entry.methodId)) { cause = 'project-unreadable'; throw new Error('The looks could not be read.'); }
    if (!looks.methods.some(method => method.methodId === entry.methodId)) { cause = 'look-missing'; throw new Error('The look is gone.'); }
    const result = await submit(submission);
    if (result.status === 'conflict') throw new Error('conflict');
    return { jobId: result.job.id, unreadable };
  });
  // Stopped by the person, here or with the run's own Stop: not a failure. The page shows nothing for a run they unticked.
  if (outcome?.state === 'stopped') {
    if (withdrawn) consumeProjectMethodRunStart(entry.projectId, outcome);
    return 'cancelled';
  }
  if (outcome?.state === 'submitted') {
    await bindUnattendedRun({
      project: projectKey(project), jobId: outcome.jobId, lookMethodId: entry.methodId, lookContentDigest: latest.version.contentDigest,
      limits: gate.limits, targetCount: ids.length,
    });
  }
  return outcome === null ? 'busy' : outcome.state === 'submitted' ? 'started' : cause;
}

/** Pages of one browser share the schedule, so only one of them looks at the clock at a time. */
async function onlyInThisTab(work: () => Promise<void>): Promise<void> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return work();
  try {
    await locks.request(`${RUN_SCHEDULE_STORAGE_KEY}:lock`, { ifAvailable: true }, lock => (lock ? work() : undefined));
  } catch { /* Refused: nothing starts now, and the next tick asks again. */ }
}

/** The app's scheduler, started on the first call; null without the shell's background section (every browser). */
export function realScheduler(): RunScheduler | null {
  const host = getPlatformHost();
  const background = host.background;
  if (!background) return null;
  // Told once per entry when it starts, does not start or is missed, and only while the person is away.
  const showNotice = createScheduledRunNotifier(scheduledRunNoticeEnvironment(host));
  return ensureRunScheduler({
    storage: storage(),
    now: () => Date.now(),
    setTimer: (callback, ms) => setTimeout(callback, ms),
    clearTimer: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
    exclusive: onlyInThisTab,
    start: startScheduledRun,
    onOutcome: (entry, state, cause) => { showNotice(entry, state, cause); },
    async hold() {
      const reply = await background.hold({});
      if (!reply.ok) return null;
      const { id } = reply.value;
      let released = false;
      return () => { if (!released) { released = true; void background.release({ id }); } };
    },
    onWake: (listener) => {
      const onVisible = () => { if (document.visibilityState === 'visible') listener(); };
      window.addEventListener('focus', listener);
      document.addEventListener('visibilitychange', onVisible);
      return () => { window.removeEventListener('focus', listener); document.removeEventListener('visibilitychange', onVisible); };
    },
  });
}
