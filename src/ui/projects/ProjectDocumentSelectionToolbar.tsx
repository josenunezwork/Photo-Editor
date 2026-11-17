import * as Popover from '@radix-ui/react-popover';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { useState, type RefObject } from 'react';
import { PROJECT_SUBSET_COPY } from './projectSubsetCopy';
import { PROJECT_COLLECTION_APPEND_COPY } from './projectCollectionAppendCopy';
import { PROJECT_SELECTION_INSPECTOR_COPY } from './projectDocumentSelectionInspectorCopy';
import { PROJECT_SNAPSHOT_OPEN_COPY } from './projectSnapshotOpenCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

const BUTTON = 'focus-ring min-h-7 rounded border border-border bg-input px-2 py-1 text-[11px] text-secondary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

/**
 * Select Documents / Finish Selecting. It sits in the project page's filter row; the toolbar below
 * appears only once a selection mode or selection exists, and its Clear falls back to this button.
 */
export function ProjectDocumentSelectionToggle({ enabled, busy, triggerRef, onToggle }: {
  enabled: boolean; busy: boolean; triggerRef: RefObject<HTMLButtonElement>; onToggle: () => void;
}) {
  return <button aria-pressed={enabled} className={BUTTON + ' h-8'} disabled={busy} onClick={onToggle} ref={triggerRef}
    type="button">{enabled ? COPY.finish : COPY.select}</button>;
}

export function ProjectDocumentSelectionToolbar({ enabled, total, hidden, busy, canExport, triggerRef, isCurrentView, inspecting, inspectionId, inspectionTriggerRef, onInspect, onSelectShown, onClear, onReveal, onCull, onExport, onCreateProject, onAddToProject, onOpenSelected, onRemove, onRating, onFlag, onRename, onAskSet }: {
  onRename: () => void;
  onAskSet?: () => void;
  inspecting: boolean; inspectionId: string; inspectionTriggerRef: RefObject<HTMLButtonElement>; onInspect: () => void;
  enabled: boolean; total: number; hidden: number; busy: boolean; canExport: boolean;
  triggerRef: RefObject<HTMLButtonElement>; isCurrentView: () => boolean;
  onSelectShown: () => void; onClear: () => void; onReveal: () => void;
  onCull: () => void; onExport: () => void; onCreateProject: (opener: HTMLButtonElement) => void; onRemove: () => void;
  onOpenSelected: (opener: HTMLButtonElement) => void;
  onAddToProject: (opener: HTMLButtonElement) => void;
  onRating: (value: number | null) => void; onFlag: (value: 'pick' | 'reject' | null) => void;
}) {
  const [rating, setRating] = useState('clear');
  const unavailable = busy || total === 0;
  if (!enabled && total === 0 && !inspecting) return null;
  return <section aria-label={COPY.select} className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-panel p-1.5">
    <div className="flex flex-wrap items-center gap-2">
      {total > 0 || inspecting ? <button aria-controls={inspectionId} aria-expanded={inspecting} className={BUTTON}
        onClick={event => {
          if (inspecting && total === 0 && isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) triggerRef.current?.focus();
          onInspect();
        }} ref={inspectionTriggerRef} type="button">{PROJECT_SELECTION_INSPECTOR_COPY.title}</button> : null}
      {enabled || total > 0 ? <>
        <span aria-live="polite" aria-atomic="true" className="text-[11px] text-secondary">{COPY.selected(total, hidden)}</span>
        <button className={BUTTON} disabled={busy || !enabled} onClick={onSelectShown} type="button">{COPY.selectShown}</button>
        <button className={BUTTON} disabled={unavailable} onClick={event => {
          if (!enabled && isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) triggerRef.current?.focus();
          onClear();
        }} type="button">{COPY.clearSelection}</button>
        <button className={BUTTON} disabled={busy || hidden === 0} onClick={onReveal} type="button">{COPY.reveal}</button>
        {onAskSet ? <button className={BUTTON} data-project-selection-ask="true" disabled={unavailable} onClick={onAskSet} type="button">{COPY.ask}</button> : null}
      </> : null}
    </div>
    {enabled || total > 0 ? <Popover.Root><Popover.Trigger asChild><button className={BUTTON} type="button" disabled={unavailable}>{COPY.actions}</button></Popover.Trigger>
      <Popover.Portal><Popover.Content align="end" className="z-40 flex max-w-lg flex-wrap gap-2 rounded border border-border bg-panel-raised p-3 shadow-xl">
      <button className={BUTTON} disabled={unavailable} onClick={onRename} type="button">{PROJECT_GRID_COPY.rename}</button>
      <button className={BUTTON} disabled={unavailable || !canExport} onClick={event => onOpenSelected(event.currentTarget)} type="button">{PROJECT_SNAPSHOT_OPEN_COPY.launch}</button>
      <button className={BUTTON} disabled={unavailable} onClick={event => onCreateProject(event.currentTarget)} type="button">{PROJECT_SUBSET_COPY.launch}</button>
      <button className={BUTTON} disabled={unavailable} onClick={event => onAddToProject(event.currentTarget)} type="button">{PROJECT_COLLECTION_APPEND_COPY.launch}</button>
      <button className={BUTTON} disabled={unavailable} onClick={onCull} type="button">{COPY.cull}</button>
      <button className={BUTTON} disabled={unavailable || !canExport} onClick={onExport} type="button">{COPY.export}</button>
      <select aria-label={COPY.rating} className={BUTTON} disabled={unavailable} onChange={event => setRating(event.currentTarget.value)} value={rating}>
        <option value="clear">{COPY.unrated}</option>
        {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{COPY.ratingValue(value)}</option>)}
      </select>
      <button className={BUTTON} disabled={unavailable} onClick={() => onRating(rating === 'clear' ? null : Number(rating))} type="button">{COPY.applyRating}</button>
      <button className={BUTTON} disabled={unavailable} onClick={() => onFlag('pick')} type="button">{COPY.pick}</button>
      <button className={BUTTON} disabled={unavailable} onClick={() => onFlag('reject')} type="button">{COPY.reject}</button>
      <button className={BUTTON} disabled={unavailable} onClick={() => onFlag(null)} type="button">{COPY.clearFlag}</button>
      <button className={BUTTON + ' hover:border-danger'} disabled={unavailable} onClick={onRemove} type="button">{COPY.remove}</button>
      </Popover.Content></Popover.Portal></Popover.Root> : null}
  </section>;
}
