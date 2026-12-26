import { sameSnapshotOpenTabDocuments } from './snapshotOpenTabIdentity';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';
import { PROJECT_SNAPSHOT_OPEN_COPY as COPY } from '@/ui/projects/projectSnapshotOpenCopy';
import type { SnapshotOpenRow, SnapshotOpenRunPorts, SnapshotPublicationObserver } from './snapshotOpenModel';

/**
 * Observes the native pending-tab → editor-document → captured-tab sequence.
 * Native success and exactly one complete sequence are both required: neither
 * an active-document read nor a changed tab count attributes an asynchronous Open.
 * The existing runAsNewDocumentTab transition also covers empty-tab reuse.
 */
function publicationWitness() {
  const initialEditor = useEditorStore.getState();
  const initialTabs = useDocumentTabsStore.getState();
  const source = initialEditor.document ? new WeakRef(initialEditor.document) : null;
  const epoch = initialEditor.documentReplacementEpoch;
  const sourceTabId = initialTabs.activeTabId;
  const baseline = initialTabs.tabs.map(tab => ({ id: tab.id, kind: tab.kind,
    documentId: tab.session?.document?.id ?? null,
    document: tab.session?.document ? new WeakRef(tab.session.document) : null }));
  const reuse = source === null && baseline.find(tab => tab.id === sourceTabId)?.kind === 'empty';
  let invalid = initialTabs.busy || initialTabs.transitioning || initialTabs.automationLease !== null
    || initialTabs.automationIsolation !== null || sourceTabId === null
    || new Set(baseline.map(tab => tab.id)).size !== baseline.length;
  let pendingTabId: string | null = null;
  let document: WeakRef<Document> | null = null;
  let history = new WeakRef(initialEditor.history);
  let captured = false;
  let observedDocumentChange = false;

  const preserved = (next: DocumentTabsState, except: string | null) => baseline.every((before, index) => {
    const after = next.tabs[index];
    if (!after || after.id !== before.id) return false;
    if (before.id === except) return true;
    // Capturing the live source updates its stale session before opening a tab.
    const expected = before.id === sourceTabId ? source?.deref() ?? null : before.document?.deref() ?? null;
    return (after.session?.document ?? null) === expected && after.kind === before.kind;
  });
  const observer: SnapshotPublicationObserver = {
    editor: (next, previous) => {
      // The first photo of a visit starts the renderer, which is not a change of renderer.
      if (previous.resourceBridge !== null && next.resourceBridge !== previous.resourceBridge) invalid = true;
      if (next.document === previous.document && next.documentReplacementEpoch === previous.documentReplacementEpoch) {
        if (next.history !== previous.history) invalid = true;
        return;
      }
      observedDocumentChange = true;
      const live = useEditorStore.getState();
      if (invalid || document || !pendingTabId || !next.document || next.document === source?.deref()
        || baseline.some(tab => tab.documentId === next.document?.id) || next.document.id === source?.deref()?.id
        || next.documentReplacementEpoch !== epoch + 1 || previous.documentReplacementEpoch !== epoch
        || previous.document !== (source?.deref() ?? null) || live.document !== next.document
        || live.documentReplacementEpoch !== next.documentReplacementEpoch || live.history !== next.history) {
        invalid = true; return;
      }
      document = new WeakRef(next.document);
      history = new WeakRef(next.history);
    },
    tabs: (next, previous) => {
      if (next.automationLease !== null || next.automationIsolation !== null) invalid = true;
      if (next.tabs === previous.tabs && next.activeTabId === previous.activeTabId) return;
      const live = useDocumentTabsStore.getState();
      if (invalid || live.tabs !== next.tabs || live.activeTabId !== next.activeTabId
        || live.busy !== next.busy || live.transitioning !== next.transitioning) { invalid = true; return; }
      if (!pendingTabId) {
        const pending = next.tabs.find(tab => tab.id === next.activeTabId);
        const expectedCount = baseline.length + (reuse ? 0 : 1);
        const pendingShape = pending?.kind === 'empty' && pending.session === null
          && next.busy && next.tabs.length === expectedCount
          && (reuse ? pending.id === sourceTabId : !baseline.some(tab => tab.id === pending.id))
          && preserved(next, reuse ? sourceTabId : null);
        if (pendingShape && pending) { pendingTabId = pending.id; return; }
        if (!reuse && next.activeTabId === sourceTabId && next.tabs.length === baseline.length && preserved(next, null)) return;
        invalid = true; return;
      }
      if (captured && next.activeTabId === pendingTabId && sameSnapshotOpenTabDocuments(next.tabs, previous.tabs)) return;
      const output = next.tabs.find(tab => tab.id === pendingTabId);
      if (captured || next.activeTabId !== pendingTabId || next.tabs.length !== baseline.length + (reuse ? 0 : 1)
        || !preserved(next, reuse ? pendingTabId : null) || !document?.deref()
        || output?.kind !== 'document' || output.session?.document !== document.deref()) {
        invalid = true; return;
      }
      captured = true;
    },
  };
  return {
    observer,
    admitted: () => !invalid,
    sawPublication: () => observedDocumentChange || captured,
    result: () => {
      const tabs = useDocumentTabsStore.getState();
      const output = document?.deref();
      if (invalid || !captured || !pendingTabId || !output || tabs.busy || tabs.transitioning
        || tabs.automationLease !== null || tabs.automationIsolation !== null
        || tabs.activeTabId !== pendingTabId || useEditorStore.getState().document !== output
        || useEditorStore.getState().history !== history.deref()
        || useEditorStore.getState().documentReplacementEpoch !== epoch + 1
        || tabs.tabs.filter(tab => tab.id === pendingTabId && tab.session?.document === output).length !== 1) return null;
      return { tabId: pendingTabId, documentId: output.id };
    },
  };
}

