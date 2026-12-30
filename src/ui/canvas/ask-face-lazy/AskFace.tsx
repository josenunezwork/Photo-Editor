import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { nextAskFace, NOTHING_ASKED, type AskFaceEvent, type AskFaceNow, type AskRoad, type AskRoadRun, type AskSends, type AskWish } from '@/lib/automation/askFace/askFace';
import { useEditorStore } from '@/state/editorStore';
import { AskLivePlaces } from '@/ui/canvas/ask-live-lazy/AskLivePlaces';
import { useSteadyLine } from '@/ui/canvas/ask-live-lazy/useAskLive';
import { isPhotoFile, namedApart, PROGRAM_BOX_FILES, smallPhoto } from '@/ui/canvas/program-box-lazy/programBoxResults';
import { AskMark } from '@/ui/primitives/AskMark';
import { BUTTON_ASK, BUTTON_ASK_LARGE, BUTTON_GHOST, BUTTON_ICON, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';

import './askFace.css';

import { ASK_FACE_COPY as COPY, priceLine } from './askFaceCopy';
import { AskFaceLens, AskFaceLights } from './AskFaceOnPhoto';
import { AskFaceTable } from './AskFaceTable';

const SMALL = 'text-[12px] leading-4', LINE = 'text-[15px] leading-[22px] text-primary [overflow-wrap:anywhere]', FIELD = 'min-w-0 flex-1 bg-transparent text-[13px] leading-5 text-primary outline-none placeholder:text-secondary';
const NONE: ReadonlySet<string> = new Set();

/** What the road said, for the view. Pieces of text come many times a second: they are drawn once a frame, all else at once. */
function useAskFace(): readonly [AskFaceNow, (event: AskFaceEvent | { readonly kind: 'agreed' } | null) => void] {
  const [shown, setShown] = useState(NOTHING_ASKED), now = useRef(NOTHING_ASKED), frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const send = useCallback((event: AskFaceEvent | { readonly kind: 'agreed' } | null) => {
    now.current = event ? nextAskFace(now.current, event) : NOTHING_ASKED;
    cancelAnimationFrame(frame.current);
    if (event?.kind === 'saying' && 'piece' in event) frame.current = requestAnimationFrame(() => setShown(now.current)); else setShown(now.current);
  }, []);
  return [shown, send];
}

/**
 * Ask as one place: one bar under the photo that says one thing at a time; everything else is seen on the photo itself, or on
 * the files, which lie over the canvas as on a light table. `road` does the work (askFace.ts).
 */
export function AskFace({ firstWish, onClose, onOlder, road }: { readonly road: AskRoad; /** Opens the window with the saved buttons, with these words in it. */ readonly onOlder?: (wish: string) => void; /** Words the person has said already. */ readonly firstWish: string; readonly onClose: (isKept: boolean) => void }) {
  const host = document.getElementById('canvas-workspace'), openId = useEditorStore(state => state.document?.id ?? null);
  const [now, send] = useAskFace(), run = useRef<AskRoadRun | null>(null), root = useRef<HTMLElement>(null), isOpened = useRef(true), chooser = useRef<HTMLInputElement>(null);
  const [wish, setWish] = useState(firstWish), [files, setFiles] = useState<readonly File[] | null>(null), [pictures, setPictures] = useState(true), [showsSent, setShowsSent] = useState(false);
  /** Undefined while it is still looking. */
  const [sends, setSends] = useState<AskSends | null | undefined>(undefined), [about, setAbout] = useState<string | null>(null);
  const [reply, setReply] = useState(''), [answered, setAnswered] = useState<ReadonlySet<number>>(new Set()), [left, setLeft] = useState(NONE), [trouble, setTrouble] = useState<string | null>(null), [saving, setSaving] = useState<string | null>(null), [closes, setCloses] = useState(false), [height, setHeight] = useState(0);
  const { phase, live, plan } = now, line = useSteadyLine(live), sources = useMemo(() => new Map((files ?? []).filter(isPhotoFile).map(file => [file.name, () => smallPhoto(file)])), [files]);
  const open = now.doubts.map((doubt, at) => ({ ...doubt, at })).filter(({ at }) => !answered.has(at)), places = phase === 'plans' ? plan?.places ?? live.places : live.places, isDone = phase === 'done', hasTable = live.tiles.length > 0;

  useEffect(() => () => { run.current?.drop(); run.current = null; }, []);
  useEffect(() => {
    if (phase !== 'say') return undefined;
    const stop = new AbortController();
    setSends(undefined);
    void road.sends(files, stop.signal).catch(() => null).then((found) => { if (!stop.signal.aborted) setSends(found); });
    return () => stop.abort();
  }, [files, openId, phase, road]);
  useEffect(() => {
    if (!root.current || typeof ResizeObserver === 'undefined') return undefined;
    const bar = root.current, watch = new ResizeObserver(() => setHeight(bar.offsetHeight + 24));
    watch.observe(bar);
    return () => watch.disconnect();
  }, [host]);
  // The keyboard goes along with the work. On a plan it stands on the bar and never on the button that pays: Enter held a moment too long must not buy anything.
  useEffect(() => {
    const bar = root.current, at = document.activeElement, isNew = isOpened.current;
    isOpened.current = false;
    if (!bar || (!isNew && at !== null && at !== document.body && !bar.contains(at) && at.checkVisibility?.() !== false)) return;
    ((phase === 'plans' ? null : host?.querySelector<HTMLElement>('[data-ask-face-first]')) ?? bar).focus({ preventScroll: true });
  }, [closes, host, phase]);

  const again = () => { setReply(''); setAnswered(new Set()); setLeft(NONE); setTrouble(null); setCloses(false); };
  const back = () => { run.current?.drop(); run.current = null; again(); send(null); };
  const ask = () => {
    const words = wish.trim();
    if (words === '' || !sends || run.current) return;
    const said: AskWish = { words, files, pictures: pictures && sends.pictures.length > 0 };
    again(); setShowsSent(false); setAbout(files ? null : openId);
    run.current = road.begin(said, send);
  };
  const still = (words: string, agreedUsd = 0) => { if (words.trim() === '' || !run.current) return; const said = words.trim(); again(); run.current.still(said, agreedUsd); };
  const agree = () => { if (!plan) return; send({ kind: 'agreed' }); run.current?.agree(plan.mostUsd); };
  const keep = async () => {
    if (!run.current || saving !== null) return;
    setTrouble(null); setSaving('');
    const refusal = await run.current.keep([...left], setSaving).catch(() => 'This could not be kept. Try again.');
    setSaving(null);
    if (refusal === null) onClose(true); else setTrouble(refusal);
  };
  const close = () => { if (isDone && now.keeps?.length === 0) onClose(false); else if (isDone) setCloses(true); else if (phase === 'works') run.current?.stop(); else if (phase === 'say') onClose(false); else back(); };
  const enter = (act: () => void) => (event: KeyboardEvent) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!event.repeat) act(); } };
  const choose = (chosen: readonly File[]) => { if (chosen.length > 0) setFiles(namedApart(chosen).files); };
  if (!host) return null;

  const did = now.did.length > 0 ? now.did.join(' ') : live.line, count = now.keeps ? now.keeps.filter(from => from === null || !left.has(from)).length : live.tiles.filter(({ is, name }) => is === 'made' && !left.has(name)).length, /** An answer in words: there is nothing to keep or to lose. */ isOnlySaid = now.keeps?.length === 0, field = (label: string, button: string, act: () => void) => (
    <div className="flex items-center gap-2 rounded bg-inset py-1 pl-2.5 pr-1">
      <input aria-label={label} className={FIELD} data-ask-face-first={phase === 'asks' || undefined} maxLength={500} onChange={event => setReply(event.target.value)} onKeyDown={enter(act)} placeholder={label} value={reply} />
      <button className={reply.trim() === '' ? BUTTON_SECONDARY : BUTTON_ASK} disabled={reply.trim() === ''} onClick={act} type="button">{button}</button>
    </div>
  );
  // Escape goes one step back wherever the keyboard stands in it: on the bar, in the close look, on the files.
  const escape = (event: KeyboardEvent) => { if (event.key !== 'Escape') return; event.stopPropagation(); event.preventDefault(); if (closes) setCloses(false); else close(); };
  return <div className="contents" onKeyDown={escape}>{createPortal(<>
    {hasTable ? <AskFaceTable bottom={height} doubts={isDone ? open : []} isOver={isDone || phase === 'plans'} left={left} onAnswer={(index, isFine) => { const one = open[index]; if (!one) return; setAnswered(all => new Set([...all, one.at])); if (!isFine && one.name !== undefined) setLeft(all => new Set([...all, one.name!])); }} sources={sources} tiles={live.tiles} />
      : phase === 'say' || isDone || phase === 'ended' ? null : <AskFaceLights documentId={about} named={phase === 'plans'} onLeave={phase === 'plans' && places.length > 1 ? name => still(COPY.stays(name)) : undefined} places={places} />}
    {isDone && !hasTable && !open[0] ? <AskLivePlaces documentId={about} isOver places={live.places} /> : null}
    {isDone && !closes && !hasTable && open[0] ? <>
      {open[0].box ? <AskFaceLights documentId={about} named={false} places={[{ box: open[0].box, name: '' }]} /> : null}
      <AskFaceLens bottom={height} documentId={about} doubt={open[0]} onFine={() => setAnswered(all => new Set([...all, open[0]!.at]))} onMend={() => still(`${COPY.mend}: ${open[0]!.why}`, open[0]!.mendUsd)} />
    </> : null}
    <section aria-label={COPY.name} className="absolute z-[9] flex -translate-x-1/2 flex-col gap-2 rounded-dialog bg-panel p-3 text-primary shadow-xl outline-none" data-ask-draft-bar="true" data-ask-face={phase} data-automation-workspace-host="true" ref={root} tabIndex={-1}
      style={{ bottom: 'var(--canvas-draft-bottom, 12px)', left: 'var(--canvas-draft-x, 50%)', width: 'var(--canvas-draft-width, calc(100% - 24px))', maxWidth: phase === 'works' ? 480 : 640 } as CSSProperties}>
      {phase === 'say' ? <>
        <div className="flex items-start gap-2.5">
          <span className="mt-[3px] shrink-0"><AskMark size={16} /></span>
          <textarea aria-label={COPY.wish} className={`${LINE} max-h-40 min-w-0 flex-1 resize-none bg-transparent outline-none [field-sizing:content] placeholder:text-secondary`} data-ask-face-first="true" maxLength={2_000} onChange={event => setWish(event.target.value)} onKeyDown={enter(ask)} placeholder={COPY.wish} rows={1} value={wish} />
          <button aria-label={COPY.close} className={BUTTON_ICON} onClick={() => onClose(false)} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </div>
        <div className="flex items-center gap-2">
          <p className={`${SMALL} min-w-0 flex-1 text-secondary`} role="status">{sends === undefined ? COPY.looking : sends === null ? COPY.nobody : <>{sends.short} {COPY.priceFirst} <button aria-expanded={showsSent} className="focus-ring rounded underline underline-offset-2 hover:text-primary" onClick={() => setShowsSent(shows => !shows)} type="button">{COPY.showSent}</button></>}{onOlder ? <> <button className="focus-ring rounded underline underline-offset-2 hover:text-primary" onClick={() => onOlder(wish.trim())} type="button">{COPY.older}</button></> : null}</p>
          <button className={BUTTON_SECONDARY} onClick={() => { if (files) setFiles(null); else chooser.current?.click(); }} title={files ? COPY.photo : undefined} type="button">{files ? <>{COPY.someFiles(files.length)}<X aria-hidden="true" className="h-3 w-3" /></> : COPY.files}</button>
          <button className={BUTTON_ASK} disabled={wish.trim() === '' || !sends || (!files && !openId)} onClick={ask} type="button">{COPY.ask}</button>
          <input accept={PROGRAM_BOX_FILES} className="hidden" data-ask-face-files="true" multiple onChange={(event) => { const chosen = [...event.target.files ?? []]; event.target.value = ''; choose(chosen); }} ref={chooser} type="file" />
        </div>
        {showsSent && sends ? <Sent onPictures={setPictures} pictures={pictures} sends={sends} wish={{ words: wish.trim(), files, pictures }} /> : null}
      </> : null}
      {phase === 'works' ? (
        <div className="flex items-center gap-2.5">
          <EnergyMark view={energyView('working')} />
          <p className="min-w-0 flex-1 text-[13px] leading-[18px]" role="status"><span className="mo-light block [overflow-wrap:anywhere]" key={line.line}>{line.line}</span></p>
          {line.beside === '' ? null : <span className={`numeric ${SMALL} shrink-0 text-secondary`}>{line.beside}</span>}
          <button className={BUTTON_SECONDARY} data-ask-face-first="true" onClick={() => run.current?.stop()} type="button">{COPY.stop}</button>
        </div>
      ) : null}
      {phase === 'plans' && plan ? (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1" role="status"><p className={LINE}>{plan.words}</p><p className={`numeric ${SMALL} line-clamp-4 text-secondary`} title={priceLine(plan)}>{priceLine(plan)}</p></div>
          <button className={BUTTON_GHOST} onClick={back} type="button">{COPY.back}</button>
          <button className={BUTTON_ASK_LARGE} onClick={agree} type="button">{plan.files !== undefined && plan.mostUsd <= 0 ? COPY.doAll(plan.files + live.tiles.length) : COPY.send}</button>
        </div>
      ) : null}
      {phase === 'plans' && plan?.files !== undefined ? field(COPY.still, COPY.send, () => still(reply)) : null}
      {phase === 'asks' ? <><p className={LINE} role="status">{live.line}</p>{field(COPY.answer, COPY.send, () => still(reply))}</> : null}
      {phase === 'ended' ? <div className="flex items-center gap-2"><p className="min-w-0 flex-1 text-[13px] leading-[18px]" role="status">{live.line}{now.spentUsd > 0 ? <span className={`numeric ${SMALL} block text-secondary`}>{COPY.paid(now.spentUsd)}</span> : null}</p><button className={BUTTON_SECONDARY} data-ask-face-first="true" onClick={back} type="button">{COPY.again}</button></div> : null}
      {isDone && closes ? <div className="flex items-center gap-2"><p className={`${LINE} flex-1`} role="alert">{COPY.notKept}</p><button className={BUTTON_SECONDARY} onClick={() => onClose(false)} type="button">{COPY.throwAway}</button><button className={BUTTON_PRIMARY} data-ask-face-first="true" onClick={() => setCloses(false)} type="button">{COPY.back}</button></div> : null}
      {isDone && !closes ? <>
        <div className="flex items-center gap-2">
          <p className={`${LINE} flex-1`} role="status">{did}</p>
          {hasTable || isOnlySaid ? null : <HoldBefore onHold={shows => run.current?.before(shows)} />}
          {isOnlySaid ? <button className={BUTTON_PRIMARY} data-ask-face-first="true" onClick={() => onClose(false)} type="button">{COPY.okay}</button> : <button className={open.length > 0 ? BUTTON_SECONDARY : BUTTON_PRIMARY} aria-disabled={saving !== null || undefined} data-ask-face-first={open.length === 0 || undefined} onClick={() => void keep()} type="button">{saving ? saving : hasTable ? COPY.save(count) : open.length > 0 ? COPY.keepAnyway : COPY.keep}</button>}
          <button aria-label={COPY.close} className={BUTTON_ICON} onClick={close} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </div>
        {field(COPY.still, COPY.send, () => still(reply))}
        {trouble ? <p className="text-[13px] leading-[18px]" role="alert">{trouble}</p> : null}
        {now.spentUsd > 0 || reply.trim() !== '' || live.text !== '' ? <div className={`${SMALL} flex items-start gap-3 text-secondary`}>
          <p className="numeric flex-1">{[now.spentUsd > 0 ? COPY.paid(now.spentUsd) : '', reply.trim() === '' ? '' : `${COPY.goesAlong} ${COPY.priceFirst}`].filter(Boolean).join(' ')}</p>
          {live.text === '' ? null : <details className="max-w-full open:w-full"><summary className="focus-ring cursor-pointer rounded text-right hover:text-primary">{COPY.program}</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-inset p-2 font-mono text-[11px] [overflow-wrap:anywhere]">{live.text}</pre></details>}
        </div> : null}
      </> : null}
    </section>
  </>, host)}</div>;
}

