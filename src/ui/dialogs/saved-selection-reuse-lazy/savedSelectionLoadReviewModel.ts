import type { Document } from '@/model/Document';
import type { Selection, SelectionBounds, SelectionCombineMode } from '@/model/Selection';
import { EMPTY_SAVED_SELECTIONS, savedSelectionSummary, type SavedSelection } from '@/model/SavedSelection';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import type { SavedSelectionHold } from '@/ui/dialogs/savedSelectionReturn';
import { savedSelectionRequestIsCurrent, type SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';

export type LoadState = ReturnType<typeof useEditorStore.getState>;
export interface LoadClaim {
  request: SavedSelectionDialogRequest;
  document: WeakRef<Document>;
  selection: WeakRef<Selection> | null;
  history: WeakRef<HistoryState>;
  entries: WeakRef<SavedSelection[]>;
  bridge: WeakRef<NonNullable<LoadState['resourceBridge']>> | null;
  selectedLayers: WeakRef<string[]>;
  editTarget: WeakRef<NonNullable<LoadState['activeEditTarget']>> | null;
  load: WeakRef<LoadState['loadSavedSelection']>;
  open: WeakRef<LoadState['openSavedSelectionDialog']>;
  apply: WeakRef<LoadState['applySelection']>;
  epoch: number;
  revision: number;
  undoCount: number;
  redoCount: number;
  zen: boolean;
  tabId: string | null;
  askOpen: boolean;
  askSurface: string;
  askPanels: boolean;
}
export interface LoadRow { id: string; label: string; name: string; slot: number }
export interface LoadView {
  decision: object;
  rows: LoadRow[];
  sourceId: string;
  mode: SelectionCombineMode;
  invert: boolean;
  ready: boolean;
  /** Set whenever `ready` is false, but for the moment a change is being made. */
  hold: SavedSelectionHold | null;
  message: string | null;
  applyOutcome: string | null;
  documentName: string;
  hasSelection: boolean;
  bounds: SelectionBounds | null;
}

export function loadEligible(state: LoadState): boolean {
  const tabs = useDocumentTabsStore.getState();
  return !!state.document && !state.hubOpen && !state.effectDraft && !state.opacityDraft
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.studioPublicationTransitionQuarantine && !tabs.busy && !tabs.transitioning
    && !tabs.automationLease && !tabs.automationIsolation && !useCreativeStudioLayoutStore.getState().open;
}
export function captureLoadClaim(state: LoadState, request: SavedSelectionDialogRequest, reviewing = false): LoadClaim | null {
  const document = state.document, ask = useAgentWorkspaceStore.getState();
  return document && request.mode === 'load' && loadEligible(state) && (reviewing || savedSelectionRequestIsCurrent(request, state)) ? {
    request, document: new WeakRef(document), selection: document.selection ? new WeakRef(document.selection) : null,
    history: new WeakRef(state.history), entries: new WeakRef(state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS),
    bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
    selectedLayers: new WeakRef(state.selectedLayerIds), editTarget: state.activeEditTarget ? new WeakRef(state.activeEditTarget) : null,
    load: new WeakRef(state.loadSavedSelection), open: new WeakRef(state.openSavedSelectionDialog), apply: new WeakRef(state.applySelection),
    epoch: state.documentReplacementEpoch, revision: document.revision,
    undoCount: state.history.undoStack.length, redoCount: state.history.redoStack.length, zen: state.zenMode,
    tabId: useDocumentTabsStore.getState().activeTabId, askOpen: ask.open, askSurface: ask.surface, askPanels: ask.editorPanelsVisible,
  } : null;
}
export function loadEnvironment(claim: LoadClaim, state: LoadState, selectedLayers = claim.selectedLayers.deref()): boolean {
  const ask = useAgentWorkspaceStore.getState();
  return loadEligible(state) && state.documentReplacementEpoch === claim.epoch && state.zenMode === claim.zen
    && useDocumentTabsStore.getState().activeTabId === claim.tabId && ask.open === claim.askOpen
    && ask.surface === claim.askSurface && ask.editorPanelsVisible === claim.askPanels
    && (claim.bridge ? !!claim.bridge.deref() && state.resourceBridge === claim.bridge.deref() : state.resourceBridge === null)
    && !!selectedLayers && state.selectedLayerIds === selectedLayers
    && (claim.editTarget ? !!claim.editTarget.deref() && state.activeEditTarget === claim.editTarget.deref() : state.activeEditTarget === null)
    && state.loadSavedSelection === claim.load.deref() && state.openSavedSelectionDialog === claim.open.deref()
    && state.applySelection === claim.apply.deref() && !!claim.entries.deref()
    && (state.savedSelections[claim.document.deref()?.id ?? ''] ?? EMPTY_SAVED_SELECTIONS) === claim.entries.deref();
}
export function exactLoadClaim(claim: LoadClaim, state: LoadState): boolean {
  return loadEnvironment(claim, state) && savedSelectionRequestIsCurrent(claim.request, state)
    && state.selectedLayerIds === claim.selectedLayers.deref() && state.activeEditTarget === (claim.editTarget?.deref() ?? null)
    && !!claim.document.deref() && state.document === claim.document.deref() && state.document?.revision === claim.revision
    && (claim.selection ? !!claim.selection.deref() && state.document.selection === claim.selection.deref() : state.document.selection === null)
    && state.history === claim.history.deref() && state.history.undoStack.length === claim.undoCount
    && state.history.redoStack.length === claim.redoCount;
}
export function loadFacts(state: LoadState) {
  return { documentName: state.document?.name ?? '', hasSelection: !!state.document?.selection,
    bounds: state.document?.selection?.bounds ? { ...state.document.selection.bounds } : null };
}
export function loadRows(request: SavedSelectionDialogRequest): LoadRow[] {
  return (request.entries.deref() ?? EMPTY_SAVED_SELECTIONS).slice(0, 8).map((entry, index) => ({
    id: entry.id, name: entry.name, slot: index + 1,
    label: `Slot ${(index + 1).toString()} · ${entry.name} — ${savedSelectionSummary(entry)}`,
  }));
}
export function loadSelectionSuccessor(source: Document, result: Document): boolean {
  const keys = Object.keys(source) as Array<keyof Document>;
  return result !== source && result.revision === source.revision + 1 && !!result.selection
    && result.selection !== source.selection && result.selection.width === source.width && result.selection.height === source.height
    && Object.keys(result).length === keys.length
    && keys.every((key) => key === 'selection' || key === 'revision' || result[key] === source[key]);
}
const LOAD_LABELS: Record<SelectionCombineMode, string> = {
  replace: 'Load saved selection', add: 'Add saved selection', subtract: 'Subtract saved selection', intersect: 'Intersect saved selection',
};
/** A native push may drop the oldest commands; the retained prefix must remain the exact suffix. */
export function loadHistorySuccessor(before: HistoryState, after: HistoryState, mode: SelectionCombineMode, invert: boolean): boolean {
  const command = after.undoStack.at(-1), prefixLength = after.undoStack.length - 1;
  return after !== before && !!command && command.label === LOAD_LABELS[mode] + (invert ? ' (inverted)' : '')
    && !before.undoStack.includes(command) && !before.redoStack.includes(command) && after.redoStack.length === 0
    && prefixLength <= before.undoStack.length && after.maxDepth === before.maxDepth && after.maxMemoryBytes === before.maxMemoryBytes
    && after.undoStack.every((entry, index) => index === prefixLength
      || entry === before.undoStack[before.undoStack.length - prefixLength + index]);
}

export function loadPresentationCurrent(surface: HTMLElement | null, canvas: HTMLElement | null, records: MutationRecord[] = []): boolean {
  if (!surface?.isConnected || !canvas?.isConnected || canvas.getClientRects().length === 0 || !globalThis.document.hasFocus()
    || globalThis.document.visibilityState !== 'visible' || surface.getClientRects().length === 0
    || surface.closest('[hidden], [inert], [aria-hidden="true"]')
    || canvas.closest('[hidden], [inert], [data-transient-document-preview-active="true"], [data-history-scrub-active="true"]')) return false;
  return records.every((record) => record.type === 'childList'
    ? [...record.removedNodes].every((removed) => !removed.contains(surface) && !removed.contains(canvas))
    : !(record.target instanceof Element)
      || (!record.target.contains(surface) && !(record.target.contains(canvas) && record.attributeName !== 'aria-hidden')));
}