/** Admits the one tab switch the queue asked for, which a null observer would read as someone leaving the project. */
const TAB_SWITCH_OBSERVER: SnapshotPublicationObserver = { editor: () => {}, tabs: () => {} };

export async function runSnapshotOpenQueue(initialRows: readonly SnapshotOpenRow[], ports: SnapshotOpenRunPorts): Promise<readonly SnapshotOpenRow[]> {
  const rows = [...initialRows];
  for (let index = 0; index < rows.length; index += 1) {
    if (!ports.current() || ports.stopped() || !ports.sourcesCurrent()) break;
    const target = rows[index].target;
    const witness = publicationWitness();
    if (!witness.admitted()) {
      rows[index] = { target, status: 'refused', reason: COPY.busy };
      ports.publish(rows); break;
    }
    const openTab = ports.openTab(target);
    ports.observe(openTab ? TAB_SWITCH_OBSERVER : witness.observer);
    rows[index] = { target, status: 'opening' };
    ports.publish(rows);
    try {
      if (!ports.current() || ports.stopped() || !ports.sourcesCurrent()) {
        rows[index] = { target, status: 'not-started' }; break;
      }
      if (openTab) {
        const result = await openTab.show();
        if (!result.shown) {
          rows[index] = { target, status: 'refused', reason: result.busy ? COPY.busy : COPY.refused }; break;
        }
        // Not linked again: the tab's own link says which edits are unsaved.
        rows[index] = { target, status: 'opened', tabId: openTab.tabId, documentId: openTab.documentId };
        continue;
      }
      const result = await ports.open(target);
      const attribution = witness.result();
      if (!result.opened) {
        if (witness.sawPublication()) { rows[index] = { target, status: 'unconfirmed', reason: COPY.unconfirmed }; break; }
        // Nothing was changed by this one, so the photos after it still open.
        rows[index] = { target, status: 'refused', reason: result.reason.slice(0, 1024) };
        continue;
      }
      if (!attribution || !ports.sourcesCurrent()) {
        rows[index] = { target, status: 'unconfirmed', reason: COPY.unconfirmed }; break;
      }
      rows[index] = { target, status: 'opened', ...attribution };
      ports.observe(null);
      // Link only the witnessed document. Departure revokes scheduling, not this
      // already completed opening's exact linkage to an unchanged local head.
      try { await ports.linked(target, attribution.documentId); }
      catch {
        rows[index] = { ...rows[index], status: 'unconfirmed', reason: COPY.linkageUnconfirmed };
        break;
      }
    } catch {
      rows[index] = { target, status: 'unconfirmed', reason: COPY.unconfirmed }; break;
    } finally {
      ports.observe(null);
      ports.publish(rows);
    }
  }
  return rows;
}
