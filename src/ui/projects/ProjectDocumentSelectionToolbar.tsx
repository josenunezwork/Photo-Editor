import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, ChevronRight, ChevronUp, X } from 'lucide-react';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { joinProjectPhotosIntoPanorama } from '@/ui/layout/menuBar/panoramaEvent';
import { AskMark } from '@/ui/primitives/AskMark';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogDetails } from '@/ui/primitives/dialogParts';
import { SHORTCUTS } from '@/lib/shell/shortcutLabels';
import { MenuKeys, MenuReasonTip } from '@/ui/primitives/menuParts';
import { ExitMotion } from '@/ui/primitives/layoutMotion';
import {
  MENU_GROUP_LABEL_CLASS, MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DANGER_CLASS, MENU_ROW_DIM_CLASS, MENU_SEPARATOR_CLASS,
  MENU_SURFACE_CLASS, REFUSED_ROW_PROPS, SUBMENU_PLACEMENT,
} from '@/ui/primitives/menuStyles';
import { TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';
import { useSubmenu } from '@/ui/primitives/useSubmenu';
import { matchPhotosFromList } from './projectPhotoQueryModel';
import { PROJECT_SUBSET_COPY } from './projectSubsetCopy';
import { PROJECT_COLLECTION_APPEND_COPY } from './projectCollectionAppendCopy';
import { PROJECT_SELECTION_INSPECTOR_COPY } from './projectDocumentSelectionInspectorCopy';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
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
  listNotFoundTruncated: (shown: number, total: number) => `Showing ${countText(shown)} of ${countText(total)}`,
  listCancel: 'Cancel',
  listConfirm: (count: number) => count > 0 ? `Select ${countNoun(count, 'Photo', 'Photos')}` : 'Select Photos',
} as const;

/** Sits in the grid toolbar, so it takes that row's ghost look; its pressed state is a tint, not a border. */
const SELECTION_TOGGLE = PROJECT_TOOLBAR_GHOST;
const MENU_CONTENT = 'min-w-[220px] ' + MENU_SURFACE_CLASS;

/**
 * One row of More. A refused row stays in the arrow keys and is described by its reason, which the menu already
 * shows (its first line, or a line in the row).
 */
function SelectionMenuRow({ refusedBy, reason, danger = false, disabled, onSelect, children, ...rest }: {
  /** The id of the text that says why the row cannot run now. */
  refusedBy?: string;
  /** Why the row cannot run, when the menu does not already say it: shown as a tooltip. */
  reason?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
  'aria-label'?: string;
} & Record<`data-${string}`, string>) {
  const reasonId = useId();
  const labelId = useId();
  const refused = Boolean(refusedBy ?? reason);
  return <MenuReasonTip reason={reason} side="left"><DropdownMenu.Item {...rest} aria-labelledby={reason ? labelId : undefined} aria-describedby={refusedBy ?? (reason ? reasonId : undefined)}
    className={danger ? MENU_ROW_DANGER_CLASS : MENU_ROW_CLASS} data-tone={danger ? 'danger' : undefined} disabled={disabled}
    onSelect={event => { if (refused) event.preventDefault(); else onSelect(); }} {...(refused ? REFUSED_ROW_PROPS : {})}>
    {/* The name stays the label alone; the reason is read after it. */}
    {reason ? <span className="contents" id={labelId}>{children}</span> : children}
    {reason ? <span className="sr-only" id={reasonId}>{reason}</span> : null}
  </DropdownMenu.Item></MenuReasonTip>;
}

function RowLabel({ children }: { children: ReactNode }) {
  return <span className={MENU_ROW_DIM_CLASS}>{children}</span>;
}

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

