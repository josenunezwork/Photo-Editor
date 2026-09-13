import type { Compositor, DocumentResourceResidencyWitnessV1 } from '@/engine/Compositor';
import { canAddDocumentTab, documentTabSessionCapacityError, documentTabTitle, estimateDocumentRetainedBytes, estimateDocumentSessionBytes, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import { layerSourceSize } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { editorDocumentSessionsEqual, useEditorStore, type DocumentTransitionToken } from '@/state/editorStore';
import type { DocumentIOPorts } from '@/ui/canvas/hooks/useDocumentIO';
import type { ExactDataWitness } from '@/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness';
import { installPreparedAgentAutopilotOutputV1, prepareAgentAutopilotOutputV1, type AgentAutopilotOutputInputV1, type AgentAutopilotOutputReceiptV1, type AgentAutopilotOutputResultV1, type PreparedAgentAutopilotOutputV1 } from './agentAutopilotOutput';

type ReceiptBinding = Readonly<{
  sourceDocument: Document | null;
  sourceTabId: string | null;
  document: Document;
  tabId: string;
}>;
type ReceiptProof = ReceiptBinding & Readonly<{
  compositor: Compositor;
  outputResources: DocumentResourceResidencyWitnessV1;
  originalResources: readonly DocumentResourceResidencyWitnessV1[];
  tabs: readonly DocumentTabSession[];
  savedDocuments: ReadonlyMap<string, Document>;
  isCurrentCompositor: () => boolean;
  originalData: object;
  originalDataWitness: ExactDataWitness;
  outputDataWitness: ExactDataWitness;
  outputSessionWitness: ExactDataWitness;
  exactDataWitnessMatches: (value: unknown, witness: ExactDataWitness) => boolean;
}>;
const receipts = new WeakMap<object, ReceiptProof>();

function tabMatches(expected: DocumentTabSession, actual: DocumentTabSession | undefined): boolean {
  if (!actual || Object.keys(expected).length !== Object.keys(actual).length) return false;
  return Object.keys(expected).every((key) => {
    if (!Object.hasOwn(actual, key)) return false;
    if (key === 'session') return expected.session === null ? actual.session === null
      : actual.session !== null && editorDocumentSessionsEqual(actual.session, expected.session);
    return expected[key as keyof DocumentTabSession] === actual[key as keyof DocumentTabSession];
  });
}
function savedDocumentsMatch(expected: ReadonlyMap<string, Document>): boolean {
  const current = useDocumentTabsStore.getState().savedDocumentByTabId;
  return current.size === expected.size && [...expected].every(([id, document]) => current.get(id) === document);
}

/** Only the checked publisher below can mint this one-use source/output proof. */
export function consumeAgentAutopilotOutputReceiptV1(receipt: unknown, binding: ReceiptBinding): boolean {
  if (receipt === null || typeof receipt !== 'object') return false;
  const proof = receipts.get(receipt);
  receipts.delete(receipt);
  if (!proof || proof.sourceDocument !== binding.sourceDocument || proof.sourceTabId !== binding.sourceTabId
    || proof.document !== binding.document || proof.tabId !== binding.tabId) return false;
  try {
    return useEditorStore.getState().document === proof.document
      && proof.isCurrentCompositor() && !proof.compositor.isContextLost()
      && useDocumentTabsStore.getState().activeTabId === proof.tabId
      && useDocumentTabsStore.getState().tabs.length === proof.tabs.length
      && proof.tabs.every((tab, index) => tabMatches(tab, useDocumentTabsStore.getState().tabs[index]))
      && savedDocumentsMatch(proof.savedDocuments)
      && proof.exactDataWitnessMatches(proof.originalData, proof.originalDataWitness)
      && proof.exactDataWitnessMatches(proof.document, proof.outputDataWitness)
      && proof.exactDataWitnessMatches({ ...useEditorStore.getState().captureDocumentSession(), document: null }, proof.outputSessionWitness)
      && proof.compositor.documentResourceWitnessMatches(proof.outputResources)
      && proof.originalResources.every((witness) => proof.compositor.documentResourceWitnessMatches(witness));
  } catch { return false; }
}

type PublicationPorts = Pick<DocumentIOPorts, 'runAsNewDocumentTab' | 'setLoadedDocument'> & Readonly<{
  compositor: Compositor;
  isCurrentCompositor: () => boolean;
}>;

/** Same-tab failures may be rolled back only while no output publication was attempted. */
export async function publishAgentAutopilotOutputV1(input: AgentAutopilotOutputInputV1, ports: PublicationPorts): Promise<AgentAutopilotOutputResultV1> {
  const { captureExactDataWitness, createExactDataWitnessBudget, exactDataWitnessMatches } = await import('@/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness');
  if (input.signal.aborted) return { code: 'cancelled' };
  const compositor = ports.compositor;
  const initialTabs = useDocumentTabsStore.getState();
  const initialActiveId = initialTabs.activeTabId;
  const sourceSession = useEditorStore.getState().captureDocumentSession();
  const originalTabs = initialTabs.tabs.map((tab) => ({ ...tab, session: tab.session ? { ...tab.session } : null }));
  const originalSavedDocuments = new Map(initialTabs.savedDocumentByTabId);
  const witnessBudget = createExactDataWitnessBudget();
  const originalData = { sourceSession, originalTabs, savedDocuments: [...originalSavedDocuments] };
  const originalDataWitness = captureExactDataWitness(originalData, new Set(), witnessBudget);
  if (!originalDataWitness) return { code: 'memory-capacity-exceeded' };
  const capturedSourceTab = originalTabs.find((tab) => tab.id === initialActiveId);
  const refreshedSourceTab = capturedSourceTab && sourceSession.document ? {
    ...capturedSourceTab, title: documentTabTitle(sourceSession.document.name, sourceSession.savedProjectName),
    kind: 'document' as const, dirty: sourceSession.dirty,
    memoryBytes: estimateDocumentSessionBytes(sourceSession), session: sourceSession,
  } : capturedSourceTab;
  const originalResources: DocumentResourceResidencyWitnessV1[] = [];
  const ownedIds: string[] = [];
  const tx = {
    token: null as DocumentTransitionToken | null,
    prepared: null as PreparedAgentAutopilotOutputV1 | null,
    outputResources: null as DocumentResourceResidencyWitnessV1 | null,
    outputDataWitness: null as ExactDataWitness | null,
    publicationAttempted: false,
    cleanupUncertain: false,
    refusal: 'publication-failed' as 'source-stale' | 'tab-capacity-exceeded' | 'memory-capacity-exceeded' | 'publication-failed',
  };
  const rendererCurrent = () => ports.isCurrentCompositor() && !compositor.isContextLost();
  const resourcesUnchanged = () => rendererCurrent()
    && exactDataWitnessMatches(originalData, originalDataWitness)
    && originalResources.every((witness) => compositor.documentResourceWitnessMatches(witness));
  const originalTabsRetained = (allowOutput: boolean) => {
    const tabs = useDocumentTabsStore.getState().tabs;
    if (tabs.length !== originalTabs.length + (allowOutput && sourceSession.document ? 1 : 0)
      || !savedDocumentsMatch(originalSavedDocuments)) return false;
    return originalTabs.every((before, index) => {
      if (allowOutput && before.id === initialActiveId && sourceSession.document === null) return tabs[index]?.id === before.id;
      if (before.id === initialActiveId && refreshedSourceTab) {
        return tabMatches(refreshedSourceTab, tabs[index]) || (!allowOutput && tabMatches(before, tabs[index]));
      }
      return tabMatches(before, tabs[index]);
    });
  };
  const cleanupUnpublished = () => {
    // Record ownership before allocation, and keep trying after one disposal throws.
    for (const id of [...ownedIds].reverse()) {
      try { compositor.disposeLayerResource(id); } catch { /* Absence is independently checked below. */ }
    }
    return ownedIds.every((id) => {
      try { return compositor.layerResourceAbsent(id); } catch { return false; }
    });
  };
  const quarantine = (): AgentAutopilotOutputResultV1 => {
    const live = useEditorStore.getState().document;
    if (tx.token) {
      try { useEditorStore.getState().quarantineStudioPublicationTransition(tx.token, 'restoring', 'restore-integrity-failed'); } catch { /* The unreleased token still blocks mutations. */ }
      tx.token = null;
    }
    return { code: 'recovery-required', outputDocument: live === tx.prepared?.document ? live : null, tabId: useDocumentTabsStore.getState().activeTabId };
  };
  const settleRefusal = (): AgentAutopilotOutputResultV1 => {
    if (tx.publicationAttempted || tx.cleanupUncertain) return quarantine();
    const absent = cleanupUnpublished();
    const tabs = useDocumentTabsStore.getState();
    if (!absent || !resourcesUnchanged() || !originalTabsRetained(false)
      || tabs.tabs.length !== originalTabs.length || tabs.activeTabId !== initialActiveId
      || !editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)) return quarantine();
    if (tx.token) useEditorStore.getState().releaseDocumentTransition(tx.token);
    tx.token = null;
    return { code: input.signal.aborted ? 'cancelled' : tx.refusal };
  };
  try {
    if (!rendererCurrent() || sourceSession.document !== input.sourceDocument
      || (input.sourceDocument === null) !== (input.sourceTabId === null)
      || (input.sourceTabId !== null && input.sourceTabId !== initialActiveId)) return { code: 'source-stale' };
    if (input.sourceDocument && !canAddDocumentTab(originalTabs)) return { code: 'tab-capacity-exceeded' };
    tx.token = useEditorStore.getState().acquireDocumentTransition();
    const opened = await ports.runAsNewDocumentTab('Autopilot output', async (token) => {
      const prepared = tx.prepared;
      if (!prepared || input.signal.aborted || !resourcesUnchanged()) throw new Error('autopilot-output-stale');
      const targetIds = prepared.document.layers.filter((layer) => layer.type === 'raster' || layer.hasMask).map((layer) => layer.id);
      if (targetIds.some((id) => !compositor.layerResourceAbsent(id))) throw new Error('autopilot-output-target-occupied');
      ownedIds.push(...targetIds);
      const installed = installPreparedAgentAutopilotOutputV1(prepared, compositor);
      if (installed === false) { tx.cleanupUncertain = true; throw new Error('autopilot-output-cleanup-uncertain'); }
      if (installed === null) throw new Error('autopilot-output-install-failed');
      if (prepared.sourceDocumentId === null) {
        const layer = prepared.document.layers[0];
        if (!layer || layer.type !== 'raster') throw new Error('autopilot-output-default-invalid');
        compositor.createLayerTexture(layer, [0, 0, 0, 0]);
      }
      if (!resourcesUnchanged() || installed.some((witness) => !compositor.layerResourceWitnessMatches(witness))
        || prepared.document.layers.some((layer) => {
          const size = layerSourceSize(layer);
          return (layer.type === 'raster' || layer.hasMask) && !compositor.captureLayerResourceWitness(layer.id, size.w, size.h);
        })) throw new Error('autopilot-output-resources-stale');
      if (input.signal.aborted) throw new Error('autopilot-output-cancelled');
      tx.outputResources = compositor.captureDocumentResourceWitness(prepared.document);
      if (!tx.outputResources) throw new Error('autopilot-output-witness-unavailable');
      tx.publicationAttempted = true;
      ports.setLoadedDocument(prepared.document, { dirty: true, savedProjectName: null, transitionToken: token });
    }, {
      transitionToken: tx.token,
      preserveFailedPublication: () => tx.publicationAttempted || tx.cleanupUncertain,
      beforePending: (_token, source) => {
        if (input.signal.aborted) throw new Error('autopilot-output-cancelled');
        if (!rendererCurrent() || source.document !== input.sourceDocument || source.tabId !== initialActiveId
          || (input.sourceDocument !== null && source.tabId !== input.sourceTabId)
          || !originalTabsRetained(false)
          || !editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)) {
          tx.refusal = 'source-stale'; throw new Error('autopilot-output-source-stale');
        }
        for (const tab of originalTabs) {
          const document = tab.id === initialActiveId ? sourceSession.document : tab.session?.document;
          if (!document) continue;
          const witness = compositor.captureDocumentResourceWitness(document);
          if (!witness) throw new Error('autopilot-output-source-unavailable');
          originalResources.push(witness);
        }
        // Account for the live source rather than a stale cached tab estimate.
        const tabs = originalTabs.map((tab) => tab.id === initialActiveId ? { ...tab, memoryBytes: estimateDocumentSessionBytes(sourceSession) } : tab);
        if (input.sourceDocument && documentTabSessionCapacityError(tabs, estimateDocumentRetainedBytes(input.sourceDocument), '') !== null) {
          tx.refusal = 'memory-capacity-exceeded'; throw new Error('autopilot-output-capacity');
        }
        tx.prepared = prepareAgentAutopilotOutputV1(input.sourceDocument);
        if (!tx.prepared) throw new Error('autopilot-output-model-unavailable');
        if (documentTabSessionCapacityError(tabs, estimateDocumentRetainedBytes(tx.prepared.document), sourceSession.document ? '' : initialActiveId ?? '') !== null) {
          tx.refusal = 'memory-capacity-exceeded'; throw new Error('autopilot-output-capacity');
        }
        tx.outputDataWitness = captureExactDataWitness(tx.prepared.document, new Set(), witnessBudget);
        if (!tx.outputDataWitness) { tx.refusal = 'memory-capacity-exceeded'; throw new Error('autopilot-output-witness-capacity'); }
      },
    });
    if (!opened) return settleRefusal();
    const state = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    const prepared = tx.prepared;
    const active = tabs.tabs.find((tab) => tab.id === tabs.activeTabId);
    if (!prepared || !tx.outputResources || !tx.outputDataWitness || state.document !== prepared.document || !state.dirty
      || state.history.undoStack.length !== 0 || state.history.redoStack.length !== 0
      || state.savedProjectName !== null || state.savedProjectDestination !== null
      || !active || active.session?.document !== prepared.document || active.kind !== 'document' || !active.dirty || active.smartObjectEdit || active.saveDestination
      || active.title !== documentTabTitle(prepared.document.name, null)
      || active.memoryBytes !== estimateDocumentSessionBytes(state.captureDocumentSession())
      || !editorDocumentSessionsEqual(active.session, state.captureDocumentSession())
      || tabs.savedDocumentByTabId.has(active.id) || !originalTabsRetained(true) || !resourcesUnchanged()
      || !exactDataWitnessMatches(prepared.document, tx.outputDataWitness)
      || !compositor.documentResourceWitnessMatches(tx.outputResources)) return quarantine();
    const outputSessionWitness = captureExactDataWitness({ ...state.captureDocumentSession(), document: null }, new Set(), witnessBudget);
    if (!outputSessionWitness) return quarantine();
    // The tab capture and all synchronous subscribers have settled before this audit.
    if (tx.token) useEditorStore.getState().releaseDocumentTransition(tx.token);
    tx.token = null;
    const receipt = Object.freeze(Object.create(null)) as AgentAutopilotOutputReceiptV1;
    receipts.set(receipt, Object.freeze({ sourceDocument: input.sourceDocument, sourceTabId: input.sourceTabId, document: prepared.document, tabId: active.id, compositor, outputResources: tx.outputResources, originalResources: Object.freeze([...originalResources]), tabs: Object.freeze(tabs.tabs.map((tab) => Object.freeze({ ...tab, session: tab.session ? { ...tab.session } : null }))), savedDocuments: new Map(tabs.savedDocumentByTabId), isCurrentCompositor: ports.isCurrentCompositor, originalData, originalDataWitness, outputDataWitness: tx.outputDataWitness, outputSessionWitness, exactDataWitnessMatches }));
    return { code: 'prepared', tabId: active.id, document: prepared.document, sourceDocumentId: input.sourceDocument?.id ?? null, receipt, stopped: input.signal.aborted };
  } catch {
    try { return settleRefusal(); } catch { return quarantine(); }
  }
}
