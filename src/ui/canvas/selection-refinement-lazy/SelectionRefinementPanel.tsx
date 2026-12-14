import { useId, useRef } from 'react';

import type { RefinementKind, RefinementViewMode } from '@/lib/selection/refinementMask';
import { SelectionRefinementPreview } from './SelectionRefinementPreview';
import { EdgeRefinementArea } from './EdgeRefinementArea';
import { SelectionRefinementNumberInput } from '@/ui/canvas/SelectionRefinementNumberInput';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import { SELECTION_REFINEMENT_COPY as COPY, refinementApplyBlockedReason, refinementSelectionText } from '@/ui/canvas/selectionRefinementCopy';

export interface SelectionRefinementPanelProps {
  workflow: SelectionRefinementWorkflow;
  view: SelectionRefinementView;
}
const button = 'focus-ring min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

export function SelectionRefinementPanel({ workflow, view }: SelectionRefinementPanelProps) {
  const radiusInputRef = useRef<HTMLInputElement>(null);
  const reasonId = useId();
  const blocked = view.applied ? null : refinementApplyBlockedReason(view.kind, view.radii[view.kind]);
  return (
    <div>
      <SelectionRefinementPreview workflow={workflow} view={view} />
      <p className="mt-1 break-words text-secondary">{view.name}</p>
      <p className="mt-2 text-muted">{COPY.current}</p>
      <p className="numeric mt-1 break-words text-secondary">{refinementSelectionText(view.bounds, view.feather, view.hasSelection)}</p>
      <div className="my-3 flex flex-wrap gap-1" role="group" aria-label={COPY.operation}>
        {(Object.keys(COPY.operations) as RefinementKind[]).map((kind) => (
          <button key={kind} type="button" aria-pressed={kind === view.kind}
            className={`${button} aria-pressed:border-accent aria-pressed:bg-accent-surface aria-pressed:font-semibold`}
            onClick={() => workflow.change(view.token, kind)}>{COPY.operations[kind]}</button>
        ))}
      </div>
      <SelectionRefinementNumberInput key={view.kind} inputRef={radiusInputRef}
        value={view.radii[view.kind]} onCommit={(radius) => workflow.change(view.token, view.kind, radius)} />
      {view.kind === 'edge' && <EdgeRefinementArea workflow={workflow} view={view} />}
      <label className="my-3 flex items-center gap-2">{COPY.view}
        <select aria-label={COPY.view} className="focus-ring min-h-8 rounded border border-border bg-input px-2" value={view.mode}
          onChange={(event) => workflow.mode(view.token, event.target.value as RefinementViewMode)}>
          {(Object.keys(COPY.views) as RefinementViewMode[]).map((mode) => <option key={mode} value={mode}>{COPY.views[mode]}</option>)}
        </select>
      </label>
      <p className="mt-2 text-secondary">{view.previewBusy ? COPY.previewBusy : view.preview ? (view.applied ? COPY.appliedPreview : COPY.preview) : COPY.previewFailed}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {view.ready ? <button type="button" className={button} disabled={!view.applied && (view.previewBusy || !view.preview || blocked !== null)}
          aria-describedby={blocked ? reasonId : undefined} onClick={() => {
          radiusInputRef.current?.blur();
          if (view.applied) workflow.change(view.token, view.kind);
          else workflow.apply(view.token, view.decision);
        }}>{view.applied ? COPY.previewAgain : COPY.apply}</button>
          : <button type="button" className={button} onClick={() => workflow.review(view.token)}>{COPY.review}</button>}
        <button type="button" className={button} disabled={!view.ready || !view.bounds}
          onClick={() => workflow.save(view.token, view.decision)}>{COPY.save}</button>
      </div>
      {view.ready && blocked && <p id={reasonId} className="mt-2 text-secondary">{blocked}</p>}
      <p role="status" aria-live="polite" aria-atomic="true" className="mt-3 text-secondary">{view.message}</p>
      <p className="mt-2 text-[11px] text-secondary">{COPY.viewHint}</p>
      <p className="mt-3 text-[11px] leading-5 text-secondary">{COPY.retained}</p>
    </div>
  );
}
