import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { keepProjectMethodResults, reconcileProjectMethodUndo, undoProjectMethodResult, type ProjectMethodKeepOutcome } from '@/lib/automation/project/jobs/projectMethodKeep';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { planMethodEscalation } from '@/lib/automation/generalImage/methodEscalation';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { passingOrdinals, projectMethodExceptions, projectMethodResultRows, type ProjectMethodResultRow } from './projectMethodFlow';
import { projectMethodKeepPorts } from './projectMethodKeepHost';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { downscaleRgba, RgbaView, type RgbaPixels } from './RgbaView';
import { BUTTON, PRIMARY } from './projectMethodsStyles';
import { readProjectMethodPointSource, stageProjectMethodPoint } from './projectMethodPoint';

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'interrupted', 'paused']);
const CENTRE = { x: 0.5, y: 0.5 };
const ARROW_OFFSET: Readonly<Record<string, { x: number; y: number }>> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
};
const clampPoint = (value: number) => Math.max(0, Math.min(1, value));

/** One engine request for one photo may spend at most what the person allowed one engine task; null when not set. */
function enginePerPhotoCapMicros(): number | null {
  const setup = generalImageSessionSetup.get();
  return setup ? setup.maxModelCostMicros + (setup.allowImageServices ? setup.maxImageCostMicros : 0) : null;
}

interface ProjectMethodReviewProps {
  readonly jobId: string; readonly project: LibraryProject; readonly actions: CanvasActions | null;
  readonly onOpenInAsk?: (documentRefIds: readonly string[]) => void; readonly onRunAgain?: () => void;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onChangeSettings?: () => void;
}

/**
 * Results stay detached until Keep. Selecting a photo only marks it for Keep; pointing to a product stages a local
 * repair, and opening it in Ask sends nothing by itself. Sending the exceptions to the engine is the same
 * handoff for exactly those photos: Ask's own sharing choice and limit decide whether anything leaves the device.
 */
export function ProjectMethodReview(props: ProjectMethodReviewProps) {
  return <ReviewJob key={props.jobId} {...props} />;
}

