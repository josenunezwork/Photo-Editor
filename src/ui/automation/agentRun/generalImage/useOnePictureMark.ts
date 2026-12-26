import { useEffect, useMemo, useState } from 'react';
import type { AreaEditRect } from '@/lib/automation/generalImage/areaEdit';
import { markedPartOfPhoto, roomAroundMark, type MarkedPart } from '@/lib/automation/generalImage/directPicturePart';
import type { MarkMeaning } from '@/lib/automation/generalImage/newPictureRequest';
import type { Document } from '@/model/Document';
import { askPointedObjectOutlineV1 } from '@/ui/automation/agentRun/creative/partner/area/askAreaPointer';
import type { ActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';

/** The outline a stroke gets on the photo is mostly found before the card opens; the button does not wait longer for it. */
const OUTLINE_WAIT_MS = 2_500;

export interface OnePictureMark {
  /** The thing under the stroke is still being outlined. */
  readonly finding: boolean;
  /** The mark, or the outline of the thing it points at. Null: no mark counts. */
  readonly mask: Float32Array | null;
  /** What "Only this part" sends. Null: with its room the mark is nearly the whole photo. */
  readonly part: MarkedPart | null;
  /** On a cut-out, the place where the change comes. */
  readonly around: AreaEditRect | null;
}
const NO_MARK: OnePictureMark = Object.freeze({ finding: false, mask: null, part: null, around: null });

/** What the person's mark means for one picture, all of it known before the press, so that the card can show it. */
export function useOnePictureMark({ photo, area, says, partOnly, cutOut, shown }: Readonly<{
  photo: Document | null; area: ActiveAskArea; says: MarkMeaning; partOnly: boolean;
  /** What is taken out must not reach the see-through part, so the whole of it has to be known. */
  cutOut: boolean;
  /** Nothing is worked out for a card nobody sees. */
  shown: boolean;
}>): OnePictureMark {
  const mark = shown && photo && says !== 'new-scene' && area.hasArea ? area.featheredMask : null;
  // "Make him smile": the change comes somewhere on the marked thing, not always under the stroke, so its outline counts.
  const wantsThing = says === 'this-one' || says === 'take-out' && (partOnly || cutOut);
  // One answer for each mark: an outline that comes after the wait would change the part under the person's hand.
  const [found, setFound] = useState<Readonly<{ mark: Float32Array; thing: Float32Array | null }> | null>(null);
  const known = found !== null && found.mark === mark;
  useEffect(() => {
    if (!mark || !wantsThing || known) return undefined;
    const leave = new AbortController();
    void askPointedObjectOutlineV1(mark, AbortSignal.any([leave.signal, AbortSignal.timeout(OUTLINE_WAIT_MS)]))
      .then(thing => { if (!leave.signal.aborted) setFound({ mark, thing }); });
    return () => leave.abort();
  }, [mark, wantsThing, known]);
  const finding = mark !== null && wantsThing && !known;
  const mask = mark && wantsThing && known ? found.thing ?? mark : mark;
  const width = photo?.width ?? 0, height = photo?.height ?? 0;
  const part = useMemo(() => mask && partOnly && !finding && says !== 'new-scene' ? markedPartOfPhoto(mask, { width, height }, says) : null,
    [mask, partOnly, finding, says, width, height]);
  const around = useMemo(() => mask && cutOut && !finding && says !== 'new-scene' ? roomAroundMark(mask, { width, height }, says) : null,
    [mask, cutOut, finding, says, width, height]);
  return useMemo(() => mask ? { finding, mask, part, around } : NO_MARK, [finding, mask, part, around]);
}
