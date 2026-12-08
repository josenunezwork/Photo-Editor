import { useRef } from 'react';

import { DialogButtons, Dialog, DraftNumberInput } from '@/ui/primitives';
import { selectionAdjustSummary, type SelectionAdjustKind } from '@/lib/selection/selectionAdjust';
import { SELECTION_REFINEMENT_COPY as COPY, refinementSelectionText } from '@/ui/canvas/selectionRefinementCopy';
import { SelectionRefinementNumberInput } from '@/ui/canvas/SelectionRefinementNumberInput';

const selectionAdjustLabels: Record<SelectionAdjustKind, string> = {
  feather: 'Feather Selection',
  grow: 'Grow Selection',
  shrink: 'Shrink Selection',
  border: 'Border Selection',
};

export function SelectionAdjustDialog({
  documentHeight,
  documentWidth,
  kind,
  onOpenChange,
  onRadiusChange,
  onSubmit,
  open,
  radius,
  selectionBounds,
  refinement,
}: {
  documentHeight: number | null;
  documentWidth: number | null;
  kind: SelectionAdjustKind;
  onOpenChange: (open: boolean) => void;
  onRadiusChange: (radius: number) => void;
  onSubmit: () => void;
  open: boolean;
  radius: number;
  selectionBounds: { x: number; y: number; w: number; h: number } | null;
  refinement?: {
    name: string; message: string | null; ready: boolean; feather: number; hasSelection: boolean;
    onReview: () => void; onSave: () => void; onKindChange: (kind: SelectionAdjustKind) => void;
  };
}) {
  const radiusInputRef = useRef<HTMLInputElement>(null);
  const title = selectionAdjustLabels[kind];
  const summary = selectionAdjustSummary({
    documentHeight,
    documentWidth,
    kind,
    radius,
    selectionBounds,
  });

  const content = (
      <form
        className="space-y-4"
        data-selection-refinement={refinement ? 'compact' : undefined}
        onKeyDownCapture={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!refinement) onSubmit();
        }}
      >
        {refinement ? <>
          <p className="break-words text-secondary">{refinement.name}</p>
          <p className="numeric text-[11px] text-secondary">{refinementSelectionText(selectionBounds, refinement.feather, refinement.hasSelection)}</p>
          <label className="flex items-center gap-2 text-[12px] text-secondary">
            {COPY.operation}
            <select className="focus-ring min-h-8 rounded border border-control bg-input px-2 text-primary" value={kind}
              onChange={(event) => refinement.onKindChange(event.target.value as SelectionAdjustKind)}>
              {(Object.keys(selectionAdjustLabels) as SelectionAdjustKind[]).map((operation) => <option key={operation} value={operation}>{COPY.operations[operation]}</option>)}
            </select>
          </label>
        </> : null}
        {refinement ? <SelectionRefinementNumberInput key={kind} inputRef={radiusInputRef} onCommit={onRadiusChange} value={radius} /> : <DraftNumberInput
          key={kind}
          inputRef={radiusInputRef}
          label={COPY.radius}
          max={1024}
          min={0}
          onCommit={onRadiusChange}
          value={radius}
        />}
        <div className="rounded border border-border bg-input px-3 py-2 text-[11px] leading-5 text-secondary">
          <div className="text-muted">{COPY.guide}</div>
          <div className="numeric break-words text-primary">{refinement?.hasSelection && !selectionBounds ? COPY.empty : summary}</div>
        </div>
        {refinement ? <>
          <p role="status" aria-live="polite" aria-atomic="true" className="text-[12px] text-secondary">{refinement.message}</p>
          <div className="flex flex-wrap gap-2">
            {refinement.ready
              ? <button className="focus-ring min-h-8 rounded border border-border px-3 hover:bg-hover" type="button" onClick={() => {
                radiusInputRef.current?.blur();
                onSubmit();
              }}>{COPY.apply}</button>
              : <button className="focus-ring min-h-8 rounded border border-border px-3 hover:bg-hover" type="button" onClick={refinement.onReview}>{COPY.review}</button>}
            <button className="focus-ring min-h-8 rounded border border-border px-3 hover:bg-hover disabled:opacity-50" type="button" disabled={!refinement.ready || !selectionBounds} onClick={refinement.onSave}>{COPY.save}</button>
          </div>
          <p className="text-[11px] text-secondary">{COPY.retained}</p>
        </> : <DialogButtons actionLabel="Apply to Selection" onCancel={() => onOpenChange(false)} />}
      </form>
  );
  if (refinement) return open ? content : null;
  return <Dialog initialFocusRef={radiusInputRef} open={open} onOpenChange={onOpenChange} title={title}>{content}</Dialog>;
}
