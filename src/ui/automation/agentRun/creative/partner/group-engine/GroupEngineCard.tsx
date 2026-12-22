import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import type { GroupEngineCardView, GroupEngineMemberView, GroupEngineQuestionMemberView } from '@/lib/automation/project/groupEngine';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { energyView } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { GROUP_ENGINE_COPY as COPY, type GroupEngineCeilingKind } from './groupEngineCopy';

export interface GroupEngineCardProps {
  readonly view: GroupEngineCardView;
  /** Called with the photos the card drew, so the approval covers exactly what the person saw. */
  readonly onApprove: (drawn: readonly string[]) => void;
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
/**
 * No frame of its own: the strip it is seated in (the set review's engine line) already draws the fill, the rule under
 * it and the inset, and a second set showed as a doubled margin and two rules. Full width, so its sentences wrap.
 */
const CARD = 'grid w-full min-w-0 gap-1.5 text-[12px] leading-4 text-primary';
const ROW = 'flex flex-wrap items-center gap-2';
const THUMB = 'mo-reveal h-10 w-10 shrink-0 rounded bg-input';
/** The sentence of a wait, behind the mark that turns while the image engine works. */
const WAIT = 'flex items-center gap-2';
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
 * Enter on Try It and the run would stop), so the card drops repeated Enter presses; a fresh press always counts.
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
    onKeyDownCapture: (event: KeyboardEvent<HTMLDivElement>) => { if (event.repeat && event.key === 'Enter') event.preventDefault(); },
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

function Members({ members, listId }: { readonly members: readonly GroupEngineMemberView[]; readonly listId: string }) {
  const [open, setOpen] = useState(false);
  const hidden = members.length - Math.min(members.length, THUMBNAILS);
  return <>
    <div className={ROW}>
      {members.slice(0, THUMBNAILS).map((member, index) => member.thumbUrl
        ? <img key={`${member.refId}-${index.toString()}`} src={member.thumbUrl} alt={member.name} title={member.name} decoding="async" className={`${THUMB} object-cover`} style={stagger(index)} />
        : <span key={`${member.refId}-${index.toString()}`} role="img" aria-label={member.name} title={member.name} className={`${THUMB} border border-border`} style={stagger(index)} />)}
      {hidden > 0 ? <span className="numeric text-secondary">{COPY.more(hidden)}</span> : null}
      <button type="button" className={`${ASK_CONTROL_CLASS} ml-auto`} aria-expanded={open} aria-controls={open ? listId : undefined}
        onClick={() => setOpen(value => !value)}><span className={RESERVE} data-reserve={COPY.showNames}>{open ? COPY.hideNames : COPY.showNames}</span></button>
    </div>
    {open ? <ul id={listId} data-group-engine-names="true" className="mo-reveal max-h-32 overflow-y-auto overscroll-contain break-words pb-1 text-[12px] leading-4 text-secondary">
      {members.map((member, index) => <li key={`${member.refId}-${index.toString()}`}>{member.name}</li>)}
    </ul> : null}
  </>;
}

/**
 * The first result and the choice about the rest. "Send the Other N" is drawn only once the picture has loaded and
 * the driver has taken that report (`first.shown`); a picture that is missing or fails to load says so, and the card
 * then offers only to show it again or to stop. The picture's box is there before its pixels are, so the card does
 * not jump when they load.
 */
