import { MAX_DOCUMENT_TABS } from '@/lib/document/documentTabs';
import type { DocumentTabTransitionOutcome, DocumentTabTransitionOwner, DocumentTabTransitionObserver } from '@/lib/document/documentTabTransitionOutcome';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import { readDocumentTabSave } from '@/ui/layout/documentTabSaveText';

export type CloseDocumentTab = (tabId: string, observer?: DocumentTabTransitionObserver) => Promise<void>;
export type CloseEditorState = ReturnType<typeof useEditorStore.getState>;

export interface CloseTabFact {
  readonly id: string;
  readonly name: string;
  readonly ordinal: number;
  readonly current: boolean;
  readonly dirty: boolean;
  /** Whether it was saved, in the status bar's words. */
  readonly saveText: string;
  readonly memoryBytes: number;
  readonly preview?: string;
}

export interface CloseTabWitness extends CloseTabFact {
  readonly document: WeakRef<Document>;
  readonly history: WeakRef<HistoryState>;
}

export interface CloseReviewSource {
  readonly owner: DocumentTabTransitionOwner;
  readonly history: WeakRef<HistoryState>;
  readonly tabs: readonly CloseTabWitness[];
  readonly order: readonly string[];
  readonly hubOpen: boolean;
  readonly zenMode: boolean;
  readonly experienceMode: CloseEditorState['experienceMode'];
  readonly method: WeakRef<CloseDocumentTab>;
  readonly agentOpen: boolean;
  readonly agentSurface: 'ask' | 'legacy';
  readonly agentPanels: boolean;
}

export interface CloseReviewRecord extends CloseTabFact {
  readonly result: 'ready' | 'skipped' | 'pending' | DocumentTabTransitionOutcome['disposition'];
  readonly reason: string;
  readonly outcomes: readonly (CloseTabFact & { disposition: DocumentTabTransitionOutcome['disposition']; reason: string })[];
}

export const MAX_CLOSE_REVIEW_ATTEMPTS = MAX_DOCUMENT_TABS;

export const closeReviewStores = {
  editor: useEditorStore, tabs: useDocumentTabsStore, studio: useCreativeStudioLayoutStore, agent: useAgentWorkspaceStore,
};

export function closeFinalHub(attempt: { source: CloseReviewSource; target: CloseTabWitness; publication: DocumentTabTransitionOwner | null }, editor: CloseEditorState): boolean {
  const publication = attempt.publication;
  return !!publication && publication.document === null && attempt.target.id === attempt.source.owner.tabId
    && attempt.source.tabs.length === 1 && editor.document === null
    && editor.documentReplacementEpoch === publication.epoch;
}

export const CLOSE_REVIEW_PREVIEW_ATTRIBUTES = [
  'data-effect-comparison-active', 'data-effect-solo-active', 'data-look-preview-active',
  'data-transient-document-preview-active', 'data-history-scrub-active', 'data-wand-preview-active',
] as const;

export function closeContextSettled(editor: CloseEditorState, tabs: DocumentTabsState, allowBusy = false): boolean {
  return (!editor.document || editor.document.revision >= 0) && !editor.effectDraft && !editor.opacityDraft
    && !editor.effectSoloTarget && !editor.compareEffectsEnabled && !editor.compareEffectsPeek
    && !editor.automationDocumentIsolationActive && !editor.automationIsolationQuarantine
    && !editor.studioPublicationTransitionQuarantine && tabs.automationLease === null
    && tabs.automationIsolation === null && (allowBusy || (!tabs.busy && !tabs.transitioning))
    && !useCreativeStudioLayoutStore.getState().open;
}

