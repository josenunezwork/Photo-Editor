/**
 * Multi-project handover to Destinations: plans every chosen project's destinations, names and leaves out any without
 * destinations (or busy/unreadable), runs `deliveryRun` once per project into its own named folder, and combines the
 * results into one report.
 */
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodJobs, readProjectPhotoLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { BatchExportConflictPolicy, BatchExportDestination } from '@/lib/library/batchExportSettings';
import { destinationProjectKey } from '@/lib/library/deliverables/destination';
import { countOutcome, type DeliveryReport, type ReportRow, type ReportSection } from '@/lib/library/deliverables/deliveryReport';
import { destinationDelivery, type DeliveryVia } from '@/lib/library/deliverables/deliveryState';
import { projectDeliveryStore, type DeliveryStore, type ProjectDeliveries } from '@/lib/library/deliverables/deliveryStore';
import { NO_PHOTO_DECISIONS, type PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import { photoAccess, preflight, type PhotoAccess } from '@/lib/library/deliverables/preflight';
import { isAnyLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { projectDocumentToFile } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { ConfiguredBatchExportInput } from '@/ui/projects/batch-export-review-lazy/batchExportDelivery';
import { presetFolderNames, type PresetExportRun } from '@/ui/projects/batch-export-review-lazy/exportPresetBatch';
import type { PlannedFolderExport } from '@/ui/projects/batch-export-review-lazy/ReplaceFilesQuestion';
import { DELIVERABLES_COPY, recipeSummary } from '@/ui/projects/destinations/deliverablesCopy';
import type { ShownDeliveryReport } from '@/ui/projects/destinations/deliveryReports';
import { currentPhotoAnswers, standingAnswerKinds } from '@/ui/projects/photoAnswers';
import { LINKED_FILE_PERMISSION_DENIED_ERROR } from '@/ui/projects/projectDetailCopy';
import { projectUnsavedPhotoIds } from '@/ui/projects/projectEditorSession';
import { unreadablePhotosRefusal } from '@/ui/projects/unreadable-photos/unreadablePhotosCopy';
import { deliveryRun, type PlannedDelivery } from './deliveryRun';
import { PROJECTS_DESTINATIONS_COPY as COPY } from './projectsDestinationsCopy';

const NO_ROWS: ReadonlyMap<string, never> = new Map<string, never>();
const NO_ACCESS: ReadonlyMap<string, PhotoAccess> = new Map();

export interface PlannedProjectDelivery {
  readonly project: LibraryProject;
  /** Unique, filesystem-safe folder name for this project inside the chosen parent folder. */
  readonly folderName: string;
  readonly universe: readonly LibraryDocumentRef[];
  readonly planned: readonly PlannedDelivery[];
  readonly files: number;
  readonly upToDate: number;
  readonly held: number;
  readonly leftOut: number;
  readonly destinationNames: readonly string[];
}

export type SkippedProjectReason = 'no-destinations' | 'busy' | 'unreadable' | 'read-failed';

export interface SkippedProjectDelivery {
  readonly project: LibraryProject;
  readonly reason: SkippedProjectReason;
  readonly detail?: string;
}

export interface ProjectsDestinationsPlan {
  readonly ready: readonly PlannedProjectDelivery[];
  readonly skipped: readonly SkippedProjectDelivery[];
  readonly totalFiles: number;
  readonly totalUpToDate: number;
}

export interface ProjectReportEntry {
  readonly project: LibraryProject;
  readonly folderName?: string;
  readonly report: ShownDeliveryReport;
}

export interface CombinedDeliveryReport {
  readonly at: number;
  readonly via: DeliveryVia;
  readonly folderName?: string;
  readonly stopped: boolean;
  readonly projectReports: readonly ProjectReportEntry[];
  readonly skipped: readonly SkippedProjectDelivery[];
  readonly unnoted?: true;
}

/** Unique, sanitized folder names for each project, in order. */
export function projectExportFolders(names: readonly string[]): string[] {
  return presetFolderNames(names.map(name => name.trim() || 'Project'));
}

export interface PlanProjectDeliveriesPorts {
  readonly readDeliveries: (project: LibraryProject) => Promise<ProjectDeliveries>;
  readonly readDecisions: (project: LibraryProject, signal: AbortSignal) => Promise<PhotoDecisions>;
  readonly readAccess: (refs: readonly LibraryDocumentRef[], signal: AbortSignal) => Promise<ReadonlyMap<string, PhotoAccess>>;
  readonly readFileTimes: (refs: readonly LibraryDocumentRef[], signal: AbortSignal) => Promise<ReadonlyMap<string, number>>;
  readonly unsavedIdsOf: (project: LibraryProject) => ReadonlySet<string>;
  readonly busyIds?: ReadonlySet<string>;
  readonly includeUpToDate?: boolean;
  readonly signal: AbortSignal;
}

/** Plans destinations for each chosen project. Projects without destinations (or busy/unreadable) are named and left out. */
export async function planProjectDeliveries(
  projects: readonly LibraryProject[],
  ports: PlanProjectDeliveriesPorts,
): Promise<ProjectsDestinationsPlan> {
  const readyRaw: Omit<PlannedProjectDelivery, 'folderName'>[] = [];
  const skipped: SkippedProjectDelivery[] = [];
  const includeUpToDate = ports.includeUpToDate ?? false;

  for (const project of projects) {
    if (ports.signal.aborted) break;
    const unreadable = unreadablePhotosRefusal(project);
    if (unreadable) {
      skipped.push({ project, reason: 'unreadable', detail: unreadable });
      continue;
    }
    if (ports.busyIds?.has(project.id)) {
      skipped.push({ project, reason: 'busy' });
      continue;
    }
    let data: ProjectDeliveries;
    try {
      data = await ports.readDeliveries(project);
    } catch {
      skipped.push({ project, reason: 'read-failed' });
      continue;
    }
    if (ports.signal.aborted) break;
    if (data.destinations.length === 0) {
      skipped.push({ project, reason: 'no-destinations' });
      continue;
    }
    const universe = project.documents.filter(ref => ref.source.kind !== 'placeholder');
    const elsewhere = project.documents.filter(ref => ref.source.kind === 'placeholder');
    const rows = [...data.deliveries.values()];
    const linkedDelivered = universe.filter(ref => ref.source.kind === 'handle' && rows.some(photos => photos.has(ref.id)));
    const [decisions, access, fileTimes] = await Promise.all([
      ports.readDecisions(project, ports.signal).catch(() => NO_PHOTO_DECISIONS),
      ports.readAccess(universe, ports.signal).catch(() => NO_ACCESS),
      linkedDelivered.length > 0 ? ports.readFileTimes(linkedDelivered, ports.signal).catch(() => NO_ROWS) : Promise.resolve(NO_ROWS),
    ]);
    if (ports.signal.aborted) break;
    const unsavedIds = ports.unsavedIdsOf(project);
    const deliveries = data.destinations.map(destination => destinationDelivery(
      destination,
      project.documents,
      data.deliveries.get(destination.id) ?? NO_ROWS,
      data.choices.get(destination.id) ?? NO_ROWS,
      decisions,
      fileTimes,
    ));
    const planned = deliveries.map((delivery): PlannedDelivery => {
      const wanted = delivery.photos
        .filter(({ state }) => state !== 'left-out' && (includeUpToDate || state !== 'current'))
        .map(photo => photo.ref);
      const checked = preflight({ recipe: delivery.destination.recipe, wanted, elsewhere, decisions, unsavedIds, access });
      return { delivery, preflight: checked, skippedIds: new Set(), photos: checked.ready };
    });
    const files = planned.reduce((sum, entry) => sum + entry.photos.length, 0);
    const upToDate = deliveries.reduce((sum, delivery) => sum + delivery.counts.current, 0);
    const held = deliveries.reduce((sum, delivery) => sum + delivery.counts.held, 0);
    const leftOut = deliveries.reduce((sum, delivery) => sum + delivery.counts['left-out'], 0);
    readyRaw.push({
      project,
      universe,
      planned,
      files,
      upToDate,
      held,
      leftOut,
      destinationNames: data.destinations.map(destination => destination.name),
    });
  }

  const folders = projectExportFolders(readyRaw.map(entry => entry.project.name));
  const ready: PlannedProjectDelivery[] = readyRaw.map((entry, index) => ({ ...entry, folderName: folders[index]! }));
  return {
    ready,
    skipped,
    totalFiles: ready.reduce((sum, entry) => sum + entry.files, 0),
    totalUpToDate: ready.reduce((sum, entry) => sum + entry.upToDate, 0),
  };
}

/** Non-prompting linked file times for photos that already have delivery rows. */
async function readLinkedFileTimes(refs: readonly LibraryDocumentRef[], signal: AbortSignal): Promise<ReadonlyMap<string, number>> {
  const times = new Map<string, number>();
  const queue = refs.slice();
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let ref = queue.shift(); ref && !signal.aborted; ref = queue.shift()) {
      if (ref.source.kind !== 'handle') continue;
      const { handle } = ref.source;
      try {
        if (typeof handle.queryPermission === 'function' && await handle.queryPermission({ mode: 'read' }) !== 'granted') continue;
        times.set(ref.id, (await handle.getFile()).lastModified);
      } catch { /* Checked during preflight. */ }
    }
  }));
  return times;
}

