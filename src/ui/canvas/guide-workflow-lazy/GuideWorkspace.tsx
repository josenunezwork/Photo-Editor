import { useId, useLayoutEffect, useRef } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';

import type { GuideOrientation } from '@/model/Guide';
import type { GuideWorkspaceProps } from '@/ui/canvas/overlay/guideWorkflowTypes';
import { dialogSurfaceClass, DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS } from '@/ui/primitives/dialogLayout';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';

import { GUIDE_WORKFLOW_COPY as COPY, guideBoundsText, guideDeleteText, guideInventoryText, guideRowText } from './guideWorkflowCopy';
import { nudgeGuideCoordinate, type GuideFilter } from './guideWorkflowModel';
import { useGuideWorkflow } from './useGuideWorkflow';

const BUTTON = 'focus-ring rounded border border-border bg-input px-3 py-2 text-[12px] text-primary hover:bg-hover disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';
const PAGE_BUTTON = BUTTON + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-input';

export function GuideWorkspace(props: GuideWorkspaceProps) {
  const workflow = useGuideWorkflow(props);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const focusFieldOnSelectRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const addHorizontalRef = useRef<HTMLButtonElement>(null);
  const previousFocusStateRef = useRef({ deleteReview: false, selected: false });
  const composingRef = useRef(false);
  const descriptionId = useId();
  const fieldId = useId();
  const { draft, inventory, editable } = workflow;
  const selected = draft.selected;
  const dirty = selected !== null && draft.coordinate !== selected.position.toString();
  const firstPage = inventory.page === 0;
  const lastPage = inventory.page + 1 >= inventory.pages;
  useLayoutEffect(() => {
    if (!focusFieldOnSelectRef.current) return;
    focusFieldOnSelectRef.current = false;
    if (selected) fieldRef.current?.focus();
  }, [selected]);
  useLayoutEffect(() => {
    const previous = previousFocusStateRef.current;
    previousFocusStateRef.current = { deleteReview: draft.deleteReview, selected: selected !== null };
    // Disabling or unmounting the focused control drops focus to the page; only then put it back somewhere useful.
    const active = document.activeElement;
    const lost = !active || active === document.body || active === surfaceRef.current || !active.isConnected || Boolean(editorRef.current?.contains(active));
    if (!lost) return;
    if (!previous.deleteReview && draft.deleteReview) cancelDeleteRef.current?.focus();
    else if (previous.selected && !selected && draft.outcome === COPY.deleted) {
      (listRef.current?.querySelector<HTMLButtonElement>('button[data-guide-id]:not(:disabled)') ?? addHorizontalRef.current)?.focus();
    } else if (previous.deleteReview && !draft.deleteReview && selected) deleteRef.current?.focus();
  }, [draft.deleteReview, draft.outcome, selected]);
  const addGuide = (orientation: GuideOrientation) => {
    focusFieldOnSelectRef.current = true;
    workflow.add(orientation);
  };
  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) props.close(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content ref={surfaceRef} data-gimpshop-focus-layer="true" data-guide-workspace={props.visit.token}
        aria-describedby={descriptionId} className={dialogSurfaceClass({ widthClass: 'w-[min(640px,calc(100vw-24px))]' })}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (props.present(props.visit)) surfaceRef.current?.focus({ preventScroll: true });
          else props.retire();
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
            // Text keeps browser Undo; this scope prevents document shortcuts from reaching the canvas.
            event.stopPropagation();
          }
        }}
        onEscapeKeyDown={(event) => {
          if (props.visit.busy || event.isComposing || event.keyCode === 229 || composingRef.current || escapeBelongsToActiveDraft(event.target)) event.preventDefault();
          else if (draft.deleteReview) { event.preventDefault(); workflow.cancelDelete(); }
        }}>
        <div className={DIALOG_HEADER_CLASS}>
          <DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
          <button className={BUTTON} onClick={() => props.close()} type="button">{COPY.close}</button>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-3'}>
          <DialogPrimitive.Description id={descriptionId} className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[12px] text-secondary">{COPY.filter}
              <select className="focus-ring ml-2 rounded border border-control bg-input px-2 py-1 text-primary [@media(pointer:coarse)]:min-h-11" value={draft.filter}
                onChange={(event) => workflow.setFilter(event.target.value as GuideFilter)}>
                <option value="all">{COPY.all}</option><option value="vertical">{COPY.vertical}</option><option value="horizontal">{COPY.horizontal}</option>
              </select>
            </label>
            <p className="text-[12px] text-secondary">{guideInventoryText(inventory.total, inventory.page, inventory.pages)}</p>
          </div>
          {!inventory.valid ? <p className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] text-primary" role="status">{inventory.reason === 'unavailable' ? COPY.unavailable : COPY.invalid}</p> : null}
          <div className="max-h-[240px] space-y-1 overflow-y-auto rounded border border-border p-1" role="group" aria-label={COPY.title} ref={listRef}>
            {inventory.rows.map((row) => <button key={row.id} data-guide-id={row.id} className={BUTTON + ' flex w-full flex-wrap items-center justify-between gap-1 text-left' + (selected?.id === row.id ? ' border-accent bg-accent-surface' : '')}
              aria-pressed={selected?.id === row.id} disabled={!editable || draft.deleteReview} onClick={() => workflow.choose(row)} type="button">
              <span className="numeric">{guideRowText(row)}</span>
            </button>)}
            {inventory.valid && inventory.total === 0 ? <p className="p-2 text-[12px] text-secondary">{COPY.empty}</p> : null}
            {inventory.valid && inventory.total === 0 ? <div className="space-y-2 p-2">
              <div className="flex flex-wrap gap-2">
                <button ref={addHorizontalRef} className={BUTTON} disabled={!editable} onClick={() => addGuide('horizontal')} type="button">{COPY.addHorizontal}</button>
                <button className={BUTTON} disabled={!editable} onClick={() => addGuide('vertical')} type="button">{COPY.addVertical}</button>
              </div>
              <p className="text-[12px] text-secondary">{COPY.rulerHint}</p>
            </div> : null}
          </div>
          <div className="flex items-center justify-between gap-2">
            {/* aria-disabled, not disabled: a natively disabled button drops keyboard focus when paging reaches an end. */}
            <button className={PAGE_BUTTON} aria-disabled={firstPage || undefined}
              onClick={() => { if (!firstPage) workflow.setPage(inventory.page - 1); }} type="button">{COPY.previous}</button>
            <button className={PAGE_BUTTON} aria-disabled={lastPage || undefined}
              onClick={() => { if (!lastPage) workflow.setPage(inventory.page + 1); }} type="button">{COPY.next}</button>
          </div>
          {selected ? <div ref={editorRef} data-guide-id={selected.id} className="space-y-2 rounded border border-border bg-panel-raised p-3">
            <p className="numeric text-[12px] text-primary">{guideRowText(selected)}</p>
            <label className="block text-[12px] text-secondary" htmlFor={fieldId}>{selected.orientation === 'vertical' ? COPY.positionX : COPY.positionY}</label>
            <input ref={fieldRef} id={fieldId} form="" type="text" inputMode="text" maxLength={64} value={draft.coordinate}
              disabled={!editable || draft.deleteReview} data-draft-active={dirty ? 'true' : undefined}
              aria-invalid={dirty && !workflow.coordinateValid || undefined} aria-describedby={descriptionId}
              className="focus-ring numeric w-full rounded border border-control bg-input px-3 py-2 text-[13px] text-primary disabled:opacity-50 [@media(pointer:coarse)]:min-h-11"
              onChange={(event) => workflow.setCoordinate(event.target.value)} onCompositionStart={() => { composingRef.current = true; }}
              onCompositionEnd={() => { composingRef.current = false; }} onKeyDown={(event) => {
                event.stopPropagation();
                if (event.nativeEvent.isComposing || event.keyCode === 229 || composingRef.current) return;
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  if (!editable || draft.deleteReview) return;
                  const delta = (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1);
                  const next = nudgeGuideCoordinate(draft.coordinate, selected, props.visit, delta);
                  if (next !== null) workflow.setCoordinate(next.toString());
                  return;
                }
                if (event.key === 'Escape' && dirty) { event.preventDefault(); workflow.resetCoordinate(); }
                if (event.key === 'Enter') { event.preventDefault(); if (editable && workflow.coordinateValid) workflow.move(); }
              }} />
            <p className="text-[11px] text-secondary">{guideBoundsText(workflow.maxPosition)}</p>
            {dirty && !workflow.coordinateValid ? <p className="text-[12px] text-primary">{COPY.invalidCoordinate}</p> : null}
            <p className="text-[11px] text-secondary">{COPY.draft} {COPY.precision}</p>
            <div className="flex flex-wrap gap-2">
              <button className={BUTTON} disabled={!editable || !workflow.coordinateValid || draft.deleteReview}
                onClick={() => { if (!composingRef.current) workflow.move(); }} type="button">{COPY.move}</button>
              <button ref={deleteRef} className={BUTTON} disabled={!editable || draft.deleteReview} onClick={workflow.prepareDelete} type="button">{COPY.delete}</button>
              <button className={BUTTON} disabled={!editable || !props.visit.showGuides || draft.deleteReview} onClick={workflow.locate} type="button">{COPY.locate}</button>
            </div>
            {draft.deleteReview ? <div className="space-y-2 rounded border border-danger bg-danger-surface p-2">
              <p className="break-all text-[12px] text-primary">{guideDeleteText(selected)}</p>
              <button className={BUTTON + ' border-danger bg-danger-action text-white hover:bg-danger-action-hover'} disabled={!editable} onClick={workflow.confirmDelete} type="button">{COPY.confirmDelete}</button>
              <button ref={cancelDeleteRef} className={BUTTON + ' ml-2'} onClick={workflow.cancelDelete} type="button">{COPY.cancelDelete}</button>
            </div> : null}
          </div> : <p className="text-[12px] text-secondary">{COPY.choose}</p>}
          {!props.visit.showGuides ? <div className="space-y-2">
            <p className="text-[12px] text-secondary">{COPY.hidden}</p>
            <button className={BUTTON} disabled={!editable || draft.deleteReview} onClick={workflow.show} type="button">{COPY.show}</button>
          </div> : null}
          <div aria-live="polite" aria-atomic="true" className="space-y-1 text-[12px] text-secondary">
            {props.message ? <p>{props.message}</p> : null}{draft.outcome ? <p>{draft.outcome}</p> : null}
          </div>
          {props.visit.retired || !inventory.valid ? <button className={BUTTON} onClick={props.reviewCurrent} type="button">{COPY.review}</button> : null}
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
