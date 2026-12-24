import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import type { GroupEngineCardView, GroupEngineCorrectionView, GroupEngineFirstView, GroupEngineMemberView, GroupEngineQuestionMemberView } from '@/lib/automation/project/groupEngine';
import { shortenName } from '@/lib/shell/copyFormat';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_SET_ENGINE_WORDS_LIMIT, askSetCorrectedWords } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetCorrectionOutcome, AskSetTileView } from '@/ui/automation/agentRun/creative/partner/askSetTypes';
import { useBeforePress } from '@/ui/hooks/useBeforePress';
import { BUTTON_GHOST_WRAPPING } from '@/ui/primitives/buttonStyles';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { busyRefusal, BUSY_REFUSED_CLASS } from '@/ui/primitives/busyRefusal';
import { Select } from '@/ui/primitives/Select';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';
import { GROUP_ENGINE_COPY as COPY, type GroupEngineCeilingKind } from './groupEngineCopy';
import { correctionOffer, leftForOnePhoto } from './groupEngineFacts';
import type { GroupEngineSetPort } from './groupEngineSetPort';

/*
 * The group's card, the form that corrects one result, and that form on a photo in the grid. They share one file
 * because the build seats this folder's files with the set by name (`vite.config.ts`): a new file here that is not
 * named there joins Ask's own chunk and reads the set's words back from this one, an import cycle that shows only in
 * the production app.
 */

export interface GroupEngineCardProps {
  readonly view: GroupEngineCardView;
  /** Called with the photos the card drew, so the approval covers exactly what the person saw. */
  readonly onApprove: (drawn: readonly string[]) => void;
  readonly onChooseFirst: (refId: string) => void;
  /** The words the next yes sends, as the person changes them. */
  readonly onWords: (words: string) => void;
  /** What the person types is wrong with the first result; '' once they leave it. */
  readonly onWrong: (wrong: string) => void;
  /** `send` is what the pressed button said: the photo stays with its task, or goes again from the start. */
  readonly onCorrect: (send: GroupEngineCorrectionView['send']) => void;
  readonly onRelease: () => void;
  /** The first result's picture loaded on screen; the driver lets the rest go only after this. */
  readonly onFirstShown: (url: string) => void;
  /** Stop is 'person'; Stop the Rest is 'not-right'. */
  readonly onStop: (cause: 'person' | 'not-right') => void;
  readonly onNotNow: () => void;
  readonly onOpenFirst: () => void;
  /** A stopped card's "Send the Other N": back to the offer for the unsent photos. Absent, the stopped card offers no send. */
  readonly onOfferAgain?: () => void;
  readonly onOpenEngine: () => void;
  /** Optional override for jumping to a tile waiting on an answer; by default scrolls and focuses it in the set review. */
  readonly onJumpToTile?: (tileId: string, ordinal: number) => void;
  /** True while the set's own spend line is shown directly below, so this card does not print a second spent figure with a different meaning. */
  readonly hideSpent?: boolean;
  /** True while the connected engine is the replay stand-in; the card then says nothing is made or charged. */
  readonly standIn?: boolean;
}

const THUMBNAILS = 6;
/** A row of controls, or of a sentence and its control, that wraps. */
const ROW = 'flex flex-wrap items-center gap-2';
/**
 * No frame of its own: the strip it is seated in (the set review's engine line) already draws the fill, the rule under
 * it and the inset, and a second set showed as a doubled margin and two rules. Full width, so its sentences wrap.
 */
const CARD = 'grid w-full min-w-0 gap-1.5 text-[12px] leading-4 text-primary';
const THUMB = 'mo-reveal h-10 w-10 shrink-0 rounded bg-input';
/** The sentence of a wait, behind the mark that turns while the image engine works. */
const WAIT = 'flex items-center gap-2';
/**
 * Before and After, big enough to judge an edge. Side by side once each gets 276 px; in Ask's own column, where a pair
 * would be smaller than that, one frame of the full width holds After, and Before while the person asks for it. The
 * frame has its size before its picture loads, so the card does not jump.
 */
const PICTURES = 'grid gap-2 [@container(min-width:560px)]:grid-cols-2';
const PICTURE = 'mo-reveal block aspect-square max-h-[40vh] w-full rounded bg-input object-contain';
const PICTURE_TAG = 'pointer-events-none absolute bottom-1 left-1 rounded bg-panel px-1.5 py-0.5 text-[11px] font-medium leading-4 text-primary shadow-sm';
const BEFORE_BUTTON = `${BUTTON_GHOST_WRAPPING} aria-pressed:bg-accent-surface-strong aria-pressed:text-primary aria-pressed:hover:bg-accent-surface-strong [@container(min-width:560px)]:hidden`;
/** The filled button. Refused for a reason it looks unavailable; held for the moment after a swap it keeps its colours, so nothing flashes grey. */
function primaryClass(refused: 'held' | boolean): string {
  return refused === true ? `${ASK_PRIMARY_CLASS} ${BUSY_REFUSED_CLASS}` : ASK_PRIMARY_CLASS;
}
/** Two blocks of a decision beside each other where both fit. */
const PAIR = 'grid gap-x-4 gap-y-1.5 grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))]';
/**
 * One phase's whole content, rising in once when the phase begins. It is in the page and pressable from its first
 * frame. `--mo-i` is pinned to 0 here because the property inherits: a stagger set anywhere above the card would
 * otherwise hold this block, and with it the approval's sentences and buttons, unseen for a moment. Do not stagger
 * a sentence or a button inside it either.
 */
