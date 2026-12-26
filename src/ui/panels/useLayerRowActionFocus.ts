import { layerPanelOwnsControl } from './layerPanelControl';
import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

import type { Document } from '@/model/Document';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { commandPublishedForDocument, useEditorStore, type ActiveEditTarget } from '@/state/editorStore';
import { isLayerCountHistoryLabel } from '@/state/layerStateHelpers';
import type { Command, HistoryState } from '@/state/history';

export type LayerRowLockAction = 'lock' | 'unlock' | 'unlock-transparent-pixels';
type LayerRowFocusAction = 'visibility-show' | 'visibility-hide' | 'visibility-solo' | 'mask-toggle' | LayerRowLockAction;

const ROW_ACTION_LABELS: Record<LayerRowLockAction, string> = {
  lock: 'Lock layer',
  unlock: 'Unlock layer',
  'unlock-transparent-pixels': 'Unlock transparent pixels',
};

/** The History label the action will publish, or null for an eye, which adds no step. The mask eye names the state it moves to (layerMaskSlice). */
function rowActionLabel(action: LayerRowFocusAction, document: Document, layerId: string): string | null {
  if (action === 'lock' || action === 'unlock' || action === 'unlock-transparent-pixels') return ROW_ACTION_LABELS[action];
  if (action !== 'mask-toggle') return null;
  return document.layers.find((layer) => layer.id === layerId)?.maskEnabled ? 'Disable layer mask' : 'Enable layer mask';
}

function rowActionLabelMatches(claim: LayerRowActionFocusClaim, label: string): boolean {
  if (claim.action === 'lock') return isLayerCountHistoryLabel(label, 'Lock');
  if (claim.action === 'unlock') return isLayerCountHistoryLabel(label, 'Unlock');
  return label === claim.label;
}

interface LayerRowSelection {
  readonly activeLayerId: string | null;
  readonly selectedLayerIds: readonly string[];
  readonly activeEditTarget: ActiveEditTarget | null;
}

/**
 * A row action owns focus only through its one native document publication.
 * The first committed layout consumes the claim even before the action returns,
 * so synchronous rendering or retirement cannot leave a focus request to retry.
 * Native publication identity follows commandPublishedForDocument, or for an eye an untouched History.
 */
interface LayerRowActionFocusClaim extends LayerRowSelection {
  readonly button: HTMLButtonElement;
  readonly row: HTMLElement;
  readonly layerId: string;
  readonly panel: HTMLDivElement;
  readonly list: HTMLDivElement;
  readonly filters: HTMLButtonElement;
  readonly domDocument: HTMLButtonElement['ownerDocument'];
  readonly document: Document;
  readonly documentReplacementEpoch: number;
  readonly filterKey: string;
  readonly displayedLayerIds: readonly string[];
  readonly history: HistoryState;
  readonly action: LayerRowFocusAction;
  readonly label: string | null;
  phase: 'executing' | 'armed';
  postDocument: Document | null;
  publication: Command | HistoryState | null;
}

function selectionMatches(claim: LayerRowSelection, state: LayerRowSelection): boolean {
  return claim.activeLayerId === state.activeLayerId
    && claim.activeEditTarget?.kind === state.activeEditTarget?.kind
    && claim.activeEditTarget?.layerId === state.activeEditTarget?.layerId
    && claim.selectedLayerIds.length === state.selectedLayerIds.length
    && claim.selectedLayerIds.every((id, index) => id === state.selectedLayerIds[index]);
}

function focusVisible(element: HTMLElement): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view || !element.isConnected || element.getClientRects().length === 0) return false;
  for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hidden || ancestor.hasAttribute('inert') || ancestor.getAttribute('aria-hidden') === 'true') return false;
    const style = view.getComputedStyle(ancestor);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  }
  return true;
}

