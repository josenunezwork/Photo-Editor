import { useId } from 'react';
import { Checkbox } from '@/ui/primitives/Checkbox';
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
  return <article aria-labelledby={id} className="min-w-0 rounded bg-panel-raised p-3 text-[12px] text-primary">
    <LibraryThumbnailImage value={target.thumbnailUrl} fallback={null} wrapperClassName="block" className="mb-2 aspect-[4/3] w-full rounded-[6px] bg-input object-contain" />
    <h4 id={id} className="break-words font-medium">{target.name}</h4>
    <p className="break-words text-secondary">{target.sourceLabel}</p>
    <p className="mt-2">{seriesStatusCopy(target.status)}</p>
    {target.exampleName ? <p className="break-words text-secondary">{COPY.example}: {target.exampleName}</p> : null}
    {target.changeSummary ? <p className="break-words text-secondary">{target.changeSummary}</p> : null}
    {target.reason ? <p className="break-words text-secondary">{target.reason}</p> : null}
    {target.canSelect ? <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" className="mt-2" checked={target.selected} label={COPY.select}
      disabled={targetControlsDisabled} aria-label={seriesTargetLabel(COPY.select, target.name)} onChange={event => onSelect(target.documentRefId, event.target.checked)} /> : null}
    {target.canInspect ? <button type="button" className="btn btn-quiet focus-ring mo-press mt-2 min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 w-full rounded border border-transparent bg-button-fill px-3 font-medium leading-4 text-primary hover:bg-button-fill-hover"
      disabled={targetControlsDisabled} aria-label={seriesTargetLabel(COPY.inspect, target.name)} onClick={() => onInspect(target.documentRefId)}>{COPY.inspect}</button> : null}
  </article>;
}
