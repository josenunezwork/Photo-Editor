// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { flushRecoveryCheckpoint, registerRecoveryCheckpointWriter } from '@/lib/platform/recoveryCheckpointPort';
import { releaseRecoveryCopy } from '@/lib/platform/recoveryHold';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { isTiledRecoverySession, loadRecoverySession } from '@/lib/platform/sessionRecovery';
import { createBlankDocument, type Document } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { writeRecoveryCheckpointTabs } from '@/ui/canvas/recoveryCheckpointWriter';
import type { CloseDocumentRequest } from '@/ui/dialogs/CloseDocumentDialog';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';

vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(),
  createGimpshopArchive: vi.fn(),
}));

import { createGimpshopArchive } from '@/lib/project/gimpshop';

/**
 * Generated orders of saving, cancelling, editing, closing and another window taking the file, one or two events at
 * every wait of a save or a close. After each order either a file holds the document or a recovery copy does, and a
 * document shown as saved is in the file it is bound to.
 */
type Disk = { bytes: number[] };
type Base = 'first save' | 'save in place' | 'save as' | 'save over itself' | 'cancelled save as' | 'failed save over itself' | 'another document takes F' | 'save without room for 16 bits' | 'close';
type Event = 'empties F' | 'writes F' | 'empties G' | 'edit' | 'eye' | 'close';
interface Step { readonly wait: number; readonly turns: number; readonly event: Event }

const BASES: readonly Base[] = ['first save', 'save in place', 'save as', 'save over itself', 'cancelled save as', 'failed save over itself', 'another document takes F', 'save without room for 16 bits', 'close'];
const EVENTS: readonly Event[] = ['empties F', 'writes F', 'empties G', 'edit', 'eye', 'close'];

const channels = new Set<FakeChannel>();
class FakeChannel {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) { channels.add(this); }
  postMessage(data: unknown) { for (const other of channels) if (other !== this && other.name === this.name) other.onmessage?.({ data }); }
  close() { channels.delete(this); }
}

const macrotask = () => new Promise<void>((done) => { setImmediate(done); });
const named = (name: string) => Object.assign(new Error(name), { name });
const sessionTab = (id: string, session: EditorDocumentSession): DocumentTabSession =>
  ({ ...createEmptyDocumentTab(id), kind: 'document', title: session.document!.name, dirty: session.dirty, session });
const dialog = (showSaveFilePicker: () => Promise<FileSystemFileHandle>) => { Object.assign(window, { showSaveFilePicker }); };
const tabOpen = () => useDocumentTabsStore.getState().tabs.some((tab) => tab.id === 'source');

function reset() {
  channels.clear();
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  releaseRecoveryCopy('source', 'file-lost');
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false, automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map() });
  useEditorStore.setState({ savedSelections: {} });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
}

let waits = 0;
let reached = 0;
let copiedOrders = 0;
let eyes = 0;

