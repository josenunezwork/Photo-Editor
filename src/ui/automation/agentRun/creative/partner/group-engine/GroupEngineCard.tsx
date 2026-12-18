import { useId, useState, type ReactElement, type ReactNode } from 'react';
import type { GroupEngineCardView, GroupEngineMemberView } from '@/lib/automation/project/groupEngine';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GROUP_ENGINE_COPY as COPY } from './groupEngineCopy';

export interface GroupEngineCardProps {
  readonly view: GroupEngineCardView;
  /** Called with the photos the card drew, so the approval covers exactly what the person saw. */
  readonly onApprove: (drawn: readonly string[]) => void;
  readonly onRelease: () => void;
  /** The first result's picture loaded on screen; the driver lets the rest go only after this. */
  readonly onFirstShown: (url: string) => void;
  /** Stop is 'person'; Stop Here and Stop the Rest are 'not-right'. */
  readonly onStop: (cause: 'person' | 'not-right') => void;
  readonly onNotNow: () => void;
  readonly onOpenFirst: () => void;
  readonly onOpenEngine: () => void;
}

const THUMBNAILS = 6;
const CARD = 'grid shrink-0 gap-1.5 border-b border-border bg-panel-raised px-3 py-2 text-[12px] leading-4 text-primary';
const ROW = 'flex flex-wrap items-center gap-2';
const THUMB = 'h-10 w-10 shrink-0 rounded bg-input';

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

function Members({ members, listId }: { readonly members: readonly GroupEngineMemberView[]; readonly listId: string }) {
  const [open, setOpen] = useState(false);
  const hidden = members.length - Math.min(members.length, THUMBNAILS);
  return <>
    <div className={ROW}>
      {members.slice(0, THUMBNAILS).map((member, index) => member.thumbUrl
        ? <img key={`${member.refId}-${index.toString()}`} src={member.thumbUrl} alt={member.name} title={member.name} decoding="async" className={`${THUMB} object-cover`} />
        : <span key={`${member.refId}-${index.toString()}`} role="img" aria-label={member.name} title={member.name} className={`${THUMB} border border-border`} />)}
      {hidden > 0 ? <span className="numeric text-secondary">{COPY.more(hidden)}</span> : null}
      <button type="button" className={`${ASK_CONTROL_CLASS} ml-auto`} aria-expanded={open} aria-controls={open ? listId : undefined}
        onClick={() => setOpen(value => !value)}>{open ? COPY.hideNames : COPY.showNames}</button>
    </div>
    {open ? <ul id={listId} data-group-engine-names="true" className="max-h-32 overflow-y-auto overscroll-contain break-words text-[12px] leading-4 text-secondary">
      {members.map((member, index) => <li key={`${member.refId}-${index.toString()}`}>{member.name}</li>)}
    </ul> : null}
  </>;
}

/**
 * The first result and the choice about the rest. "Send the Other N" is drawn only once the picture has loaded and
 * the driver has taken that report (`first.shown`); a picture that is missing or fails to load says so, and the card
 * then offers only to show it again or to stop.
 */
function FirstResult({ view, nameId, onRelease, onFirstShown, onStop, onOpenFirst }: {
  readonly view: GroupEngineCardView;
  readonly nameId: string;
} & Pick<GroupEngineCardProps, 'onRelease' | 'onFirstShown' | 'onStop' | 'onOpenFirst'>): ReactElement {
  const first = view.first;
  const url = first?.resultUrl ?? null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const failed = url !== null && failedUrl === url;
  const shown = url !== null && !failed && first?.shown === true;
  const name = first?.name ?? null;
  const sentence = url === null ? COPY.firstNotReady(name) : failed ? COPY.firstNotShown(name) : shown ? COPY.firstShown(name) : COPY.firstLoading(name);
  return <>
    {url !== null && !failed
      ? <img key={`${url}-${attempt.toString()}`} src={url} alt={first?.name ?? ''} decoding="async" className="w-60 max-w-full rounded bg-input"
        onLoad={() => { onFirstShown(url); }} onError={() => { setFailedUrl(url); }} />
      : null}
    <div className={`${ROW} justify-between`}>
      <p id={nameId} role={shown ? undefined : 'status'}>{sentence}</p>
      {shown ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onOpenFirst}>{COPY.openFullSize}</button> : null}
    </div>
    {view.notSent > 0 ? <p>{COPY.othersNotSent(view.notSent)}</p> : null}
    <div className={ROW}>
      {shown && view.notSent > 0 ? <button type="button" className={ASK_PRIMARY_CLASS} onClick={onRelease}>{COPY.release(view.notSent)}</button> : null}
      {failed ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { setFailedUrl(null); setAttempt(value => value + 1); }}>{COPY.showAgain}</button> : null}
      <button type="button" className={ASK_CONTROL_CLASS} onClick={() => onStop('not-right')}>{COPY.stopHere}</button>
    </div>
  </>;
}

