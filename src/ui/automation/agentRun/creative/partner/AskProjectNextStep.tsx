import { useContext, useEffect, useState, type ReactNode } from 'react';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodTarget } from '@/lib/automation/project/jobs/projectMethodTypes';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryProject } from '@/lib/library/types';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { ASK_CONTROL_CLASS } from './askCopy';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { AskReturnArrow } from './AskProjectArrival';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { AskKeptSeatContext, AskKeptSeatReport } from './askKeptStep';
import { askProjectNextStep, askProjectStillHeld, type AskProjectNextStep as NextStep } from './askProjectNextStepModel';
import { ASK_PROJECT_NEXT_STEP_COPY as COPY, askProjectHoldPhrase } from './askProjectNextStepCopy';
import { askProjectRepeatFix, type AskProjectHeldPhoto, type AskProjectKeptRequest, type AskProjectRepeatPlan } from './askProjectRepeatFix';

/** Runs looked at, newest first: the project's notes store keeps this many jobs. */
const MAX_RUNS = 5;

type ProjectIdentity = Pick<LibraryProject, 'id' | 'createdAt'>;

/** The step for a kept photo, the photo itself and the run's other photos still held (for the repeat offer). */
export interface AskProjectNextStepRead {
  readonly step: NextStep;
  readonly projectId: string;
  readonly refId: string;
  readonly held: readonly AskProjectHeldPhoto[];
}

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
  sources: AskProjectNextStepSources = {}): Promise<AskProjectNextStepRead | null> {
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
  let targets: readonly (Pick<ProjectMethodTarget, 'documentRefId'> & Partial<Pick<ProjectMethodTarget, 'headTileDocumentId' | 'revisionAtAdd' | 'versionCount'>>)[] = [];
  for (const job of jobs) {
    const ordinal = job.plan.projectMethod?.targets.findIndex(target => target.documentRefId === link.refId) ?? -1;
    if (ordinal >= 0) { jobId = job.id; heldOrdinal = ordinal; targets = job.plan.projectMethod?.targets ?? []; break; }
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
  const runNotes = readNotes(project.id).find(job => job.jobId === jobId)?.notes ?? [];
  const staleSourceOrdinals = new Set(runNotes.filter(entry => entry.jobId === jobId && entry.holdReason === 'stale-source').map(entry => entry.ordinal));
  const refById = new Map(project.documents.map(doc => [doc.id, doc]));
  for (const [ordinal, target] of targets.entries()) {
    // A `stale-source` photo was held because its head already differed from the plan, so that mismatch cannot mean it was fixed later.
    if (ordinal === heldOrdinal || settledOrdinals.has(ordinal) || staleSourceOrdinals.has(ordinal)) continue;
    const ref = refById.get(target.documentRefId);
    if (!ref) continue;
    const headChanged = target.headTileDocumentId !== undefined
      && !matchesProjectPhotoHead(ref, { tileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd });
    const versionsChanged = target.versionCount !== undefined && (ref.versions?.length ?? 0) !== target.versionCount;
    if (headChanged || versionsChanged) settledOrdinals.add(ordinal);
  }
  const step = askProjectNextStep({
    kept: true, undone: false, link: { projectId: project.id, refId: link.refId }, jobId, heldOrdinal, notes: runNotes, settledOrdinals,
  });
  if (!step || heldOrdinal === null) return null;
  const held = askProjectStillHeld({ notes: runNotes, jobId, heldOrdinal, settledOrdinals, refIdAt: ordinal => targets[ordinal]?.documentRefId });
  return { step, projectId: project.id, refId: link.refId, held };
}

/**
 * How many photos of the open photo's run still need the person, for the pinned project row: the run's other held
 * photos (`readAskProjectNextStep`'s `held`) plus this one until it is kept. Null while unread, for a photo no run
 * held, or when the read fails. Reads only; the stores load on demand after Ask is open. `sources` must keep its
 * identity across renders (a new object each render rereads without end).
 */
export function useAskProjectStillHeld(documentId: string | null, sources?: AskProjectNextStepSources): number | null {
  const [read, setRead] = useState<{ documentId: string; others: number | null } | null>(null);
  useEffect(() => {
    if (!documentId) return;
    const controller = new AbortController();
    readAskProjectNextStep(documentId, controller.signal, sources).then(
      result => { if (!controller.signal.aborted) setRead({ documentId, others: result ? result.held.length : null }); },
      () => { if (!controller.signal.aborted) setRead({ documentId, others: null }); },
    );
    return () => controller.abort();
  }, [documentId, sources]);
  return documentId && read?.documentId === documentId ? read.others : null;
}

/** The pinned row's count: the other held photos, and this photo too until its Keep stands. */
export function askProjectNeedYouCount(others: number | null, kept: boolean): number {
  return others === null ? 0 : others + (kept ? 0 : 1);
}

interface AskProjectNextStepProps {
  readonly documentId: string;
  readonly kept: boolean;
  readonly undone: boolean;
  /** Closes Ask after the hub moves to the project. */
  readonly onLeave: () => void;
  readonly sources?: AskProjectNextStepSources;
  /** The fix just kept on this photo; with `onRepeat`, the line becomes the offer to try it on the rest. */
  readonly keptRequest?: AskProjectKeptRequest | null;
  /**
   * Takes the plan the person pressed, at most once per shown step. A consent plan must go through the image engine's
   * sharing choice and spend prompt before anything is sent; this component starts nothing itself.
   */
  readonly onRepeat?: (plan: AskProjectRepeatPlan) => void | Promise<boolean>;
  /** The image engine's estimate for one photo, for a consent plan's total. */
  readonly perPhotoCostMicros?: number | null;
  /**
   * Told whether the repeat offer is on screen (false again when it goes). The host withholds the Next row's "Apply to
   * Other Photos…" while it is, so one kept fix never carries two offers for the same photos.
   */
  readonly onOfferShown?: (shown: boolean) => void;
}

const OFFER_CLASS = `${ASK_CONTROL_CLASS} text-left`;
/** The thread's quiet action at 12 px, like Undo and Export beside it; `gap-1` keeps the return arrow off the words. */
const BACK_CLASS = `${ASK_QUIET_ACTION_CLASS} ml-auto gap-1`;

/**
 * The line under a kept project photo: the offer to try the same fix on the other photos of its run held for the same
 * reason (or what is left, when there is nothing to offer), and a quiet way back to the project.
 */
export function AskProjectNextStep({ documentId, kept, undone, onLeave, sources, keptRequest, onRepeat, perPhotoCostMicros, onOfferShown }: AskProjectNextStepProps) {
  const [shown, setShown] = useState<({ documentId: string } & AskProjectNextStepRead) | null>(null);
  // Which shown step the offer was pressed on: a second press (or a double click) never asks or drafts twice.
  const [pressedOn, setPressedOn] = useState<object | null>(null);
  const active = kept && !undone;
  // Under the kept row the sentence, the offer and the way back are handed to it (askKeptStep.ts) with these handlers.
  const { seated } = useContext(AskKeptSeatContext);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    readAskProjectNextStep(documentId, controller.signal, sources).then(
      result => { if (!controller.signal.aborted) setShown(result ? { documentId, ...result } : null); },
      () => { if (!controller.signal.aborted) setShown(null); },
    );
    return () => controller.abort();
  }, [active, documentId, sources]);
  const current = active && shown && shown.documentId === documentId ? shown : null;
  const plan = current && onRepeat ? askProjectRepeatFix({
    projectId: current.projectId, jobId: current.step.jobId, kept: keptRequest ?? null, keptRefId: current.refId, reason: current.step.reason,
    held: current.held, perPhotoCostMicros,
  }) : null;
  const offered = plan !== null;
  useEffect(() => {
    onOfferShown?.(offered);
    return () => onOfferShown?.(false);
  }, [offered, onOfferShown]);
  if (!current) return null;
  const { step, projectId } = current;
  const pressed = pressedOn === shown;
  const press = () => {
    if (pressed || !plan || !onRepeat) return;
    setPressedOn(shown);
    // A press that started nothing was answered in words; the offer comes back so it is not left dead.
    const started = onRepeat(plan);
    if (started instanceof Promise) void started.then(ok => { if (!ok) setPressedOn(current => (current === shown ? null : current)); });
  };
  const back = () => openProjectHub({ section: 'projects', projectId, onApplied: onLeave });
  if (seated) {
    return <AskKeptSeatReport slot="run" value={{
      sentence: plan && onRepeat ? COPY.sameReason(askProjectHoldPhrase(plan.reason)) : step.label,
      repeat: plan && onRepeat ? { label: COPY.repeat(plan.count, plan.needsConsent), busy: pressed, data: { 'data-ask-project-repeat': plan.kind }, onPress: press } : null,
      back: { label: COPY.backToProject, onPress: back },
    }} />;
  }
  return (
    <div data-ask-project-next-step={step.jobId} className="mt-1 flex flex-wrap items-center gap-2 px-1 text-[11px] leading-4 text-secondary">
      {plan && onRepeat ? <>
        <p className="w-full">{COPY.sameReason(askProjectHoldPhrase(plan.reason))}</p>
        <button type="button" className={OFFER_CLASS} aria-disabled={pressed || undefined} data-ask-project-repeat={plan.kind}
          onClick={press}>
          {COPY.repeat(plan.count, plan.needsConsent)}
        </button>
      </> : <p>{step.label}</p>}
      {/* The way back on its own line, at the right, after the sentence or offer. */}
      <AskProjectBackRow projectId={projectId} onLeave={onLeave} />
    </div>
  );
}

