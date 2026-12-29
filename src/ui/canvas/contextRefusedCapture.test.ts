/**
 * Runs CanvasView's own `autosaveRecovery`, cut from its source (the component has no headless WebGL harness), with the
 * real copy writer, recovery store, tab store and context restore. After every autosave, the checkpoint a display loss resumes from
 * must not be older than the stored recovery copy: resuming the older one lets the next autosave overwrite the newer.
 */
import { readFileSync } from 'node:fs';

import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { isTiledRecoverySession, loadRecoverySession, loadTiledRecoveryPixels, loadTiledRecoverySnapshot } from '@/lib/platform/sessionRecovery';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

import { restoreContextFromCheckpoint } from './contextRestoreApply';
import { contextAutosaveStillAllowed, contextCheckpointCaptureStillCurrent, contextRestoreStoreBusy } from './contextRestorePlan';
import { useRecoveryCopies } from './hooks/useRecoveryCopies';
import { createLostCardSessionHolder } from './lostCardSession';
import { resourceCheckpointSignature } from './snapshot/snapshotEncode';

vi.mock('./hooks/documentTabPaging', () => ({ acquireDocumentResourceVisit: async () => () => {}, hydrateDocumentResources: async () => {} }));
vi.mock('./snapshot/recoveryPicture', () => ({ takeRecoveryPicture: async () => null }));

const TAB = 'photo';
const store = () => useEditorStore.getState();
const layerCount = () => store().document!.layers.length;
const storedLayers = async () => (await loadRecoverySession(TAB) as { document?: { layers: unknown[] } } | null)?.document?.layers.length ?? null;
const refuseForSize = () => Promise.reject(new Error('GPU resource snapshot requires at least 2 bytes; the configured limit is 1 bytes.'));

function mountAutosave() {
  const tabsRef = { current: [] as DocumentTabSession[] };
  const dropped = { tell: () => {} };
  const checkpointRef = createLostCardSessionHolder(), { beforeLanding } = checkpointRef;
  checkpointRef.beforeLanding = (document) => { beforeLanding(document); if (!checkpointRef.current) dropped.tell(); };
  const gpu = { capture: (_onRewrite: () => void) => Promise.resolve({}) as Promise<unknown>, lost: false, strokeActive: false };
  const paint = { shade: 200, state: '1:2x2:0:1' };
  const newCompositor = () => ({
    readLayerPixelsSrgbAsync: async () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(paint.shade) }), readMaskPixelsSrgbAsync: async () => null,
    getLayerPixelRevisionToken: () => paint.state, getMaskPixelRevisionToken: () => null, getLayerDirtyRectSince: () => null,
    maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0',
    isContextLost: () => gpu.lost,
    resources: { pagedResourceSignature: () => '', isLayerResourcePaged: () => false },
    captureResidentResourceSnapshotAsync: (_bytes: number, _signal: AbortSignal, onRewrite: () => void) => gpu.capture(onRewrite),
  });
  const syncTab = () => {
    const session = store().captureDocumentSession()!;
    tabsRef.current = [{ id: TAB, title: 'Photo', kind: 'document', dirty: session.dirty, memoryBytes: 0, session }];
  };
  const haltedRef = { current: false };
  const scope = {
    compositorRef: { current: newCompositor() }, documentTabsRef: tabsRef, resourceCheckpointRef: checkpointRef,
    renderHaltedRef: haltedRef, contextRestorePendingRef: { current: false }, tabTransitionRef: { current: false }, activeDocumentTabIdRef: { current: TAB },
    useEditorStore, useDocumentTabsStore, contextAutosaveStillAllowed, contextCheckpointCaptureStillCurrent, contextRestoreStoreBusy,
    resourceCheckpointSignature, CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES: 1,
    loadPaging: () => Promise.resolve({ copyPhotosLeftLoaded: () => Promise.resolve(), acquireDocumentResourceVisit: () => Promise.resolve(() => {}), hydrateDocumentResources: () => Promise.resolve(), pageOtherDocuments: () => Promise.resolve() }),
    syncLiveDocumentTab: syncTab, hasActiveMaskPropertiesDraft: () => false, hasPendingRasterCommit: () => false,
    sourceDocumentEditIsActive: () => gpu.strokeActive, isAskUserTyping: () => false, yieldToAskInput: () => Promise.resolve(), graphicsCaughtUp: () => Promise.resolve(),
    forgetContextReopenSources: () => {}, pruneContextReopenSources: () => {}, pruneSavedRevertFiles: () => {},
  };
  const source = readFileSync('src/ui/canvas/CanvasView.tsx', 'utf8');
  // What CanvasView hands the copy writer, cut the same way.
  const call = source.indexOf('useRecoveryCopies({') + 'useRecoveryCopies('.length;
  const portsText = source.slice(call, source.indexOf('\n  });', call) + 4);
  const portsScope = { ...scope, canvasInteractionState: { panRef: { current: null } }, pinchRef: { current: null }, lastViewportActivityAtRef: { current: 0 }, refreshPagedTabBytes: async () => {}, showToast: () => {}, deferredRecoveryCleanupRef: { current: { drainTabs: () => {} } }, runDeferredRecoveryCleanup: null };
  const ports = new Function(...Object.keys(portsScope), ts.transpileModule('const ports = ' + portsText, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + '; return ports;')(...Object.values(portsScope)) as Parameters<typeof useRecoveryCopies>[0];
  let copyOnly = null as unknown as ReturnType<typeof useRecoveryCopies>['writeCopies'];
  renderToStaticMarkup(createElement(() => { copyOnly = useRecoveryCopies(ports).writeCopies; return null; }));
  const head = 'const autosaveRecovery = useCallback(';
  const start = source.indexOf(head) + head.length;
  const body = source.slice(start, source.indexOf('\n  }, [activeDocumentTabIdRef, documentTabsRef, sourceDocumentEditIsActive', start) + 4)
    .replaceAll("import('./hooks/documentTabPaging')", 'loadPaging()');
  const js = ts.transpileModule('const run = ' + body, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const autosave = new Function(...Object.keys(scope), 'writeCopies', js + '; return run;')(...Object.values(scope), copyOnly) as () => Promise<{ ok: boolean }>;

  /** The display is lost and comes back; a refused restore leaves rendering halted, as in CanvasView. */
  const loseDisplay = () => {
    syncTab();
    const outcome = restoreContextFromCheckpoint({
      checkpoint: checkpointRef.current as never, resourceOwner: { pagedResourceSignature: () => '' },
      target: { restoreResourceSnapshot: () => {}, adoptPagedResources: () => {}, clearRestoredResources: () => {} },
      currentSignature: resourceCheckpointSignature(tabsRef.current), currentTabs: tabsRef.current, currentActiveTabId: TAB,
      currentActiveHistory: store().history, currentActiveDocument: store().document, currentSavedSelections: store().savedSelections,
      tabTransitionActive: false, publishActiveSession: (session) => store().restoreDocumentSession(session as never),
      captureActiveSession: () => store().captureDocumentSession() as never, publishTabs: (tabs) => { tabsRef.current = tabs as never; },
    });
    scope.compositorRef.current = newCompositor();
    gpu.lost = false;
    haltedRef.current = outcome.kind === 'none';
    return outcome.kind;
  };
  /** Every case starts from a held checkpoint, or its outcome would prove nothing. */
  const firstAutosave = async () => {
    await autosave();
    expect(checkpointRef.current).not.toBeNull();
  };
  return { autosave, checkpoint: () => checkpointRef.current, copyOnly, dropped, firstAutosave, gpu, loseDisplay, paint, syncTab, tab: () => tabsRef.current[0]! };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  const layer = createRasterLayer({ id: 'photo-layer', name: 'Photo', width: 2, height: 2 });
  store().setDocument(createDocument({ name: 'Photo', width: 2, height: 2, layers: [layer], activeLayerId: layer.id }));
});
afterEach(() => vi.unstubAllGlobals());

