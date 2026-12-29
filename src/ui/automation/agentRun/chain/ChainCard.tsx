import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { layersOf } from '@/lib/automation/askChain/layers';
import type { Pixels } from '@/lib/automation/askChain/types';
import { askKeyAction } from '@/lib/shell/askKeys';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { AskReply } from '@/ui/automation/agentRun/creative/partner/AskConversation';
import { ASK_QUIET_ACTION_CLASS } from '@/ui/automation/agentRun/creative/partner/askConversationStyle';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { recordEngineKeepCommand } from '@/ui/automation/agentRun/creative/partner/host/useAskTakesUpPhoto';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { ProgramBoxDraft } from '@/ui/canvas/program-box-lazy/programBoxDraft';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';

import { CHAIN_COPY as COPY, endWords, isUnseen, wrongWords } from './chainCopy';
import type { ChainJob, ChainView } from './chainJob';

const WORKING = energyView('working');
const LINE = 'break-words text-[13px] leading-5 text-primary', NOTE = 'break-words text-[12px] leading-4 text-secondary';

/** The same picture, whatever else was touched: choosing a layer or an area makes a new document, too. */
const looksTheSame = (one: Document, other: Document): boolean => one === other
  || (one.id === other.id && one.layers === other.layers && one.width === other.width && one.height === other.height && one.lutAssets === other.lutAssets);

function Thumb({ picture }: { readonly picture: Pixels }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { ref.current?.getContext('2d')?.putImageData(new ImageData(picture.data, picture.width, picture.height), 0, 0); }, [picture]);
  return <canvas ref={ref} aria-hidden="true" width={picture.width} height={picture.height} className="h-10 w-14 shrink-0 rounded bg-canvas object-contain" />;
}

function Steps({ steps }: Pick<ChainView, 'steps'>) {
  return steps.length ? <ol aria-label={COPY.steps} data-ask-chain-steps="true" className="grid min-w-0 gap-1.5">
    {steps.map(({ number, picture, words }) => <li key={number} className="flex min-w-0 items-center gap-2.5">
      {picture ? <Thumb picture={picture} /> : null}<span className={`min-w-0 flex-1 ${LINE}`}>{words}</span>
    </li>)}
  </ol> : null;
}

/** Shows the result over the photo while this is on screen, and again when the photo is what it was. */
function useResultOnPhoto(job: ChainJob, { end, photo, show }: ChainView, showsBefore: boolean) {
  const actions = useCanvasActions(), document = useEditorStore((state) => state.document);
  const [draft, setDraft] = useState<ProgramBoxDraft | null>(null), [trouble, setTrouble] = useState<string | null>(null), [differs, setDiffers] = useState(false);
  const made = useMemo(() => (show === 'ended' && photo && end?.picture && end.did !== 'ask' ? layersOf(end.picture, photo.pixels) : null), [end, photo, show]);
  const isSame = photo !== null && document !== null && looksTheSame(document, photo.document);
  useEffect(() => {
    if (!made?.ok || !isSame || !document || !actions) return undefined;
    const { frame, hidesPhoto, layers } = made.value, leaving = new AbortController(), { signal } = leaving;
    let mine: ProgramBoxDraft | null = null;
    void (async () => {
      const { openProgramBoxDraft } = await import('@/ui/canvas/program-box-lazy/programBoxDraft');
      if (signal.aborted) return;
      const opened = await openProgramBoxDraft(actions, document, layers.map((one) => ({ ...one, opacity: 1, blendMode: 'normal' })), signal, setTrouble, { frame, hidesPhoto, words: COPY.draft });
      if (signal.aborted) { if (typeof opened !== 'string') opened.drop(); return; }
      if (typeof opened === 'string') { setTrouble(opened); return; }
      mine = opened;
      setTrouble(null);
      setDraft(opened);
      const isAsJudged = await job.isAsJudged(opened.after, signal);
      if (!signal.aborted) setDiffers(isAsJudged === false);
    })().catch(() => { if (!signal.aborted) setTrouble(COPY.draft.failed); });
    return () => { leaving.abort(); mine?.drop(); setDraft(null); };
  }, [actions, document, isSame, job, made]);
  useEffect(() => { draft?.show(!showsBefore); }, [draft, showsBefore]);
  return { draft, differs, layers: made?.ok ? made.value.layers : [], trouble: made && !isSame ? COPY.changed : trouble };
}

