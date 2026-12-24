import { useEffect, useRef } from 'react';
import { BAND_LINE, GHOST, PRIMARY } from '@/ui/projects/projectButtonStyles';
import { currentObjectModelDownloadSettlement } from '@/lib/segmentation/objectModelDownload';
import { ObjectModelAsk, onePress } from './ObjectModelAskLine';
import { useObjectModelAsk } from './objectModelAsk';
import { OBJECT_MODEL_ASK_COPY as COPY } from './objectModelAskCopy';
import type { ObjectModelNeed } from './objectModelNeed';

/** What the line reads of a need: a screen's own try, or a finished run (`ObjectModelRunLine`). */
type ShownNeed = Pick<ObjectModelNeed, 'photos' | 'skipped' | 'clear' | 'setSkipped'>;

/**
 * The model question on a screen whose try stopped for it: Download or Not Now, and after Not Now a sentence saying what
 * is missing. When the download is in, `onAgain` is offered as a button and never pressed for the person; without it
 * the line goes, and the control that started the try is there to press again, unless `finished` says what to do.
 */
export function ObjectModelNeedLine(props: NeedLineProps) {
  return props.need.photos > 0 ? <NeedLine {...props} /> : null;
}

interface NeedLineProps { readonly need: ShownNeed; readonly onAgain?: () => void; readonly finished?: string }

function NeedLine({ need, onAgain, finished }: NeedLineProps) {
  const ask = useObjectModelAsk();
  const box = useRef<HTMLDivElement>(null);
  const here = ask.state === 'on-device' || ask.state === 'allowed';
  // A yes given in another tab leads to `here` with nothing downloaded.
  const downloaded = ask.state === 'on-device' || (here && currentObjectModelDownloadSettlement()?.outcome === 'ready');
  const says = !onAgain && downloaded ? finished : undefined;
  const leaves = here && !onAgain && !says;
  const { clear } = need;
  useEffect(() => { if (leaves) clear(); }, [leaves, clear]);
  if (leaves) return null;
  // The pressed button goes with its line, so focus stays on the line rather than falling to the page.
  const skip = (skipped: boolean) => { need.setSkipped(skipped); box.current?.focus({ preventScroll: true }); };
  return <div className="focus-ring min-w-0 rounded" data-object-model-need={here ? 'finished' : need.skipped ? 'skipped' : 'ask'} ref={box} tabIndex={-1}>
    {says ? <p className={BAND_LINE} role="status">{says}</p> : here ? <div className={`${BAND_LINE} flex-wrap`}>
      {/* Not downloaded yet: pressing Try Again downloads on the yes already given. */}
      <p role="status">{downloaded ? COPY.finished : COPY.without(need.photos)}</p>
      <button className={PRIMARY} onClick={onePress(() => onAgain?.())} type="button">{COPY.tryAgain}</button>
    </div> : need.skipped && ask.state !== 'downloading' ? <div className={`${BAND_LINE} flex-wrap`}>
      <p role="status">{COPY.without(need.photos)}</p>
      <button className={GHOST} onClick={onePress(() => skip(false))} type="button">{COPY.askAgain}</button>
    </div> : <ObjectModelAsk ask={ask} onNotNow={() => skip(true)} />}
  </div>;
}