/** Runs one order and answers what is wrong with where it ended, or null. */
async function run(base: Base, steps: readonly Step[]): Promise<string | null> {
  reset();
  const F: Disk = { bytes: [] };
  const G: Disk = { bytes: [] };
  // A document's version is its name and whether its layer is shown, and the byte a save writes. Every document here has
  // 16 bits per channel; 128 marks a file that holds only 8 of them.
  const versionOf = (document: { name: string; layers: readonly { visible: boolean }[] }) => Number(document.name) * 2 + (document.layers[0]!.visible ? 1 : 0);
  let version = 3;
  let wait = -1;
  let running: Promise<unknown>[] = [];
  const at = async () => {
    if (wait < 0) return;
    const here = wait++;
    for (const step of steps) if (step.wait === here) {
      reached += 1;
      const turns = (left: number): Promise<unknown> => left === 0 ? Promise.resolve().then(() => act(step.event)) : Promise.resolve().then(() => turns(left - 1));
      running.push(turns(step.turns));
    }
    await macrotask();
  };
  let failWrite = false;
  let noRoom = false;
  const handleOn = (disk: Disk, name: string, quiet = false) => ({ kind: 'file', name, disk,
    isSameEntry: async (other: unknown) => { if (!quiet) await at(); return (other as { disk: Disk }).disk === disk; },
    queryPermission: async () => 'granted',
    getFile: async () => { await at(); return new File([new Uint8Array(disk.bytes)], name, { lastModified: 1 }); },
    createWritable: async () => {
      await at();
      let pending: number[] = [];
      return { write: async (bytes: ArrayBuffer) => { await at(); if (failWrite) throw new Error('disk full'); pending = [...new Uint8Array(bytes)]; },
        close: async () => { await at(); disk.bytes = pending; await at(); }, abort: async () => {} };
    },
  }) as unknown as FileSystemFileHandle;
  vi.mocked(createGimpshopArchive).mockImplementation(async ({ document, onDeepRasterSkipped }) => {
    await at();
    if (noRoom) onDeepRasterSkipped?.(['source']);
    return new Uint8Array([versionOf(document) + (noRoom ? 128 : 0)]);
  });

  useEditorStore.getState().setDocument({ ...createBlankDocument(4, 4, '1'), bitDepth: 16 }, { dirty: true });
  const own = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().setDocument(createBlankDocument(4, 4, '50'), { dirty: false });
  const other = sessionTab('other', useEditorStore.getState().captureDocumentSession());
  useEditorStore.getState().restoreDocumentSession(own);
  useDocumentTabsStore.getState().publish([sessionTab('source', own), other], 'source');
  const ref = <T,>(current: T) => ({ current });
  const compositor = { invalidate: vi.fn(), getSourceRevision: () => 0, invalidateLayerCache: vi.fn(), readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn(),
    resources: { residentLayerResourceIds: () => [], documentResourceIds: (docId: string) => [docId], rememberDocumentResourceIds: vi.fn(), pageLayerResource: async () => true,
      hydrateLayerResource: async () => { await at(); }, isLayerResourcePaged: () => false } };
  const ports = {
    activeDocumentTabIdRef: { get current() { return useDocumentTabsStore.getState().activeTabId ?? 'source'; }, set current(id: string) { useDocumentTabsStore.getState().publish(useDocumentTabsStore.getState().tabs, id); } },
    documentTabsRef: { get current() { return useDocumentTabsStore.getState().tabs; }, set current(tabs) { useDocumentTabsStore.getState().publish(tabs, useDocumentTabsStore.getState().activeTabId); } },
    compositorRef: ref(compositor), captureRecentAssetRef: ref(vi.fn()), latestRecentCaptureTokensRef: ref(new Map()), activeRecentCaptureTokensRef: ref(new Set()),
    recentCapturePredecessorsRef: ref(new WeakMap()), recentCaptureStatesRef: ref(new Map()), deferHeavyWorkRef: ref(new Set()),
    documentFileHandlesRef: ref(new Map<string, FileSystemFileHandle>()), documentFileHandleDocumentsRef: ref(new Map()),
    saveInFlightRef: ref(new Set()), dirtyRef: ref(false), tabOperationBusyRef: ref(false), tabTransitionRef: ref(false),
    activeSpatialContentAwareFillLeaseRef: ref(null), activeSpatialDocumentIsolationRef: ref(null), closeLoadedProjectLayers: vi.fn(),
    cloneRef: ref(null), inlineTextEditRef: ref(null), interactionRef: ref(null), liquifyRef: ref(null), moveRef: ref(null), strokeRef: ref(null),
    fileInputRef: ref(null), filePickerModeRef: ref('open'), sourceDocumentDraftIsActive: () => false,
    normalizeProjectFileName: (name: string) => name, sourceDocumentEditIsActive: () => false, showToast: vi.fn(),
    // Closing in silence is the danger; a question is answered with Cancel.
    setCloseDocumentRequest: (request: CloseDocumentRequest | null) => { request?.resolve('cancel'); },
  } as unknown as DocumentLifecyclePorts;
  const unregister = registerRecoveryCheckpointWriter(async () => {
    if (ports.tabTransitionRef.current) return { ok: false, saved: 0, failed: ['busy'] };
    if (tabOpen()) result.current.syncLiveDocumentTab(ports.activeDocumentTabIdRef.current);
    return writeRecoveryCheckpointTabs(() => useDocumentTabsStore.getState().tabs,
      (id) => useDocumentTabsStore.getState().tabs.find((tab) => tab.id === id)?.session ?? null,
      { readLayerPixels: () => ({ width: 4, height: 4, data: new Uint8Array(64) }), readLayerDeepPixels: async () => ({ width: 8, height: 4, data: new Uint8Array(128) }),
        readMaskPixels: () => null, masks: { readMaskPixelsSrgb: () => null } as never, onLostMasks: () => {} } as never);
  });
  const { result, unmount } = renderHook(() => useDocumentLifecycle(ports));
  const secondWindow = new FakeChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.replacedFiles));
  const autosave = () => flushRecoveryCheckpoint();
  const inFile = () => [F, G].some((disk) => disk.bytes[0] === version);
  let heldWhenClosed = false;
  const stopWatching = useDocumentTabsStore.subscribe((state, previous) => {
    if (previous.tabs.some((tab) => tab.id === 'source') && !state.tabs.some((tab) => tab.id === 'source')) heldWhenClosed = inFile();
  });

  function act(event: Event): unknown {
    if (event === 'empties F' || event === 'writes F') {
      F.bytes = [];
      secondWindow.postMessage(handleOn(F, 'f.gimpshop'));
      if (event === 'writes F') { F.bytes = [99]; secondWindow.postMessage(handleOn(F, 'f.gimpshop')); }
      return undefined;
    }
    if (event === 'empties G') { G.bytes = []; secondWindow.postMessage(handleOn(G, 'g.gimpshop')); return undefined; }
    if (event === 'close') return result.current.closeDocumentTab('source');
    if (!tabOpen() || ports.tabOperationBusyRef.current || ports.activeDocumentTabIdRef.current !== 'source') return undefined;
    const document = useEditorStore.getState().document;
    if (!document) return undefined;
    // Both are refused while a save holds the document.
    try {
      if (event === 'eye') useEditorStore.getState().setLayerVisibility(document.layers[0]!.id, !document.layers[0]!.visible, false);
      else useEditorStore.getState().commitDocumentChange('Edit', document, { ...document, name: String(Number(document.name) + 1) });
    } catch { return undefined; }
    const now = useEditorStore.getState().document!;
    if (now === document) return undefined;
    version = versionOf(now);
    if (event === 'eye' && wait >= 0) eyes += 1;
    return autosave();
  }

  try {
    const pick = (disk: Disk, name: string) => { dialog(async () => {
      await at(); disk.bytes = []; await at(); return handleOn(disk, name); }); };
    pick(F, 'f.gimpshop');
    await autosave();
    if (base !== 'first save') {
      await result.current.saveProject();
      if (base === 'save in place' || base === 'save without room for 16 bits') act('edit');
      await autosave();
      if (base === 'close') await vi.waitFor(async () => expect(await loadRecoverySession('source')).toBeNull());
    }
    if (base === 'another document takes F') {
      result.current.syncLiveDocumentTab('source');
      useEditorStore.getState().setDocument(createBlankDocument(4, 4, '50'), { dirty: true });
      useDocumentTabsStore.getState().publish([useDocumentTabsStore.getState().tabs[0]!, sessionTab('other', useEditorStore.getState().captureDocumentSession())], 'other');
    }
    wait = 0;
    if (base === 'save as') pick(G, 'g.gimpshop');
    if (base === 'cancelled save as') dialog(async () => { await at(); await at(); throw named('AbortError'); });
    noRoom = base === 'save without room for 16 bits';
    failWrite = base === 'failed save over itself';
    const requested = base === 'first save' || base === 'save in place' || base === 'save without room for 16 bits' ? undefined : 'copy.gimpshop';
    if (base === 'close') {
      running.push(Promise.resolve(at()));
      await result.current.closeDocumentTab('source');
      if (tabOpen()) await result.current.closeDocumentTab('source');
      await at();
      await at();
    }
    else await result.current.saveProject(requested);
    while (running.length > 0) { const waiting = running; running = []; await Promise.allSettled(waiting); }
    waits = wait;
    wait = -1;
    // Work that waits for a finished tab change polls, and copies are written behind the scenes.
    await new Promise((done) => { setTimeout(done, 15); });
    const copy = await loadRecoverySession('source');
    const copied = copy !== null && isTiledRecoverySession(copy) && versionOf(copy.document as Document) === version && copy.layerResources[0]?.deepSource !== undefined;
    const open = tabOpen();
    if (copied) copiedOrders += 1;
    const held = open ? inFile() : heldWhenClosed;
    if (!held && !copied) return `neither a file nor a copy holds version ${version} (${open ? 'open' : 'closed'})`;
    const shownUnsaved = ports.activeDocumentTabIdRef.current === 'source' ? useEditorStore.getState().dirty
      : useDocumentTabsStore.getState().tabs.find((tab) => tab.id === 'source')?.dirty;
    if (open && !shownUnsaved) {
      const bound = ports.documentFileHandlesRef.current.get('source') as unknown as { disk: Disk } | undefined;
      if (bound?.disk.bytes[0] !== version) return `shown saved, but its file holds ${JSON.stringify(bound?.disk.bytes)}`;
    }
    return null;
  } finally { stopWatching(); unmount(); unregister(); }
}

