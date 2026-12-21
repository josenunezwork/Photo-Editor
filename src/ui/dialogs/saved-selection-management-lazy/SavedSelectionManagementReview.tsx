import { useLayoutEffect, useRef, type RefObject } from 'react';
import { SquareDashed, Trash2 } from 'lucide-react';

import { normalizeSavedSelectionName } from '@/model/SavedSelection';
import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { Select } from '@/ui/primitives/Select';
import { BUTTON_DANGER_GHOST } from '@/ui/primitives/buttonStyles';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { managementNameProblem } from './savedSelectionManagementModel';
import { SAVED_SELECTION_MANAGEMENT_COPY as COPY, managementDeletePreview, managementRefusal, managementRenamePreview, managementRowSummary } from './savedSelectionManagementCopy';

const FIELD = 'focus-ring h-8 w-full min-w-0 rounded border-0 bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:hover:bg-[var(--button-disabled-fill)]';
const DANGER_BUTTON = 'btn btn-solid btn-danger focus-ring-danger mo-press min-h-11 md:min-h-8 [@media(pointer:coarse)]:min-h-11 rounded border border-transparent bg-danger-action px-3 text-[12px] font-medium text-white '
  + '[&:not(:focus-visible)]:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_1px_2px_rgba(0,0,0,0.3)] transition-[background-color,transform] duration-[var(--motion-fast)] ease-pro '
  + 'hover:bg-danger-action-hover';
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
    <section aria-labelledby="saved-selection-management-inventory" className="space-y-2">
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <h3 className={DIALOG_SECTION_LABEL_CLASS} id="saved-selection-management-inventory">{view.ready ? COPY.inventory : COPY.lastInventory}</h3>
        <p className="min-w-0 truncate text-[11px] text-muted" title={view.documentName}>{view.documentName}</p>
      </div>
      {view.rows.length ? <ol className="overflow-hidden rounded-floating bg-control-fill">
        {view.rows.map((row) => {
          const current = row.id === view.selectedId;
          return <li key={row.id} data-management-row-current={current || undefined}
            className={'flex min-w-0 items-center gap-3 border-t border-hairline px-3 py-2 first:border-t-0' + (current ? ' bg-accent-surface' : '')}>
            <span aria-hidden="true" className={'flex h-8 w-8 shrink-0 items-center justify-center rounded ' + (current ? 'bg-action text-on-action' : 'bg-inset text-secondary')}>
              <SquareDashed className="h-3.5 w-3.5" />
            </span>
            <span aria-hidden="true" className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium text-primary">{row.name}</span>
              <span className="block break-words text-[11px] leading-4 tabular-nums text-muted">{managementRowSummary(row)}</span>
            </span>
            <span aria-hidden="true" className="inline-flex h-6 shrink-0 items-center rounded-full bg-elevated px-2.5 text-[12px] font-medium tabular-nums text-secondary">{COPY.slot(row.slot)}</span>
            <span className="sr-only">{row.label}</span>
          </li>;
        })}
      </ol> : <DialogEmptyState icon={SquareDashed} message={COPY.empty} />}
    </section>
    {view.rows.length ? <>
      {view.rows.length > 1 ? <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2">
        <span className="text-[12px] text-secondary">{COPY.source}</span>
        <Select className="min-w-0" disabled={!view.ready || view.composing} label={COPY.source} value={view.selectedId}
          onChange={(value) => change({ selectedId: value })}
          options={view.rows.map((row) => ({ value: row.id, label: COPY.option(row.slot, row.name) }))} />
      </div> : null}
      {view.deleting && selected ? <section aria-labelledby="saved-selection-management-delete" className="space-y-3 rounded-floating bg-danger-surface p-3">
        <h3 className="flex items-center gap-2 break-words text-[13px] font-medium text-primary" id="saved-selection-management-delete">
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-danger" />{managementDeletePreview(selected.slot, selected.name)}</h3>
        <DialogChecklist label={COPY.deleteFactsLabel} facts={COPY.deleteFacts} />
        <p className="sr-only" id="saved-selection-management-delete-facts">{COPY.deletePreservation}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} data-management-keep-selection onClick={(event) => {
            requestFocus('name', event.currentTarget); change({ deleting: false });
          }}>{COPY.cancelDelete}</button>
          <button type="button" disabled={!view.ready} className={DANGER_BUTTON} aria-describedby="saved-selection-management-delete-facts"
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
          <label className="text-[12px] text-secondary" htmlFor="saved-selection-management-name">{COPY.name}</label>
          <input className={FIELD}
            id="saved-selection-management-name" value={view.name} maxLength={256} disabled={!view.ready}
            placeholder={COPY.namePlaceholder} aria-describedby="saved-selection-management-name-review"
            onCompositionStart={() => change({ composing: true })}
            onCompositionEnd={(event) => change({ composing: false, name: event.currentTarget.value })}
            onChange={(event) => change({ name: event.currentTarget.value })} />
        </div>
        <div className="break-words pl-[104px] text-[11px] leading-4 text-muted" id="saved-selection-management-name-review">
          {selected && view.name.trim() && normalizeSavedSelectionName(view.name) !== selected.name
            ? <p className="text-secondary">{managementRenamePreview(selected.slot, selected.name, normalizeSavedSelectionName(view.name))}</p> : null}
          {problem ? <p className="text-danger">{managementRefusal(problem)}</p> : <p className="sr-only">{COPY.renamePreservation}</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button className={`${BUTTON_DANGER_GHOST} ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto`} disabled={!view.ready || view.composing || !selected} type="button"
            onClick={(event) => { requestFocus('delete', event.currentTarget); change({ deleting: true }); }}>{COPY.deleteReview}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!view.ready || view.composing || !selected || !!problem} type="submit">{COPY.rename}</button>
        </div>
      </form>}
    </> : null}
    {view.rows.length ? <DialogDetails summary={COPY.howItWorks}>
      <div className="space-y-2 leading-5"><p>{COPY.description}</p><p>{COPY.renamePreservation}</p><p>{COPY.deletePreservation}</p></div>
    </DialogDetails> : null}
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
