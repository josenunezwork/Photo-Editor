import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { useId, useRef, useState, type RefObject } from 'react';
import { PROJECT_SUBSET_COPY } from './projectSubsetCopy';
import { PROJECT_COLLECTION_APPEND_COPY } from './projectCollectionAppendCopy';
import { PROJECT_SELECTION_INSPECTOR_COPY } from './projectDocumentSelectionInspectorCopy';
import { PROJECT_SNAPSHOT_OPEN_COPY } from './projectSnapshotOpenCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { PROJECT_EDITOR_NOT_READY_REFUSAL } from './refusedProjectControlCopy';
import { PROJECT_METHODS_LAUNCH } from './projectMethodsRequest';
import { ASK, GHOST, ICON_GHOST, SECONDARY_LIFTED } from './projectButtonStyles';
import { PROJECT_TOOLBAR_GHOST } from './projectToolbarStyles';

/** Sits in the grid toolbar, so it takes that row's ghost look; its pressed state is a tint, not a border. */
const SELECTION_TOGGLE = PROJECT_TOOLBAR_GHOST;
const MENU_CONTENT = 'z-50 min-w-[220px] max-w-[300px] rounded-floating border border-border bg-panel-raised p-1 text-[13px] text-primary shadow-xl shadow-black/30';
const MENU_ITEM = 'focus-ring flex min-h-8 cursor-default select-none items-center rounded px-2 py-1.5 text-primary outline-none data-[highlighted]:bg-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [@media(pointer:coarse)]:min-h-11';
const MENU_SEPARATOR = 'my-1 h-px bg-border';

/**
 * Selection mode toggle in the project page's filter row. The floating toolbar
 * appears only once a selection mode or selection exists, and its Clear falls back to this button.
 */
