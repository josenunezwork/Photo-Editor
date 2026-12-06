import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { Tooltip } from '@/ui/primitives';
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
/** Sits in the grid toolbar, so it takes that row's 32px height and 12px label, and shows its pressed state the way By Product does. */
const SELECTION_TOGGLE = 'focus-ring inline-flex h-8 shrink-0 items-center rounded border border-border bg-input px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:border-accent aria-pressed:bg-accent-surface aria-pressed:font-medium aria-pressed:text-primary [@media(pointer:coarse)]:min-h-11';
const QUIET_BUTTON = BUTTON_BASE + ' border-transparent text-secondary hover:bg-hover hover:text-primary';
const ICON_BUTTON = 'focus-ring inline-grid h-7 w-7 shrink-0 place-items-center rounded text-secondary hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
const ASK_BUTTON = BUTTON_BASE + ' border-transparent bg-ask-muted font-medium text-primary hover:bg-hover';
const MENU_CONTENT = 'z-50 min-w-[220px] max-w-[300px] rounded border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30';
const MENU_ITEM = 'focus-ring flex min-h-8 cursor-default select-none items-center rounded px-2 py-1.5 text-primary outline-none data-[highlighted]:bg-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [@media(pointer:coarse)]:min-h-11';
const MENU_SEPARATOR = 'my-1 h-px bg-border';

/**
 * Selection mode toggle in the project page's filter row. The floating toolbar
 * appears only once a selection mode or selection exists, and its Clear falls back to this button.
 */
