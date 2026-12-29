import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { clearProjectAskFixNote, projectAskFixHeadKey, rememberProjectAskFixNote } from '@/lib/library/projectAskFixNote';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectMethodResultRows, type ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { canShowNeedCheckProduct, classifyNeedCheckRow, groupNeedCheckRows } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { useShowProduct } from '@/ui/projects/project-methods-lazy/useShowProduct';
import { ShownOutlinesLine } from '@/ui/projects/project-methods-lazy/ShownOutlinesLine';
import { useAnsweredPhotos, useShownOutlineRuns } from '@/ui/projects/project-methods-lazy/shownOutlineRuns';
import { ProjectMethodRunningDetails, runningHoldReasons, type ProjectMethodRunningReason } from '@/ui/projects/project-methods-lazy/ProjectMethodRunningView';
import { projectMethodReviewItemUnfinished } from '@/ui/projects/projectMethodReviewModel';
import { GHOST, SECONDARY_LIFTED, TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { PROJECT_STATUS_BAND_COPY } from './projectStatusBandCopy';
import { CATALOGUE_CHECK_STRIP_COPY as COPY } from './catalogueCheckStripCopy';
import { NEED_YOU_COPY, NEED_YOU_REASON_COPY, type NeedYouReasonKind } from './needYouCopy';
import { FoundOutlinesLine } from './FoundOutlinesLine';
import { NeedYouRow, type NeedYouRowProps } from './NeedYouRow';
import { resolveNeedYouReason, type NeedYouGroup } from './needYouGroups';
import { ObjectModelNeedLine } from '@/ui/projects/away/ObjectModelNeedLine';
import { ObjectModelRunLine } from '@/ui/projects/away/ObjectModelRunLine';
import { useObjectModelNeed } from '@/ui/projects/away/objectModelNeed';
import { pageChoiceOrdinals, resolveGroupOnPage, type PageChoice } from '@/ui/projects/remember/catalogueResolveGroup';
import { NeedYouChoices } from '@/ui/projects/remember/NeedYouChoices';
import { NEED_YOU_CHOICES_COPY } from '@/ui/projects/remember/needYouChoicesCopy';
import { ChoicesFailedLine } from '@/ui/projects/remember/ChoicesFailedLine';
import { recordPersonChoices } from '@/ui/projects/remember/recordChoice';
import type { AskAgainOutcome } from '@/ui/projects/remember/rememberCopy';
import { GroupEngineBoardLine } from '@/ui/projects/group-engine/GroupEngineBoardLine';
import { useLastGroupSend } from '@/ui/projects/group-engine/useLastGroupSend';
import { useCatalogueCheckQueue, type CatalogueCheckDecision } from './useCatalogueCheckQueue';
import { deliveryUndone } from './deliveryStep';

/** The line under the row. With `press` it is about that press and shows only while it is still true of it. */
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
  /**
   * A second line under one reason's line (Remember this, or the question asking the person's earlier answer
   * again). The page decides what it says; `again` is this row's own decision for that reason's photos.
   */
  readonly secondLine?: (reason: NeedYouReasonKind, row: NeedYouSecondLineRow) => ReactNode;
  /** Why the page cannot take a decision right now, or null. */
  readonly waitReason?: string | null;
  /** This block is for a run before the grid's newest one: its title says so, and lines about the whole project stay with the newest. */
  readonly earlier?: boolean;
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
 * The project grid's pinned "need you" row, one line per reason, with the group decisions Review records in the same
 * store and ledger, taken back by the same Undo. Fix with Ask opens the group's first photo in Ask with the reason
 * as its opening line. No keys: every decision is a button on its line. A result the person set aside has no open
 * check, so it is taken out of the reasons and drawn on its own line; this component stores nothing about it.
 */
export function CatalogueNeedYou({
  project, jobId, held, runOrdinal, renderTile, onOpenInAsk, onOpenFullReview, setAside, onPutBack, readyCount, renderThumb, renderGroupExtras,
  secondLine, waitReason = null, earlier = false,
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
  const heldRows = useMemo(() => (entries ?? []).map(entry => entry.row), [entries]);
  // Review's own window: one photo after another, from the first of the reason the person pressed.
  const showProduct = useShowProduct(jobId, project, heldRows, () => undefined);
  const byRef = useMemo(() => new Map((entries ?? []).map(entry => [entry.row.documentRefId, entry])), [entries]);
  const asideIds = useMemo(() => new Set((setAside ?? []).map(ref => ref.id)), [setAside]);
  const heldIds = useMemo(() => new Set(held.map(ref => ref.id)), [held]);
  // A photo whose outline the person has given asks nothing more until the look has answered.
  const answered = useAnsweredPhotos(jobId, heldIds, byRef), { still } = useShownOutlineRuns(jobId);
  const photos = useMemo(() => held.filter(ref => !asideIds.has(ref.id) && !answered.has(ref.id)).map(ref => {
    const ordinal = runOrdinal(ref.id), entry = byRef.get(ref.id), why = still.get(ref.id), row = entry?.row;
    // Storage keeps the reason from before the outline when the look held the photo for its outline again: the look's own answer counts here.
    const reason = row?.failure && typeof why === 'object' && why.length && canShowNeedCheckProduct(row)
      ? classifyNeedCheckRow({ ...row, failure: { ...row.failure, failures: why } }) : entry?.group.kind ?? null;
    return { ref, reason, ...(ordinal === undefined ? {} : { ordinal }) };
  }), [answered, asideIds, byRef, held, runOrdinal, still]);
  const decide = (refs: readonly LibraryDocumentRef[], kind: 'original' | 'left-out') => {
    if (decisionsDisabledReason !== null) return;
    const result = queue.decidePhotos(refs.map(ref => ref.id), kind);
    if (!result.ok) { setMessage({ text: entries === null || queue.unavailable ? COPY.needYouNothingDecided : COPY.notSaved, alert: true }); return; }
    setLast(result.decisions);
    setMessage({ text: COPY.needYouDecided(result.decisions.length, kind, result.skipped), press: result.decisions });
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
      void recordPersonChoices(project, jobId, outcome.promoted.flatMap(ordinal => {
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
    // A held photo whose product was not found has one sure answer, so it stands first: the person shows the product.
    // A product cut off by the photo's edge stays cut off however it is shown.
    const showable = queue.live || group.reason === 'cropped-at-edge' ? [] : group.refs.flatMap(ref => { const row = byRef.get(ref.id)?.row; return row && canShowNeedCheckProduct(row) ? [row] : []; });
    const show = showable[0] ? <button type="button" className={SECONDARY_LIFTED} data-need-you-action="show-product"
      title={NEED_YOU_COPY.showProductTitle(showable.length)}
      {...busyRefusal(choosing !== null || waitReason !== null, () => showProduct.open(showable[0]!, showable), waitReason ?? NEED_YOU_COPY.busyRefusal)}>{NEED_YOU_COPY.showProduct}</button> : null;
    const firstPhoto = group.refs[0];
    const fullReviewButton = onOpenFullReview && firstPhoto && FULL_REVIEW_NEED_YOU_REASONS.has(group.reason)
      ? <button type="button" className={TEXT_LINK} data-need-you-full-review={group.reason} disabled={choosing !== null}
        onClick={event => onOpenFullReview(firstPhoto.id, event.currentTarget)}>{PROJECT_STATUS_BAND_COPY.openInFullReview}</button>
      : null;
    const second = secondLine?.(group.reason, {
      photos: group.refs.length, applying: choosing !== null || decisionsDisabledReason !== null, holds: holdReason => resolveNeedYouReason(holdReason) === group.reason,
      again: outcome => decide(group.refs, outcome === 'original' ? 'original' : 'left-out'),
    }) ?? null;
    if (!page && show === null && choices === null && fullReviewButton === null && second === null) return null;
    return { actions: <>{show}{choices}{page?.actions}</>, below: <>{fullReviewButton}{second}{page?.below}</> };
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
  const outlineRows = useMemo(() => photos.flatMap(({ ref, reason }) => { const row = reason === 'cropped-at-edge' ? undefined : byRef.get(ref.id)?.row; return row ? [row] : []; }), [byRef, photos]);
  const showRows = (rows: readonly ProjectMethodResultRow[]) => { if (rows[0]) showProduct.open(rows[0], rows); };
  const waiting = choosing !== null || waitReason !== null || showProduct.dialog !== null;
  return <div data-catalogue-need-you={jobId}>
    <ShownOutlinesLine heldIds={heldIds} jobId={jobId} onShow={showRows} project={project} rows={outlineRows} waiting={waiting} />
    {earlier || queue.live ? null : <FoundOutlinesLine held={outlineRows} jobId={jobId} key={jobId} onShow={showRows} project={project} waiting={waiting} />}
    <NeedYouRow openKey={jobId} held={photos} earlier={earlier} renderTile={renderTile} onFixWithAsk={fixWithAsk}
      onUseOriginals={refs => decide(refs, 'original')} onLeaveOut={refs => decide(refs, 'left-out')}
      applying={choosing !== null} decisionsDisabledReason={decisionsDisabledReason}
      setAside={setAside} onPutBack={onPutBack} onFixSetAsideWithAsk={fixSetAsideWithAsk}
      readyCount={readyCount} renderThumb={renderThumb} renderGroupExtras={extras} />
    <GroupEngineBoardLine projectId={project.id} jobId={jobId} lastSend={lastSend} />
    {message ? <div className="mo-reveal mt-1.5 flex min-w-0 flex-wrap items-center gap-2 px-0.5 text-[12px]" data-catalogue-need-you-message="true">
      <p aria-atomic="true" className="min-w-0 text-secondary" role={message.alert ? 'alert' : 'status'}>{message.text}</p>
      {last?.length ? <button type="button" className={GHOST} data-catalogue-need-you-undo="true" disabled={waitReason !== null} title={waitReason ?? undefined} onClick={undo}>{COPY.needYouUndo}</button> : null}
    </div> : null}
    {earlier ? null : <ChoicesFailedLine project={project} />}
    {showProduct.dialog}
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
