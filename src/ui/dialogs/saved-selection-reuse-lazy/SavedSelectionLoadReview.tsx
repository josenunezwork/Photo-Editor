import type { RefObject } from 'react';
import { createPortal } from 'react-dom';

import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { ToggleGroup } from '@/ui/primitives';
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
        <label className="text-[11px] text-muted" htmlFor="continuing-saved-selection-source">{COPY.source}</label>
        <select aria-label={COPY.sourceLabel} className="focus-ring h-8 min-w-0 rounded border border-control bg-input px-2 text-[12px] text-primary"
          id="continuing-saved-selection-source" value={view.sourceId} disabled={!view.ready}
          onChange={(event) => change({ sourceId: event.currentTarget.value })}>
          {view.rows.map((row) => <option key={row.id} value={row.id}>{row.label}</option>)}
        </select>
        <span className="text-[11px] text-muted">{COPY.combine}</span>
        <div className="min-w-0 overflow-x-auto">
          <ToggleGroup coarse="floor" label={COPY.combineLabel} value={view.mode}
            items={SAVED_SELECTION_DIALOG_COPY.combineItems.map((item) => ({ ...item, disabled: !view.ready }))}
            onValueChange={(value) => {
              if (value === 'replace' || value === 'add' || value === 'subtract' || value === 'intersect') change({ mode: value });
            }} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-[11px] text-secondary" htmlFor="continuing-saved-selection-invert">
        <input checked={view.invert} className="focus-ring h-3.5 w-3.5 rounded border border-control bg-input"
          disabled={!view.ready} id="continuing-saved-selection-invert" type="checkbox"
          onChange={(event) => change({ invert: event.currentTarget.checked })} />{COPY.invert}
      </label>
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
