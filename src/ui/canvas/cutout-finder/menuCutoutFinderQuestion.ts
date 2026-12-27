import {
  claimCutoutFinderPrompt,
  declineCutoutFinderPromptThisVisit,
  objectModelAllowed,
  releaseCutoutFinderPrompt,
  resetCutoutFinderPromptForTests,
} from '@/lib/segmentation/objectModelChoice';
import { currentObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { askForModel } from '@/lib/shell/modelQuestion';
import type { Document } from '@/model/Document';

/**
 * Visit-scoped menu prompt for the 176 MB on-device object model.
 * Shares its visit-scoped asked/declined gate with Ask so the question appears at most once per visit across both
 * surfaces, never simultaneously in both, never without the person's press, and never when the quick cut-out is sure.
 */
let activeSource: Document | null = null;
let cardShowing = false;

/** Shows the one-time download question for a menu cut-out and calls `onReadyRerun` once if the person downloads it. */
export function offerMenuCutoutFinderQuestion(sourceDoc: Document, onReadyRerun: () => void): boolean {
  if (objectModelAllowed() || !claimCutoutFinderPrompt('menu')) return false;
  activeSource = sourceDoc;
  cardShowing = true;
  askForModel({
    model: 'subject',
    stage: 'ask',
    onDownload: () => {
      cardShowing = false;
      activeSource = null;
      releaseCutoutFinderPrompt('menu');
      askForModel(null);
      onReadyRerun();
    },
    onStop: () => {
      cardShowing = false;
      activeSource = null;
      declineCutoutFinderPromptThisVisit();
      askForModel(null);
    },
    onReplaced: () => {
      cardShowing = false;
      activeSource = null;
      releaseCutoutFinderPrompt('menu');
    },
  });
  return true;
}

/** Dismisses an unanswered (or failed) menu prompt when the review/dialog closes, while letting an active download keep showing progress. */
export function dismissUnansweredMenuCutoutFinderQuestion(): void {
  if (!cardShowing || currentObjectModelDownload() !== null) return;
  cardShowing = false;
  activeSource = null;
  releaseCutoutFinderPrompt('menu');
  askForModel(null);
}

/** Clears an unanswered or failed menu prompt when the document changes or switches photos, while letting an active download keep showing progress. */
export function dismissMenuCutoutFinderQuestionOnPhotoChange(nextDoc: Document | null): void {
  if (!cardShowing || activeSource === null) return;
  if (nextDoc === activeSource) return;
  if (currentObjectModelDownload() !== null) return;
  cardShowing = false;
  activeSource = null;
  releaseCutoutFinderPrompt('menu');
  askForModel(null);
}

/** Dismisses the menu question cleanly on unmount if it is still up. */
export function clearMenuCutoutFinderQuestion(): void {
  if (!cardShowing) return;
  cardShowing = false;
  activeSource = null;
  releaseCutoutFinderPrompt('menu');
  askForModel(null);
}

export function resetMenuCutoutFinderQuestionForTests(): void {
  resetCutoutFinderPromptForTests();
  activeSource = null;
  if (cardShowing) {
    cardShowing = false;
    askForModel(null);
  }
}
