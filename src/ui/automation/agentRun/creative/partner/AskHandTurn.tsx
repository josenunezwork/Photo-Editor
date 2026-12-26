import { Suspense, useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';

import { FILL_MODEL_BYTES } from '@/lib/segmentation/fillModelChoice';
import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { takeBackCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { DEFAULT_ROW_CLASS } from '@/ui/primitives/Checkbox';
import { Slider } from '@/ui/primitives/Slider';
import { Switch } from '@/ui/primitives/Switch';
import type { ObjectModelAsk as ObjectModelAskModel } from '@/ui/projects/away/objectModelAsk';
import { AskReply } from './AskConversation';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { ASK_COPY, ASK_PRIMARY_CLASS } from './askCopy';
import { askHandName, type AskHandControl, type AskHandView } from './askHandControl';
import { ASK_HAND_COPY as COPY } from './askHandCopy';
import { ASK_KEPT_PILL_COPY } from './askKeptPillCopy';
import { AskResultBar } from './AskResultBar';

const WORKING = energyView('working');
const FILL_MODEL_MEGABYTES = Math.round(FILL_MODEL_BYTES / 1_000_000);
/** In Ask's narrow column the shared model-download line wraps cleanly: buttons sit on a row of their own, aligned right. */
const ASK_LINE_ROOM = 'min-w-0 px-1 [&>[data-object-model-ask]]:gap-y-1.5 [&>[data-object-model-ask]>:last-child:not(:first-child)]:ml-auto';
const dropSecondPress = (event: MouseEvent) => { if (event.detail > 1) { event.preventDefault(); event.stopPropagation(); } };
const ObjectModelAsk = retryableSurface(async () => ({ default: (await import('@/ui/projects/away/ObjectModelAskLine')).ObjectModelAsk }), 'Better fill', 'inline');

interface AskHandPartProps { readonly hand: AskHandControl; readonly view: AskHandView }
/** `waits`: a draft of Ask's own is on the photo, and the person decides about that one first. */
interface AskHandTurnProps extends AskHandPartProps { readonly waits: boolean }

/** For buttons that leave once they are pressed: the keyboard goes on to the box, where Escape stops and the next words are typed. */
const thenBox = (act: () => void) => (): void => { document.querySelector<HTMLElement>('[data-ask-composer]')?.focus({ preventScroll: true }); act(); };

/** What Send will do, said before the press: the photo as it goes, the person's words, who gets them. */
function AskHandCard({ hand, view, waits }: AskHandTurnProps) {
  const card = useRef<HTMLElement>(null), photo = useDocumentExceptEffectPreview(), [picture, setPicture] = useState<string | null>(null);
  const provider = view.provider!;
  useEffect(() => {
    const leaving = new AbortController();
    void hand.picture(leaving.signal).then((url) => { if (!leaving.signal.aborted) setPicture(url); });
    return () => leaving.abort();
  }, [hand, photo]);
  // The card takes the keyboard from the box, never the button: a second Enter must not send a photo.
  useEffect(() => { if (document.activeElement === document.body || document.activeElement?.matches('[data-ask-composer]')) card.current?.focus({ preventScroll: false }); }, []);
  return <section ref={card} tabIndex={-1} aria-label={COPY.card(provider)} data-ask-hand-card="true"
    className="grid min-w-0 grid-cols-1 gap-3 rounded-panel bg-panel-raised p-3 outline-none animate-pop-in">
    <div className="flex min-w-0 items-center gap-2.5">
      <div className="h-12 w-16 shrink-0 overflow-hidden rounded">
        {picture ? <img src={picture} alt={COPY.photoAlt} className="h-full w-full object-contain" /> : <div aria-hidden="true" className="h-full w-full bg-panel" />}
      </div>
      <p className="min-w-0 flex-1 break-words text-[13px] leading-5 text-primary">{COPY.quote(view.asks)}</p>
    </div>
    <p data-ask-hand-goes="true" className="break-words text-[13px] font-medium leading-5 text-primary">{waits ? COPY.draftFirst : COPY.goes(provider, view.rows !== null)}</p>
    {waits ? null : <p className="break-words text-[12px] leading-4 text-secondary">{COPY.terms(provider)}</p>}
    <div data-ask-pill-avoid="true" className="grid gap-1">
      {waits ? null : <button type="button" data-ask-hand-send="true" className={`${ASK_PRIMARY_CLASS} w-full`} onClick={thenBox(() => { void hand.send(); })}>{COPY.send}</button>}
      <button type="button" data-ask-hand-dismiss="true" onClick={thenBox(hand.dismiss)}
        className="btn btn-ghost focus-ring ask-focus-ring mo-press justify-self-center rounded px-2 py-1 text-[12px] font-medium leading-4 text-secondary hover:bg-button-fill hover:text-primary">{COPY.dont}</button>
    </div>
  </section>;
}

/** One line for each thing that was done, with how strong it shows and whether it shows at all. */
function AskHandLines({ hand, view }: AskHandPartProps) {
  const rows = view.rows!;
  return <div className="grid min-w-0 gap-2">
    {view.note ? <p role="status" className="break-words text-[13px] leading-5 text-primary">{view.note.line}</p> : null}
    <ul aria-label={COPY.lines} data-ask-hand-lines="true" className="grid min-w-0 gap-0.5 rounded-panel bg-panel-raised p-1.5" onPointerLeave={() => hand.light(null)}>
      {rows.map((row, i) => <li key={i} data-ask-hand-line="true" className={`grid min-w-0 grid-cols-[minmax(0,1fr)_84px] items-center gap-3 rounded px-1.5 transition-colors duration-[var(--motion-fast)] ${view.lit === i ? 'bg-[var(--control-fill-hover)]' : ''}`}
        // A line that comes to lie under a resting pointer lights nothing up: first the photo is seen as it is now.
        onPointerMove={(event) => { if (event.movementX || event.movementY) hand.light(i); }} onFocus={() => hand.light(i)} onBlur={() => hand.light(null)}>
        <Switch label={<span className={`break-words text-[13px] leading-5 ${row.on ? 'text-primary' : 'text-secondary'}`}>{row.say}</span>} aria-label={COPY.shown(row.say)} checked={row.on} rowClassName={`${DEFAULT_ROW_CLASS} hover:!bg-transparent active:!bg-transparent`}
          onChange={(event) => hand.setOn(i, event.target.checked)} />
        {row.whole ? null : <Slider label={COPY.strength(row.say)} ariaLabel={COPY.strength(row.say)} min={0} max={100} step={1} value={row.amount} valueText={`${row.amount}%`} defaultValue={100} disabled={!row.on}
          onChange={(amount) => hand.setAmount(i, amount)} />}
      </li>)}
    </ul>
    <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-3 px-1 text-[12px] leading-4 text-secondary">
      {view.stage !== null ? <><span className="inline-flex items-center gap-x-1.5"><span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={WORKING} /></span><span role="status">{COPY.working[view.stage]}</span></span>
        <span className="-ml-1.5 inline-flex items-center"><button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={thenBox(hand.stop)}>{ASK_COPY.stop}</button></span></>
        : <><span>{view.evened ? COPY.faint : COPY.notQuite}</span>
          {/* The words of these buttons line up with the sentence when they stand on a line of their own. */}
          <span className="-ml-1.5 inline-flex items-center gap-x-1.5">
            <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={view.note?.retry ? hand.retry : hand.again}>{COPY.again}</button>
            {view.earlier ? <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={thenBox(() => takeBackCanvasDraft(() => hand.undo(), 'ask-picture'))}>{ASK_COPY.undoKeep}</button> : null}
          </span></>}
    </div>
    {view.stage === null && view.fillModel ? <AskHandFillModelLine hand={hand} fillModel={view.fillModel} /> : null}
  </div>;
}

/** One short line under the strokes offering the on-device fill model when a large heal ran without it. */
function AskHandFillModelLine({ hand, fillModel }: { readonly hand: AskHandControl; readonly fillModel: NonNullable<AskHandView['fillModel']> }) {
  if (fillModel.stage === 'downloading') {
    const progress = fillModel.progress ?? { loaded: 0, total: 0 };
    const here = progress.total > 0 && progress.loaded >= progress.total;
    const pct = progress.total > 0 ? Math.min(100, Math.floor(100 * progress.loaded / progress.total)) : 0;
    return <div data-ask-hand-fill-model="downloading" className="flex min-h-7 min-w-0 items-center justify-between gap-2 px-1 text-[12px] leading-4 text-secondary">
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <BusyMark progress={progress.total > 0 && !here ? progress.loaded / progress.total : null} size={14} />
        <span className="tabular-nums" role="status">{here ? COPY.fillModelStarting : `${COPY.fillModelDownloading} · ${pct}%`}</span>
      </span>
      <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={thenBox(hand.dismissFillModel)}>{COPY.fillModelCancel}</button>
    </div>;
  }
  const ask: ObjectModelAskModel = {
    state: fillModel.stage === 'ask' ? 'ask' : 'failed',
    offline: fillModel.stage === 'offline',
    megabytes: FILL_MODEL_MEGABYTES,
    progress: null, goesOn: false, ready: false, failures: 0, cancellable: false,
    download() { void hand.downloadFillModel(); },
    withdraw: hand.dismissFillModel,
  };
  return <div data-ask-hand-fill-model={fillModel.stage} className={ASK_LINE_ROOM} onClickCapture={dropSecondPress}>
    <Suspense fallback={null}><ObjectModelAsk ask={ask} question={COPY.fillModelAsk} onNotNow={thenBox(hand.dismissFillModel)} quiet /></Suspense>
  </div>;
}

/** After Keep: what was done, and the editor's own Undo of that one step while it is the newest. */
function AskHandKept({ command, name }: NonNullable<AskHandView['kept']>) {
  const undoTop = useEditorStore((state) => state.history.undoStack.at(-1) === command), redoTop = useEditorStore((state) => state.history.redoStack.at(-1) === command);
  const undone = useEditorStore((state) => state.history.redoStack.includes(command));
  const step = (way: 'undo' | 'redo') => { if (!openTextEditRefusesUndo()) useEditorStore.getState()[way](); };
  return undone
    ? <AskReply line={ASK_COPY.replyUndone} kind="undone" action={redoTop ? <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={() => step('redo')}>{ASK_KEPT_PILL_COPY.keepAgain}</button> : null} />
    : <AskReply line={ASK_COPY.keptReceipt} kind="kept" detail={name} action={undoTop ? <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={() => step('undo')}>{ASK_COPY.undoKeep}</button> : null} />;
}

/** The hand's part of the thread, under the person's words. */
export function AskHandTurn({ hand, view, waits }: AskHandTurnProps) {
  if (!view.turn) return null;
  if (view.show === 'card') return <AskHandCard key={view.turn.id} hand={hand} view={view} waits={waits} />;
  if (view.show === 'strokes' && view.rows) return <AskHandLines hand={hand} view={view} />;
  if (view.show === 'kept' && view.kept) return <AskHandKept {...view.kept} />;
  if ((view.show !== 'ended' && view.show !== 'away') || !view.note) return null;
  const { line, retry, engine } = view.note, [act, says] = engine ? [hand.toEngine, ASK_COPY.engineOneLineLink('')] : [hand.retry, COPY.again];
  return <AskReply line={line} action={retry || engine ? <button type="button" className={ASK_QUIET_ACTION_CLASS} onClick={act}>{says}</button> : null} />;
}

/** On the photo: the bar with Before, Discard and Keep, and the place of the line under the pointer. */
export function AskHandOnPhoto({ hand, view }: AskHandPartProps) {
  const [host] = useState(() => document.getElementById('canvas-workspace')), viewport = useEditorStore((state) => state.viewport), rows = view.rows;
  if (!host || !rows) return null;
  const showsAny = rows.some((row) => row.on && row.amount > 0), lit = view.lit === null || view.before ? null : rows[view.lit];
  return createPortal(<>
    {lit?.on ? <div aria-hidden="true" data-ask-hand-lit="true" className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
      {lit.places.map((place, i) => <div key={i} className="absolute rounded border border-ask animate-fade-in motion-reduce:animate-none"
        style={{ left: viewport.panX + place.x * viewport.zoom, top: viewport.panY + place.y * viewport.zoom, width: place.w * viewport.zoom, height: place.h * viewport.zoom }} />)}
    </div> : null}
    <AskResultBar label={ASK_COPY.draftBar} name={askHandName(rows)} rootProps={{ 'data-ask-draft-bar': 'true', 'data-automation-workspace-host': 'true' }}
      className="absolute z-[9] -translate-x-1/2"
      style={{ bottom: 'var(--canvas-draft-bottom, 12px)', left: 'var(--canvas-draft-x, 50%)', width: 'var(--canvas-draft-width, calc(100% - 24px))', maxWidth: 640 } as CSSProperties}
      before={{ showing: view.before, available: true, onChange: hand.before }} discard={{ onDiscard: hand.discard }}
      keep={{ onKeep: () => { void hand.keep(); }, canKeep: showsAny && !view.before, beat: view.stage === null ? 1 : 0 }} />
  </>, host);
}
