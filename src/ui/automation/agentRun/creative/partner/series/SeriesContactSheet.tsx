import { SeriesTargetCard } from './SeriesTargetCard';
import { filterSeriesTargets, type SeriesFilter, type SeriesTargetView } from './seriesView';
import { SERIES_COPY as COPY } from './seriesCopy';
export function SeriesContactSheet({ targets, filter, targetControlsDisabled = false, onFilter, onSelect, onInspect }: {
  readonly targets: readonly SeriesTargetView[]; readonly filter: SeriesFilter;
  readonly targetControlsDisabled?: boolean;
  readonly onFilter: (filter: SeriesFilter) => void;
  readonly onSelect: (id: string, selected: boolean) => void;
  readonly onInspect: (id: string) => void;
}) {
  const filters: readonly SeriesFilter[] = ['all', 'attention', 'changed', 'unchanged', 'excluded'];
  return <div className="cq-inline grid min-w-0 gap-3">
    <div className="flex flex-wrap gap-2" role="group" aria-label={COPY.title}>
      {filters.map(value => <button key={value} type="button" aria-pressed={filter === value}
        className="btn focus-ring mo-press numeric min-h-7 [@media(pointer:coarse)]:min-h-11 rounded border border-transparent bg-transparent px-2.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary aria-pressed:hover:bg-accent-surface-strong [@media(prefers-contrast:more)]:aria-pressed:border-control"
        onClick={() => onFilter(value)}>{COPY[value]} ({filterSeriesTargets(targets, value).length})</button>)}
    </div>
    <div className="cq-grid-thumbs grid min-w-0 grid-cols-1 gap-3">
      {filterSeriesTargets(targets, filter).map(target => <SeriesTargetCard key={target.documentRefId} target={target} targetControlsDisabled={targetControlsDisabled} onSelect={onSelect} onInspect={onInspect} />)}
    </div>
  </div>;
}