const PHASE = 'grid gap-1.5 mo-reveal';
const NO_STAGGER = { '--mo-i': 0 } as CSSProperties;
const stagger = (index: number) => ({ '--mo-i': index }) as CSSProperties;
/** Holds a label's button at the width of `data-reserve`, so Show Names and Hide Names do not move what is beside them. */
const RESERVE = 'inline-grid after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-reserve)]';
/**
 * Marks the one control of a phase that takes focus when the focused button leaves the card. Only a stop, Open the
 * First or Open the Next may carry it, never a button that approves or sends: a key press meant for the button that
 * just left would land on whatever holds focus next.
 */
const HOLD = { 'data-group-engine-hold': 'true' } as const;

/**
 * Keeps the keyboard's place in the card. A pressed button that leaves (Try It gives way to Stop) takes focus with
 * it and the browser reports no blur, so `inside` still says the card had focus and `hand` gives it to the `HOLD`
 * control. Enter repeats while it is held down, and a repeat would press the control that just took focus (hold
 * Enter on Try It and the run would stop), so the card drops repeated Enter presses; a fresh press always counts. In a
 * field of several lines Enter only writes, so it repeats there.
 */
function useHeldFocus() {
  const card = useRef<HTMLDivElement>(null);
  const inside = useRef(false);
  const hand = useCallback(() => {
    const root = card.current;
    if (!inside.current || root === null || root.contains(document.activeElement)) return;
    inside.current = false;
    root.querySelector<HTMLElement>('button[data-group-engine-hold]')?.focus();
  }, []);
  const props = {
    ref: card,
    onFocus: () => { inside.current = true; },
    onBlur: (event: FocusEvent<HTMLDivElement>) => { if (!event.currentTarget.contains(event.relatedTarget)) inside.current = false; },
    onKeyDownCapture: (event: KeyboardEvent<HTMLDivElement>) => { if (event.repeat && event.key === 'Enter' && !(event.target instanceof HTMLTextAreaElement)) event.preventDefault(); },
  };
  return { props, hand };
}

/**
 * What the offer may show. `approve` is the only one with a button that agrees to a send, and it needs every fact
 * the person agrees to on screen: who receives the photos and the most it can cost. Adding a refusal to the union
 * fails this switch until it is given a block, so a new reason can never fall through to `approve`.
 */
type OfferBlock = 'approve' | 'connect' | 'too-many' | 'cannot';

function offerBlock(view: GroupEngineCardView): OfferBlock | null {
  if (view.members.length === 0) return null;
  switch (view.refusal) {
    case 'no-members': return null;
    case 'too-many-members': return 'too-many';
    case 'duplicate-member':
    case 'no-words': return 'cannot';
    case 'no-recipient':
    case 'no-limit':
    case 'no-consent-key': return 'connect';
    case null: return view.recipients?.trim() && view.mostMicros !== null && view.mostMicros > 0 ? 'approve' : 'connect';
  }
}

function ceilingKind(view: GroupEngineCardView): GroupEngineCeilingKind | undefined {
  if (view.mostMicros === null || view.limitMicros === null || view.limitMicros === undefined) return undefined;
  return view.mostMicros === view.limitMicros ? 'limit' : view.mostMicros < view.limitMicros ? 'remaining' : undefined;
}

/** Why the next yes cannot be given with these words, or null. */
function wordsRefusal(words: string): string | null {
  const length = words.trim().length;
  return length === 0 ? COPY.wordsMissing : length > ASK_SET_ENGINE_WORDS_LIMIT ? COPY.wordsTooLong : null;
}

/** The words the next yes sends, open to change. The field holds all of them, and nothing else is added to them. */
function WordsField({ label, words, onWords }: { readonly label: string; readonly words: string; readonly onWords: (words: string) => void }) {
  const id = useId();
  const refusal = wordsRefusal(words);
  return <div className="grid min-w-0 content-start gap-1.5">
    <label htmlFor={id} className="font-medium">{label}</label>
    <textarea id={id} rows={3} value={words} aria-invalid={refusal !== null || undefined} aria-describedby={refusal ? `${id}-refusal` : undefined}
      className={`${TEXT_AREA_CLASS.panel} min-h-12 resize-y`} onChange={event => { onWords(event.target.value); }} />
    {refusal ? <p id={`${id}-refusal`}>{refusal}</p> : null}
  </div>;
}

/** Which photo goes alone. Two photos whose names read the same here are told apart by their number in the review. */
function FirstChoice({ members, goesFirst, onChooseFirst }: { readonly members: readonly GroupEngineMemberView[]; readonly goesFirst: string } & Pick<GroupEngineCardProps, 'onChooseFirst'>) {
  const labels = members.map(member => shortenName(member.name));
  return <span className="flex min-w-0 max-w-[280px] flex-1 items-center gap-1.5">
    <span aria-hidden="true">{COPY.goesFirstMark}</span>
    <Select className="min-w-0 flex-1" contentClassName="!z-over-dialog" label={COPY.goesFirst} value={goesFirst} onChange={onChooseFirst}
      options={members.map((member, index) => {
        const short = labels[index]!;
        const same = labels.indexOf(short) !== labels.lastIndexOf(short) && member.ordinal !== undefined;
        return { value: member.refId, label: same ? `#${member.ordinal!.toString()} ${short}` : short, ...(short === member.name ? {} : { title: member.name }) };
      })} />
  </span>;
}

