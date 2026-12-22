import { useEffect, useRef } from 'react';
import { BAND_LINE, GHOST, PRIMARY } from '@/ui/projects/projectButtonStyles';
import { ObjectModelAsk } from './ObjectModelAskLine';
import { useObjectModelAsk } from './objectModelAsk';
import { OBJECT_MODEL_ASK_COPY as COPY } from './objectModelAskCopy';
import type { ObjectModelNeed } from './objectModelNeed';

/**
 * The model question on a screen whose try stopped for it: Download or Not Now, and after Not Now a sentence saying what
 * is missing. When the download is in, `onAgain` is offered as a button and never pressed for the person; without it
 * the line goes, and the control that started the try is there to press again.
 */
export function ObjectModelNeedLine({ need, onAgain }: { readonly need: ObjectModelNeed; readonly onAgain?: () => void }) {
  return need.photos > 0 ? <NeedLine need={need} onAgain={onAgain} /> : null;
}

function NeedLine({ need, onAgain }: { readonly need: ObjectModelNeed; readonly onAgain?: () => void }) {
  const ask = useObjectModelAsk();
  const box = useRef<HTMLDivElement>(null);
  const here = ask.state === 'on-device' || ask.state === 'allowed';
  const leaves = here && !onAgain;
  const { clear } = need;
  useEffect(() => { if (leaves) clear(); }, [leaves, clear]);
  if (leaves) return null;
  // The pressed button goes with its line, so focus stays on the line rather than falling to the page.
  const skip = (skipped: boolean) => { need.setSkipped(skipped); box.current?.focus({ preventScroll: true }); };
  return <div className="focus-ring min-w-0 rounded" data-object-model-need={here ? 'finished' : need.skipped ? 'skipped' : 'ask'} ref={box} tabIndex={-1}>
    {here ? <div className={`${BAND_LINE} flex-wrap`}>
      <p role="status">{COPY.finished}</p>
      <button className={PRIMARY} onClick={onAgain} type="button">{COPY.tryAgain}</button>
    </div> : need.skipped && ask.state !== 'downloading' ? <div className={`${BAND_LINE} flex-wrap`}>
      <p role="status">{COPY.without(need.photos)}</p>
      <button className={GHOST} onClick={() => skip(false)} type="button">{COPY.askAgain}</button>
    </div> : <ObjectModelAsk ask={ask} onNotNow={() => skip(true)} />}
  </div>;
}
