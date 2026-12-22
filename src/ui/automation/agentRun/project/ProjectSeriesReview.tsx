import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectSeriesReviewDecisionRequestV1, ProjectSeriesReviewDecisionResultV1, ProjectSeriesReviewLoadResultV1 } from '@/lib/automation/agent/project/projectSeriesReview';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { PROJECT_SERIES_CATEGORY_COPY, PROJECT_SERIES_FINDING_COPY, PROJECT_SERIES_REVIEW_COPY as COPY } from './projectSeriesCopy';
import { projectSeriesReviewRowsV1 } from './projectSeriesReviewModel';

export interface ProjectSeriesReviewProps {
  readonly jobId: string;
  readonly loadItems: () => Promise<ProjectSeriesReviewLoadResultV1>;
  readonly readProject: () => LibraryProject | null;
  readonly onDecision: (request: ProjectSeriesReviewDecisionRequestV1) => Promise<ProjectSeriesReviewDecisionResultV1>;
}

type ReviewState = { readonly jobId: string; readonly result: ProjectSeriesReviewLoadResultV1; readonly project: LibraryProject | null };
type Comparison = { readonly key: string; readonly before: string | null; readonly after: string | null; readonly settled: boolean };

/** Explicit review only. All mutations, journal recovery and atomic checks belong to the injected runtime. */
export function ProjectSeriesReview({ jobId, loadItems, readProject, onDecision }: ProjectSeriesReviewProps): JSX.Element {
  const [review, setReview] = useState<ReviewState | null>(null);
  const [selectedOrdinal, setSelectedOrdinal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [needsReconciliation, setNeedsReconciliation] = useState(false);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const loadGeneration = useRef(0);
  const actionPending = useRef(false);
  const mountedJob = useRef(jobId);
  mountedJob.current = jobId;

  const refresh = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setLoading(true);
    try {
      const result = await loadItems();
      if (generation !== loadGeneration.current || mountedJob.current !== jobId) return;
      if (result.items.length > 23 || result.items.some((item) => item.jobId !== jobId)
        || new Set(result.items.map((item) => item.ordinal)).size !== result.items.length) throw new Error('Invalid series items.');
      setReview({ jobId, result, project: readProject() });
      setNeedsReconciliation(false);
    } catch {
      if (generation !== loadGeneration.current || mountedJob.current !== jobId) return;
      setReview(null); setMessage(COPY.failed);
    } finally {
      if (generation === loadGeneration.current && mountedJob.current === jobId) setLoading(false);
    }
  }, [jobId, loadItems, readProject]);

  useEffect(() => {
    setSelectedOrdinal(null); setMessage(null);
    void refresh();
    return () => { loadGeneration.current += 1; };
  }, [refresh]);
  const current = review?.jobId === jobId ? review : null;
  const rows = useMemo(() => projectSeriesReviewRowsV1(current?.result.items ?? [], current?.project ?? null), [current]);
  const selected = rows.find((row) => row.item.ordinal === selectedOrdinal) ?? rows[0] ?? null;
  const comparisonKey = selected ? `${jobId}:${selected.item.ordinal}:${selected.beforeTileId ?? ''}:${selected.afterTileId ?? ''}` : '';
  const beforeTileId = selected?.incomplete ? undefined : selected?.beforeTileId;
  const afterTileId = selected?.incomplete ? undefined : selected?.afterTileId;

  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    const release = () => { for (const url of urls.splice(0)) URL.revokeObjectURL(url); };
    setComparison({ key: comparisonKey, before: null, after: null, settled: false });
    void (async () => {
      try {
        const { loadProjectSeriesComparisonUrlV1 } = await import('./projectSeriesRehearsalAdapter');
        const before = beforeTileId ? await loadProjectSeriesComparisonUrlV1(beforeTileId) : null;
        if (before) urls.push(before);
        if (!alive) { release(); return; }
        const after = afterTileId ? await loadProjectSeriesComparisonUrlV1(afterTileId) : null;
        if (after) urls.push(after);
        if (alive) setComparison({ key: comparisonKey, before, after, settled: true });
        else release();
      } catch {
        if (alive) setComparison({ key: comparisonKey, before: null, after: null, settled: true });
      }
    })();
    return () => { alive = false; release(); };
  }, [comparisonKey, beforeTileId, afterTileId]);
  const shownComparison = comparison?.key === comparisonKey ? comparison : null;

  const decide = async (decision: 'kept' | 'put-back') => {
    if (!selected?.expectation || !selected.item.libraryVersion || actionPending.current || loading
      || needsReconciliation || !shownComparison?.before || !shownComparison.after) return;
    actionPending.current = true; setPending(true); setMessage(null);
    try {
      const result = await onDecision({ jobId, ordinal: selected.item.ordinal, decision,
        expectedReceipt: { ...selected.item.libraryVersion }, expectedLibrary: { ...selected.expectation } });
      if (mountedJob.current !== jobId) return;
      setMessage(COPY[result.status]);
      await refresh();
    } catch {
      if (mountedJob.current === jobId) { setMessage(COPY.uncertain); setNeedsReconciliation(true); }
    } finally {
      actionPending.current = false;
      if (mountedJob.current === jobId) setPending(false);
    }
  };

  return <section aria-label={COPY.heading} className="mt-3 rounded border border-border bg-panel p-3" data-testid="project-series-review">
    <h3 className="text-[13px] font-medium text-primary">{COPY.heading}</h3>
    <p className="mt-1 text-[12px] leading-5 text-secondary">{COPY.introduction}</p>
    <button className="btn btn-quiet focus-ring mo-press mt-2 min-h-7 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" aria-disabled={loading || pending || undefined} onClick={() => { if (!loading && !pending) void refresh(); }} type="button">{COPY.refresh}</button>
    {loading ? <p className="mt-2 text-[12px] text-secondary" role="status">{COPY.loading}</p> : null}
    {current && current.result.corruptCount > 0 ? <p className="mt-2 rounded border border-warn-border bg-warn-surface p-2 text-[12px] text-primary">{COPY.corrupt(current.result.corruptCount)}</p> : null}
    {!loading && current && rows.length === 0 ? <p className="mt-2 text-[12px] text-secondary">{COPY.empty}</p> : null}
    <ol aria-label={COPY.results} className="mt-2 max-h-56 space-y-1 overflow-y-auto">
      {rows.map((row) => {
        const title = row.title ?? COPY.target(row.item.ordinal);
        return <li key={row.item.ordinal}><button aria-label={COPY.inspect(title)} aria-pressed={selected?.item.ordinal === row.item.ordinal} className="focus-ring min-h-7 w-full rounded border border-border px-2 py-1.5 text-left text-[12px] text-primary hover:bg-hover disabled:opacity-dim aria-disabled:cursor-not-allowed aria-disabled:opacity-dim [@media(pointer:coarse)]:min-h-11" aria-disabled={pending || undefined} onClick={() => { if (!pending) setSelectedOrdinal(row.item.ordinal); }} type="button">
          <span className="block break-words">{title}</span><span className="block text-[11px] text-secondary">{row.incomplete ? COPY[`${row.incomplete}Label`] : PROJECT_SERIES_CATEGORY_COPY[row.category]}</span>
        </button></li>;
      })}
    </ol>
    {selected ? <div className="mt-3 border-t border-border pt-3">
      <h4 className="text-[12px] font-medium text-primary">{selected.title ?? COPY.target(selected.item.ordinal)}</h4>
      {selected.incomplete ? <p className="mt-2 text-[12px] text-secondary">{COPY[selected.incomplete]}</p> : null}
      {!selected.incomplete && selected.category === 'not-fully-measured' ? <p className="mt-1 text-[12px] text-secondary">{COPY.unknown}</p> : null}
      <ul className="mt-1 space-y-1 text-[12px] text-secondary">{selected.item.criticReceipt?.deltas.map((delta) => <li key={delta.criticId}>{PROJECT_SERIES_FINDING_COPY[delta.criticId]}</li>)}</ul>
      {!selected.incomplete ? <><div aria-label={COPY.comparison} className="mt-2 grid grid-cols-2 gap-2" role="group">
        {([{ label: COPY.before, url: shownComparison?.before }, { label: COPY.after, url: shownComparison?.after }]).map((face) => <figure key={face.label}>
          {face.url ? <img alt={face.label} className="aspect-square w-full rounded border border-border object-contain" src={face.url} /> : null}
          <figcaption className="mt-1 text-[11px] text-secondary">{face.label}</figcaption>
        </figure>)}
      </div>
      <p className="mt-2 text-[11px] leading-5 text-secondary">{!shownComparison?.settled ? COPY.previewLoading : !shownComparison.before || !shownComparison.after ? COPY.previewUnavailable : COPY.previewCaveat}</p>
      </> : null}
      {selected.item.libraryReviewJournal && selected.item.libraryReviewJournal.state !== 'settled' ? <p className="mt-2 rounded border border-warn-border bg-warn-surface p-2 text-[12px] text-primary">{COPY.recovery}</p> : null}
      {selected.item.libraryVersion?.state === 'put-back' ? <p className="mt-2 text-[12px] text-secondary">{COPY.putBackAlready}</p>
        : !selected.incomplete && (!selected.item.libraryReviewJournal || selected.item.libraryReviewJournal.state === 'settled') && !selected.expectation ? <p className="mt-2 text-[12px] text-secondary">{COPY.laterWork}</p> : null}
      {selected.item.reviewDecision === 'kept' ? <p className="mt-2 text-[12px] text-secondary">{COPY.keptAlready}</p> : null}
      {!selected.incomplete ? <><p className="mt-2 text-[11px] leading-5 text-secondary">{COPY.restoreBoundary}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn btn-solid focus-ring mo-press min-h-7 flex-1 rounded border border-action-border bg-action px-2 text-[12px] font-medium text-on-action hover:bg-action-hover [@media(pointer:coarse)]:min-h-11" aria-disabled={pending || loading || undefined} disabled={needsReconciliation || !selected.expectation || !shownComparison?.before || !shownComparison.after || selected.item.reviewDecision === 'kept'} onClick={() => void decide('kept')} type="button"><SteadyLabel busy={pending} rest={COPY.keep} working={COPY.saving} /></button>
        <button className="btn btn-quiet focus-ring mo-press min-h-7 flex-1 rounded border border-transparent bg-button-fill px-2 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11" aria-disabled={pending || loading || undefined} disabled={needsReconciliation || !selected.expectation || !shownComparison?.before || !shownComparison.after} onClick={() => void decide('put-back')} type="button">{COPY.putBack}</button>
      </div></> : null}
    </div> : null}
    {message ? <p className="mt-2 text-[12px] text-secondary" role="status">{message}</p> : null}
  </section>;
}
