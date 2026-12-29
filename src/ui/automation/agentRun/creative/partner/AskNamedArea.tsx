import { useEffect, useRef } from 'react';

import { isSeveral, readTapWish, thingToFindV1 } from '@/lib/automation/agent/creativePartner/tapWish';
import { useEditorStore } from '@/state/editorStore';
import { completeAskAreaMarkedGesture, getAskAreaRawState, type AskPendingAreaRequest } from './area/askAreaState';
import type { AskAreaThing } from './area/askAreaThings';
import { AskThingNumbers } from './AskThingNumbers';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { useNamedThing } from './useNamedThing';

const COPY = {
  finding: (thing: string) => `Looking for ${thing}…`,
  which: (thing: string) => `More than one could be ${thing}. Press its number.`,
  isIt: (thing: string) => (isSeveral(thing) ? `Are these ${thing}?` : `Is this ${thing}?`),
  none: (thing: string) => `I can’t find ${thing} in the photo.`,
  yes: 'Yes',
};

/** Ask waits for a click on the thing a wish is for: where the wish names it, it is looked for meanwhile, and one sure find is that click. */
export function AskNamedArea({ pending }: { readonly pending: AskPendingAreaRequest }) {
  const wish = readTapWish(pending.text), thing = wish?.takesOut ? wish.thing : thingToFindV1(pending.text), named = useNamedThing(thing, wish?.takesOut ?? false, true);
  const choosing = useRef<AbortController | null>(null);
  useEffect(() => () => { choosing.current?.abort(); }, []);
  const choose = async (found: AskAreaThing) => {
    const { document } = useEditorStore.getState();
    if (!document || choosing.current) return;
    const own = choosing.current = new AbortController();
    const mark = await named.markOf(found, own.signal).catch(() => null);
    if (choosing.current === own) choosing.current = null;
    if (own.signal.aborted) return;
    // A click or another request that came meanwhile has settled it.
    if (mark && getAskAreaRawState().pendingRequest?.key === pending.key) completeAskAreaMarkedGesture({ documentId: document.id, revision: document.revision, width: document.width, height: document.height }, mark);
    else named.leave();
  };
  const chooseRef = useRef(choose); chooseRef.current = choose;
  const [sure] = named.stage === 'sure' ? named.things : [];
  useEffect(() => { if (sure) void chooseRef.current(sure); }, [sure]);
  if (named.stage === 'off') return null;
  const line = named.stage === 'several' ? COPY.which(thing) : named.stage === 'unsure' ? COPY.isIt(thing) : named.stage === 'none' ? COPY.none(thing) : COPY.finding(thing);
  return <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-1" data-ask-named-area={named.stage}>
    <p role="status" className="text-[13px] leading-5 text-primary">{line}</p>
    {named.stage === 'unsure' ? <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={() => { void choose(named.things[0]!); }}>{COPY.yes}</button> : null}
    {named.stage === 'several' ? <AskThingNumbers list={named.things} rest={named.all} onPick={found => { void choose(found); }} /> : null}
  </div>;
}