function HoldBefore({ onHold }: { readonly onHold: (shows: boolean) => void }) {
  const [holds, setHolds] = useState(false), hold = (next: boolean) => { if (next !== holds) { setHolds(next); onHold(next); } };
  return <button aria-pressed={holds} className={BUTTON_SECONDARY} onBlur={() => hold(false)} onKeyDown={(event) => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); hold(true); } }} onKeyUp={() => hold(false)} onPointerDown={() => hold(true)} onPointerLeave={() => hold(false)} onPointerUp={() => hold(false)} type="button">{COPY.before}</button>;
}

/** All that leaves with the first press: the words about it, the very pictures, and the whole text. */
function Sent({ onPictures, pictures, sends, wish }: { readonly sends: AskSends; readonly wish: AskWish; readonly pictures: boolean; readonly onPictures: (sent: boolean) => void }) {
  const [urls, setUrls] = useState<readonly string[]>([]);
  useEffect(() => {
    const made = sends.pictures.map(jpeg => URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' })));
    setUrls(made);
    return () => { for (const url of made) URL.revokeObjectURL(url); };
  }, [sends]);
  return (
    <div className={`${SMALL} flex max-h-72 flex-col gap-2 overflow-y-auto rounded bg-panel-raised p-3 text-secondary`}>
      <p className="whitespace-pre-line">{sends.full(pictures)}</p>
      {urls.length > 0 ? <><div className="flex gap-2 overflow-x-auto">{urls.map(url => <img alt="" className={`max-h-28 shrink-0 self-start rounded ${pictures ? '' : 'opacity-40'}`} key={url} src={url} />)}</div>
        <Checkbox checked={pictures} label={<span className="text-primary">{COPY.pictures}</span>} onChange={event => onPictures(event.currentTarget.checked)} /></> : null}
      <pre className="max-h-32 shrink-0 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 text-[11px]">{sends.text(wish)}</pre>
    </div>
  );
}
