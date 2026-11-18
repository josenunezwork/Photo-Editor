import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { keepProjectMethodResults, reconcileProjectMethodUndo, undoProjectMethodResult, type ProjectMethodKeepOutcome,
  type ProjectMethodKeepRefusal } from '@/lib/automation/project/jobs/projectMethodKeep';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { projectSnapshotStorageHeadroom } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectMethodReviewIsLive, projectMethodReviewStopped } from '@/ui/projects/projectMethodReviewModel';
import type { ProjectMethodReviewSection } from '@/ui/projects/projectMethodsRequest';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { prepareMethodComparison, ProjectMethodComparison } from './ProjectMethodComparison';
import { passingOrdinals, projectMethodResultRows, type ProjectMethodResultRow } from './projectMethodFlow';
import { projectMethodKeepPorts, type ProjectMethodKeepEstimate } from './projectMethodKeepHost';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY } from './projectMethodsStyles';

const CARD = 'grid min-w-0 content-start gap-2 rounded border border-border bg-panel-raised p-3';
const isPrepared = ({ state }: ProjectMethodResultRow) => state === 'changed' || state === 'kept' || state === 'undone';
const engineConnected = () => __AGENTIC_PROVIDERS__ && generalImageConnection.get().phase === 'connected';

interface ProjectMethodReviewProps {
  readonly jobId: string;
  readonly initialSection?: ProjectMethodReviewSection;
  readonly project: LibraryProject;
  readonly actions: CanvasActions | null;
  readonly footerHost: HTMLElement | null;
  readonly onDone: () => void;
  readonly onOpenInAsk?: (documentRefId: string) => void;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onChangeSettings?: () => void;
  readonly onRetryStaleLook?: () => void;
  readonly staleLookUnavailable?: boolean;
}

export function ProjectMethodReview(props: ProjectMethodReviewProps) {
  return <ReviewJob key={props.jobId} {...props} />;
}

