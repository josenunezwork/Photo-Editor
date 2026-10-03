import { useLayoutEffect, useRef, type RefObject } from 'react';

import { normalizeSavedSelectionName } from '@/model/SavedSelection';
import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { managementNameProblem } from './savedSelectionManagementModel';
import { SAVED_SELECTION_MANAGEMENT_COPY as COPY, managementDeletePreview, managementRefusal, managementRenamePreview } from './savedSelectionManagementCopy';
import { useSavedSelectionManagementWorkflow } from './useSavedSelectionManagementWorkflow';

export interface SavedSelectionManagementReviewProps {
  request: SavedSelectionDialogRequest;
  surfaceRef: RefObject<HTMLElement>;
  admit: () => boolean;
  renewed: (request: SavedSelectionDialogRequest) => void;
}

/** Browsing and drafts are inert; Rename and the separately reviewed Delete each consume one exact decision. */
export function SavedSelectionManagementReview(props: SavedSelectionManagementReviewProps) {
  const { view, change, review, apply } = useSavedSelectionManagementWorkflow(props);
  const focusRef = useRef<{ pending: 'name' | 'delete' | null; previous: WeakRef<HTMLElement> | null }>({ pending: null, previous: null });
  const selected = view.rows.find((row) => row.id === view.selectedId);
  const problem = selected ? managementNameProblem(view.name, view.rows, selected.id) : null;
  useLayoutEffect(() => {
    const focus = focusRef.current;
    if (!focus.pending) return;
    const pending = focus.pending, previous = focus.previous?.deref(), active = globalThis.document.activeElement;
    focus.pending = null; focus.previous = null;
    if (!globalThis.document.hasFocus() || globalThis.document.visibilityState !== 'visible'
      || (active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
        && active !== globalThis.document.documentElement && active !== previous)) return;
    if (previous?.isConnected && !previous.matches(':disabled')) return;
    const selector = !view.ready ? '[data-management-current-review]' : pending === 'delete' && view.deleting
      ? '[data-management-keep-selection]' : '#saved-selection-management-name';
    const target = props.surfaceRef.current?.querySelector<HTMLElement>(selector)
      ?? props.surfaceRef.current?.querySelector<HTMLElement>('[data-management-done]');
    if (target?.isConnected && !target.matches(':disabled')) target.focus({ preventScroll: true });
  });
  const requestFocus = (pending: 'name' | 'delete', previous: HTMLElement) => {
    focusRef.current = { pending, previous: new WeakRef(previous) };
  };
  return <div className="space-y-4">
    <section aria-labelledby="saved-selection-management-inventory" className="rounded border border-border bg-input p-3 text-[11px] leading-5 text-secondary">
      <h3 className="text-primary" id="saved-selection-management-inventory">{view.ready ? COPY.inventory : COPY.lastInventory}</h3>
      <p className="break-words">{view.documentName}</p>
      {view.rows.length ? <ol className="mt-2 space-y-1">
        {view.rows.map((row) => <li key={row.id} className="break-words">{row.label}</li>)}
      </ol> : <p className="mt-2">{COPY.empty}</p>}
    </section>
    {view.rows.length ? <>
      <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2">
        <label className="text-[11px] text-muted" htmlFor="saved-selection-management-source">{COPY.source}</label>
        <select className="focus-ring h-8 min-w-0 rounded border border-control bg-input px-2 text-[12px] text-primary"
          disabled={!view.ready || view.composing} id="saved-selection-management-source" value={view.selectedId}
          onChange={(event) => change({ selectedId: event.currentTarget.value })}>
          {view.rows.map((row) => <option value={row.id} key={row.id}>{row.label}</option>)}
        </select>
      </div>
      {view.deleting && selected ? <section aria-labelledby="saved-selection-management-delete" className="space-y-3 rounded border border-danger bg-input p-3">
        <h3 className="break-words text-[12px] text-primary" id="saved-selection-management-delete">{managementDeletePreview(selected.slot, selected.name)}</h3>
        <p className="text-[11px] leading-5 text-secondary">{COPY.deletePreservation}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} data-management-keep-selection onClick={(event) => {
            requestFocus('name', event.currentTarget); change({ deleting: false });
          }}>{COPY.cancelDelete}</button>
          <button type="button" disabled={!view.ready} className="focus-ring min-h-[32px] rounded border border-danger bg-danger-action px-3 text-[12px] text-white hover:bg-danger-action-hover disabled:cursor-not-allowed disabled:opacity-50"
            data-management-confirm-delete onClick={(event) => {
              requestFocus('name', event.currentTarget); apply('delete', view.decision);
            }}>{COPY.delete}</button>
        </div>
      </section> : <form className="space-y-3" onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
      }} onSubmit={(event) => {
        event.preventDefault();
        if (view.ready && !view.composing && selected && !problem) {
          const active = globalThis.document.activeElement;
          if (active instanceof HTMLElement) requestFocus('name', active);
          apply('rename', view.decision);
        }
      }}>
        <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2">
          <label className="text-[11px] text-muted" htmlFor="saved-selection-management-name">{COPY.name}</label>
          <input className="focus-ring h-8 min-w-0 rounded border border-control bg-input px-2 text-[12px] text-primary"
            id="saved-selection-management-name" value={view.name} maxLength={256} disabled={!view.ready}
            placeholder={COPY.namePlaceholder} aria-describedby="saved-selection-management-name-review"
            onCompositionStart={() => change({ composing: true })}
            onCompositionEnd={(event) => change({ composing: false, name: event.currentTarget.value })}
            onChange={(event) => change({ name: event.currentTarget.value })} />
        </div>
        <div className="break-words text-[11px] leading-5 text-secondary" id="saved-selection-management-name-review">
          {selected && view.name.trim() ? <p className="text-primary">{managementRenamePreview(selected.slot, selected.name, normalizeSavedSelectionName(view.name))}</p> : null}
          <p>{problem ? managementRefusal(problem) : COPY.renamePreservation}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!view.ready || view.composing || !selected} type="button"
            onClick={(event) => { requestFocus('delete', event.currentTarget); change({ deleting: true }); }}>{COPY.deleteReview}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!view.ready || view.composing || !selected || !!problem} type="submit">{COPY.rename}</button>
        </div>
      </form>}
    </> : null}
    <div role="status" aria-atomic="true" className="break-words text-[12px] leading-5 text-primary">
      {view.outcome ? <><h3 className="text-secondary">{COPY.latest}</h3><p>{view.outcome}</p></> : null}
      {view.message ? <p>{view.message}</p> : null}
    </div>
    {!view.ready ? <div className="flex justify-end">
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} type="button" data-management-current-review onClick={(event) => {
        requestFocus('name', event.currentTarget); review();
      }}>{COPY.review}</button>
    </div> : null}
  </div>;
}
