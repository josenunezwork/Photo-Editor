import * as Popover from '@radix-ui/react-popover';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { useId, useRef, useState, type RefObject } from 'react';
import { PROJECT_SUBSET_COPY } from './projectSubsetCopy';
import { PROJECT_COLLECTION_APPEND_COPY } from './projectCollectionAppendCopy';
import { PROJECT_SELECTION_INSPECTOR_COPY } from './projectDocumentSelectionInspectorCopy';
import { PROJECT_SNAPSHOT_OPEN_COPY } from './projectSnapshotOpenCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { PROJECT_METHODS_LAUNCH } from './projectMethodsRequest';

const BUTTON_BASE = 'focus-ring min-h-7 rounded border px-2 py-0.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';
const BUTTON = BUTTON_BASE + ' border-border bg-input text-secondary hover:bg-hover hover:text-primary';
const QUIET_BUTTON = BUTTON_BASE + ' border-transparent text-secondary hover:bg-hover hover:text-primary';
const ASK_BUTTON = BUTTON_BASE + ' border-transparent bg-ask-muted font-medium text-primary hover:bg-hover';

/**
 * Selection mode toggle in the project page's filter row. The toolbar below
 * appears only once a selection mode or selection exists, and its Clear falls back to this button.
 */
export function ProjectDocumentSelectionToggle({ enabled, busy, photosOnly, triggerRef, onToggle }: {
  enabled: boolean; busy: boolean; photosOnly: boolean; triggerRef: RefObject<HTMLButtonElement>; onToggle: () => void;
}) {
  return <button aria-pressed={enabled} className={BUTTON + ' h-8'} disabled={busy} onClick={onToggle} ref={triggerRef}
    type="button">{enabled ? COPY.finish : photosOnly ? COPY.selectPhotos : COPY.select}</button>;
}