function ReviewJob({ jobId, project, actions, footerHost, initialSection, onDone, onOpenInAsk, onOpenInEditor, onChangeSettings, onRetryStaleLook, staleLookUnavailable }: ProjectMethodReviewProps) {
  const connected = useSyncExternalStore(generalImageConnection.subscribe, engineConnected);
  const job = useAutomationJobsStore(state => state.jobs.find(item => item.id === jobId) ?? null);
  const [rows, setRows] = useState<readonly ProjectMethodResultRow[]>([]);
  const [previews, setPreviews] = useState<ReadonlyMap<number, ReturnType<typeof prepareMethodComparison> | null>>(new Map());
  const [activity, setActivity] = useState<{ kind: 'keep'; done: number; total: number } | { kind: 'undo' } | null>(null);
  const busy = activity !== null;
  const [messages, setMessages] = useState<ReadonlyMap<number, string>>(new Map());
  const [keepChecks, setKeepChecks] = useState<ReadonlyMap<number, ProjectMethodKeepEstimate>>(new Map());
  const [availableBytes, setAvailableBytes] = useState<number | null>();
  const keepRequests = useRef(new Map<number, Promise<ProjectMethodKeepEstimate>>());
  const headroomRequest = useRef<Promise<number | null> | null>(null);
  const loading = useRef(false);
  const refreshVersion = useRef(0);
  const terminal = job ? !projectMethodReviewIsLive(job) : false;
  const sectionTarget = useRef<HTMLElement | null>(null);
  const setSectionTarget = useCallback((element: HTMLElement | null) => { sectionTarget.current = element; }, []);
  const focusedSection = useRef(false);
  const targets = job?.plan.projectMethod?.targets;
  const versionJson = job?.plan.projectMethod?.versionJson;
  const projectId = project.id;
  const profile = useMemo(() => {
    if (!versionJson) return null;
    try {
      const definition = parseStoredGeneralImageMethodVersion(JSON.parse(versionJson))?.definition;
      return definition?.schema === 'general-image-method-v6' ? definition.artifact.targetProfile : null;
    } catch { return null; }
  }, [versionJson]);

  const refresh = useCallback(async (recoverUndo = false) => {
    const version = ++refreshVersion.current;
    const latest = useAutomationJobsStore.getState().jobs.find(item => item.id === jobId);
    const finished = latest && !projectMethodReviewIsLive(latest);
    try {
      const next = await projectMethodResultRows(automationJobsDatabase, jobId, {
        finishedTargets: finished ? latest.plan.projectMethod?.targets : undefined,
        reconcileUndo: finished && recoverUndo ? item => reconcileProjectMethodUndo(jobId, item, { database: automationJobsDatabase, getProject: loadProjectStrict }) : undefined,
      });
      if (version === refreshVersion.current) setRows(next);
    } catch { /* The job record remains the durable source. */ }
  }, [jobId]);
  useEffect(() => {
    void refresh(terminal);
    if (terminal) return;
    const timer = window.setInterval(() => { void useAutomationJobsStore.getState().refresh().catch(() => undefined); void refresh(); }, 700);
    return () => window.clearInterval(timer);
  }, [refresh, terminal, job?.updatedAt]);
  useEffect(() => {
    if (!initialSection || focusedSection.current || !sectionTarget.current) return;
    const frame = requestAnimationFrame(() => {
      const target = sectionTarget.current;
      if (!target) return;
      focusedSection.current = true;
      target.focus({ preventScroll: true });
      target.scrollIntoView?.({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [initialSection, rows]);
  useEffect(() => {
    // Staged candidates may contain full-size photos. Read one at a time and retain only the display copies.
    if (loading.current) return;
    const next = rows.find(row => isPrepared(row) && !previews.has(row.ordinal));
    if (!next) return;
    loading.current = true;
    void (async () => {
      const comparison = await automationJobsDatabase.readMethodCandidate(jobId, next.ordinal)
        .then(record => record ? prepareMethodComparison(record.candidate, 360, record.receipt.measurements?.sourceBounds) : null)
        .catch(() => null);
      loading.current = false;
      setPreviews(current => new Map(current).set(next.ordinal, comparison));
    })();
  }, [jobId, rows, previews]);
  const changed = useMemo(() => terminal ? passingOrdinals(rows) : [], [rows, terminal]);
  const refreshHeadroom = useCallback(() => {
    const request = projectSnapshotStorageHeadroom().catch(() => null);
    headroomRequest.current = request;
    void request.then(bytes => {
      if (headroomRequest.current === request) setAvailableBytes(bytes);
    });
  }, []);
  const checkCapacity = useCallback((ordinal: number) => {
    const target = targets?.[ordinal];
    if (!actions || !target || !profile) return;
    const request = projectMethodKeepPorts(actions).estimatePublication(projectId, target, profile).catch(() => null);
    keepRequests.current.set(ordinal, request);
    void request.then(estimate => {
      if (keepRequests.current.get(ordinal) !== request) return;
      setKeepChecks(previous => new Map(previous).set(ordinal, estimate));
      setMessages(previous => {
        if (previous.get(ordinal) !== COPY.keepOutcome['keep-storage']) return previous;
        const next = new Map(previous);
        next.delete(ordinal);
        return next;
      });
    });
  }, [actions, profile, projectId, targets]);
  useEffect(() => {
    if (!actions || !profile || busy || !changed.some(ordinal => targets?.[ordinal])) return;
    if (!headroomRequest.current) refreshHeadroom();
    // Review refreshes the job rows while results load. Each ordinal needs just one initial estimate.
    for (const ordinal of changed) if (!keepRequests.current.has(ordinal)) checkCapacity(ordinal);
    const refreshCapacity = () => {
      refreshHeadroom();
      for (const ordinal of changed) checkCapacity(ordinal);
    };
    window.addEventListener('focus', refreshCapacity);
    return () => window.removeEventListener('focus', refreshCapacity);
  }, [actions, busy, changed, checkCapacity, profile, refreshHeadroom, targets]);

  const keep = async (ordinals: readonly number[]) => {
    if (!actions || busy || !ordinals.length) return;
    setActivity({ kind: 'keep', done: 0, total: ordinals.length });
    try {
      const outcomes: readonly ProjectMethodKeepOutcome[] = await keepProjectMethodResults(jobId, ordinals, projectMethodKeepPorts(actions), async (_ordinal, _outcome, done) => {
        setActivity({ kind: 'keep', done, total: ordinals.length });
        await refresh();
      });
      setMessages(current => { const next = new Map(current); ordinals.forEach((ordinal, i) => next.set(ordinal, COPY.keepOutcome[outcomes[i] ?? 'unavailable'])); return next; });
    } finally {
      await refresh();
      await useAutomationJobsStore.getState().refresh().catch(() => undefined);
      setAvailableBytes(undefined);
      refreshHeadroom();
      setActivity(null);
    }
  };
  const undo = async (ordinal: number) => {
    if (!actions || busy) return;
    setActivity({ kind: 'undo' });
    try {
      const outcome = await undoProjectMethodResult(jobId, ordinal, projectMethodKeepPorts(actions));
      setMessages(current => new Map(current).set(ordinal, COPY.undoOutcome[outcome]));
    } finally {
      await refresh();
      await useAutomationJobsStore.getState().refresh().catch(() => undefined);
      setAvailableBytes(undefined);
      refreshHeadroom();
      setActivity(null);
    }
  };
  const prepared = rows.filter(isPrepared);
  const kept = prepared.filter(row => row.state === 'kept').length;
  const awaitingCheck = (ordinal: number) => terminal && Boolean(actions && profile && targets?.[ordinal])
    && (!keepChecks.has(ordinal) || (typeof keepChecks.get(ordinal) === 'number' && availableBytes === undefined));
  const refusals = new Map<number, ProjectMethodKeepRefusal>();
  const passing: number[] = [];
  let remainingBytes = availableBytes;
  let spaceExcluded = 0;
  for (const ordinal of changed) {
    const estimate = keepChecks.get(ordinal);
    const individuallyShort = typeof estimate === 'number' && availableBytes != null && estimate > availableBytes;
    if (typeof estimate === 'string') refusals.set(ordinal, estimate);
    else if (individuallyShort || messages.get(ordinal) === COPY.keepOutcome['keep-storage']) refusals.set(ordinal, 'keep-storage');
    if (typeof estimate !== 'number' || remainingBytes == null) continue;
    if (estimate > remainingBytes) {
      spaceExcluded++;
    } else if (!refusals.has(ordinal)) {
      passing.push(ordinal);
      remainingBytes -= estimate;
    }
  }
  const blockedByStaleLook = job?.outcome?.kind === 'failed' && job.outcome.error === COPY.staleLook;
  const staleLook = blockedByStaleLook || rows.some(row => row.staleLook);
  const remaining = rows.filter(row => !isPrepared(row) && !row.staleLook && !(blockedByStaleLook && (row.state === 'pending' || row.state === 'running')));
  const checks = terminal ? remaining : remaining.filter(row => row.state === 'needs-check' || row.state === 'uncertain');
  const pending = terminal ? [] : remaining.filter(row => row.state === 'pending' || row.state === 'running');
  const done = rows.filter(row => !row.missing && row.state !== 'pending' && row.state !== 'running').length;
  const total = job?.plan.projectMethod?.targets.length || rows.length;
  const stopped = !blockedByStaleLook && job && projectMethodReviewStopped(job, done, total);
  const refs = new Map(project.documents.map(ref => [ref.id, ref]));
  const openEditor = (row: ProjectMethodResultRow) => <button className={BUTTON}
    disabled={busy || !onOpenInEditor || !refs.has(row.documentRefId) || refs.get(row.documentRefId)?.source.kind === 'placeholder'}
    onClick={event => onOpenInEditor?.(row.documentRefId, event.currentTarget)} type="button">{COPY.openInEditor}</button>;

  const checkCard = (row: ProjectMethodResultRow) => {
    const ref = refs.get(row.documentRefId);
    const title = ref?.title ?? row.documentRefId;
    const reason = row.missing ? COPY.noResult
      : row.state === 'uncertain' ? COPY.uncertain
        : row.state === 'needs-check' ? row.reason ?? COPY.checkFailed
          : terminal ? COPY.notProcessed : row.state === 'running' ? COPY.processing : COPY.waiting;
    return <li className={CARD} data-project-method-result={row.documentRefId} data-project-method-result-state={row.state} key={row.ordinal}>
      <h4 className="truncate text-[12px] font-medium text-primary" title={title}>{title}</h4>
      <LibraryThumbnailImage alt={title} className="max-h-full max-w-full object-contain" fallback={null} value={ref?.thumbnail}
        wrapperClassName="flex h-28 items-center justify-center overflow-hidden rounded border border-border bg-input" />
      <p className="text-[12px] text-secondary">{reason}</p>
      {terminal ? <div className="flex flex-wrap gap-2">
        {openEditor(row)}
        {connected && row.state === 'needs-check' && onOpenInAsk && ref && ref.source.kind !== 'placeholder'
          ? <button className={BUTTON} disabled={busy} onClick={() => {
            if (engineConnected()) onOpenInAsk(row.documentRefId);
          }} title={COPY.openInAskHelp} type="button">{COPY.openInAsk}</button> : null}
      </div> : null}
    </li>;
  };

  const preparedHeading = refusals.size || (changed.length === 0 && kept === 0)
    ? COPY.preparedSection(prepared.length)
    : changed.length > 0 ? COPY.readySection(changed.length) : COPY.keptSection(kept);
  return <section aria-labelledby="project-method-review-title" className="grid gap-4" data-project-method-review={terminal ? 'ready' : 'running'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-[13px] font-semibold text-primary" id="project-method-review-title" ref={initialSection === 'progress' ? setSectionTarget : undefined} tabIndex={-1}>{COPY.reviewTitle}</h3>
      {!terminal ? <p className="text-[12px] text-secondary" role="status">{total ? COPY.preparing(done, total) : COPY.starting}</p> : null}
    </div>
    {profile ? <p className="text-[12px] text-secondary">{COPY.resultSize(profile.width, profile.height)}</p> : null}
    {staleLook ? <div className="flex flex-wrap items-center gap-2" ref={initialSection === 'checks' && !checks.length ? setSectionTarget : undefined} tabIndex={-1}>
      <p className="text-[12px] text-secondary" role="status">{COPY.staleLook}</p>
      {onRetryStaleLook ? <button className={PRIMARY} disabled={busy} onClick={onRetryStaleLook} type="button">{COPY.retryStaleLook}</button>
        : staleLookUnavailable ? <p className="text-[12px] text-secondary">{COPY.retryUnavailable}</p> : null}
    </div> : null}
    {stopped ? <p className="text-[12px] text-secondary" ref={initialSection === 'stopped' ? setSectionTarget : undefined} tabIndex={-1}>{COPY.runStopped(done, total)}</p> : null}
    {terminal && !actions && (changed.length > 0 || kept > 0) ? <p className="text-[12px] text-secondary">{COPY.keepUnavailable}</p> : null}
    {prepared.length ? <section aria-labelledby="method-review-prepared" className="grid gap-2">
      <h4 className="text-[13px] font-semibold text-primary" id="method-review-prepared" ref={initialSection === 'ready' ? setSectionTarget : undefined} tabIndex={-1}>
        {preparedHeading}
      </h4>
      <ul className="grid items-start gap-3 md:grid-cols-2 lg:grid-cols-3">
        {prepared.map(row => {
          const title = refs.get(row.documentRefId)?.title ?? row.documentRefId;
          const comparison = previews.get(row.ordinal);
          const refusal = refusals.get(row.ordinal);
          const checking = row.state === 'changed' && awaitingCheck(row.ordinal);
          const message = refusal ? COPY.keepOutcome[refusal] : messages.get(row.ordinal);
          const needsEditor = refusal === 'keep-storage' || refusal === 'versions-full'
            || message === COPY.keepOutcome['keep-storage'] || message === COPY.keepOutcome['versions-full']
            || message === COPY.undoOutcome.edited || message === COPY.undoOutcome['editor-check'] || message === COPY.undoOutcome['close-editor'];
          return <li className={CARD} data-project-method-result={row.documentRefId} data-project-method-result-state={row.state}
            data-project-method-keep-refusal={refusal ?? undefined} data-project-method-keep-checking={checking || undefined} key={row.ordinal}>
            <ProjectMethodComparison afterFallback={comparison === null ? COPY.previewUnavailable : COPY.loadingPreview} comparison={comparison ?? null} title={title} />
            <div className="flex min-h-8 flex-wrap items-center gap-2">
              {row.state === 'changed' && terminal && actions && !refusal
                ? <button className={PRIMARY} disabled={busy || checking} onClick={() => void keep([row.ordinal])} type="button">{COPY.keep}</button> : null}
              {refusal === 'keep-storage' && actions
                ? <button className={BUTTON} disabled={busy} onClick={() => {
                  refreshHeadroom();
                  checkCapacity(row.ordinal);
                }} type="button">{COPY.checkAgain}</button> : null}
              {row.state === 'kept' ? <>
                <span className="text-[12px] font-medium text-primary">{COPY.kept}</span>
                {terminal && actions ? <button className={BUTTON} disabled={busy} onClick={() => void undo(row.ordinal)} type="button">{COPY.undo}</button> : null}
              </> : null}
              {row.state === 'undone' ? <span className="text-[12px] text-secondary">{COPY.undone}</span> : null}
              {needsEditor ? openEditor(row) : null}
            </div>
            {message && message !== COPY.kept && message !== COPY.undone && <p className="text-[12px] text-secondary" role="status">{message}</p>}
          </li>;
        })}
      </ul>
    </section> : null}
    {checks.length ? <section aria-labelledby="method-review-checks" className="grid gap-2">
      <h4 className="text-[13px] font-semibold text-primary" id="method-review-checks" ref={initialSection === 'checks' ? setSectionTarget : undefined} tabIndex={-1}>{COPY.checksSection(checks.length)}</h4>
      <ul className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">{checks.map(checkCard)}</ul>
    </section> : null}
    {pending.length ? <ul className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">{pending.map(checkCard)}</ul> : null}
    {footerHost ? createPortal(<div className="flex w-full flex-wrap items-center justify-between gap-3" data-project-method-review-footer="true">
      <div className="flex flex-wrap items-center gap-3">
        {terminal && !staleLook && onChangeSettings ? <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button aria-describedby="method-review-rerun-help" className="focus-ring min-h-8 rounded px-1 text-[12px] text-secondary underline underline-offset-2 hover:text-primary disabled:opacity-50"
            disabled={busy} onClick={onChangeSettings} type="button">{COPY.changeSettings}</button>
          <span className="text-[11px] text-secondary" id="method-review-rerun-help">{COPY.changeSettingsHelp}</span>
        </div> : null}
        {activity ? <span className="text-[12px] text-secondary" data-project-method-activity={activity.kind} role="status">{activity.kind === 'undo'
          ? COPY.undoing : activity.total === 1 ? COPY.keeping : COPY.keepProgress(activity.done, activity.total)}</span> : null}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {terminal && spaceExcluded > 0 ? <p className="text-[12px] text-secondary" role="status">{COPY.bulkStorageFit(passing.length, passing.length + spaceExcluded)}</p> : null}
        {terminal ? <p className="pr-1 text-[12px] tabular-nums text-primary" role="status">{COPY.keptCount(kept, prepared.length)}</p> : null}
        {terminal && actions && prepared.length > 0 ? <button className={PRIMARY} disabled={busy || passing.length === 0 || changed.some(awaitingCheck)}
          onClick={() => void keep(passing)} type="button">{COPY.keepPassing(passing.length)}</button> : null}
        <button className={BUTTON} disabled={busy} onClick={onDone} type="button">{COPY.done}</button>
      </div>
    </div>, footerHost) : null}
  </section>;
}
