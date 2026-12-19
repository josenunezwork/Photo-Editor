import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Select } from '@/ui/primitives/Select';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import type { CreativePartnerSeriesRuntimeV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import { loadProjectsStrict } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectContextSelectionV1 } from '@/lib/library/creativeContinuityDb';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';
import { useHostedAccess } from '@/ui/hosted/HostedAccessGate';
import { ActivityPanel } from '@/ui/automation/agentRun/creative/partner/activity/ActivityPanel';
import { projectSeriesActivities } from '@/ui/automation/agentRun/creative/partner/activity/activityProjection';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { SeriesContactSheet } from './SeriesContactSheet';
import { SeriesResultReview } from './SeriesResultReview';
import { SeriesGroupReview } from './SeriesGroupReview';
import { SeriesReviewPanel } from './SeriesReviewPanel';
import { SeriesComparisonReview } from './SeriesComparisonReview';
import { SERIES_COPY as COPY, seriesGroupName, seriesTargetLabel, seriesPutBackReviewCopy, seriesUnknownRecordsCopy } from './seriesCopy';
import { createSeriesReviewController, type SeriesReviewController } from './seriesReviewController';
import { peekSeriesReviewController, releaseSeriesReviewController, retainSeriesReviewController } from './seriesReviewControllers';

const NO_CHOICE = '__no-choice__';
export { peekSeriesReviewController };