async function readLiveProjectDecisions(project: LibraryProject, signal: AbortSignal): Promise<PhotoDecisions> {
  const answers = currentPhotoAnswers(project);
  const store = useAutomationJobsStore.getState();
  if (store.hydrationState === 'idle') await store.hydrate().catch(() => undefined);
  if (signal.aborted) return NO_PHOTO_DECISIONS;
  const jobs = useAutomationJobsStore.getState().jobs;
  if (projectMethodJobs(jobs, project).length === 0) {
    return { lookStates: new Map(), fixKinds: standingAnswerKinds(answers, null) };
  }
  const looks = await readProjectPhotoLooks(project, {
    list: async () => ({ jobs: [...jobs], corruptCount: 0 }),
    listItems: id => automationJobsDatabase.listItems(id),
  }, signal);
  return { lookStates: looks.states, fixKinds: standingAnswerKinds(answers, looks) };
}

/** Loads the live multi-project destinations plan from this device's stores. */
export async function loadProjectsDestinationsPlan(
  projects: readonly LibraryProject[],
  options: { readonly busyIds: ReadonlySet<string>; readonly includeUpToDate: boolean; readonly signal: AbortSignal },
): Promise<ProjectsDestinationsPlan> {
  const store = projectDeliveryStore();
  const tabs = useDocumentTabsStore.getState();
  const editor = useEditorStore.getState();
  return planProjectDeliveries(projects, {
    readDeliveries: project => store.read(destinationProjectKey(project)),
    readDecisions: readLiveProjectDecisions,
    readAccess: photoAccess,
    readFileTimes: readLinkedFileTimes,
    unsavedIdsOf: project => projectUnsavedPhotoIds(project, tabs.tabs, tabs.activeTabId, editor.document, editor.dirty),
    busyIds: options.busyIds,
    includeUpToDate: options.includeUpToDate,
    signal: options.signal,
  });
}

