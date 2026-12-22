import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, ChevronRight, ChevronUp, X } from 'lucide-react';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { useId, useMemo, useRef, useState, type RefObject } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogDetails } from '@/ui/primitives/dialogParts';
import { matchPhotosFromList } from './projectPhotoQueryModel';
import { PROJECT_SUBSET_COPY } from './projectSubsetCopy';
import { PROJECT_COLLECTION_APPEND_COPY } from './projectCollectionAppendCopy';
import { PROJECT_SELECTION_INSPECTOR_COPY } from './projectDocumentSelectionInspectorCopy';
import { PROJECT_SNAPSHOT_OPEN_COPY } from './projectSnapshotOpenCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { PROJECT_EDITOR_NOT_READY_REFUSAL } from './refusedProjectControlCopy';
import { PROJECT_METHODS_LAUNCH } from './projectMethodsRequest';
import { BUTTON_ASK } from '@/ui/primitives/buttonStyles';
import { GHOST, ICON_GHOST, PRIMARY, RESERVE_LABEL, SECONDARY_LIFTED } from './projectButtonStyles';
import { PROJECT_TOOLBAR_GHOST } from './projectToolbarStyles';

const SELECT_LIST_UNMATCHED_CAP = 50;

const SELECTION_TOOLS_COPY = {
  invert: 'Invert Selection',
  selectSample: 'Select Sample',
  selectFromList: 'Select from List…',
  listTitle: 'Select from List',
  listDescription: 'Paste photo names, SKUs, or handles separated by lines, commas, or tabs.',
  listFieldLabel: 'Photo names, SKUs, or handles',
  listPlaceholder: 'One per line, or separated by commas',
  listMatchSummary: (matched: number, unmatched: number) => {
    const matchedPart = matched > 0 ? `Matches ${countNoun(matched, 'photo')}.` : 'No matching photos.';
    return unmatched > 0 ? `${matchedPart} ${countNoun(unmatched, 'item')} not found.` : matchedPart;
  },
  listNotFoundHeading: (count: number) => `Not found (${count.toString()})`,
  listNotFoundTruncated: (shown: number, total: number) => `Showing ${shown.toString()} of ${total.toString()}`,
  listCancel: 'Cancel',
  listConfirm: (count: number) => count > 0 ? `Select ${countNoun(count, 'Photo', 'Photos')}` : 'Select Photos',
} as const;

/** Sits in the grid toolbar, so it takes that row's ghost look; its pressed state is a tint, not a border. */
const SELECTION_TOGGLE = PROJECT_TOOLBAR_GHOST;
const MENU_CONTENT = 'z-50 min-w-[220px] max-w-[300px] rounded-floating bg-elevated p-1 text-[13px] text-primary [box-shadow:var(--shadow-dialog)]';
const MENU_ITEM = 'focus-ring flex min-h-8 cursor-default select-none items-center rounded px-2 py-1.5 text-primary outline-none transition-colors duration-150 ease-pro data-[highlighted]:bg-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [@media(pointer:coarse)]:min-h-11';
const MENU_SEPARATOR = 'my-1 h-px bg-hairline';
const MENU_GROUP_LABEL = 'px-2 pb-0.5 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted';

/**
 * Selection mode toggle in the project page's filter row. The floating toolbar
 * appears only once a selection mode or selection exists, and its Clear falls back to this button.
 */
export function ProjectDocumentSelectionToggle({ enabled, busy, photosOnly, triggerRef, onToggle }: {
  enabled: boolean; busy: boolean; photosOnly: boolean; triggerRef: RefObject<HTMLButtonElement>; onToggle: () => void;
}) {
  // The label swaps between Select and Done; reserving the widest label keeps the toolbar's neighbours still.
  return <button title={enabled ? COPY.finishTooltip : COPY.selectTooltip} aria-pressed={enabled} className={SELECTION_TOGGLE} disabled={busy} onClick={onToggle} ref={triggerRef}
    type="button"><span className={RESERVE_LABEL} data-reserve={COPY.selectPhotos}>{enabled ? COPY.finish : photosOnly ? COPY.selectPhotos : COPY.select}</span></button>;
}