function ReviewJob({ jobId, project, actions, onOpenInAsk, onRunAgain, onOpenInEditor, onChangeSettings }: ProjectMethodReviewProps) {
  const perPhotoCapMicros = useSyncExternalStore(generalImageSessionSetup.subscribe, enginePerPhotoCapMicros);
  const job = useAutomationJobsStore(state => state.jobs.find(item => item.id === jobId) ?? null);
  const [rows, setRows] = useState<readonly ProjectMethodResultRow[]>([]);
  const [previews, setPreviews] = useState<ReadonlyMap<number, { before: RgbaPixels; after: RgbaPixels } | null>>(new Map());
  const [showBefore, setShowBefore] = useState<ReadonlySet<number>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [activity, setActivity] = useState<{ kind: 'keep'; done: number; total: number } | { kind: 'undo' } | null>(null);
  const busy = activity !== null;
  const [messages, setMessages] = useState<ReadonlyMap<number, string>>(new Map());
  const [picker, setPicker] = useState<{ ordinal: number; pixels: RgbaPixels; point: typeof CENTRE } | null>(null);
  const [pointBusy, setPointBusy] = useState(false);
  const pointRequest = useRef<AbortController | null>(null);
  const pickerButton = useRef<HTMLButtonElement>(null);
  const pickerOrdinal = picker?.ordinal;
  useEffect(() => () => pointRequest.current?.abort(), []);
  useEffect(() => { if (pickerOrdinal !== undefined) pickerButton.current?.focus(); }, [pickerOrdinal]);
  const loading = useRef(new Set<number>());
  const refreshVersion = useRef(0);
  const terminal = job ? TERMINAL.has(job.status) && !job.lease : false;

  const refresh = useCallback(async (recoverUndo = false) => {
    const version = ++refreshVersion.current;
    const latest = useAutomationJobsStore.getState().jobs.find(item => item.id === jobId);
    const finished = latest && TERMINAL.has(latest.status) && !latest.lease;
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
    // One staged candidate at a time; only a small display copy is retained.
    const next = rows.find(row => (row.state === 'changed' || row.state === 'kept' || row.state === 'undone') && !previews.has(row.ordinal) && !loading.current.has(row.ordinal));
    if (!next) return;
    loading.current.add(next.ordinal);
    void (async () => {
      const record = await automationJobsDatabase.readMethodCandidate(jobId, next.ordinal).catch(() => null);
      if (record) {
        const before = downscaleRgba(record.candidate.source, 360);
        const after = downscaleRgba(record.candidate.preview, 360);
        setPreviews(current => new Map(current).set(next.ordinal, { before, after }));
      }
      else setPreviews(current => new Map(current).set(next.ordinal, null));
    })();
  }, [jobId, rows, previews]);

  const changed = rows.filter(row => row.state === 'changed').length, needsCheck = rows.filter(row => row.state === 'needs-check').length;
  const passing = passingOrdinals(rows);
  const exceptions = projectMethodExceptions(rows);
  const escalation = planMethodEscalation(exceptions, perPhotoCapMicros);
  const pickProduct = async (row: ProjectMethodResultRow, point?: typeof CENTRE) => {
    if (pointRequest.current || busy || !row.canPoint || job?.status !== 'succeeded' || job.lease) return;
    const request = new AbortController();
    pointRequest.current = request;
    setPointBusy(true);
    const showMessage = (message: string) => setMessages(current => new Map(current).set(row.ordinal, message));
    const target = { jobId, projectId: project.id, ordinal: row.ordinal, documentRefId: row.documentRefId };
    try {
      showMessage(COPY.pointPreparing);
      if (!point) {
        const pixels = await readProjectMethodPointSource(target, request.signal);
        if (request.signal.aborted) return;
        setPicker(pixels ? { ordinal: row.ordinal, pixels, point: CENTRE } : null);
        showMessage(pixels ? COPY.pointHelp : COPY.pointUnavailable);
      } else if (await stageProjectMethodPoint(target, point, request.signal)) {
        if (request.signal.aborted) return;
        setPicker(null);
        showMessage('');
        await refresh();
      } else if (!request.signal.aborted) {
        showMessage(COPY.pointRefused);
      }
    } catch {
      if (!request.signal.aborted) showMessage(COPY.pointUnavailable);
    } finally {
      if (pointRequest.current === request) {
        pointRequest.current = null;
        if (!request.signal.aborted) {
          setPointBusy(false);
          if (point) pickerButton.current?.focus();
        }
      }
    }
  };
  const keep = async (ordinals: readonly number[]) => {
    if (!actions || busy || !ordinals.length) return;
    setActivity({ kind: 'keep', done: 0, total: ordinals.length });
    try {
      const outcomes: readonly ProjectMethodKeepOutcome[] = await keepProjectMethodResults(jobId, ordinals, projectMethodKeepPorts(actions), async (_ordinal, _outcome, done) => {
        setActivity({ kind: 'keep', done, total: ordinals.length });
        await refresh();
      });
      setMessages(current => { const next = new Map(current); ordinals.forEach((ordinal, i) => next.set(ordinal, COPY.keepOutcome[outcomes[i] ?? 'unavailable'])); return next; });
      setSelected(new Set());
    } finally { await refresh(); setActivity(null); }
  };
  const undo = async (ordinal: number) => {
    if (!actions || busy) return;
    setActivity({ kind: 'undo' });
    try {
      const outcome = await undoProjectMethodResult(jobId, ordinal, projectMethodKeepPorts(actions));
      setMessages(current => new Map(current).set(ordinal, COPY.undoOutcome[outcome]));
    } finally { await refresh(); setActivity(null); }
  };
  const done = rows.filter(row => !row.missing && row.state !== 'pending' && row.state !== 'running').length;
  const total = job?.plan.projectMethod?.targets.length || rows.length;
  const ready = terminal;
  const progress = Math.max(done, job?.batchSummary?.nextOrdinal ?? 0);
  return <section aria-labelledby="project-method-review-title" className="grid gap-3" data-project-method-review={terminal ? 'ready' : 'running'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-[13px] font-semibold text-primary" id="project-method-review-title">{COPY.reviewTitle}</h3>
      <p aria-live="polite" className="text-[12px] text-secondary" role="status">{ready
        ? COPY.reviewSummary(done, changed, needsCheck, rows.filter(row => row.state === 'kept').length, rows.filter(row => row.state === 'undone').length)
        : total ? COPY.preparing(progress, total) : COPY.starting}</p>
    </div>
    {ready && job?.status !== 'succeeded' && done < total ? <p className="text-[12px] text-secondary">{COPY.runStopped(done, total)}</p> : null}
    {ready && !actions && (passing.length || rows.some(row => row.state === 'kept')) ? <p className="text-[12px] text-secondary">{COPY.keepUnavailable}</p> : null}
    <div className="flex flex-wrap gap-2">
      {ready && actions && selected.size > 0 ? <button className={PRIMARY} disabled={busy} onClick={() => void keep([...selected].sort((a, b) => a - b))} type="button">{COPY.keepSelected(selected.size)}</button> : null}
      {ready && actions && passing.length > 0 ? <button className={selected.size ? BUTTON : PRIMARY} disabled={busy} onClick={() => void keep(passing)} type="button">{COPY.keepPassing(passing.length)}</button> : null}
      {activity ? <span className="self-center text-[12px] text-secondary" data-project-method-activity={activity.kind} role="status">{activity.kind === 'undo'
        ? COPY.undoing : activity.total === 1 ? COPY.keeping : COPY.keepProgress(activity.done, activity.total)}</span> : null}
      {onChangeSettings && ready && needsCheck > 0 && !busy ? <button className={BUTTON} onClick={onChangeSettings} type="button">{COPY.changeSettings}</button> : null}
      {onRunAgain && ready && !busy ? <button className={BUTTON} onClick={onRunAgain} type="button">{COPY.rerun}</button> : null}
    </div>
    {terminal && exceptions.length && onOpenInAsk ? <div className="grid gap-1.5 rounded border border-border bg-panel-raised p-2" data-project-method-escalation={exceptions.length}>
      <p className="text-[12px] font-medium text-primary">{COPY.needEngine(exceptions.length)}</p>
      <p className="text-[11px] text-secondary" data-project-method-escalation-cost={escalation?.totalCapMicros ?? 'unset'}>
        {escalation ? COPY.escalationCost(escalation.requests.length, escalation.perPhotoCapMicros, escalation.totalCapMicros) : COPY.escalationNoCap}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button className={BUTTON} disabled={busy} onClick={() => onOpenInAsk(exceptions.map(e => e.photo))} type="button">{COPY.sendToEngine(exceptions.length)}</button>
        <span className="text-[11px] text-secondary">{COPY.escalationHelp}</span>
      </div>
    </div> : null}
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2" data-project-method-results="true">
      {rows.map(row => {
        const ref = project.documents.find(item => item.id === row.documentRefId);
        const title = ref?.title ?? row.documentRefId;
        const preview = previews.get(row.ordinal);
        const before = showBefore.has(row.ordinal);
        const canCompare = preview && (row.state === 'changed' || row.state === 'kept');
        const message = messages.get(row.ordinal);
        const needsEditor = message === COPY.undoOutcome.edited || message === COPY.undoOutcome['editor-check'] || message === COPY.undoOutcome['close-editor'];
        const picking = picker?.ordinal === row.ordinal && row.canPoint ? picker : null;
        const label = row.missing ? COPY.noResult : row.state === 'changed' ? COPY.changed : row.state === 'needs-check' ? COPY.needsCheck : row.state === 'kept' ? COPY.kept
          : row.state === 'undone' ? COPY.undone : row.state === 'uncertain' ? COPY.uncertain
            : terminal ? COPY.notProcessed : row.state === 'running' ? COPY.processing : COPY.waiting;
        return <li className="grid gap-1.5 rounded border border-border bg-panel-raised p-2" data-project-method-result={row.documentRefId} data-project-method-result-state={row.state} key={row.ordinal}>
          <div className="grid h-[180px] grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center overflow-hidden rounded bg-input">
            {picking ? <button aria-label={COPY.productPicker(title)} aria-describedby={`product-point-${row.ordinal}`} aria-disabled={pointBusy}
              className="focus-ring relative block cursor-crosshair overflow-hidden rounded"
              style={{ width: '100%', maxWidth: 180 * picking.pixels.width / picking.pixels.height }}
              ref={pickerButton} type="button"
              onKeyDown={event => {
                const offset = ARROW_OFFSET[event.key];
                if (!offset || pointBusy) return;
                event.preventDefault();
                const step = event.shiftKey ? 0.1 : 0.02;
                setPicker({ ...picking, point: { x: clampPoint(picking.point.x + step * offset.x), y: clampPoint(picking.point.y + step * offset.y) } });
              }}
              onClick={event => {
                if (pointBusy) return;
                const box = event.currentTarget.getBoundingClientRect();
                const point = event.detail > 0 && box.width > 0 && box.height > 0
                  ? { x: clampPoint((event.clientX - box.left) / box.width), y: clampPoint((event.clientY - box.top) / box.height) }
                  : picking.point;
                setPicker({ ...picking, point });
                void pickProduct(row, point);
              }}>
              <RgbaView className="block h-auto w-full" label={title} pixels={picking.pixels} />
              <span aria-hidden="true" className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_black]"
                style={{ left: `${picking.point.x * 100}%`, top: `${picking.point.y * 100}%` }} />
            </button> : canCompare ? <RgbaView className="h-full w-full object-contain" label={`${title} ${before ? COPY.before : COPY.after}`} pixels={before ? preview.before : preview.after} />
              : row.state === 'changed' ? <p className="px-2 text-center text-[11px] text-secondary">{preview === null ? COPY.previewUnavailable : COPY.loadingPreview}</p>
              : <LibraryThumbnailImage alt={title} className="max-h-full max-w-full object-contain" fallback={null} value={ref?.thumbnail} wrapperClassName="flex h-full w-full items-center justify-center" />}
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            {row.state === 'changed' && ready && actions ? <input aria-label={COPY.select(title)} checked={selected.has(row.ordinal)} className="h-4 w-4 shrink-0 accent-[var(--action)]" disabled={busy}
              onChange={event => { const checked = event.currentTarget.checked; setSelected(current => { const next = new Set(current); if (checked) next.add(row.ordinal); else next.delete(row.ordinal); return next; }); }} type="checkbox" /> : null}
            <span className="min-w-0 truncate text-[12px] text-primary" title={title}>{title}</span>
          </div>
          <p className={`text-[11px] ${row.state === 'needs-check' ? 'text-primary' : 'text-secondary'}`}>{label}{row.reason ? `: ${row.reason}` : ''}</p>
          {message && message !== label ? <p className="text-[11px] text-secondary" id={`product-point-${row.ordinal}`} role="status">{message}</p> : null}
          {canCompare ? <button className={BUTTON} onClick={() => setShowBefore(current => {
            const next = new Set(current); if (before) next.delete(row.ordinal); else next.add(row.ordinal); return next;
          })} type="button">{before ? COPY.compareAfter : COPY.compareBefore}</button> : null}
          {row.state === 'kept' && actions ? <button className={BUTTON} disabled={busy} onClick={() => void undo(row.ordinal)} type="button">{COPY.undo}</button> : null}
          {(row.state === 'needs-check' || needsEditor) && onOpenInEditor && ref && ref.source.kind !== 'placeholder' && !busy
            ? <button className={BUTTON} onClick={event => onOpenInEditor(row.documentRefId, event.currentTarget)} type="button">{COPY.openInEditor}</button> : null}
          {row.canPoint && job?.status === 'succeeded' && terminal && !picking ? <button className={BUTTON} disabled={busy || pointBusy} onClick={() => void pickProduct(row)} type="button">{COPY.clickProduct}</button> : null}
          {row.state === 'needs-check' && onOpenInAsk ? <button className={BUTTON} onClick={() => onOpenInAsk([row.documentRefId])} title={COPY.openInAskHelp} type="button">{COPY.openInAsk}</button> : null}
        </li>;
      })}
    </ul>
    {needsCheck && onOpenInAsk ? <p className="text-[11px] text-secondary">{COPY.openInAskHelp}</p> : null}
  </section>;
}
