import type { PhotoSceneV1 } from '@/lib/automation/project/context/contextTypes';
import {
  readReleasedScenes, UNREADABLE_SCENE_LOG, type ReleasedSceneJobV1,
} from '@/lib/automation/project/context/photoSceneLog';
import { sceneKey, type ReleasedSceneEvent, type ReleasedSceneOutcome, type SceneTightenJob } from '@/lib/automation/project/context/sceneTighten';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodJobs } from '@/lib/automation/project/jobs/projectMethodCoverage';
import {
  validFixedPhotoIds, type ProjectMethodFix, type ProjectMethodFixHead, type ProjectMethodFixKind,
} from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryProject } from '@/lib/library/types';
import { loadFixes, type LoadedFixes } from '@/ui/projects/projectMethodFixes';
import { projectMethodRowsFromItems } from './projectMethodFlow';

/**
 * Shadow only: what the person did with photos a run of one Look released, joined to each photo's logged scene class
 * (`photoSceneLog`). The counterpart of `readProjectContextEvents` for rows **without** a failure, which that reader
 * leaves out because a released photo has no hold reason. Reads the Fix ledger and run rows; writes and sends nothing.
 */

export interface ReleasedFixSourceDeps {
  readonly database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>;
  readonly loadFixes?: (project: Pick<LibraryProject, 'id' | 'createdAt'>) => LoadedFixes;
  /** One job's logged released scenes. Defaults to `readReleasedScenes` (localStorage). */
  readonly readScenes?: (projectId: string, lookId: string, jobId: string) =>
    ReleasedSceneJobV1 | typeof UNREADABLE_SCENE_LOG | null;
  readonly signal?: AbortSignal;
}

/** Released photos of one scene in one job, and how many of them nobody fixed. */
export interface ReleasedSceneCount {
  readonly jobId: string;
  readonly scene: PhotoSceneV1;
  readonly released: number;
  readonly notFixed: number;
}

export interface ReleasedFixRead {
  /** Overrides at their fix time, and photos left as released at the run's log time; jobs oldest first. */
  readonly events: readonly ReleasedSceneEvent[];
  /** Per job and scene, sorted by job time then scene. */
  readonly counts: readonly ReleasedSceneCount[];
  /** The same events grouped by run, for `scoreSceneTighten`. */
  readonly jobs: readonly SceneTightenJob[];
  /** Jobs of this Look whose stored scene log does not read back: reported, left in storage, not counted. */
  readonly unreadableJobIds: readonly string[];
}

const FIX_OUTCOME: Readonly<Record<ProjectMethodFixKind, Exclude<ReleasedSceneOutcome, 'released'>>> = {
  'by-hand': 'fixed-by-hand', ask: 'fixed-in-ask', original: 'original', 'left-out': 'omit',
};
const EDITED_KINDS: readonly ProjectMethodFixKind[] = ['by-hand', 'ask'];

const sameFixHead = (a: ProjectMethodFixHead, b: ProjectMethodFixHead) =>
  a.tileDocumentId === b.tileDocumentId && a.revisionAtAdd === b.revisionAtAdd && a.versionCount === b.versionCount;

/**
 * A fix counts while the photo still has the head it had when the fix finished (as `projectContextSources.ts` reads
 * it); Use the Original and Leave It Out also must not have changed pixels, else the record is inconsistent.
 */
function countedFix(fix: ProjectMethodFix, documents: LibraryProject['documents']): boolean {
  if (!EDITED_KINDS.includes(fix.kind) && !sameFixHead(fix.fixedHead, fix.recordedHead)) return false;
  return validFixedPhotoIds(documents, [fix], [fix.kind]).has(fix.documentRefId);
}

export async function readReleasedSceneFixes(
  project: Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>,
  lookId: string,
  deps: ReleasedFixSourceDeps,
): Promise<ReleasedFixRead> {
  const { database, signal } = deps;
  const readScenes = deps.readScenes ?? ((projectId: string, look: string, jobId: string) => readReleasedScenes(projectId, look, jobId));
  const lookJobs = projectMethodJobs((await database.list()).jobs, project).filter(job => job.plan.recipeId === lookId);
  const ledger = (deps.loadFixes ?? loadFixes)(project);
  const fixes = ledger.ok ? ledger.fixes : [];

  const jobs: SceneTightenJob[] = [];
  const counts: ReleasedSceneCount[] = [];
  const unreadableJobIds: string[] = [];
  for (const job of lookJobs) {
    signal?.throwIfAborted();
    const log = readScenes(project.id, lookId, job.id);
    if (log === UNREADABLE_SCENE_LOG) { unreadableJobIds.push(job.id); continue; }
    if (!log || !log.entries.length) continue;
    const { items } = await database.listItems(job.id);
    const rows = new Map((await projectMethodRowsFromItems(items)).map(row => [row.ordinal, row]));
    const jobFixes = fixes.filter(fix => fix.jobId === job.id);
    const events: ReleasedSceneEvent[] = [];
    const tally = new Map<string, { scene: PhotoSceneV1; released: number; notFixed: number }>();
    for (const { ordinal, scene } of log.entries) {
      const row = rows.get(ordinal);
      // Released rows only: a row the run (or a later run of the same job) held is the hold-reason reader's.
      if (!row || row.missing || row.failure) continue;
      const own = jobFixes.filter(fix => fix.ordinal === ordinal && fix.documentRefId === row.documentRefId);
      const fix = own.filter(entry => countedFix(entry, project.documents))
        .reduce<ProjectMethodFix | null>((best, entry) => (!best || entry.decidedAt > best.decidedAt ? entry : best), null);
      // A fix the photo has since moved away from is neither an override nor a keep: left out.
      if (!fix && own.length) continue;
      const key = sceneKey(scene);
      const entry = tally.get(key) ?? { scene, released: 0, notFixed: 0 };
      entry.released++;
      if (fix) events.push({ jobId: job.id, ordinal, scene, outcome: FIX_OUTCOME[fix.kind], at: fix.decidedAt });
      else {
        entry.notFixed++;
        events.push({ jobId: job.id, ordinal, scene, outcome: 'released', at: log.updatedAt });
      }
      tally.set(key, entry);
    }
    if (!events.length) continue;
    jobs.push({ jobId: job.id, at: log.updatedAt, events });
    for (const [, entry] of [...tally.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      counts.push({ jobId: job.id, scene: entry.scene, released: entry.released, notFixed: entry.notFixed });
    }
  }
  const order = new Map([...jobs].sort((a, b) => a.at - b.at || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0))
    .map((job, i) => [job.jobId, i]));
  jobs.sort((a, b) => order.get(a.jobId)! - order.get(b.jobId)!);
  counts.sort((a, b) => order.get(a.jobId)! - order.get(b.jobId)!);
  return { events: jobs.flatMap(job => job.events), counts, jobs, unreadableJobIds: unreadableJobIds.sort() };
}
