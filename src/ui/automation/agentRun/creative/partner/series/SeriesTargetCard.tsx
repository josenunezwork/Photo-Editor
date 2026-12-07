import { useId } from 'react';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { SERIES_COPY as COPY, seriesTargetLabel } from './seriesCopy';
import { seriesStatusCopy, type SeriesTargetView } from './seriesView';

export function SeriesTargetCard({ target, targetControlsDisabled = false, onSelect, onInspect }: {
  readonly target: SeriesTargetView;
  readonly targetControlsDisabled?: boolean;
  readonly onSelect: (documentRefId: string, selected: boolean) => void;
  readonly onInspect: (documentRefId: string) => void;
}) {
  const id = useId();
  return <article aria-labelledby={id} className="min-w-0 rounded border border-border bg-panel p-3 text-[12px] text-primary">
    <LibraryThumbnailImage value={target.thumbnailUrl} fallback={null} wrapperClassName="block" className="mb-2 aspect-[4/3] w-full rounded object-contain" />
    <h4 id={id} className="break-words font-medium">{target.name}</h4>
    <p className="break-words text-secondary">{target.sourceLabel}</p>
    <p className="mt-2">{seriesStatusCopy(target.status)}</p>
    {target.exampleName ? <p className="break-words text-secondary">{COPY.example}: {target.exampleName}</p> : null}
    {target.changeSummary ? <p className="break-words text-secondary">{target.changeSummary}</p> : null}
    {target.reason ? <p className="break-words text-secondary">{target.reason}</p> : null}
    {target.canSelect ? <label className="mt-2 flex min-h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center gap-2">
      <input type="checkbox" className="focus-ring h-4 w-4" checked={target.selected}
        disabled={targetControlsDisabled} aria-label={seriesTargetLabel(COPY.select, target.name)} onChange={event => onSelect(target.documentRefId, event.target.checked)} />{COPY.select}
    </label> : null}
    {target.canInspect ? <button type="button" className="focus-ring mt-2 min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 w-full rounded border border-control px-2 hover:bg-hover"
      disabled={targetControlsDisabled} aria-label={seriesTargetLabel(COPY.inspect, target.name)} onClick={() => onInspect(target.documentRefId)}>{COPY.inspect}</button> : null}
  </article>;
}
