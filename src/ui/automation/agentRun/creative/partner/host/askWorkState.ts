import { findNamedStep, type NamedTakeBack } from '@/lib/command/steps/namedTakeBack';
import { readWorkQuestion, readWorkTakeBack, type WorkQuestion, type WorkTakeBack } from '@/lib/command/steps/workWords';
import { ASK_TAKE_BACK_COPY } from '@/lib/command/steps/takeBackFollowUp';
import { projectChangeName } from '@/lib/library/projectChangeNames';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { projectChangesNewestFirst } from '@/state/projectUndoStack';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { ASK_WORK_TURN } from '@/ui/automation/agentRun/creative/partner/askSetReplies';
import { currentAskProject } from './askProjectContext';

/** Where the words were said: a project page, or an open photo that may belong to a project. */
export interface AskWorkPlace {
  readonly projectId: string | null;
  readonly documentId: string | null;
  /** Drafts of Ask on the grid that nobody has kept or discarded. */
  readonly drafts: number;
}
export type AskWorkWords = { readonly place: AskWorkPlace } & ({ readonly question: WorkQuestion } | { readonly takeBack: WorkTakeBack });

export const wasAnsweredFromWork = (messages: readonly Pick<AskMessage, 'id' | 'text'>[], text: string): boolean =>
  messages.some(message => message.text === text && message.id.startsWith(ASK_WORK_TURN));

export const askWorkPlace = (project: { readonly thread: object | null } | null, scopeId: string | null, documentId: string | null,
  set: { readonly view: { readonly open: boolean; readonly settled: boolean }; readonly draftCounts: () => { readonly drafts: number } }): AskWorkPlace => ({
  projectId: project ? scopeId ?? currentAskProject()?.id ?? null : null, documentId: project?.thread ? null : documentId,
  drafts: set.view.open && !set.view.settled ? set.draftCounts().drafts : 0,
});

export const projectChangesOf = (projectId: string): readonly ProjectChange[] => {
  const project = useLibraryStore.getState().projects.find(({ id }) => id === projectId);
  return project ? projectChangesNewestFirst(projectId, project.createdAt) : [];
};
/** The step a name means, by its place counted from the newest, or -1. */
export function placeOfNamedStep(named: NamedTakeBack, steps: readonly { readonly name: string; readonly asked: string | null }[]): number {
  const at = findNamedStep(named, steps.map(({ name, asked }) => ({ label: name, words: asked === null ? [] : [asked] })).reverse());
  return at < 0 ? -1 : steps.length - 1 - at;
}

/** Numbers count from 1 and -1 is the last. There is no photo 0. */
export const photoAt = <T,>(order: readonly T[], at: number): T | undefined => at === 0 ? undefined : order.at(at < 0 ? at : at - 1);

/** What one open photo can answer by itself; everything else is about a project. */
const OF_ONE_PHOTO: ReadonlySet<WorkQuestion['about']> = new Set(['last-step', 'steps', 'unsaved', 'before', 'undoable', 'one-photo', 'opened', 'dated']);

/** One photo taken back stands as a draft again. "And the second too" then still speaks of the Keep, as long as it holds that photo. */
function isForKept(takeBack: WorkTakeBack, newest: ProjectChange | undefined): boolean {
  if (takeBack.kind !== 'undo' || takeBack.except !== null || typeof takeBack.photos === 'string') return false;
  const still = newest?.kept?.still?.();
  return Array.isArray(still) && takeBack.photos.some(at => still.includes(photoAt(newest!.changes, at)?.id));
}

/**
 * Whether Ask answers these words from what it did and how the project stands, on the device and without a model. An
 * open photo's own "undo that" stays with `askTakeBackAction`, and so do words said over live drafts with their set.
 */
export function readAskWorkWords(text: string, place: AskWorkPlace): AskWorkWords | null {
  const { projectId, documentId, drafts } = place;
  const question = readWorkQuestion(text);
  if (question) return projectId !== null || documentId !== null && OF_ONE_PHOTO.has(question.about) ? { place, question } : null;
  if (projectId === null || documentId !== null) return null;
  const takeBack = readWorkTakeBack(text);
  if (!takeBack || drafts > 0 && !isForKept(takeBack, projectChangesOf(projectId)[0])) return null;
  const steps = projectChangesOf(projectId).map(change => ({ name: projectChangeName(change), asked: change.kept?.asked ?? null }));
  if (takeBack.kind === 'less') return steps[0]?.asked ? { place, takeBack } : null;
  // "Bring back the panels" may be a command of the app: only "undo", "revert" and "only the … back" speak of a step whatever they name.
  if (takeBack.kind === 'undo' && typeof takeBack.steps === 'object' && placeOfNamedStep(takeBack.steps, steps) < 0 && !takeBack.only && !/\b(?:undo|revert)\b/iu.test(text)) return null;
  return { place, takeBack };
}

/** Records the turn and answers it in the thread. False, with nothing recorded, when the words were not read as Ask's own work. */
export function answerAskWork(words: AskWorkWords | null, record: () => (reply: string, drafted: boolean) => void, isMounted: () => boolean): boolean {
  if (!words) return false;
  const answer = record();
  void import('./askWorkStateTurn').then(turn => turn.answerAskWorkWords(words, line => { if (isMounted()) answer(line, false); }))
    .then(line => { if (isMounted()) answer(line, false); }, () => { if (isMounted()) answer(ASK_TAKE_BACK_COPY.undoFailed, false); });
  return true;
}
