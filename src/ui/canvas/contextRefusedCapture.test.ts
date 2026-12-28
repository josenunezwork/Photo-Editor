/**
 * Runs CanvasView's own `autosaveRecovery`, cut from its source (the component has no headless WebGL harness), with the
 * real recovery store, tab store and context restore. After every autosave, the checkpoint a display loss resumes from
 * must not be older than the stored recovery copy: resuming the older one lets the next autosave overwrite the newer.
 */
import { readFileSync } from 'node:fs';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import ts from 'typescript';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { loadRecoverySession } from '@/lib/platform/sessionRecovery';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

import { restoreContextFromCheckpoint } from './contextRestoreApply';
import { contextAutosaveStillAllowed, contextCheckpointCaptureStillCurrent, contextRestoreStoreBusy } from './contextRestorePlan';
import { writeRecoveryCheckpointTabs } from './recoveryCheckpointWriter';
import { resourceCheckpointSignature } from './snapshot/snapshotEncode';

const TAB = 'photo';
const store = () => useEditorStore.getState();
const layerCount = () => store().document!.layers.length;
const storedLayers = async () => (await loadRecoverySession(TAB) as { document?: { layers: unknown[] } } | null)?.document?.layers.length ?? null;
const refuseForSize = () => Promise.reject(new Error('GPU resource snapshot requires at least 2 bytes; the configured limit is 1 bytes.'));

function mountAutosave() {
  const tabsRef = { current: [] as DocumentTabSession[] };
  const checkpointRef = { current: null as { signature: string } | null };
  const gpu = { capture: () => Promise.resolve({}) as Promise<unknown>, lost: false, strokeActive: false };
  const compositor = {
    isContextLost: () => gpu.lost,
    resources: { pagedResourceSignature: () => '', isLayerResourcePaged: () => false },
    captureResidentResourceSnapshotAsync: () => gpu.capture(),
  };
  const syncTab = () => {
    const session = store().captureDocumentSession()!;
    tabsRef.current = [{ id: TAB, title: 'Photo', kind: 'document', dirty: session.dirty, memoryBytes: 0, session }];
  };
  const haltedRef = { current: false };
  const scope: Record<string, unknown> = {
    compositorRef: { current: compositor }, documentTabsRef: tabsRef, resourceCheckpointRef: checkpointRef,
    renderHaltedRef: haltedRef, contextRestorePendingRef: { current: false }, tabTransitionRef: { current: false }, activeDocumentTabIdRef: { current: TAB },
    useEditorStore, useDocumentTabsStore, contextAutosaveStillAllowed, contextCheckpointCaptureStillCurrent, contextRestoreStoreBusy,
    resourceCheckpointSignature, CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES: 1,
    loadPaging: () => Promise.resolve({ acquireDocumentResourceVisit: () => Promise.resolve(() => {}), hydrateDocumentResources: () => Promise.resolve(), pageOtherDocuments: () => Promise.resolve() }),
    syncLiveDocumentTab: syncTab, hasActiveMaskPropertiesDraft: () => false, hasPendingRasterCommit: () => false,
    sourceDocumentEditIsActive: () => gpu.strokeActive, isAskUserTyping: () => false, yieldToAskInput: () => Promise.resolve(), graphicsCaughtUp: () => Promise.resolve(),
    forgetContextReopenSources: () => {}, pruneContextReopenSources: () => {}, pruneSavedRevertFiles: () => {},
    writeCopies: () => {
      syncTab();
      return writeRecoveryCheckpointTabs(() => tabsRef.current, () => store().captureDocumentSession(), {
        readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(200) }), readMaskPixels: () => null, onLostMasks: () => {},
        masks: { maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0' },
      });
    },
  };
  const source = readFileSync('src/ui/canvas/CanvasView.tsx', 'utf8');
  const head = 'const autosaveRecovery = useCallback(';
  const start = source.indexOf(head) + head.length;
  const body = source.slice(start, source.indexOf('\n  }, [activeDocumentTabIdRef, documentTabsRef, sourceDocumentEditIsActive', start) + 4)
    .replaceAll("import('./hooks/documentTabPaging')", 'loadPaging()');
  const js = ts.transpileModule('const run = ' + body, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const autosave = new Function(...Object.keys(scope), js + '; return run;')(...Object.values(scope)) as () => Promise<{ ok: boolean }>;

  // What CanvasView hands the copies that are written between two autosaves, cut the same way.
  const call = source.indexOf('useRecoveryCopies({') + 'useRecoveryCopies('.length;
  const portsText = source.slice(call, source.indexOf('\n  });', call) + 4);
  const portsScope = { ...scope, canvasInteractionState: {}, pinchRef: {}, lastViewportActivityAtRef: {}, refreshPagedTabBytes: null, showToast: null, deferredRecoveryCleanupRef: {}, runDeferredRecoveryCleanup: null };
  const ports = new Function(...Object.keys(portsScope), ts.transpileModule('const ports = ' + portsText, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + '; return ports;')(...Object.values(portsScope)) as { onWrite?: () => void };
  const copyOnly = () => { ports.onWrite?.(); return (scope.writeCopies as () => Promise<unknown>)(); };

  /** The display is lost and comes back; a refused restore leaves rendering halted, as in CanvasView. */
  const loseDisplay = () => {
    syncTab();
    const outcome = restoreContextFromCheckpoint({
      checkpoint: checkpointRef.current as never, resourceOwner: { pagedResourceSignature: () => '' },
      target: { restoreResourceSnapshot: () => {}, adoptPagedResources: () => {}, clearRestoredResources: () => {} },
      currentSignature: resourceCheckpointSignature(tabsRef.current), currentTabs: tabsRef.current, currentActiveTabId: TAB,
      currentActiveHistory: store().history, currentActiveDocument: store().document, currentSavedSelections: store().savedSelections,
      tabTransitionActive: false, publishActiveSession: (session) => store().restoreDocumentSession(session as never),
      captureActiveSession: () => store().captureDocumentSession() as never, publishTabs: () => {},
    });
    gpu.lost = false;
    haltedRef.current = outcome.kind === 'none';
    return outcome.kind;
  };
  /** Every case starts from a held checkpoint, or its outcome would prove nothing. */
  const firstAutosave = async () => {
    await autosave();
    expect(checkpointRef.current).not.toBeNull();
  };
  return { autosave, copyOnly, firstAutosave, gpu, loseDisplay, syncTab };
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
])('the same holds when %s but a newer copy was stored', async (_name, arrange) => {
  const canvas = mountAutosave();
  await canvas.firstAutosave();
  store().addLayer();
  arrange(canvas.gpu);
  await canvas.autosave();
  expect(await storedLayers()).toBe(2);
  canvas.gpu.strokeActive = false;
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

it('the display lost just after a copy, before the next checkpoint, resumes the session with its Undo', async () => {
  const canvas = mountAutosave();
  store().addLayer();
  await canvas.firstAutosave();
  store().addLayer();
  canvas.syncTab();
  await canvas.copyOnly();
  expect(await storedLayers()).toBe(3);
  expect(canvas.loseDisplay()).toBe('checkpoint');
  expect(layerCount()).toBe(2);
  store().undo();
  expect(layerCount()).toBe(1);
});