function captureRowActionFocus(
  document: Document | null,
  filterKey: string,
  displayedLayerIds: readonly string[],
  panelRef: RefObject<HTMLDivElement>,
  listRef: RefObject<HTMLDivElement>,
  filtersRef: RefObject<HTMLButtonElement>,
  button: HTMLButtonElement,
  layerId: string,
  action: LayerRowFocusAction,
): LayerRowActionFocusClaim | null {
  const state = useEditorStore.getState();
  const domDocument = button.ownerDocument;
  const panel = panelRef.current;
  const list = listRef.current;
  const filters = filtersRef.current;
  const row = button.closest<HTMLElement>('[data-layer-id]');
  if (!document || state.document !== document || domDocument !== globalThis.document
    || domDocument.activeElement !== button || button.disabled || !button.isConnected
    || !panel || !list || !filters || !row
    || !panel.isConnected || !list.isConnected || !filters.isConnected || !row.isConnected
    || panel.ownerDocument !== domDocument || list.ownerDocument !== domDocument
    || filters.ownerDocument !== domDocument || row.ownerDocument !== domDocument
    || !panel.contains(list) || !layerPanelOwnsControl(panel, filters) || !list.contains(row)
    || row.dataset.layerId !== layerId || !displayedLayerIds.includes(layerId)
    || panel.dataset.layerFilterKey !== filterKey
    || domDocument.visibilityState !== 'visible' || !domDocument.hasFocus()
    || domDocument.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) return null;
  return {
    button, row, layerId, panel, list, filters, domDocument, document,
    documentReplacementEpoch: state.documentReplacementEpoch,
    filterKey, displayedLayerIds, history: state.history, action,
    label: rowActionLabel(action, document, layerId), activeLayerId: state.activeLayerId,
    selectedLayerIds: state.selectedLayerIds, activeEditTarget: state.activeEditTarget,
    phase: 'executing', postDocument: null, publication: null,
  };
}

/** What proves the action's one publication: its new command, or for an eye the same History it started from. */
function rowActionPublication(claim: LayerRowActionFocusClaim, history: HistoryState): Command | HistoryState | null {
  if (claim.label === null) return history === claim.history ? history : null;
  const command = commandPublishedForDocument(claim.postDocument);
  if (!command || !rowActionLabelMatches(claim, command.label)
    || history.undoStack[history.undoStack.length - 1] !== command) return null;
  const previous = new Set([...claim.history.undoStack, ...claim.history.redoStack]);
  if (previous.has(command)) return null;
  let publications = 0;
  for (const entry of [...history.undoStack, ...history.redoStack]) {
    if (previous.has(entry)) continue;
    if (entry !== command) return null;
    publications += 1;
  }
  return publications === 1 ? command : null;
}

/** One publication after the claim's document. An eye keeps Redo, so it skips the revisions those steps already hold. */
function isNextRevision(claim: LayerRowActionFocusClaim, document: Document): boolean {
  return claim.label === null ? document.revision > claim.document.revision : document.revision === claim.document.revision + 1;
}

function armRowActionFocus(claim: LayerRowActionFocusClaim): boolean {
  const state = useEditorStore.getState();
  const postDocument = claim.postDocument;
  if (!postDocument || state.document !== postDocument
    || postDocument.id !== claim.document.id
    || !isNextRevision(claim, postDocument)
    || postDocument.selection !== claim.document.selection
    || state.documentReplacementEpoch !== claim.documentReplacementEpoch
    || !selectionMatches(claim, state)) return false;
  const publication = rowActionPublication(claim, state.history);
  if (!publication) return false;
  claim.publication = publication;
  claim.phase = 'armed';
  return true;
}

function focusAfterRowAction(
  claim: LayerRowActionFocusClaim,
  document: Document | null,
  filterKey: string,
  displayedLayerIds: readonly string[],
  panelRef: RefObject<HTMLDivElement>,
  listRef: RefObject<HTMLDivElement>,
  filtersRef: RefObject<HTMLButtonElement>,
) {
  const state = useEditorStore.getState();
  const domDocument = claim.domDocument;
  if (document !== claim.postDocument || state.document !== claim.postDocument
    || state.documentReplacementEpoch !== claim.documentReplacementEpoch
    || !selectionMatches(claim, state) || filterKey !== claim.filterKey
    || claim.panel.dataset.layerFilterKey !== claim.filterKey
    || rowActionPublication(claim, state.history) !== claim.publication
    || claim.button.isConnected || claim.row.isConnected || displayedLayerIds.includes(claim.layerId)
    || panelRef.current !== claim.panel || filtersRef.current !== claim.filters
    || domDocument !== globalThis.document || claim.button.ownerDocument !== domDocument
    || claim.row.ownerDocument !== domDocument || claim.panel.ownerDocument !== domDocument
    || claim.list.ownerDocument !== domDocument || claim.filters.ownerDocument !== domDocument
    || !layerPanelOwnsControl(claim.panel, claim.filters)
    || domDocument.visibilityState !== 'visible' || !domDocument.hasFocus()
    || !focusVisible(claim.panel) || domDocument.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) return;
  const focused = domDocument.activeElement;
  if (focused !== null && focused !== domDocument.body) return;

  let destination: HTMLElement | null = null;
  if (displayedLayerIds.length === 0) {
    // The empty branch removes the treegrid; Filters remains in the captured panel.
    if (listRef.current !== null || claim.list.isConnected) return;
  } else {
    if (listRef.current !== claim.list || !claim.list.isConnected || !claim.panel.contains(claim.list)) return;
    const survivors = new Set(displayedLayerIds);
    const sourceIndex = claim.displayedLayerIds.indexOf(claim.layerId);
    let destinationId: string | null = null;
    for (let index = sourceIndex + 1; index < claim.displayedLayerIds.length; index += 1) {
      const id = claim.displayedLayerIds[index]!;
      if (survivors.has(id)) { destinationId = id; break; }
    }
    if (destinationId === null) {
      for (let index = sourceIndex - 1; index >= 0; index -= 1) {
        const id = claim.displayedLayerIds[index]!;
        if (survivors.has(id)) { destinationId = id; break; }
      }
    }
    if (destinationId !== null) {
      destination = [...claim.list.querySelectorAll<HTMLElement>('[data-layer-id]')]
        .find((row) => row.dataset.layerId === destinationId) ?? null;
      if (!destination) return;
    }
  }
  destination ??= claim.filters;
  if (destination.ownerDocument !== domDocument || !claim.panel.contains(destination)
    || (destination === claim.filters && claim.filters.disabled) || !focusVisible(destination)) return;
  destination.focus({ preventScroll: true });
}