export function ProjectDocumentSelectionToggle({ enabled, busy, photosOnly, triggerRef, onToggle }: {
  enabled: boolean; busy: boolean; photosOnly: boolean; triggerRef: RefObject<HTMLButtonElement>; onToggle: () => void;
}) {
  return <button aria-pressed={enabled} className={SELECTION_TOGGLE} disabled={busy} onClick={onToggle} ref={triggerRef}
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
  onCull: () => void; onExport: () => void; onCreateProject: (opener: HTMLButtonElement) => void; onRemove: (opener: HTMLButtonElement) => void;
  onOpenSelected: (opener: HTMLButtonElement) => void;
  onAddToProject: (opener: HTMLButtonElement) => void;
  onRating: (value: number | null) => void; onFlag: (value: 'pick' | 'reject' | null) => void;
}) {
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
  const runOverlayAction = (action: (opener: HTMLButtonElement) => void) => {
    suppressCloseFocusRef.current = true;
    setActionsOpen(false);
    if (actionsTriggerRef.current) action(actionsTriggerRef.current);
  };
  const clearButton = <button aria-label={COPY.clearSelection} className={ICON_BUTTON} data-project-selection-clear="true" disabled={unavailable}
    onClick={event => {
      if (isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) {
        triggerRef.current?.focus({ preventScroll: true });
      }
      onClear();
    }} title={COPY.clearSelection} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>;
  const methodsButton = onMakeConsistent ? <button aria-describedby={needsMorePhotos ? methodsReasonId : undefined} aria-disabled={needsMorePhotos || undefined}
    className={BUTTON + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50'} data-project-selection-methods="true"
    disabled={unavailable} onClick={() => { if (!needsMorePhotos) onMakeConsistent(); }} type="button">{PROJECT_METHODS_LAUNCH}</button> : null;
  // The inset leaves room for the bar when revealing a photo. Cancel it for focus inside the bar itself.
  return <div className="sticky bottom-4 z-20 mx-auto mt-3 w-fit max-w-[calc(100%-2rem)] [&_button]:scroll-mb-[calc(0px-var(--project-floating-inset,0px))]" data-project-selection-floating="true">
    <section aria-label={COPY.select} className="floating-material flex flex-wrap items-center justify-between gap-1.5 rounded-[var(--radius-floating)] border border-border py-1 pl-1 pr-1.5 shadow-lg shadow-black/30" data-project-selection-bar="true">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {enabled || total > 0 ? <>
          {clearButton}
          <span aria-live="polite" aria-atomic="true" className="numeric pr-1 text-[11px] font-medium text-primary" data-project-selection-count="true">{COPY.selected(total, hidden)}</span>
        </> : null}
        {total > 0 || inspecting ? <button aria-controls={inspectionId} aria-expanded={inspecting} className={BUTTON}
          onClick={event => {
            if (inspecting && total === 0 && isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) triggerRef.current?.focus();
            onInspect();
          }} ref={inspectionTriggerRef} type="button">{PROJECT_SELECTION_INSPECTOR_COPY.title}</button> : null}
        {enabled || total > 0 ? <>
          <button className={QUIET_BUTTON} disabled={busy || shown === 0} onClick={onSelectShown} type="button">{COPY.selectShown}</button>
          {hidden > 0 ? <button className={QUIET_BUTTON} disabled={busy} onClick={onReveal} type="button">{COPY.reveal}</button> : null}
        </> : null}
      </div>
      {enabled || total > 0 ? <div className="flex flex-wrap items-center gap-1.5">
        {onAskSet ? <button className={ASK_BUTTON} data-project-selection-ask="true" disabled={unavailable} onClick={onAskSet} type="button">{COPY.ask}</button> : null}
        {/* The tooltip stays mounted so the button keeps its focus when the third photo lifts the minimum. */}
        {methodsButton ? <Tooltip content={COPY.consistencySelectionMinimum} open={needsMorePhotos ? undefined : false} side="top">{methodsButton}</Tooltip> : null}
        {methodsButton && needsMorePhotos ? <span className="sr-only" id={methodsReasonId}>{COPY.consistencySelectionMinimum}</span> : null}
        <button className={BUTTON} data-project-selection-export="true" disabled={unavailable || !canExport} onClick={onExport} type="button">{COPY.export}</button>
        <DropdownMenu.Root modal={false} open={actionsOpen && !unavailable} onOpenChange={setActionsOpen}>
          <DropdownMenu.Trigger asChild>
            <button className={BUTTON + ' inline-flex items-center gap-1'} disabled={unavailable} ref={actionsTriggerRef} type="button">
              {COPY.actions}
              <ChevronDown aria-hidden="true" className="h-3 w-3" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" className={MENU_CONTENT} side="top" sideOffset={4}
              onCloseAutoFocus={event => {
                if (suppressCloseFocusRef.current) {
                  event.preventDefault();
                  suppressCloseFocusRef.current = false;
                }
              }}>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable || !canExport} onSelect={() => runOverlayAction(onOpenSelected)}>
                {PROJECT_SNAPSHOT_OPEN_COPY.launch}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runOverlayAction(() => onCull())}>
                {COPY.cull}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runOverlayAction(() => onRename())}>
                {PROJECT_GRID_COPY.renameMenu}
              </DropdownMenu.Item>
              <DropdownMenu.Separator className={MENU_SEPARATOR} />
              <DropdownMenu.Sub>
                <DropdownMenu.SubTrigger className={MENU_ITEM} disabled={unavailable}>
                  <span>{COPY.flagSubmenu}</span>
                  <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5 text-secondary" />
                </DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.SubContent className={MENU_CONTENT} sideOffset={4}>
                    <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runInlineAction(() => onFlag('pick'))}>
                      {COPY.pick}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runInlineAction(() => onFlag('reject'))}>
                      {COPY.reject}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runInlineAction(() => onFlag(null))}>
                      {COPY.clearFlag}
                    </DropdownMenu.Item>
                  </DropdownMenu.SubContent>
                </DropdownMenu.Portal>
              </DropdownMenu.Sub>
              <DropdownMenu.Sub>
                <DropdownMenu.SubTrigger className={MENU_ITEM} disabled={unavailable}>
                  <span>{COPY.ratingSubmenu}</span>
                  <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5 text-secondary" />
                </DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.SubContent className={MENU_CONTENT} sideOffset={4}>
                    <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runInlineAction(() => onRating(null))}>
                      {COPY.unrated}
                    </DropdownMenu.Item>
                    {[1, 2, 3, 4, 5].map(value => (
                      <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} key={value} onSelect={() => runInlineAction(() => onRating(value))}>
                        {COPY.ratingValue(value)}
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.SubContent>
                </DropdownMenu.Portal>
              </DropdownMenu.Sub>
              {onClearProductDetails ? (
                <DropdownMenu.Item className={MENU_ITEM} data-project-selection-clear-product="true" disabled={unavailable} onSelect={() => runInlineAction(onClearProductDetails)}>
                  {COPY.clearProductDetails}
                </DropdownMenu.Item>
              ) : null}
              <DropdownMenu.Separator className={MENU_SEPARATOR} />
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runOverlayAction(onCreateProject)}>
                {PROJECT_SUBSET_COPY.launch}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runOverlayAction(onAddToProject)}>
                {PROJECT_COLLECTION_APPEND_COPY.launch}
              </DropdownMenu.Item>
              <DropdownMenu.Separator className={MENU_SEPARATOR} />
              <DropdownMenu.Item className={MENU_ITEM + ' hover:text-danger data-[highlighted]:text-danger'} disabled={unavailable} onSelect={() => runOverlayAction(onRemove)}>
                {COPY.remove}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div> : null}
    </section>
  </div>;
}