/** What Send will do, said before the press; after a reload, what going on will do. */
function BeforeSending({ job, photoUrl, view: { isUnderWay, trouble } }: ChainPartProps & { readonly photoUrl: string | null }) {
  return <>
    <div className="flex min-w-0 items-center gap-2.5">
      {photoUrl ? <img src={photoUrl} alt={COPY.photoAlt} className="h-12 w-16 shrink-0 rounded object-contain" /> : null}
      <p className={`min-w-0 flex-1 ${LINE}`}>{COPY.quote(job.words)}</p>
    </div>
    {isUnderWay ? <p className={LINE}>{COPY.underWay}</p> : null}
    <p data-ask-chain-price="true" className={`${LINE} font-medium`}>{COPY.price(job.canPaint)}</p>
    {isUnderWay ? null : <p className={NOTE}>{COPY.goes(job.canPaint)}</p>}
    {trouble ? <p role="alert" className={LINE}>{trouble}</p> : null}
    <div data-ask-pill-avoid="true" className="grid gap-1">
      <button type="button" data-ask-chain-send="true" className={`${ASK_PRIMARY_CLASS} w-full`} onClick={() => void job.send()}>{isUnderWay ? COPY.goOn : COPY.send}</button>
      <button type="button" className={`${ASK_QUIET_ACTION_CLASS} justify-self-center`} onClick={job.drop}>{isUnderWay ? COPY.drop : COPY.dont}</button>
    </div>
  </>;
}

function Working({ job, view: { began, steps, usd } }: ChainPartProps) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  return <>
    <Steps steps={steps} />
    <p role="status" className="sr-only">{steps.at(-1)?.words ?? COPY.reading}</p>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className={`inline-flex items-center gap-1.5 ${NOTE}`}><span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={WORKING} ask /></span>{steps.length ? COPY.thinking : COPY.reading}</span>
      <span className={`${NOTE} tabular-nums`}>{COPY.soFar(Math.max(0, Math.floor((now - began) / 1000)), usd)}</span>
      <button type="button" data-ask-chain-stop="true" className={ASK_CONTROL_CLASS} onClick={job.stop}>{COPY.stop}</button>
    </div>
  </>;
}

function Question({ job, words }: { readonly job: ChainJob; readonly words: string }) {
  const [said, setSaid] = useState('');
  const send = (): void => { void job.answer(said); };
  return <>
    <p role="status" className={LINE}>{words}</p>
    <textarea aria-label={COPY.answer} placeholder={COPY.answer} rows={2} value={said} className={`${TEXT_AREA_CLASS.panel} resize-none`} onChange={(event) => setSaid(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} />
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={ASK_PRIMARY_CLASS} disabled={!said.trim()} onClick={send}>{COPY.goOn}</button>
      <button type="button" className={ASK_CONTROL_CLASS} onClick={job.drop}>{COPY.drop}</button>
    </div>
  </>;
}

interface Result { readonly shown: ReturnType<typeof useResultOnPhoto>; readonly refusal: string | null; readonly showsBefore: boolean; readonly onBefore: (shows: boolean) => void; readonly onKeep: () => void }
function Ended({ job, onBefore, onKeep, refusal, shown: { differs, draft, layers, trouble }, showsBefore, view: { end, steps, usd } }: ChainPartProps & Result) {
  if (!end) return null;
  const wrong = end.picture ? wrongWords(end) : [], isPainted = end.picture?.stack.some(({ origin }) => origin === 'painted'), said = refusal ?? trouble;
  return <>
    <Steps steps={steps} />
    <div role="status" className="grid gap-1.5">
      <p className={LINE}>{endWords(end)}</p>
      {!end.picture ? <p className={LINE}>{COPY.noPicture}</p> : end.did === 'done' ? <p className={NOTE}>{COPY.done}</p> : <>
        <p className={LINE}>{isUnseen(end) ? COPY.unseen : COPY.notRight}</p>
        {isUnseen(end) ? null : <ul data-ask-chain-wrong="true" className="grid list-disc gap-1 pl-4">{wrong.map((one) => <li key={one} className={LINE}>{one}</li>)}</ul>}
      </>}
      {isPainted ? <p className={NOTE}>{COPY.painted}</p> : null}
      {differs ? <p className={LINE}>{COPY.differs}</p> : null}
    </div>
    {said ? <p role="alert" className={LINE}>{said}</p> : null}
    <p className={NOTE}>{layers.length ? `${COPY.layers(layers.map(({ name }) => name))} ` : ''}{COPY.cost(usd)}</p>
    <div data-ask-pill-avoid="true" className="flex flex-wrap items-center gap-2">
      {draft ? <button type="button" data-ask-chain-keep="true" className={ASK_PRIMARY_CLASS} onClick={onKeep}>{COPY.keep}</button> : null}
      {draft ? <button type="button" aria-pressed={showsBefore} className={`${ASK_CONTROL_CLASS} aria-pressed:bg-accent-surface-strong`} onClick={() => onBefore(!showsBefore)}>{COPY.before}</button> : null}
      {end.did === 'stopped' || end.did === 'paused' ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => void job.goOn()}>{COPY.goOn}</button> : null}
      <button type="button" className={ASK_CONTROL_CLASS} onClick={job.drop}>{COPY.drop}</button>
    </div>
  </>;
}

