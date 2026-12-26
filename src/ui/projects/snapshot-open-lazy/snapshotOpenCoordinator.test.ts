import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { makeSingleLayerDocument } from '@/test/factories';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { PROJECT_SNAPSHOT_OPEN_COPY } from '@/ui/projects/projectSnapshotOpenCopy';
import { runSnapshotOpenQueue } from './snapshotOpenCoordinator';
import type { SnapshotOpenRow, SnapshotOpenRunPorts, SnapshotPublicationObserver } from './snapshotOpenModel';

const initialEditor = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();
const rows: SnapshotOpenRow[] = ['first', 'second'].map(id => ({ status: 'not-started', target: {
  id, title: id, identity: id, kind: 'snapshot', tileDocumentId: `tile-${id}`,
} }));
let disconnect = () => {};
function ports(open: SnapshotOpenRunPorts['open']): SnapshotOpenRunPorts {
  return { current: () => true, sourcesCurrent: () => true, stopped: () => false,
    publish: vi.fn(), openTab: () => null, open, linked: vi.fn(async () => {}),
    observe: (observer: SnapshotPublicationObserver | null) => {
      disconnect();
      disconnect = () => {};
      if (!observer) return;
      const editor = useEditorStore.subscribe(observer.editor);
      const tabs = useDocumentTabsStore.subscribe(observer.tabs);
      disconnect = () => { editor(); tabs(); };
    } };
}
function publishEmptyTabOpen() {
  const tab = useDocumentTabsStore.getState().tabs[0];
  useDocumentTabsStore.setState({ busy: true, tabs: [{ ...tab }], activeTabId: tab.id });
  const document = makeSingleLayerDocument({}, { name: 'Hydrated' });
  const editor = useEditorStore.getState();
  useEditorStore.setState({ document, documentReplacementEpoch: editor.documentReplacementEpoch + 1 });
  const session = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({ tabs: [{ ...tab, kind: 'document', title: document.name, session }], busy: false });
  useDocumentTabsStore.setState({ tabs: useDocumentTabsStore.getState().tabs.map(item => ({ ...item, origin: { kind: 'opened-file', name: 'photo.jpg' } })) });
  return document;
}
beforeEach(() => {
  useEditorStore.setState({ document: null, documentReplacementEpoch: 0 });
  useDocumentTabsStore.setState({ tabs: [createEmptyDocumentTab('empty')], activeTabId: 'empty',
    busy: false, transitioning: false, automationLease: null, automationIsolation: null });
});
afterEach(() => {
  disconnect();
  useEditorStore.setState(initialEditor, true);
  useDocumentTabsStore.setState(initialTabs, true);
});

describe('selected snapshot exact publication', () => {
  it('attributes empty-tab reuse only after the complete native publication sequence', async () => {
    let publishedId = '';
    useEditorStore.setState({ resourceBridge: null });
    const open = vi.fn<SnapshotOpenRunPorts['open']>().mockImplementation(async () => {
      // The first photo of a visit also starts the renderer.
      useEditorStore.setState({ resourceBridge: {} as never });
      publishedId = publishEmptyTabOpen().id;
      return { opened: true, fidelity: 'editable' };
    });
    const runtime = ports(open);
    const result = await runSnapshotOpenQueue(rows.slice(0, 1), runtime);
    expect(result[0]).toMatchObject({ status: 'opened', documentId: publishedId, tabId: 'empty' });
    expect(runtime.linked).toHaveBeenCalledExactlyOnceWith(rows[0].target, publishedId);
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
  });

  it('rejects changed tab history even when its document identity is unchanged', async () => {
    const open = vi.fn<SnapshotOpenRunPorts['open']>().mockImplementation(async () => {
      publishEmptyTabOpen();
      const tabs = useDocumentTabsStore.getState();
      useDocumentTabsStore.setState({ tabs: tabs.tabs.map(tab => tab.session ? { ...tab, session: { ...tab.session, history: { ...tab.session.history } } } : tab) });
      return { opened: true, fidelity: 'editable' };
    });
    const runtime = ports(open);
    expect((await runSnapshotOpenQueue(rows.slice(0, 1), runtime))[0].status).toBe('unconfirmed');
    expect(runtime.linked).not.toHaveBeenCalled();
  });

  it('treats opened:true without a publication sequence as unconfirmed and stops the queue', async () => {
    const open = vi.fn<SnapshotOpenRunPorts['open']>().mockResolvedValue({ opened: true, fidelity: 'editable' });
    const runtime = ports(open);
    const result = await runSnapshotOpenQueue(rows, runtime);
    expect(result.map(row => row.status)).toEqual(['unconfirmed', 'not-started']);
    expect(open).toHaveBeenCalledTimes(1);
    expect(runtime.linked).not.toHaveBeenCalled();
  });

  it('retains exact completed linkage after Stop and never schedules the next document', async () => {
    let stopped = false;
    const open = vi.fn<SnapshotOpenRunPorts['open']>().mockImplementation(async () => {
      publishEmptyTabOpen();
      stopped = true;
      return { opened: true, fidelity: 'editable' };
    });
    const runtime = { ...ports(open), stopped: () => stopped };
    const result = await runSnapshotOpenQueue(rows, runtime);
    expect(result.map(row => row.status)).toEqual(['opened', 'not-started']);
    expect(open).toHaveBeenCalledTimes(1);
    expect(runtime.linked).toHaveBeenCalledTimes(1);
  });

  it('refuses admission under an existing native tab transition', async () => {
    useDocumentTabsStore.setState({ busy: true });
    const open = vi.fn<SnapshotOpenRunPorts['open']>().mockResolvedValue({ opened: false, reason: 'busy' });
    const runtime = ports(open);
    expect((await runSnapshotOpenQueue(rows, runtime)).map(row => row.status)).toEqual(['refused', 'not-started']);
    expect(open).not.toHaveBeenCalled();
    expect(runtime.linked).not.toHaveBeenCalled();
  });

  it('shows a photo that is already open in its own tab, keeps its link, and goes on to the next photo', async () => {
    const open = vi.fn<SnapshotOpenRunPorts['open']>().mockImplementation(async () => {
      publishEmptyTabOpen();
      return { opened: true, fidelity: 'editable' };
    });
    const show = vi.fn(async () => ({ shown: true as const }));
    const runtime: SnapshotOpenRunPorts = { ...ports(open),
      openTab: target => target.id === 'first' ? { tabId: 'edited', documentId: 'edited-doc', show } : null };
    const result = await runSnapshotOpenQueue(rows, runtime);
    expect(result[0]).toMatchObject({ status: 'opened', tabId: 'edited', documentId: 'edited-doc' });
    expect(result[1].status).toBe('opened');
    expect(show).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledExactlyOnceWith(rows[1].target);
    expect(runtime.linked).toHaveBeenCalledExactlyOnceWith(rows[1].target, expect.any(String));
  });

  it('stops with the reason when an open photo\'s tab cannot be shown', async () => {
    const open = vi.fn<SnapshotOpenRunPorts['open']>();
    const result = await runSnapshotOpenQueue(rows, { ...ports(open),
      openTab: () => ({ tabId: 'edited', documentId: 'edited-doc', show: async () => ({ shown: false, busy: true }) }) });
    expect(result.map(row => [row.status, row.reason])).toEqual([['refused', PROJECT_SNAPSHOT_OPEN_COPY.busy], ['not-started', undefined]]);
    expect(open).not.toHaveBeenCalled();
  });
});
