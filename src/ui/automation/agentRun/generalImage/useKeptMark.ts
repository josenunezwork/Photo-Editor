import { useEffect, useRef, useState } from 'react';
import { generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import type { GeneralImageCapture, GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { readAskPointedRemovalV1, stripAskPointerNoteV1, type AskAreaPointerV1 } from '@/ui/automation/agentRun/creative/partner/area/askAreaPointer';
import { resolveActiveAskArea, type ActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';

/** Which part of the mark a request takes, as chosen on the full form. */
type MarkChoice = 'ignore' | 'editable' | 'protected';

/** Where the mark points when the request is to remove one thing: the photo is then captured whole and the mark is no area. */
export function markPointer(choice: MarkChoice, goal: string, document: Document | null): AskAreaPointerV1 | null {
  return choice === 'editable' && document ? readAskPointedRemovalV1(goal, resolveActiveAskArea(document), document.width, document.height) : null;
}

/** What Send would limit the request to. It must say what the capture and `taskAssetsForCapture` will do: a card's words rest on it. */
export type MarkScope = 'area' | 'outside' | 'mask' | 'points' | 'unused' | 'none';
export function markScope(choice: MarkChoice, goal: string, document: Document | null, addedMask: boolean): MarkScope {
  // An added mask image limits the request whatever is marked.
  if (addedMask) return 'mask';
  if (!resolveActiveAskArea(document).hasArea) return 'none';
  if (choice === 'ignore') return 'unused';
  if (choice === 'protected') return 'outside';
  return markPointer(choice, goal, document) ? 'points' : 'area';
}

/** What was marked on the photo when a request captured it, whatever the request then did with it. */
export interface MarkAtCapture {
  readonly area: ActiveAskArea;
  readonly width: number;
  readonly height: number;
  /** The request was limited to the mark or pointed at the object under it, so without the mark it is another request. */
  readonly used: boolean;
  /** The mark only pointed at the object to remove: the request carried no area, so the mark never limited anything yet. */
  readonly pointed: boolean;
}

export function markAtCapture(): MarkAtCapture {
  const document = useEditorStore.getState().document;
  return { area: resolveActiveAskArea(document), width: document?.width ?? 0, height: document?.height ?? 0, used: false, pointed: false };
}

/**
 * Whether going on with a request made at `then` would send an area the person no longer has marked, or miss one they
 * marked since. It compares marks and never the request's area, which can be the engine's own. Null: the request did not
 * capture the photo here (a collection's own source), so there is nothing to compare.
 */
function markChangedSince(then: MarkAtCapture | null): boolean {
  if (then === null) return false;
  const now = markAtCapture();
  if (!now.area.hasArea) {
    // A kept crop drops the mark with the old size. The follow-up refuses that by itself, with its own words, and sends nothing.
    return then.area.hasArea && then.used && then.width === now.width && then.height === now.height;
  }
  if (!then.area.hasArea) return true;
  const before = then.area.featheredMask, mask = now.area.featheredMask;
  if (before === mask) return false;
  return before === null || mask === null || before.length !== mask.length || mask.some((weight, index) => weight !== before[index]);
}

/** Why a request after a kept edit may not go on with that edit's area: the mark changed, or it had only pointed at an object. */
export type KeptMarkReason = 'changed' | 'pointed';
/** Words whose request must stop at its Send card, left by the panel that declined them for the one that replaces it. */
let reviewNext = null as { readonly words: string; readonly reason: KeptMarkReason } | null;

/** Set when this request replaces one declined for its mark: it may not start before its Send card, which says why, was answered. */
export function useMarkReviewReason(initialGoal: string): KeptMarkReason | null {
  // Read while rendering and cleared after, so Strict Mode's second render sees it too.
  const [reason] = useState(() => initialGoal.trim() !== '' && reviewNext?.words === initialGoal ? reviewNext.reason : null);
  useEffect(() => { reviewNext = null; }, []);
  return reason;
}

/** `again`: the same request once more, for which a mark that points still points. */
function reviewReason(then: MarkAtCapture | null, again: boolean): KeptMarkReason | null {
  if (markChangedSince(then)) return 'changed';
  return then?.pointed && !again && markAtCapture().area.hasArea ? 'pointed' : null;
}

/**
 * Holds a request to the area that was marked when it was made. Every pass that goes on from a kept result, whichever
 * control sent it, is asked about here first; one whose mark changed becomes a fresh request, which captures the mark as it
 * is now and shows it on its Send card before anything is sent.
 */
export function useKeptMark(controller: GeneralImageTaskController | null, onDeclined: ((goal: string) => void) | undefined) {
  const byCapture = useRef(new WeakMap<GeneralImageCapture, MarkAtCapture>());
  const asked = useRef<MarkAtCapture | null>(null);
  const declined = useRef(onDeclined);
  useEffect(() => { declined.current = onDeclined; });
  useEffect(() => {
    const session = generalImageFollowups(controller);
    session?.onKeptRequest((words, again) => {
      // With nowhere to open a fresh request, taking the words would lose them.
      const reason = declined.current ? reviewReason(asked.current, again) : null;
      if (!declined.current || reason === null) return false;
      const goal = stripAskPointerNoteV1(words).trim();
      reviewNext = { words: goal, reason };
      declined.current(goal);
      return true;
    });
    return () => session?.onKeptRequest(null);
  }, [controller]);
  return {
    captured(capture: GeneralImageCapture, mark: MarkAtCapture): void { byCapture.current.set(capture, mark); },
    /** The controller now holds a request made from this capture. */
    asked(capture: GeneralImageCapture): void { asked.current = byCapture.current.get(capture) ?? null; },
    /** The request was given another area. Returns the mark it had, to put back if the answer is refused. */
    answered(mark: MarkAtCapture | null): MarkAtCapture | null { const before = asked.current; asked.current = mark; return before; },
    /** These words are about to be declined for another reason; if the mark is a reason too, their request must stop at its card. */
    declining(words: string): void { const reason = reviewReason(asked.current, false); if (reason !== null) reviewNext = { words, reason }; },
  };
}