const CONTROL = 'btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium leading-4 text-primary hover:bg-button-fill-hover';
const noSubscription = () => () => undefined;
/** The application retains controller/runtime lifetime; only the visible review subscribes. */
export function SeriesWorkspace({ controller, onReturn, onChooseAnotherProject, onRetryProjectRead, onOpenActivity, subscriptionActive = true }: {
  readonly controller: SeriesReviewController;
  readonly onReturn: () => void;
  readonly onChooseAnotherProject?: () => void;
  readonly onRetryProjectRead?: () => void;
  readonly onOpenActivity?: () => void;
  readonly subscriptionActive?: boolean;
}) {
  const id = useId();
  // Keep reading the current snapshot on reentry without remounting the hidden Ask body.
  const view = useSyncExternalStore(subscriptionActive ? controller.subscribe : noSubscription, controller.getView, controller.getView);
  const snapshot = view.snapshot;
  const reviewRoot = useRef<HTMLDivElement>(null);
  const comparisonOpener = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (!subscriptionActive) { controller.retireComparison(); comparisonOpener.current = null; }
    return () => { controller.retireComparison(); comparisonOpener.current = null; };
  }, [controller, subscriptionActive]);
  const comparisonIdentity = view.comparison?.identity;
  useLayoutEffect(() => { if (!comparisonIdentity) comparisonOpener.current = null; }, [comparisonIdentity]);
  const openActivity = () => { controller.retireComparison(); (onOpenActivity ?? controller.showActivity)(); };
  const returnToPhoto = () => { controller.retireComparison(); onReturn(); };
  const focusHeading = (heading: HTMLHeadingElement | null) => {
    if (!heading || !heading.getClientRects().length || heading.closest('[hidden], [inert], [aria-hidden="true"]')) return;
    heading.tabIndex = -1; heading.focus();
  };
  const closeComparison = (identity: object, targetId: string) => {
    const opener = comparisonOpener.current;
    if (!subscriptionActive || !controller.closeComparison(identity, targetId)) return;
    comparisonOpener.current = null;
    if (opener && reviewRoot.current?.contains(opener) && opener.getClientRects().length && !opener.disabled
      && !opener.closest('[hidden], [inert], [aria-hidden="true"]')) opener.focus();
    else focusHeading(reviewRoot.current?.querySelector<HTMLHeadingElement>('h2') ?? null);
  };
  const returnSelection = (identity: object, targetId: string) => {
    const current = controller.getView();
    if (!subscriptionActive || current.phase !== 'review' || current.comparison !== identity || current.inspectedId !== targetId) return;
    focusHeading(reviewRoot.current?.querySelector('[data-series-comparison]')?.nextElementSibling?.querySelector<HTMLHeadingElement>('h3') ?? null);
  };
  const groupNames = Object.fromEntries(view.groups.map((group, index) => [group.groupId, seriesGroupName(/^lighting-group-[123]$/.test(group.groupId) ? Number(group.groupId.slice(-1)) - 1 : index)]));
  const groupProps = {
    groups: view.groups.map(group => ({ id: group.groupId, anchorRefId: group.anchorRefId, targetRefIds: group.targetRefIds })),
    groupNames, targets: view.targets.filter(target => view.consideredIds.includes(target.documentRefId)), confirmedGroupIds: view.confirmedGroupIds,
    disabled: snapshot.busy, onMove: controller.move, onUseExample: controller.useExample, onExclude: controller.exclude,
    onConfirmGroup: controller.confirmGroup, onPreserveMood: controller.preserveMood, onChooseNeutral: (id: string) => { void controller.chooseNeutral(id); },
    canChooseNeutral: true, canPreserveMood: true,
    neutralArea: view.neutralPatch && snapshot.sourceInspection ? { patch: view.neutralPatch, sourceUrl: snapshot.sourceInspection.previewUrl,
      width: snapshot.sourceInspection.width, height: snapshot.sourceInspection.height, reliableSamples: view.reliableSamples,
      confirmed: view.neutralConfirmed, disabled: snapshot.busy, onChange: (patch: typeof view.neutralPatch) => { if (patch) controller.changeNeutral(patch.rect); },
      onConfirm: controller.confirmNeutral, onAccept: () => { controller.acceptNeutral(); }, onCancel: controller.closeNeutral } : undefined,
  };
  if (view.phase === 'loading' || view.phase === 'unavailable') return <section className="grid gap-3 p-3 text-[12px] text-primary">
    <p role="status" className={view.phase === 'loading' ? 'p-6 text-center text-secondary' : undefined}>{view.phase === 'loading' ? COPY.loading : view.message}</p>
    <div className="flex flex-wrap gap-2">
      {controller.canRecoverInitialSetup() ? <>
        <button type="button" className={CONTROL} onClick={() => {
          if (!controller.canRecoverInitialSetup()) return;
          if (onRetryProjectRead) onRetryProjectRead(); else void controller.retryProjectRead();
        }}>{COPY.retryProjectRead}</button>
        {onChooseAnotherProject ? <button type="button" className={CONTROL} onClick={() => {
          if (controller.canRecoverInitialSetup()) onChooseAnotherProject();
        }}>{COPY.chooseAnotherProject}</button> : null}
      </> : null}
      <button type="button" className={CONTROL} onClick={returnToPhoto}>{COPY.cancel}</button>
    </div>
  </section>;
  if (view.phase === 'saved-review') return <section className="grid min-w-0 gap-3 p-3 text-[12px] text-primary">
    <h2 className="text-[13px] font-medium">{COPY.recovered}</h2><p>{COPY.recoveryScope}</p>
    {view.savedReview ? <>
      <p role="status">{view.savedReview.card.detail}</p>
      <SeriesContactSheet targets={view.savedReview.targets} filter={view.filter} onFilter={controller.setFilter} onSelect={() => undefined} onInspect={() => undefined} />
      <SeriesResultReview targets={view.savedReview.targets} partial={view.savedReview.card.partial} />
    </> : <p role="status">{CREATIVE_PARTNER_HOST_COPY.savedSeriesMissing}</p>}
    <button type="button" className={CONTROL} onClick={openActivity}>{COPY.openActivity}</button>
  </section>;
  if (view.phase === 'activity') {
    const { cards, reviewUnavailableReasonsByKey } = projectSeriesActivities(view, view.savedReviews);
    return <div className="grid min-w-0 gap-3">
    <ActivityPanel savedReadState={view.savedStatus === 'ready' && view.unknownSavedRecords > 0 ? 'partial' : view.savedStatus} cards={cards}
      reviewUnavailableReasonsByKey={reviewUnavailableReasonsByKey}
      onOpenReview={target => controller.showReview(target.id)} onStop={target => controller.stop(target.id)} />
    {view.savedStatus === 'loading' || view.savedStatus === 'unavailable' ? <p role="status" className="px-3 text-[12px] text-secondary">{view.savedStatus === 'loading' ? COPY.savedActivityLoading : COPY.savedActivityUnavailable}</p> : null}
    {view.unknownSavedRecords > 0 ? <p role="status" className="px-3 text-[12px] text-secondary">{seriesUnknownRecordsCopy(view.unknownSavedRecords)}</p> : null}
    <button type="button" className={`${CONTROL} mx-3`} onClick={() => controller.showReview()}>{COPY.returnReview}</button>
    </div>;
  }
  if (view.phase === 'setup' || !snapshot.preparation) return <section aria-labelledby={id} className="grid min-w-0 gap-4 p-3 text-[12px] text-primary">
    <h2 id={id} className="text-[13px] font-medium">{COPY.scope}</h2>
    <p className="break-words text-secondary">{view.projectName} · {COPY.example}: {view.exampleName}</p>
    <p className="leading-5 text-secondary">{COPY.draftConsequence}</p>
    <p className="leading-5 text-secondary">{COPY.adaptationScope}</p>
    <p className="leading-5 text-secondary">{COPY.colorScope}</p>
    <p className="leading-5 text-secondary">{view.contextIncluded ? COPY.contextIncluded : COPY.noContextSelected}</p>
    {view.message ? <p role="status">{view.message}</p> : null}
    {!view.targets.length ? <p className="p-6 text-center text-secondary">{COPY.empty}</p> : null}
    <div className="grid min-w-0 gap-2">{view.targets.map(target => <Checkbox key={target.documentRefId} className="min-w-0 rounded bg-panel-raised p-2" rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11 min-w-0 gap-3"
      checked={view.consideredIds.includes(target.documentRefId)} disabled={snapshot.busy || view.reviewingRemaining && !snapshot.remainingRefIds.includes(target.documentRefId)}
      aria-label={seriesTargetLabel(COPY.includeInSet, target.name)} onChange={event => controller.include(target.documentRefId, event.target.checked)}
      label={<span className="flex min-w-0 items-center gap-3">
        <LibraryThumbnailImage value={target.thumbnailUrl} fallback={null} wrapperClassName="block h-11 w-11 shrink-0" className="h-11 w-11 rounded-[6px] bg-input object-contain" />
        <span className="min-w-0 break-words">{target.name}{target.reason ? <span className="block text-secondary">{target.reason}</span> : null}</span>
      </span>} />)}</div>
    <SeriesGroupReview {...groupProps} />
    {view.groups.length < 3 ? <div className="grid min-w-0 gap-2">{view.targets.filter(target => view.consideredIds.includes(target.documentRefId)
      && target.status !== 'excluded' && target.status !== 'unavailable').map(target => <button key={target.documentRefId} type="button" className={CONTROL}
        disabled={snapshot.busy} onClick={() => controller.addGroup(target.documentRefId)}>{seriesTargetLabel(COPY.groupNew, target.name)}</button>)}</div> : null}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={CONTROL} disabled={!view.canPrepare} onClick={() => { void controller.prepare(); }}>{COPY.prepare}</button>
      <button type="button" className={CONTROL} onClick={openActivity}>{COPY.openActivity}</button>
      <button type="button" className={CONTROL} onClick={returnToPhoto}>{COPY.cancel}</button>
    </div>
  </section>;
  const comparison = view.comparison ? <SeriesComparisonReview controller={controller} view={view}
    onClose={closeComparison} onReturnSelection={returnSelection} /> : null;
  return <div ref={reviewRoot} className="grid min-w-0 gap-3" onClickCapture={event => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (subscriptionActive && !snapshot.busy && !view.comparisonInspecting && button instanceof HTMLButtonElement && !button.disabled
      && button.getAttribute('aria-label')?.startsWith(`${COPY.inspect}:`)) comparisonOpener.current = button;
  }}>
    <div className="flex flex-wrap gap-2 px-3 pt-3">
      <button type="button" className={CONTROL} onClick={openActivity}>{COPY.openActivity}</button>
      <button type="button" className={CONTROL} disabled={snapshot.preparation !== null} onClick={() => controller.editScope()}>{COPY.editScope}</button>
    </div>
    <SeriesReviewPanel state={snapshot.preparation} projectName={view.projectName} exampleName={view.exampleName}
      targets={view.presentations} selectedIds={view.selectedIds} filter={view.filter} canPrepare={false}
      canStop={snapshot.busy && !snapshot.stopRequested} canReviewRemaining={snapshot.remainingRefIds.length > 0} publicationBusy={snapshot.busy && snapshot.journal !== null}
      targetControlsDisabled={snapshot.busy}
      publicationStopping={snapshot.busy && snapshot.stopRequested} partial={view.targets.some(target => ['failed', 'unavailable', 'needs-decision', 'unknown', 'save-refused', 'put-back-refused'].includes(target.status))}
      publications={snapshot.journal ? { journal: snapshot.journal, live: true, putBackJournals: snapshot.putBackJournals } : undefined} blockedReason={view.message}
      keepReview={{ reviewedIds: snapshot.review?.selectedRefIds ?? [], canKeep: view.canKeep, blockedReason: view.message, canReview: view.canReviewSelection, onReview: () => { void controller.reviewSelection(); }, onKeep: () => { void controller.keep(); } }}
      putBackActions={view.targets.filter(target => target.status === 'saved').map(target => ({ documentRefId: target.documentRefId,
        enabled: !snapshot.busy && !snapshot.putBackJournals.some(journal => journal.documentRefId === target.documentRefId), reason: null,
        label: COPY.reviewPutBack, onPutBack: () => { void controller.preparePutBack(target.documentRefId); } }))}
      comparison={comparison} onFilter={controller.setFilter} onSelect={controller.select} onInspect={targetId => {
        if (subscriptionActive) void controller.inspect(targetId);
      }}
      onPrepare={() => undefined} onStop={() => controller.stop()} onReviewRemaining={() => controller.reviewRemaining()} onCancel={returnToPhoto} />
    {view.putBackTargetId && snapshot.putBackReview ? <section className="mx-3 grid gap-3 rounded bg-panel-raised p-3 text-[12px] text-primary">
      <h3 className="font-medium">{COPY.putBackReview}</h3>
      <p>{seriesPutBackReviewCopy(view.targets.find(target => target.documentRefId === view.putBackTargetId)?.name ?? view.putBackTargetId, snapshot.putBackReview.expectedVersionSavedAt)}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={CONTROL} disabled={!view.canPutBack} onClick={() => { void controller.putBack(); }}>{COPY.putBack}</button>
        <button type="button" className={CONTROL} onClick={controller.cancelPutBack}>{COPY.cancelPutBack}</button>
      </div>
    </section> : null}
    {snapshot.journal && !snapshot.busy ? <p className="px-3 text-[12px] text-secondary">{COPY.subsetSettled}</p> : null}
    {!snapshot.remainingRefIds.length && snapshot.preparation.status === 'stopped' ? <p className="px-3 text-[12px] text-secondary">{COPY.remainingUnavailable}</p> : null}
  </div>;
}

