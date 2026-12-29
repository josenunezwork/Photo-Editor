import { useEffect, useRef, useState } from 'react';
import { useModelQuestion } from '@/lib/shell/modelQuestion';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { rememberMadeStep, type AnsweredMessage } from '@/lib/command/commandFollowUp';
import { isSeveral } from '@/lib/automation/agent/creativePartner/tapWish';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';
import { armTakeOutByClick, takeOutFound, type TakeOutStage } from './armTakeOutByClick';
import type { AskAreaThing } from './area/askAreaThings';
import { AskThingNumbers } from './AskThingNumbers';
import { readOpenPhoto } from './namedThingOnPhoto';
import { useNamedThing } from './useNamedThing';
import { usePartOrWhole } from './PartOrWholeQuestion';
import { useAskAreaFinderQuestion } from './area/askAreaFinderQuestion';

const the = (thing: string | undefined): string => (thing ? `the ${thing}` : 'what should go');
const COPY = {
  click: (thing: string | undefined) => `Click ${the(thing)}, or paint over it.`,
  button: (thing: string | undefined) => `Click ${the(thing)}`,
  clickRest: 'Click what is left of it, or paint over it.',
  unclear: 'I can’t tell what stands there from what is around it. Paint over it instead.',
  paint: (thing: string | undefined) => `It does not stand apart from what it is on. Paint over ${the(thing)}.`,
  looking: 'Looking at it…',
  filling: 'Filling in what is behind it…',
  refused: 'Nothing was changed. Click it again to try once more.',
  asks: 'Answer the question over the photo first.',
  asksFinder: 'Answer the question below first.',
  taken: 'Filled in from around it. If you still see some of it, click or paint over that too.',
  rest: 'Click What Is Left',
  draw: 'Draw Around It',
  cancel: 'Cancel',
  done: 'Done',
  finding: (thing: string) => `Looking for ${the(thing)}…`,
  found: (thing: string) => `Found ${the(thing)}.`,
  isIt: (thing: string) => (isSeveral(thing) ? `Are these ${the(thing)}?` : `Is this ${the(thing)}?`),
  which: (thing: string) => `More than one could be ${the(thing)}. Click the one you mean, or press its number.`,
  none: (thing: string) => `I can’t find ${the(thing)} in the photo. Click it, or paint over it.`,
  take: (thing: string) => (isSeveral(thing) ? 'Take Them Out' : 'Take It Out'),
  other: 'No, I’ll Click It',
};

/** One click's step. `left`: the things still to click before it. */
interface TakenOut { readonly step: Command; readonly place: Selection; readonly left: readonly string[] }
/** How far the clicks for one message have come. `next`: the thing the next click is for, or what is left of the last one; null while no click is waited for. */
interface Progress { readonly left: readonly string[]; readonly taken: readonly TakenOut[]; readonly next: 'thing' | 'rest' | null }
/** Ask draws a message anew when the photo has changed, and the clicks go on where they were. Only the newest message has any. */
let latest: { readonly key: string; readonly progress: Progress } | null = null;

export interface AskTakeOutByClickProps {
  /** The message these clicks answer. */
  readonly messageKey: string;
  /** What the person named, in order; '' where only a click says what is meant. */
  readonly things: readonly string[];
  /** The whole message, and what it is in the record of what became of it. */
  readonly words: string;
  readonly answers?: AnsweredMessage | undefined;
  /** After a change, so that Ask reads the photo again. */
  readonly onChanged?: () => void;
}