export function ProjectDocumentSelectionToolbar({ enabled, total, hidden, shown, busy, canExport, triggerRef, isCurrentView, inspecting, inspectionId, inspectionTriggerRef, onInspect, onSelectShown, onClear, onReveal, onCull, onExport, onCreateProject, onAddToProject, onOpenSelected, onRemove, onRating, onFlag, onClearProductDetails, onRename, onAskSet, onMakeConsistent }: {
  onRename: () => void;
  onClearProductDetails?: () => void;
  onAskSet?: () => void;
  onMakeConsistent?: () => void;
  inspecting: boolean; inspectionId: string; inspectionTriggerRef: RefObject<HTMLButtonElement>; onInspect: () => void;
  enabled: boolean; total: number; hidden: number; shown?: number; busy: boolean; canExport: boolean;
  triggerRef: RefObject<HTMLButtonElement>; isCurrentView: () => boolean;
  onSelectShown: () => void; onClear: () => void; onReveal: () => void;
  onCull: () => void; onExport: () => void; onCreateProject: (opener: HTMLButtonElement) => void; onRemove: () => void;
  onOpenSelected: (opener: HTMLButtonElement) => void;
  onAddToProject: (opener: HTMLButtonElement) => void;
  onRating: (value: number | null) => void; onFlag: (value: 'pick' | 'reject' | null) => void;
}) {
  const [rating, setRating] = useState('clear');
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const suppressCloseFocusRef = useRef(false);
  const methodsReasonId = useId();
  const unavailable = busy || total === 0;
  const needsMorePhotos = total > 0 && total < 3;
  if (!enabled && total === 0 && !inspecting) return null;
  const runInlineAction = (action: () => void) => {
    setActionsOpen(false);
    action();
  };
  const runOverlayAction = (action: (opener: HTMLButtonElement) => void, fallback: HTMLButtonElement) => {
    suppressCloseFocusRef.current = true;
    setActionsOpen(false);
    action(actionsTriggerRef.current ?? fallback);
  };
  return <div className="sticky -top-4 z-20 -mx-1 bg-app px-1 pb-1 pt-1.5" data-project-selection-sticky="true">
    <section aria-label={COPY.select} className="flex flex-wrap items-center justify-between gap-1.5 rounded border border-border bg-panel px-2 py-1 shadow-sm shadow-black/20" data-project-selection-bar="true">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {enabled || total > 0 ? <span aria-live="polite" aria-atomic="true" className="numeric text-[11px] font-medium text-primary" data-project-selection-count="true">{COPY.selected(total, hidden)}</span> : null}
        {total > 0 || inspecting ? <button aria-controls={inspectionId} aria-expanded={inspecting} className={BUTTON}
          onClick={event => {
            if (inspecting && total === 0 && isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) triggerRef.current?.focus();
            onInspect();
          }} ref={inspectionTriggerRef} type="button">{PROJECT_SELECTION_INSPECTOR_COPY.title}</button> : null}
        {enabled || total > 0 ? <>
          <button className={QUIET_BUTTON} disabled={busy || shown === 0} onClick={onSelectShown} type="button">{COPY.selectShown}</button>
          <button className={QUIET_BUTTON} disabled={unavailable} onClick={event => {
            if (!enabled && isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) triggerRef.current?.focus();
            onClear();
          }} type="button">{COPY.clearSelection}</button>
          {hidden > 0 ? <button className={QUIET_BUTTON} disabled={busy} onClick={onReveal} type="button">{COPY.reveal}</button> : null}
        </> : null}
      </div>
      {enabled || total > 0 ? <div className="flex flex-wrap items-center gap-1.5">
        {onAskSet ? <button className={ASK_BUTTON} data-project-selection-ask="true" disabled={unavailable} onClick={onAskSet} type="button">{COPY.ask}</button> : null}
        {onMakeConsistent ? <button aria-describedby={needsMorePhotos ? methodsReasonId : undefined} aria-disabled={needsMorePhotos || undefined}
          className={BUTTON + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50'} data-project-selection-methods="true"
          disabled={unavailable} onClick={() => { if (!needsMorePhotos) onMakeConsistent(); }} type="button">{PROJECT_METHODS_LAUNCH}</button> : null}
        <Popover.Root open={actionsOpen && !unavailable} onOpenChange={setActionsOpen}>
        <Popover.Trigger asChild><button className={BUTTON} ref={actionsTriggerRef} type="button" disabled={unavailable}>{COPY.actions}</button></Popover.Trigger>
        <Popover.Portal><Popover.Content align="end" className="z-40 flex max-w-lg flex-wrap gap-2 rounded border border-border bg-panel-raised p-3 shadow-xl"
          onCloseAutoFocus={event => {
            if (suppressCloseFocusRef.current) {
              event.preventDefault();
              suppressCloseFocusRef.current = false;
            }
          }}>
        <button className={BUTTON} disabled={unavailable} onClick={event => runOverlayAction(() => onRename(), event.currentTarget)} type="button">{PROJECT_GRID_COPY.rename}</button>
        <button className={BUTTON} disabled={unavailable || !canExport} onClick={event => runOverlayAction(onOpenSelected, event.currentTarget)} type="button">{PROJECT_SNAPSHOT_OPEN_COPY.launch}</button>
        <button className={BUTTON} disabled={unavailable} onClick={event => runOverlayAction(onCreateProject, event.currentTarget)} type="button">{PROJECT_SUBSET_COPY.launch}</button>
        <button className={BUTTON} disabled={unavailable} onClick={event => runOverlayAction(onAddToProject, event.currentTarget)} type="button">{PROJECT_COLLECTION_APPEND_COPY.launch}</button>
        <button className={BUTTON} disabled={unavailable} onClick={event => runOverlayAction(() => onCull(), event.currentTarget)} type="button">{COPY.cull}</button>
        <button className={BUTTON} disabled={unavailable || !canExport} onClick={() => runInlineAction(onExport)} type="button">{COPY.export}</button>
        <select aria-label={COPY.rating} className={BUTTON} disabled={unavailable} onChange={event => setRating(event.currentTarget.value)} value={rating}>
          <option value="clear">{COPY.unrated}</option>
          {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{COPY.ratingValue(value)}</option>)}
        </select>
        <button className={BUTTON} disabled={unavailable} onClick={() => runInlineAction(() => onRating(rating === 'clear' ? null : Number(rating)))} type="button">{COPY.applyRating}</button>
        <button className={BUTTON} disabled={unavailable} onClick={() => runInlineAction(() => onFlag('pick'))} type="button">{COPY.pick}</button>
        <button className={BUTTON} disabled={unavailable} onClick={() => runInlineAction(() => onFlag('reject'))} type="button">{COPY.reject}</button>
        <button className={BUTTON} disabled={unavailable} onClick={() => runInlineAction(() => onFlag(null))} type="button">{COPY.clearFlag}</button>
        {onClearProductDetails ? <button className={BUTTON} data-project-selection-clear-product="true" disabled={unavailable} onClick={() => runInlineAction(onClearProductDetails)} type="button">{COPY.clearProductDetails}</button> : null}
        <button className={BUTTON + ' hover:border-danger'} disabled={unavailable} onClick={event => runOverlayAction(() => onRemove(), event.currentTarget)} type="button">{COPY.remove}</button>
        </Popover.Content></Popover.Portal></Popover.Root>
      </div> : null}
      {onMakeConsistent && needsMorePhotos ? <p className="basis-full text-[11px] text-secondary" id={methodsReasonId}>{COPY.consistencySelectionMinimum}</p> : null}
    </section>
  </div>;
}
