import { useLayoutEffect, useRef, type RefObject } from 'react';
import { SquareDashed } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';

import { normalizeSavedSelectionName } from '@/model/SavedSelection';
import type { SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import { Select } from '@/ui/primitives/Select';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { SAVED_SELECTION_RETURN_COPY } from '@/ui/dialogs/savedSelectionReturn';
import { managementNameProblem } from './savedSelectionManagementModel';
import { SAVED_SELECTION_MANAGEMENT_COPY as COPY, managementDeletePreview, managementRefusal, managementRenamePreview, managementRowSummary } from './savedSelectionManagementCopy';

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
  const { view, change, showCurrent, apply } = useSavedSelectionManagementWorkflow(props);
  const focusRef = useRef<{ pending: 'name' | 'delete' | null; previous: WeakRef<HTMLElement> | null }>({ pending: null, previous: null });
  const selected = view.rows.find((row) => row.id === view.selectedId);
  // Choosing and typing change only this dialog, so they go on while the window is away; a change waits for `view.ready`.
  const live = view.ready || view.hold === 'away';
  const problem = selected ? managementNameProblem(view.name, view.rows, selected.id) : null;
  useLayoutEffect(() => {
    const focus = focusRef.current;
    const active = globalThis.document.activeElement;
    // The control that had the keyboard went away or was switched off when the list was read again.
    const lost = active === globalThis.document.body || !!active?.matches(':disabled');
    const pending = focus.pending ?? (lost ? view.deleting ? 'delete' : 'name' : null), previous = focus.previous?.deref();
    if (!pending) return;
    focus.pending = null; focus.previous = null;
    if (!globalThis.document.hasFocus() || globalThis.document.visibilityState !== 'visible'
      || (!lost && active instanceof HTMLElement && active.isConnected && active !== globalThis.document.body
        && active !== globalThis.document.documentElement && active !== previous)) return;
    if (previous?.isConnected && !previous.matches(':disabled')) return;
    const selector = view.hold === 'person' ? '[data-management-current-review]' : pending === 'delete' && view.deleting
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
        <h3 className={DIALOG_SECTION_LABEL_CLASS} id="saved-selection-management-inventory">{live ? COPY.inventory : COPY.lastInventory}</h3>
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
      </ol> : <DialogEmptyState spot="selection" message={COPY.empty} />}
    </section>
    {view.rows.length ? <>
      {view.rows.length > 1 ? <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-2">
        <span className="text-[12px] text-secondary">{COPY.source}</span>
        <Select className="min-w-0" disabled={!live || view.composing} label={COPY.source} value={view.selectedId}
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
          <button type="button" disabled={!live} className={DANGER_BUTTON} aria-describedby="saved-selection-management-delete-facts"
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
          <input className={TEXT_FIELD_CLASS.dialog}
            id="saved-selection-management-name" value={view.name} maxLength={256} disabled={!live}
            placeholder={COPY.namePlaceholder} aria-describedby="saved-selection-management-name-review"
            onCompositionStart={() => change({ composing: true })}
            onCompositionEnd={(event) => change({ composing: false, name: event.currentTarget.value })}
            onChange={(event) => change({ name: event.currentTarget.value })} />
        </div>
        <div className="break-words pl-[104px] text-[11px] leading-4 text-muted" id="saved-selection-management-name-review">
          {selected && view.name.trim() && normalizeSavedSelectionName(view.name) !== selected.name
            ? <p className="text-secondary">{managementRenamePreview(selected.slot, selected.name, normalizeSavedSelectionName(view.name))}</p> : null}
          {problem ? <p className="text-ai-error-raised">{managementRefusal(problem)}</p> : <p className="sr-only">{COPY.renamePreservation}</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button className={DIALOG_CANCEL_BUTTON_CLASS + ' mr-auto hover:text-ai-error-raised'} disabled={!live || view.composing || !selected} type="button"
            onClick={(event) => { requestFocus('delete', event.currentTarget); change({ deleting: true }); }}>{COPY.deleteReview}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!live || view.composing || !selected || !!problem} type="submit">{COPY.rename}</button>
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
    {view.hold === 'person' ? <div className="flex justify-end">
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} type="button" data-management-current-review onClick={(event) => {
        requestFocus('name', event.currentTarget); showCurrent();
      }}>{SAVED_SELECTION_RETURN_COPY.show}</button>
    </div> : null}
  </div>;
}
