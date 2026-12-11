/**
 * What the project's history says about the photo open in Ask: the editor's document -> the project photo it was
 * opened from -> the newest Method run that included it -> that photo's held note -> the decisions for that run's
 * Look -> one line (`askProjectEarlierLine`). Reads localStorage and IndexedDB only; sends nothing, writes nothing.
 * Runs after paint, never blocks a reply, and any failure reads as no line.
 */
import { useEffect, useState } from 'react';
import type { ContextNotesRead } from '@/lib/automation/project/context/contextNotesStore';
import { buildProjectContext, type ProjectContextEvent } from '@/lib/automation/project/context/projectContext';
import { inferProjectAdjustments } from '@/lib/automation/project/context/projectInference';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink, type ProjectDocumentLink } from '@/ui/projects/projectDocumentLinkState';
import { askProjectEarlierLine } from './askProjectEarlierChoices';

/** Only this many of the project's newest Method runs are read, whatever the project holds. */
export const ASK_EARLIER_MAX_JOBS = 5;

type EarlierDatabase = Pick<AutomationJobsDatabase, 'list' | 'listItems' | 'readMethodCandidate'>;

export interface AskProjectEarlierReaders {
  readonly database: EarlierDatabase;
  readonly projectMethodJobs: (jobs: readonly AutomationJobRecord[], project: Pick<LibraryProject, 'id' | 'createdAt'>) => AutomationJobRecord[];
  readonly readNotes: (projectId: string) => ContextNotesRead;
  readonly readEvents: (project: LibraryProject, lookId: string,
    deps: { readonly database: EarlierDatabase; readonly signal?: AbortSignal }) => Promise<ProjectContextEvent[]>;
}

export interface AskProjectEarlierSources {
  readonly link: (documentId: string) => ProjectDocumentLink | undefined;
  readonly project: (projectId: string) => LibraryProject | null;
  /** The heavier readers, loaded only for a photo opened from a project. */
  readonly load: () => Promise<AskProjectEarlierReaders>;
  readonly now: () => number;
}

const DEFAULT_SOURCES: AskProjectEarlierSources = {
  link: getProjectDocumentLink,
  project: projectId => useLibraryStore.getState().projects.find(project => project.id === projectId) ?? null,
  load: async () => {
    const [{ automationJobsDatabase }, coverage, notes, sources] = await Promise.all([
      import('@/lib/automation/project/jobs/database'),
      import('@/lib/automation/project/jobs/projectMethodCoverage'),
      import('@/lib/automation/project/context/contextNotesStore'),
      import('@/ui/projects/project-methods-lazy/projectContextSources'),
    ]);
    return {
      database: automationJobsDatabase,
      projectMethodJobs: coverage.projectMethodJobs,
      readNotes: projectId => notes.readContextNotes(projectId),
      readEvents: sources.readProjectContextEvents,
    };
  },
  now: Date.now,
};

const newestFirst = (a: AutomationJobRecord, b: AutomationJobRecord) =>
  b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The line for one editor document, or null. Never throws. */
export async function readAskProjectEarlierLine(documentId: string, sources: AskProjectEarlierSources,
  signal?: AbortSignal): Promise<string | null> {
  try {
    const link = sources.link(documentId);
    if (!link) return null;
    const project = sources.project(link.projectId);
    if (!project || project.deletedAt !== undefined
      || (link.projectCreatedAt !== undefined && project.createdAt !== link.projectCreatedAt)) return null;
    const readers = await sources.load();
    if (signal?.aborted) return null;
    const listed = await readers.database.list();
    if (signal?.aborted) return null;
    const recent = readers.projectMethodJobs(listed.jobs, project).sort(newestFirst).slice(0, ASK_EARLIER_MAX_JOBS);
    // The newest run that included this photo; its ordinal is the photo's place in the run's targets.
    let job = null as AutomationJobRecord | null;
    let ordinal = -1;
    for (const candidate of recent) {
      ordinal = candidate.plan.projectMethod?.targets.findIndex(target => target.documentRefId === link.refId) ?? -1;
      if (ordinal >= 0) { job = candidate; break; }
    }
    if (!job) return null;
    const notes = readers.readNotes(project.id);
    if (notes.corrupt) return null;
    const photoNote = notes.jobs.find(entry => entry.jobId === job.id)?.notes.find(note => note.ordinal === ordinal) ?? null;
    if (!photoNote) return null;
    // The decisions are read from the same few runs, so a project with many runs still reads at most five.
    const bounded: EarlierDatabase = {
      list: async () => ({ jobs: recent, corruptCount: 0 }),
      listItems: jobId => readers.database.listItems(jobId),
      readMethodCandidate: (jobId, itemOrdinal) => readers.database.readMethodCandidate(jobId, itemOrdinal),
    };
    const events = await readers.readEvents(project, job.plan.recipeId, { database: bounded, signal });
    if (signal?.aborted) return null;
    const context = buildProjectContext(events, sources.now());
    return askProjectEarlierLine({ photoNote, context, adjustments: inferProjectAdjustments(context) });
  } catch {
    return null;
  }
}

/**
 * The line for the photo open in the editor, read once per photo after `enabled` turns true (Ask has replied). Aborted
 * on unmount or a photo change; null until read and whenever there is nothing to say.
 */
export function useAskProjectEarlierChoices(enabled: boolean, sources: AskProjectEarlierSources = DEFAULT_SOURCES): string | null {
  const documentId = useEditorStore(state => state.document?.id ?? null);
  const [read, setRead] = useState<Readonly<{ documentId: string; line: string | null }> | null>(null);
  const done = read?.documentId === documentId;
  useEffect(() => {
    if (!enabled || !documentId || done) return undefined;
    const controller = new AbortController();
    void readAskProjectEarlierLine(documentId, sources, controller.signal).then(line => {
      if (!controller.signal.aborted) setRead({ documentId, line });
    });
    return () => controller.abort();
  }, [enabled, documentId, done, sources]);
  return enabled && done ? read.line : null;
}
