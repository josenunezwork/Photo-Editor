import { useId, type ReactNode } from 'react';
import type { SeriesPreparationStateV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { SeriesContactSheet } from './SeriesContactSheet';
import { SeriesGroupReview, type SeriesGroupReviewProps } from './SeriesGroupReview';
import { SeriesKeepReview, type SeriesKeepReviewProps } from './SeriesKeepReview';
import { SeriesResultReview, type SeriesPutBackAction } from './SeriesResultReview';
import { SERIES_COPY as COPY, seriesBudgetCopy, seriesCountCopy } from './seriesCopy';
import { countSeriesTargets, projectSeriesTargets, type SeriesFilter, type SeriesPublicationPresentation, type SeriesTargetPresentation } from './seriesView';

export interface SeriesReviewPanelProps {
  readonly state: SeriesPreparationStateV1;
  readonly projectName: string;
  readonly exampleName: string;
  readonly targets: readonly SeriesTargetPresentation[];
  readonly selectedIds: readonly string[];
  readonly publications?: SeriesPublicationPresentation;
  readonly filter: SeriesFilter;
  readonly canPrepare: boolean;
  readonly canStop: boolean;
  readonly canReviewRemaining: boolean;
  readonly publicationBusy: boolean;
  readonly publicationStopping?: boolean;
  readonly targetControlsDisabled?: boolean;
  readonly partial: boolean;
  readonly blockedReason: string | null;
  readonly groupReview?: Omit<SeriesGroupReviewProps, 'targets'>;
  readonly keepReview?: Omit<SeriesKeepReviewProps, 'targets' | 'selectedIds'>;
  readonly putBackActions?: readonly SeriesPutBackAction[];
  /** Full comparison mounts only after onInspect; owning host handles source resources. */
  readonly comparison?: ReactNode;
  readonly onFilter: (filter: SeriesFilter) => void;
  readonly onSelect: (documentRefId: string, selected: boolean) => void;
  readonly onInspect: (documentRefId: string) => void;
  readonly onPrepare: () => void;
  readonly onStop: () => void;
  readonly onReviewRemaining: () => void;
  readonly onCancel: () => void;
}
const CONTROL = 'btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium leading-4 text-primary hover:bg-button-fill-hover';
export function SeriesReviewPanel(props: SeriesReviewPanelProps) {
  const id = useId();
  const targets = projectSeriesTargets(props.state, props.targets, props.selectedIds, props.publications);
  const counts = countSeriesTargets(targets);
  const stopping = props.state.status === 'stopping' || props.publicationStopping === true;
  const busy = props.state.status === 'preparing' || stopping || props.publicationBusy;
  return <section aria-labelledby={id} className="grid min-w-0 gap-4 p-3 text-primary">
    <header className="grid gap-1">
      <h2 id={id} className="text-[13px] font-medium">{COPY.title}</h2>
      <p className="break-words text-[12px] text-secondary">{props.projectName} · {COPY.example}: {props.exampleName}</p>
      <p className="text-[12px] leading-5 text-secondary">{COPY.draftConsequence}</p>
    </header>
    <p role="status" className="numeric text-[12px] leading-5">{seriesCountCopy(counts.total, counts.selected, counts.attention, counts.unchanged, counts.excluded, counts.unavailable, counts.pending, counts.saved, counts.ready)}</p>
    <p className="numeric text-[12px] text-secondary">{seriesBudgetCopy(props.state.scope.targetRefIds.length, props.state.budget.activeMillisecondsSpent)}</p>
    {!targets.length ? <p className="p-6 text-center text-[12px] text-secondary">{COPY.empty}</p> : null}
    {props.blockedReason ? <p className="text-[12px] text-secondary">{props.blockedReason}</p> : null}
    {props.groupReview ? <SeriesGroupReview {...props.groupReview} targets={targets} disabled={props.groupReview.disabled || busy} /> : null}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={CONTROL} disabled={!props.canPrepare || busy || !props.state.scope.targetRefIds.length} onClick={props.onPrepare}>{COPY.prepare}</button>
      <button type="button" className={CONTROL} disabled={!props.canStop || stopping} onClick={props.onStop}>
        <SteadyLabel busy={stopping} rest={props.publicationBusy ? COPY.stopRemaining : COPY.stopPreparing} working={COPY.stopping} /></button>
    </div>
    {busy ? <p className="text-[12px] text-secondary">{COPY.stopConsequence}</p> : null}
    <SeriesContactSheet targets={targets} filter={props.filter} targetControlsDisabled={props.targetControlsDisabled ?? false} onFilter={props.onFilter} onSelect={props.onSelect} onInspect={props.onInspect} />
    {props.comparison}
    {props.keepReview ? <SeriesKeepReview {...props.keepReview} canKeep={props.keepReview.canKeep && !busy} canReview={props.keepReview.canReview && !busy} targets={targets} selectedIds={props.selectedIds} /> : null}
    <SeriesResultReview targets={targets} partial={props.partial} putBackActions={props.putBackActions} />
    <div className="flex flex-wrap gap-2">
      <button type="button" className={CONTROL} disabled={!props.canReviewRemaining || busy} onClick={props.onReviewRemaining}>{COPY.reviewRemaining}</button>
      <button type="button" className={CONTROL} onClick={props.onCancel}>{COPY.cancel}</button>
    </div>
  </section>;
}