function Members({ members, goesFirst, listId }: { readonly members: readonly GroupEngineMemberView[]; readonly goesFirst: string | null; readonly listId: string }) {
  const [open, setOpen] = useState(false);
  const hidden = members.length - Math.min(members.length, THUMBNAILS);
  // The photo that goes first is drawn first, so it is never one of those behind "+6".
  const drawn = goesFirst === null ? members : [...members].sort((a, b) => Number(b.refId === goesFirst) - Number(a.refId === goesFirst));
  const mark = (member: GroupEngineMemberView) => members.length > 1 && member.refId === goesFirst ? ' ring-2 ring-accent' : '';
  return <>
    <div className={ROW}>
      {drawn.slice(0, THUMBNAILS).map((member, index) => member.thumbUrl
        ? <img key={member.refId} src={member.thumbUrl} alt={member.name} title={member.name} decoding="async" className={`${THUMB} object-cover${mark(member)}`} style={stagger(index)} />
        : <span key={member.refId} role="img" aria-label={member.name} title={member.name} className={`${THUMB} border border-border${mark(member)}`} style={stagger(index)} />)}
      {hidden > 0 ? <span className="numeric text-secondary">{COPY.more(hidden)}</span> : null}
      <button type="button" className={`${ASK_CONTROL_CLASS} ml-auto`} aria-expanded={open} aria-controls={open ? listId : undefined}
        onClick={() => setOpen(value => !value)}><span className={RESERVE} data-reserve={COPY.showNames}>{open ? COPY.hideNames : COPY.showNames}</span></button>
    </div>
    {open ? <ul id={listId} data-group-engine-names="true" className="mo-reveal max-h-32 overflow-y-auto overscroll-contain break-words pb-1 text-[12px] leading-4 text-secondary">
      {members.map((member, index) => <li key={`${member.refId}-${index.toString()}`}>{member.name}</li>)}
    </ul> : null}
  </>;
}

/** The first result beside the photo it was made from. Only After is reported: it is the one the rest wait for. */
function FirstPictures({ first, url, attempt, before, onLoad, onError }: {
  readonly first: GroupEngineFirstView; readonly url: string; readonly attempt: number;
  /** In one frame: Before is up instead of After. */
  readonly before: boolean; readonly onLoad: () => void; readonly onError: () => void;
}) {
  const frame = (up: boolean) => `relative min-w-0 ${up ? 'grid' : 'hidden [@container(min-width:560px)]:grid'}`;
  return <div className={PICTURES}>
    {first.thumbUrl ? <figure className={frame(before)}>
      <img src={first.thumbUrl} alt={COPY.beforeOf(first.name)} decoding="async" className={PICTURE} />
      <figcaption className={PICTURE_TAG}>{COPY.before}</figcaption>
    </figure> : null}
    <figure className={frame(!before || !first.thumbUrl)}>
      <img key={`${url}-${attempt.toString()}`} data-group-engine-result="after" src={url} alt={first.name} decoding="async" className={PICTURE} onLoad={onLoad} onError={onError} />
      <figcaption className={PICTURE_TAG}>{COPY.after}</figcaption>
    </figure>
  </div>;
}

/** What one more send of one photo can cost, said before the press. */
function correctionPrice(aboutMicros: number | null, mostMicros: number, standIn: boolean): string {
  return standIn ? COPY.standIn
    : COPY.correctionPrice(aboutMicros === null ? null : generalImageMoney(aboutMicros), generalImageMoney(mostMicros, 'left'));
}

interface CorrectionFormProps {
  readonly offer: Omit<GroupEngineCorrectionView, 'last'>;
  readonly last: GroupEngineCorrectionView['last'];
  /** The words this photo would go with again, before the person's own, once its task is over. */
  readonly words: string;
  readonly text: string;
  readonly standIn: boolean;
  /** Why nothing can be sent at the moment. */
  readonly busy?: string | null;
  /** This button has just taken another one's place, or another meaning. */
  readonly held: 'held' | false;
  /** Names the field where more than one result on the page has one. */
  readonly fieldLabel?: string;
  readonly onText: (text: string) => void;
  /** Called with what the button said it would do, so a press never does the other thing. */
  readonly onSend: (send: GroupEngineCorrectionView['send']) => void;
  readonly onCancel: () => void;
  /** A control that belongs to what is around the form, last in its row. */
  readonly children?: ReactNode;
}

/**
 * What is wrong with one result, in the person's words, and the one button that sends them. Enter writes a new line:
 * only that button spends. It says whether the photo stays with its task or goes again from the start, because the
 * second one replaces the result on screen.
 */
