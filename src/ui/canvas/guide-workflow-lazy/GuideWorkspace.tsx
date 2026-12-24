import { useId, useLayoutEffect, useRef, useState } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Ruler, SeparatorHorizontal, SeparatorVertical, X } from 'lucide-react';

import type { GuideOrientation } from '@/model/Guide';
import type { GuideWorkspaceProps } from '@/ui/canvas/overlay/guideWorkflowTypes';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import {
  dialogSurfaceClass, DIALOG_BODY_CLASS, DIALOG_HEADER_RICH_CLASS, DIALOG_RICH_TITLE_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBTITLE_CLASS,
  DIALOG_OVERLAY_CLASS,
} from '@/ui/primitives/dialogLayout';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetStyle } from '@/ui/dialogs/photoSheet';
import { DialogIconTile } from '@/ui/primitives/dialogParts';
import { IconButton } from '@/ui/primitives/IconButton';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { escapeBelongsToActiveDraft } from '@/ui/primitives/draftInput';
import { FIELD_FIGURE_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { GUIDE_WORKFLOW_COPY as COPY, guideBoundsText, guideDeleteText, guideCountText, guidePageText, guideRowText } from './guideWorkflowCopy';
import { nudgeGuideCoordinate, type GuideFilter } from './guideWorkflowModel';
import { useGuideWorkflow } from './useGuideWorkflow';

const BUTTON = 'btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center justify-center rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';
const PAGE_BUTTON = BUTTON;
const DANGER_BUTTON = 'btn btn-solid btn-danger focus-ring-danger mo-press inline-flex min-h-7 items-center justify-center rounded bg-danger-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover [@media(pointer:coarse)]:min-h-11';
const ROW = 'focus-ring flex w-full flex-wrap items-center justify-between gap-1 rounded px-3 py-2 text-left text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent [@media(pointer:coarse)]:min-h-11';
const ORIENTATIONS = [{ value: 'horizontal', label: COPY.horizontal }, { value: 'vertical', label: COPY.vertical }];
const FILTERS = [{ value: 'all', label: COPY.all }, { value: 'horizontal', label: COPY.horizontal }, { value: 'vertical', label: COPY.vertical }];

export function GuideWorkspace(props: GuideWorkspaceProps) {
  const workflow = useGuideWorkflow(props);
  const sheetStyle = usePhotoSheetStyle(true);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const focusFieldOnSelectRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const addGuideRef = useRef<HTMLButtonElement>(null);
  const locateRef = useRef<HTMLButtonElement>(null);
  const [newOrientation, setNewOrientation] = useState<GuideOrientation>('horizontal');
  const previousFocusStateRef = useRef({ deleteReview: false, selected: false, showGuides: props.visit.showGuides });
  const composingRef = useRef(false);
  const descriptionId = useId();
  const fieldId = useId();
  const { draft, inventory, editable } = workflow;
  const selected = draft.selected;
  const dirty = selected !== null && draft.coordinate !== selected.position.toString();
  const firstPage = inventory.page === 0;
  const lastPage = inventory.page + 1 >= inventory.pages;
  const showGuides = props.visit.showGuides;
  useLayoutEffect(() => {
    if (!focusFieldOnSelectRef.current) return;
    focusFieldOnSelectRef.current = false;
    if (selected) fieldRef.current?.focus();
  }, [selected]);
  useLayoutEffect(() => {
    const previous = previousFocusStateRef.current;
    previousFocusStateRef.current = { deleteReview: draft.deleteReview, selected: selected !== null, showGuides };
    // Disabling or unmounting the focused control drops focus to the page; only then put it back somewhere useful.
    const active = document.activeElement;
    const lost = !active || active === document.body || active === surfaceRef.current || !active.isConnected || Boolean(editorRef.current?.contains(active));
    if (!lost) return;
    if (!previous.deleteReview && draft.deleteReview) cancelDeleteRef.current?.focus();
    else if (previous.selected && !selected && draft.outcome === COPY.deleted) {
      (listRef.current?.querySelector<HTMLButtonElement>('button[data-guide-id]:not(:disabled)') ?? addGuideRef.current)?.focus();
    } else if (previous.deleteReview && !draft.deleteReview && selected) deleteRef.current?.focus();
    else if (!previous.showGuides && showGuides) {
      // Show Guides unmounts itself; Locate just became usable, else the first guide row, else the dialog.
      const row = listRef.current?.querySelector<HTMLButtonElement>('button[data-guide-id]:not(:disabled)');
      const target = locateRef.current && !locateRef.current.disabled ? locateRef.current : row ?? surfaceRef.current;
      target?.focus({ preventScroll: true });
    }
  }, [draft.deleteReview, draft.outcome, selected, showGuides]);
  const addGuide = (orientation: GuideOrientation) => {
    focusFieldOnSelectRef.current = true;
    workflow.add(orientation);
  };
  return <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) props.close(); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={DIALOG_OVERLAY_CLASS + ' ' + PHOTO_SHEET_OVERLAY_CLASS} />
      <DialogPrimitive.Content ref={surfaceRef} data-gimpshop-focus-layer="true" data-guide-workspace={props.visit.token}
        aria-describedby={descriptionId} className={dialogSurfaceClass({ widthClass: 'w-[min(320px,calc(100vw-24px))]' })} style={sheetStyle}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (!props.present(props.visit)) props.retire();
          else if (fieldRef.current) { fieldRef.current.focus({ preventScroll: true }); fieldRef.current.select(); }
          else surfaceRef.current?.focus({ preventScroll: true });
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
        <div className={DIALOG_HEADER_RICH_CLASS}>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DialogIconTile icon={Ruler} tone="tool" />
            <div className="flex min-w-0 flex-1 flex-col">
              <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
              {inventory.valid && inventory.total > 0 ? <p className={DIALOG_SUBTITLE_CLASS}>{guideCountText(inventory.total)}</p> : null}
            </div>
          </div>
          <DialogPrimitive.Close asChild>
            <IconButton label={dialogCloseMeta(COPY.title).ariaLabel} size="lg"><X aria-hidden="true" className="h-4 w-4" /></IconButton>
          </DialogPrimitive.Close>
        </div>
        <div className={DIALOG_BODY_CLASS + ' space-y-3 !pt-0'}>
          <DialogPrimitive.Description id={descriptionId} className="sr-only">{COPY.description}</DialogPrimitive.Description>
          {inventory.valid && inventory.total === 0 && draft.filter === 'all' ? <div className="space-y-3">
            <p className="text-[12px] leading-4 text-secondary">{COPY.rulerHint}</p>
            <div className="flex items-center justify-between gap-2">
              <ToggleGroup coarse="floor" items={ORIENTATIONS} label={COPY.newOrientation} value={newOrientation}
                onValueChange={(value) => setNewOrientation(value as GuideOrientation)} />
              <button ref={addGuideRef} className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!editable} onClick={() => addGuide(newOrientation)} type="button">{COPY.addGuide}</button>
            </div>
          </div> : null}
          {inventory.total > 0 || draft.filter !== 'all' ? <>
            <div className="flex items-center gap-2">
              <span className="mr-auto text-[12px] text-secondary">{COPY.add}</span>
              <button aria-label={COPY.addHorizontal} className={BUTTON} disabled={!editable || draft.deleteReview} onClick={() => addGuide('horizontal')} type="button"><SeparatorHorizontal aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />{COPY.horizontal}</button>
              <button aria-label={COPY.addVertical} className={BUTTON} disabled={!editable || draft.deleteReview} onClick={() => addGuide('vertical')} type="button"><SeparatorVertical aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />{COPY.vertical}</button>
            </div>
            {inventory.total > 1 || draft.filter !== 'all' ? <div className="flex flex-col">
              <ToggleGroup coarse="floor" items={FILTERS} label={COPY.filter} value={draft.filter}
                onValueChange={(value) => workflow.setFilter(value as GuideFilter)} />
            </div> : null}
            {inventory.valid && inventory.total === 0 ? <p className="text-[12px] text-secondary">{COPY.filterEmpty}</p> : null}
          </> : null}
          {!inventory.valid ? <p className="rounded border border-warn-border bg-warn-surface p-2 text-[12px] text-primary" role="status">{inventory.reason === 'unavailable' ? COPY.unavailable : COPY.invalid}</p> : null}
          {inventory.rows.length > 0 ? <div className="max-h-[172px] space-y-0.5 overflow-y-auto rounded-floating bg-control-fill p-1" role="group" aria-label={COPY.title} ref={listRef}>
            {inventory.rows.map((row) => <button key={row.id} data-guide-id={row.id} className={ROW + (selected?.id === row.id ? ' bg-accent-surface-strong font-medium' : '')}
              aria-pressed={selected?.id === row.id} disabled={!editable || draft.deleteReview} onClick={() => workflow.choose(row)} type="button">
              <span className="numeric">{guideRowText(row)}</span>
            </button>)}
          </div> : null}
          {inventory.pages > 1 ? <div className="flex items-center justify-between gap-2">
            {/* aria-disabled, not disabled: a natively disabled button drops keyboard focus when paging reaches an end. */}
            <button className={PAGE_BUTTON} aria-disabled={firstPage || undefined}
              onClick={() => { if (!firstPage) workflow.setPage(inventory.page - 1); }} type="button">{COPY.previous}</button>
            <p className="text-[12px] tabular-nums text-secondary">{guidePageText(inventory.page, inventory.pages)}</p>
            <button className={PAGE_BUTTON} aria-disabled={lastPage || undefined}
              onClick={() => { if (!lastPage) workflow.setPage(inventory.page + 1); }} type="button">{COPY.next}</button>
          </div> : null}
          {selected ? <div ref={editorRef} data-guide-id={selected.id} className="space-y-2 rounded-floating bg-control-fill p-3">
            <div className="flex items-center gap-2">
            <label className="shrink-0 text-[12px] text-secondary" htmlFor={fieldId}>{selected.orientation === 'vertical' ? COPY.positionXShort : COPY.positionYShort}</label>
            <input ref={fieldRef} id={fieldId} aria-label={selected.orientation === 'vertical' ? COPY.positionX : COPY.positionY} form="" type="text" inputMode="text" maxLength={64} value={draft.coordinate}
              disabled={!editable || draft.deleteReview} data-draft-active={dirty ? 'true' : undefined}
              aria-invalid={dirty && !workflow.coordinateValid || undefined} aria-describedby={descriptionId}
              className={TEXT_FIELD_CLASS.dialog + FIELD_FIGURE_CLASS + ' min-w-0 flex-1'}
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
            <span className="shrink-0 text-[11px] tabular-nums text-secondary">{guideBoundsText(workflow.maxPosition)}</span>
            </div>
            {dirty && !workflow.coordinateValid ? <p className="text-[12px] text-primary">{COPY.invalidCoordinate}</p> : null}
            <div className="flex flex-wrap gap-2">
              <button className={BUTTON} disabled={!editable || !workflow.coordinateValid || draft.deleteReview}
                onClick={() => { if (!composingRef.current) workflow.move(); }} type="button">{COPY.move}</button>
              <button ref={deleteRef} aria-label={COPY.deleteLabel} className={BUTTON} disabled={!editable || draft.deleteReview} onClick={workflow.prepareDelete} type="button">{COPY.delete}</button>
              <button ref={locateRef} aria-label={COPY.locateLabel} className={BUTTON} disabled={!editable || !props.visit.showGuides || draft.deleteReview} onClick={workflow.locate} type="button">{COPY.locate}</button>
            </div>
            {draft.deleteReview ? <div className="space-y-2 rounded border border-danger bg-danger-surface p-3">
              <p className="break-all text-[12px] text-primary">{guideDeleteText(selected)}</p>
              <div className="flex justify-end gap-2">
                <button ref={cancelDeleteRef} aria-label={COPY.cancelDeleteLabel} className={BUTTON} onClick={workflow.cancelDelete} type="button">{COPY.cancelDelete}</button>
                <button className={DANGER_BUTTON} disabled={!editable} onClick={workflow.confirmDelete} type="button">{COPY.confirmDelete}</button>
              </div>
            </div> : null}
          </div> : inventory.total > 0 ? <p className="text-[12px] text-secondary">{COPY.choose}</p> : null}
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