export function ProjectDocumentSelectionToggle({ enabled, busy, photosOnly, triggerRef, onToggle }: {
  enabled: boolean; busy: boolean; photosOnly: boolean; triggerRef: RefObject<HTMLButtonElement>; onToggle: () => void;
}) {
  return <button title={COPY.selectTooltip} aria-pressed={enabled} className={SELECTION_TOGGLE} disabled={busy} onClick={onToggle} ref={triggerRef}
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
  const openReasonId = useId();
  const unavailable = busy || total === 0;
  const busyTitle = busy && total > 0 ? COPY.busyWaiting : undefined;
  // One refusal per control, shown as its tooltip and read as its description. Busy keeps the
  // native disabled state and its waiting title; the other refusals stay focusable so they can be read.
  const selectFirstId = useId();
  const notReadyId = useId();
  const selectionRefusal = total === 0 ? COPY.selectFirst : null;
  const exportRefusal = selectionRefusal ?? (canExport ? null : PROJECT_EDITOR_NOT_READY_REFUSAL);
  const describedBy = (refusal: string | null) => refusal === COPY.selectFirst ? selectFirstId
    : refusal === PROJECT_EDITOR_NOT_READY_REFUSAL ? notReadyId : undefined;
  const refusedProps = (refusal: string | null) => busy ? { disabled: true, title: busyTitle }
    : { 'aria-disabled': refusal !== null || undefined, 'aria-describedby': describedBy(refusal), title: refusal ?? undefined };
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
  const clearButton = <button aria-label={COPY.clearSelection} className={ICON_GHOST + ' aria-disabled:opacity-40'} data-project-selection-clear="true"
    {...refusedProps(selectionRefusal)}
    onClick={event => {
      if (busy || selectionRefusal !== null) return;
      if (isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) {
        triggerRef.current?.focus({ preventScroll: true });
      }
      onClear();
    }} title={busy ? busyTitle : selectionRefusal ?? COPY.clearSelection} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>;
  const active = enabled || total > 0;
  // The inset leaves room for the bar when revealing a photo. Cancel it for focus inside the bar itself.
  return <div className="sticky bottom-4 z-20 mx-auto mt-3 w-fit max-w-[calc(100%-2rem)] animate-slide-up-fade [&_button]:scroll-mb-[calc(0px-var(--project-floating-inset,0px))]" data-project-selection-floating="true">
    <section aria-label={COPY.select} className="floating-material flex min-h-10 flex-wrap items-center gap-1 rounded-floating border border-border px-1.5 py-1 shadow-[0_8px_24px_var(--shadow-floating)]" data-project-selection-bar="true">
      {active ? <>
        {clearButton}
        <span aria-live="polite" aria-atomic="true" className="numeric px-1 text-[12px] font-medium text-primary" data-project-selection-count="true">{COPY.selected(total, hidden)}</span>
        {busyTitle ? <span className="px-1 text-[12px] text-secondary" data-project-selection-busy="true" role="status">{busyTitle}</span> : null}
        <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border" data-project-selection-hairline="true" />
      </> : null}
      {total > 0 || inspecting ? <button aria-controls={inspectionId} aria-expanded={inspecting} aria-label={PROJECT_SELECTION_INSPECTOR_COPY.title}
        className={SECONDARY_LIFTED + ' aria-expanded:bg-accent-surface'} data-project-selection-review="true"
        onClick={event => {
          if (inspecting && total === 0 && isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) triggerRef.current?.focus();
          onInspect();
        }} ref={inspectionTriggerRef} type="button">{COPY.review}</button> : null}
      {active ? <>
        {onAskSet ? <button className={ASK + ' aria-disabled:opacity-40'} data-project-selection-ask="true" {...refusedProps(selectionRefusal)}
          onClick={() => { if (!busy && selectionRefusal === null) onAskSet(); }} type="button">{COPY.ask}</button> : null}
        <button aria-label={COPY.export} className={SECONDARY_LIFTED + ' aria-disabled:opacity-40'} data-project-selection-export="true" {...refusedProps(exportRefusal)}
          onClick={() => { if (!busy && exportRefusal === null) onExport(); }} type="button">{COPY.exportShort}</button>
        <DropdownMenu.Root modal={false} open={actionsOpen && !busy} onOpenChange={setActionsOpen}>
          <DropdownMenu.Trigger asChild>
            <button aria-label={COPY.moreLabel} className={GHOST + ' pr-2'} data-project-selection-more="true" disabled={busy} ref={actionsTriggerRef} title={busyTitle} type="button">
              {COPY.more}
              <ChevronDown aria-hidden="true" className="h-3 w-3" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" className={MENU_CONTENT} side="top" sideOffset={6}
              onCloseAutoFocus={event => {
                if (suppressCloseFocusRef.current) {
                  event.preventDefault();
                  suppressCloseFocusRef.current = false;
                }
              }}>
              {selectionRefusal ? <DropdownMenu.Label className="px-2 py-1.5 text-[12px] text-secondary" data-project-selection-menu-reason="true">
                {selectionRefusal}
              </DropdownMenu.Label> : null}
              <DropdownMenu.Item className={MENU_ITEM} data-project-selection-select-shown="true" disabled={busy || shown === 0} onSelect={() => runInlineAction(onSelectShown)}>
                {COPY.selectShown}
              </DropdownMenu.Item>
              {hidden > 0 ? <DropdownMenu.Item className={MENU_ITEM} disabled={busy} onSelect={() => runInlineAction(onReveal)}>
                {COPY.reveal}
              </DropdownMenu.Item> : null}
              {onMakeConsistent ? <DropdownMenu.Item aria-label={PROJECT_METHODS_LAUNCH} aria-describedby={needsMorePhotos ? methodsReasonId : undefined} aria-disabled={needsMorePhotos || undefined}
                className={MENU_ITEM + ' aria-disabled:cursor-not-allowed'} data-project-selection-methods="true"
                disabled={unavailable} onSelect={event => {
                  // Keep the menu open so the reason stays in view; the item stays focusable so the reason is read.
                  if (needsMorePhotos) { event.preventDefault(); return; }
                  // The dialog returns focus to whatever held it when it opened, so hand it More, not the closing item.
                  runOverlayAction(opener => { opener.focus({ preventScroll: true }); onMakeConsistent(); });
                }}>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className={needsMorePhotos ? 'opacity-40' : undefined}>{PROJECT_METHODS_LAUNCH}</span>
                  {needsMorePhotos ? <span className="text-[11px] text-secondary" id={methodsReasonId}>{COPY.consistencySelectionMinimum}</span> : null}
                </span>
              </DropdownMenu.Item> : null}
              <DropdownMenu.Separator className={MENU_SEPARATOR} />
              <DropdownMenu.Item aria-describedby={total > 0 && !canExport ? openReasonId : undefined} className={MENU_ITEM} data-project-selection-open="true"
                disabled={unavailable || !canExport} onSelect={() => runOverlayAction(onOpenSelected)}>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{PROJECT_SNAPSHOT_OPEN_COPY.launch}</span>
                  {total > 0 && !canExport ? <span className="text-[11px] text-secondary" id={openReasonId}>{PROJECT_EDITOR_NOT_READY_REFUSAL}</span> : null}
                </span>
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runOverlayAction(() => onCull())}>
                {COPY.cull}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runOverlayAction(() => onRename())}>
                {total === 1 ? PROJECT_GRID_COPY.renameMenuOne : PROJECT_GRID_COPY.renameMenu}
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
      </> : null}
    </section>
    {/* Descriptions for the refused buttons; kept outside the bar so its row holds only controls. */}
    <span hidden id={selectFirstId}>{COPY.selectFirst}</span>
    <span hidden id={notReadyId}>{PROJECT_EDITOR_NOT_READY_REFUSAL}</span>
  </div>;
}