function CorrectionForm({ offer, last, words, text, standIn, busy = null, held, fieldLabel, onText, onSend, onCancel, children }: CorrectionFormProps): ReactElement {
  const id = useId();
  const blank = text.trim() === '';
  const tooLong = (offer.send === 'open' ? text.trim() : askSetCorrectedWords(words, text)).length > ASK_SET_ENGINE_WORDS_LIMIT;
  const reason = busy ?? (tooLong ? COPY.wordsTooLong : null);
  const refused = reason !== null || blank || held;
  // Escape leaves this form, not the review around it.
  const leave = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };
  return <div data-group-engine-correction={offer.send} className="grid min-w-0 max-w-[640px] gap-1.5" onKeyDown={leave}>
    {last && last !== 'corrected' ? <p role="status">{COPY.correctionEnded(last)}</p> : null}
    {/* With no money left for it there is nothing to write: the field and its button are not drawn. */}
    {offer.mostMicros === null ? <p>{COPY.noMoney}</p> : <>
      <label htmlFor={`${id}-field`} className="font-medium">{COPY.sayWrong}</label>
      <textarea id={`${id}-field`} rows={2} value={text} placeholder={COPY.wrongPlaceholder} aria-label={fieldLabel} aria-describedby={`${id}-price`}
        aria-invalid={tooLong || undefined} className={`${TEXT_AREA_CLASS.panel} min-h-12 resize-y`} onChange={event => { onText(event.target.value); }} />
      {offer.send === 'closed' ? <p className="break-words">{COPY.correctionClosed(words)}</p> : null}
      <p id={`${id}-price`} className="numeric">{correctionPrice(offer.aboutMicros, offer.mostMicros, standIn)}</p>
      {reason ? <p>{reason}</p> : null}
    </>}
    <div className={ROW}>
      {offer.mostMicros === null ? null : <button type="button" className={primaryClass(refused)}
        {...busyRefusal(refused, () => { onSend(offer.send); }, blank ? COPY.sayWrongFirst : undefined)}>{offer.send === 'open' ? COPY.sendCorrection : COPY.sendAfresh}</button>}
      <button type="button" className={ASK_CONTROL_CLASS} onClick={onCancel}>{COPY.closeCorrection}</button>
      {children}
    </div>
  </div>;
}

/**
 * The first result and the choice about the rest. "Send the Other N" is drawn only once the picture has loaded and
 * the driver has taken that report (`first.shown`); a picture that is missing or fails to load says so, and the card
 * then offers only to show it again or to stop.
 *
 * One decision at a time: while the person says what is wrong, that form stands where the rest's words, price and
 * button were, so nothing on the card can send the rest past words they typed.
 */
function FirstResult({ view, standIn, seatHeld, nameId, onRelease, onFirstShown, onStop, onOpenFirst, onWords, onWrong, onCorrect, onButtonLeft }: {
  readonly view: GroupEngineCardView;
  readonly standIn: boolean;
  /** The card has just put another control where the last phase's was. */
  readonly seatHeld: 'held' | false;
  readonly nameId: string;
  /** Try Showing It Again leaves once pressed; the card then keeps the keyboard's place. */
  readonly onButtonLeft: () => void;
} & Pick<GroupEngineCardProps, 'onRelease' | 'onFirstShown' | 'onStop' | 'onOpenFirst' | 'onWords' | 'onWrong' | 'onCorrect'>): ReactElement {
  const first = view.first;
  const url = first?.resultUrl ?? null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const failed = url !== null && failedUrl === url;
  const shown = url !== null && !failed && first?.shown === true;
  const name = first?.name ?? null;
  const [before, setBefore] = useState(false);
  const beforePress = useBeforePress({ showing: before, onChange: setBefore });
  const correction = shown ? view.correction ?? null : null;
  const wrong = view.wrong ?? '';
  // Open again when a correction ended with nothing new: the words are still there to change.
  const [asked, setAsked] = useState(wrong !== '');
  const correcting = correction !== null && asked;
  // Left without sending, the words are out of the run's way (`onWrong('')`) and come back with the form.
  const unsent = useRef('');
  const pressed = useRef(false);
  const form = useRef<HTMLDivElement>(null);
  const sayWrong = useRef<HTMLButtonElement>(null);
  const ask = (open: boolean) => {
    if (!open) unsent.current = wrong;
    pressed.current = true;
    onWrong(open ? unsent.current : '');
    setAsked(open);
  };
  // The pressed button leaves with its block, so focus goes to what stands there now: the field, or the button again.
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    (correcting ? form.current?.querySelector<HTMLElement>('textarea, button') : sayWrong.current)?.focus();
  }, [correcting]);
  const nothingLeft = view.mostMicros !== null && view.mostMicros <= 0;
  const canRelease = shown && view.notSent > 0 && !nothingLeft;
  // Each of these stands where another one was: a press aimed at Stop, Cancel or Try Showing It Again must not send.
  const held = useHeldAfterSwap(correcting ? correction.send : canRelease ? 'release' : failed ? 'show-again' : 'stop') || seatHeld;
  const refusal = wordsRefusal(view.words);
  const sentence = url === null ? COPY.firstNotReady(name) : failed ? COPY.firstNotShown(name) : shown ? COPY.firstShown(name) : COPY.firstLoading(name);
  // Only on `failed`: when Send the Other N leaves because the picture changed, focus is not moved to a stop.
  useEffect(onButtonLeft, [onButtonLeft, failed]);
  const stop = <button type="button" {...HOLD} className={ASK_CONTROL_CLASS} onClick={() => onStop('not-right')}>{COPY.stopHere}</button>;
  return <div className="grid gap-1.5 [container-type:inline-size]">
    <div className={`${ROW} justify-between`}>
      <p id={nameId} role={shown ? undefined : 'status'}>{sentence}</p>
      {shown ? <div className={ROW}>
        <button type="button" className={ASK_CONTROL_CLASS} onClick={onOpenFirst}>{COPY.openFullSize}</button>
        {first?.thumbUrl ? <button type="button" className={BEFORE_BUTTON} aria-pressed={before} {...beforePress}>{COPY.before}</button> : null}
      </div> : null}
    </div>
    {first && url !== null && !failed ? <FirstPictures first={first} url={url} attempt={attempt} before={before}
      onLoad={() => { onFirstShown(url); }} onError={() => { setFailedUrl(url); }} /> : null}
    {correction?.last === 'corrected' ? <p role="status">{COPY.correctionEnded('corrected')}</p> : null}
    {shown && typeof first?.toCheck === 'string' ? <p className="break-words">{COPY.toCheck(first.toCheck)}</p> : null}
    {correcting ? <div ref={form}><CorrectionForm offer={correction} last={correction.last} words={view.words} text={wrong} standIn={standIn} held={held}
      onText={onWrong} onSend={onCorrect} onCancel={() => { ask(false); }}>{stop}</CorrectionForm></div> : <>
      {view.notSent > 0 ? <>
        <p>{COPY.othersNotSent(view.notSent)}</p>
        {shown ? <div className={PAIR}>
          <WordsField label={COPY.wordsForRest(view.notSent)} words={view.words} onWords={onWords} />
          <div className="grid min-w-0 content-start gap-1.5">
            <p>{COPY.goesTo(view.recipients ?? '')}</p>
            {COPY.sharing(view.sharePreviews, view.wholePhotos).map(line => <p key={line}>{line}</p>)}
            <p className="numeric">{nothingLeft ? COPY.noMoney : COPY.upToRest(generalImageMoney(view.mostMicros ?? 0), view.notSent, ceilingKind(view))}</p>
          </div>
        </div> : null}
      </> : null}
      <div className={ROW}>
        {canRelease ? <button type="button" className={primaryClass(refusal !== null || held)} {...busyRefusal(refusal !== null || held, onRelease)}>{COPY.release(view.notSent)}</button> : null}
        {correction ? <button ref={sayWrong} type="button" className={ASK_CONTROL_CLASS} onClick={() => { ask(true); }}>{COPY.sayWrongButton}</button> : null}
        {failed ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { setFailedUrl(null); setAttempt(value => value + 1); }}>{COPY.showAgain}</button> : null}
        {stop}
      </div>
    </>}
  </div>;
}