function AskProjectBackRow({ projectId, onLeave }: Readonly<{ projectId: string; onLeave: () => void }>) {
  return (
    <div className="flex w-full">
      <button type="button" className={BACK_CLASS} onClick={() => openProjectHub({ section: 'projects', projectId, onApplied: onLeave })}>
        <AskReturnArrow size={14} />{COPY.backToProject}
      </button>
    </div>
  );
}

/**
 * After Undo the run's step leaves, but the way back stays for any photo of a live project: the person who undid is the
 * one most likely to leave. It reads the link and the library only, so it shows at once, with no run read.
 */
function AskProjectBackAfterUndo({ documentId, onLeave }: Readonly<{ documentId: string; onLeave: () => void }>) {
  const link = getProjectDocumentLink(documentId);
  const projectId = useLibraryStore(state => link ? state.projects.find(entry => entry.id === link.projectId && entry.deletedAt === undefined
    && (link.projectCreatedAt === undefined || entry.createdAt === link.projectCreatedAt))?.id ?? null : null);
  return projectId ? (
    <div data-ask-project-back-after-undo="true" className="mt-1 px-1 text-[11px] leading-4 text-secondary">
      <AskProjectBackRow projectId={projectId} onLeave={onLeave} />
    </div>
  ) : null;
}