/** "Take the lamp out": Ask says "Click the lamp", and the click takes it out of the photo. */
export function AskTakeOutByClick({ messageKey, things, words, answers, onChanged }: AskTakeOutByClickProps) {
  const actions = useCanvasActions();
  const [progress, setProgress] = useState<Progress>(() => (latest?.key === messageKey ? latest.progress : { left: things, taken: [], next: 'thing' }));
  const [stage, setStage] = useState<TakeOutStage>('aim');
  const { left, taken, next } = progress, last = taken.at(-1) ?? null;
  const isNewestStep = useEditorStore(state => last !== null && state.history.undoStack.at(-1) === last.step);
  const { ask, question: which } = usePartOrWhole(left[0]);
  const changed = useRef(onChanged); changed.current = onChanged;
  const go = (to: Progress) => { latest = { key: messageKey, progress: to }; setProgress(to); };
  const goRef = useRef(go); goRef.current = go;
  const name = next === 'thing' ? left[0] ?? '' : '', named = useNamedThing(name, true, next === 'thing' && actions !== null), namedRef = useRef(named); namedRef.current = named;
  const taking = useRef<AbortController | null>(null), took = useRef<(step: Command, place: Selection) => void>(() => undefined);
  useEffect(() => () => { taking.current?.abort(); }, []);
  /** What was found by its name goes, once the person says so: with the button, its number, or a click on it. */
  const take = async (thing: AskAreaThing) => {
    const { document } = useEditorStore.getState();
    if (!document || !actions || taking.current) return;
    const own = taking.current = new AbortController();
    setStage('filling');
    try {
      const mark = await namedRef.current.markOf(thing, own.signal);
      const done = mark && await takeOutFound(actions, document, createSelectionFromNormalizedMask(document.width, document.height, mark), readOpenPhoto(document), own.signal, (step, place) => { took.current(step, place); });
      if (!done && !own.signal.aborted) { namedRef.current.leave(); setStage('refused'); }
    } catch {
      if (!own.signal.aborted) { namedRef.current.leave(); setStage('unclear'); }
    } finally {
      if (taking.current === own) taking.current = null;
    }
  };
  const takeRef = useRef(take); takeRef.current = take;
  useEffect(() => {
    if (next === null || !actions) return undefined;
    setStage('aim');
    const rests = () => goRef.current({ ...progress, next: null });
    const onTaken = took.current = (step: Command, place: Selection) => {
      const open = next === 'rest' ? left : left.slice(1);
      // `words` and `answers` are the message's, as `messageKey` is: they do not change while this stands.
      if (answers) rememberMadeStep(step, words, answers, (next === 'rest' ? last?.left : left)?.[0] || undefined);
      goRef.current({ left: open, taken: [...taken, { step, place, left }], next: open.length > 0 ? 'thing' : 'rest' });
      changed.current?.();
    };
    const onFound = (point: Readonly<{ x: number; y: number }>): boolean => {
      const { document } = useEditorStore.getState(), known = document && namedRef.current.at(point.x / document.width, point.y / document.height);
      if (known) void takeRef.current(known); else if (taking.current === null) namedRef.current.leave();
      return known !== null || taking.current !== null;
    };
    const release = armTakeOutByClick(actions, next === 'rest' ? last?.place ?? null : null, setStage, onTaken, rests, { thing: next === 'thing' ? left[0] : undefined, ask }, onFound);
    if (!release) rests();
    return release ?? undefined;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `last`, `left` and `taken` are parts of `progress`.
  }, [actions, ask, progress]);
  // Taken back here or anywhere else: the thing is there again, and can be clicked again. Where a click was still waited for, it is now for the thing itself.
  useEffect(() => (last ? useEditorStore.subscribe(({ history }, { history: earlier }) => {
    if (history === earlier || earlier.undoStack.at(-1) !== last.step || history.redoStack.at(-1) !== last.step) return;
    goRef.current({ left: last.left, taken: taken.slice(0, -1), next: latest?.progress.next ? 'thing' : null });
    changed.current?.();
  }) : undefined), [last, taken]);
  const undo = () => { if (isNewestStep && !openTextEditRefusesUndo()) useEditorStore.getState().undo(); };
  const question = useModelQuestion(), asks = (question?.model === 'fill' || question?.model === 'large-fill') && question.stage !== 'downloading';
  const asksFinder = useAskAreaFinderQuestion() === 'ask';
  const waits = next !== null, busy = waits && (stage === 'looking' || stage === 'filling');
  return <div className="grid min-w-0 gap-2" data-ask-take-out={waits ? stage : 'rests'}>
    {waits && stage === 'which' ? which : waits ? <p role="status" className="text-[13px] leading-5 text-primary">
      {stage === 'looking' ? (asksFinder ? COPY.asksFinder : COPY.looking) : stage === 'filling' ? (asks ? COPY.asks : COPY.filling) : stage === 'unclear' ? COPY.unclear : stage === 'paint' ? COPY.paint(left[0]) : stage === 'refused' ? COPY.refused : named.stage === 'finding' ? COPY.finding(name) : named.stage === 'sure' ? COPY.found(name) : named.stage === 'unsure' ? COPY.isIt(name) : named.stage === 'several' ? COPY.which(name) : named.stage === 'none' ? COPY.none(name) : next === 'rest' ? (isNewestStep ? COPY.taken : COPY.clickRest) : COPY.click(left[0])}
    </p> : isNewestStep ? <p role="status" className="text-[13px] leading-5 text-primary">{COPY.taken}</p> : null}
    {waits && stage === 'aim' && named.stage === 'several' ? <AskThingNumbers list={named.things} rest={named.all} onPick={thing => { void take(thing); }} /> : null}
    <div className="flex min-w-0 flex-wrap gap-2">
      {waits && stage === 'aim' && (named.stage === 'sure' || named.stage === 'unsure') ? <button type="button" className={ASK_CONTROL_CLASS} data-ask-take-found="true" onClick={() => { void take(named.things[0]!); }}>{COPY.take(name)}</button> : null}
      {waits && stage === 'aim' && named.stage === 'unsure' ? <button type="button" className={ASK_CONTROL_CLASS} onClick={named.leave}>{COPY.other}</button> : null}
      {waits && stage === 'unclear' ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => useEditorStore.getState().setActiveTool('lasso')}>{COPY.draw}</button> : null}
      {isNewestStep && !busy ? <button type="button" className={ASK_CONTROL_CLASS} onClick={undo}>{ASK_COPY.undoKeep}</button> : null}
      {isNewestStep && next !== 'rest' && !busy ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => go({ ...progress, next: 'rest' })}>{COPY.rest}</button> : null}
      {waits ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => go({ ...progress, next: null })}>{next === 'rest' && !busy ? COPY.done : COPY.cancel}</button>
        : !isNewestStep || left.length > 0 ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => go({ left: left.length > 0 ? left : things.slice(-1), taken: isNewestStep ? taken : [], next: 'thing' })}>{COPY.button(left[0] ?? things.at(-1))}</button> : null}
    </div>
  </div>;
}