const orders = (base: Base, waitCount: number): (readonly Step[])[] => {
  const single: Step[] = [];
  for (let wait = 0; wait < waitCount; wait += 1) for (const turns of [0, 3]) for (const event of EVENTS) single.push({ wait, turns, event });
  // Pairs are too many to run all of, so a fixed sequence picks the same ones every time.
  let seed = 7 + BASES.indexOf(base);
  const next = (limit: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * limit); };
  const pairs = Array.from({ length: 60 }, () => [single[next(single.length)]!, { ...single[next(single.length)]!, turns: next(12) }]);
  return [...single.map((step) => [step]), ...pairs];
};

describe('every order of saves, closes and other windows leaves the work in a file or a recovery copy', () => {
  beforeEach(() => {
    reached = 0; copiedOrders = 0; eyes = 0;
    // The editor polls every 50 ms for a finished tab change; hundreds of orders need not wait that long.
    const realTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => realTimeout(run, ms === 50 ? 1 : ms)) as typeof setTimeout);
  });
  afterEach(() => { vi.restoreAllMocks(); reset(); delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; vi.unstubAllGlobals(); });

  it.each(BASES)('%s', async (base) => {
    const wrong: string[] = [];
    expect(await run(base, [])).toBeNull();
    // The save's own waits; each gets every event.
    const waitCount = waits;
    expect(waitCount).toBeGreaterThan(2);
    for (const steps of orders(base, waitCount)) {
      const problem = await run(base, steps);
      if (problem) wrong.push(`${steps.map((step) => `${step.event} at wait ${step.wait}+${step.turns}`).join(', ')}: ${problem}`);
    }
    // The orders really interfere, and some of them really depend on the copy.
    expect(reached).toBeGreaterThan(20);
    expect(copiedOrders).toBeGreaterThan(5);
    if (base === 'first save' || base === 'save as' || base === 'cancelled save as') expect(eyes).toBeGreaterThan(5);
    expect(wrong).toEqual([]);
  }, 120_000);
});