function focusTileQuestion(article: HTMLElement): void {
  article.scrollIntoView?.({ block: 'nearest' });
  const target = article.querySelector<HTMLElement>('input[name="answer"]:not(:disabled)')
    ?? article.querySelector<HTMLElement>('button:not([data-ask-set-inspect]):not(:disabled)')
    ?? article.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)');
  target?.focus();
}

function jumpToTileInReview(cardRoot: HTMLElement | null, ordinal: number, fallbackTotal: number): void {
  const review = cardRoot?.closest<HTMLElement>('[data-ask-set-review]') ?? cardRoot?.ownerDocument;
  if (!review) return;
  const selector = `[data-ask-set-tile="${ordinal.toString()}"]`;
  const existing = review.querySelector<HTMLElement>(selector);
  if (existing) {
    focusTileQuestion(existing);
    return;
  }
  const pane = review.querySelector<HTMLElement>('[data-ask-set-grid]');
  if (!pane || pane.scrollHeight <= pane.clientHeight) return;
  const setSize = Number(pane.querySelector('[data-ask-set-tile]')?.getAttribute('aria-setsize')) || fallbackTotal;
  if (setSize <= 0) return;
  pane.scrollTop = Math.max(0, Math.round(((ordinal - 1) / setSize) * pane.scrollHeight));
  const win = cardRoot?.ownerDocument.defaultView;
  if (!win) return;
  // Wait for the windowed grid scroll handler to mount the row at the new scrollTop, then align and focus the question.
  win.requestAnimationFrame(() => {
    const mounted = review.querySelector<HTMLElement>(selector);
    if (mounted) focusTileQuestion(mounted);
  });
}

/**
 * The approval for sending a group of photos to the image engine, and what happened after. Props in, callbacks out:
 * it sends nothing and decides nothing. The button that sends the rest exists only in `first-shown`, and there only
 * once the first result's picture has loaded, so nothing on the card can release them before the person saw it.
 * A mark turns only while the image engine is working (`first-sending`, `rest-sending` with active work), and it
 * fills only by results that came back; a card waiting solely on the person's answer, finished or stopped shows none.
 */