/** After Keep: the editor's own Undo of that one step, while it is the newest. */
function Kept({ command }: { readonly command: Command | null }) {
  const isNewest = useEditorStore((state) => command !== null && state.history.undoStack.at(-1) === command), isUndone = useEditorStore((state) => command !== null && state.history.redoStack.includes(command));
  return isUndone ? <AskReply line={COPY.undone} kind="undone" />
    : <AskReply line={COPY.kept} kind="kept" action={isNewest ? <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={() => { if (!openTextEditRefusesUndo()) useEditorStore.getState().undo(); }}>{COPY.undo}</button> : null} />;
}

interface ChainPartProps { readonly job: ChainJob; readonly view: ChainView }
/** A job in steps under the person's words: the price and what leaves, the steps, and the result to keep or drop. */
export function ChainCard({ job, photoUrl = null }: { readonly job: ChainJob; readonly photoUrl?: string | null }) {
  const view = job.useView(), { end, show } = view, card = useRef<HTMLElement>(null), [showsBefore, setShowsBefore] = useState(false), [refusal, setRefusal] = useState<string | null>(null);
  const shown = useResultOnPhoto(job, view, showsBefore), { draft } = shown;
  // The card takes the keyboard, never one of its buttons: a second Enter must not send a photo. Nobody who types elsewhere loses it.
  useEffect(() => {
    if (show === 'ended') { setShowsBefore(false); setRefusal(null); }
    if (document.activeElement === document.body || document.activeElement?.matches('[data-ask-composer]') && (document.activeElement as HTMLTextAreaElement).value === '') card.current?.focus();
  }, [show]);
  const keep = (): void => {
    if (!draft) return;
    const no = draft.keep();
    if (no) { setRefusal(no); return; }
    const command = useEditorStore.getState().history.undoStack.at(-1);
    recordEngineKeepCommand(command);
    job.noteKept(command ?? null);
  };
  if (show === 'kept') return <Kept command={view.kept} />;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const { altKey, ctrlKey, key, metaKey, nativeEvent: { isComposing, keyCode }, target } = event, action = askKeyAction({ key, metaKey, ctrlKey, altKey, target, isComposing, keyCode }, event.currentTarget);
    if (event.defaultPrevented || event.repeat) return;
    if (action === 'discard' && show === 'working') job.stop();
    // Without a result to see, Escape could throw away what was paid for: that takes the button.
    else if (action === 'discard' && (draft || (show === 'card' && !view.isUnderWay))) job.drop();
    else if (action === 'keep' && draft) keep();
    else if (action === 'before' && draft) setShowsBefore(!showsBefore);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const body: ReactNode = show === 'card' ? <BeforeSending job={job} view={view} photoUrl={photoUrl} /> : show === 'working' ? <Working job={job} view={view} />
    : end?.did === 'ask' ? <Question job={job} words={endWords(end)} />
      : <Ended job={job} view={view} shown={shown} refusal={refusal} showsBefore={showsBefore} onBefore={setShowsBefore} onKeep={keep} />;
  return <section ref={card} tabIndex={-1} aria-label={COPY.region} aria-busy={show === 'working'} data-ask-chain-card={show} onKeyDown={onKeyDown}
    className="grid min-w-0 grid-cols-1 gap-3 rounded-panel bg-panel-raised p-3 outline-none animate-pop-in">{body}</section>;
}
