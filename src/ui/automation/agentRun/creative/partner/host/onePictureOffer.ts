import { directPictureHoldMicros, isDirectPictureService } from '@/lib/automation/generalImage/directPicture';
import { asksForNewPicture, continuesRequest, onePictureAnswers } from '@/lib/automation/generalImage/newPictureRequest';
import { GENERAL_IMAGE_LIMITS, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { hardlyANewPicture } from '@/lib/command/learned/learnedCommands';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { takeAskMarkedArea, type TakenAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';

/** The last picture kept on each open photo, for a sentence that only makes sense after it ("now the can too"). */
const lastKept = new Map<string, Readonly<{ words: string; layerId: string }>>();
/** The mark that went with a Keep, by that Keep's own History command, so the two are forgotten together. */
const takenMarks = new WeakMap<Command, TakenAskMarkedArea>();
let followsHistory = false;
function followHistory(): void {
  if (followsHistory) return;
  followsHistory = true;
  useEditorStore.subscribe(({ document, history }, { history: before }) => {
    if (history === before || document === null) return;
    for (const command of history.redoStack) if (before.undoStack.includes(command)) takenMarks.get(command)?.bringBack(document);
    for (const command of history.undoStack) if (before.redoStack.includes(command)) takenMarks.get(command)?.takeAgain(document);
  });
}

/** `pointed`: what was marked at the press went with these words, and was more than a limit for the change. */
export function noteOnePictureKept(documentId: string, asked: Readonly<{ words: string; pointed: boolean }>, layerId: string): void {
  lastKept.set(documentId, { words: asked.words, layerId });
  const { document } = useEditorStore.getState();
  if (!asked.pointed || document?.id !== documentId) return;
  // What was marked has changed or is gone, so the next words cannot be about it.
  const taken = takeAskMarkedArea(document), keep = commandPublishedForDocument(document);
  if (taken === null || keep === null) return;
  takenMarks.set(keep, taken);
  followHistory();
}

const sentence = (words: string) => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}${/[.!?]$/u.test(words) ? '' : '.'}`;

/**
 * What is sent for these words: the words themselves, or with the sentence before them when they lean on it. Null: they do
 * not ask for a new picture. `engineChosen`: the engine's own card asks, so a command that does the same no longer counts;
 * without the one picture the card would fall to the longer and dearer planned way.
 */
export function onePictureWords(goal: string, document: Pick<Document, 'id' | 'layers'> | null, engineChosen = false): string | null {
  const words = goal.trim();
  const before = document === null ? undefined : lastKept.get(document.id);
  // After its Undo that picture is not on the photo, so nothing is done yet.
  const stands = before !== undefined && findLayerById(document?.layers, before.layerId) !== undefined;
  const sent = (engineChosen ? onePictureAnswers(words) : asksForNewPicture(words) && !hardlyANewPicture(words)) ? words
    : stands && continuesRequest(words) ? `${sentence(before.words)} That is done. ${sentence(words)}` : null;
  return sent !== null && sent.length <= GENERAL_IMAGE_LIMITS.maxGoalCharacters ? sent : null;
}

/** Whether this engine can make one picture for these words: it has the way, Google's model, and room for what the call may cost. */
export function engineMakesOnePicture(worker: GeneralImageWorkerStatus, words: string): boolean {
  const service = worker.imageService;
  return worker.directPicture === true && isDirectPictureService(service) && (service?.maxCostMicrosPerCall ?? 0) >= directPictureHoldMicros(words);
}
