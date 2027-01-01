import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { nextAskFace, NOTHING_ASKED, type AskBegun, type AskFaceEvent, type AskFaceNow, type AskRoad, type AskRoadRun, type AskSends, type AskWish } from '@/lib/automation/askFace/askFace';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';
import { keepUnsentWords } from '@/lib/shell/unsentAskWords';
import { useEditorStore } from '@/state/editorStore';
import { AskLivePlaces } from '@/ui/canvas/ask-live-lazy/AskLivePlaces';
import { useSteadyLine } from '@/ui/canvas/ask-live-lazy/useAskLive';
import { filesLeftBehind, hearOfLeftBehind, leaveBehind, type UnsavedFile } from '@/ui/canvas/program-box-lazy/finishedFiles';
import { PROGRAM_BOX_COPY } from '@/ui/canvas/program-box-lazy/programBoxCopy';
import { isPhotoFile, namedApart, PROGRAM_BOX_FILES, saveResults, smallPhoto } from '@/ui/canvas/program-box-lazy/programBoxResults';
import { EarlierFiles } from '@/ui/canvas/program-box-lazy/UnsavedFiles';
import { AskMark } from '@/ui/primitives/AskMark';
import { BUTTON_ASK, BUTTON_ASK_LARGE, BUTTON_GHOST, BUTTON_ICON, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';

import './askFace.css';

import { ASK_FACE_COPY as COPY, priceLine } from './askFaceCopy';
import { AskFaceLens, AskFaceLights } from './AskFaceOnPhoto';
import { AskFaceOnTheWay, AskFaceSoFar } from './AskFaceOnTheWay';
import { AskFaceTable } from './AskFaceTable';

const SMALL = 'text-[12px] leading-4', LINE = 'text-[15px] leading-[22px] text-primary [overflow-wrap:anywhere]', FIELD = 'min-w-0 flex-1 bg-transparent text-[13px] leading-5 text-primary outline-none placeholder:text-secondary';
const NONE: ReadonlySet<string> = new Set(), NO_NEW: AskFaceNow['fresh'] = [];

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
export function AskFace({ added: firstAdded = null, at, begun = null, firstFiles = null, firstWish, isPartlyHere = false, onAlive, onBegun, onClose, onEarlier, onOlder, onUnsaid, road }: { /** An image that goes with the open photo, until they take it out or choose files. */ readonly added?: File | null; /** Begun by the press in the Ask panel's box: the bar goes on with it. */ readonly begun?: AskBegun | null; /** It has taken it, so that no other bar does. */ readonly onBegun?: () => void; readonly road: AskRoad; /** Where the bar lies: over the photo when it is not said. */ readonly at?: HTMLElement | null; /** Photos of a project's page: there is no open photo to go back to. */ readonly firstFiles?: readonly File[] | null; /** Gives these words to the Ask panel's own way and closes the bar; in words: why it cannot. */ readonly onEarlier?: (wish: string) => string | null; /** Hears the words that stood in the bar unsent when it went. */ readonly onUnsaid?: (wish: string) => void; /** Hears whether there is work in it: then no other wish takes its place. */ readonly onAlive?: (isAlive: boolean) => void; /** Opens the window with the saved buttons, with these words in it. */ readonly onOlder?: (wish: string) => void; /** Words the person has said already. */ readonly firstWish: string; /** A part of those this Mac could do by itself. */ readonly isPartlyHere?: boolean; readonly onClose: (isKept: boolean) => void }) {
  const host = at ?? document.getElementById('canvas-workspace'), openId = useEditorStore(state => state.document?.id ?? null);
  const [now, send] = useAskFace(), run = useRef<AskRoadRun | null>(null), root = useRef<HTMLElement>(null), isOpened = useRef(true), isGone = useRef(false), lookedAt = useRef<string | null>(null), chooser = useRef<HTMLInputElement>(null);
  const [wish, setWish] = useState(firstWish), [files, setFiles] = useState(firstFiles), [added, setAdded] = useState(firstAdded), [pictures, setPictures] = useState(true), [showsSent, setShowsSent] = useState(false);
  /** Undefined while it is still looking. */
  const [sends, setSends] = useState<AskSends | null | undefined>(undefined), [cannot, setCannot] = useState<string | null>(null), [about, setAbout] = useState<string | null>(null);
  const [begunPays, setBegunPays] = useState<string>(), pays = sends?.pays ?? begunPays;
  const [reply, setReply] = useState(''), [answered, setAnswered] = useState<ReadonlySet<number>>(new Set()), [left, setLeft] = useState(NONE), [trouble, setTrouble] = useState<string | null>(null), [saving, setSaving] = useState<string | null>(null), [closes, setCloses] = useState<'bar' | 'for earlier' | null>(null), /** Kept, and where it all went. */ [went, setWent] = useState<string | null>(null), [height, setHeight] = useState(0), [earlier, setEarlier] = useState(filesLeftBehind);
  const { phase, live, plan } = now, /** The open photo as it is right now, while nothing is asked yet. */ looksAt = useEditorStore(state => (phase === 'say' && !files ? state.document : null)), line = useSteadyLine(live), sources = useMemo(() => new Map((files ?? []).filter(isPhotoFile).map(file => [file.name, () => smallPhoto(file)])), [files]);
  const open = now.doubts.map((doubt, at) => ({ ...doubt, at })).filter(({ at }) => !answered.has(at)), places = phase === 'plans' ? plan?.places ?? live.places : live.places, isDone = phase === 'done', hasTable = went === null && (live.tiles.length > 0 || (isDone && now.fresh.length > 0));

  // Gone without a question, because its photo was closed or the app went elsewhere: files that lie nowhere else are offered by the next one.
  useEffect(() => { isGone.current = false; return () => { isGone.current = true; run.current?.leave(); run.current = null; }; }, []);
  /** The card stands there again, with why. */
  const anew = useRef<(why: string) => void>(() => undefined);
  const unsaid = useRef({ wish: '', onUnsaid }), wasGiven = useRef(false);
  unsaid.current = { wish: phase === 'say' && !begun ? wish.trim() : '', onUnsaid };
  useLayoutEffect(() => {
    if (!begun) return undefined;
    let isHere = true;
    // A moment later, for the same reason.
    queueMicrotask(() => { if (!isHere || run.current) return; run.current = begun.run; setBegunPays(begun.pays); setWish(begun.words); setFiles(begun.files); setShowsSent(false); setAbout(begun.files ? null : useEditorStore.getState().document?.id ?? null); begun.hears(event => { if (event.kind === 'card anew') anew.current(event.why); else send(event); }); onBegun?.(); });
    return () => { isHere = false; };
  }, [begun, onBegun, send]);
  const standsUnsaid = unsaid.current.wish;
  useEffect(() => { const timer = setTimeout(() => keepUnsentWords('bar', standsUnsaid), standsUnsaid === '' ? 0 : 250); return () => clearTimeout(timer); }, [standsUnsaid]);
  useEffect(() => () => keepUnsentWords('bar', ''), []);
  // A moment later: a bar that is only put up again at once has not gone.
  useEffect(() => () => queueMicrotask(() => { const { onUnsaid: hear, wish: words } = unsaid.current; if (isGone.current && !wasGiven.current && words !== '') hear?.(words); }), []);
  useEffect(() => hearOfLeftBehind(more => setEarlier(all => [...all, ...more])), []);
  useEffect(() => { const hold = (event: BeforeUnloadEvent): void => { if (run.current?.holds()) event.preventDefault(); }; window.addEventListener('beforeunload', hold); return () => window.removeEventListener('beforeunload', hold); }, []);
  const isAlive = went === null && (phase !== 'say' || begun !== null);
  useEffect(() => { onAlive?.(isAlive); return () => onAlive?.(false); }, [isAlive, onAlive]);
  useEffect(() => {
    if (phase !== 'say' || begun) { lookedAt.current = null; return undefined; }
    const stop = new AbortController();
    setSends(undefined);
    // Looked at again after every change: what is shown here is what leaves. A stroke of the brush is many changes, so the first look is at once and a later one waits a little.
    const look = (): void => { void road.sends(files, stop.signal, added).catch(() => null).then((found) => { if (stop.signal.aborted) return; const why = found && 'cannot' in found ? found.cannot : null; setCannot(why); setSends(found && 'cannot' in found ? null : found); }); }, timer = looksAt !== null && lookedAt.current === looksAt.id ? setTimeout(look, 300) : null;
    lookedAt.current = looksAt?.id ?? null;
    if (timer === null) look();
    return () => { if (timer !== null) clearTimeout(timer); stop.abort(); };
  }, [added, begun, files, looksAt, phase, road]);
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
  }, [closes, host, now.isEarly, phase]);

  const again = () => { setReply(''); setAnswered(new Set()); setLeft(NONE); setTrouble(null); setCloses(null); };
  const back = () => { run.current?.drop(); run.current = null; setBegunPays(undefined); again(); send(null); };
  anew.current = (why) => { back(); setTrouble(why); };
  /** One step back, from a price or a question: to what is in hand, or else to the words. */
  const aside = () => { if (!run.current?.holds()) { back(); return; } setReply(''); send({ kind: 'agreed' }); run.current.stop(); };
  const toEarlier = () => { const refusal = onEarlier?.(wish.trim()) ?? null; if (refusal !== null) { setTrouble(refusal); return; } wasGiven.current = true; run.current?.drop(); run.current = null; onClose(false); };
  const canGoEarlier = onEarlier !== undefined && wish.trim() !== '' && !isUndressingWish(wish), earlierButton = canGoEarlier ? <button className={BUTTON_SECONDARY} onClick={toEarlier} title={COPY.earlierSays} type="button">{COPY.earlier}</button> : null;
  /** Beside other things. What lies there unkept does not go without a question. */
  const earlierLink = canGoEarlier ? <button className="focus-ring rounded underline underline-offset-2 hover:text-primary" onClick={() => { if (run.current?.holds()) setCloses('for earlier'); else toEarlier(); }} title={COPY.earlierSays} type="button">{COPY.earlier}</button> : null;
  /** What was made and is not shown: with nothing else on the card it is the first thing to do. */
  const bringButton = <button className={isDone ? BUTTON_SECONDARY : BUTTON_PRIMARY} data-ask-face-first={!isDone || undefined} disabled={saving !== null} onClick={() => { again(); run.current?.bring?.(); }} title={COPY.bringSays} type="button">{COPY.bring}</button>;
  const throwAway = () => { run.current?.drop(); run.current = null; onClose(false); };
  const ask = () => {
    const words = wish.trim();
    if (words === '' || !sends || run.current) return;
    const said: AskWish = { words, files, pictures: (pictures || sends.needsPictures === true) && sends.pictures.length > 0, ...(added && !files ? { added } : {}) };
    again(); setShowsSent(false); setAbout(files ? null : openId);
    // What Keep could not do is no longer so once the result is laid anew.
    run.current = road.begin(said, (event) => { if (event.kind === 'started') setTrouble(null); if (event.kind === 'card anew') anew.current(event.why); else send(event); });
  };
  const still = (words: string, agreedUsd = 0) => { if (words.trim() === '' || !run.current || saving !== null) return; const said = words.trim(); again(); run.current.still(said, agreedUsd); };
  const agree = (click: { readonly type: string }) => { if (!plan) return; send({ kind: 'agreed' }); if (plan.offer) run.current?.agree(0, click); else run.current?.agree(plan.mostUsd); };
  const keep = async () => {
    if (!run.current || saving !== null) return;
    setTrouble(null); setSaving('');
    const refusal = await run.current.keep([...left], setSaving).catch(() => 'This could not be kept. Try again.');
    // Thrown away, or closed with its photo, while it was saving: another bar may be open by now.
    if (isGone.current || !run.current) return;
    setSaving(null);
    if (refusal === null) onClose(true); else if (typeof refusal === 'string') setTrouble(refusal); else { run.current.drop(); run.current = null; setWent(refusal.went); }
  };
  const saveEarlier = async () => {
    if (saving !== null) return;
    const saved = new Set<UnsavedFile>(); let at = 0;
    setTrouble(null); setSaving('');
    try { await saveResults(earlier.map(({ result }) => result), () => earlier[at]?.from ?? undefined, (index) => { at = index; }, () => { saved.add(earlier[at]!); }); } catch (error) { if (!isGone.current) setTrouble(error instanceof Error ? error.message : PROGRAM_BOX_COPY.notSaved); }
    const rest = earlier.filter(one => !saved.has(one));
    leaveBehind(rest);
    if (!isGone.current) { setEarlier(rest); setSaving(null); }
  };
  const close = () => { if (went !== null) onClose(true); else if (isDone && now.keeps?.length === 0) onClose(false); else if (isDone) setCloses('bar'); else if (phase === 'works') run.current?.stop(); else if (phase === 'say') onClose(false); else if (phase === 'ended' && !now.waits) back(); else if (phase === 'ended') onClose(false); else aside(); };
  const enter = (act: () => void) => (event: KeyboardEvent) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!event.repeat) act(); } };
  const choose = (chosen: readonly File[]) => { setTrouble(chosen.length > PROGRAM_BOX_LIMITS.files ? PROGRAM_BOX_COPY.tooMany(PROGRAM_BOX_LIMITS.files) : null); if (chosen.length > 0 && chosen.length <= PROGRAM_BOX_LIMITS.files) setFiles(namedApart(chosen).files); };
  if (!host) return null;

  const more = now.more.length > 0 ? <details className={`${SMALL} text-secondary`} data-ask-more="true"><summary className="focus-ring w-fit cursor-pointer rounded hover:text-primary">{COPY.more}</summary><div className="mt-1 flex max-h-48 flex-col gap-1.5 overflow-y-auto">{now.more.map(words => <p className="text-[13px] leading-[18px] text-primary [overflow-wrap:anywhere]" key={words}>{words}</p>)}</div></details> : null;
  const did = now.did.length > 0 || now.isEarly ? now.did.join(' ') : live.line, count = now.keeps ? now.keeps.filter(key => key === null || !left.has(key)).length : live.tiles.filter(({ is, name }) => is === 'made' && !left.has(name)).length, /** An answer in words: there is nothing to keep or to lose. */ isOnlySaid = now.keeps?.length === 0, /** Nothing of it lies on the photo. */ isFiles = hasTable || (now.keeps !== null && now.keeps.length > 0 && !now.keeps.includes(null)), field = (label: string, button: string, act: () => void) => (
    <div className="flex items-center gap-2 rounded bg-inset py-1 pl-2.5 pr-1">
      <input aria-label={label} className={FIELD} data-ask-face-first={phase === 'asks' || undefined} maxLength={500} onChange={event => setReply(event.target.value)} onKeyDown={enter(act)} placeholder={label} value={reply} />
      <button className={reply.trim() === '' ? BUTTON_SECONDARY : BUTTON_ASK} disabled={reply.trim() === ''} onClick={act} type="button">{button}</button>
    </div>
  );
  /** What a reply sends and costs, said before it goes. */
  const costs = run.current?.nextPays ?? pays, withCosts = (words: string): string => `${costs === undefined ? '' : `${costs}. `}${words}`, goes = reply.trim() !== '' ? withCosts(phase === 'asks' ? COPY.answerGoes : COPY.goesAlong) : isDone && now.isUnfinished ? withCosts(COPY.goOnGoes) : '', canLeave = phase === 'plans' && places.length > 1;
  // Escape goes one step back wherever the keyboard stands in it: on the bar, in the close look, on the files.
  const escape = (event: KeyboardEvent) => { if (event.key !== 'Escape') return; event.stopPropagation(); event.preventDefault(); if (closes) setCloses(null); else close(); };
  return <div className="contents" onKeyDown={escape}>{createPortal(<>
    {hasTable ? <AskFaceTable bottom={height} doubts={isDone ? open : []} isOver={isDone || phase === 'plans'} left={left} onAnswer={(index, isFine) => { const one = open[index]; if (!one) return; setAnswered(all => new Set([...all, one.at])); if (!isFine && one.name !== undefined) setLeft(all => new Set([...all, one.name!])); }} onTakeBack={name => setLeft(all => new Set([...all].filter(one => one !== name)))} sources={sources} fresh={isDone ? now.fresh : NO_NEW} tiles={live.tiles} />
      : phase === 'say' || isDone || phase === 'ended' || (now.isEarly && phase === 'works') ? null : <AskFaceLights documentId={about} named={phase === 'plans'} onLeave={canLeave ? name => still(COPY.stays(name)) : undefined} places={places} />}
    {isDone && !hasTable && !open[0] ? <AskLivePlaces documentId={about} isOver places={live.places} /> : null}
    {isDone && !closes && !hasTable && open[0] ? <>
      {open[0].box ? <AskFaceLights documentId={about} named={false} places={[{ box: open[0].box, name: '' }]} /> : null}
      <AskFaceLens bottom={height} goes={COPY.mendGoes({ costs, usd: open[0].mendUsd })} documentId={about} doubt={open[0]} onFine={() => setAnswered(all => new Set([...all, open[0]!.at]))} onMend={() => still(`${COPY.mend}: ${open[0]!.why}${open[0]!.box ? ` ${COPY.at(open[0]!.box)}` : ''}`, open[0]!.mendUsd)} />
    </> : null}
    <section aria-label={COPY.name} className="absolute z-[9] flex -translate-x-1/2 flex-col gap-2 rounded-dialog bg-panel p-3 text-primary shadow-xl outline-none" data-ask-draft-bar="true" data-ask-face={phase} data-automation-workspace-host="true" ref={root} tabIndex={-1}
      style={{ bottom: 'var(--canvas-draft-bottom, 12px)', left: 'var(--canvas-draft-x, 50%)', width: 'var(--canvas-draft-width, calc(100% - 24px))', maxWidth: phase === 'works' && !now.isEarly ? (now.onTheWay ? 560 : 480) : 640 } as CSSProperties}>
      {phase === 'say' ? <>
        <div className="flex items-start gap-2.5">
          <span className="mt-[3px] shrink-0"><AskMark size={16} /></span>
          <textarea aria-label={COPY.wish} className={`${LINE} max-h-40 min-w-0 flex-1 resize-none bg-transparent outline-none [field-sizing:content] placeholder:text-secondary`} data-ask-face-first="true" maxLength={2_000} onChange={event => setWish(event.target.value)} onKeyDown={enter(ask)} placeholder={COPY.wish} rows={1} value={wish} />
          <button aria-label={COPY.close} className={BUTTON_ICON} onClick={() => onClose(false)} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </div>
        <div className="flex items-center gap-2">
          <p className={`${SMALL} min-w-0 flex-1 text-secondary`} role="status">{sends === undefined ? COPY.looking : sends === null ? cannot ?? COPY.nobody : <>{isPartlyHere && wish === firstWish ? <span className="block">{COPY.partlyHere}</span> : null}{sends.pays === undefined ? null : <span className="numeric block font-medium text-primary">{sends.pays}</span>}{sends.short(pictures || sends.needsPictures === true)} <button aria-expanded={showsSent} className="focus-ring rounded underline underline-offset-2 hover:text-primary" onClick={() => setShowsSent(shows => !shows)} type="button">{COPY.showSent}</button></>}{onOlder ? <> <button className="focus-ring rounded underline underline-offset-2 hover:text-primary" onClick={() => onOlder(wish.trim())} type="button">{COPY.older}</button></> : null}{sends === null ? null : <> {earlierLink}</>}</p>
          {sends === null ? earlierButton : null}
          {added && !files ? <button aria-label={COPY.withoutImage(added.name)} className={`${BUTTON_SECONDARY} max-w-40`} onClick={() => setAdded(null)} title={COPY.withoutImage(added.name)} type="button"><span className="truncate">{added.name}</span><X aria-hidden="true" className="h-3 w-3 shrink-0" /></button> : null}
          <button className={BUTTON_SECONDARY} onClick={() => { if (files && !firstFiles) setFiles(null); else chooser.current?.click(); }} title={files && !firstFiles ? COPY.photo : undefined} type="button">{files ? <>{COPY.someFiles(files.length)}{firstFiles ? '…' : <X aria-hidden="true" className="h-3 w-3" />}</> : COPY.files}</button>
          <button className={BUTTON_ASK} disabled={wish.trim() === '' || !sends || (!files && !openId)} onClick={ask} type="button">{COPY.ask}</button>
          <input accept={PROGRAM_BOX_FILES} className="hidden" data-ask-face-files="true" multiple onChange={(event) => { const chosen = [...event.target.files ?? []]; event.target.value = ''; choose(chosen); }} ref={chooser} type="file" />
        </div>
        {trouble ? <p className="text-[13px] leading-[18px]" role="alert">{trouble}</p> : null}
        {earlier.length > 0 ? <EarlierFiles count={earlier.length} onSave={() => void saveEarlier()} /> : null}
        {showsSent && sends ? <Sent onPictures={setPictures} pictures={pictures || sends.needsPictures === true} sends={sends} wish={{ words: wish.trim(), files, pictures }} /> : null}
      </> : null}
      {phase === 'works' && now.isEarly ? <>
        <div className="flex items-center gap-2">
          <p className={`${LINE} flex-1`} role="status">{did}</p>
          {isFiles ? null : <HoldBefore onHold={shows => run.current?.before(shows)} />}
          <button aria-disabled={saving !== null || undefined} className={BUTTON_SECONDARY} onClick={() => void keep()} type="button">{saving ? saving : isFiles ? (run.current?.intoProject ? COPY.keepIn(count) : COPY.save(count)) : COPY.keep}</button>
          <button className={BUTTON_SECONDARY} data-ask-face-first="true" onClick={() => run.current?.stop()} title={COPY.stopCheck} type="button">{COPY.stop}</button>
        </div>
        <div className={`${SMALL} flex items-center gap-2 text-secondary`}><EnergyMark view={energyView('working')} /><p className="min-w-0 flex-1" role="status">{COPY.stillChecked} <span className="[overflow-wrap:anywhere]">{live.line}</span></p></div>
        {trouble ? <p className="text-[13px] leading-[18px]" role="alert">{trouble}</p> : null}
      </> : phase === 'works' ? (
        <div className="flex items-center gap-2.5">
          {now.onTheWay ? <AskFaceOnTheWay picture={now.onTheWay} /> : null}
          <EnergyMark view={energyView('working')} />
          <div className="min-w-0 flex-1"><p className="text-[13px] leading-[18px]" role="status"><span className="mo-light block [overflow-wrap:anywhere]" key={line.line}>{line.line}</span></p><AskFaceSoFar {...now.soFar} /></div>
          {line.beside === '' ? null : <span className={`numeric ${SMALL} shrink-0 text-secondary`}>{line.beside}</span>}
          <button className={BUTTON_SECONDARY} data-ask-face-first="true" onClick={() => run.current?.stop()} type="button">{COPY.stop}</button>
        </div>
      ) : null}
      {phase === 'plans' && plan ? (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1" role="status"><p className={LINE}>{plan.words}</p><p className={`numeric ${SMALL} max-h-32 overflow-y-auto whitespace-pre-line text-secondary`}>{priceLine(plan)}</p>{canLeave && run.current?.nextPays ? <p className={`numeric ${SMALL} text-secondary`}>{withCosts(COPY.leaveGoes)}</p> : null}</div>
          <button className={BUTTON_GHOST} onClick={plan.offer ? () => { send({ kind: 'agreed' }); run.current?.goWithout(); } : aside} type="button">{plan.offer?.no ?? COPY.back}</button>
          <button className={BUTTON_ASK_LARGE} onClick={agree} type="button">{plan.offer ? plan.offer.yes : plan.files !== undefined && plan.mostUsd <= 0 ? COPY.doAll(plan.files + live.tiles.length) : COPY.send}</button>
        </div>
      ) : null}
      {phase === 'plans' && plan?.files !== undefined ? <>{field(COPY.still, COPY.send, () => still(reply))}{goes === '' ? null : <p className={`numeric ${SMALL} text-secondary`}>{goes}</p>}</> : null}
      {phase === 'asks' ? <><p className={LINE} role="status">{live.line}</p>{field(COPY.answer, COPY.send, () => still(reply))}{goes === '' ? null : <p className={`numeric ${SMALL} text-secondary`}>{goes}</p>}</> : null}
      {phase === 'ended' ? <div className="flex items-center gap-2"><p className="max-h-60 min-w-0 flex-1 overflow-y-auto text-[13px] leading-[18px]" role="status">{live.line}{COPY.paid(now) ? <span className={`numeric ${SMALL} block text-secondary`}>{COPY.paid(now)}</span> : null}{trouble ? <span className="block" role="alert">{trouble}</span> : null}</p>{now.waits ? <><button className={BUTTON_SECONDARY} onClick={back} type="button">{COPY.throwAway}</button>{bringButton}</> : <>{earlierButton}<button className={BUTTON_SECONDARY} data-ask-face-first="true" onClick={back} type="button">{COPY.again}</button></>}</div> : null}
      {phase === 'ended' ? more : null}
      {isDone && closes && went === null ? <div className="flex items-center gap-2"><p className={`${LINE} flex-1`} role="alert">{trouble ?? (closes === 'bar' ? COPY.notKept : COPY.lostForEarlier)}</p><button className={BUTTON_SECONDARY} onClick={closes === 'bar' ? throwAway : toEarlier} type="button">{closes === 'bar' ? COPY.throwAway : COPY.throwAwayForEarlier}</button><button className={BUTTON_PRIMARY} data-ask-face-first="true" onClick={() => setCloses(null)} type="button">{COPY.back}</button></div> : null}
      {went !== null ? <div className="flex items-center gap-2"><p className={`${LINE} flex-1`} role="status">{went}</p><button className={BUTTON_PRIMARY} data-ask-face-first="true" onClick={() => onClose(true)} type="button">{COPY.okay}</button></div> : null}
      {isDone && !closes && went === null ? <>
        <div className="flex items-center gap-2">
          <p className={`${LINE} flex-1`} role="status">{did}</p>
          {now.others > 0 ? <button className={BUTTON_SECONDARY} disabled={saving !== null} onClick={() => run.current?.agree(0)} type="button">{PROGRAM_BOX_COPY.doOthers(now.others)}</button> : null}
          {now.waits ? bringButton : null}
          {now.isUnfinished ? <button className={BUTTON_PRIMARY} data-ask-face-first="true" disabled={saving !== null} onClick={() => still(COPY.goOnWords)} type="button">{COPY.goOn}</button> : null}
          {isFiles || isOnlySaid ? null : <HoldBefore onHold={shows => run.current?.before(shows)} />}
          {isOnlySaid ? <button className={BUTTON_PRIMARY} data-ask-face-first="true" onClick={() => onClose(false)} type="button">{COPY.okay}</button> : <button className={open.length > 0 || now.isUnfinished ? BUTTON_SECONDARY : BUTTON_PRIMARY} aria-disabled={saving !== null || undefined} data-ask-face-first={(open.length === 0 && !now.isUnfinished) || undefined} onClick={() => void keep()} type="button">{saving ? saving : isFiles ? (run.current?.intoProject ? COPY.keepIn(count) : COPY.save(count)) : open.length > 0 || now.isUnfinished ? COPY.keepAnyway : COPY.keep}</button>}
          <button aria-label={COPY.close} className={BUTTON_ICON} onClick={close} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
        </div>
        {more}
        {field(COPY.still, COPY.send, () => still(reply))}
        {trouble ? <p className="text-[13px] leading-[18px]" role="alert">{trouble}</p> : null}
        {COPY.paid(now) || goes !== '' || live.text !== '' || earlierLink ? <div className={`${SMALL} flex items-start gap-3 text-secondary`}>
          <p className="numeric flex-1">{[COPY.paid(now), goes].filter(Boolean).join(' ')}</p>
          {earlierLink}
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
        {sends.needsPictures ? null : <Checkbox checked={pictures} label={<span className="text-primary">{COPY.pictures}</span>} onChange={event => onPictures(event.currentTarget.checked)} />}</> : null}
      <pre className="max-h-32 shrink-0 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 text-[11px]">{sends.text(wish)}</pre>
    </div>
  );
}