export function SeriesWorkspaceMount({ runtime, onReturn, contextSelection, onOpenActivity, subscriptionActive = true }: {
  readonly runtime: CreativePartnerSeriesRuntimeV1;
  readonly onReturn: () => void;
  readonly contextSelection?: ProjectContextSelectionV1;
  readonly onOpenActivity?: () => void;
  readonly subscriptionActive?: boolean;
}) {
  const hosted = useHostedAccess();
  const [binding, setBinding] = useState<Readonly<{ runtime: CreativePartnerSeriesRuntimeV1; controller: SeriesReviewController }> | null>(null);
  const controller = binding?.runtime === runtime ? binding.controller : peekSeriesReviewController(runtime);
  const foreground = useRef<Readonly<{ runtime: CreativePartnerSeriesRuntimeV1; controller: SeriesReviewController | null }> | null>(null);
  const [libraryReadRevision, setLibraryReadRevision] = useState(0);
  const [projects, setProjects] = useState<readonly LibraryProject[]>([]);
  const [projectId, setProjectId] = useState(''); const [exampleRefId, setExampleRefId] = useState('');
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const backupProjection = useLibraryStore((state) => (
    projectSyncAuthorityProjection(state, projectId, hosted.userId)
  ));
  useEffect(() => {
    const owned = { runtime, controller }; foreground.current = owned;
    let cancelled = false;
    if (!controller) {
      setLoadState('loading'); setProjectId(''); setExampleRefId('');
      void loadProjectsStrict().then(values => {
        if (!cancelled && foreground.current === owned) { setProjects(values); setLoadState('ready'); }
      }, () => {
        if (!cancelled && foreground.current === owned) { setProjects([]); setLoadState('unavailable'); }
      });
    }
    return () => { cancelled = true; if (foreground.current === owned) foreground.current = null; };
  }, [controller, runtime, libraryReadRevision]);
  const returnToPhoto = () => { foreground.current = null; onReturn(); };
  const canRecoverController = () => controller !== null && foreground.current?.runtime === runtime
    && foreground.current.controller === controller && peekSeriesReviewController(runtime) === controller
    && controller.canRecoverInitialSetup(runtime);
  if (controller) return <SeriesWorkspace controller={controller} onReturn={returnToPhoto} onOpenActivity={onOpenActivity} subscriptionActive={subscriptionActive} onRetryProjectRead={() => {
    if (canRecoverController()) void controller.retryProjectRead();
  }} onChooseAnotherProject={() => {
    if (!canRecoverController()) return;
    foreground.current = null;
    releaseSeriesReviewController(runtime); controller.dispose();
    setBinding(current => current?.runtime === runtime && current.controller === controller ? null : current);
    setLoadState('loading'); setProjectId(''); setExampleRefId('');
    setLibraryReadRevision(value => value + 1);
  }} />;
  const project = projects.find(item => item.id === projectId);
  const projectHasAccountBoundBackup = (candidateProjectId: string): boolean => (
    projectSyncAuthorityProjection(useLibraryStore.getState(), candidateProjectId, hosted.userId) !== 'local-only'
  );
  const valid = loadState === 'ready' && !!project && backupProjection === 'local-only' && project.documents.some(ref => ref.id === exampleRefId && ref.source.kind === 'snapshot');
  return <section data-series-launch="true" className="grid min-w-0 gap-3 p-3 text-[12px] text-primary">
    <h2 className="text-[13px] font-medium">{COPY.chooseSavedExample}</h2>
    <p className="leading-5 text-secondary">{COPY.savedExampleConsequence}</p>
    {loadState !== 'ready' ? <p role="status" className={loadState === 'loading' ? 'p-6 text-center text-secondary' : 'text-secondary'}>{loadState === 'loading' ? COPY.loading : COPY.libraryUnavailable}</p> : null}
    {loadState === 'ready' && projects.length === 0 ? <p className="p-6 text-center text-secondary">{COPY.noProjects}</p> : null}
    <div className="grid min-w-0 gap-1">{COPY.project}
      <Select label={COPY.project} value={projectId || NO_CHOICE} disabled={loadState !== 'ready'}
        onChange={value => { if (value === NO_CHOICE) return; setProjectId(value); setExampleRefId(''); }}
        options={[{ value: NO_CHOICE, label: COPY.chooseProject, disabled: true },
          ...projects.map(item => ({ value: item.id, label: item.name, disabled: projectHasAccountBoundBackup(item.id) }))]} />
    </div>
    <div className="grid min-w-0 gap-1">{COPY.example}
      <Select label={COPY.example} value={exampleRefId || NO_CHOICE} disabled={!project || backupProjection !== 'local-only'}
        onChange={value => { if (value !== NO_CHOICE) setExampleRefId(value); }}
        options={[{ value: NO_CHOICE, label: COPY.chooseExample, disabled: true },
          ...(project?.documents.map(ref => ({ value: ref.id, label: ref.title, disabled: ref.source.kind !== 'snapshot' })) ?? [])]} />
    </div>
    <p className="text-secondary">{COPY.localSnapshotRequired}</p>
    <div className="flex flex-wrap gap-2">
      {loadState === 'unavailable' ? <button type="button" className={CONTROL} onClick={() => {
        if (foreground.current?.runtime !== runtime || foreground.current.controller !== null || peekSeriesReviewController(runtime) !== null) return;
        foreground.current = null; setLoadState('loading'); setLibraryReadRevision(value => value + 1);
      }}>{COPY.retryLibraryRead}</button> : null}
      <button type="button" className={CONTROL} disabled={!valid} onClick={() => {
        if (!valid || foreground.current?.runtime !== runtime || foreground.current.controller !== null || peekSeriesReviewController(runtime) !== null) return;
        const next = createSeriesReviewController({ runtime, projectId, exampleRefId,
          isAccountBoundBackup: projectHasAccountBoundBackup,
          ...(contextSelection?.projectId === projectId ? { contextSelection } : {}) });
        foreground.current = { runtime, controller: next };
        retainSeriesReviewController(runtime, next); setBinding({ runtime, controller: next }); void next.load();
      }}>{COPY.openSeriesReview}</button>
      <button type="button" className={CONTROL} onClick={returnToPhoto}>{COPY.cancel}</button>
    </div>
  </section>;
}