export function captureCloseReviewSource(method: CloseDocumentTab): CloseReviewSource | null {
  const editor = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  if (!tabs.activeTabId || !editor.document || !closeContextSettled(editor, tabs)) return null;
  const agent = useAgentWorkspaceStore.getState();
  const facts: CloseTabWitness[] = [];
  for (const [index, tab] of tabs.tabs.entries()) {
    if (tab.kind !== 'document') continue;
    const document = tab.id === tabs.activeTabId ? editor.document : tab.session?.document;
    const history = tab.id === tabs.activeTabId ? editor.history : tab.session?.history;
    if (!document || !history || facts.length >= MAX_DOCUMENT_TABS) return null;
    const { text: saveText, unsaved } = readDocumentTabSave(tab);
    facts.push({ id: tab.id, name: tab.title.slice(0, 1024), ordinal: index + 1,
      current: tab.id === tabs.activeTabId, dirty: unsaved, saveText,
      memoryBytes: tab.memoryBytes, preview: tab.preview, document: new WeakRef(document), history: new WeakRef(history) });
  }
  return { owner: { tabId: tabs.activeTabId, document: new WeakRef(editor.document), epoch: editor.documentReplacementEpoch },
    history: new WeakRef(editor.history), tabs: facts, order: tabs.tabs.map((tab) => tab.id),
    hubOpen: editor.hubOpen, zenMode: editor.zenMode, experienceMode: editor.experienceMode,
    method: new WeakRef(method), agentOpen: agent.open, agentSurface: agent.surface, agentPanels: agent.editorPanelsVisible };
}

export function sameCloseDocument(witness: WeakRef<Document> | null, document: Document | null): boolean {
  return witness === null ? document === null : witness.deref() === document;
}

export function closeOwnerMatches(owner: DocumentTabTransitionOwner, editor: CloseEditorState, tabs: DocumentTabsState): boolean {
  return owner.tabId === tabs.activeTabId && owner.epoch === editor.documentReplacementEpoch
    && sameCloseDocument(owner.document, editor.document) && tabs.tabs.some((tab) => tab.id === owner.tabId);
}

export function closeForegroundMatches(source: CloseReviewSource, editor: CloseEditorState): boolean {
  const agent = useAgentWorkspaceStore.getState();
  return editor.zenMode === source.zenMode && editor.experienceMode === source.experienceMode
    && agent.open === source.agentOpen && agent.surface === source.agentSurface
    && agent.editorPanelsVisible === source.agentPanels && !useCreativeStudioLayoutStore.getState().open;
}

export function closeTargetMatches(target: CloseTabWitness, editor: CloseEditorState, tabs: DocumentTabsState): boolean {
  const tab = tabs.tabs.find((candidate) => candidate.id === target.id && candidate.kind === 'document');
  if (!tab) return false;
  const document = target.id === tabs.activeTabId ? editor.document : tab.session?.document;
  const history = target.id === tabs.activeTabId ? editor.history : tab.session?.history;
  return target.document.deref() === document && target.history.deref() === history;
}

export function closeSourceMatches(source: CloseReviewSource, method: CloseDocumentTab, editor: CloseEditorState, tabs: DocumentTabsState): boolean {
  return source.method.deref() === method && closeContextSettled(editor, tabs)
    && closeForegroundMatches(source, editor) && editor.hubOpen === source.hubOpen
    && closeOwnerMatches(source.owner, editor, tabs) && source.history.deref() === editor.history
    && source.order.length === tabs.tabs.length && source.order.every((id, index) => tabs.tabs[index]?.id === id)
    && tabs.tabs.filter((tab) => tab.kind === 'document').length === source.tabs.length
    && source.tabs.every((target) => closeTargetMatches(target, editor, tabs));
}

export function detachedCloseFact(target: CloseTabFact): CloseTabFact {
  return { id: target.id, name: target.name, ordinal: target.ordinal, current: target.current,
    dirty: target.dirty, saveText: target.saveText, memoryBytes: target.memoryBytes, preview: target.preview };
}

export function closeReviewResults(facts: readonly CloseTabFact[], query: string, unsavedOnly: boolean): readonly CloseTabFact[] {
  const needle = query.trim().toLocaleLowerCase();
  return facts.filter((fact) => (!unsavedOnly || fact.dirty) && (!needle || fact.name.toLocaleLowerCase().includes(needle)));
}
