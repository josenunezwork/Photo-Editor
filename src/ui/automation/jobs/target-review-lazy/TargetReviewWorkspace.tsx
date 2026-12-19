import { useId, useState } from 'react';
import { Select } from '@/ui/primitives/Select';
import { LayoutGrid, Table as TableIcon } from 'lucide-react';
import type { BatchResultPreviewRecord } from '@/lib/automation/project/jobs/batchResultPreviews';
import type { AutomationJobTargetResultsSnapshot } from '@/lib/automation/project/jobs/targetResultsSnapshot';
import type { BatchTargetNativeSource } from '@/ui/automation/jobs/useAutomationJobTargetResults';
import { BatchTargetResultsGrid } from './BatchTargetResultsGrid';
import {
  automationJobTargetResultReason,
} from '@/ui/automation/jobs/automationJobTargetResultsCopy';
import { TARGET_RESULTS_REVIEW_COPY, automationJobTargetResultStatus, automationJobTargetResultsPageSummary } from './targetResultsLabels';
import { automationJobTargetResultNeedsReview } from '@/ui/automation/jobs/automationJobTargetResults';
import {
  TARGET_REVIEW_FILTERS,
  TARGET_REVIEW_QUERY_LIMIT,
  createTargetReviewPredicate,
  targetReviewOrdinalPage,
  targetReviewPage,
  type TargetReviewCriteria,
} from './targetReviewModel';
import {
  TARGET_REVIEW_COPY,
  targetReviewFilterLabel,
  targetReviewMatchingSummary,
  targetReviewOrdinalLocated,
} from './targetReviewCopy';

interface TargetReviewWorkspaceProps {
  readonly initialFilter?: TargetReviewCriteria['filter'];
  readonly snapshot: AutomationJobTargetResultsSnapshot;
  readonly previews?: ReadonlyMap<number, BatchResultPreviewRecord>;
  readonly fallbackBeforeUrls?: ReadonlyMap<number, string>;
  readonly targetSources?: ReadonlyMap<number, BatchTargetNativeSource>;
  readonly loading: boolean;
  readonly onCloseReview?: () => void;
  readonly onDownloadMatching: (snapshot: AutomationJobTargetResultsSnapshot, criteria: TargetReviewCriteria) => Promise<void>;
  readonly onSelectMatchingInProject?: (ordinals: readonly number[]) => void;
}

const CONTROL_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-8 items-center justify-center gap-2 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

