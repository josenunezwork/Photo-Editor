import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { RadioGroup } from '@/ui/primitives/RadioGroup';
import type { CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { REGION_REVIEW_COPY as COPY, regionSupportCopy } from './regionCopy';
import { RegionRefinementControls } from './RegionRefinementControls';
import { RegionRectangleDraft, type RegionRectangleDraftHandle } from './RegionRectangleDraft';

const CONTROL = 'btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium leading-4 text-primary hover:bg-button-fill-hover';

/** Controlled decision content. The host owns composer focus and native acceptance. */
export function RegionReviewPanel({ controller, onAccepted, onCancel, onMark, onCancelMark }: {
  readonly controller: RegionReviewControllerV1;
  readonly onAccepted: (region: CreativeAssignmentRegionV1) => void;
  readonly onCancel: () => void;
  readonly onMark?: () => void;
  readonly onCancelMark?: () => boolean;
}) {
  const view = useSyncExternalStore(controller.subscribe, controller.getView, controller.getView);
  const id = useId();
  const [rectangleDirty, setRectangleDirty] = useState(false);
  const rectangleDraft = useRef<RegionRectangleDraftHandle>(null);
  const editable = view.phase === 'marking' || view.phase === 'reviewing';
  const cancel = () => { controller.cancel(); onCancel(); };
  return <section aria-labelledby={id} aria-busy={view.phase === 'accepting'} className="grid gap-3 rounded bg-panel-raised p-3"
    onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => { if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) { event.stopPropagation(); return; }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation();
      if (view.refinement?.activeStroke) controller.cancelStroke();
      else if (view.phase === 'refining') controller.cancelRefinement();
      else if (view.phase === 'matching') controller.cancelMatching();
      else if (editable && (rectangleDirty || view.canRestoreBoundary || view.invalidGeometry)) {
        rectangleDraft.current?.restore();
      } else cancel();
    } }}>
    <h3 id={id} className="text-[13px] font-medium text-primary">{COPY.title}</h3>
    <p className="text-[12px] leading-5 text-secondary" role="status">{view.phase === 'marking' && view.canRestoreBoundary ? COPY.replacingBoundary : COPY[view.phase]}</p>
    {view.phase === 'capacity' ? <p className="text-[12px] leading-5 text-secondary">{COPY.capacityOptions}</p> : null}
    {view.invalidGeometry ? <p role="status" className="text-[12px] text-secondary">{COPY.invalidGeometry}</p> : null}
    {rectangleDirty && !view.invalidGeometry ? <p role="status" className="text-[12px] text-secondary">{COPY.rectangleDraft}</p> : null}
    {view.matchStatus === 'unavailable' ? <p className="text-[12px] text-secondary">{COPY.matchUnavailable}</p> : null}
    {view.matchStatus === 'no-match' ? <p className="text-[12px] text-secondary">{COPY.noMatch}</p> : null}
    {view.candidates.length > 0 && editable ? <div className="grid gap-1">
      <RadioGroup rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" label={COPY.candidateGroup} name={`${id}-candidate`} value={view.chosenCandidate}
        options={(['ring', ...view.candidates.map(candidate => candidate.kind)] as const).map(kind => ({ value: kind, label: COPY[kind] }))}
        onValueChange={kind => controller.chooseCandidate(kind as typeof view.chosenCandidate)} />
      {view.candidates.some(candidate => candidate.kind === 'skin') ? <p className="text-[12px] text-secondary">{COPY.skinExplanation}</p> : null}
      {view.candidates.some(candidate => candidate.kind === 'sky-estimate') ? <p className="text-[12px] text-secondary">{COPY.skyExplanation}</p> : null}
    </div> : null}
    <RegionRectangleDraft ref={rectangleDraft} controller={controller} view={view} onCancelMark={onCancelMark}
      dirty={rectangleDirty} onDirtyChange={setRectangleDirty} />
    <RegionRefinementControls controller={controller} view={view} />
    {view.support && view.phase !== 'refining' ? <p className="numeric text-[12px] text-secondary">{regionSupportCopy(view.support.edited, view.support.feathered)}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn btn-solid focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 py-1 rounded border border-action-border bg-action px-3 text-[12px] font-medium leading-4 text-on-action hover:bg-action-hover"
        disabled={!view.canAccept || rectangleDirty} onClick={() => { if (rectangleDirty) return; void controller.accept().then(region => { if (region) onAccepted(region); }); }}>{COPY.useArea}</button>
      {onMark && editable ? <button type="button" className={CONTROL} onClick={onMark}>{COPY.mark}</button> : null}
      {view.phase === 'reviewing' ? <button type="button" className={CONTROL} onClick={() => controller.beginRefinement()}>{COPY.refine}</button> : null}
      {view.phase === 'reviewing' && view.matchAvailable ? <button type="button" className={CONTROL} onClick={() => { void controller.findLocalMatch(); }}>{COPY.findMatch}</button> : null}
      {view.phase === 'matching' ? <button type="button" className={CONTROL} onClick={() => controller.cancelMatching()}>{COPY.cancelMatch}</button> : null}
      <button type="button" className={CONTROL} onClick={cancel} disabled={view.phase === 'accepted'}>{COPY.cancel}</button>
    </div>
  </section>;
}
