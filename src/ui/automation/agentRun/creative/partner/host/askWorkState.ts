import { findNamedStep, type NamedTakeBack } from '@/lib/command/steps/namedTakeBack';
import { readWorkQuestion, readWorkTakeBack, type WorkQuestion, type WorkTakeBack } from '@/lib/command/steps/workWords';
import { ASK_TAKE_BACK_COPY } from '@/lib/command/steps/takeBackFollowUp';
import { projectChangeName } from '@/lib/library/projectChangeNames';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { projectChangesNewestFirst } from '@/state/projectUndoStack';

/** Where the words were said: a project page, or an open photo that may belong to a project. */
export interface AskWorkPlace {
  readonly projectId: string | null;
  readonly documentId: string | null;
  /** Drafts of Ask on the grid that nobody has kept or discarded. */
  readonly drafts: number;
}
export type AskWorkWords = { readonly question: WorkQuestion } | { readonly takeBack: WorkTakeBack };

export const projectChangesOf = (projectId: string): readonly ProjectChange[] => {
  const project = useLibraryStore.getState().projects.find(({ id }) => id === projectId);
  return project ? projectChangesNewestFirst(projectId, project.createdAt) : [];
};
/** The step a name means, by its place counted from the newest, or -1. */
export function placeOfNamedStep(named: NamedTakeBack, steps: readonly { readonly name: string; readonly asked: string | null }[]): number {
  const at = findNamedStep(named, steps.map(({ name, asked }) => ({ label: name, words: asked === null ? [] : [asked] })).reverse());
  return at < 0 ? -1 : steps.length - 1 - at;
}

/** What one open photo can answer by itself; everything else is about a project. */
const OF_ONE_PHOTO: ReadonlySet<WorkQuestion['about']> = new Set(['last-step', 'steps', 'unsaved', 'before', 'undoable', 'one-photo', 'opened', 'dated']);

/**
 * Whether Ask answers these words from what it did and how the project stands, on the device and without a model. An
 * open photo's own "undo that" stays with `askTakeBackAction`, and so do words said over live drafts with their set.
 */
export function readAskWorkWords(text: string, { projectId, documentId, drafts }: AskWorkPlace): AskWorkWords | null {
  const question = readWorkQuestion(text);
  if (question) return projectId !== null || documentId !== null && OF_ONE_PHOTO.has(question.about) ? { question } : null;
  if (projectId === null || documentId !== null || drafts > 0) return null;
  const takeBack = readWorkTakeBack(text);
  if (!takeBack) return null;
  const steps = projectChangesOf(projectId).map(change => ({ name: projectChangeName(change), asked: change.kept?.asked ?? null }));
  if (takeBack.kind === 'less') return steps[0]?.asked ? { takeBack } : null;
  // "Bring back the panels" may be a command of the app: only "undo" and "revert" speak of a step whatever they name.
  if (takeBack.kind === 'undo' && typeof takeBack.steps === 'object' && placeOfNamedStep(takeBack.steps, steps) < 0 && !/\b(?:undo|revert)\b/iu.test(text)) return null;
  return { takeBack };
}


/** Takes the turn when the words are about Ask's own work: records them and answers in the thread. False leaves them to Ask's other readers. */
export function answerAskWork(text: string, place: AskWorkPlace, record: (text: string) => (reply: string, drafted: boolean) => void, isMounted: () => boolean): boolean {
  const words = readAskWorkWords(text, place);
  if (!words) return false;
  const answer = record(text);
  void import('./askWorkStateTurn').then(turn => turn.answerAskWorkWords(words, place))
    .then(line => { if (isMounted()) answer(line, false); }, () => { if (isMounted()) answer(ASK_TAKE_BACK_COPY.undoFailed, false); });
  return true;
}