/**
 * "This conversation is not saved on this device.", for a kept photo with nowhere to store its thread. Directly under
 * the Keep the row's own line already says the edit is only in this tab, so this waits until the thread moves on.
 */
export function AskConversationNotSaved() {
  return useContext(AskKeptSeatContext).seated ? null
    : <p data-ask-conversation-note="true" className="mt-1 px-1 text-[11px] leading-4 text-muted">{ASK_PROJECT_COPY.notSaved}</p>;
}

/**
 * Ask's note under the thread: where a kept photo is saved, and for a project photo a run held, the repeat offer or
 * what is left in that run, with the way back to the project. The step shows only under the saved note's own kept
 * condition, and goes after Undo; after Undo a project photo keeps only the way back. The repeat fields are optional
 * so a host that does not pass them gets the line.
 */
export function askConversationNote({ savedNote, documentId, kept, undone, onLeave, keptRequest, onRepeat, perPhotoCostMicros, onOfferShown }: {
  savedNote: ReactNode; documentId: string | null; kept: boolean; undone: boolean; onLeave: () => void;
  keptRequest?: AskProjectKeptRequest | null; onRepeat?: (plan: AskProjectRepeatPlan) => void | Promise<boolean>; perPhotoCostMicros?: number | null;
  onOfferShown?: (shown: boolean) => void;
}): ReactNode {
  const step = documentId && kept && !undone ? <AskProjectNextStep key={documentId} documentId={documentId} kept={kept} undone={undone}
    onLeave={onLeave} keptRequest={keptRequest} onRepeat={onRepeat} perPhotoCostMicros={perPhotoCostMicros} onOfferShown={onOfferShown} />
    : documentId && undone ? <AskProjectBackAfterUndo key={documentId} documentId={documentId} onLeave={onLeave} /> : null;
  return savedNote || step ? <>{savedNote}{step}</> : null;
}
