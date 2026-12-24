import type { Document } from '@/model/Document';
import { EMPTY_SAVED_SELECTIONS, MAX_SAVED_SELECTIONS_PER_DOCUMENT, normalizeSavedSelectionName,
  savedSelectionSummary, type SavedSelection } from '@/model/SavedSelection';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { savedSelectionCommandLabel } from '@/lib/selection/savedSelectionCopy';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import { savedSelectionRequestIsCurrent, type SavedSelectionDialogRequest } from '@/state/slices/selectionSlices';
import type { SavedSelectionHold } from '@/ui/dialogs/savedSelectionReturn';
import { managementRowLabel } from './savedSelectionManagementCopy';

export type ManagementState = ReturnType<typeof useEditorStore.getState>;
export interface ManagementRow { id: string; name: string; slot: number; label: string }
export interface ManagementView {
  decision: object;
  rows: ManagementRow[];
  selectedId: string;
  name: string;
  composing: boolean;
  deleting: boolean;
  ready: boolean;
  /** Set whenever `ready` is false, but for the moment a change is being made. */
  hold: SavedSelectionHold | null;
  message: string | null;
  outcome: string | null;
  documentName: string;
}
export interface ManagementClaim {
  request: SavedSelectionDialogRequest;
  document: WeakRef<Document>;
  history: WeakRef<HistoryState>;
  entries: WeakRef<SavedSelection[]>;
  bridge: WeakRef<NonNullable<ManagementState['resourceBridge']>> | null;
  selectedLayers: WeakRef<string[]>;
  editTarget: WeakRef<NonNullable<ManagementState['activeEditTarget']>> | null;
  rename: WeakRef<ManagementState['renameSavedSelection']>;
  remove: WeakRef<ManagementState['deleteSavedSelection']>;
  open: WeakRef<ManagementState['openSavedSelectionDialog']>;
  epoch: number;
  revision: number;
  undoCount: number;
  redoCount: number;
  zen: boolean;
  tool: ManagementState['activeTool'];
  tabId: string | null;
  askOpen: boolean;
  askSurface: string;
  askPanels: boolean;
}

