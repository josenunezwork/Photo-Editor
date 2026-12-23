import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

import { clearProjectAskFixNote, projectAskFixHeadKey, rememberProjectAskFixNote } from '@/lib/library/projectAskFixNote';
import { StoredReasonDetails } from '@/ui/automation/jobs/StoredReasonText';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { ASK_BARE_TICK_PATH } from '@/ui/primitives/askSpark';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { projectMethodResultRows, type ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { canPointCutoutFix, groupNeedCheckRows, needCheckDeliveryChoices, needCheckPlainBackground } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { OriginalThumbnail } from '@/ui/projects/project-methods-lazy/ProjectMethodNeedCheckGroups';
import { ProjectMethodRunningDetails, runningHoldReasons, type ProjectMethodRunningReason } from '@/ui/projects/project-methods-lazy/ProjectMethodRunningView';
import { holdFailureReason } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { projectMethodReviewItemUnfinished } from '@/ui/projects/projectMethodReviewModel';
import { normalizeHoldReason } from '@/lib/automation/project/context/contextTypes';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { SettleIn } from '@/ui/projects/SettleIn';
import { RgbaView } from '@/ui/projects/project-methods-lazy/RgbaView';
import { GHOST, ICON_GHOST, SECONDARY_LIFTED, TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { AskMark } from '@/ui/primitives/AskMark';
import { CATALOGUE_BAND_COPY } from './catalogueBandCopy';
import { CATALOGUE_CHECK_KEYS, CATALOGUE_CHECK_SHIFT_KEYS, catalogueCheckKeyAction, type CatalogueCheckGroupAction, type CatalogueCheckKeyAction } from './catalogueCheckKeys';
import { CATALOGUE_CHECK_STRIP_COPY as COPY, catalogueCheckAdvice } from './catalogueCheckStripCopy';
import { useCatalogueCheckDraft } from './useCatalogueCheckDraft';
import { NEED_YOU_COPY, NEED_YOU_REASON_COPY, type NeedYouReasonKind } from './needYouCopy';
import { NeedYouRow, type NeedYouRowProps } from './NeedYouRow';
import { resolveNeedYouReason, type NeedYouGroup } from './needYouGroups';
import { ObjectModelNeedLine } from '@/ui/projects/away/ObjectModelNeedLine';
import { ObjectModelRunLine } from '@/ui/projects/away/ObjectModelRunLine';
import { useObjectModelNeed } from '@/ui/projects/away/objectModelNeed';
import { pageChoiceOrdinals, resolveGroupOnPage, type PageChoice } from '@/ui/projects/remember/catalogueResolveGroup';
import { NeedYouChoices } from '@/ui/projects/remember/NeedYouChoices';
import { NEED_YOU_CHOICES_COPY } from '@/ui/projects/remember/needYouChoicesCopy';
import { recordPersonChoices, type PersonChoiceRow } from '@/ui/projects/remember/recordChoice';
import type { AskAgainOutcome } from '@/ui/projects/remember/rememberCopy';
import { GroupEngineBoardLine } from '@/ui/projects/group-engine/GroupEngineBoardLine';
import { useLastGroupSend } from '@/ui/projects/group-engine/useLastGroupSend';
import { catalogueCheckGroupMembers, useCatalogueCheckQueue, type CatalogueCheckDecision } from './useCatalogueCheckQueue';
import { deliveryUndone } from './deliveryStep';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

const engineConnected = () => __AGENTIC_PROVIDERS__ && generalImageConnection.get().phase === 'connected';
/** How long "All checked" stays for an Undo before the strip goes. */
const END_STATE_MS = 10_000;
const KBD = 'inline-flex h-5 min-w-5 items-center justify-center rounded bg-control-fill px-1 font-sans text-[11px] font-medium text-primary';
/** Tall enough to judge a product photo, short enough that the grid's first row stays on a 720 px screen. */
const PICTURE = 'h-[clamp(150px,25vh,250px)] w-[clamp(150px,25vh,250px)] shrink-0';
const keyLabel = (action: Exclude<CatalogueCheckKeyAction, CatalogueCheckGroupAction>) => CATALOGUE_CHECK_KEYS[action][0]!.toUpperCase();
/** The group line's buttons: quieter and smaller than the three decisions, so the line adds no height to the strip. */
const GROUP_ACTION = 'btn btn-ghost focus-ring mo-press inline-flex min-h-6 min-w-0 items-center gap-1.5 rounded px-1 text-left text-[11px] font-medium leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11';

const reducedMotion = () => {
  try { return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};
/** One short, direct-action motion on an element: nothing under reduced motion or where animations are missing. */
export function playCheckMotion(element: Element | null, keyframes: Keyframe[], duration: number): boolean {
  if (!element || typeof element.animate !== 'function' || reducedMotion()) return false;
  element.animate(keyframes, { duration, easing: MOTION_EASE.out });
  return true;
}
/** How the next photo arrives: Use the original slides in from the right (the last one went left), Leave out lifts up, anything else fades. */
export type CardArrival = 'pass' | 'fix' | 'fade';
export const CARD_ARRIVAL_KEYFRAMES: Record<CardArrival, Keyframe[]> = {
  pass: [{ opacity: 0.15, transform: 'translateX(24px)' }, { opacity: 1, transform: 'translateX(0)' }],
  fix: [{ opacity: 0.15, transform: 'translateY(6px)' }, { opacity: 1, transform: 'translateY(0)' }],
  fade: [{ opacity: 0 }, { opacity: 1 }],
};
/** Where the photo that is leaving goes, so it is on screen while the next one arrives. */
const CARD_DEPARTURE_KEYFRAMES: Record<'pass' | 'fix', Keyframe[]> = {
  pass: [{ opacity: 1, transform: 'translateX(0)' }, { opacity: 0, transform: 'translateX(-24px)' }],
  fix: [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(-6px)' }],
};
/**
 * A still copy of the pictures (no label pills), laid over their place inside `host`, which clips both copies,, that leaves while the new card arrives under it, then
 * removes itself. The copy is decoration (aria-hidden, inert); nothing is made where animations are missing or off.
 */
export function playCardDeparture(card: HTMLElement | null, host: HTMLElement | null, kind: 'pass' | 'fix'): boolean {
  if (!card || !host || typeof card.animate !== 'function' || reducedMotion()) return false;
  const at = card.getBoundingClientRect();
  const ghost = card.cloneNode(true) as HTMLElement;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.setAttribute('inert', '');
  ghost.setAttribute('data-catalogue-check-ghost', 'true');
  ghost.removeAttribute('data-catalogue-check-photo');
  for (const marked of ghost.querySelectorAll('[data-catalogue-check-photo], [data-catalogue-check-action], [data-catalogue-check-message], [data-catalogue-check-group-action]')) {
    for (const name of marked.getAttributeNames()) if (name.startsWith('data-catalogue-check')) marked.removeAttribute(name);
  }
  // Only the picture moves: the label pills stay with the card that is arriving.
  for (const pill of ghost.querySelectorAll('span[aria-hidden="true"].pointer-events-none')) pill.remove();
  Object.assign(ghost.style, { position: 'absolute', left: '0px', top: '0px', width: `${String(at.width)}px`, height: `${String(at.height)}px`, pointerEvents: 'none' });
  host.append(ghost);
  const remove = () => { ghost.remove(); };
  const run = ghost.animate(CARD_DEPARTURE_KEYFRAMES[kind], { duration: MOTION_MS.swap, easing: MOTION_EASE.in, fill: 'forwards' });
  run?.addEventListener?.('finish', remove);
  run?.addEventListener?.('cancel', remove);
  window.setTimeout(remove, 600);
  return true;
}
const STAMP_KEYFRAMES: Keyframe[] = [{ transform: 'scale(0.6)', opacity: 0.4 }, { transform: 'scale(1.25)', opacity: 1, offset: 0.6 }, { transform: 'scale(1)', opacity: 1 }];
/** Up to this many photos the pager is one dot each; beyond it a thin bar. */
export const PAGER_MAX_DOTS = 12;

const GLYPH_PROPS = { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className: 'size-4 shrink-0' } as const;
/** A check drawn in one stroke on the 16-unit grid; `data-stamp` marks what plays on press. */
export const CheckGlyph = () => <svg {...GLYPH_PROPS} data-catalogue-check-glyph="original"><path d={ASK_BARE_TICK_PATH} /></svg>;
/** A flag on a pole: the photo is set aside. */
export const FlagGlyph = () => <svg {...GLYPH_PROPS} data-catalogue-check-glyph="left-out"><path d="M4 14V2.5" /><path d="M4 3h8l-2 2.75L12 8.5H4" /></svg>;

/** "n of N" as a pager: a dot per photo with the current one a pill, or a mini bar past twelve photos. Decoration only. */
export function CheckPager({ index, total }: { readonly index: number; readonly total: number }) {
  if (total < 2) return null;
  if (total > PAGER_MAX_DOTS) {
    return <span aria-hidden="true" className="relative h-1 w-20 shrink-0 overflow-hidden rounded-full text-secondary" data-catalogue-check-pager="bar">
      <span className="absolute inset-0 bg-current opacity-30" />
      <ProgressFill percent={((index + 1) / total) * 100} />
    </span>;
  }
  return <span aria-hidden="true" className="flex shrink-0 items-center gap-1" data-catalogue-check-pager="dots">
    {Array.from({ length: total }, (_, at) => <span key={at} data-current={at === index ? 'true' : undefined} className={`h-1.5 rounded-full ${at === index ? 'bg-[var(--accent-hover)]' : 'bg-current opacity-30 text-secondary'}`}
      style={{ width: at === index ? 14 : 6, transition: 'background-color var(--motion-base) var(--ease-out)' }} />)}
  </span>;
}

/** The line under the photos. With `press` it is about that press and shows only while it is still true of it. */
interface PressMessage {
  readonly text: string;
  readonly alert?: true;
  readonly press?: readonly CatalogueCheckDecision[];
  /** The line says the press was taken back; without it, that it was made. */
  readonly taken?: boolean;
}
/** Cmd+Z and Shift+Cmd+Z on the page can take a press back or make it again after its line was written. */
const trueNow = (message: PressMessage | null): PressMessage | null =>
  message?.press && deliveryUndone(message.press) !== Boolean(message.taken) ? null : message;

export type CatalogueCheckCloseReason = 'settled' | 'closed' | 'nothing-here';

export interface CatalogueCheckStripProps {
  readonly project: LibraryProject;
  readonly jobId: string;
  /** The photo to start on, when the strip reopens after Ask or a remount. */
  readonly initialRefId?: string | null;
  /** The strip tells the page which photo it shows, so the page can reopen it there. */
  readonly onPosition: (refId: string | null) => void;
  /**
   * `settled`: the last open check was decided here, so the strip closes itself. `closed`: the person closed it.
   * `nothing-here`: it opened and found no open check (they were decided in Review, or the run is live again), so
   * the page should show the full Review, which lists those decisions with their Undo.
   */
  readonly onClose: (reason: CatalogueCheckCloseReason) => void;
  readonly onOpenFullReview: () => void;
  /** Opens Ask on one photo; false when Ask could not open. Absent where this build has no Ask. */
  readonly onOpenInAsk?: (documentRefId: string) => boolean;
}

/**
 * Photos needing a check, settled on the project page: one photo at a time, why it was flagged, and one key per
 * decision. The decisions are Review's own (see `useCatalogueCheckQueue`); this is only a faster place to make them.
 */
export function CatalogueCheckStrip({ project, jobId, initialRefId, onPosition, onClose, onOpenFullReview, onOpenInAsk }: CatalogueCheckStripProps) {
  const queue = useCatalogueCheckQueue(project, jobId);
  const connected = useSyncExternalStore(generalImageConnection.subscribe, engineConnected);
  const { entries } = queue;
  const host = useRef<HTMLElement>(null);
  const [currentRefId, setCurrentRefId] = useState<string | null>(initialRefId ?? null);
  const [lastMessage, setMessage] = useState<PressMessage | null>(null);
  const message = trueNow(lastMessage);
  // Decisions made in this visit, one entry per press (a group press holds many), newest last. U takes back the last
  // that still stands; one taken back stays listed, because Shift+Cmd+Z on the page can make it again.
  const made = useRef<(readonly CatalogueCheckDecision[])[]>([]);
  const lastStanding = useCallback(() => [...made.current].reverse().find(press => !deliveryUndone(press)), []);
  const found = entries?.findIndex(entry => entry.row.documentRefId === currentRefId) ?? -1;
  // A decided photo leaves the list; the strip then shows whichever photo took its place.
  const lastIndex = useRef(0);
  const index = entries?.length ? (found >= 0 ? found : Math.min(lastIndex.current, entries.length - 1)) : -1;
  const entry = index >= 0 ? entries![index]! : null;
  const total = entries?.length ?? 0;
  useEffect(() => { if (index >= 0) lastIndex.current = index; }, [index]);
  const shownRefId = entry?.row.documentRefId ?? null;
  // How the next photo should arrive; set by the decision that is about to change it, read once when it does.
  const arrival = useRef<CardArrival>('fade');
  const card = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const seenRefId = useRef<string | null>(null);
  useLayoutEffect(() => {
    const first = seenRefId.current === null;
    const changed = seenRefId.current !== shownRefId;
    seenRefId.current = shownRefId;
    const kind = arrival.current;
    arrival.current = 'fade';
    if (first || !changed || !shownRefId) return;
    playCheckMotion(card.current, CARD_ARRIVAL_KEYFRAMES[kind], kind === 'fade' ? 140 : 220);
  }, [shownRefId]);
  const stamp = (target: Element | null) => { playCheckMotion(target?.querySelector('svg') ?? null, STAMP_KEYFRAMES, 200); };
  useEffect(() => { if (shownRefId) onPosition(shownRefId); }, [onPosition, shownRefId]);

  // Focus lands in the strip when it opens, so its keys work at once.
  useLayoutEffect(() => { host.current?.focus({ preventScroll: true }); }, []);
  const settled = entries !== null && entries.length === 0;
  const live = queue.live;
  const shown = useRef(false);
  if (entry) shown.current = true;
  // The last open check decided here: the strip stays on "All checked" so its Undo is still one key away, and goes
  // by itself after a few seconds (not while the pointer is over it). A strip that settled with no decision made here
  // has nothing to undo and closes at once.
  const [ended, setEnded] = useState(false);
  const [pointerInside, setPointerInside] = useState(false);
  useEffect(() => {
    if (!settled && !live) { setEnded(false); return; }
    if (!live && shown.current && (lastStanding() || ended)) { setEnded(true); return; }
    onClose(shown.current && !live ? 'settled' : 'nothing-here');
  }, [ended, lastStanding, live, onClose, settled]);
  // The button that made the last decision has just left the page; the keys need somewhere to land.
  useEffect(() => { if (ended) host.current?.focus({ preventScroll: true }); }, [ended]);
  useEffect(() => {
    if (!ended || pointerInside) return;
    const timer = window.setTimeout(() => onClose('settled'), END_STATE_MS);
    return () => window.clearTimeout(timer);
  }, [ended, message, onClose, pointerInside]);

  const title = useCallback((refId: string) => project.documents.find(ref => ref.id === refId)?.title ?? refId, [project.documents]);
  const move = (step: 1 | -1) => {
    if (!entries?.length || index < 0) return;
    const next = entries[(index + step + entries.length) % entries.length]!;
    setCurrentRefId(next.row.documentRefId);
    setMessage(null);
  };
  /** After a photo leaves the list the next one slides into its place, so the position is kept, not the photo. */
  const stayInPlace = () => { lastIndex.current = index; setCurrentRefId(null); };
  const decide = (kind: 'original' | 'left-out') => {
    if (!entry) return;
    if (!entry.decidable) { setMessage({ text: COPY.cannotDecide, alert: true }); return; }
    const decision = queue.decide(entry, kind);
    if (!decision) { setMessage({ text: COPY.notSaved, alert: true }); return; }
    made.current.push([decision]);
    arrival.current = kind === 'original' ? 'pass' : 'fix';
    playCardDeparture(card.current, frame.current, kind === 'original' ? 'pass' : 'fix');
    setMessage({ text: COPY.decided(title(entry.row.documentRefId), kind), press: [decision] });
    stayInPlace();
  };
  const groupMembers = entry && entries ? catalogueCheckGroupMembers(entries, entry).decidable.length : 0;
  /** The same decision for every open photo held for this reason; then on to the next reason's first photo. */
  const decideGroup = (kind: 'original' | 'left-out') => {
    if (!entry || !entries || groupMembers < 2) return;
    const key = entry.group.groupKey;
    const next = [...entries.slice(index + 1), ...entries.slice(0, index)].find(item => item.group.groupKey !== key);
    const result = queue.decideGroup(entry, kind);
    if (!result.ok) { setMessage({ text: COPY.notSaved, alert: true }); return; }
    made.current.push(result.decisions);
    arrival.current = kind === 'original' ? 'pass' : 'fix';
    playCardDeparture(card.current, frame.current, kind === 'original' ? 'pass' : 'fix');
    setMessage({ text: COPY.groupDecided(result.decisions.length, kind, result.skipped), press: result.decisions });
    if (next) setCurrentRefId(next.row.documentRefId);
    else stayInPlace();
  };
  const undo = () => {
    const decisions = lastStanding();
    if (!decisions?.length) return;
    const taken = queue.undo(decisions);
    // Still standing after an Undo that took nothing back: storage refused the write.
    if (taken === 0) { setMessage({ text: queue.undone(decisions) ? COPY.undoChanged : COPY.undoNotSaved, alert: true }); return; }
    const first = decisions[0]!.row.documentRefId;
    setCurrentRefId(first);
    setMessage({ text: decisions.length === 1 ? COPY.undone(title(first)) : COPY.groupUndone(taken, decisions.length - taken), press: decisions, taken: true });
  };
  const askAvailable = Boolean(onOpenInAsk) && connected;
  const askReasonId = `catalogue-check-ask-reason-${jobId}`;
  const ask = () => {
    if (!entry || !onOpenInAsk) return;
    if (!connected) { setMessage({ text: COPY.askNotConnected, alert: true }); return; }
    const refId = entry.row.documentRefId;
    const next = entries && entries.length > 1 ? entries[(index + 1) % entries.length]!.row.documentRefId : refId;
    queue.beginAsk(entry);
    // The page remembers the next photo first: opening Ask can take this page away, and the strip returns there.
    onPosition(next);
    if (!onOpenInAsk(refId)) { onPosition(refId); return; }
    setCurrentRefId(next);
    setMessage({ text: COPY.askOpened(title(refId)) });
  };
  const run = (action: CatalogueCheckKeyAction) => {
    switch (action) {
      case 'original': case 'left-out': decide(action); return;
      case 'original-group': decideGroup('original'); return;
      case 'left-out-group': decideGroup('left-out'); return;
      case 'ask': ask(); return;
      case 'next': move(1); return;
      case 'previous': move(-1); return;
      case 'undo': undo(); return;
      case 'close': onClose('closed'); return;
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const action = catalogueCheckKeyAction(event.nativeEvent);
    if (!action) return;
    // The page and the Hub listen for Escape and letters too; a key the strip used stops here.
    event.preventDefault();
    event.stopPropagation();
    if (action === 'original' || action === 'left-out') stamp(host.current?.querySelector(`[data-catalogue-check-action="${action}"]`) ?? null);
    run(action);
  };

  const photo = entry ? project.documents.find(ref => ref.id === entry.row.documentRefId) : undefined;
  const draft = useCatalogueCheckDraft(jobId, entries, entry);
  // Review fixes these with a click on the product; the strip points there instead of offering a picker.
  // ...and only where Review's button exists: the run has ended (entries need that), a v6 Look, a photo still in the project's method set.
  const review = queue.pointCutout;
  const clickFixable = entry && review
    ? canPointCutoutFix(entry.row, needCheckPlainBackground(photo), true, review.lookDefinition, review.eligiblePhotoIds.has(entry.row.documentRefId)) : false;
  const name = entry ? title(entry.row.documentRefId) : '';
  const action = (kind: 'original' | 'left-out' | 'ask', label: string, enabled: boolean, note?: string, describedBy?: string) => <li>
    <button type="button" aria-describedby={describedBy} aria-disabled={!enabled || undefined} aria-keyshortcuts={keyLabel(kind)} className={`${SECONDARY_LIFTED} w-full justify-start gap-2 pl-1.5`}
      data-catalogue-check-action={kind} title={note} onClick={event => { stamp(event.currentTarget); run(kind); }}>
      <kbd aria-hidden="true" className={KBD}>{keyLabel(kind)}</kbd>{kind === 'original' ? <CheckGlyph /> : kind === 'left-out' ? <FlagGlyph /> : <AskMark size={16} tone="current" className="text-ask" />}{label}
    </button>
  </li>;
  let body: ReactNode;
  if (ended && !entry) {
    body = <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-2" data-catalogue-check-done="true">
      <p aria-atomic="true" className="min-w-0 flex-1 text-[12px] text-secondary" role={message?.alert ? 'alert' : 'status'}>{message?.text ?? ''}</p>
      <button type="button" aria-keyshortcuts={keyLabel('undo')} className={`${SECONDARY_LIFTED} gap-2 pl-1.5`} data-catalogue-check-undo-last="true"
        disabled={!lastStanding()} onClick={undo}>
        <kbd aria-hidden="true" className={KBD}>{keyLabel('undo')}</kbd>{COPY.undoLast}
      </button>
      <button type="button" className={GHOST} data-catalogue-check-done-close="true" onClick={() => onClose('closed')}>{COPY.close}</button>
    </div>;
  } else if (!entry) {
    body = <p className="py-6 text-[12px] text-secondary" role="status">{queue.unavailable ? COPY.unavailable : COPY.loading}</p>;
  } else {
    body = <div className="mt-2 flex min-w-0 items-stretch gap-3">
      <Tooltip content={COPY.previous} shortcut="←" side="top">
        <button type="button" aria-label={COPY.previous} className={`${ICON_GHOST} self-center`} disabled={total < 2} onClick={() => move(-1)}>
          <ChevronLeft aria-hidden="true" className="size-4" />
        </button>
      </Tooltip>
      <div className="cq-check-body min-w-0 flex-1">
      <div className="cq-check-photos relative shrink-0 overflow-hidden rounded-lg" ref={frame} data-catalogue-check-photo={entry.row.documentRefId}>
      <div className="flex gap-2" ref={card}>
        <div className={PICTURE}><OriginalThumbnail label={draft.expected ? COPY.beforeLabel : COPY.originalLabel} photo={photo} title={name} /></div>
        {/* The run left a draft: its frame holds its place while it is read, so the row never changes width between photos. */}
        {draft.expected ? <div className={`${PICTURE} relative flex items-center justify-center overflow-hidden rounded-lg bg-input`}
          data-catalogue-check-draft={draft.pixels ? 'true' : 'pending'}>
          {draft.pixels ? <SettleIn identity={0}><RgbaView fit label={`${name}: ${COPY.draftLabel}`} pixels={draft.pixels} /></SettleIn> : <SkeletonSheen />}
          <span aria-hidden="true" className="pointer-events-none absolute left-2 top-2 rounded-full bg-[var(--bg-floating)] px-2 py-0.5 text-[11px] leading-4 text-secondary backdrop-blur-sm">{COPY.draftLabel}</span>
        </div> : null}
      </div>
      </div>
      <div className="flex min-w-0 flex-col gap-1 py-1 text-[12px]">
        <p className="truncate text-[13px] font-medium text-primary" title={name}>{name}</p>
        {photo && photo.width > 0 && photo.height > 0 ? <p className="numeric text-secondary">{COPY.originalLabel} · {COPY.size(photo.width, photo.height)}</p> : null}
        <p className="text-primary">{catalogueCheckAdvice(entry.group.kind, Boolean(onOpenInAsk), clickFixable)}</p>
        {entry.detail ? <p className="text-secondary">{entry.detail}</p> : null}
        {entry.storedReason ? <StoredReasonDetails stored={entry.storedReason} /> : null}
        {!entry.decidable ? <p className="text-secondary">{COPY.cannotDecide}</p> : null}
        {/* Every open photo held for this reason, one press: one line, so the strip keeps its height at 720 px. */}
        {groupMembers >= 2 ? <div aria-label={COPY.group} className="-mx-1 flex min-w-0 flex-wrap items-center gap-x-2" data-catalogue-check-group={entry.group.groupKey} role="group">
          {needCheckDeliveryChoices(entry.group.kind).map(choice => {
            const kind = choice === 'original' ? 'original' : 'left-out';
            const letter = CATALOGUE_CHECK_SHIFT_KEYS[kind === 'original' ? 'original-group' : 'left-out-group'].toUpperCase();
            return <button type="button" aria-keyshortcuts={`Shift+${letter}`} className={GROUP_ACTION} data-catalogue-check-group-action={kind} key={kind}
              onClick={() => decideGroup(kind)}>
              <kbd aria-hidden="true" className={KBD}>{shortcutGlyphLabel(`Shift+${letter}`)}</kbd>
              <span className="truncate">{kind === 'original' ? COPY.groupOriginal(groupMembers) : COPY.groupLeftOut(groupMembers)}</span>
            </button>;
          })}
        </div> : null}
        <p aria-atomic="true" className="mt-auto min-h-4 text-secondary" data-catalogue-check-message="true" role={message?.alert ? 'alert' : 'status'}>{message?.text ?? ''}</p>
      </div>
      <div className="cq-check-actions">
        <div className="grid min-w-0 gap-1.5">
        <ul aria-label={COPY.legend} className="cq-check-keys">
          {action('original', COPY.original, entry.decidable)}
          {action('left-out', COPY.leftOut, entry.decidable)}
          {onOpenInAsk ? action('ask', COPY.ask, askAvailable, askAvailable ? COPY.askNote : COPY.askNotConnected, askAvailable ? undefined : askReasonId) : null}
        </ul>
        {onOpenInAsk && !askAvailable ? <p id={askReasonId} className="text-[11px] text-secondary" data-catalogue-check-ask-reason="true">{COPY.askNotConnected}</p> : null}
        </div>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-secondary" data-catalogue-check-legend="true">
          <span className="inline-flex items-center gap-1"><kbd className={KBD}>←</kbd><kbd className={KBD}>→</kbd>{COPY.move}</span>
          <span className="inline-flex items-center gap-1"><kbd className={KBD}>{keyLabel('undo')}</kbd>{COPY.undo}</span>
          <span className="inline-flex items-center gap-1"><kbd className={KBD}>Esc</kbd>{COPY.close}</span>
        </p>
      </div>
      </div>
      <Tooltip content={COPY.next} shortcut="→" side="top">
        <button type="button" aria-label={COPY.next} className={`${ICON_GHOST} self-center`} disabled={total < 2} onClick={() => move(1)}>
          <ChevronRight aria-hidden="true" className="size-4" />
        </button>
      </Tooltip>
    </div>;
  }

  return (
    // The accent edge shows whenever focus is inside, pointer or keyboard: it is the sign that the keys below are live.
    <section aria-label={entry ? COPY.region(index + 1, total, entry.group.title) : ended ? COPY.allChecked : COPY.loading} ref={host} tabIndex={0}
      className="cq-inline relative mt-1 w-full min-w-0 rounded-panel bg-panel px-3 py-2 outline-none focus-within:shadow-[inset_0_0_0_2px_var(--accent-hover)]"
      data-catalogue-check-strip={jobId} onKeyDown={onKeyDown} onPointerEnter={() => setPointerInside(true)} onPointerLeave={() => setPointerInside(false)}>
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="numeric shrink-0 text-[13px] font-semibold text-primary" data-catalogue-check-progress="true">
          {entry ? COPY.progress(index + 1, total) : ended ? COPY.allChecked : COPY.loading}
        </h2>
        {entry ? <CheckPager index={index} total={total} /> : null}
        {entry ? <p className="min-w-0 flex-1 truncate text-[13px] text-secondary" data-catalogue-check-reason="true" title={entry.group.title}>{entry.group.title}</p>
          : <span className="flex-1" />}
        <button type="button" className={clickFixable ? SECONDARY_LIFTED : GHOST} data-catalogue-check-full-review={clickFixable ? 'suggested' : 'true'}
          onClick={onOpenFullReview}>{clickFixable ? COPY.fullReviewClickFix : COPY.fullReview}</button>
        <Tooltip content={COPY.closeLabel} shortcut="Esc" side="bottom">
          <button type="button" aria-label={COPY.closeLabel} className={ICON_GHOST} data-catalogue-check-close="true" onClick={() => onClose('closed')}>
            <X aria-hidden="true" className="size-4" />
          </button>
        </Tooltip>
      </div>
      {body}
    </section>
  );
}

/** Reason groups that have Review-only fixes (click-to-cutout, margin-text scan, free storage). */
const FULL_REVIEW_NEED_YOU_REASONS: ReadonlySet<NeedYouReasonKind> = new Set([
  'outline-uncertain',
  'busy-background',
  'no-product-found',
  'margin-text',
  'storage-full',
]);

export interface CatalogueNeedYouProps {
  readonly project: LibraryProject;
  /** The run whose results the grid shows (the newest Look run). */
  readonly jobId: string;
  /** The photos pinned as needing the person, in the grid's order. */
  readonly held: readonly LibraryDocumentRef[];
  /** Each photo's place in the run, so groups keep run order. */
  readonly runOrdinal: (photoId: string) => number | undefined;
  readonly renderTile: (ref: LibraryDocumentRef) => ReactNode;
  /** Opens Ask on one photo; false when Ask could not open. Absent where this build has no Ask. */
  readonly onOpenInAsk?: (documentRefId: string) => boolean;
  /** Opens Full Review focused on a specific held photo for reason groups with Review-only fixes. */
  readonly onOpenFullReview?: (documentRefId: string, opener: HTMLButtonElement) => void;
  /** Ready results the person set aside, in run order. Any of them also in `held` is drawn on the set-aside line only. */
  readonly setAside?: readonly LibraryDocumentRef[];
  /** Puts set-aside results back among the ready ones. Absent: the set-aside line has no Put Back. */
  readonly onPutBack?: (refs: readonly LibraryDocumentRef[]) => void;
  /** Ready results in this run, for the row's closing sentence. */
  readonly readyCount?: number;
  readonly renderThumb?: (ref: LibraryDocumentRef) => ReactNode;
  readonly renderGroupExtras?: NeedYouRowProps['renderGroupExtras'];
  /** Called once the person's choices from this row reached the project record (Remember this reads them). */
  readonly onChoicesRecorded?: () => void;
  /**
   * A second line under one reason's line (Remember this, or the question asking the person's earlier answer
   * again). The page decides what it says; `again` is this row's own decision for that reason's photos.
   */
  readonly secondLine?: (reason: NeedYouReasonKind, row: NeedYouSecondLineRow) => ReactNode;
  /** Why the page cannot take a decision right now, or null. */
  readonly waitReason?: string | null;
}

/**
 * What the page's second line may use from the row: the reason's photo count, whether a choice is applying, its
 * decision, and whether a stored hold reason is this row's (the page cannot read the mapping without this chunk).
 */
export interface NeedYouSecondLineRow {
  readonly photos: number;
  readonly holds: (holdReason: string) => boolean;
  readonly applying: boolean;
  readonly again: (outcome: AskAgainOutcome) => void;
}

/**
 * The project grid's pinned "need you" row, one line per reason, with the group decisions Review records (the same
 * store, ledger and Undo as the strip above used). Fix with Ask opens the group's first photo in Ask with the reason
 * as its opening line. No keys: every decision is a button on its line. A result the person set aside has no open
 * check, so it is taken out of the reasons and drawn on its own line; this component stores nothing about it.
 */
export function CatalogueNeedYou({
  project, jobId, held, runOrdinal, renderTile, onOpenInAsk, onOpenFullReview, setAside, onPutBack, readyCount, renderThumb, renderGroupExtras,
  onChoicesRecorded, secondLine, waitReason = null,
}: CatalogueNeedYouProps) {
  const queue = useCatalogueCheckQueue(project, jobId);
  const { entries, lookDefinition } = queue;
  const decisionsDisabledReason = waitReason ?? (queue.deliveryUnavailableReason === 'running'
    ? NEED_YOU_COPY.runningDecisionsRefusal
    : queue.deliveryUnavailableReason === 'paused'
      ? NEED_YOU_COPY.pausedDecisionsRefusal
      : queue.deliveryUnavailableReason === 'stopped'
        ? NEED_YOU_COPY.stoppedDecisionsRefusal
        : null);
  // What the record says was last sent to the image engine for this run, for the line under the row.
  const lastSend = useLastGroupSend(project, jobId);
  const [lastMessage, setMessage] = useState<PressMessage | null>(null);
  const [lastMade, setLast] = useState<readonly CatalogueCheckDecision[] | null>(null);
  // Cmd+Z took it back: its sentence and its Undo go. The queue renders again on every saved or cleared decision.
  const message = trueNow(lastMessage);
  const last = lastMade !== null && queue.undone(lastMade) ? null : lastMade;
  // Keep Own Size / Smaller Result on "Too small": one at a time; every other decision on the row waits for it.
  const [choosing, setChoosing] = useState<PageChoice | null>(null);
  const choosingNow = useRef(false);
  const modelNeed = useObjectModelNeed();
  const tooSmall = useMemo(() => (entries ?? []).filter(entry => entry.group.kind === 'would-enlarge').map(entry => entry.row), [entries]);
  const keepSize = useMemo(() => pageChoiceOrdinals(tooSmall, 'keep-size', lookDefinition), [lookDefinition, tooSmall]);
  const smaller = useMemo(() => pageChoiceOrdinals(tooSmall, 'smaller-result', lookDefinition), [lookDefinition, tooSmall]);
  // Never blocks the press: a refused or failed record write is counted out by `recordPersonChoices`.
  const record = (rows: readonly PersonChoiceRow[]) => {
    if (rows.length === 0) return;
    void recordPersonChoices(project, jobId, rows).then(written => { if (written > 0) onChoicesRecorded?.(); });
  };
  const heldRows = useMemo(() => (entries ?? []).map(entry => entry.row), [entries]);
  const byRef = useMemo(() => new Map((entries ?? []).map(entry => [entry.row.documentRefId, entry])), [entries]);
  const asideIds = useMemo(() => new Set((setAside ?? []).map(ref => ref.id)), [setAside]);
  const photos = useMemo(() => held.filter(ref => !asideIds.has(ref.id)).map(ref => {
    const ordinal = runOrdinal(ref.id);
    return { ref, reason: byRef.get(ref.id)?.group.kind ?? null, ...(ordinal === undefined ? {} : { ordinal }) };
  }), [asideIds, byRef, held, runOrdinal]);
  const decide = (refs: readonly LibraryDocumentRef[], kind: 'original' | 'left-out') => {
    if (decisionsDisabledReason !== null) return;
    const result = queue.decidePhotos(refs.map(ref => ref.id), kind);
    if (!result.ok) { setMessage({ text: entries === null || queue.unavailable ? COPY.needYouNothingDecided : COPY.notSaved, alert: true }); return; }
    setLast(result.decisions);
    setMessage({ text: COPY.needYouDecided(result.decisions.length, kind, result.skipped), press: result.decisions });
    record(result.decisions.map(({ row }) => ({ ordinal: row.ordinal, refId: row.documentRefId,
      reason: normalizeHoldReason(holdFailureReason(row.failure)), outcome: kind === 'original' ? 'original' : 'omit' })));
  };
  const choose = async (choice: PageChoice) => {
    const ordinals = choice === 'keep-size' ? keepSize : smaller;
    if (ordinals.length === 0 || choosingNow.current || waitReason !== null) return;
    choosingNow.current = true;
    setChoosing(choice);
    modelNeed.clear();
    const needToken = modelNeed.start();
    try {
      const outcome = await resolveGroupOnPage({ project, jobId, choice, ordinals, watchSubject: modelNeed.watch, signal: modelNeed.signal() });
      const rows = new Map(tooSmall.map(row => [row.ordinal, row]));
      // Only photos that now hold a draft made with this choice: a press that made nothing records nothing.
      record(outcome.promoted.flatMap(ordinal => {
        const row = rows.get(ordinal);
        return row ? [{ ordinal, refId: row.documentRefId, reason: 'source-enlargement-required' as const, outcome: choice }] : [];
      }));
      setLast(null);
      setMessage({ text: NEED_YOU_CHOICES_COPY.done(choice, outcome.promoted.length, outcome.stillNeedYou, outcome.why), ...(outcome.promoted.length ? {} : { alert: true as const }) });
    } finally {
      choosingNow.current = false;
      setChoosing(null);
      modelNeed.finish(needToken);
    }
  };
  const extras = (group: NeedYouGroup<LibraryDocumentRef>) => {
    const page = renderGroupExtras?.(group) ?? null;
    const choices = group.reason === 'would-enlarge' && !queue.live && (keepSize.length > 0 || smaller.length > 0)
      ? <NeedYouChoices keepOwnSize={keepSize.length} smallerResult={smaller.length} busy={choosing} disabled={choosing !== null || waitReason !== null}
        onChoose={choice => { void choose(choice); }} />
      : null;
    const firstPhoto = group.refs[0];
    const fullReviewButton = onOpenFullReview && firstPhoto && FULL_REVIEW_NEED_YOU_REASONS.has(group.reason)
      ? <button type="button" className={TEXT_LINK} data-need-you-full-review={group.reason} disabled={choosing !== null}
        onClick={event => onOpenFullReview(firstPhoto.id, event.currentTarget)}>{CATALOGUE_BAND_COPY.openInFullReview}</button>
      : null;
    const second = secondLine?.(group.reason, {
      photos: group.refs.length, applying: choosing !== null || decisionsDisabledReason !== null, holds: holdReason => resolveNeedYouReason(holdReason) === group.reason,
      again: outcome => decide(group.refs, outcome === 'original' ? 'original' : 'left-out'),
    }) ?? null;
    if (!page && choices === null && fullReviewButton === null && second === null) return null;
    return { actions: <>{choices}{page?.actions}</>, below: <>{fullReviewButton}{second}{page?.below}</> };
  };
  const undo = () => {
    if (!last?.length || waitReason !== null) return;
    const taken = queue.undo(last);
    // Still standing after an Undo that took nothing back: storage refused the write, so the button stays.
    if (taken === 0 && !queue.undone(last)) { setMessage({ text: COPY.undoNotSaved, alert: true }); return; }
    setLast(null);
    setMessage(taken === 0 ? { text: COPY.undoChanged, alert: true } : { text: COPY.groupUndone(taken, last.length - taken), press: last, taken: true });
  };
  const fixWithAsk = (photo: LibraryDocumentRef, reason: NeedYouReasonKind) => {
    if (!onOpenInAsk) { setMessage({ text: COPY.needYouAskUnavailable, alert: true }); return; }
    const entry = byRef.get(photo.id);
    if (entry) queue.beginAsk(entry);
    const groupCount = photos.filter(item => resolveNeedYouReason(item.reason) === reason).length;
    rememberProjectAskFixNote({
      projectId: project.id,
      documentRefId: photo.id,
      kind: reason,
      head: projectAskFixHeadKey(photo),
      jobId,
      ...(groupCount > 1 ? { groupCount, groupReasonLabel: NEED_YOU_REASON_COPY[reason].label } : {}),
    });
    if (!onOpenInAsk(photo.id)) clearProjectAskFixNote(project.id);
  };
  // No fix note: a set-aside result has no reason for Ask to open with.
  const fixSetAsideWithAsk = (photo: LibraryDocumentRef) => {
    if (!onOpenInAsk) { setMessage({ text: COPY.needYouAskUnavailable, alert: true }); return; }
    onOpenInAsk(photo.id);
  };
  return <div data-catalogue-need-you={jobId}>
    <NeedYouRow held={photos} renderTile={renderTile} onFixWithAsk={fixWithAsk}
      onUseOriginals={refs => decide(refs, 'original')} onLeaveOut={refs => decide(refs, 'left-out')}
      applying={choosing !== null} decisionsDisabledReason={decisionsDisabledReason}
      setAside={setAside} onPutBack={onPutBack} onFixSetAsideWithAsk={fixSetAsideWithAsk}
      readyCount={readyCount} renderThumb={renderThumb} renderGroupExtras={extras} />
    <GroupEngineBoardLine projectId={project.id} jobId={jobId} lastSend={lastSend} />
    {message ? <div className="mo-reveal mt-1.5 flex min-w-0 flex-wrap items-center gap-2 px-0.5 text-[12px]" data-catalogue-need-you-message="true">
      <p aria-atomic="true" className="min-w-0 text-secondary" role={message.alert ? 'alert' : 'status'}>{message.text}</p>
      {last?.length ? <button type="button" className={GHOST} data-catalogue-need-you-undo="true" disabled={waitReason !== null} title={waitReason ?? undefined} onClick={undo}>{COPY.needYouUndo}</button> : null}
    </div> : null}
    <ObjectModelNeedLine need={modelNeed} />
    {!queue.live && modelNeed.photos === 0 ? <ObjectModelRunLine projectId={project.id} jobId={jobId} held={heldRows} /> : null}
  </div>;
}

const isPreparedRow = ({ state }: ProjectMethodResultRow) => state === 'changed' || state === 'kept' || state === 'undone';

/**
 * Live-run details behind the band's Details popover: active photos being made, live hold reasons so far,
 * browser-tab advice, and the finish-notification opt-in. Stays behind the lazy project-methods boundary.
 */
export function CatalogueRunningDetails({ project, jobId }: {
  readonly project: LibraryProject;
  readonly jobId: string;
}) {
  const job = useAutomationJobsStore(state => state.jobs.find(item => item.id === jobId) ?? null);
  const scope = job?.plan.projectMethod;
  const versionJson = scope?.versionJson;
  const lookDefinition = useMemo(() => {
    if (!versionJson) return null;
    try { return parseStoredGeneralImageMethodVersion(JSON.parse(versionJson))?.definition ?? null; } catch { return null; }
  }, [versionJson]);
  const [holdReasons, setHoldReasons] = useState<readonly ProjectMethodRunningReason[]>([]);
  const projectRef = useRef(project);
  projectRef.current = project;
  const completed = job?.batchSummary?.completed ?? 0;
  const updatedAt = job?.updatedAt ?? 0;
  useEffect(() => {
    if (!scope) { setHoldReasons([]); return; }
    let active = true;
    void projectMethodResultRows(automationJobsDatabase, jobId, {
      finishedTargets: scope.targets, project: projectRef.current, projectCreatedAt: scope.projectCreatedAt,
    }).then(rows => {
      if (!active) return;
      const checks = rows.filter(row => !isPreparedRow(row) && !row.staleLook && !projectMethodReviewItemUnfinished(row.state));
      setHoldReasons(runningHoldReasons(groupNeedCheckRows(checks, { lookDefinition })));
    }, () => {
      if (active) setHoldReasons([]);
    });
    return () => { active = false; };
  }, [completed, jobId, lookDefinition, scope, updatedAt]);
  const byId = useMemo(() => new Map(project.documents.map(ref => [ref.id, ref])), [project.documents]);
  const photoOf = useCallback((id: string) => {
    const ref = byId.get(id);
    return ref ? { title: ref.title, thumbnail: ref.thumbnail } : undefined;
  }, [byId]);
  return <ProjectMethodRunningDetails holdReasons={holdReasons} jobId={jobId} photoOf={photoOf} projectId={project.id} />;
}
