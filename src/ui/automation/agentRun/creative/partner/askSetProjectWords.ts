import { isRepeatLastSetRequest, readSetSubsetRequest, type AskSetSubset } from '@/lib/automation/agent/creativePartner/setPlainWords';
import { readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { readSetMatchRequest, type SetMatchRequest } from '@/lib/automation/agent/creativePartner/setMatchWords';
import { setWordsReshapePhotos } from '@/lib/automation/agent/creativePartner/setDirectWords';
import type { AskMessage } from './askPresentationTypes';
import { ASK_FIX_TURN, ASK_WORK_TURN } from './askSetReplies';
import { ASK_SET_REVIEW_THREAD_COPY } from './askSetCopy';

/**
 * Words on a project page that need more than themselves to read: the project's own earlier request ("do the same as
 * last time") or a measurement of its photos ("brighten the dark ones", "make them all look the same"). They are taken only
 * where this device then serves the whole request; `request` is null for a repeat with nothing to repeat. A match is
 * drafted from the measurement; its `request` names it on screen, and `other` serves photos that share no backdrop.
 */
export type AskProjectSetWords =
  | { readonly kind: 'repeat'; readonly request: AskSetCompiledIntent | null }
  | { readonly kind: 'match'; readonly match: SetMatchRequest; readonly request: AskSetCompiledIntent; readonly other: AskSetCompiledIntent | null }
  | { readonly kind: 'looks'; readonly looks: AskSetSubset; readonly request: AskSetCompiledIntent };

export function readAskProjectSetWords(text: string, messages: readonly AskMessage[], availableSetCount: number): AskProjectSetWords | null {
  const read = (words: string) => {
    const request = readAskSetRequest(words, { hasOpenDocument: false, availableSetCount });
    return request && request.engineStepWords === null && !request.reuseCurrentLook
      && !(request.directAdjustmentWords && setWordsReshapePhotos(request.directAdjustmentWords)) ? request : null;
  };
  if (isRepeatLastSetRequest(text)) {
    for (const message of [...messages].reverse()) {
      // A change to drafts already made ("a bit warmer") is not the request those drafts came from.
      if (message.role !== 'user' || !message.reply || message.discarded || ASK_SET_REVIEW_THREAD_COPY.isAdjustedTiles(message.reply)) continue;
      // A Check Consistency fix was measured for its photos; its title read as a request is another change.
      if (message.id.startsWith(ASK_FIX_TURN) || message.id.startsWith(ASK_WORK_TURN) || borrowsItsWords(message.text)) continue;
      if (readSetMatchRequest(message.text)) { const again = readAskProjectSetWords(message.text, [], availableSetCount); if (again?.kind === 'match') return again; }
      const request = read(message.text);
      // "The selected ones" were last time's; this time it is the photos the scope line names.
      if (request) return { kind: 'repeat', request: request.scope === 'selection' ? { ...request, scope: 'auto' } : request };
    }
    return { kind: 'repeat', request: null };
  }
  const match = readSetMatchRequest(text);
  if (match) {
    // "Same size" and a named background are drafts of their own already; only light, tint and whole looks are measured.
    const other = readAskSetRequest(text, { hasOpenDocument: false, availableSetCount }), served = other?.engineStepWords === null ? other : null;
    if (!served || (served.toneMatch !== 'none' && !served.backgroundFill) || (served.referenceLook && !served.referenceLook.extraWords)) {
      return { kind: 'match', match, other: served, request: {
        originalText: text, summaryLabel: ASK_SET_REVIEW_THREAD_COPY.matchLabel, scope: 'auto', subjectFilter: 'all', backgroundFill: null, toneMatch: 'none',
        referenceLook: null, directAdjustmentWords: null, engineStepWords: null,
      } };
    }
  }
  const subset = readSetSubsetRequest(text);
  const request = subset ? read(subset.words) : null;
  return subset && request ? { kind: 'looks', looks: subset.subset, request: { ...request, originalText: text, scope: 'selection' } } : null;
}

/** A turn that only asked for a repeat, or for photos by their look, holds no words of its own to repeat. */
function borrowsItsWords(text: string): boolean {
  return isRepeatLastSetRequest(text) || readSetSubsetRequest(text) !== null;
}
