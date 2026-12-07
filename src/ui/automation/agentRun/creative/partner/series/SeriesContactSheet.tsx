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
  return <div className="grid min-w-0 gap-3">
    <div className="flex flex-wrap gap-2" role="group" aria-label={COPY.title}>
      {filters.map(value => <button key={value} type="button" aria-pressed={filter === value}
        className="focus-ring min-h-7 [@media(pointer:coarse)]:min-h-11 rounded border border-control px-3 text-[12px] text-primary hover:bg-hover aria-pressed:bg-active"
        onClick={() => onFilter(value)}>{COPY[value]} ({filterSeriesTargets(targets, value).length})</button>)}
    </div>
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
      {filterSeriesTargets(targets, filter).map(target => <SeriesTargetCard key={target.documentRefId} target={target} targetControlsDisabled={targetControlsDisabled} onSelect={onSelect} onInspect={onInspect} />)}
    </div>
  </div>;
}
