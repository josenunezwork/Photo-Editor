import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { nextAskFace, NOTHING_ASKED, type AskBegun, type AskFaceDoubt, type AskFaceEvent, type AskFaceNow, type AskRoad, type AskRoadRun, type AskSends, type AskWish } from '@/lib/automation/askFace/askFace';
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
import { BUTTON_ASK, BUTTON_ASK_LARGE, BUTTON_GHOST, BUTTON_ICON, BUTTON_PRIMARY, BUTTON_PRIMARY_LARGE, BUTTON_SECONDARY, BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';

import './askFace.css';

import { ASK_FACE_COPY as COPY, priceLine } from './askFaceCopy';
import { AskFaceLens, AskFaceLights } from './AskFaceOnPhoto';
import { AskFaceOnTheWay, AskFaceSoFar } from './AskFaceOnTheWay';
import { AskFaceTable } from './AskFaceTable';
import { ASK_SENDS, AskBefore, AskLink, AskResultLine, AskSendLine, AskUnder } from './AskParts';
import { AskStageBefore, AskStageOld, AskStageStep } from './AskStagePicture';
import { photoOfProject } from './projectFiles';
import { stillKept, surelyKept } from './surelyKept';
import { useArrival } from './useArrival';
import { WentLine } from './WentLine';

/** The stage's card with the line under it, and its distance from the edge: what opens above it lies over the photo for a moment and moves nothing. */
const LEAST_BELOW = 96;
const BESIDE = 'flex max-h-[min(20rem,34vh)] flex-col gap-2 overflow-y-auto rounded-dialog bg-panel p-4 shadow-xl';
const SMALL = 'text-[12px] leading-4', LINE = 'text-[15px] leading-[22px] text-primary [overflow-wrap:anywhere]', FIELD = 'min-w-0 flex-1 bg-transparent text-[13px] leading-5 text-primary outline-none placeholder:text-secondary';
/** The advice to say which thing is meant stands on the card until the first wish is sent; after that it is behind the press. */
let hasToldWhich = false;
/** Words that say a place already. */
const SAYS_WHERE = /\b(?:left|right|top|bottom|middle|center|centre|corner|front|behind|upper|lower|foreground|background|next to|beside)\b/iu;
const NONE: ReadonlySet<string> = new Set(), NO_NEW: AskFaceNow['fresh'] = [], NO_DOUBTS: readonly AskFaceDoubt[] = [];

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
  const [wish, setWish] = useState(firstWish), [files, setFiles] = useState(firstFiles), [added, setAdded] = useState(firstAdded), [pictures, setPictures] = useState(true), [opens, setOpens] = useState<'sent' | 'details' | 'say' | null>(null), /** Over what Before was pressed: when something else comes to lie there, it is let go. */ [beforeOver, setBeforeOver] = useState<'step' | 'early' | 'result' | null>(null);
  /** Undefined while it is still looking. */
  const [sends, setSends] = useState<AskSends | null | undefined>(undefined), [cannot, setCannot] = useState<string | null>(null), [about, setAbout] = useState<string | null>(null);
  const [begunPays, setBegunPays] = useState<string>(), pays = sends?.pays ?? begunPays;
  const [reply, setReply] = useState(''), [answered, setAnswered] = useState<ReadonlySet<AskFaceDoubt>>(new Set()), [left, setLeft] = useState(NONE), [trouble, setTrouble] = useState<string | null>(null), [saving, setSaving] = useState<string | null>(null), [closes, setCloses] = useState<'bar' | 'for earlier' | null>(null), /** Kept, and where it all went. */ [went, setWent] = useState<{ readonly words: string; readonly kept: readonly { readonly id: string; readonly tile: string }[] } | null>(null), [height, setHeight] = useState(0), /** What this work has kept already; null where a Keep broke off. */ [kept, setKept] = useState<readonly (string | null)[] | null>([]), /** From the bar's top to the end of the canvas. */ [below, setBelow] = useState(0), [earlier, setEarlier] = useState(filesLeftBehind);
  const { phase, live, plan } = now, /** The open photo as it is right now, while nothing is asked yet. */ looksAt = useEditorStore(state => (phase === 'say' && !files ? state.document : null)), line = useSteadyLine(live), sources = useMemo(() => new Map((files ?? []).filter(isPhotoFile).map(file => [file.name, () => smallPhoto(file)])), [files]);
  /** A photo that is left out asks nothing; taken back in, it is as it was, doubt and all. */
  const waits = (doubt: AskFaceDoubt): boolean => !answered.has(doubt) && (doubt.name === undefined || !left.has(doubt.name));
  const open = now.doubts.filter(waits), places = phase === 'plans' ? plan?.places ?? live.places : live.places, isDone = phase === 'done', hasTable = went === null && (files !== null || live.tiles.length > 0 || (isDone && now.fresh.length > 0)), names = useMemo(() => (files ?? []).map(({ name }) => name), [files]);

  // Gone without a question, because its photo was closed or the app went elsewhere: files that lie nowhere else are offered by the next one.
  useEffect(() => { isGone.current = false; return () => { isGone.current = true; run.current?.leave(); run.current = null; }; }, []);
  const lies = isDone ? 'result' : now.isEarly ? 'early' : 'step', showsBefore = beforeOver === lies;
  /** A step's whole picture stands where the photo stands. */
  const stands = phase === 'works' && files === null && now.onTheWay !== null && now.isWholeOnTheWay, { arrives, glow, hear: hearRoad, settle, shown } = useArrival(run, send, stands && !showsBefore, isDone && files === null ? open[0] ?? null : null), hear = useRef(hearRoad);
  hear.current = hearRoad;
  /** The card stands there again, with why. */
  const anew = useRef<(why: string) => void>(() => undefined);
  const unsaid = useRef({ wish: '', onUnsaid }), wasGiven = useRef(false);
  unsaid.current = { wish: phase === 'say' && !begun || phase === 'ended' && !now.waits ? wish.trim() : '', onUnsaid };
  useLayoutEffect(() => {
    if (!begun) return undefined;
    let isHere = true;
    // A moment later, for the same reason.
    queueMicrotask(() => { if (!isHere || run.current) return; run.current = begun.run; setBegunPays(begun.pays); setWish(begun.words); setFiles(begun.files); setOpens(null); setAbout(begun.files ? null : useEditorStore.getState().document?.id ?? null); begun.hears(event => { if (event.kind === 'started' || event.kind === 'did anew') setTrouble(null); if (event.kind === 'card anew') anew.current(event.why); else hear.current(event); }); onBegun?.(); });
    return () => { isHere = false; };
  }, [begun, onBegun, send]);
  /** What the next start offers when the app ends now: the words, until what came of them is kept or put away. */
  const standsUnsaid = went === null ? begun?.words ?? wish.trim() : '';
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
    const bar = root.current, watch = new ResizeObserver(() => { setHeight(bar.offsetHeight); setBelow((host?.clientHeight ?? 0) - bar.offsetTop); });
    watch.observe(bar);
    return () => watch.disconnect();
  }, [host]);
  // The keyboard goes along with the work. On a plan it stands on the bar and never on the button that pays: Enter held a moment too long must not buy anything.
  useEffect(() => {
    const bar = root.current, at = document.activeElement, isNew = isOpened.current;
    isOpened.current = false;
    if (!bar || (!isNew && at !== null && at !== document.body && !bar.contains(at) && at.checkVisibility?.() !== false)) return;
    // After a Save that leaves some waiting: the first of those.
    const waiting = phase === 'done' && !closes && kept?.length !== 0 ? host?.querySelector<HTMLElement>('[data-ask-live-tile="doubt"] [data-ask-sheet-tile]') : null;
    (waiting ?? (phase === 'plans' ? null : host?.querySelector<HTMLElement>('[data-ask-face-first]')) ?? bar).focus({ preventScroll: true });
  }, [closes, host, kept, now.isEarly, phase]);

  const doubtNow = files === null && phase === 'done' && !closes ? open[0] : undefined;
  // The button that answered a doubt is gone: the keyboard goes to the next one, or else to the bar, where a second Enter keeps nothing.
  useEffect(() => {
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    ((doubtNow ? host?.querySelector<HTMLElement>('[data-ask-face-doubt] [data-ask-face-first]') : null) ?? root.current)?.focus({ preventScroll: true });
  }, [doubtNow, host]);

  const again = () => { setReply(''); setAnswered(new Set()); setLeft(NONE); setTrouble(null); setCloses(null); setOpens(null); setBeforeOver(null); };
  const back = () => { run.current?.drop(); run.current = null; setBegunPays(undefined); again(); settle(); send(null); };
  anew.current = (why) => { back(); setTrouble(why); };
  /** One step back, from a price or a question: to what is in hand, or else to the words. */
  const aside = () => { if (!run.current?.holds()) { back(); return; } setReply(''); send({ kind: 'agreed' }); run.current.stop(); };
  const toEarlier = () => { const refusal = onEarlier?.(wish.trim()) ?? null; if (refusal !== null) { setTrouble(refusal); return; } wasGiven.current = true; run.current?.drop(); run.current = null; onClose(false); };
  /** The photo as it was: the step that stands over it goes aside, and so does what lies there already. */
  const seeBefore = (shows: boolean) => { setBeforeOver(shows ? lies : null); if (files === null && (isDone || now.isEarly)) run.current?.before(shows); };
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
    hasToldWhich = true;
    setKept([]);
    again(); setAbout(files ? null : openId);
    // What Keep could not do is no longer so once the result is laid anew.
    run.current = road.begin(said, (event) => { if (event.kind === 'started' || event.kind === 'did anew') setTrouble(null); if (event.kind === 'card anew') anew.current(event.why); else hear.current(event); });
  };
  const still = (words: string, agreedUsd = 0) => { if (words.trim() === '' || !run.current || saving !== null) return; const said = words.trim(); again(); run.current.still(said, agreedUsd); };
  const agree = (click: { readonly type: string }) => { if (!plan) return; send({ kind: 'agreed' }); if (plan.offer) run.current?.agree(0, click); else run.current?.agree(plan.mostUsd); };
  const keep = async () => {
    if (!run.current || saving !== null) return;
    setTrouble(null); setSaving('');
    const refusal = await run.current.keep([...left], setSaving, surelyKept({ keeps: now.keeps ?? [], open, left }).undecided).catch(() => 'This could not be kept. Try again.');
    // Thrown away, or closed with its photo, while it was saving: another bar may be open by now.
    if (isGone.current || !run.current) return;
    setSaving(null);
    if (refusal === null) onClose(true); else if (typeof refusal === 'string') { setTrouble(refusal); setKept(null); } else if (refusal.waits) /* What nobody has decided about still lies there, and the road's own line says what went where. */ { setKept(was => (was === null ? null : [...was.filter(key => !sure.sure.includes(key)), ...sure.sure])); } else { run.current.drop(); run.current = null; setWent({ words: refusal.went, kept: refusal.kept ?? [] }); }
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

  /** Chosen files, or anything that lies beside one another: the sheet, with the bar over it. */
  const isSheet = files !== null || hasTable, isFiles = isSheet || (now.keeps !== null && now.keeps.length > 0 && !now.keeps.includes(null)), /** An answer in words: there is nothing to keep or to lose. */ isOnlySaid = now.keeps?.length === 0;
  const did = now.did.length > 0 || now.isEarly ? (now.short ?? now.did).join(' ') : live.line, sure = surelyKept({ keeps: now.keeps ?? [], open, left }), count = now.keeps ? sure.count : live.tiles.filter(({ is, name }) => is === 'made' && !left.has(name)).length;
  /** What a reply sends and costs, said before it goes. */
  const costs = run.current?.nextPays ?? pays, withCosts = (words: string): string => `${costs === undefined ? '' : `${costs}. `}${words}`, canLeave = phase === 'plans' && places.length > 1;
  const isShown = isDone && !closes && went === null, sendsReply = phase === 'asks' ? COPY.answerGoes : COPY.goesAlong, goes = (reply.trim() !== '' && (phase === 'asks' || phase === 'plans' || isShown)) || (isShown && opens === 'say') ? withCosts(sendsReply) : isShown && now.isUnfinished ? withCosts(COPY.goOnGoes) : '';
  const hasBefore = !isOnlySaid && (!isFiles || (sources.size > 0 && isSheet)) && (isShown || (phase === 'works' && (now.isEarly || stands)));
  const isStuck = phase === 'say' && sends === null, details = isStuck ? [trouble ?? ''].filter(Boolean) : [...(now.short ? now.did : []), ...now.more], hasDetails = details.length > 0 || live.text !== '' || (isShown && canGoEarlier);
  const field = (label: string, button: string, act: () => void) => (
    <div className="flex items-center gap-2 rounded bg-inset py-1 pl-2.5 pr-1">
      <input aria-label={label} className={FIELD} data-ask-face-first={phase === 'asks' || undefined} maxLength={500} onChange={event => setReply(event.target.value)} onKeyDown={enter(act)} placeholder={label} ref={opens === 'say' ? (input => { if (input && !input.dataset['seen']) { input.dataset['seen'] = ''; input.focus({ preventScroll: true }); } }) : undefined} value={reply} />
      <button className={reply.trim() === '' ? BUTTON_SECONDARY : BUTTON_ASK} disabled={reply.trim() === ''} onClick={act} type="button">{button}</button>
    </div>
  );
  const toggle = (what: 'sent' | 'details' | 'say') => () => setOpens(was => (was === what ? null : what)), detailsLink = hasDetails ? <AskLink isOpen={opens === 'details'} onPress={toggle('details')}>{COPY.details}</AskLink> : null;
  const keepButton = <button className={now.isUnfinished || now.isEarly ? BUTTON_SECONDARY_LARGE : BUTTON_PRIMARY_LARGE} aria-disabled={saving !== null || undefined} disabled={isFiles && isDone && count === 0} data-ask-face-first={(isDone && open.length === 0 && !now.isUnfinished) || undefined} onClick={() => void keep()} type="button">{saving ? saving : isFiles ? (run.current?.intoProject ? COPY.keepIn(count, count === (now.keeps?.length ?? count)) : COPY.save(count)) : now.isUnfinished && isDone ? COPY.keepAnyway : COPY.keep}</button>;
  const price = phase === 'plans' && plan ? priceLine(plan) : '', no = plan?.offer?.no ?? COPY.back;
  const alsoGoes = phase === 'plans' && run.current ? [...(canLeave ? [COPY.leaveGoes(run.current.stillGoes.to)] : []), ...(run.current.sendsAtNo ? [COPY.noGoes(no, run.current.stillGoes)] : [])] : [];
  const beforeButton = hasBefore ? <AskBefore onChange={seeBefore} shows={showsBefore} /> : null, alert = trouble ? <p className="text-[13px] leading-[18px]" role="alert">{trouble}</p> : null, paid = [COPY.paid(now), now.paid].filter(Boolean).join(' ');
  // Escape goes one step back wherever the keyboard stands in it: on the bar, in the close look, on the files.
  const escape = (event: KeyboardEvent) => { if (event.key !== 'Escape') return; event.stopPropagation(); event.preventDefault(); if (closes) setCloses(null); else if (opens) { setOpens(null); setReply(''); root.current?.focus({ preventScroll: true }); } else close(); };
  const mendGoes = (doubt: AskFaceDoubt): string => run.current ? COPY.mendGoes({ costs, goes: run.current.stillGoes, isPlaced: doubt.box !== undefined, usd: doubt.mendUsd }) : '', mend = (doubt: AskFaceDoubt) => still(`${COPY.mend}: ${doubt.why}${doubt.box ? ` ${COPY.at(doubt.box)}` : ''}`, doubt.mendUsd);
  return <div className="contents" onKeyDown={escape}>{createPortal(<>
    {hasTable ? <AskFaceTable canLeave={name => saving === null && (phase === 'plans' || (isShown && (now.keeps?.includes(name) ?? false)))} isShown={isShown} onLeave={name => setLeft(all => new Set([...all, name]))} doubts={isShown ? open : phase === 'plans' ? (plan?.doubts ?? NO_DOUBTS).filter(waits) : NO_DOUBTS} fresh={isDone ? now.fresh : NO_NEW} left={left} mendGoes={doubt => run.current?.mendGoes?.(doubt) ?? null} names={names} onAnswer={(doubt, isFine) => { if (isFine || doubt.name === undefined) setAnswered(all => new Set([...all, doubt])); else setLeft(all => new Set([...all, doubt.name!])); }} onMend={(doubt) => { if (saving !== null) return; setTrouble(null); setReply(''); setOpens(null); setBeforeOver(null); run.current?.mend?.(doubt); }} onTakeBack={name => setLeft(all => new Set([...all].filter(one => one !== name)))} phase={phase} showsBefore={showsBefore} sources={sources} tiles={live.tiles} top={height} />
      : phase === 'say' || isDone || phase === 'ended' || stands || (now.isEarly && phase === 'works') ? null : <AskFaceLights documentId={about} named={phase === 'plans'} onLeave={canLeave ? name => still(COPY.stays(name)) : undefined} places={places} />}
    {!isSheet && !showsBefore && now.onTheWay && now.isWholeOnTheWay && (phase === 'works' || arrives === 'step') ? <AskStageStep documentId={about} isLeaving={arrives === 'step'} key={about} picture={now.onTheWay} /> : null}
    {!isSheet && arrives !== null && arrives !== 'step' ? <AskStageOld documentId={about} look={arrives} /> : null}
    {hasBefore && !isSheet && showsBefore ? <AskStageBefore documentId={about} /> : null}
    {isShown && !isSheet && !open[0] ? <AskLivePlaces documentId={about} isOver places={glow ? [{ box: glow, name: '' }] : live.places} /> : null}
    {isShown && !hasTable && open[0] ? <>
      {open[0].box && !showsBefore ? <AskFaceLights documentId={about} named={false} places={[{ box: open[0].box, name: '' }]} /> : null}
      <AskFaceLens bottom={Math.max(LEAST_BELOW, below)} documentId={about} doubt={shown ?? open[0]} goes={mendGoes(open[0])} isPointing={!showsBefore} key={open[0].why} onFine={() => setAnswered(all => new Set([...all, open[0]!]))} onMend={() => mend(open[0]!)} />
    </> : null}
    <section aria-label={COPY.name} className={`z-[9] flex flex-col gap-1.5 text-primary outline-none ${isSheet ? `${went === null ? 'absolute inset-x-0 top-0 bg-canvas px-16 pb-4 pt-5' : /* The sheet is gone and what lies under it is in use again: a card on it, and no band across. */ 'absolute bottom-6 left-1/2 w-[min(640px,calc(100%-48px))] -translate-x-1/2'}` : 'absolute -translate-x-1/2'}`} data-ask-draft-bar="true" data-ask-face={phase} data-ask-stage-bar={isSheet ? undefined : 'true'} data-automation-workspace-host="true" ref={root} tabIndex={-1}
      style={isSheet ? undefined : { bottom: 'var(--canvas-draft-bottom, 12px)', left: 'var(--canvas-draft-x, 50%)', width: 'var(--canvas-draft-width, calc(100% - 24px))' } as CSSProperties}>
      {opens === 'sent' && phase === 'say' ? <div className={BESIDE} data-ask-beside="true">
        {sends ? <Sent onPictures={setPictures} pictures={pictures || sends.needsPictures === true} sends={sends} wish={{ words: wish.trim(), files, pictures }} /> : null}
        {sends?.whichOne ? <p className={SMALL}>{sends.whichOne}</p> : null}
        {onOlder || canGoEarlier ? <p className={`${SMALL} flex flex-wrap gap-x-3 text-secondary`}>{onOlder ? <AskLink onPress={() => onOlder(wish.trim())}>{COPY.older}</AskLink> : null}{sends === null ? null : earlierLink}</p> : null}
      </div> : null}
      {opens === 'details' && hasDetails ? <div className={BESIDE} data-ask-beside="true" data-ask-more="true">
        {details.map(words => <p className="text-[13px] leading-[18px] [overflow-wrap:anywhere]" key={words}>{words}</p>)}
        {live.text === '' ? null : <details className={`${SMALL} text-secondary`}><summary className="focus-ring w-fit cursor-pointer rounded hover:text-primary">{COPY.program}</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-inset p-2 font-mono text-[11px] [overflow-wrap:anywhere]">{live.text}</pre></details>}
        {isShown && earlierLink ? <p className={`${SMALL} text-secondary`}>{earlierLink}</p> : null}
      </div> : null}
      <div className={`flex flex-col justify-center gap-2 ${isSheet && went === null ? '' : 'min-h-[52px] rounded-dialog bg-panel py-2 pl-4 pr-2.5 shadow-xl'}`}>
        {phase === 'say' ? <>
          {sends === null ? <div className="flex items-center gap-3"><p className={`${LINE} flex-1`} role="alert">{cannot ?? COPY.nobody}</p>{earlierButton}</div> : null}
          <div className="flex items-center gap-2.5">
            <span className="shrink-0"><AskMark size={16} /></span>
            <textarea aria-label={COPY.wish} className={`${LINE} max-h-40 min-w-0 flex-1 resize-none bg-transparent outline-none [field-sizing:content] placeholder:text-secondary`} data-ask-face-first="true" maxLength={2_000} onChange={event => setWish(event.target.value)} onKeyDown={enter(ask)} placeholder={COPY.slogan} rows={1} value={wish} />
            {added && !files ? <button aria-label={COPY.withoutImage(added.name)} className={`${BUTTON_SECONDARY} max-w-40`} onClick={() => setAdded(null)} title={COPY.withoutImage(added.name)} type="button"><span className="truncate">{added.name}</span><X aria-hidden="true" className="h-3 w-3 shrink-0" /></button> : null}
            <button className={BUTTON_GHOST} onClick={() => { if (files && !firstFiles) setFiles(null); else chooser.current?.click(); }} title={files && !firstFiles ? COPY.photo : undefined} type="button">{files ? <>{COPY.someFiles(files.length)}{firstFiles ? '…' : <X aria-hidden="true" className="h-3 w-3" />}</> : COPY.files}</button>
            <button className={BUTTON_ASK_LARGE} disabled={wish.trim() === '' || !sends || (!files && !openId)} onClick={ask} type="button">{COPY.ask}</button>
            <button aria-label={COPY.close} className={BUTTON_ICON} onClick={() => onClose(false)} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
            <input accept={PROGRAM_BOX_FILES} className="hidden" data-ask-face-files="true" multiple onChange={(event) => { const chosen = [...event.target.files ?? []]; event.target.value = ''; choose(chosen); }} ref={chooser} type="file" />
          </div>
          {sends !== null && isPartlyHere && wish === firstWish ? <p className={`${SMALL} text-secondary`}>{COPY.partlyHere}</p> : null}
          {sends?.whichOne && !hasToldWhich && opens !== 'sent' && wish.trim() !== '' && !SAYS_WHERE.test(wish) ? <p className={`${SMALL} text-secondary`}>{sends.whichOne}</p> : null}
          {sends === null ? null : alert}
          {earlier.length > 0 ? <EarlierFiles count={earlier.length} onSave={() => void saveEarlier()} /> : null}
        </> : null}
        {phase === 'works' && now.isEarly ? <>
          <div className="flex items-center gap-2">
            <AskResultLine doubts={0} words={did} />
            {beforeButton}{keepButton}
            <button className={BUTTON_SECONDARY_LARGE} data-ask-face-first="true" onClick={() => run.current?.stop()} title={COPY.stopCheck} type="button">{COPY.stop}</button>
          </div>
          {alert}
        </> : phase === 'works' ? (
          <div className="flex items-center gap-3">
            <EnergyMark view={energyView('working')} />
            {now.onTheWay && !stands ? <AskFaceOnTheWay picture={now.onTheWay} /> : null}
            <div className="min-w-0 flex-1"><p className={LINE} role="status"><span className="mo-light line-clamp-3" key={line.line}>{line.line}</span></p><AskFaceSoFar {...now.soFar} /></div>
            {line.beside === '' ? null : <span className={`numeric ${SMALL} shrink-0 text-secondary`}>{line.beside}</span>}
            {beforeButton}
            <button className={BUTTON_SECONDARY_LARGE} data-ask-face-first="true" onClick={() => run.current?.stop()} type="button">{COPY.stop}</button>
          </div>
        ) : null}
        {phase === 'plans' && plan ? <>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1" role="status"><p className={LINE}>{plan.words}</p>{price !== '' ? <p className="numeric whitespace-pre-line text-[13px] leading-[18px]">{price}</p> : null}{plan.withWords?.length ? <p className={`${SMALL} max-h-24 overflow-y-auto whitespace-pre-line text-secondary`}>{`${COPY.withWords} ${plan.withWords.join('\n')}`}</p> : null}{alsoGoes.length > 0 ? <p className="numeric text-[13px] leading-[18px]">{withCosts(alsoGoes.join(' '))}</p> : null}</div>
            <button className={BUTTON_GHOST} onClick={plan.offer ? () => { send({ kind: 'agreed' }); run.current?.goWithout(); } : aside} type="button">{no}</button>
            <button className={BUTTON_ASK_LARGE} onClick={agree} type="button">{plan.offer ? plan.offer.yes : plan.files !== undefined && plan.mostUsd <= 0 ? COPY.doAll(plan.files + live.tiles.length) : COPY.send}</button>
          </div>
          {plan.files === undefined ? null : field(COPY.still, COPY.send, () => still(reply))}
        </> : null}
        {phase === 'asks' ? <><div className="flex items-center gap-2"><p className={`${LINE} flex-1`} role="status">{live.line}</p><button className={BUTTON_GHOST} onClick={aside} type="button">{COPY.back}</button></div>{field(COPY.answer, COPY.send, () => still(reply))}</> : null}
        {phase === 'ended' ? <div className="flex items-center gap-2"><p className={`${LINE} max-h-60 flex-1 overflow-y-auto`} role="status">{live.line}{COPY.paid(now) ? <span className={`numeric ${SMALL} block text-secondary`}>{COPY.paid(now)}</span> : null}{trouble ? <span className="block" role="alert">{trouble}</span> : null}</p>{now.waits ? <><button className={BUTTON_SECONDARY} onClick={back} type="button">{COPY.throwAway}</button>{bringButton}</> : <>{earlierButton}<button className={BUTTON_SECONDARY_LARGE} data-ask-face-first="true" onClick={back} type="button">{COPY.again}</button><button aria-label={COPY.close} className={BUTTON_ICON} onClick={() => onClose(false)} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button></>}</div> : null}
        {isDone && closes && went === null ? <div className="flex items-center gap-2"><p className={`${LINE} flex-1`} role="alert">{[COPY.notKept({ kept: stillKept(kept, now.keeps ?? []), left: (now.keeps ?? []).filter(key => key === null || !left.has(key)).length }), closes === 'bar' ? null : COPY.lostForEarlier, trouble].filter(Boolean).join(' ')}</p><button className={BUTTON_SECONDARY} onClick={closes === 'bar' ? throwAway : toEarlier} type="button">{closes === 'bar' ? COPY.throwAway : COPY.throwAwayForEarlier}</button><button className={BUTTON_PRIMARY} data-ask-face-first="true" onClick={() => setCloses(null)} type="button">{COPY.back}</button></div> : null}
        {went !== null ? <WentLine className={LINE} kept={went.kept} onClose={() => onClose(true)} projectId={(files?.[0] && photoOfProject(files[0])?.home.projectId) ?? ''} words={went.words} /> : null}
        {isShown ? <>
          <div className="flex items-center gap-2">
            <AskResultLine doubts={sure.waits === 0 && (isSheet || open.length > 1) ? open.length : 0} words={did} />
            {now.others > 0 ? <button className={BUTTON_SECONDARY} disabled={saving !== null} onClick={() => run.current?.agree(0)} type="button">{PROGRAM_BOX_COPY.doOthers(now.others)}</button> : null}
            {now.waits ? bringButton : null}
            {now.isUnfinished ? <button className={BUTTON_PRIMARY} data-ask-face-first="true" disabled={saving !== null} onClick={() => still(COPY.goOnWords)} type="button">{COPY.goOn}</button> : null}
            {beforeButton}
            <button aria-expanded={opens === 'say'} className={BUTTON_GHOST} onClick={toggle('say')} type="button">{COPY.sayMore}</button>
            {isOnlySaid ? <button className={BUTTON_PRIMARY_LARGE} data-ask-face-first="true" onClick={() => onClose(false)} type="button">{COPY.okay}</button> : <>{sure.waits > 0 ? <span className="numeric shrink-0 pl-2 text-[13px] leading-[18px] text-primary" role="status">{COPY.waitForYou(sure.waits)}</span> : null}{keepButton}</>}
          </div>
          {opens === 'say' ? field(COPY.still, COPY.send, () => still(reply)) : null}
          {alert}
        </> : null}
      </div>
      <AskUnder>{phase === 'say' ? sends === undefined ? <p role="status">{COPY.looking}</p> : sends === null ? detailsLink : <AskSendLine isOpen={opens === 'sent'} line={(sends.line ?? sends.short)(pictures || sends.needsPictures === true)} onOpen={toggle('sent')} pays={sends.line === undefined ? sends.pays : undefined} />
        : phase === 'works' && now.isEarly ? <p className="flex items-center gap-2" role="status"><EnergyMark view={energyView('working')} />{COPY.stillChecked} {live.line}</p>
          : phase === 'ended' ? detailsLink : isShown ? <>{[paid, goes].some(Boolean) ? <p className={ASK_SENDS}>{[paid, goes].filter(Boolean).join(' ')}</p> : null}<span className="flex gap-x-3">{detailsLink}{isOnlySaid ? null : <AskLink onPress={close}>{COPY.throwAway}</AskLink>}</span></>
            : goes !== '' ? <p className={ASK_SENDS}>{goes}</p> : null}</AskUnder>
    </section>
  </>, host)}</div>;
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