it('a photo that outgrew the checkpoint is not swapped for an old one, and its newer recovery copy survives', async () => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  canvas.gpu.capture = refuseForSize;
  for (let edit = 0; edit < 5; edit += 1) {
    store().addLayer();
    expect((await canvas.autosave()).ok).toBe(true);
  }
  expect(await storedLayers()).toBe(6);

  expect(canvas.loseDisplay()).toBe('none');
  expect(layerCount()).toBe(6);
  await canvas.autosave();
  expect(await storedLayers()).toBe(6);
});

it.each([
  ['the capture finished after a stroke began', (gpu: ReturnType<typeof mountAutosave>['gpu']) => { gpu.capture = () => { gpu.strokeActive = true; return Promise.resolve({}); }; }],
  ['a stroke kept the capture from starting', (gpu: ReturnType<typeof mountAutosave>['gpu']) => { gpu.strokeActive = true; }],
])('when %s, nothing newer is stored and the checkpoint stays; once a newer copy is, it goes', async (_name, arrange) => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  store().addLayer();
  arrange(canvas.gpu);
  await canvas.autosave();
  expect(await storedLayers()).toBeNull();
  expect(canvas.checkpoint()).not.toBeNull();
  canvas.gpu.strokeActive = false;
  await canvas.copyOnly();
  expect(await storedLayers()).toBe(2);
  expect(canvas.loseDisplay()).toBe('none');
  expect(layerCount()).toBe(2);
});

it.each([
  ['an edit interrupts the capture', (canvas: ReturnType<typeof mountAutosave>) => { store().addLayer(); canvas.syncTab(); }],
  ['the display is lost during the capture', (canvas: ReturnType<typeof mountAutosave>) => { canvas.gpu.lost = true; }],
])('the last checkpoint still brings the photo back when %s, because nothing newer was stored', async (_name, interrupt) => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  store().addLayer();
  canvas.gpu.capture = () => { interrupt(canvas); return Promise.reject(new Error('Resource map changed during async checkpoint capture.')); };
  await canvas.autosave();
  expect(await storedLayers()).toBeNull();
  expect(canvas.loseDisplay()).toBe('checkpoint');
  expect(layerCount()).toBe(1);
});

