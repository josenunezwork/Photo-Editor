import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { isSeveral } from '@/lib/automation/agent/creativePartner/tapWish';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { AskClickCanvasPort } from '@/ui/canvas/agent/askSpotPointPort';
import { armClickOnPhoto, MOST_OF_THE_PHOTO, shareOfPhoto, surfaceUnderClick, thingUnderClick, wholeToTakeOut } from './armClickOnPhoto';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { answerTapByWords, setTapLooks } from './askTapHears';
import { finderForTakingOut, guessRunsOn } from './takeOutFinder';
import { AskWaitingRow } from './AskWaitingRow';
import { setAskAreaLitThing, useAskAreaThings, type AskAreaThing } from './area/askAreaThings';
import { isLargerThanNamed } from './partOrWhole';
import { usePartOrWhole } from './PartOrWholeQuestion';
import type { AskTap, AskTapWish } from './useAskTap';

const COPY = {
  where: ({ thing }: AskTapWish) => (isSeveral(thing) ? `Where are ${thing}? Tap one of them.` : `Where is ${thing}? Tap it.`),
  goes: ({ thing }: AskTapWish) => (thing ? `Tap ${thing}.` : 'Tap what should go.'),
  looking: 'Looking at it…',
  unclear: 'I can’t tell what stands there. Tap another part of it.',
  missed: 'That didn’t work there. Tap another part of it.',
  skip: 'Skip',
  tap: 'Tap on Photo',
  numbers: 'Show Numbers',
  noNumbers: 'Hide Numbers',
  group: 'Things in the photo. Press a number to choose one.',
  number: (at: number, name: string) => `Number ${at.toString()}, ${name}`,
};
const NUMBER = /^(?:(?:the )?(?:number|no\.?|#) ?)?([1-9])[.!]?$/u, SKIPS = /^(?:skip(?: (?:it|that|this))?|leave it(?: out)?|never ?mind|no)[.!]?$/u;

/** A press in the middle of a found thing, for whoever says its number. */
function tapOnPhoto(thing: AskAreaThing): void {
  const { document, viewport, canvasSize, setViewport } = useEditorStore.getState();
  if (!document) return;
  const at = () => { const { viewport: v } = useEditorStore.getState(); return { x: v.panX + thing.x * document.width * v.zoom, y: v.panY + thing.y * document.height * v.zoom }; };
  let { x, y } = at();
  if (x < 0 || y < 0 || x > canvasSize.width || y > canvasSize.height) { setViewport({ panX: viewport.panX + canvasSize.width / 2 - x, panY: viewport.panY + canvasSize.height / 2 - y }); ({ x, y } = at()); }
  window.requestAnimationFrame(() => {
    const sheet = window.document.querySelector('#canvas-workspace [data-canvas-tool-surface]'), box = sheet?.getBoundingClientRect();
    if (box) for (const type of ['pointerdown', 'pointerup']) sheet!.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerdown' ? 1 : 0, clientX: box.left + x, clientY: box.top + y }));
  });
}

/** The numbers on the photo's things, for the keyboard and for programs. */
function Numbers({ list, onPick }: { readonly list: readonly AskAreaThing[]; readonly onPick: (thing: AskAreaThing) => void }) {
  const viewport = useEditorStore(state => state.viewport), photo = useEditorStore(state => state.document), host = document.getElementById('canvas-workspace');
  useEffect(() => () => setAskAreaLitThing(null), []);
  if (!host || !photo) return null;
  return createPortal(<div role="group" aria-label={COPY.group} data-ask-tap-numbers="true" className="pointer-events-none absolute inset-0 z-[8] overflow-clip">
    {list.slice(0, 9).map((thing, at) => <button key={thing.id} type="button" data-ask-number={at + 1} data-automation-workspace-host="true" data-ask-document-shortcuts="true" aria-label={COPY.number(at + 1, thing.name)}
      className="numeric pointer-events-auto absolute grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full border text-[12px] font-semibold leading-none outline-none focus-visible:shadow-[0_0_0_2px_var(--door)]"
      style={{ left: viewport.panX + thing.x * photo.width * viewport.zoom, top: viewport.panY + thing.y * photo.height * viewport.zoom, background: 'black', color: 'var(--canvas-ink)', borderColor: 'var(--canvas-ink)' }}
      onPointerEnter={() => setAskAreaLitThing(thing)} onPointerLeave={() => setAskAreaLitThing(null)} onFocus={() => setAskAreaLitThing(thing)} onBlur={() => setAskAreaLitThing(null)}
      onClick={() => onPick(thing)}>{at + 1}</button>)}
  </div>, host);
}

/** "Where is the marble? Tap it.": one short question under a draft, for a wish that lacks nothing but its place. */
export function AskTapQuestion({ tap, wish }: { readonly tap: AskTap; readonly wish: AskTapWish }) {
  const [stage, setStage] = useState<'aim' | 'looking' | 'unclear' | 'rests' | 'which'>('aim'), [numbered, setNumbered] = useState(false);
  const tapRef = useRef(tap); tapRef.current = tap;
  const { takesOut } = wish, { ask, question: which } = usePartOrWhole(wish.thing);
  const photo = useEditorStore(state => state.document), { things, lineUp } = useAskAreaThings(photo), list = lineUp && things ? things.list : [];
  const waits = stage !== 'rests';
  useEffect(() => { setTapLooks(stage === 'looking'); return () => setTapLooks(false); }, [stage]);
  useEffect(() => {
    if (!waits) return undefined;
    let search: AbortController | null = null;
    const find = async (point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null) => {
      const { document } = useEditorStore.getState();
      if (!document || !port || search) return;
      const own = search = new AbortController();
      setStage('looking');
      try {
        const sure = !takesOut || await finderForTakingOut(own.signal);
        if (own.signal.aborted) return;
        const seen: Selection[] = [], found = await thingUnderClick(port, document, point, own.signal, seen), thing = found && shareOfPhoto(found) <= MOST_OF_THE_PHOTO && (sure || !guessRunsOn(found)) ? found : undefined;
        let goes = thing;
        if (goes && takesOut && isLargerThanNamed(wish.thing, shareOfPhoto(goes))) {
          setStage('which');
          const answer = await ask(goes, own.signal);
          if (own.signal.aborted || answer === null) return;
          goes = answer === 'whole' ? goes : seen[0] && !isLargerThanNamed(wish.thing, shareOfPhoto(seen[0])) ? seen[0] : undefined;
          setStage('looking');
        }
        const place = goes ? takesOut ? await wholeToTakeOut(port, document, goes, own.signal) : Float32Array.from(goes.data) : takesOut ? null : await surfaceUnderClick(port, document, point, own.signal);
        if (own.signal.aborted) return;
        if (!place || useEditorStore.getState().document !== document || !tapRef.current.answer(place)) setStage('unclear');
      } catch {
        if (!own.signal.aborted) setStage('unclear');
      } finally {
        if (search === own) search = null;
      }
    };
    const release = armClickOnPhoto((point, port) => { void find(point, port); }, () => { search?.abort(); setStage('rests'); });
    if (!release) setStage('rests');
    return () => { search?.abort(); release?.(); };
  }, [ask, takesOut, waits, wish.thing]);
  const pick = (thing: AskAreaThing) => { if (stage === 'rests') setStage('aim'); window.setTimeout(() => tapOnPhoto(thing), 0); };
  const pickRef = useRef(pick); pickRef.current = pick;
  const listRef = useRef(list); listRef.current = list;
  useEffect(() => answerTapByWords(words => {
    const said = words.trim().toLowerCase(), thing = listRef.current[Number(NUMBER.exec(said)?.[1]) - 1];
    if (thing) pickRef.current(thing); else if (SKIPS.test(said)) tapRef.current.skip(); else return false;
    return true;
  }), []);
  const line = stage === 'looking' ? COPY.looking : stage === 'unclear' ? COPY.unclear : tap.missed ? COPY.missed : wish.takesOut ? COPY.goes(wish) : COPY.where(wish);
  if (stage === 'which' && which) return which;
  return <div role="status" data-ask-tap={stage} className="grid min-w-0 gap-1">
    <AskWaitingRow sentence={line} onCancel={tap.skip} cancel={COPY.skip} reveal>
      {stage === 'rests' ? <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={() => setStage('aim')}>{COPY.tap}</button> : null}
      {list.length > 0 ? <button type="button" aria-pressed={numbered} className={ASK_QUIET_ACTION_CLASS} onClick={() => setNumbered(!numbered)}>{numbered ? COPY.noNumbers : COPY.numbers}</button> : null}
    </AskWaitingRow>
    {numbered && stage !== 'looking' ? <Numbers list={list} onPick={pick} /> : null}
  </div>;
}
