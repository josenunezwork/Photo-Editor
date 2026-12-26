import { useMemo, useState } from 'react';
import type { GeneralImageDiscardWait, GeneralImageEmptyTurn, GeneralImageLiveTurn, GeneralImagePausedTurn, GeneralImageThreadSeat, GeneralImageWaitingPicture } from '@/ui/automation/agentRun/generalImage/generalImageThreadSeat';

/** What the engine's panel publishes about its turn in Ask's thread, and the seat it publishes through. */
export function useEngineThreadSeat(composerHoldsWords: boolean, columnShown: boolean) {
  /** While its run is live the turn lends the box its queue and the send seat its Stop. */
  const [liveTurn, onLiveTurn] = useState<GeneralImageLiveTurn | null>(null);
  const [startShown, onStartShown] = useState(false);
  /** Its card has no way to start, or its one picture did not come: the next send from Ask's box puts it away first. */
  const [nothingToStart, onNothingToStart] = useState<GeneralImageEmptyTurn | null>(null);
  /** A paused engine request, which Activity lists under Needs You with the panel's own words. */
  const [pausedTurn, onPausedTurn] = useState<GeneralImagePausedTurn | null>(null);
  /** A discarded engine result still offering Undo: the next send from Ask's box ends that wait first, if its words start a request. */
  const [discardWaiting, onDiscardWaiting] = useState<GeneralImageDiscardWait | null>(null);
  const [onePicture, onOnePicture] = useState<GeneralImageWaitingPicture | 'coming' | null>(null);
  const seat = useMemo<GeneralImageThreadSeat>(() => ({ onLiveTurn, onStartShown, onNothingToStart, onPausedTurn, onDiscardWaiting, onOnePicture,
    composerHoldsWords, columnShown }), [composerHoldsWords, columnShown]);
  return { seat, liveTurn, startShown, nothingToStart, pausedTurn, discardWaiting, onePicture };
}