export function GroupEngineCard({ view, onApprove, onChooseFirst, onWords, onWrong, onCorrect, onRelease, onFirstShown, onStop, onNotNow, onOpenFirst, onOfferAgain, onOpenEngine, onJumpToTile, hideSpent = false, standIn = false }: GroupEngineCardProps): ReactElement | null {
  const baseId = useId();
  const nameId = `${baseId}-name`;
  const count = view.members.length;
  const spent = hideSpent || view.spentMicros === null ? null : generalImageMoney(view.spentMicros);
  const needsAnswer = view.needsAnswer ?? [];
  const needsAnswerKey = needsAnswer.map(target => target.tileId).join(',');
  const focus = useHeldFocus();
  const handFocus = focus.hand;
  useEffect(handFocus, [handFocus, view.phase, needsAnswerKey]);
  // The first button of each phase takes the seat of the last phase's: a press aimed at Stop must not send. Stop is never held.
  const seatHeld = useHeldAfterSwap(view.phase === 'first-shown' ? view.first?.shown === true && view.notSent > 0 ? 'release' : 'stop'
    : view.phase === 'first-sending' || view.phase === 'rest-sending' ? 'stop' : view.phase);
  const jumpToTile = (target: GroupEngineQuestionMemberView) => {
    if (onJumpToTile) {
      onJumpToTile(target.tileId, target.ordinal);
      return;
    }
    jumpToTileInReview(focus.props.ref.current, target.ordinal, count);
  };
  // The card stays one element; only the phase's content is keyed, so each phase arrives once and the card does not.
  const card = (children: ReactNode) => <div role="group" aria-labelledby={nameId} data-group-engine-card={view.phase} className={CARD} {...focus.props}>
    <div key={view.phase} data-group-engine-phase={view.phase} className={PHASE} style={NO_STAGGER}>{children}{standIn ? <p data-group-engine-stand-in="true" className="text-secondary">{COPY.standIn}</p> : null}</div>
  </div>;
  const kept = view.kept ?? 0;
  const leftToKeep = view.leftToKeep ?? Math.max(0, view.cameBack - kept);
  const notKept = view.notKept ?? Math.max(0, (view.phase === 'done' ? view.cameBack + view.failed : view.cameBack) - kept - leftToKeep);
  const toCheck = view.toCheck ?? 0;
  const openFirst = view.cameBack > 0
    ? <div className={ROW}><button type="button" {...HOLD} className={ASK_PRIMARY_CLASS} onClick={onOpenFirst}>{COPY.openFirst}</button></div>
    : null;
  const openNext = leftToKeep > 0
    ? <div className={ROW}><button type="button" {...HOLD} className={ASK_PRIMARY_CLASS} onClick={onOpenFirst}>{COPY.openNext}</button></div>
    : null;

  switch (view.phase) {
    case 'offered': {
      const block = offerBlock(view);
      if (block === null) return null;
      const refused = (view.wordsEditable === true && wordsRefusal(view.words) !== null) || seatHeld;
      return card(<>
        <h3 id={nameId} className="text-[13px] font-medium leading-5">{COPY.heading(count)}</h3>
        {/* The words are part of what is sent, so they are shown whole: a long request scrolls, it is never cut. */}
        {view.wordsEditable ? <WordsField label={COPY.wordsForOffer(count)} words={view.words} onWords={onWords} />
          : view.words.trim() ? <p data-group-engine-words="true" title={view.words} className="max-h-16 overflow-y-auto overscroll-contain break-words pb-1 text-secondary">{COPY.words(view.words)}</p> : null}
        <Members members={view.members} goesFirst={view.goesFirst ?? null} listId={`${baseId}-names`} />
        {block === 'approve' ? <>
          <p>{COPY.goesTo(view.recipients ?? '')}</p>
          {COPY.sharing(view.sharePreviews, view.wholePhotos).map(sentence => <p key={sentence}>{sentence}</p>)}
          <p className="numeric">{COPY.upTo(generalImageMoney(view.mostMicros ?? 0), count, ceilingKind(view))}</p>
          {count > 1 ? <div className={ROW}>
            <p>{COPY.firstBeforeRest}</p>
            {view.goesFirst ? <FirstChoice members={view.members} goesFirst={view.goesFirst} onChooseFirst={onChooseFirst} /> : null}
          </div> : null}
        </> : <p>{block === 'connect' ? COPY.connectFirst : block === 'too-many' ? COPY.tooMany : COPY.cannotSend}</p>}
        <div className={ROW}>
          {block === 'approve' ? <button type="button" className={primaryClass(refused)} {...busyRefusal(refused, () => onApprove(view.members.map(member => member.refId)))}>{COPY.approve(count)}</button> : null}
          {block === 'connect' ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onOpenEngine}>{COPY.openEngine}</button> : null}
          <button type="button" className={ASK_CONTROL_CLASS} onClick={onNotNow}>{COPY.notNow}</button>
        </div>
      </>);
    }
    case 'first-sending': {
      const waitingTarget = needsAnswer[0] ?? null;
      return card(<>
        <div className={WAIT}>
          {waitingTarget === null ? <EnergyMark view={energyView('working')} /> : null}
          <p id={nameId} role="status" className={`min-w-0 flex-1${waitingTarget ? ' numeric' : ''}`}>
            {waitingTarget ? COPY.waitingOnFirstAnswer(waitingTarget.ordinal, waitingTarget.name)
              : view.correcting ? COPY.correctingFirst(view.first?.name ?? null) : COPY.workingOnFirst(view.first?.name ?? null)}
          </p>
        </div>
        <div className={ROW}>
          {needsAnswer.map(target => (
            <button key={target.tileId} type="button" data-group-engine-jump={target.ordinal} title={target.name}
              className={ASK_CONTROL_CLASS} onClick={() => jumpToTile(target)}>{COPY.goToPhoto(target.ordinal)}</button>
          ))}
          <button type="button" {...HOLD} className={ASK_CONTROL_CLASS} onClick={() => onStop('person')}>{COPY.stop}</button>
        </div>
      </>);
    }
    case 'first-shown':
      return card(<FirstResult view={view} standIn={standIn} seatHeld={seatHeld} nameId={nameId} onRelease={onRelease} onFirstShown={onFirstShown} onStop={onStop}
        onOpenFirst={onOpenFirst} onWords={onWords} onWrong={onWrong} onCorrect={onCorrect} onButtonLeft={handFocus} />);
    case 'rest-sending': {
      const inFlight = Math.max(0, count - view.cameBack - view.failed - view.notSent);
      const stillWorking = needsAnswer.length === 0 || inFlight > needsAnswer.length;
      return card(<>
        <div className={WAIT}>
          {/* The ring fills by results that came back, the only progress the card can vouch for; paused when every in-flight photo is waiting on your answer. */}
          {stillWorking ? <EnergyMark view={energyView('working', view.cameBack / count)} /> : null}
          <p id={nameId} role="status" className="numeric min-w-0 flex-1">{[
            COPY.backSoFar(view.cameBack, count),
            ...(toCheck > 0 ? [COPY.countToCheck(toCheck)] : []),
            ...(needsAnswer.length > 0 ? [COPY.waitingOnAnswer(needsAnswer.length)] : []),
            ...(spent === null ? [] : [COPY.spentSoFar(spent)]),
          ].join(' ')}</p>
        </div>
        <div className={ROW}>
          {needsAnswer.map(target => (
            <button key={target.tileId} type="button" data-group-engine-jump={target.ordinal} title={target.name}
              className={ASK_CONTROL_CLASS} onClick={() => jumpToTile(target)}>{COPY.goToPhoto(target.ordinal)}</button>
          ))}
          <button type="button" {...HOLD} className={ASK_CONTROL_CLASS} onClick={() => onStop('not-right')}>{COPY.stopRest}</button>
        </div>
      </>);
    }
    case 'done':
      return card(<>
        <p id={nameId} role="status" className="numeric">{[
          COPY.made(leftToKeep, kept, notKept, view.failed),
          ...(toCheck > 0 ? [COPY.countToCheck(toCheck)] : []),
          ...(leftToKeep > 0 && view.failed > 0 ? [COPY.didNotComeBack(view.failed)] : []),
          ...(spent === null ? [] : [COPY.spent(spent)]),
        ].join(' ')}</p>
        {openNext}
      </>);
    case 'stopped':
      return card(<>
        <div className="numeric grid gap-0.5">
          <p id={nameId} role="status">{COPY.stopped(view.stop?.cause ?? 'person', view.stop?.why, view.notSent, view.stoppedWithEngine)}</p>
          {view.cameBack > 0 ? <p>{COPY.cameBack(view.cameBack)}{toCheck > 0 ? ` ${COPY.countToCheck(toCheck)}` : ''}</p> : null}
          {view.failed > 0 && view.stop?.cause !== 'first-failed' && !(view.stop?.cause === 'two-failures' && view.failed === 2)
            ? <p>{COPY.didNotComeBack(view.failed)}</p> : null}
          {spent === null ? null : <p>{COPY.spent(spent)}</p>}
        </div>
        {onOfferAgain && view.notSent > 0
          // The one filled button: it only opens a new offer, whose own Try It asks again with the cost and recipients.
          ? <div className={ROW}>
            <button type="button" className={ASK_PRIMARY_CLASS} onClick={onOfferAgain}>{COPY.release(view.notSent)}</button>
            {view.cameBack > 0 ? <button type="button" {...HOLD} className={ASK_CONTROL_CLASS} onClick={onOpenFirst}>{COPY.openFirst}</button> : null}
          </div>
          : openFirst}
      </>);
  }
}