export function ProjectDocumentSelectionToolbar({ enabled, total, hidden, shown, busy, canExport, triggerRef, isCurrentView, inspecting, inspectionId, inspectionTriggerRef, onInspect, onSelectShown, onInvertSelection, onSelectSample, onSelectIds, documents, onClear, onReveal, onCull, onExport, onCreateProject, onAddToProject, onOpen, onRemove, onRating, onFlag, onClearProductDetails, onBackToOriginal, onShopReady, onRename, onAskSet, onMakeConsistent, onCheckConsistency, onMakeFilm, readSelected, leaveAlone }: {
  /** The look's own action on the selected photos, drawn by the look's lazy module. */
  leaveAlone?: ReactNode;
  onRename: () => void;
  onBackToOriginal: () => void;
  onClearProductDetails?: () => void;
  onAskSet?: () => void;
  onMakeConsistent?: () => void;
  onCheckConsistency?: () => void;
  onMakeFilm?: (photos: readonly LibraryDocumentRef[]) => void;
  /** The selected photos, in the order the page shows them. */
  readSelected?: () => readonly LibraryDocumentRef[];
  onShopReady?: () => void;
  onInvertSelection?: () => void;
  onSelectSample?: () => void;
  onSelectIds?: (ids: readonly string[]) => void;
  documents?: readonly LibraryDocumentRef[];
  inspecting: boolean; inspectionId: string; inspectionTriggerRef: RefObject<HTMLButtonElement>; onInspect: () => void;
  enabled: boolean; total: number; hidden: number; shown?: number; busy: boolean; canExport: boolean;
  triggerRef: RefObject<HTMLButtonElement>; isCurrentView: () => boolean;
  onSelectShown: () => void; onClear: () => void; onReveal: () => void;
  onCull: () => void; onExport: () => void; onCreateProject: (opener: HTMLButtonElement) => void; onRemove: (opener: HTMLButtonElement) => void;
  /** Set while a photo that can open is selected: the same open as Enter on it. Several open each in a tab of its own. */
  onOpen?: (opener: HTMLButtonElement) => void;
  onAddToProject: (opener: HTMLButtonElement) => void;
  onRating: (value: number | null) => void; onFlag: (value: 'pick' | 'reject' | null) => void;
}) {
  const [actionsOpen, setActionsOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const ratingSubmenu = useSubmenu();
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const suppressCloseFocusRef = useRef(false);
  const methodsReasonId = useId();
  const countId = useId();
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
  // While busy the menu is shut, so a row in an open menu is refused only for want of a selection.
  const noneSelected = selectionRefusal ? selectFirstId : undefined;
  const barRef = useRef<HTMLDivElement>(null);
  const shownBar = enabled || total > 0 || inspecting || listOpen;
  // Keyed, so it is the same instance with and without the bar beside it.
  const exit = <ExitMotion key="exit" of={barRef} shown={shownBar} />;
  if (!shownBar) return <>{exit}</>;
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
  return <>{exit}<div ref={barRef} className="sticky bottom-4 z-20 mx-auto mt-3 w-fit max-w-[calc(100%-1rem)] animate-slide-up-fade [&_button]:scroll-mb-[calc(0px-var(--project-floating-inset,0px))]" data-project-selection-floating="true">
    <section aria-label={COPY.select} className="floating-material flex min-h-10 flex-wrap items-center gap-1 rounded-floating px-1.5 py-1 shadow-floating" data-project-selection-bar="true">
      {active && awaitingSelection ? <span className="px-2 text-[12px] text-secondary" data-project-selection-hint="true">{COPY.clickToSelect}</span> : null}
      {active && !awaitingSelection ? clearButton : null}
      {total > 0 || inspecting ? <button aria-controls={inspectionId} aria-expanded={inspecting} aria-describedby={countId} aria-label={PROJECT_SELECTION_INSPECTOR_COPY.title}
        className={SECONDARY_LIFTED + ' aria-expanded:bg-accent-surface'} data-project-selection-review="true"
        onClick={event => {
          if (inspecting && total === 0 && isCurrentView() && event.currentTarget.ownerDocument.activeElement === event.currentTarget) triggerRef.current?.focus();
          onInspect();
        }} ref={inspectionTriggerRef} type="button">
        <span className="numeric" id={countId} data-project-selection-count="true">{COPY.selected(total, hidden)}</span>
        <ChevronUp aria-hidden="true" className={'h-3.5 w-3.5 transition-transform duration-150 ease-pro motion-reduce:transition-none' + (inspecting ? ' rotate-180' : '')} />
      </button> : null}
      {active && !awaitingSelection ? <>
        {busyTitle ? <span className="px-1 text-[12px] text-secondary" data-project-selection-busy="true" role="status">{busyTitle}</span> : null}
        <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border" data-project-selection-hairline="true" />
      </> : null}
      {active ? <>
        <button className={GHOST} data-project-selection-select-shown="true" {...refusedProps(selectShownRefusal)}
          aria-describedby={!busy && selectShownRefusal !== null ? selectShownId : undefined}
          onClick={() => { if (!busy && selectShownRefusal === null) onSelectShown(); }} type="button">{narrowed ? COPY.selectShown : COPY.selectAll}</button>
        {onOpen ? <button className={SECONDARY_LIFTED} {...(total === 1 ? { 'data-project-selection-open-one': 'true' } : { 'data-project-selection-open': 'true' })} {...refusedProps(exportRefusal)}
          onClick={event => { if (!busy && exportRefusal === null) onOpen(event.currentTarget); }} type="button">{PROJECT_GRID_COPY.menu.open}</button> : null}
        {/* One solid button on the bar: Ask where this build has it, else Export. */}
        {onAskSet && !awaitingSelection ? <button className={BUTTON_ASK} data-project-selection-ask="true" {...refusedProps(selectionRefusal)}
          onClick={() => { if (!busy && selectionRefusal === null) onAskSet(); }} type="button"><AskMark size={14} tone="current" />{COPY.ask}</button> : null}
        {awaitingSelection ? null : <button aria-label={COPY.export} className={onAskSet ? SECONDARY_LIFTED : PRIMARY} data-project-selection-export="true" {...refusedProps(exportRefusal)}
          onClick={() => { if (!busy && exportRefusal === null) onExport(); }} type="button">{COPY.exportShort}</button>}
        {awaitingSelection || busy ? null : leaveAlone}
        <DropdownMenu.Root modal={false} open={actionsOpen && !busy} onOpenChange={setActionsOpen}>
          <DropdownMenu.Trigger asChild>
            <button aria-label={COPY.moreLabel} className={GHOST + ' pr-2'} data-project-selection-more="true" disabled={busy} ref={actionsTriggerRef} title={busyTitle} type="button">
              {COPY.more}
              <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" {...MENU_PLACEMENT} className={MENU_CONTENT} side="top" sideOffset={6}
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
              <DropdownMenu.Label className={MENU_GROUP_LABEL_CLASS}>{COPY.groupSelection}</DropdownMenu.Label>
              {onInvertSelection ? <SelectionMenuRow data-project-selection-invert="true" disabled={busy} reason={shown === 0 ? COPY.noneShown : undefined} onSelect={() => runInlineAction(onInvertSelection)}>
                <RowLabel>{SELECTION_TOOLS_COPY.invert}</RowLabel>
                <MenuKeys keys={SHORTCUTS.selectInvert} />
              </SelectionMenuRow> : null}
              {onSelectSample ? <SelectionMenuRow data-project-selection-sample="true" disabled={busy} reason={shown === 0 ? COPY.noneShown : undefined} onSelect={() => runInlineAction(onSelectSample)}>
                <RowLabel>{SELECTION_TOOLS_COPY.selectSample}</RowLabel>
              </SelectionMenuRow> : null}
              {onSelectIds && documents ? <SelectionMenuRow data-project-selection-from-list="true" disabled={busy} reason={documents.length === 0 ? COPY.noneShown : undefined}
                onSelect={() => runOverlayAction(opener => { opener.focus({ preventScroll: true }); setListOpen(true); })}>
                <RowLabel>{SELECTION_TOOLS_COPY.selectFromList}</RowLabel>
              </SelectionMenuRow> : null}
              {hidden > 0 ? <SelectionMenuRow disabled={busy} onSelect={() => runInlineAction(onReveal)}>
                <RowLabel>{COPY.reveal}</RowLabel>
              </SelectionMenuRow> : null}
              <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
              <DropdownMenu.Label className={MENU_GROUP_LABEL_CLASS}>{COPY.groupPhotos}</DropdownMenu.Label>
              {onMakeConsistent ? <SelectionMenuRow aria-label={PROJECT_METHODS_LAUNCH} data-project-selection-methods="true"
                disabled={busy} refusedBy={needsMorePhotos ? methodsReasonId : noneSelected}
                // The dialog returns focus to whatever held it when it opened, so hand it More, not the closing item.
                onSelect={() => runOverlayAction(opener => { opener.focus({ preventScroll: true }); onMakeConsistent(); })}>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <RowLabel>{PROJECT_METHODS_LAUNCH}</RowLabel>
                  {needsMorePhotos ? <span className="text-[11px] text-secondary" id={methodsReasonId}>{COPY.consistencySelectionMinimum}</span> : null}
                </span>
              </SelectionMenuRow> : null}
              {onShopReady ? <SelectionMenuRow data-project-selection-shop-ready="true" disabled={busy} refusedBy={noneSelected}
                onSelect={() => runOverlayAction(() => onShopReady())}>
                <RowLabel>{PROJECT_DETAIL_COPY.shopReady}</RowLabel>
              </SelectionMenuRow> : null}
              {onCheckConsistency ? <SelectionMenuRow data-project-selection-consistency="true" disabled={busy} refusedBy={noneSelected}
                onSelect={() => runOverlayAction(() => onCheckConsistency())}>
                <RowLabel>{PROJECT_DETAIL_COPY.checkConsistency}</RowLabel>
              </SelectionMenuRow> : null}
              {readSelected ? <SelectionMenuRow data-project-selection-panorama="true" disabled={busy}
                reason={total === 1 || total > 8 ? COPY.joinPanoramaRange : undefined} refusedBy={noneSelected}
                onSelect={() => runOverlayAction(opener => { opener.focus({ preventScroll: true }); joinProjectPhotosIntoPanorama(readSelected()); })}>
                <RowLabel>{COPY.joinPanorama}</RowLabel>
              </SelectionMenuRow> : null}
              {readSelected && onMakeFilm ? <SelectionMenuRow data-project-selection-film="true" disabled={busy}
                reason={total < 5 || total > 60 ? COPY.makeFilmRange : undefined} refusedBy={noneSelected}
                onSelect={() => runOverlayAction(opener => { opener.focus({ preventScroll: true }); onMakeFilm(readSelected()); })}>
                <RowLabel>{COPY.makeFilm}</RowLabel>
              </SelectionMenuRow> : null}
              <SelectionMenuRow disabled={busy} refusedBy={noneSelected} onSelect={() => runOverlayAction(() => onCull())}>
                <RowLabel>{COPY.cull}</RowLabel>
              </SelectionMenuRow>
              <SelectionMenuRow disabled={busy} refusedBy={noneSelected} onSelect={() => runOverlayAction(() => onRename())}>
                <RowLabel>{total === 1 ? PROJECT_GRID_COPY.renameMenuOne : PROJECT_GRID_COPY.renameMenu}</RowLabel>
              </SelectionMenuRow>
              <SelectionMenuRow data-project-selection-original="true" disabled={busy} refusedBy={noneSelected} onSelect={() => runInlineAction(onBackToOriginal)}>
                <RowLabel>{COPY.backToOriginal}</RowLabel>
              </SelectionMenuRow>
              <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
              <SelectionMenuRow disabled={busy} refusedBy={noneSelected} onSelect={() => runInlineAction(() => onFlag('pick'))}>
                <RowLabel>{COPY.pick}</RowLabel>
              </SelectionMenuRow>
              <SelectionMenuRow disabled={busy} refusedBy={noneSelected} onSelect={() => runInlineAction(() => onFlag('reject'))}>
                <RowLabel>{COPY.reject}</RowLabel>
              </SelectionMenuRow>
              <SelectionMenuRow disabled={busy} refusedBy={noneSelected} onSelect={() => runInlineAction(() => onFlag(null))}>
                <RowLabel>{COPY.clearFlag}</RowLabel>
              </SelectionMenuRow>
              <DropdownMenu.Sub {...ratingSubmenu.rootProps}>
                <DropdownMenu.SubTrigger aria-describedby={selectionRefusal ? selectFirstId : undefined} className={MENU_ROW_CLASS} disabled={unavailable}>
                  <RowLabel>{COPY.ratingSubmenu}</RowLabel>
                  <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
                </DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.SubContent {...SUBMENU_PLACEMENT} {...ratingSubmenu.contentProps} className={'min-w-40 ' + MENU_SURFACE_CLASS}>
                    <SelectionMenuRow disabled={busy} refusedBy={noneSelected} onSelect={() => runInlineAction(() => onRating(null))}>
                      <RowLabel>{COPY.unrated}</RowLabel>
                    </SelectionMenuRow>
                    {[1, 2, 3, 4, 5].map(value => (
                      <SelectionMenuRow disabled={busy} refusedBy={noneSelected} key={value} onSelect={() => runInlineAction(() => onRating(value))}>
                        <RowLabel>{COPY.ratingValue(value)}</RowLabel>
                      </SelectionMenuRow>
                    ))}
                  </DropdownMenu.SubContent>
                </DropdownMenu.Portal>
              </DropdownMenu.Sub>
              {onClearProductDetails ? (
                <SelectionMenuRow data-project-selection-clear-product="true" disabled={busy} refusedBy={noneSelected} onSelect={() => runInlineAction(onClearProductDetails)}>
                  <RowLabel>{COPY.clearProductDetails}</RowLabel>
                </SelectionMenuRow>
              ) : null}
              <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
              <DropdownMenu.Label className={MENU_GROUP_LABEL_CLASS}>{COPY.groupProject}</DropdownMenu.Label>
              <SelectionMenuRow disabled={busy} refusedBy={noneSelected} onSelect={() => runOverlayAction(onCreateProject)}>
                <RowLabel>{PROJECT_SUBSET_COPY.launch}</RowLabel>
              </SelectionMenuRow>
              <SelectionMenuRow disabled={busy} refusedBy={noneSelected} onSelect={() => runOverlayAction(onAddToProject)}>
                <RowLabel>{PROJECT_COLLECTION_APPEND_COPY.launch}</RowLabel>
              </SelectionMenuRow>
              <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
              <SelectionMenuRow danger disabled={busy} refusedBy={noneSelected} onSelect={() => runOverlayAction(onRemove)}>
                <RowLabel>{COPY.remove}</RowLabel>
                <MenuKeys keys="Backspace" />
              </SelectionMenuRow>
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
  </div></>;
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
            className={TEXT_AREA_CLASS.panel + ' mt-1 min-h-32'}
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
