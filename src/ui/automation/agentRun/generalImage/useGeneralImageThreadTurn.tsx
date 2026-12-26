import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GeneralImageTaskPhase, GeneralImageTaskView, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GeneralImageLiveRequirements } from './GeneralImageLiveRequirements';
import { generalImageRequestSentence } from './generalImageLiveLine';
import { generalImageProgressStopShown } from './GeneralImageProgress';
import { createGeneralImageThreadLiveLineSource, GeneralImageThreadLiveLine } from './GeneralImageThreadLiveLine';
import { GeneralImageThreadContext, type GeneralImagePausedTurn, type GeneralImageWaitingPicture } from './generalImageThreadSeat';

interface GeneralImageThreadTurnInput {
  readonly view: GeneralImageTaskView | null;
  readonly runLive: boolean;
  readonly worker: GeneralImageWorkerStatus | null;
  readonly imageServiceAllowed: boolean;
  /** Where the run works, for the line under its row. */
  readonly routeLine: string | null;
  /** Ask's box's words, for the live run; the same steer as the direction field. True when the engine took them. */
  readonly queue: (text: string) => boolean;
  readonly stop: () => void;
  readonly hold: () => void;
  readonly cancelHold: () => void;
  /** Whether the result on screen can be kept now. */
  readonly canKeep: boolean;
  readonly picture: GeneralImageWaitingPicture;
  /** A discarded result still offers its Undo. */
  readonly discardPending: boolean;
  readonly finishDiscard: () => void;
  readonly undoDiscard: () => void;
}

const ENDED = new Set<GeneralImageTaskPhase>(['ready', 'partial', 'unsupported', 'failed', 'stopped', 'expired']);

/** What the panel hands Ask while it is drawn as the turn in progress of Ask's thread (`GeneralImageThreadSeat`). */
export function useGeneralImageThreadTurn(input: GeneralImageThreadTurnInput) {
  const seat = useContext(GeneralImageThreadContext);
  const inThread = seat !== null;
  const { view, runLive, discardPending } = input;
  const latest = useRef(input);
  latest.current = input;
  // In the thread a live run is one row (Ask's live line) in the reply's seat; its dots open this panel's rail, Pause
  // and requirements in place. The row reads this source, so the host is handed one element per run, not a prop per tick.
  const [liveLineSource] = useState(createGeneralImageThreadLiveLineSource);
  // Keyed on the stable callbacks, not the seat object, which changes whenever Ask's box gains or loses words.
  const onLiveTurn = seat?.onLiveTurn, onOnePicture = seat?.onOnePicture, onDiscardWaiting = seat?.onDiscardWaiting;
  const makesOnePicture = view?.directPicture !== undefined;
  useEffect(() => {
    if (!onLiveTurn || !runLive) return undefined;
    // In Ask's thread the box's words reach this run's queue only while it is live; one picture reads no more words.
    onLiveTurn({ ...(makesOnePicture ? {} : { queue: (text: string) => latest.current.queue(text) }), stop: () => latest.current.stop(),
      live: <GeneralImageThreadLiveLine source={liveLineSource} /> });
    return () => onLiveTurn(null);
  }, [onLiveTurn, runLive, liveLineSource, makesOnePicture]);
  const onePictureTurn = !makesOnePicture || !view || discardPending ? null : runLive ? 'coming'
    : (view.phase === 'ready' || view.phase === 'partial') && input.canKeep ? 'here' : null;
  /** Its one picture did not come: stopped, declined, or nothing usable in the reply. Nothing is left to keep. */
  const onePictureOver = makesOnePicture && view !== null && !runLive && view.candidates.length === 0 && ENDED.has(view.phase);
  useEffect(() => {
    if (!onOnePicture || onePictureTurn === null) return undefined;
    onOnePicture(onePictureTurn === 'coming' ? 'coming' : {
      keep: () => latest.current.picture.keep(), discard: () => latest.current.picture.discard(), again: () => latest.current.picture.again(),
    });
    return () => onOnePicture(null);
  }, [onOnePicture, onePictureTurn]);
  useEffect(() => {
    if (!onDiscardWaiting || !discardPending) return undefined;
    onDiscardWaiting({ finish: () => latest.current.finishDiscard(), undo: () => latest.current.undoDiscard(),
      ...(makesOnePicture ? { again: () => latest.current.picture.again() } : {}) });
    return () => onDiscardWaiting(null);
  }, [onDiscardWaiting, discardPending, makesOnePicture]);
  const composerHoldsWords = seat?.composerHoldsWords ?? false;
  useLayoutEffect(() => {
    // The rail's Stop moves onto the row under the rail's own condition, and in the thread that rail drew it only while
    // Ask's box holds words (the send seat is Stop otherwise), so the column keeps exactly one Stop. The route line
    // rides under the row, as it sat under the rail.
    liveLineSource.write(inThread && runLive && view ? { view, worker: input.worker, imageServiceAllowed: input.imageServiceAllowed, doing: generalImageRequestSentence(view),
      now: Date.now, onStop: generalImageProgressStopShown(view) && composerHoldsWords ? () => latest.current.stop() : undefined,
      onHold: input.hold, onCancelHold: input.cancelHold,
      parts: <GeneralImageLiveRequirements requirements={view.requirements} activeRequirementIds={view.activeRequirementIds} />,
      routeLine: input.worker !== null ? input.routeLine : null } : null);
  });
  return { inThread, composerHoldsWords, makesOnePicture, onePictureTurn, onePictureOver, askAgain: () => latest.current.picture.again(),
    /** One Stop per turn: the photo's own line draws it only while Ask's column, which has it, is hidden. */
    stopOnPhoto: seat?.columnShown === false ? () => latest.current.stop() : undefined };
}

/**
 * Tells Ask that the panel shows the card (or form) that starts a request, and that a run is paused, so Activity can list it.
 * `putAway` and `again`: nothing in the turn waits for the person (`GeneralImageEmptyTurn`).
 */
export function useGeneralImageThreadNotices(settingUp: boolean, paused: GeneralImagePausedTurn | null, putAway: (() => void) | null, again: (() => void) | null): void {
  const seat = useContext(GeneralImageThreadContext);
  const onStartShown = seat?.onStartShown, onNothingToStart = seat?.onNothingToStart, onPausedTurn = seat?.onPausedTurn;
  useEffect(() => {
    if (!onStartShown || !settingUp) return undefined;
    onStartShown(true);
    return () => onStartShown(false);
  }, [onStartShown, settingUp]);
  const latest = useRef({ putAway, again });
  latest.current = { putAway, again };
  const nothingToStart = putAway !== null, hasAgain = again !== null;
  useEffect(() => {
    if (!onNothingToStart || !nothingToStart) return undefined;
    onNothingToStart({ putAway: () => latest.current.putAway?.(), ...(hasAgain ? { again: () => latest.current.again?.() } : {}) });
    return () => onNothingToStart(null);
  }, [onNothingToStart, nothingToStart, hasAgain]);
  const goal = paused?.goal ?? null, status = paused?.status ?? '', spend = paused?.spend ?? null;
  useEffect(() => {
    if (!onPausedTurn || goal === null) return undefined;
    onPausedTurn({ goal, status, spend });
    return () => onPausedTurn(null);
  }, [onPausedTurn, goal, status, spend]);
}
