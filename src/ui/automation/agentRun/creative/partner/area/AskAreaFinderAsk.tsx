import { useEffect, useRef, type MouseEvent } from 'react';
import { PROMPT_OBJECT_MODEL_BYTES } from '@/lib/segmentation/promptObjectModelChoice';
import { ObjectModelAsk } from '@/ui/projects/away/ObjectModelAskLine';
import { objectModelMegabytes, type ObjectModelAsk as ObjectModelAskModel } from '@/ui/projects/away/objectModelAsk';
import { BAND_LINE, GHOST } from '@/ui/projects/projectButtonStyles';
import { ASK_AREA_COPY } from './askAreaCopy';
import { declineAskAreaFinder, dismissAskAreaFinderNote, useAskAreaFinderQuestion, useAskAreaFinderSendHeld } from './askAreaFinderQuestion';
import { downloadAskAreaFinder, reconsiderAskAreaFinder } from './askAreaSegmentation';

/**
 * The question and the line it leaves behind take each other's place, so a double click on Download… would otherwise
 * press Download, the yes, before the person has seen the question.
 */
const dropSecondPress = (event: MouseEvent) => { if (event.detail > 1) { event.preventDefault(); event.stopPropagation(); } };

/** In the narrow box the shared line wraps: its buttons get a row of their own, set off from the sentence and at the right. */
const ASK_LINE_ROOM = 'min-w-0 [&>[data-object-model-ask]]:gap-y-1.5 [&>[data-object-model-ask]>:last-child:not(:first-child)]:ml-auto';

/**
 * The object finder's download question over Ask's box: the project screens' own line, with this model's sentence. The
 * running download is not drawn here; the composer bar already shows it with its Cancel. `photoKey` names the open
 * photo's revision: what was said about the last mark goes when it changes.
 */
export function AskAreaFinderAsk({ photoKey, onAnswered }: {
  readonly photoKey: string;
  /** The pressed button goes with its line, so the caller takes the focus. */
  readonly onAnswered: () => void;
}) {
  const question = useAskAreaFinderQuestion();
  const sendHeld = useAskAreaFinderSendHeld();
  const shownFor = useRef(photoKey);
  useEffect(() => {
    if (shownFor.current === photoKey) return;
    shownFor.current = photoKey;
    dismissAskAreaFinderNote();
  }, [photoKey]);
  if (question === 'none') return null;
  if (question === 'without') {
    return <div className={`${BAND_LINE} flex-wrap`} data-ask-area-finder="without" onClickCapture={dropSecondPress}>
      <p role="status" className="min-w-0 flex-1">{ASK_AREA_COPY.finderWithout}</p>
      <button type="button" className={GHOST} data-ask-area-finder-control="ask-again" onClick={reconsiderAskAreaFinder}>{ASK_AREA_COPY.finderAskAgain}</button>
    </div>;
  }
  const model: ObjectModelAskModel = {
    state: question === 'ask' ? 'ask' : 'failed',
    offline: question === 'offline',
    megabytes: objectModelMegabytes(PROMPT_OBJECT_MODEL_BYTES),
    progress: null, goesOn: false, ready: false, failures: 0, cancellable: false,
    download() { void downloadAskAreaFinder(); onAnswered(); },
    withdraw: declineAskAreaFinder,
  };
  return <div className={ASK_LINE_ROOM} onClickCapture={dropSecondPress}>
    <ObjectModelAsk ask={model} question={ASK_AREA_COPY.finderAsk} onNotNow={onAnswered} quiet />
    {sendHeld && question === 'ask' ? <p role="alert" className="pt-1 text-[12px] leading-4 text-primary" data-ask-area-finder="send-held">{ASK_AREA_COPY.finderSendHeld}</p> : null}
  </div>;
}