export function managementEligible(state: ManagementState): boolean {
  const tabs = useDocumentTabsStore.getState();
  return !!state.document && state.document.revision >= 0 && !state.hubOpen && !state.effectDraft && !state.opacityDraft
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.studioPublicationTransitionQuarantine && !tabs.busy && !tabs.transitioning
    && !tabs.automationLease && !tabs.automationIsolation && !useCreativeStudioLayoutStore.getState().open;
}
export function captureManagementClaim(state: ManagementState, request: SavedSelectionDialogRequest, reviewing = false): ManagementClaim | null {
  const document = state.document, ask = useAgentWorkspaceStore.getState();
  return document && request.mode === 'manage' && managementEligible(state)
    && (reviewing || savedSelectionRequestIsCurrent(request, state)) ? {
      request, document: new WeakRef(document), history: new WeakRef(state.history),
      entries: new WeakRef(state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS),
      bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
      selectedLayers: new WeakRef(state.selectedLayerIds), editTarget: state.activeEditTarget ? new WeakRef(state.activeEditTarget) : null,
      rename: new WeakRef(state.renameSavedSelection), remove: new WeakRef(state.deleteSavedSelection), open: new WeakRef(state.openSavedSelectionDialog),
      epoch: state.documentReplacementEpoch, revision: document.revision,
      undoCount: state.history.undoStack.length, redoCount: state.history.redoStack.length, zen: state.zenMode, tool: state.activeTool,
      tabId: useDocumentTabsStore.getState().activeTabId, askOpen: ask.open, askSurface: ask.surface, askPanels: ask.editorPanelsVisible,
    } : null;
}
export function managementEnvironment(claim: ManagementClaim, state: ManagementState, selected = claim.selectedLayers.deref()): boolean {
  const ask = useAgentWorkspaceStore.getState();
  return managementEligible(state) && state.documentReplacementEpoch === claim.epoch && state.zenMode === claim.zen && state.activeTool === claim.tool
    && useDocumentTabsStore.getState().activeTabId === claim.tabId && ask.open === claim.askOpen
    && ask.surface === claim.askSurface && ask.editorPanelsVisible === claim.askPanels
    && (claim.bridge ? !!claim.bridge.deref() && state.resourceBridge === claim.bridge.deref() : state.resourceBridge === null)
    && !!selected && state.selectedLayerIds === selected
    && (claim.editTarget ? !!claim.editTarget.deref() && state.activeEditTarget === claim.editTarget.deref() : state.activeEditTarget === null)
    && state.renameSavedSelection === claim.rename.deref() && state.deleteSavedSelection === claim.remove.deref()
    && state.openSavedSelectionDialog === claim.open.deref();
}
export function exactManagementClaim(claim: ManagementClaim, state: ManagementState): boolean {
  return managementEnvironment(claim, state) && savedSelectionRequestIsCurrent(claim.request, state)
    && !!claim.document.deref() && state.document === claim.document.deref() && state.document?.revision === claim.revision
    && !!claim.entries.deref() && (state.savedSelections[claim.request.documentId] ?? EMPTY_SAVED_SELECTIONS) === claim.entries.deref()
    && state.history === claim.history.deref() && state.history.undoStack.length === claim.undoCount && state.history.redoStack.length === claim.redoCount;
}
export function managementRows(request: SavedSelectionDialogRequest): ManagementRow[] {
  return (request.entries.deref() ?? EMPTY_SAVED_SELECTIONS).slice(0, MAX_SAVED_SELECTIONS_PER_DOCUMENT).map((entry, index) => ({
    id: entry.id, name: entry.name, slot: index + 1, label: managementRowLabel(index + 1, entry.name, savedSelectionSummary(entry)),
  }));
}
export function managementNameProblem(name: string, rows: readonly ManagementRow[], selectedId: string): 'empty-name' | 'name-collision' | null {
  if (!name.trim()) return 'empty-name';
  const normalized = normalizeSavedSelectionName(name);
  return rows.some((row) => row.id !== selectedId && row.name === normalized) ? 'name-collision' : null;
}
export function managementDocumentSuccessor(before: Document, after: Document): boolean {
  const keys = Object.keys(before) as Array<keyof Document>;
  return after !== before && after.revision === before.revision + 1 && Object.keys(after).length === keys.length
    && keys.every((key) => key === 'revision' || after[key] === before[key]);
}
export function managementEntriesSuccessor(before: SavedSelection[], after: SavedSelection[], kind: 'rename' | 'delete', id: string, name: string): boolean {
  const index = before.findIndex((entry) => entry.id === id);
  if (index < 0 || after === before) return false;
  if (kind === 'delete') return after.length === before.length - 1 && after.every((entry, position) => entry === before[position < index ? position : position + 1]);
  const source = before[index], renamed = after[index];
  const keys = Object.keys(source) as Array<keyof SavedSelection>;
  return after.length === before.length && !!renamed && renamed !== source && renamed.name === name && name !== source.name
    && Object.keys(renamed).length === keys.length && keys.every((key) => key === 'name' || renamed[key] === source[key])
    && after.every((entry, position) => position === index || entry === before[position]);
}
/** A single native metadata push may retire an oldest prefix; all surviving commands retain identity. */
export function managementHistorySuccessor(before: HistoryState, after: HistoryState, kind: 'rename' | 'delete'): boolean {
  const command = after.undoStack.at(-1), prefix = after.undoStack.length - 1;
  return after !== before && !!command && command.label === savedSelectionCommandLabel(kind) && command.icon === 'selection'
    && !before.undoStack.includes(command) && !before.redoStack.includes(command) && after.redoStack.length === 0
    && prefix >= 0 && prefix <= before.undoStack.length && after.maxDepth === before.maxDepth && after.maxMemoryBytes === before.maxMemoryBytes
    && after.undoStack.every((entry, index) => index === prefix || entry === before.undoStack[before.undoStack.length - prefix + index]);
}
export function managementPresentationCurrent(surface: HTMLElement | null, canvas: HTMLElement | null, records: MutationRecord[] = []): boolean {
  if (!surface?.isConnected || !canvas?.isConnected || canvas.getClientRects().length === 0 || !globalThis.document.hasFocus()
    || globalThis.document.visibilityState !== 'visible' || surface.getClientRects().length === 0
    || surface.closest('[hidden], [inert], [aria-hidden="true"]')
    || canvas.closest('[hidden], [inert], [data-transient-document-preview-active="true"], [data-history-scrub-active="true"]')) return false;
  return records.every((record) => record.type === 'childList'
    ? [...record.removedNodes].every((removed) => !removed.contains(surface) && !removed.contains(canvas))
    : !(record.target instanceof Element)
      || (!record.target.contains(surface) && !(record.target.contains(canvas) && record.attributeName !== 'aria-hidden')));
}