function FirstResult({ view, seatHeld, nameId, onRelease, onFirstShown, onStop, onOpenFirst, onButtonLeft }: {
  readonly view: GroupEngineCardView;
  /** The card has just put another control where the last phase's was. */
  readonly seatHeld: boolean;
  readonly nameId: string;
  /** Try Showing It Again leaves once pressed; the card then keeps the keyboard's place. */
  readonly onButtonLeft: () => void;
} & Pick<GroupEngineCardProps, 'onRelease' | 'onFirstShown' | 'onStop' | 'onOpenFirst'>): ReactElement {
  const first = view.first;
  const url = first?.resultUrl ?? null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const failed = url !== null && failedUrl === url;
  const shown = url !== null && !failed && first?.shown === true;
  const name = first?.name ?? null;
  // Send the Other N arrives where Stop or Try Showing It Again was: a press aimed at either must not send.
  const releaseHeld = useHeldAfterSwap(shown && view.notSent > 0 ? 'release' : failed ? 'show-again' : 'stop') || seatHeld;
  const sentence = url === null ? COPY.firstNotReady(name) : failed ? COPY.firstNotShown(name) : shown ? COPY.firstShown(name) : COPY.firstLoading(name);
  // Only on `failed`: when Send the Other N leaves because the picture changed, focus is not moved to a stop.
  useEffect(onButtonLeft, [onButtonLeft, failed]);
  return <>
    {url !== null && !failed
      ? <img key={`${url}-${attempt.toString()}`} src={url} alt={first?.name ?? ''} decoding="async" className="mo-reveal aspect-square w-60 max-w-full rounded bg-input object-contain"
        onLoad={() => { onFirstShown(url); }} onError={() => { setFailedUrl(url); }} />
      : null}
    <div className={`${ROW} justify-between`}>
      <p id={nameId} role={shown ? undefined : 'status'}>{sentence}</p>
      {shown ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onOpenFirst}>{COPY.openFullSize}</button> : null}
    </div>
    {view.notSent > 0 ? <p>{COPY.othersNotSent(view.notSent)}</p> : null}
    <div className={ROW}>
      {shown && view.notSent > 0 ? <button type="button" className={ASK_PRIMARY_CLASS} {...busyRefusal(releaseHeld, onRelease)}>{COPY.release(view.notSent)}</button> : null}
      {failed ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { setFailedUrl(null); setAttempt(value => value + 1); }}>{COPY.showAgain}</button> : null}
      <button type="button" {...HOLD} className={ASK_CONTROL_CLASS} onClick={() => onStop('not-right')}>{COPY.stopHere}</button>
    </div>
  </>;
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
export function GroupEngineCard({ view, onApprove, onRelease, onFirstShown, onStop, onNotNow, onOpenFirst, onOfferAgain, onOpenEngine, onJumpToTile, hideSpent = false, standIn = false }: GroupEngineCardProps): ReactElement | null {
  const baseId = useId();
  const nameId = `${baseId}-name`;
  const count = view.members.length;
  const spent = hideSpent || view.spentMicros === null ? null : generalImageMoney(view.spentMicros);
  const needsAnswer = view.needsAnswer ?? [];
  const needsAnswerKey = needsAnswer.map(target => target.tileId).join(',');
  const focus = useHeldFocus();
  const handFocus = focus.hand;
  useEffect(handFocus, [handFocus, view.phase, needsAnswerKey]);
  // The first button of each phase takes the seat of the last phase's: a press aimed at Stop must not send, and the
  // second click of a double click must not send what the first only offered, or stop what it just sent.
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
      return card(<>
        <h3 id={nameId} className="text-[13px] font-medium leading-5">{COPY.heading(count)}</h3>
        {/* The words are part of what is sent, so they are shown whole: a long request scrolls, it is never cut. */}
        {view.words.trim() ? <p data-group-engine-words="true" title={view.words} className="max-h-16 overflow-y-auto overscroll-contain break-words pb-1 text-secondary">{COPY.words(view.words)}</p> : null}
        <Members members={view.members} listId={`${baseId}-names`} />
        {block === 'approve' ? <>
          <p>{COPY.goesTo(view.recipients ?? '')}</p>
          {COPY.sharing(view.sharePreviews, view.wholePhotos).map(sentence => <p key={sentence}>{sentence}</p>)}
          <p className="numeric">{COPY.upTo(generalImageMoney(view.mostMicros ?? 0), count, ceilingKind(view))}</p>
          {count > 1 ? <p>{COPY.firstBeforeRest}</p> : null}
        </> : <p>{block === 'connect' ? COPY.connectFirst : block === 'too-many' ? COPY.tooMany : COPY.cannotSend}</p>}
        <div className={ROW}>
          {block === 'approve' ? <button type="button" className={ASK_PRIMARY_CLASS} {...busyRefusal(seatHeld, () => onApprove(view.members.map(member => member.refId)))}>{COPY.approve(count)}</button> : null}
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
            {waitingTarget ? COPY.waitingOnFirstAnswer(waitingTarget.ordinal, waitingTarget.name) : COPY.workingOnFirst(view.first?.name ?? null)}
          </p>
        </div>
        <div className={ROW}>
          {needsAnswer.map(target => (
            <button key={target.tileId} type="button" data-group-engine-jump={target.ordinal} title={target.name}
              className={ASK_CONTROL_CLASS} onClick={() => jumpToTile(target)}>{COPY.goToPhoto(target.ordinal)}</button>
          ))}
          <button type="button" {...HOLD} className={ASK_CONTROL_CLASS} {...busyRefusal(seatHeld, () => onStop('person'))}>{COPY.stop}</button>
        </div>
      </>);
    }
    case 'first-shown':
      return card(<FirstResult view={view} seatHeld={seatHeld} nameId={nameId} onRelease={onRelease} onFirstShown={onFirstShown} onStop={onStop} onOpenFirst={onOpenFirst} onButtonLeft={handFocus} />);
    case 'rest-sending': {
      const inFlight = Math.max(0, count - view.cameBack - view.failed - view.notSent);
      const stillWorking = needsAnswer.length === 0 || inFlight > needsAnswer.length;
      return card(<>
        <div className={WAIT}>
          {/* The ring fills by results that came back, the only progress the card can vouch for; paused when every in-flight photo is waiting on your answer. */}
          {stillWorking ? <EnergyMark view={energyView('working', view.cameBack / count)} /> : null}
          <p id={nameId} role="status" className="numeric min-w-0 flex-1">{[
            COPY.backSoFar(view.cameBack, count),
            ...(needsAnswer.length > 0 ? [COPY.waitingOnAnswer(needsAnswer.length)] : []),
            ...(spent === null ? [] : [COPY.spentSoFar(spent)]),
          ].join(' ')}</p>
        </div>
        <div className={ROW}>
          {needsAnswer.map(target => (
            <button key={target.tileId} type="button" data-group-engine-jump={target.ordinal} title={target.name}
              className={ASK_CONTROL_CLASS} onClick={() => jumpToTile(target)}>{COPY.goToPhoto(target.ordinal)}</button>
          ))}
          <button type="button" {...HOLD} className={ASK_CONTROL_CLASS} {...busyRefusal(seatHeld, () => onStop('not-right'))}>{COPY.stopRest}</button>
        </div>
      </>);
    }
    case 'done':
      return card(<>
        <p id={nameId} role="status" className="numeric">{[
          COPY.made(leftToKeep, kept, notKept, view.failed),
          ...(leftToKeep > 0 && view.failed > 0 ? [COPY.didNotComeBack(view.failed)] : []),
          ...(spent === null ? [] : [COPY.spent(spent)]),
        ].join(' ')}</p>
        {openNext}
      </>);
    case 'stopped':
      return card(<>
        <div className="numeric grid gap-0.5">
          <p id={nameId} role="status">{COPY.stopped(view.stop?.cause ?? 'person', view.stop?.why, view.notSent, view.stoppedWithEngine)}</p>
          {view.cameBack > 0 ? <p>{COPY.cameBack(view.cameBack)}</p> : null}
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
