import { BoxSelect, Maximize2, Minimize2, Sparkles } from 'lucide-react';
import { useId, useRef, useState } from 'react';

import { DialogButtons, Dialog, DraftNumberInput, Select, Slider } from '@/ui/primitives';
import { selectionAdjustSummary, type SelectionAdjustKind } from '@/lib/selection/selectionAdjust';
import { SELECTION_REFINEMENT_COPY as COPY, refinementSelectionText } from '@/ui/canvas/selectionRefinementCopy';
import { SelectionRefinementNumberInput } from '@/ui/canvas/SelectionRefinementNumberInput';

const selectionAdjustIcons = { feather: Sparkles, grow: Maximize2, shrink: Minimize2, border: BoxSelect } as const;

const selectionAdjustLabels: Record<SelectionAdjustKind, string> = {
  feather: 'Feather Selection',
  grow: 'Grow Selection',
  shrink: 'Shrink Selection',
  border: 'Border Selection',
};

/** Why Apply is off at radius 0: the guide already reads "Unchanged" (or "Empty selection" for Border). */
export const SELECTION_ADJUST_ZERO_RADIUS_REASON = 'Enter a radius above 0 px.';
/** Why compact Save is off before the selection has been reviewed (shared with the full panel). */
export const SELECTION_ADJUST_SAVE_REVIEW_REASON = COPY.saveReview;
/** Why compact Save is off when there is no selection (shared with the full panel). */
export const SELECTION_ADJUST_SAVE_EMPTY_REASON = COPY.saveEmpty;

/**
 * Same rounding as `selectionAdjustSummary` (its `roundedRadius` is private to
 * `selectionAdjust.ts`), so Apply turns off exactly when the guide reads "Unchanged".
 */
function appliedRadius(radius: number): number {
  return Math.max(0, Math.round(Number.isFinite(radius) ? radius : 0));
}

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
  const [clampNotice, setClampNotice] = useState<string | null>(null);
  const applyReasonId = useId();
  const saveReasonId = useId();
  const applyReason = appliedRadius(radius) === 0 ? SELECTION_ADJUST_ZERO_RADIUS_REASON : null;
  const saveReason = !refinement ? null
    : !selectionBounds ? SELECTION_ADJUST_SAVE_EMPTY_REASON
      : !refinement.ready ? SELECTION_ADJUST_SAVE_REVIEW_REASON : null;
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
          if (!refinement && !applyReason) onSubmit();
        }}
      >
        {refinement ? <>
          <p className="break-words text-secondary">{refinement.name}</p>
          <p className="numeric text-[11px] text-secondary">{refinementSelectionText(selectionBounds, refinement.feather, refinement.hasSelection)}</p>
          <div className="flex items-center gap-2 text-[12px] text-secondary">
            <span>{COPY.operation}</span>
            <Select className="min-h-8" label={COPY.operation} value={kind}
              options={(Object.keys(selectionAdjustLabels) as SelectionAdjustKind[]).map((operation) => ({ value: operation, label: COPY.operations[operation] }))}
              onChange={(value) => refinement.onKindChange(value as SelectionAdjustKind)} />
          </div>
        </> : null}
        {refinement ? <SelectionRefinementNumberInput key={kind} inputRef={radiusInputRef} onCommit={onRadiusChange} value={radius} /> : <div className="space-y-1.5">
          <p className="text-[12px] text-secondary">{COPY.radius}</p>
          <div className="grid grid-cols-[1fr_84px] items-center gap-3">
            <Slider label={COPY.radius} max={1024} min={0} onChange={(next) => { setClampNotice(null); onRadiusChange(next); }} step={1}
              value={Number.isFinite(radius) ? Math.min(1024, Math.max(0, radius)) : 0} />
            <DraftNumberInput
              key={kind}
              aria-label={COPY.radius}
              inputRef={radiusInputRef}
              label=""
              max={1024}
              min={0}
              onClamp={(typed, committed) => setClampNotice(COPY.radiusClamped(typed, committed))}
              onCommit={(next) => { setClampNotice(null); onRadiusChange(next); }}
              value={radius}
            />
          </div>
        </div>}
        {/* Why "5000" became 1024: shown before the next Enter applies it. */}
        {!refinement && clampNotice ? <p role="status" aria-atomic="true" className="numeric text-[11px] leading-4 text-secondary">{clampNotice}</p> : null}
        <div className="rounded-floating bg-control-fill px-3 py-2.5 text-[11px] leading-5 text-secondary">
          <div className="text-muted">{COPY.guide}</div>
          <div className="numeric break-words text-primary">{refinement?.hasSelection && !selectionBounds ? COPY.empty : summary}</div>
        </div>
        {refinement ? <>
          <p role="status" aria-live="polite" aria-atomic="true" className="text-[12px] text-secondary">{refinement.message}</p>
          <div className="flex flex-wrap gap-2">
            {refinement.ready
              ? <button className="focus-ring min-h-8 rounded border border-border px-3 hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50" type="button"
                aria-disabled={applyReason ? 'true' : undefined} aria-describedby={applyReason ? applyReasonId : undefined} title={applyReason ?? undefined}
                onClick={() => {
                  if (applyReason) return;
                  radiusInputRef.current?.blur();
                  onSubmit();
                }}>{COPY.apply}</button>
              : <button className="focus-ring min-h-8 rounded border border-border px-3 hover:bg-hover" type="button" onClick={refinement.onReview}>{COPY.review}</button>}
            {/* aria-disabled: a failed save un-reviews the selection while Save has focus. */}
            <button className="focus-ring min-h-8 rounded border border-border px-3 hover:bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50" type="button"
              aria-disabled={saveReason ? 'true' : undefined} aria-describedby={saveReason ? saveReasonId : undefined} title={saveReason ?? undefined}
              onClick={() => { if (!saveReason) refinement.onSave(); }}>{COPY.save}</button>
          </div>
          {refinement.ready && applyReason ? <p id={applyReasonId} className="text-[11px] text-secondary">{applyReason}</p> : null}
          {saveReason ? <p id={saveReasonId} className="text-[11px] text-secondary">{saveReason}</p> : null}
          <p className="text-[11px] text-secondary">{COPY.retained}</p>
        </> : <>
          {/* Why Apply is off, readable without hovering; nothing while it is on. */}
          {applyReason ? <p className="text-[11px] text-secondary">{applyReason}</p> : null}
          <DialogButtons
            actionLabel="Apply to Selection"
            disabled={applyReason !== null}
            disabledReason={applyReason ?? undefined}
            onCancel={() => onOpenChange(false)}
          />
        </>}
      </form>
  );
  if (refinement) return open ? content : null;
  return <Dialog icon={selectionAdjustIcons[kind]} initialFocusRef={radiusInputRef} open={open} onOpenChange={onOpenChange} title={title}>{content}</Dialog>;
}