/** One photo's correction, kept above the grid: a tile that scrolls away unmounts, and the words typed on it must not go with it. */
interface TileCorrection {
  readonly text: string;
  readonly open: boolean;
  /** The draft the last press was about, and how that press ended; null before one and while it is out. */
  readonly about: number;
  readonly ended: AskSetCorrectionOutcome | null;
  /** All the words of a send from the start. One the engine turned down leaves the photo queued, and this sends it again. */
  readonly again: string | null;
}

const NONE: TileCorrection = { text: '', open: false, about: 0, ended: null, again: null };

interface CorrectionHost {
  readonly set: Pick<GroupEngineSetPort, 'correctEnginePhoto' | 'requeueEngineTile' | 'startEngine' | 'view'>;
  readonly engineCost: AskSetEngineCostSummary | null | undefined;
  /**
   * What a group run allows here. 'first': nothing, because its card corrects the first photo and asks about the rest.
   * 'rest': one more round of a result's own task; a photo sent from the start would take the engine from the next ones.
   */
  readonly group: 'first' | 'rest' | null;
}

interface CorrectionContextValue extends CorrectionHost {
  readonly of: (tileId: string) => TileCorrection;
  readonly change: (tileId: string, patch: Partial<TileCorrection>) => void;
  /** The photo a press here has out, until the set has answered that press. */
  readonly out: string | null;
  /** Holds every other press here until `send` has ended: the set takes one reply at a time. */
  readonly run: (tileId: string, send: () => Promise<void>) => void;
}

const CorrectionContext = createContext<CorrectionContextValue | null>(null);

/** Lets every engine result in the set's grid be corrected on its own (`AskSetTileCorrection`). */
export function AskSetTileCorrections({ children, ...host }: CorrectionHost & { readonly children: ReactNode }): ReactElement {
  const [states, setStates] = useState<ReadonlyMap<string, TileCorrection>>(new Map());
  const [out, setOut] = useState(null as string | null);
  const running = useRef(false);
  const change = useCallback((tileId: string, patch: Partial<TileCorrection>) => {
    setStates(current => new Map(current).set(tileId, { ...(current.get(tileId) ?? NONE), ...patch }));
  }, []);
  const run = useCallback((tileId: string, send: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setOut(tileId);
    void send().finally(() => {
      running.current = false;
      setOut(null);
    });
  }, []);
  return <CorrectionContext.Provider value={{ ...host, of: tileId => states.get(tileId) ?? NONE, change, out, run }}>{children}</CorrectionContext.Provider>;
}

