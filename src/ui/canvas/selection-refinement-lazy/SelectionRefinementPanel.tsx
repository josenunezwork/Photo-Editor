import { useId, useRef } from 'react';

import { Select } from '@/ui/primitives/Select';
import { RadiusGlyph } from '@/ui/panels/properties/custom/RadiusGlyph';
import type { EffectGesture } from '@/ui/panels/properties/useEffectDraftGesture';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import type { RefinementKind, RefinementViewMode } from '@/lib/selection/refinementMask';
import { SelectionRefinementPreview } from './SelectionRefinementPreview';
import { EdgeRefinementArea } from './EdgeRefinementArea';
import { SelectionRefinementNumberInput } from '@/ui/canvas/SelectionRefinementNumberInput';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import { SELECTION_REFINEMENT_COPY as COPY, refinementApplyBlockedReason } from '@/ui/canvas/selectionRefinementCopy';

const RADIUS_GLYPH_SPAN = 50;

export interface SelectionRefinementPanelProps {
  workflow: SelectionRefinementWorkflow;
  view: SelectionRefinementView;
}

const SEGMENT_BUTTON =
  'focus-ring inline-flex min-h-7 items-center justify-center rounded-[6px] border border-transparent px-1.5 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-pressed:bg-elevated aria-pressed:font-semibold aria-pressed:text-primary aria-pressed:shadow-[0_1px_2px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.1)] [@media(pointer:coarse)]:min-h-11';
const PRIMARY_ARIA_DISABLED =
  'aria-disabled:hover:ring-0 aria-disabled:active:scale-100';
const QUIET_ARIA_DISABLED =
  'aria-disabled:hover:bg-transparent aria-disabled:hover:text-secondary aria-disabled:active:scale-100';

