import { setWordsReshapePhotos } from '@/lib/automation/agent/creativePartner/setDirectWords';
import { readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { keepsSomethingApart } from '@/lib/automation/generalImage/workOnTheFiles';
import { usableAskSetRequest } from '@/ui/automation/agentRun/creative/partner/askEnginePrompt';
import { ASK_SET_REVIEW_THREAD_COPY as ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { startsNewAskSet } from '@/ui/automation/agentRun/creative/partner/askSetProjectScope';
import type { AskSetReplyHandler } from '@/ui/automation/agentRun/creative/partner/askSetReplies';
import { askSetGridSnapshot } from '@/ui/projects/askSetGridBridge';

export interface AskSetRoutingView {
  readonly view: { readonly open: boolean; readonly onGrid: boolean; readonly settled: boolean };
  readonly ranOnDevice: boolean | null;
  readonly draftCounts: () => { readonly drafts: number; readonly kept: number };
  readonly takesWords: (text: string, singlePhotoOpen?: boolean) => boolean;
  readonly handleFollowUp: (
    text: string,
    onAccepted?: () => AskSetReplyHandler | void,
    singlePhotoOpen?: boolean,
  ) => Promise<boolean>;
}

/** A set request, unless its words name nothing the image engine could change ("blargle florp"). */
export function usableSetRequest(compiled: AskSetCompiledIntent | null, text: string): AskSetCompiledIntent | null {
  return usableAskSetRequest(compiled, text, setWordsReshapePhotos);
}

/** The set on this Mac does all of it, and sends nothing: no part is left for an engine, and nothing the words keep apart is dropped. */
export const isSetDoneHere = (own: AskSetCompiledIntent | null): boolean => own !== null && own.engineStepWords === null && !keepsSomethingApart(own.directAdjustmentWords);

/** It could do some of it, and the rest would be left over. */
export const isSetDoneInPart = (own: AskSetCompiledIntent | null): boolean => own !== null && !isSetDoneHere(own) && (own.backgroundFill !== null || own.directAdjustmentWords !== null || own.toneMatch !== 'none');

/** Whether the live set claims these words instead of letting a fresh request or the open photo run. */
export function askSetHandlesWords(askSet: AskSetRoutingView, text: string, singlePhotoInEditor: boolean): boolean {
  return askSet.view.open
    && (!singlePhotoInEditor || askSet.takesWords(text, true))
    && (!askSet.view.settled || askSet.takesWords(text, singlePhotoInEditor));
}

/** Whether Send would answer these words with the Discard Drafts question over live unkept drafts. */
export function askSetAsksOverDrafts(input: {
  readonly askSet: AskSetRoutingView;
  readonly text: string;
  readonly hasOpenDocument: boolean;
  readonly singlePhotoInEditor: boolean;
  readonly availableSetCount: number;
}): boolean {
  const { askSet, text, hasOpenDocument, singlePhotoInEditor, availableSetCount } = input;
  if (!askSet.view.open || askSet.view.settled || askSet.draftCounts().drafts === 0) return false;
  const compiled = usableSetRequest(readAskSetRequest(text, { hasOpenDocument, availableSetCount }), text);
  if (!startsNewAskSet(compiled) && askSet.takesWords(text, singlePhotoInEditor)) return false;
  const request = compiled
    ?? (singlePhotoInEditor ? null : usableSetRequest(readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: Math.max(1, availableSetCount) }), text));
  return request !== null && request.engineStepWords !== null;
}

/** Returns `'all'` or `'others'` when open-tab reuse words would change more than one photo and Send would not refuse them. */
export function askReuseTabsScope(
  reuse: 'previous' | 'all' | 'others' | 'next' | null,
  documentTabsCount: number,
  singlePhotoInEditor: boolean,
  unsettledSetOpen: boolean,
): 'all' | 'others' | null {
  if (!singlePhotoInEditor) return null;
  if (reuse === 'all' && documentTabsCount > 1) return 'all';
  if (reuse === 'others' && !unsettledSetOpen && documentTabsCount > 2) return 'others';
  return null;
}

/**
 * Routes a typed message while a set is open. Returns `true` when the set handled or started a set from the words,
 * and `false` when the message should fall through (to the single open photo, or to a fresh set after Keep All).
 */
export function routeWordsOverOpenSet(input: {
  readonly text: string;
  readonly askSet: AskSetRoutingView;
  readonly hasOpenDocument: boolean;
  readonly singlePhotoInEditor: boolean;
  readonly availableSetCount: number;
  readonly generalImageTasksAvailable: boolean;
  readonly isMounted: () => boolean;
  readonly recordSetSubmission: (text: string, onDevice: boolean) => AskSetReplyHandler;
  readonly startSetOverDrafts: (text: string, intent: AskSetCompiledIntent) => void;
}): boolean {
  const {
    text, askSet, hasOpenDocument, singlePhotoInEditor, availableSetCount,
    generalImageTasksAvailable, isMounted, recordSetSubmission, startSetOverDrafts,
  } = input;
  const explicitCompiled = usableSetRequest(readAskSetRequest(text, { hasOpenDocument, availableSetCount }), text);
  if (singlePhotoInEditor) {
    if (startsNewAskSet(explicitCompiled)) {
      startSetOverDrafts(text, explicitCompiled);
      return true;
    }
    if (askSet.takesWords(text, true)) {
      void askSet.handleFollowUp(text, () => recordSetSubmission(text, askSet.ranOnDevice === true), true);
      return true;
    }
    if (explicitCompiled) {
      startSetOverDrafts(text, explicitCompiled);
      return true;
    }
    return false;
  }
  if (askSet.view.settled) {
    if (!askSet.takesWords(text, false)) return false;
    void askSet.handleFollowUp(text, () => recordSetSubmission(text, askSet.ranOnDevice === true), false);
    return true;
  }
  if (startsNewAskSet(explicitCompiled)) {
    startSetOverDrafts(text, explicitCompiled);
    return true;
  }
  void askSet.handleFollowUp(text, () => recordSetSubmission(text, askSet.ranOnDevice === true), false).then(handled => {
    if (handled || !isMounted()) return;
    const fallbackCompiled = usableSetRequest(explicitCompiled ?? readAskSetRequest(text, {
      hasOpenDocument: false,
      availableSetCount: Math.max(1, availableSetCount),
    }), text);
    // Without the image engine these words can only fail, and starting them would drop the drafts on the grid. A crop
    // is refused by the set itself, which says so and keeps them.
    const wouldOnlyDropDrafts = !generalImageTasksAvailable && fallbackCompiled?.engineStepWords
      && !setWordsReshapePhotos(fallbackCompiled.engineStepWords) && (askSetGridSnapshot().results?.drafts ?? 0) > 0;
    if (fallbackCompiled && !wouldOnlyDropDrafts) {
      startSetOverDrafts(text, fallbackCompiled);
    } else {
      recordSetSubmission(text, false)(ASK_SET_REVIEW_COPY.replySetNotUnderstood, false);
    }
  });
  return true;
}