/**
 * "Say What's Wrong" on one result in the grid. One press sends that one photo, under the connection and the limit the
 * person confirmed for this set; with either changed, nothing is offered here and the set's own prompt asks again.
 */
export function AskSetTileCorrection({ tile }: { readonly tile: AskSetTileView }): ReactElement | null {
  const host = useContext(CorrectionContext);
  const root = useRef<HTMLDivElement>(null);
  const inside = useRef(false);
  const view = host?.set.view;
  const consentKey = host?.engineCost?.consentKey;
  const confirmed = host && consentKey && view?.engineSpend?.consentKey === consentKey ? consentKey : null;
  const result = tile.engineResult;
  const state = host?.of(tile.id) ?? NONE;
  const free = confirmed !== null && host?.group !== 'first' && !tile.skipped && tile.busyAction === null && !tile.engineQuestion && !tile.engineWholePhotoQuestion;
  const offer = free && tile.engineDraft && tile.afterUrl && (tile.status === 'ready' || tile.status === 'needs-engine')
    ? correctionOffer(result, view?.engineSpend, host?.engineCost) : null;
  const last: GroupEngineCorrectionView['last'] = state.ended !== 'sent' ? state.ended : (result?.draft ?? 0) > state.about ? 'corrected' : 'unchanged';
  const queued = tile.status === 'needs-engine' && !tile.engineDraft && !tile.engineTaskOpen;
  const mode = tile.engineCorrecting ? 'sending'
    : offer ? state.open && last !== 'corrected' ? 'form' : 'button'
      : free && queued && state.again !== null && view?.engineRunning !== true && host?.group === null && host.out === null ? 'again' : null;
  // Send Correction, Send It Again from the Start and Say What's Wrong each stand where another one did.
  const held = useHeldAfterSwap(mode === 'form' ? offer!.send : mode);
  // The pressed button leaves with its block and the browser reports no blur, so the keyboard's place goes to what stands there now.
  useEffect(() => {
    if (!inside.current || mode === null || root.current?.contains(document.activeElement)) return;
    root.current?.querySelector<HTMLElement>('textarea, button, [tabindex]')?.focus();
  }, [mode]);
  if (!host || mode === null) return null;

  const { set, engineCost, change } = host;
  const start = (words: string) => {
    // Only this photo, only under the connection confirmed for this set, and only with the words shown.
    host.run(tile.id, () => set.startEngine(confirmed!, new Set([tile.id]), undefined, words).catch(() => undefined));
  };
  // Only the form's button calls this, and the form refuses it while `waits` or with too little money left.
  const send = (kind: GroupEngineCorrectionView['send']) => {
    const { draft, words: sentWords } = result!;
    if (kind === 'open') {
      change(tile.id, { about: draft, ended: null });
      // A call that broke off may have been charged, so it counts as sent.
      host.run(tile.id, () => set.correctEnginePhoto(tile.id, state.text).catch(() => 'sent' as const).then(ended => { change(tile.id, { ended }); }));
      return;
    }
    const words = askSetCorrectedWords(sentWords, state.text);
    if (!set.requeueEngineTile(tile.id, words)) { change(tile.id, { about: draft, ended: 'not-sent' }); return; }
    change(tile.id, { ...NONE, again: words });
    start(words);
  };
  const waits = host.out !== null || (offer?.send === 'closed' && (view?.engineRunning === true || host.group !== null));
  const left = leftForOnePhoto(view?.engineSpend, engineCost);
  return <div ref={root} className={mode === 'button' ? 'contents' : 'grid min-w-0 basis-full gap-1.5'} data-ask-set-correction={tile.ordinal}
    onFocus={() => { inside.current = true; }}
    onBlur={(event: FocusEvent<HTMLDivElement>) => { if (!event.currentTarget.contains(event.relatedTarget)) inside.current = false; }}>
    {mode === 'sending' ? <p role="status" tabIndex={-1} className="focus-ring rounded">{COPY.correctingPhoto}</p> : null}
    {mode === 'button' ? <>
      <button type="button" className={ASK_CONTROL_CLASS} aria-label={COPY.sayWrongLabel(tile.ordinal, tile.name)}
        onClick={() => { inside.current = true; change(tile.id, last === 'corrected' ? { open: true, text: '', ended: null } : { open: true }); }}>{COPY.sayWrongButton}</button>
      {last === 'corrected' ? <p role="status" className="basis-full">{COPY.correctionEnded('corrected')}</p> : null}
    </> : null}
    {mode === 'form' ? <CorrectionForm offer={offer!} last={last} words={result!.words} text={state.text} standIn={engineCost?.connectionState === 'replay'}
      busy={waits ? COPY.engineBusy : null} held={held} fieldLabel={COPY.sayWrongLabel(tile.ordinal, tile.name)}
      onText={text => { change(tile.id, { text }); }} onSend={send} onCancel={() => { change(tile.id, { open: false, ended: null }); }} /> : null}
    {mode === 'again' ? <>
      <p className="break-words">{COPY.words(state.again!)}</p>
      <p className="numeric">{left === null ? COPY.noMoney : correctionPrice(engineCost?.perPhotoCostMicros ?? null, left, engineCost?.connectionState === 'replay')}</p>
      {left === null ? null : <div className={ROW}><button type="button" className={primaryClass(held)}
        {...busyRefusal(held, () => { inside.current = true; start(state.again!); })}>{COPY.sendAfresh}</button></div>}
    </> : null}
  </div>;
}