/** Builds a combined folder replace-check plan across all projects so "Replace it" asks once for the whole handover. */
export function buildProjectsReplacePlan(
  ready: readonly PlannedProjectDelivery[],
  options: { readonly conflictPolicy: BatchExportConflictPolicy; readonly now: Date },
): PlannedFolderExport | null {
  if (options.conflictPolicy !== 'replace') return null;
  const noopStore: Pick<DeliveryStore, 'record'> = { record: async () => undefined };
  const dummyDir = { name: '' } as FileSystemDirectoryHandle;
  const presetRuns: PresetExportRun[] = [];
  for (const entry of ready) {
    if (entry.files === 0) continue;
    const run = deliveryRun({
      project: entry.project,
      universe: entry.universe,
      planned: entry.planned,
      to: { kind: 'folder', directory: dummyDir },
      conflictPolicy: 'replace',
      now: options.now,
      store: noopStore,
      onReport: () => undefined,
    });
    if (!run) continue;
    if (run.review.presetRuns && run.review.presetRuns.length > 1) {
      for (const part of run.review.presetRuns) {
        presetRuns.push({ ...part, folderName: `${entry.folderName}/${part.folderName}` });
      }
    } else {
      presetRuns.push({
        presetId: entry.project.id,
        presetName: entry.project.name,
        folderName: entry.folderName,
        settings: run.review.settings,
        names: run.review.names,
      });
    }
  }
  const first = presetRuns[0];
  return first ? { settings: first.settings, names: first.names, presetRuns } : null;
}

