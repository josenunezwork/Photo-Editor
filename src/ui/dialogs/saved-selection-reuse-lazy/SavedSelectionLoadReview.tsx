import type { RefObject } from 'react';
import { createPortal } from 'react-dom';

import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { Checkbox, Select, ToggleGroup } from '@/ui/primitives';
import { DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { SAVED_SELECTION_DIALOG_COPY, savedSelectionSlotAddressLine } from '@/ui/dialogs/savedSelectionDialogCopy';
import { SAVED_SELECTION_LOAD_REVIEW_COPY as COPY } from './savedSelectionLoadReviewCopy';
import { useSavedSelectionLoadWorkflow } from './useSavedSelectionLoadWorkflow';

export interface SavedSelectionLoadReviewProps {
  request: SavedSelectionDialogRequest;
  surfaceRef: RefObject<HTMLElement>;
  actions: HTMLElement | null;
  admit: () => boolean;
  renewed: (request: SavedSelectionDialogRequest) => void;
}

/** Choosers contain detached metadata only; Apply is the sole native mutation gesture. */
export function SavedSelectionLoadReview(props: SavedSelectionLoadReviewProps) {
  const { view, change, review, apply } = useSavedSelectionLoadWorkflow(props);
  const selected = view.rows.find((row) => row.id === view.sourceId);
  // With nothing stored there is nothing to choose, combine or invert: the
  // empty sentence says why and how to store one, and Apply is not offered.
  const hasRows = view.rows.length > 0;
  return <div className="space-y-4">
    {hasRows ? <>
      <div className="grid grid-cols-[64px_minmax(0,1fr)] items-center gap-2">
        <span className="text-[11px] text-muted">{COPY.source}</span>
        <Select className="w-full" disabled={!view.ready} label={COPY.sourceLabel}
          onChange={(sourceId) => change({ sourceId })}
          options={view.rows.map((row) => ({ value: row.id, label: row.label }))} value={view.sourceId} />
        <span className="text-[11px] text-muted">{COPY.combine}</span>
        <div className="min-w-0 overflow-x-auto">
          <ToggleGroup coarse="floor" label={COPY.combineLabel} value={view.mode}
            items={SAVED_SELECTION_DIALOG_COPY.combineItems.map((item) => ({ ...item, disabled: !view.ready }))}
            onValueChange={(value) => {
              if (value === 'replace' || value === 'add' || value === 'subtract' || value === 'intersect') change({ mode: value });
            }} />
        </div>
      </div>
      <Checkbox checked={view.invert} disabled={!view.ready} id="continuing-saved-selection-invert" label={COPY.invert}
        onChange={(event) => change({ invert: event.currentTarget.checked })} />
    </> : <p className="text-[11px] text-secondary">{SAVED_SELECTION_DIALOG_COPY.empty}</p>}
    {/* The source picker already names the row; only the slot address is new here. */}
    {selected ? <p className="break-words text-[11px] leading-5 text-secondary">{savedSelectionSlotAddressLine(selected.slot)}</p> : null}
    {hasRows ? <section className="rounded border border-border bg-input p-3 text-[11px] leading-5 text-secondary">
      <h3 className="text-primary">{view.ready ? COPY.current : COPY.lastReviewed}</h3>
      <p className="break-words">{view.documentName}</p>
      <p>{view.bounds ? COPY.bounds(view.bounds.x, view.bounds.y, view.bounds.w, view.bounds.h) : view.hasSelection ? COPY.empty : COPY.none}</p>
    </section> : null}
    <div aria-atomic="true" className="break-words text-[12px] leading-5 text-primary" role="status">
      {view.applyOutcome ? <div><h3 className="text-secondary">{COPY.latestApply}</h3><p>{view.applyOutcome}</p></div> : null}
      {view.message ? <p>{view.message}</p> : null}
    </div>
    {props.actions && (hasRows || !view.ready) ? createPortal(<>
      {view.ready ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!selected} type="button"
        onClick={() => apply(view.decision)}>{COPY.apply}</button>
        : <button className={DIALOG_SUBMIT_BUTTON_CLASS} type="button" onClick={review}>{COPY.review}</button>}
    </>, props.actions) : null}
  </div>;
}
