import { useEffect, useState, type ReactNode } from 'react';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { openProjectHub } from '@/lib/shell/projectHub';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { requestProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import { ASK_CONTROL_CLASS } from './askCopy';
import { askProjectNextStep, type AskProjectNextStep as NextStep } from './askProjectNextStepModel';
import { ASK_PROJECT_NEXT_STEP_COPY as COPY } from './askProjectNextStepCopy';

/** Runs looked at, newest first: the project's notes store keeps this many jobs. */
const MAX_RUNS = 5;

type ProjectIdentity = Pick<LibraryProject, 'id' | 'createdAt'>;

/** Where the step reads from. Each defaults to the stored record; tests pass their own. Reads only. */
export interface AskProjectNextStepSources {
  readonly database?: Pick<AutomationJobsDatabase, 'list'>;
  readonly notes?: (projectId: string) => readonly { readonly jobId: string; readonly notes: readonly ContextNoteV1[] }[];
  readonly decisions?: (project: ProjectIdentity) => readonly { readonly jobId: string; readonly ordinal: number }[];
  readonly fixes?: (project: ProjectIdentity) => readonly { readonly jobId: string; readonly ordinal: number }[];
}

/**
 * The step for a kept photo: the project and run it came from, that run's notes and what the person has settled in it.
 * The stores load on demand, so nothing here is on the path that opens Ask.
 */
export async function readAskProjectNextStep(documentId: string, signal: AbortSignal,
  sources: AskProjectNextStepSources = {}): Promise<{ step: NextStep; projectId: string } | null> {
  const link = getProjectDocumentLink(documentId);
  if (!link) return null;
  const project = useLibraryStore.getState().projects.find(entry => entry.id === link.projectId && entry.deletedAt === undefined
    && (link.projectCreatedAt === undefined || entry.createdAt === link.projectCreatedAt));
  if (!project) return null;
  const { projectMethodJobs } = await import('@/lib/automation/project/jobs/projectMethodCoverage');
  const jobs = projectMethodJobs((await (sources.database ?? automationJobsDatabase).list()).jobs, project)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_RUNS);
  signal.throwIfAborted();
  let jobId = null as string | null;
  let heldOrdinal = null as number | null;
  for (const job of jobs) {
    const ordinal = job.plan.projectMethod?.targets.findIndex(target => target.documentRefId === link.refId) ?? -1;
    if (ordinal >= 0) { jobId = job.id; heldOrdinal = ordinal; break; }
  }
  if (jobId === null) return null;
  const notes = sources.notes ?? (async () => {
    const { readContextNotes } = await import('@/lib/automation/project/context/contextNotesStore');
    return (projectId: string) => readContextNotes(projectId).jobs;
  })();
  const decisions = sources.decisions ?? (async () => {
    const { createProjectMethodGroupDecisions } = await import('@/ui/projects/project-methods-lazy/projectMethodGroupDecisions');
    return (identity: ProjectIdentity) => {
      const history = createProjectMethodGroupDecisions(identity).loadProjectHistory();
      return history.ok ? history.records : [];
    };
  })();
  const fixes = sources.fixes ?? (async () => {
    const { loadFixes } = await import('@/ui/projects/projectMethodFixes');
    return (identity: ProjectIdentity) => { const loaded = loadFixes(identity); return loaded.ok ? loaded.fixes : []; };
  })();
  const [readNotes, readDecisions, readFixes] = await Promise.all([notes, decisions, fixes]);
  signal.throwIfAborted();
  const settledOrdinals = new Set<number>();
  for (const record of [...readDecisions(project), ...readFixes(project)]) if (record.jobId === jobId) settledOrdinals.add(record.ordinal);
  const step = askProjectNextStep({
    kept: true, undone: false, link: { projectId: project.id, refId: link.refId }, jobId, heldOrdinal,
    notes: readNotes(project.id).find(job => job.jobId === jobId)?.notes ?? [], settledOrdinals,
  });
  return step ? { step, projectId: project.id } : null;
}

interface AskProjectNextStepProps {
  readonly documentId: string;
  readonly kept: boolean;
  readonly undone: boolean;
  /** Closes Ask after the hub moves to the project's Review. */
  readonly onLeave: () => void;
  readonly sources?: AskProjectNextStepSources;
}

/** One line and one button under a kept project photo: what is left in its run, and the way back to Review. */
export function AskProjectNextStep({ documentId, kept, undone, onLeave, sources }: AskProjectNextStepProps) {
  const [shown, setShown] = useState<{ documentId: string; step: NextStep; projectId: string } | null>(null);
  const active = kept && !undone;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    readAskProjectNextStep(documentId, controller.signal, sources).then(
      result => { if (!controller.signal.aborted) setShown(result ? { documentId, ...result } : null); },
      () => { if (!controller.signal.aborted) setShown(null); },
    );
    return () => controller.abort();
  }, [active, documentId, sources]);
  if (!active || !shown || shown.documentId !== documentId) return null;
  const { step, projectId } = shown;
  return (
    <div data-ask-project-next-step={step.jobId} className="mt-1 flex flex-wrap items-center gap-2 px-1 text-[11px] leading-4 text-secondary">
      <p>{step.label}</p>
      <button type="button" className={ASK_CONTROL_CLASS} onClick={() => {
        openProjectHub({ section: 'projects', projectId, onApplied: () => { requestProjectMethodReview(projectId, step.jobId); onLeave(); } });
      }}>{COPY.backToReview}</button>
    </div>
  );
}

/**
 * Ask's note under the thread: where a kept photo is saved, and for a project photo a run held, what is left in that
 * run with the way back to Review. The step shows only under the saved note's own kept condition, and goes after Undo.
 */
export function askConversationNote({ savedNote, documentId, kept, undone, onLeave }: {
  savedNote: ReactNode; documentId: string | null; kept: boolean; undone: boolean; onLeave: () => void;
}): ReactNode {
  const step = documentId && kept && !undone ? <AskProjectNextStep key={documentId} documentId={documentId} kept={kept} undone={undone} onLeave={onLeave} /> : null;
  return savedNote || step ? <>{savedNote}{step}</> : null;
}