/** Extracts the agreed replace map for one project by stripping its folder prefix. */
export function projectAgreedMap(agreed: ReadonlyMap<string, string>, projectFolder: string): Map<string, string> {
  const prefix = `${projectFolder}/`;
  const sliced = new Map<string, string>();
  for (const [path, sha] of agreed) {
    if (path.startsWith(prefix)) sliced.set(path.slice(prefix.length), sha);
  }
  return sliced;
}

/** Resolves a project photo to a File for batch export (same contract as ProjectDetail). */
export async function resolveProjectPhotoFile(ref: LibraryDocumentRef): Promise<File | null> {
  if (isAnyLinkedSource(ref.source)) {
    const read = await readLinkedFile(ref.source, { prompt: true });
    if (read.ok) return read.file;
    if (read.reason === 'missing' || read.reason === 'no-access') throw read.error;
    throw new Error(LINKED_FILE_PERMISSION_DENIED_ERROR);
  }
  return projectDocumentToFile(ref);
}

function unreachedReport(
  entry: PlannedProjectDelivery,
  via: DeliveryVia,
  folderName: string | undefined,
  reason: string,
  outcome: 'not-reached' | 'problem',
): ShownDeliveryReport {
  return {
    projectName: entry.project.name,
    at: Date.now(),
    via,
    ...(folderName ? { folderName } : {}),
    sections: entry.planned.map(({ delivery, photos }): ReportSection => ({
      destinationId: delivery.destination.id,
      name: delivery.destination.name,
      recipe: recipeSummary(delivery.destination.recipe),
      rows: photos.map((ref): ReportRow => ({ photo: ref.title, outcome, reason })),
    })),
  };
}

export interface RunProjectsDestinationsInput {
  readonly plan: ProjectsDestinationsPlan;
  readonly to: BatchExportDestination;
  readonly conflictPolicy: BatchExportConflictPolicy;
  readonly agreed?: ReadonlyMap<string, string>;
  readonly now?: Date;
  readonly store: Pick<DeliveryStore, 'record'>;
  readonly isStopped: () => boolean;
  readonly runExport: (input: Omit<ConfiguredBatchExportInput, 'resolveDocumentFile' | 'runBatch' | 'request'>) => Promise<void>;
  readonly onProjectStart?: (index: number, total: number, entry: PlannedProjectDelivery) => void;
  readonly onProjectReport?: (project: LibraryProject, report: ShownDeliveryReport) => void;
  readonly onProjectSettled?: (projectId: string, exported: number, status: 'done' | 'stopped' | 'failed') => void;
}

