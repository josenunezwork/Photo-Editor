import { useMemo, useState } from 'react';
import { DIRECT_PICTURE_WHOLE_PHOTO, directPictureHoldMicros, type DirectPictureShare, type DirectPictureWholePhoto } from '@/lib/automation/generalImage/directPicture';
import { wholePhotoMisfit } from '@/lib/automation/generalImage/directPictureFrame';
import type { MarkedPart } from '@/lib/automation/generalImage/directPicturePart';
import { markMeaning, movesOutlines, removesWhatIsMarked, type MarkMeaning } from '@/lib/automation/generalImage/newPictureRequest';
import { readSceneStagingRequest } from '@/lib/automation/generalImage/sceneStagingRequest';
import { meetsSeeThrough } from '@/lib/automation/generalImage/seeThroughPhoto';
import type { GeneralImageTaskView, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { Document } from '@/model/Document';
import type { ActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { engineMakesOnePicture, onePictureWords } from '@/ui/automation/agentRun/creative/partner/host/onePictureOffer';
import { useCutOut } from './useCutOut';
import { useOnePictureMark } from './useOnePictureMark';

export interface OnePicture {
  /** The card offers one picture; false once the person asked for the planner instead. */
  readonly offered: boolean;
  /**
   * The card's quiet second way. "Remove this" over a mark: this device's own free fill, which sends nothing. Everything
   * else: the planner. Null for a new scene, which the planner does not make.
   */
  readonly instead: 'fill' | 'plan' | null;
  /** Why the only way is closed: another photo goes along, or this engine cannot ask Google for a picture now. */
  readonly closed: 'other-photo' | 'no-picture' | null;
  /** Why nothing can go. The card says it in place of the price and the button, and nothing starts. */
  readonly none: 'small' | 'long' | 'long-scene' | 'long-mark' | 'see-through' | 'see-through-mark' | 'unmarked' | null;
  /** For one of these two reasons there is no Send, so the next words from Ask's box put the card away. Never the one over a picture that waits. */
  readonly withoutSend: boolean;
  /** No picture size takes a photo this long, so the part around the mark goes and there is nothing to choose. */
  readonly partAlone: boolean;
  /** Exactly what Google reads. */
  readonly words: string;
  /** What the press sends. */
  readonly share: DirectPictureShare;
  readonly setShare: (share: DirectPictureShare) => void;
  /** The person chose "Only this part", but their mark is too large for it, so `share` is the whole photo. */
  readonly tooLarge: boolean;
  /** The thing under the mark is still being outlined, and nothing can be pressed: what goes is not known yet. */
  readonly finding: boolean;
  /** The part that goes; null when the whole photo does. */
  readonly part: MarkedPart | null;
  /** The mark, or the outline of the thing it points at, on the photo's own grid. Null where no mark counts: its place then stays here too. */
  readonly markMask: Float32Array | null;
  readonly markSays: MarkMeaning;
  /** Something is marked, whatever these words make of it. */
  readonly marked: boolean;
  readonly holdMicros: number;
  readonly planInstead: () => void;
  /** The card is open over the picture that waits, for one more of the same. */
  readonly another: boolean;
  /** Opens it there. False, and nothing happens, while no picture can be asked for. */
  readonly askAnother: () => boolean;
  /** Back to the picture that waits. */
  readonly back: () => void;
}

/** The task of the one picture that is here and waits for Keep. */
export function onePictureWaiting(view: GeneralImageTaskView | null): string | null {
  return view?.directPicture && (view.phase === 'ready' || view.phase === 'partial') && view.candidates.length > 0 ? view.taskId : null;
}

/**
 * The send card's quick way: words that need a new picture get one, made from the photo at once, before any planner.
 * While the engine is still being reached the card already shows it, so it does not change under the person's hand.
 */
export function useOnePicture({ goal, document, area, shown, worker, imageServicesOn, otherWork, waiting = null, rule = DIRECT_PICTURE_WHOLE_PHOTO }: Readonly<{
  goal: string;
  document: Document | null;
  area: ActiveAskArea;
  /** A send card is on screen. */
  shown: boolean;
  /** Null while it is being reached. */
  worker: GeneralImageWorkerStatus | null;
  imageServicesOn: boolean;
  /** Something goes along that only the planned way takes: a reference photo, a collection, a frame. */
  otherWork: boolean;
  /** `onePictureWaiting`: "another one" opens the card over that picture. */
  waiting?: string | null;
  rule?: DirectPictureWholePhoto;
}>): OnePicture {
  const [planned, setPlanned] = useState(false);
  const [chosen, setShare] = useState<DirectPictureShare | null>(null);
  const [openOver, setOpenOver] = useState<string | null>(null);
  // Once the next picture is on its way the card has done its work, also when none comes and the same picture waits again.
  if (openOver !== null && openOver !== waiting) setOpenOver(null);
  const words = useMemo(() => onePictureWords(goal, document, true), [goal, document]);
  const offered = !planned && !otherWork && words !== null && (worker === null || imageServicesOn && engineMakesOnePicture(worker, words));
  const onlyWay = readSceneStagingRequest(goal), meant = markMeaning(words ?? goal);
  const misfit = document === null ? null : wholePhotoMisfit(document.width, document.height);
  const partOnly = area.hasArea && meant !== 'new-scene' && (misfit !== null || (chosen ?? (rule === 'with-send' ? 'whole-photo' : 'marked-part')) === 'marked-part');
  const cutOut = useCutOut(document, shown && offered && movesOutlines(words));
  const mark = useOnePictureMark({ photo: document, area, says: meant, partOnly, cutOut: cutOut !== null, shown: shown && offered });
  const white = useMemo(() => cutOut !== null && document !== null && !mark.finding && (mark.around === null || meetsSeeThrough(cutOut, mark.around, document)), [cutOut, document, mark]);
  const tooLarge = partOnly && !mark.finding && mark.part === null, share = partOnly && !tooLarge ? 'marked-part' : 'whole-photo';
  // In a part of the photo another background comes where the mark is, like any new thing.
  const markSays = meant === 'background' && share === 'marked-part' ? 'put-here' : meant;
  const closed = !onlyWay || offered ? null : otherWork ? 'other-photo' : 'no-picture', another = offered && openOver !== null && openOver === waiting;
  const byMark = removesWhatIsMarked(goal);
  const none = misfit === 'small' ? 'small'
    : misfit === 'long' && !partOnly ? meant === 'new-scene' ? 'long-scene' : 'long'
      : misfit === 'long' && tooLarge ? 'long-mark'
        : white ? area.hasArea ? 'see-through-mark' : 'see-through'
          // Asked for "remove this" with nothing marked, a picture would be paid for a guess.
          : byMark && !area.hasArea ? 'unmarked' : null;
  return {
    offered,
    instead: onlyWay ? null : area.hasArea && byMark ? 'fill' : 'plan',
    closed,
    none,
    withoutSend: closed !== null || (offered && none !== null && !another),
    partAlone: misfit === 'long',
    words: words ?? goal.trim(),
    share,
    setShare,
    tooLarge,
    finding: mark.finding,
    part: mark.part,
    markMask: markSays === 'background' ? null : mark.mask,
    markSays,
    marked: area.hasArea,
    holdMicros: directPictureHoldMicros(words ?? goal),
    planInstead: () => setPlanned(true),
    another,
    askAnother: () => { if (offered) setOpenOver(waiting); return offered; },
    back: () => setOpenOver(null),
  };
}
