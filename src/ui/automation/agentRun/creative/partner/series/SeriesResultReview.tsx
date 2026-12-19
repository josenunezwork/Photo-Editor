import { SERIES_COPY as COPY, seriesTargetLabel } from './seriesCopy';
import { seriesStatusCopy, type SeriesTargetView } from './seriesView';

export interface SeriesPutBackAction {
  readonly documentRefId: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly label?: string;
  /** Closure captures a checked, exact current-head review owned by the runtime. */
  readonly onPutBack: () => void;
}
export function SeriesResultReview({ targets, partial, putBackActions = [] }: {
  readonly targets: readonly SeriesTargetView[]; readonly partial: boolean;
  readonly putBackActions?: readonly SeriesPutBackAction[];
}) {
  const results = targets.filter(target => ['saved', 'unknown', 'put-back', 'put-back-refused', 'putting-back'].includes(target.status));
  return <div className="grid min-w-0 gap-3 text-[12px] text-primary">
    {partial ? <p className="border-l-2 border-warn pl-2">{COPY.partial}</p> : null}
    {results.map(target => {
      const action = putBackActions.find(candidate => candidate.documentRefId === target.documentRefId);
      return <article key={target.documentRefId} className="rounded bg-panel-raised p-3">
        <h3 className="break-words font-medium">{target.name}</h3><p>{seriesStatusCopy(target.status)}</p>
        {target.status === 'saved' && action ? <>
          <p className="my-2 text-secondary">{COPY.putBackConsequence}</p>
          {action.reason ? <p className="mb-2 text-secondary">{action.reason}</p> : null}
          <button type="button" disabled={!action.enabled} aria-label={seriesTargetLabel(action.label ?? COPY.putBack, target.name)}
            className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 font-medium leading-4 text-primary hover:bg-button-fill-hover"
            onClick={() => { if (action.enabled) action.onPutBack(); }}>{action.label ?? COPY.putBack}</button>
        </> : null}
      </article>;
    })}
  </div>;
}