/** Runs `deliveryRun` once per project into its own named folder (or own ZIP) and returns one combined report. */
export async function runProjectsDestinationsExport(input: RunProjectsDestinationsInput): Promise<CombinedDeliveryReport> {
  const { plan, to, conflictPolicy, store, isStopped } = input;
  const now = input.now ?? new Date();
  const goingProjects = plan.ready.filter(entry => entry.files > 0);
  const projectReports: ProjectReportEntry[] = [];
  let unnoted = false;
  let stopped = false;

  for (const [index, entry] of goingProjects.entries()) {
    if (isStopped()) {
      stopped = true;
      projectReports.push({
        project: entry.project,
        ...(to.kind === 'folder' ? { folderName: entry.folderName } : {}),
        report: unreachedReport(entry, to.kind, to.kind === 'folder' ? entry.folderName : undefined, DELIVERABLES_COPY.report.stopped, 'not-reached'),
      });
      input.onProjectSettled?.(entry.project.id, 0, 'stopped');
      continue;
    }

    input.onProjectStart?.(index, goingProjects.length, entry);
    let projectTo: BatchExportDestination = to.kind === 'zip' ? { kind: 'zip' } : { kind: 'downloads' };
    if (to.kind === 'folder') {
      try {
        const projectDir = await to.directory.getDirectoryHandle(entry.folderName, { create: true });
        const agreed = input.agreed ? projectAgreedMap(input.agreed, entry.folderName) : undefined;
        projectTo = { kind: 'folder', directory: projectDir, ...(agreed && agreed.size > 0 ? { agreed } : {}) };
      } catch (error) {
        const reason = error instanceof DOMException && error.name === 'TypeMismatchError'
          ? COPY.folderExistsAsFile(entry.folderName)
          : COPY.folderUnavailable;
        const failedReport = unreachedReport(entry, 'folder', entry.folderName, reason, 'problem');
        projectReports.push({ project: entry.project, folderName: entry.folderName, report: failedReport });
        input.onProjectReport?.(entry.project, failedReport);
        input.onProjectSettled?.(entry.project.id, 0, 'failed');
        continue;
      }
    }

    let captured: ShownDeliveryReport | null = null;
    const run = deliveryRun({
      project: entry.project,
      universe: entry.universe,
      planned: entry.planned,
      to: projectTo,
      conflictPolicy: to.kind === 'folder' ? conflictPolicy : 'keep-both',
      now,
      store,
      onReport: report => {
        captured = report;
        if (report.unnoted) unnoted = true;
        input.onProjectReport?.(entry.project, report);
      },
    });
    if (!run) continue;

    // One project's failure is its own line in the report; the projects after it still go out.
    let failed = false;
    try {
      await input.runExport({
        project: entry.project,
        scope: run.review.scope,
        refs: run.review.documents,
        names: run.review.names,
        settings: run.review.settings,
        destination: run.review.destination,
        ...(run.review.presetRuns ? { presetRuns: run.review.presetRuns } : {}),
        ...run.review.parts,
      });
    } catch { failed = true; }

    const settled = captured ?? unreachedReport(
      entry, to.kind, to.kind === 'folder' ? entry.folderName : undefined,
      isStopped() ? DELIVERABLES_COPY.report.stopped : COPY.folderUnavailable,
      isStopped() ? 'not-reached' : 'problem',
    );
    projectReports.push({
      project: entry.project,
      ...(to.kind === 'folder' ? { folderName: entry.folderName } : {}),
      report: settled,
    });
    const exported = settled.sections.reduce((sum, section) => sum + countOutcome(section, 'exported'), 0);
    if (isStopped()) {
      stopped = true;
      input.onProjectSettled?.(entry.project.id, exported, 'stopped');
    } else {
      input.onProjectSettled?.(entry.project.id, exported, failed ? 'failed' : 'done');
    }
  }

  return {
    at: Date.now(),
    via: to.kind,
    ...(to.kind === 'folder' ? { folderName: to.directory.name } : {}),
    stopped,
    projectReports,
    skipped: plan.skipped,
    ...(unnoted ? { unnoted: true as const } : {}),
  };
}

/** Flattens a multi-project report into the standard DeliveryReport shape for CSV and text export. */
export function combinedDeliveryReportAsDeliveryReport(combined: CombinedDeliveryReport): DeliveryReport {
  const sections: ReportSection[] = combined.projectReports.flatMap(({ project, folderName, report }) =>
    report.sections.map(section => ({
      ...section,
      destinationId: `${project.id}:${section.destinationId}`,
      name: COPY.reportSection(project.name, section.name),
      rows: folderName
        ? section.rows.map(row => row.file ? { ...row, file: `${folderName}/${row.file}` } : row)
        : section.rows,
    })),
  );
  return {
    projectName: COPY.title,
    at: combined.at,
    via: combined.via,
    ...(combined.folderName ? { folderName: combined.folderName } : {}),
    sections,
  };
}

/** Total exported files across every project in the combined report. */
export function combinedExportedCount(combined: CombinedDeliveryReport): number {
  return combined.projectReports.reduce(
    (total, entry) => total + entry.report.sections.reduce((sum, section) => sum + countOutcome(section, 'exported'), 0),
    0,
  );
}