export function SelectionRefinementPanel({ workflow, view }: SelectionRefinementPanelProps) {
  const radiusInputRef = useRef<HTMLInputElement>(null);
  const reasonId = useId();
  const previewStatusId = useId();
  const saveReasonId = useId();
  const currentRadius = view.radii[view.kind];
  const blocked = view.applied ? null : refinementApplyBlockedReason(view.kind, currentRadius);
  // aria-disabled, not disabled: a pressed Repeat turns itself off (busy) and must keep focus.
  const applyReasonId = view.applied ? null
    : blocked !== null ? reasonId
      : view.previewBusy || !view.preview ? previewStatusId : null;
  /** A glyph drag or key press previews the radius live on the workflow; a cancel puts the starting radius back. */
  // The glyph shows the useful span, but a radius above it stays the real value: the range grows to hold it with headroom, and is
  // held for the length of a gesture because previews move the radius live.
  const latchedMax = useRef(null as number | null);
  const glyphMax = latchedMax.current ?? Math.min(1024, Math.max(RADIUS_GLYPH_SPAN, Math.ceil((Number.isFinite(currentRadius) ? currentRadius : 0) * 1.5)));
  const radiusGesture = (): EffectGesture<number> => {
    const start = currentRadius;
    latchedMax.current = glyphMax;
    return {
      preview: (radius) => { workflow.change(view.token, view.kind, radius); return true; },
      commit: () => { latchedMax.current = null; return true; },
      cancel: () => { latchedMax.current = null; workflow.change(view.token, view.kind, start); return true; },
    };
  };
  // Enter applies only a staged refinement, through the Apply button's own guard; it never re-applies after an apply.
  const submit = () => {
    if (view.applied || !view.ready || applyReasonId) return;
    radiusInputRef.current?.blur();
    workflow.apply(view.token, view.decision);
  };
  const saveReason = !view.bounds ? COPY.saveEmpty : !view.ready ? COPY.saveReview : null;
  const previewFailed = !view.previewBusy && !view.preview && view.ready;
  // The workflow reports a failed preview as its message too; the line below already says it.
  const message = view.message === COPY.previewFailed && previewFailed ? null : view.message;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SelectionRefinementPreview workflow={workflow} view={view} />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3 pt-1">
        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.operation}</div>
          <div className="grid grid-cols-3 gap-0.5 rounded-floating bg-control-fill p-0.5" role="group" aria-label={COPY.operation}>
            {(Object.keys(COPY.operations) as RefinementKind[]).map((kind) => (
              <button key={kind} type="button" aria-pressed={kind === view.kind}
                className={SEGMENT_BUTTON}
                onClick={() => workflow.change(view.token, kind)}>{COPY.operations[kind]}</button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <SelectionRefinementNumberInput key={view.kind} inputRef={radiusInputRef} onSubmit={submit}
            value={currentRadius} onCommit={(radius) => workflow.change(view.token, view.kind, radius)} />
          {/* A row like the other bars: the glyph spans the useful range so 8 px reads bigger than 0; the field above takes any radius. */}
          <div className="rounded-floating bg-inset shadow-[inset_0_0_0_1px_var(--border)] [&_[data-radius-glyph]>div>div:last-child]:hidden [&_[role=slider]]:!bg-transparent"
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing
                || !(event.target instanceof Element) || event.target.getAttribute('role') !== 'slider') return;
              event.preventDefault();
              submit();
            }}>
            <RadiusGlyph createGesture={radiusGesture} label={COPY.radius} min={0} max={glyphMax} step={1} suffix="px" variant="blur"
              onSet={(radius) => workflow.change(view.token, view.kind, radius)}
              value={Number.isFinite(currentRadius) ? Math.min(1024, Math.max(0, currentRadius)) : 0} />
          </div>
        </div>
        {view.kind === 'edge' && <EdgeRefinementArea workflow={workflow} view={view} />}
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.view}</span>
            {/* Beside the label, so the panel keeps its height while a radius is dragged. */}
            {view.previewBusy && view.ready ? <span id={previewStatusId} className="truncate text-[11px] text-secondary">{COPY.previewBusy}</span> : null}
          </span>
          <Select className="w-40" label={COPY.view} value={view.mode} onChange={(mode) => workflow.mode(view.token, mode as RefinementViewMode)}
            options={(Object.keys(COPY.views) as RefinementViewMode[]).map((mode) => ({ value: mode, label: COPY.views[mode] }))} />
        </div>
        {previewFailed ? <p id={previewStatusId} className="text-[11px] text-secondary">{COPY.previewFailed}</p> : null}
        {view.ready && blocked ? <p id={reasonId} className="text-[11px] text-secondary">{blocked}</p> : null}
        {/* An interrupted review already says to review again; Save's own reason is then for its description only. */}
        {saveReason ? <p id={saveReasonId} className={message ? 'sr-only' : 'text-[11px] text-secondary'}>{saveReason}</p> : null}
        <p role="status" aria-live="polite" aria-atomic="true" className="text-[11px] text-secondary empty:hidden">{message ?? ''}</p>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-hairline bg-dialog-footer px-3.5 py-2.5">
        <button
          type="button"
          className={`${DIALOG_CANCEL_BUTTON_CLASS} ${QUIET_ARIA_DISABLED} whitespace-nowrap px-2`}
          aria-disabled={saveReason ? 'true' : undefined}
          aria-describedby={saveReason ? saveReasonId : undefined}
          title={saveReason ?? undefined}
          onClick={() => {
            if (!saveReason) workflow.save(view.token, view.decision);
          }}
        >{COPY.save}</button>
        {view.ready ? (<div className="flex shrink-0 items-center gap-1.5">
          {/* One element for Apply and Repeat, so focus stays put while the panel moves between them. */}
          <button
            type="button"
            className={`${view.applied ? DIALOG_CANCEL_BUTTON_CLASS : `${DIALOG_SUBMIT_BUTTON_CLASS} ${PRIMARY_ARIA_DISABLED}`} whitespace-nowrap`}
            title={view.applied ? COPY.repeatHint : undefined}
            aria-disabled={applyReasonId ? 'true' : undefined}
            aria-describedby={applyReasonId ?? undefined}
            onClick={() => {
              if (applyReasonId) return;
              if (view.applied) { radiusInputRef.current?.blur(); workflow.change(view.token, view.kind); }
              else submit();
            }}
          >{view.applied ? COPY.repeat : COPY.apply}</button>
          {view.applied ? (
            <button type="button" className={`${DIALOG_SUBMIT_BUTTON_CLASS} whitespace-nowrap`}
              onClick={() => workflow.close(view.token)}>{COPY.done}</button>
          ) : null}
        </div>) : (
          <button
            type="button"
            className={`${DIALOG_SUBMIT_BUTTON_CLASS} whitespace-nowrap`}
            onClick={() => workflow.review(view.token)}
          >{COPY.review}</button>
        )}
      </div>
    </div>
  );
}
