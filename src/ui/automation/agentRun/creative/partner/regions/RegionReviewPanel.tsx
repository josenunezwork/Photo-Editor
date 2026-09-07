import { useId, useState, useSyncExternalStore } from 'react';
import type { CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { REGION_REVIEW_COPY as COPY, regionSupportCopy } from './regionCopy';
import { RegionRefinementControls } from './RegionRefinementControls';

const CONTROL = 'focus-ring min-h-11 rounded border border-border bg-panel px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-50';

/** Controlled decision content. The host owns composer focus and native acceptance. */
export function RegionReviewPanel({ controller, onAccepted, onCancel, onMark }: {
  readonly controller: RegionReviewControllerV1;
  readonly onAccepted: (region: CreativeAssignmentRegionV1) => void;
  readonly onCancel: () => void;
  readonly onMark?: () => void;
}) {
  const view = useSyncExternalStore(controller.subscribe, controller.getView, controller.getView);
  const id = useId();
  const [rect, setRect] = useState({ x: '0', y: '0', w: String(Math.max(1, Math.floor(view.width / 2))), h: String(Math.max(1, Math.floor(view.height / 2))) });
  const editable = view.phase === 'marking' || view.phase === 'reviewing';
  const cancel = () => { controller.cancel(); onCancel(); };
  return <section aria-labelledby={id} aria-busy={view.phase === 'accepting'} className="grid gap-3 rounded border border-border bg-panel p-3"
    onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation();
      if (view.refinement?.activeStroke) controller.cancelStroke();
      else if (view.phase === 'refining') controller.cancelRefinement();
      else if (view.phase === 'matching') controller.cancelMatching(); else cancel();
    } }}>
    <h3 id={id} className="text-[13px] font-medium text-primary">{COPY.title}</h3>
    <p className="text-[12px] leading-5 text-secondary" role="status">{COPY[view.phase]}</p>
    {view.phase === 'capacity' ? <p className="text-[12px] leading-5 text-secondary">{COPY.capacityOptions}</p> : null}
    {view.invalidGeometry ? <p className="text-[12px] text-secondary">{COPY.invalidGeometry}</p> : null}
    {view.matchStatus === 'unavailable' ? <p className="text-[12px] text-secondary">{COPY.matchUnavailable}</p> : null}
    {view.matchStatus === 'no-match' ? <p className="text-[12px] text-secondary">{COPY.noMatch}</p> : null}
    {view.candidates.length > 0 && editable ? <fieldset className="grid gap-1">
      <legend className="text-[12px] text-secondary">{COPY.candidateGroup}</legend>
      {(['ring', ...view.candidates.map(candidate => candidate.kind)] as const).map(kind => <label key={kind} className="flex min-h-11 items-center gap-2 text-[12px] text-primary">
        <input type="radio" name={`${id}-candidate`} checked={view.chosenCandidate === kind} onChange={() => controller.chooseCandidate(kind)} />{COPY[kind]}
      </label>)}
      {view.candidates.some(candidate => candidate.kind === 'skin') ? <p className="text-[12px] text-secondary">{COPY.skinExplanation}</p> : null}
      {view.candidates.some(candidate => candidate.kind === 'sky-estimate') ? <p className="text-[12px] text-secondary">{COPY.skyExplanation}</p> : null}
    </fieldset> : null}
    {editable ? <fieldset className="grid grid-cols-2 gap-2">
      <legend className="mb-2 text-[12px] text-secondary">{COPY.rectangle}</legend>
      {(['x', 'y', 'w', 'h'] as const).map(key => <label className="grid gap-1 text-[12px] text-secondary" key={key}>
        {COPY[{ x: 'x', y: 'y', w: 'width', h: 'height' }[key] as 'x' | 'y' | 'width' | 'height']}
        <input type="number" min={key === 'x' || key === 'y' ? 0 : 1} step="1" value={rect[key]}
          max={key === 'x' || key === 'w' ? view.width : view.height}
          className="focus-ring min-h-11 min-w-0 rounded border border-control bg-input px-2 text-primary"
          onChange={event => { controller.beginMark(); setRect(previous => ({ ...previous, [key]: event.target.value })); }} />
      </label>)}
      <button className={`${CONTROL} col-span-2`} type="button" onClick={() => controller.stageRectangle({
        x: rect.x.trim() ? Number(rect.x) : NaN, y: rect.y.trim() ? Number(rect.y) : NaN,
        w: rect.w.trim() ? Number(rect.w) : NaN, h: rect.h.trim() ? Number(rect.h) : NaN,
      })}>{COPY.previewRectangle}</button>
    </fieldset> : null}
    <RegionRefinementControls controller={controller} view={view} />
    {view.support && view.phase !== 'refining' ? <p className="text-[12px] text-secondary">{regionSupportCopy(view.support.edited, view.support.feathered)}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="focus-ring min-h-11 rounded bg-action px-3 text-[12px] text-white disabled:opacity-50"
        disabled={!view.canAccept} onClick={() => { void controller.accept().then(region => { if (region) onAccepted(region); }); }}>{COPY.useArea}</button>
      {onMark && editable ? <button type="button" className={CONTROL} onClick={() => { controller.beginMark(); onMark(); }}>{COPY.mark}</button> : null}
      {view.phase === 'reviewing' ? <button type="button" className={CONTROL} onClick={() => controller.beginRefinement()}>{COPY.refine}</button> : null}
      {view.phase === 'reviewing' && view.matchAvailable ? <button type="button" className={CONTROL} onClick={() => { void controller.findLocalMatch(); }}>{COPY.findMatch}</button> : null}
      {view.phase === 'matching' ? <button type="button" className={CONTROL} onClick={() => controller.cancelMatching()}>{COPY.cancelMatch}</button> : null}
      <button type="button" className={CONTROL} onClick={cancel} disabled={view.phase === 'accepted'}>{COPY.cancel}</button>
    </div>
  </section>;
}
