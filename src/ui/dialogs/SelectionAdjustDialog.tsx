import { BoxSelect, Maximize2, Minimize2, Sparkles } from 'lucide-react';
import { useId, useRef, useState } from 'react';

import {
  Dialog,
  DialogButtons,
  DraftNumberInput,
  Slider,
} from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import { dimensionText } from '@/lib/shell/copyFormat';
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

const COMPACT_SEGMENT_BUTTON =
  'focus-ring inline-flex min-h-7 items-center justify-center rounded-[6px] border border-transparent px-1.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-pressed:border-accent aria-pressed:bg-accent-surface aria-pressed:font-semibold aria-pressed:text-primary [@media(pointer:coarse)]:min-h-11';
const PRIMARY_ARIA_DISABLED =
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';
const QUIET_ARIA_DISABLED =
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-secondary aria-disabled:active:scale-100';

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
  const clampedSliderValue = Number.isFinite(radius) ? Math.min(1024, Math.max(0, radius)) : 0;
  const summary = selectionAdjustSummary({
    documentHeight,
    documentWidth,
    kind,
    radius,
    selectionBounds,
  });
  const standaloneSubtitle = selectionBounds
    ? `${dimensionText(selectionBounds.w, selectionBounds.h)} selection`
    : documentWidth && documentHeight
      ? `${dimensionText(documentWidth, documentHeight)} document`
      : undefined;

  if (refinement) {
    if (!open) return null;
    return (
      <form
        className="flex min-h-0 flex-1 flex-col"
        data-selection-refinement="compact"
        onKeyDownCapture={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation();
        }}
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3 pt-1">
          <div className="space-y-1.5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.operation}</div>
            <div className="grid grid-cols-4 gap-0.5 rounded-floating bg-control-fill p-0.5" role="group" aria-label={COPY.operation}>
              {(Object.keys(selectionAdjustLabels) as SelectionAdjustKind[]).map((operation) => (
                <button
                  key={operation}
                  type="button"
                  aria-pressed={operation === kind}
                  className={COMPACT_SEGMENT_BUTTON}
                  onClick={() => refinement.onKindChange(operation)}
                >{COPY.operations[operation]}</button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <SelectionRefinementNumberInput key={kind} inputRef={radiusInputRef} onCommit={onRadiusChange} value={radius} />
            <Slider
              label={COPY.radius}
              max={1024}
              min={0}
              trackSpan={[0, 100]}
              step={1}
              fineDrag
              onChange={onRadiusChange}
              value={clampedSliderValue}
              valueText={`${clampedSliderValue} px`}
            />
          </div>
          <div className="rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-5">
            <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.guide}</div>
            <div className="numeric mt-0.5 break-words text-[12px] font-medium text-primary">
              {refinement.hasSelection && !selectionBounds ? COPY.empty : summary}
            </div>
          </div>
          {refinement.message ? (
            <p role="status" aria-live="polite" aria-atomic="true" className="text-[11px] text-secondary">{refinement.message}</p>
          ) : null}
          {refinement.ready && applyReason ? <p id={applyReasonId} className="text-[11px] text-secondary">{applyReason}</p> : null}
          {saveReason ? <p id={saveReasonId} className="text-[11px] text-secondary">{saveReason}</p> : null}
          <DialogDetails summary={COPY.current}>
            <div className="space-y-1.5 rounded-floating bg-control-fill px-3 py-2 text-[11px] text-secondary">
              <p className="numeric break-words text-primary">{refinementSelectionText(selectionBounds, refinement.feather, refinement.hasSelection)}</p>
              <p className="text-muted">{COPY.retained}</p>
            </div>
          </DialogDetails>
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-hairline bg-dialog-footer px-3.5 py-2.5">
          {/* aria-disabled: a failed save un-reviews the selection while Save has focus. */}
          <button
            className={`${DIALOG_CANCEL_BUTTON_CLASS} ${QUIET_ARIA_DISABLED} whitespace-nowrap px-2`}
            type="button"
            aria-disabled={saveReason ? 'true' : undefined}
            aria-describedby={saveReason ? saveReasonId : undefined}
            title={saveReason ?? undefined}
            onClick={() => { if (!saveReason) refinement.onSave(); }}
          >{COPY.save}</button>
          {refinement.ready ? (
            <button
              className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${PRIMARY_ARIA_DISABLED} whitespace-nowrap`}
              type="button"
              aria-disabled={applyReason ? 'true' : undefined}
              aria-describedby={applyReason ? applyReasonId : undefined}
              title={applyReason ?? undefined}
              onClick={() => {
                if (applyReason) return;
                radiusInputRef.current?.blur();
                onSubmit();
              }}
            >{COPY.apply}</button>
          ) : (
            <button
              className={`${DIALOG_SUBMIT_BUTTON_CLASS} whitespace-nowrap`}
              type="button"
              onClick={refinement.onReview}
            >{COPY.review}</button>
          )}
        </div>
      </form>
    );
  }

  return (
    <Dialog
      icon={selectionAdjustIcons[kind]}
      initialFocusRef={radiusInputRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={standaloneSubtitle}
      title={title}
      tone="tool"
    >
      <form
        className="space-y-4"
        onKeyDownCapture={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!applyReason) onSubmit();
        }}
      >
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.radius}</span>
            <DraftNumberInput
              key={kind}
              aria-label={COPY.radius}
              inputRef={radiusInputRef}
              label=""
              math
              max={1024}
              min={0}
              onClamp={(typed, committed) => setClampNotice(COPY.radiusClamped(typed, committed))}
              onCommit={(next) => { setClampNotice(null); onRadiusChange(next); }}
              unit="px"
              value={radius}
              variant="inline"
            />
          </div>
          <Slider
            label={COPY.radius}
            max={1024}
            min={0}
            trackSpan={[0, 100]}
            fineDrag
            onChange={(next) => { setClampNotice(null); onRadiusChange(next); }}
            step={1}
            value={clampedSliderValue}
            valueText={`${clampedSliderValue} px`}
          />
        </div>
        {/* Why "5000" became 1024: shown before the next Enter applies it. */}
        {clampNotice ? <p role="status" aria-atomic="true" className="numeric text-[11px] leading-4 text-secondary">{clampNotice}</p> : null}
        <div className="rounded-floating bg-control-fill px-3 py-2.5 text-[11px] leading-5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.guide}</div>
          <div className="numeric mt-0.5 break-words text-[12px] font-medium text-primary">{summary}</div>
        </div>
        {/* Why Apply is off, readable without hovering; nothing while it is on. */}
        {applyReason ? <p className="text-[11px] text-secondary">{applyReason}</p> : null}
        <DialogButtons
          actionLabel={COPY.apply}
          disabled={applyReason !== null}
          disabledReason={applyReason ?? undefined}
          onCancel={() => onOpenChange(false)}
        />
      </form>
    </Dialog>
  );
}
