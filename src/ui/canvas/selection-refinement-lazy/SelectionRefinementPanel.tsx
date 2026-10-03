import { useRef } from 'react';

import type { SelectionAdjustKind } from '@/lib/selection/selectionAdjust';
import { selectionAdjustSummary } from '@/lib/selection/selectionAdjust';
import { SelectionRefinementNumberInput } from '@/ui/canvas/SelectionRefinementNumberInput';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import { SELECTION_REFINEMENT_COPY as COPY, refinementSelectionText } from '@/ui/canvas/selectionRefinementCopy';

export interface SelectionRefinementPanelProps {
  workflow: SelectionRefinementWorkflow;
  view: SelectionRefinementView;
}
const button = 'focus-ring min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

export function SelectionRefinementPanel({ workflow, view }: SelectionRefinementPanelProps) {
  const radiusInputRef = useRef<HTMLInputElement>(null);
  return (
    <div>
      <p className="mt-1 break-words text-secondary">{view.name}</p>
      <p className="mt-2 text-muted">{COPY.current}</p>
      <p className="numeric mt-1 break-words text-secondary">{refinementSelectionText(view.bounds, view.feather, view.hasSelection)}</p>
      <div className="my-3 flex flex-wrap gap-1" role="group" aria-label={COPY.operation}>
        {(Object.keys(COPY.operations) as SelectionAdjustKind[]).map((kind) => (
          <button key={kind} type="button" aria-pressed={kind === view.kind}
            className={`${button} ${kind === view.kind ? 'border-accent bg-accent-surface' : ''}`}
            onClick={() => workflow.change(view.token, kind)}>{COPY.operations[kind]}</button>
        ))}
      </div>
      <SelectionRefinementNumberInput key={view.kind} inputRef={radiusInputRef}
        value={view.radii[view.kind]} onCommit={(radius) => workflow.change(view.token, view.kind, radius)} />
      <div className="my-3 rounded border border-border bg-input p-2 text-[11px] leading-5 text-secondary">
        <p className="text-muted">{COPY.guide}</p>
        <p className="numeric">{view.hasSelection && !view.bounds ? COPY.empty : selectionAdjustSummary({ kind: view.kind, radius: view.radii[view.kind],
          documentWidth: view.width, documentHeight: view.height, selectionBounds: view.bounds })}</p>
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" className="my-3 text-secondary">{view.message}</p>
      <div className="flex flex-wrap gap-2">
        {view.ready ? <button type="button" className={button} onClick={() => {
          radiusInputRef.current?.blur();
          workflow.apply(view.token, view.decision);
        }}>{COPY.apply}</button>
          : <button type="button" className={button} onClick={() => workflow.review(view.token)}>{COPY.review}</button>}
        <button type="button" className={button} disabled={!view.ready || !view.bounds}
          onClick={() => workflow.save(view.token, view.decision)}>{COPY.save}</button>
      </div>
      <p className="mt-3 text-[11px] leading-5 text-secondary">{COPY.retained}</p>
    </div>
  );
}
