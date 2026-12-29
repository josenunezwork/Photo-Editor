import { useEffect, useRef, useState } from 'react';

import { isSeveral } from '@/lib/automation/agent/creativePartner/tapWish';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { AskClickCanvasPort } from '@/ui/canvas/agent/askSpotPointPort';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { armClickOnPhoto, MOST_OF_THE_PHOTO, readThrough, shareOfPhoto, surfaceUnderClick, thingUnderClick, wholeToTakeOut } from './armClickOnPhoto';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { answerTapByWords, setTapLooks } from './askTapHears';
import { finderForTakingOut, guessRunsOn } from './takeOutFinder';
import { AskWaitingRow } from './AskWaitingRow';
import { useAskAreaThings, type AskAreaThing } from './area/askAreaThings';
import { AskThingNumbers } from './AskThingNumbers';
import { readOpenPhoto } from './namedThingOnPhoto';
import { useNamedThing } from './useNamedThing';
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
  finding: ({ thing }: AskTapWish) => `Looking for ${thing}…`,
  none: ({ thing }: AskTapWish) => (isSeveral(thing) ? `I can’t find ${thing} in the photo. Tap one of them.` : `I can’t find ${thing} in the photo. Tap it.`),
  which: ({ thing }: AskTapWish) => `More than one could be ${thing}. Tap the one you mean, or press its number.`,
  isIt: ({ thing }: AskTapWish) => (isSeveral(thing) ? `Are these ${thing}?` : `Is this ${thing}?`),
  yes: 'Yes',
  other: 'No, I’ll Tap It',
};
const NUMBER = /^(?:(?:the )?(?:number|no\.?|#) ?)?([1-9])[.!]?$/u, YES = /^(?:yes|yep|yeah|ok(?:ay)?|right|that(?:'s| is) (?:it|right))[.!]?$/u, SKIPS = /^(?:skip(?: (?:it|that|this))?|leave it(?: out)?|never ?mind|no)[.!]?$/u;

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

/** "Where is the marble? Tap it.": one short question under a draft, for a wish that lacks nothing but its place. */
export function AskTapQuestion({ tap, wish }: { readonly tap: AskTap; readonly wish: AskTapWish }) {
  const [stage, setStage] = useState<'aim' | 'looking' | 'unclear' | 'rests' | 'which'>('aim'), [numbered, setNumbered] = useState(false);
  const tapRef = useRef(tap); tapRef.current = tap;
  const { takesOut } = wish, named = useNamedThing(wish.thing, takesOut, true), namedRef = useRef(named), choosing = useRef<AbortController | null>(null); namedRef.current = named;
  const { ask, question: which } = usePartOrWhole(wish.thing);
  const photo = useEditorStore(state => state.document), { things, lineUp } = useAskAreaThings(photo), list = lineUp && things ? things.list : [];
  const waits = stage !== 'rests';
  useEffect(() => () => { choosing.current?.abort(); }, []);
  /** What was found by its name takes the place of a tap. Where the photo changed meanwhile, or nothing comes of it, the question stays. */
  const choose = async (thing: AskAreaThing) => {
    const { document } = useEditorStore.getState();
    if (!document || choosing.current) return;
    const own = choosing.current = new AbortController();
    setStage('looking');
    try {
      const mark = await namedRef.current.markOf(thing, own.signal);
      const place = mark && takesOut ? await wholeToTakeOut(readOpenPhoto(document), document, createSelectionFromNormalizedMask(document.width, document.height, mark), own.signal) : mark;
      if (own.signal.aborted) return;
      if (!place || useEditorStore.getState().document !== document || !tapRef.current.answer(place)) { namedRef.current.leave(); setStage('unclear'); }
    } catch {
      if (!own.signal.aborted) { namedRef.current.leave(); setStage('unclear'); }
    } finally {
      if (choosing.current === own) choosing.current = null;
    }
  };
  const chooseRef = useRef(choose); chooseRef.current = choose;
  const [sure] = named.stage === 'sure' ? named.things : [];
  useEffect(() => { if (sure) void chooseRef.current(sure); }, [sure]);
  useEffect(() => { setTapLooks(stage === 'looking'); return () => setTapLooks(false); }, [stage]);
  useEffect(() => {
    if (!waits) return undefined;
    let search: AbortController | null = null;
    const find = async (point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null) => {
      const { document } = useEditorStore.getState();
      if (!document || !port || search || choosing.current) return;
      const known = namedRef.current.at(point.x / document.width, point.y / document.height);
      if (known) { void chooseRef.current(known); return; }
      namedRef.current.leave();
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
        const place = goes ? takesOut ? await wholeToTakeOut(readThrough(port, document), document, goes, own.signal) : Float32Array.from(goes.data) : takesOut ? null : await surfaceUnderClick(port, document, point, own.signal);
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
  const asks = stage !== 'looking' && (named.stage === 'several' || named.stage === 'unsure'), shown = asks ? named.things : list;
  const listRef = useRef(shown); listRef.current = shown;
  const pickShown = (thing: AskAreaThing) => { if (named.things.includes(thing)) void choose(thing); else pick(thing); };
  const pickShownRef = useRef(pickShown); pickShownRef.current = pickShown;
  const asksRef = useRef(asks); asksRef.current = asks;
  useEffect(() => answerTapByWords(words => {
    const said = words.trim().toLowerCase(), thing = listRef.current[Number(NUMBER.exec(said)?.[1]) - 1];
    if (thing) pickShownRef.current(thing); else if (asksRef.current && YES.test(said) && listRef.current.length === 1) pickShownRef.current(listRef.current[0]!); else if (SKIPS.test(said)) tapRef.current.skip(); else return false;
    return true;
  }), []);
  const line = stage === 'looking' ? COPY.looking : stage === 'unclear' ? COPY.unclear : tap.missed ? COPY.missed : named.stage === 'finding' ? COPY.finding(wish) : named.stage === 'several' ? COPY.which(wish) : named.stage === 'unsure' ? COPY.isIt(wish) : named.stage === 'none' ? COPY.none(wish) : wish.takesOut ? COPY.goes(wish) : COPY.where(wish);
  if (stage === 'which' && which) return which;
  return <div role="status" data-ask-tap={stage} className="grid min-w-0 gap-1">
    <AskWaitingRow sentence={line} onCancel={tap.skip} cancel={COPY.skip} reveal>
      {stage === 'rests' ? <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={() => setStage('aim')}>{COPY.tap}</button> : null}
      {asks && named.stage === 'unsure' ? <>
        <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={() => { void choose(named.things[0]!); }}>{COPY.yes}</button>
        <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={named.leave}>{COPY.other}</button>
      </> : null}
      {!asks && named.stage !== 'finding' && list.length > 0 ? <button type="button" aria-pressed={numbered} className={ASK_QUIET_ACTION_CLASS} onClick={() => setNumbered(!numbered)}>{numbered ? COPY.noNumbers : COPY.numbers}</button> : null}
    </AskWaitingRow>
    {asks && named.stage === 'several' ? <AskThingNumbers list={named.things} rest={named.all} onPick={pickShown} /> : numbered && !asks && stage !== 'looking' ? <AskThingNumbers list={list} onPick={pick} /> : null}
  </div>;
}
