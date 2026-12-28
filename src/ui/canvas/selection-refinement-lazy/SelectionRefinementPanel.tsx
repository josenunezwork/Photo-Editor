import { useEffect, useId, useRef, useState } from 'react';

import { Select } from '@/ui/primitives/Select';
import { Slider } from '@/ui/primitives/Slider';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { REFINEMENT_RADIUS, REFINEMENT_START_RADII } from '@/lib/selection/refinementStartRadii';
import type { RefinementKind, RefinementViewMode } from '@/lib/selection/refinementMask';
import { SelectionRefinementPreview } from './SelectionRefinementPreview';
import { HairBrush } from './HairBrush';
import { EdgeRefinementArea } from './EdgeRefinementArea';
import { SelectionRefinementNumberInput } from '@/ui/canvas/SelectionRefinementNumberInput';
import type { SelectionRefinementView, SelectionRefinementWorkflow } from '@/ui/canvas/hooks/useSelectionRefinementWorkflow';
import { refinementApplyOutcomeText, SELECTION_REFINEMENT_COPY as COPY } from '@/ui/canvas/selectionRefinementCopy';
import { refinementApplyBlockedReason } from '@/ui/canvas/selectionRefinementControlsCopy';
import { BUTTON_SEGMENT } from '@/ui/primitives/buttonStyles';

/** The useful radii, as in the compact form. A larger radius is typed or stepped, and the thumb waits at the end. */
const RADIUS_TRACK_SPAN = [0, 100] as const;

export interface SelectionRefinementPanelProps {
  workflow: SelectionRefinementWorkflow;
  view: SelectionRefinementView;
}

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
  const hair = view.kind === 'edge' ? view.hair : null;
  const blocked = view.applied ? null : hair ? (hair.some((stroke) => !stroke.take) ? null : COPY.hairEmpty)
    : refinementApplyBlockedReason(view.kind, currentRadius);
  // aria-disabled, not disabled: a pressed Repeat turns itself off (busy) and must keep focus.
  const applyReasonId = view.applied ? null
    : blocked !== null ? reasonId
      : view.previewBusy || !view.preview ? previewStatusId : null;
  /** What Enter was pressed for while its preview was still on the way; a later change by hand takes the press back. */
  const [awaited, setAwaited] = useState<string | null>(null);
  const staged = JSON.stringify([view.kind, currentRadius, hair?.length]);
  // Enter applies only a staged refinement, through the Apply button's own guard; it never re-applies after an apply.
  const submit = () => {
    if (view.applied || !view.ready) return;
    if (applyReasonId) {
      if (!blocked && view.previewBusy) setAwaited(staged);
      return;
    }
    radiusInputRef.current?.blur();
    workflow.apply(view.token, view.decision);
  };
  const latestSubmit = useRef(submit);
  latestSubmit.current = submit;
  useEffect(() => {
    if (awaited === null || (view.previewBusy && awaited === staged)) return;
    setAwaited(null);
    if (awaited === staged) latestSubmit.current();
  }, [awaited, staged, view.previewBusy]);
  // Applied is done: the new outline says so. It stays only to tell of a change that did not finish cleanly.
  const isDone = view.applied && view.message === refinementApplyOutcomeText(view.kind, currentRadius, 'published');
  const { close } = workflow;
  useEffect(() => { if (isDone) close(view.token); }, [close, isDone, view.token]);
  const saveReason = view.ready && !view.bounds ? COPY.saveEmpty : null;
  const previewFailed = !view.previewBusy && !view.preview && view.ready;
  // The workflow reports a failed preview as its message too; the line below already says it.
  const message = view.message === COPY.previewFailed && previewFailed ? null : view.message;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SelectionRefinementPreview workflow={workflow} view={view} />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-3 pt-1">
        <div className="space-y-1.5">
          <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.operation}</div>
          <div className="grid grid-cols-3 gap-0.5 rounded bg-control-fill p-0.5" role="group" aria-label={COPY.operation}>
            {(Object.keys(COPY.operations) as RefinementKind[]).map((kind) => (
              <button key={kind} type="button" aria-pressed={kind === view.kind}
                className={BUTTON_SEGMENT}
                onClick={() => workflow.change(view.token, kind)}>{COPY.operations[kind]}</button>
            ))}
          </div>
        </div>
        {hair ? <HairBrush onSubmit={submit} strokes={hair} view={view} workflow={workflow} /> : <div className="space-y-1.5">
          <SelectionRefinementNumberInput key={view.kind} inputRef={radiusInputRef} onSubmit={submit}
            value={currentRadius} onCommit={(radius) => workflow.change(view.token, view.kind, radius)} />
          <div onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing) return;
              event.preventDefault();
              submit();
            }}>
            <Slider defaultValue={REFINEMENT_START_RADII[view.kind]} fineDrag label={COPY.radius} min={REFINEMENT_RADIUS.min} max={REFINEMENT_RADIUS.max} trackSpan={RADIUS_TRACK_SPAN} step={1} valueText={`${currentRadius} px`}
              onChange={(radius) => workflow.change(view.token, view.kind, radius)}
              value={Number.isFinite(currentRadius) ? Math.min(REFINEMENT_RADIUS.max, Math.max(REFINEMENT_RADIUS.min, currentRadius)) : 0} />
          </div>
        </div>}
        {view.kind === 'edge' && <EdgeRefinementArea workflow={workflow} view={view} />}
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.view}</span>
            {/* Beside the label, so the panel keeps its height while a radius is dragged. */}
            {view.previewBusy && view.ready ? <span id={previewStatusId} className="whitespace-nowrap text-[11px] text-secondary">{COPY.previewBusy}</span> : null}
          </span>
          <Select className="w-36 shrink-0" label={COPY.view} value={view.mode} onChange={(mode) => workflow.mode(view.token, mode as RefinementViewMode)}
            options={(Object.keys(COPY.views) as RefinementViewMode[]).map((mode) => ({ value: mode, label: COPY.views[mode] }))} />
        </div>
        {previewFailed ? <p id={previewStatusId} className="text-[11px] text-secondary">{COPY.previewFailed}</p> : null}
        {view.ready && blocked ? <p id={reasonId} className={hair ? 'sr-only' : 'text-[11px] text-secondary'}>{blocked}</p> : null}
        {saveReason ? <p id={saveReasonId} className={message ? 'sr-only' : 'text-[11px] text-secondary'}>{saveReason}</p> : null}
        <p role="status" aria-live="polite" aria-atomic="true" className="text-[11px] text-secondary empty:hidden">{message ?? ''}</p>
      </div>
      <div className={`flex shrink-0 items-center gap-2 border-t border-hairline bg-dialog-footer px-3.5 py-2.5 ${view.ready ? 'justify-between' : 'justify-end'}`}>
        {view.ready ? <button
          type="button"
          className={`${DIALOG_CANCEL_BUTTON_CLASS} ${QUIET_ARIA_DISABLED} whitespace-nowrap px-2`}
          aria-disabled={saveReason ? 'true' : undefined}
          aria-describedby={saveReason ? saveReasonId : undefined}
          title={saveReason ?? undefined}
          onClick={() => {
            if (!saveReason) workflow.save(view.token, view.decision);
          }}
        >{COPY.save}</button> : null}
        {view.ready ? (<div className="flex shrink-0 items-center gap-1.5">
          {!view.applied ? (
            <button type="button" className={`${DIALOG_CANCEL_BUTTON_CLASS} whitespace-nowrap px-2.5`}
              onClick={() => workflow.close(view.token)}>{COPY.cancel}</button>
          ) : null}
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