/** Investigation retains one snapshot witness and scalar criteria, never a second target collection. */
export function TargetReviewWorkspace({ initialFilter = 'all', snapshot, previews, fallbackBeforeUrls, targetSources, loading, onCloseReview, onDownloadMatching, onSelectMatchingInProject }: TargetReviewWorkspaceProps) {
  const copy = TARGET_REVIEW_COPY;
  const basicCopy = TARGET_RESULTS_REVIEW_COPY;
  const id = useId();
  const [criteria, setCriteria] = useState<TargetReviewCriteria>({ query: '', filter: initialFilter });
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [position, setPosition] = useState({ witness: new WeakRef(snapshot), page: 0, anchor: snapshot.rows[0]?.ordinal,
    announcement: null as string | null });
  const [ordinalInput, setOrdinalInput] = useState('');
  const [navigationFeedback, setNavigationFeedback] = useState<string | null>(null);
  const page = targetReviewPage(snapshot, criteria, position.page,
    position.witness.deref() === snapshot ? undefined : position.anchor);
  if (position.witness.deref() !== snapshot) {
    setPosition({ witness: new WeakRef(snapshot), page: page.page, anchor: page.rows[0]?.ordinal,
      announcement: position.anchor !== undefined && !page.anchorMatched
        ? page.rowCount === 0 ? basicCopy.refreshNoMatches : basicCopy.refreshPositionChanged : null });
  }

  const changeCriteria = (next: TargetReviewCriteria) => {
    setCriteria(next);
    setPosition({ witness: new WeakRef(snapshot), page: 0, anchor: targetReviewPage(snapshot, next, 0).rows[0]?.ordinal, announcement: null });
    setNavigationFeedback(null);
  };
  const goToPage = (next: number) => {
    const nextPage = targetReviewPage(snapshot, criteria, next);
    setPosition({ witness: new WeakRef(snapshot), page: nextPage.page, anchor: nextPage.rows[0]?.ordinal, announcement: null });
    setNavigationFeedback(null);
  };
  const goToOrdinal = () => {
    const nextPage = targetReviewOrdinalPage(snapshot, criteria, ordinalInput);
    if (nextPage === null) { setNavigationFeedback(copy.ordinalUnavailable); return; }
    goToPage(nextPage);
    setNavigationFeedback(targetReviewOrdinalLocated(Number(ordinalInput)));
  };

  return <section aria-label={copy.title} className="space-y-2">
    <p className="sr-only" id={`${id}-scope`}>{copy.scope}</p>
    <div className="flex flex-wrap items-end gap-2">
      <label className="inline-flex w-64 max-w-full flex-col gap-1">
        <span>{copy.search}</span>
        <input aria-describedby={`${id}-scope`} className="control-field focus-ring min-h-8 w-full rounded bg-control-fill px-3 text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
          maxLength={TARGET_REVIEW_QUERY_LIMIT} onChange={(event) => changeCriteria({ ...criteria, query: event.currentTarget.value })}
          placeholder={copy.searchPlaceholder} type="search" value={criteria.query} />
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        <span>{copy.filter}</span>
        <Select className="min-h-8 max-w-full" describedBy={`${id}-outcomes`} label={copy.filter}
          onChange={(next) => {
            const filter = TARGET_REVIEW_FILTERS.find((candidate) => candidate === next);
            if (filter) changeCriteria({ ...criteria, filter });
          }} options={TARGET_REVIEW_FILTERS.map((filter) => ({ value: filter, label: targetReviewFilterLabel(filter) }))} value={criteria.filter} />
      </div>
      <button className={CONTROL_CLASS} disabled={criteria.query.length === 0} onClick={() => changeCriteria({ ...criteria, query: '' })} type="button">{copy.clearSearch}</button>
      <button className={CONTROL_CLASS} disabled={criteria.query.length === 0 && criteria.filter === 'all'} onClick={() => changeCriteria({ query: '', filter: 'all' })} type="button">{copy.returnToAll}</button>
      <p className="sr-only" id={`${id}-outcomes`}>{copy.literalOutcomes}</p>
      <label className="flex min-w-0 flex-col gap-1">
        <span>{copy.ordinal}</span>
        <input aria-describedby={`${id}-ordinal-help`} className="control-field focus-ring min-h-8 w-28 max-w-full rounded bg-control-fill px-3 tabular-nums text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
          inputMode="numeric" maxLength={5} onChange={(event) => { setOrdinalInput(event.currentTarget.value); setNavigationFeedback(null); }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault(); goToOrdinal();
            }
          }}
          placeholder={copy.ordinalPlaceholder} type="text" value={ordinalInput} />
      </label>
      <button className={CONTROL_CLASS} disabled={ordinalInput.length === 0} onClick={goToOrdinal} type="button">{copy.goToOrdinal}</button>
    </div>
    <p className="sr-only" id={`${id}-ordinal-help`}>{copy.ordinalHelp}</p>
    {navigationFeedback ? <p role="status">{navigationFeedback}</p> : null}
    {position.announcement ? <p role="status">{position.announcement}</p> : null}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-secondary" role="status">{targetReviewMatchingSummary(page.rowCount, snapshot.rows.length)}</p>
      <div className="flex flex-wrap items-center gap-2">
        {onSelectMatchingInProject ? (
          <button
            className={CONTROL_CLASS}
            disabled={loading || page.rowCount === 0}
            onClick={() => {
              const predicate = createTargetReviewPredicate(criteria);
              onSelectMatchingInProject(snapshot.rows.filter(predicate).map((row) => row.ordinal));
            }}
            type="button"
          >
            {copy.selectMatchingInProject}
          </button>
        ) : null}
        <button className={CONTROL_CLASS} disabled={loading || page.rowCount === 0}
          onClick={() => { void onDownloadMatching(snapshot, criteria); }} type="button">{copy.downloadMatching}</button>
      </div>
      <div aria-label={basicCopy.viewModeLabel} className="inline-flex items-center gap-1 rounded bg-inset p-0.5" role="group">
        <button
          aria-pressed={viewMode === 'grid'}
          className={`focus-ring inline-flex min-h-8 items-center gap-1.5 rounded px-2.5 text-[12px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11 ${viewMode === 'grid' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
          onClick={() => setViewMode('grid')}
          type="button"
        >
          <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5" />
          {basicCopy.gridView}
        </button>
        <button
          aria-pressed={viewMode === 'table'}
          className={`focus-ring inline-flex min-h-8 items-center gap-1.5 rounded px-2.5 text-[12px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11 ${viewMode === 'table' ? 'bg-panel-raised font-medium' : 'text-secondary'}`}
          onClick={() => setViewMode('table')}
          type="button"
        >
          <TableIcon aria-hidden="true" className="h-3.5 w-3.5" />
          {basicCopy.tableView}
        </button>
      </div>
    </div>
    <p aria-live="polite" className="text-secondary">{automationJobTargetResultsPageSummary(page.page, page.pageCount, page.rowCount)}</p>
    {page.rows.length === 0 ? <p className="rounded border border-dashed border-border p-3 text-secondary">{copy.noMatches}</p>
      : viewMode === 'grid' ? (
        <BatchTargetResultsGrid
          fallbackBeforeUrls={fallbackBeforeUrls}
          previews={previews}
          onCloseReview={onCloseReview}
          rows={page.rows}
          targetSources={targetSources}
        />
      ) : <div aria-label={basicCopy.title} className="max-h-[45dvh] overflow-auto rounded border border-border" role="region" tabIndex={0}>
        <table className="w-full min-w-[640px] border-collapse text-left text-[11px]">
          <thead className="bg-panel-raised text-secondary"><tr>
            {[basicCopy.ordinal, basicCopy.name, basicCopy.status, basicCopy.downloads, basicCopy.reason].map((label) => <th className="p-2 font-medium" key={label} scope="col">{label}</th>)}
          </tr></thead>
          <tbody>{page.rows.map((row) => <tr className="border-t border-border" key={row.ordinal}>
            <th className={`p-2 align-top font-normal tabular-nums ${automationJobTargetResultNeedsReview(row) ? 'border-l-2 border-warn' : ''}`} scope="row">{(row.ordinal + 1).toLocaleString()}</th>
            <td className="max-w-[220px] break-words p-2 align-top text-primary">{row.name}</td>
            <td className="p-2 align-top text-primary">{automationJobTargetResultStatus(row)}</td>
            <td className="p-2 align-top tabular-nums text-secondary">{row.downloadRequestCount === null ? basicCopy.unavailable : row.downloadRequestCount.toLocaleString()}</td>
            <td className="max-w-[320px] break-words p-2 align-top text-secondary">{automationJobTargetResultReason(row)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    <nav aria-label={basicCopy.title} className="flex flex-wrap items-center justify-between gap-2">
      <button className={CONTROL_CLASS} disabled={page.page === 0} onClick={() => goToPage(page.page - 1)} type="button">{basicCopy.previous}</button>
      <button className={CONTROL_CLASS} disabled={page.page >= page.pageCount - 1} onClick={() => goToPage(page.page + 1)} type="button">{basicCopy.next}</button>
    </nav>
  </section>;
}