export function ProjectDocumentSelectionToolbar({ enabled, total, hidden, shown, busy, canExport, triggerRef, isCurrentView, inspecting, inspectionId, inspectionTriggerRef, onInspect, onSelectShown, onInvertSelection, onSelectSample, onSelectIds, documents, onClear, onReveal, onCull, onExport, onCreateProject, onAddToProject, onOpenSelected, onRemove, onRating, onFlag, onClearProductDetails, onRename, onAskSet, onMakeConsistent }: {
  onRename: () => void;
  onClearProductDetails?: () => void;
  onAskSet?: () => void;
  onMakeConsistent?: () => void;
  onInvertSelection?: () => void;
  onSelectSample?: () => void;
  onSelectIds?: (ids: readonly string[]) => void;
  documents?: readonly LibraryDocumentRef[];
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
  const [listOpen, setListOpen] = useState(false);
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
  // Named for what it takes: every photo, or only those the filters leave on the page.
  const narrowed = documents !== undefined && shown !== undefined && shown < documents.length;
  const selectShownId = useId();
  const selectShownRefusal = shown === 0 ? COPY.noneShown : shown !== undefined && total - hidden >= shown ? COPY.allShownSelected : null;
  const needsMorePhotos = total > 0 && total < 3;
  if (!enabled && total === 0 && !inspecting && !listOpen) return null;
  const runInlineAction = (action: () => void) => {
    setActionsOpen(false);
    action();
  };
  const runOverlayAction = (action: (opener: HTMLButtonElement) => void) => {
    suppressCloseFocusRef.current = true;
    setActionsOpen(false);
    if (actionsTriggerRef.current) action(actionsTriggerRef.current);
  };
  const clearButton = <button aria-label={COPY.clearSelection} className={ICON_GHOST} data-project-selection-clear="true"
    {...refusedProps(selectionRefusal)}
    onClick={event => {
      if (busy || selectionRefusal !== null) return;
      if (isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) {
        triggerRef.current?.focus({ preventScroll: true });
      }
      onClear();
    }} title={busy ? busyTitle : selectionRefusal ?? COPY.clearSelection} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>;
  const active = enabled || total > 0;
  // Nothing chosen yet: the bar is one hint and More, not a row of refused controls.
  const awaitingSelection = enabled && total === 0 && !inspecting;
  // The inset leaves room for the bar when revealing a photo. Cancel it for focus inside the bar itself.
  return <div className="sticky bottom-4 z-20 mx-auto mt-3 w-fit max-w-[calc(100%-2rem)] animate-slide-up-fade [&_button]:scroll-mb-[calc(0px-var(--project-floating-inset,0px))]" data-project-selection-floating="true">
    <section aria-label={COPY.select} className="floating-material flex min-h-10 flex-wrap items-center gap-1 rounded-floating px-1.5 py-1 shadow-[0_8px_24px_var(--shadow-floating)]" data-project-selection-bar="true">
      {active && awaitingSelection ? <span className="px-2 text-[12px] text-secondary" data-project-selection-hint="true">{COPY.clickToSelect}</span> : null}
      {active && !awaitingSelection ? clearButton : null}
      {total > 0 || inspecting ? <button aria-controls={inspectionId} aria-expanded={inspecting} aria-label={PROJECT_SELECTION_INSPECTOR_COPY.title}
        className={SECONDARY_LIFTED + ' aria-expanded:bg-accent-surface'} data-project-selection-review="true"
        onClick={event => {
          if (inspecting && total === 0 && isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) triggerRef.current?.focus();
          onInspect();
        }} ref={inspectionTriggerRef} type="button">
        <span aria-live="polite" aria-atomic="true" className="numeric" data-project-selection-count="true">{COPY.selected(total, hidden)}</span>
        <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
      </button> : null}
      {active && !awaitingSelection ? <>
        {busyTitle ? <span className="px-1 text-[12px] text-secondary" data-project-selection-busy="true" role="status">{busyTitle}</span> : null}
        <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border" data-project-selection-hairline="true" />
      </> : null}
      {active ? <>
        <button className={GHOST} data-project-selection-select-shown="true" {...refusedProps(selectShownRefusal)}
          aria-describedby={!busy && selectShownRefusal !== null ? selectShownId : undefined}
          onClick={() => { if (!busy && selectShownRefusal === null) onSelectShown(); }} type="button">{narrowed ? COPY.selectShown : COPY.selectAll}</button>
        {/* One solid button on the bar: Ask where this build has it, else Export. */}
        {onAskSet && !awaitingSelection ? <button className={BUTTON_ASK} data-project-selection-ask="true" {...refusedProps(selectionRefusal)}
          onClick={() => { if (!busy && selectionRefusal === null) onAskSet(); }} type="button">{COPY.ask}</button> : null}
        {awaitingSelection ? null : <button aria-label={COPY.export} className={onAskSet ? SECONDARY_LIFTED : PRIMARY} data-project-selection-export="true" {...refusedProps(exportRefusal)}
          onClick={() => { if (!busy && exportRefusal === null) onExport(); }} type="button">{COPY.exportShort}</button>}
        <DropdownMenu.Root modal={false} open={actionsOpen && !busy} onOpenChange={setActionsOpen}>
          <DropdownMenu.Trigger asChild>
            <button aria-label={COPY.moreLabel} className={GHOST + ' pr-2'} data-project-selection-more="true" disabled={busy} ref={actionsTriggerRef} title={busyTitle} type="button">
              {COPY.more}
              <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" className={MENU_CONTENT + ' max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto'} side="top" sideOffset={6}
              onCloseAutoFocus={event => {
                if (suppressCloseFocusRef.current) {
                  event.preventDefault();
                  suppressCloseFocusRef.current = false;
                }
              }}>
              {hidden > 0 ? <DropdownMenu.Label className="px-2 py-1.5 text-[12px] text-secondary" data-project-selection-menu-scope="true">
                {COPY.appliesToHidden(total, hidden)}
              </DropdownMenu.Label> : null}
              {selectionRefusal ? <DropdownMenu.Label className="px-2 py-1.5 text-[12px] text-secondary" data-project-selection-menu-reason="true">
                {selectionRefusal}
              </DropdownMenu.Label> : null}
              <DropdownMenu.Label className={MENU_GROUP_LABEL}>{COPY.groupSelection}</DropdownMenu.Label>
              {onInvertSelection ? <DropdownMenu.Item className={MENU_ITEM} data-project-selection-invert="true" disabled={busy || shown === 0} onSelect={() => runInlineAction(onInvertSelection)}>
                {SELECTION_TOOLS_COPY.invert}
              </DropdownMenu.Item> : null}
              {onSelectSample ? <DropdownMenu.Item className={MENU_ITEM} data-project-selection-sample="true" disabled={busy || shown === 0} onSelect={() => runInlineAction(onSelectSample)}>
                {SELECTION_TOOLS_COPY.selectSample}
              </DropdownMenu.Item> : null}
              {onSelectIds && documents ? <DropdownMenu.Item className={MENU_ITEM} data-project-selection-from-list="true" disabled={busy || documents.length === 0}
                onSelect={() => runOverlayAction(opener => { opener.focus({ preventScroll: true }); setListOpen(true); })}>
                {SELECTION_TOOLS_COPY.selectFromList}
              </DropdownMenu.Item> : null}
              {hidden > 0 ? <DropdownMenu.Item className={MENU_ITEM} disabled={busy} onSelect={() => runInlineAction(onReveal)}>
                {COPY.reveal}
              </DropdownMenu.Item> : null}
              <DropdownMenu.Separator className={MENU_SEPARATOR} />
              <DropdownMenu.Label className={MENU_GROUP_LABEL}>{COPY.groupPhotos}</DropdownMenu.Label>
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
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runInlineAction(() => onFlag('pick'))}>
                {COPY.pick}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runInlineAction(() => onFlag('reject'))}>
                {COPY.reject}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runInlineAction(() => onFlag(null))}>
                {COPY.clearFlag}
              </DropdownMenu.Item>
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
              <DropdownMenu.Label className={MENU_GROUP_LABEL}>{COPY.groupProject}</DropdownMenu.Label>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runOverlayAction(onCreateProject)}>
                {PROJECT_SUBSET_COPY.launch}
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} disabled={unavailable} onSelect={() => runOverlayAction(onAddToProject)}>
                {PROJECT_COLLECTION_APPEND_COPY.launch}
              </DropdownMenu.Item>
              <DropdownMenu.Separator className={MENU_SEPARATOR} />
              <DropdownMenu.Item className={MENU_ITEM + ' hover:text-ai-error-raised data-[highlighted]:text-ai-error-raised'} disabled={unavailable} onSelect={() => runOverlayAction(onRemove)}>
                {COPY.remove}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </> : null}
    </section>
    {/* Descriptions for the refused buttons; kept outside the bar so its row holds only controls. */}
    <span hidden id={selectFirstId}>{COPY.selectFirst}</span>
    <span hidden id={selectShownId}>{selectShownRefusal}</span>
    <span hidden id={notReadyId}>{PROJECT_EDITOR_NOT_READY_REFUSAL}</span>
    {listOpen && documents && onSelectIds ? (
      <SelectFromListDialog
        busy={busy}
        documents={documents}
        onClose={() => setListOpen(false)}
        onSelect={ids => {
          onSelectIds(ids);
          setListOpen(false);
        }}
      />
    ) : null}
  </div>;
}