export function useLayerRowActionFocus(
  document: Document | null,
  filterKey: string,
  displayedLayerIds: readonly string[],
  panelRef: RefObject<HTMLDivElement>,
  listRef: RefObject<HTMLDivElement>,
  filtersRef: RefObject<HTMLButtonElement>,
) {
  const claimRef = useRef<LayerRowActionFocusClaim | null>(null);
  const retire = useCallback(() => { claimRef.current = null; }, []);
  const run = useCallback((
    button: HTMLButtonElement,
    layerId: string,
    action: LayerRowFocusAction,
    mutate: () => void,
  ) => {
    retire();
    const claim = captureRowActionFocus(document, filterKey, displayedLayerIds, panelRef, listRef, filtersRef, button, layerId, action);
    claimRef.current = claim;
    try {
      mutate();
    } catch (error) {
      if (claimRef.current === claim) retire();
      throw error;
    }
    if (claim && claimRef.current === claim && !armRowActionFocus(claim)) retire();
  }, [displayedLayerIds, document, filterKey, filtersRef, listRef, panelRef, retire]);

  useLayoutEffect(() => {
    const domDocument = globalThis.document;
    const view = domDocument.defaultView;
    const unsubscribe = useEditorStore.subscribe((state) => {
      const claim = claimRef.current;
      if (!claim) return;
      if (state.documentReplacementEpoch !== claim.documentReplacementEpoch || !selectionMatches(claim, state)) {
        retire();
        return;
      }
      if (claim.phase === 'armed') {
        if (state.document !== claim.postDocument
          || rowActionPublication(claim, state.history) !== claim.publication) retire();
        return;
      }
      if (state.document === claim.document && claim.postDocument === null) return;
      if (state.document === claim.postDocument && claim.postDocument !== null) return;
      if (claim.postDocument !== null || !state.document
        || state.document.id !== claim.document.id || !isNextRevision(claim, state.document)
        || state.document.selection !== claim.document.selection) {
        retire();
        return;
      }
      claim.postDocument = state.document;
    });
    const onVisibilityChange = () => {
      if (domDocument.visibilityState !== 'visible') retire();
    };
    domDocument.addEventListener('focusin', retire, true);
    domDocument.addEventListener('pointerdown', retire, true);
    domDocument.addEventListener('keydown', retire, true);
    view?.addEventListener('blur', retire);
    domDocument.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      retire();
      unsubscribe();
      domDocument.removeEventListener('focusin', retire, true);
      domDocument.removeEventListener('pointerdown', retire, true);
      domDocument.removeEventListener('keydown', retire, true);
      view?.removeEventListener('blur', retire);
      domDocument.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [retire]);

  useLayoutEffect(() => {
    const claim = claimRef.current;
    claimRef.current = null;
    if (!claim || claim.phase !== 'armed') return;
    focusAfterRowAction(
      claim, document, filterKey, displayedLayerIds, panelRef, listRef, filtersRef,
    );
  });

  return { runLayerRowAction: run, retireLayerRowActionFocus: retire };
}