it.each([
  ['', (canvas: ReturnType<typeof mountAutosave>) => { canvas.syncTab(); }],
  [' of an edit the tab list has not heard of yet', () => {}],
])('the display lost just after a copy%s: no older session is resumed over it, and the copy survives', async (_name, hear) => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  store().addLayer();
  hear(canvas);
  await canvas.copyOnly();
  expect(await storedLayers()).toBe(2);
  expect(canvas.loseDisplay()).toBe('none');
  expect(layerCount()).toBe(2);
  await canvas.copyOnly();
  expect(await storedLayers()).toBe(2);
});

it('a copy of just what the checkpoint holds leaves it to resume from, with its Undo, and the older session is unsaved', async () => {
  const canvas = mountAutosave();
  store().addLayer();
  await canvas.firstAutosave();
  await canvas.copyOnly();
  store().addLayer();
  expect(canvas.loseDisplay()).toBe('checkpoint');
  expect(layerCount()).toBe(2);
  await canvas.copyOnly();
  expect(await storedLayers()).toBe(2);
  store().undo();
  expect(layerCount()).toBe(1);
});

it('a session that came back older than a save counts as unsaved, though it was saved at the checkpoint', async () => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  expect(store().dirty).toBe(false);
  store().addLayer();
  store().markDocumentSaved();
  expect(canvas.loseDisplay()).toBe('checkpoint');
  expect([layerCount(), store().dirty, canvas.tab().dirty]).toEqual([1, true, true]);
});

it('a new renderer that counts to the same pixel state as the lost one does not pass for it', async () => {
  const canvas = mountAutosave();
  store().addLayer();
  await canvas.firstAutosave();
  expect(canvas.loseDisplay()).toBe('exact');
  canvas.paint.shade = 90;
  store().addLayer();
  await canvas.copyOnly();
  const session = await loadRecoverySession(TAB);
  if (!session || !isTiledRecoverySession(session)) throw new Error('No copy.');
  const source = session.layerResources.find(({ layerId }) => layerId === 'photo-layer')!.source!;
  expect((await loadTiledRecoveryPixels((await loadTiledRecoverySnapshot(session))!, source))!.data[0]).toBe(90);
});

it('the display lost while a copy lands: the older session does not come back under it', async () => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  store().addLayer();
  const read = new Promise<void>((resolve) => { canvas.dropped.tell = resolve; });
  let stored = false;
  const copy = canvas.copyOnly().then(() => { stored = true; });
  await read;
  expect(stored).toBe(false);
  expect(canvas.loseDisplay()).toBe('none');
  await copy;
  expect(await storedLayers()).toBe(2);
});

const room = (free: number, asked = () => {}) => vi.stubGlobal('navigator', { storage: { estimate: async () => { asked(); return { usage: 1e9, quota: 1e9 + free }; } } });

it('a copy that finds no room leaves the older session to resume from, also when the display is lost before the refusal', async () => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  store().addLayer();
  room(0);
  await canvas.copyOnly();
  expect(await storedLayers()).toBeNull();
  expect(canvas.checkpoint()).not.toBeNull();
  let resumed = '';
  room(0, () => { resumed ||= canvas.loseDisplay(); });
  await canvas.copyOnly();
  expect([resumed, layerCount(), await storedLayers()]).toEqual(['checkpoint', 1, null]);
});

/** The browser refuses the last write, of the record, though there seemed to be room. */
const refuseRecord = (refused = () => {}) => {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...given: Parameters<typeof put>) {
    if (this.name !== 'documents') return put.apply(this, given);
    refused();
    throw new DOMException('No room.', 'QuotaExceededError');
  });
};

it('a copy refused at its very end puts the older session back, unless a new checkpoint has begun to rewrite it', async () => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  store().addLayer();
  const first = refuseRecord(() => { expect(canvas.checkpoint()).toBeNull(); });
  await canvas.copyOnly();
  expect(first).toHaveBeenCalled();
  first.mockRestore();
  expect(await storedLayers()).toBeNull();
  expect(canvas.checkpoint()).not.toBeNull();

  canvas.gpu.capture = (onRewrite) => { onRewrite(); store().addLayer(); canvas.syncTab(); return Promise.reject(new Error('Resource map changed during async checkpoint capture.')); };
  let autosave = null as Promise<unknown> | null;
  const second = refuseRecord(() => { autosave ??= canvas.autosave(); });
  await canvas.copyOnly();
  await autosave;
  second.mockRestore();
  expect(canvas.checkpoint()).toBeNull();
});

it('a copy that was read before the older session came back does not land over what is done since', async () => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  store().addLayer();
  let resumed = '';
  room(1e9, () => { resumed ||= canvas.loseDisplay(); });
  await canvas.copyOnly();
  expect([resumed, layerCount(), store().dirty, await storedLayers()]).toEqual(['checkpoint', 1, true, null]);
  await canvas.copyOnly();
  expect(await storedLayers()).toBe(1);
});