/**
 * The approval for sending a group of photos to the image engine, and what happened after. Props in, callbacks out:
 * it sends nothing and decides nothing. The button that sends the rest exists only in `first-shown`, and there only
 * once the first result's picture has loaded, so nothing on the card can release them before the person saw it.
 */
export function GroupEngineCard({ view, onApprove, onRelease, onFirstShown, onStop, onNotNow, onOpenFirst, onOpenEngine }: GroupEngineCardProps): ReactElement | null {
  const baseId = useId();
  const nameId = `${baseId}-name`;
  const count = view.members.length;
  const spent = view.spentMicros === null ? null : generalImageMoney(view.spentMicros);
  const card = (children: ReactNode) => <div role="group" aria-labelledby={nameId} data-group-engine-card={view.phase} className={CARD}>{children}</div>;
  const openFirst = view.cameBack > 0
    ? <div className={ROW}><button type="button" className={ASK_PRIMARY_CLASS} onClick={onOpenFirst}>{COPY.openFirst}</button></div>
    : null;

  switch (view.phase) {
    case 'offered': {
      const block = offerBlock(view);
      if (block === null) return null;
      return card(<>
        <h3 id={nameId} className="text-[13px] font-medium leading-5">{COPY.heading(count)}</h3>
        {/* The words are part of what is sent, so they are shown whole: a long request scrolls, it is never cut. */}
        {view.words.trim() ? <p data-group-engine-words="true" title={view.words} className="max-h-16 overflow-y-auto overscroll-contain break-words text-secondary">{COPY.words(view.words)}</p> : null}
        <Members members={view.members} listId={`${baseId}-names`} />
        {block === 'approve' ? <>
          <p>{COPY.goesTo(view.recipients ?? '')}</p>
          {COPY.sharing(view.sharePreviews, view.wholePhotos).map(sentence => <p key={sentence}>{sentence}</p>)}
          <p>{COPY.upTo(generalImageMoney(view.mostMicros ?? 0), count)}</p>
          {count > 1 ? <p>{COPY.firstBeforeRest}</p> : null}
        </> : <p>{block === 'connect' ? COPY.connectFirst : block === 'too-many' ? COPY.tooMany : COPY.cannotSend}</p>}
        <div className={ROW}>
          {block === 'approve' ? <button type="button" className={ASK_PRIMARY_CLASS} onClick={() => onApprove(view.members.map(member => member.refId))}>{COPY.approve(count)}</button> : null}
          {block === 'connect' ? <button type="button" className={ASK_CONTROL_CLASS} onClick={onOpenEngine}>{COPY.openEngine}</button> : null}
          <button type="button" className={ASK_CONTROL_CLASS} onClick={onNotNow}>{COPY.notNow}</button>
        </div>
      </>);
    }
    case 'first-sending':
      return card(<>
        <p id={nameId} role="status">{COPY.workingOnFirst(view.first?.name ?? null)}</p>
        <div className={ROW}><button type="button" className={ASK_CONTROL_CLASS} onClick={() => onStop('person')}>{COPY.stop}</button></div>
      </>);
    case 'first-shown':
      return card(<FirstResult view={view} nameId={nameId} onRelease={onRelease} onFirstShown={onFirstShown} onStop={onStop} onOpenFirst={onOpenFirst} />);
    case 'rest-sending':
      return card(<>
        <p id={nameId} role="status">{[COPY.backSoFar(view.cameBack, count), ...(spent === null ? [] : [COPY.spentSoFar(spent)])].join(' ')}</p>
        <div className={ROW}><button type="button" className={ASK_CONTROL_CLASS} onClick={() => onStop('not-right')}>{COPY.stopRest}</button></div>
      </>);
    case 'done':
      return card(<>
        <p id={nameId} role="status">{[
          COPY.made(view.cameBack),
          ...(view.failed > 0 ? [COPY.didNotComeBack(view.failed)] : []),
          ...(spent === null ? [] : [COPY.spent(spent)]),
        ].join(' ')}</p>
        {openFirst}
      </>);
    case 'stopped':
      return card(<>
        <p id={nameId} role="status">{COPY.stopped(view.stop?.cause ?? 'person', view.stop?.why, view.notSent)}</p>
        {view.cameBack > 0 ? <p>{COPY.cameBack(view.cameBack)}</p> : null}
        {spent === null ? null : <p>{COPY.spent(spent)}</p>}
        {openFirst}
      </>);
  }
}