function SelectFromListDialog({ busy, documents, onClose, onSelect }: {
  readonly busy: boolean;
  readonly documents: readonly LibraryDocumentRef[];
  readonly onClose: () => void;
  readonly onSelect: (ids: readonly string[]) => void;
}) {
  const [text, setText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const match = useMemo(() => matchPhotosFromList(documents, text), [documents, text]);
  const shownUnmatched = match.unmatched.slice(0, SELECT_LIST_UNMATCHED_CAP);

  return (
    <Dialog
      description={SELECTION_TOOLS_COPY.listDescription}
      descriptionClassName="text-[12px] leading-5 text-secondary"
      footer={
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">
            {SELECTION_TOOLS_COPY.listCancel}
          </button>
          <button
            aria-disabled={busy || undefined}
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            data-project-selection-list-confirm="true"
            disabled={match.matchedIds.length === 0}
            onClick={() => { if (!busy && match.matchedIds.length > 0) onSelect(match.matchedIds); }}
            type="button"
          >
            {SELECTION_TOOLS_COPY.listConfirm(match.matchedIds.length)}
          </button>
        </>
      }
      initialFocusRef={textareaRef}
      onOpenChange={open => { if (!open) onClose(); }}
      open={true}
      surfaceWidthClass="w-[min(480px,calc(100vw-2rem))]"
      title={SELECTION_TOOLS_COPY.listTitle}
      tone="tool"
    >
      <div className="mt-3 space-y-3 text-[12px] text-primary">
        <label className="block">
          <span className="text-[12px] text-primary">{SELECTION_TOOLS_COPY.listFieldLabel}</span>
          <textarea
            className="control-field focus-ring mt-1 min-h-32 w-full rounded bg-control-fill p-2.5 text-[12px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover"
            data-project-selection-list-input="true"
            onChange={event => setText(event.currentTarget.value)}
            placeholder={SELECTION_TOOLS_COPY.listPlaceholder}
            ref={textareaRef}
            rows={6}
            value={text}
          />
        </label>
        {match.entryCount > 0 ? (
          <p className="numeric text-[12px] text-secondary" data-project-selection-list-summary="true" role="status">
            {SELECTION_TOOLS_COPY.listMatchSummary(match.matchedIds.length, match.unmatched.length)}
          </p>
        ) : null}
        {match.unmatched.length > 0 ? (
          <div data-project-selection-list-unmatched="true">
            <DialogDetails summary={SELECTION_TOOLS_COPY.listNotFoundHeading(match.unmatched.length)}>
              <ul className="max-h-32 space-y-1 overflow-auto rounded-floating bg-control-fill px-3 py-2 text-[11px] text-secondary">
                {shownUnmatched.map(entry => <li className="truncate" key={entry}>{entry}</li>)}
              </ul>
              {match.unmatched.length > shownUnmatched.length ? (
                <p className="mt-1 text-[11px] text-muted">
                  {SELECTION_TOOLS_COPY.listNotFoundTruncated(shownUnmatched.length, match.unmatched.length)}
                </p>
              ) : null}
            </DialogDetails>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
