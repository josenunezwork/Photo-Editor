import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { DocumentTabSession } from '@/lib/document/documentTabs';

import { restoreContextFromCheckpoint } from './contextRestoreApply';
import * as plan from './contextRestorePlan';
import { resourceCheckpointSignature } from './snapshot/snapshotEncode';

// Review round 2 regressions: autosave re-checks the context behind every
// await, a photo that is still only a preview is never checkpointed or
// restored, and a queued raster commit counts as an edit in flight.

const canvasSource = () => readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
const autosaveBody = () => {
  const source = canvasSource();
  const start = source.indexOf('const autosaveRecovery = useCallback(async (): Promise<RecoveryCheckpointResult> => {');
  const end = source.indexOf('useEffect(() => registerRecoveryCheckpointWriter(autosaveRecovery)', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
};
const between = (body: string, from: string, to: string) => {
  const a = body.indexOf(from);
  const b = body.indexOf(to, a + from.length);
  expect(a).toBeGreaterThan(-1);
  expect(b).toBeGreaterThan(a);
  return body.slice(a + from.length, b);
};

describe('finding 1: autosave re-checks the context behind every await', () => {
  const allowed = { compositorLive: true, halted: false, tabTransitionActive: false, isolationActive: false, storeBusy: false, signatureAtStart: 's', signatureNow: 's' };

  it('refuses a halted, restoring, busy, moved or replaced context', () => {
    expect(plan.contextAutosaveStillAllowed(allowed)).toBe(true);
    expect(plan.contextAutosaveStillAllowed({ ...allowed, signatureAtStart: null, signatureNow: '' })).toBe(true);
    for (const flag of ['halted', 'tabTransitionActive', 'isolationActive', 'storeBusy'] as const) {
      expect(plan.contextAutosaveStillAllowed({ ...allowed, [flag]: true })).toBe(false);
    }
    expect(plan.contextAutosaveStillAllowed({ ...allowed, compositorLive: false })).toBe(false);
    expect(plan.contextAutosaveStillAllowed({ ...allowed, signatureNow: 't' })).toBe(false);
  });

  it('guards after the hydrate, after the typing wait, and before the recovery write', () => {
    const body = autosaveBody();
    expect(between(body, 'await paging.hydrateDocumentResources(compositor, active);', 'syncLiveDocumentTab(')).toContain('if (!captureStillAllowed()) return refused();');
    expect(between(body, 'await yieldToAskInput(undefined, { background: true });', 'captureResidentResourceSnapshotAsync')).toContain('if (!captureStillAllowed()) return refused();');
    expect(between(body, 'finally { releaseCheckpointVisit(); }', 'writeRecoveryCheckpointTabs(')).toContain('if (!captureStillAllowed()) return refused();');
    expect(body).toContain('halted: renderHaltedRef.current || contextRestorePendingRef.current,');
    expect(body).toContain('ok: result.ok && !tabTransitionRef.current && !renderHaltedRef.current && !contextRestorePendingRef.current');
  });
});

describe('finding 2: a photo that is still only a preview is never checkpointed or restored', () => {
  let pendingId = null as string | null;
  const reset = () => {
    if (pendingId) forgetFullResolutionUpgrade(pendingId);
    pendingId = null;
    useEditorStore.setState({ savedSelections: {}, effectDraft: null, opacityDraft: null, resourceBridge: null });
    useDocumentTabsStore.setState({
      tabs: [], activeTabId: null, busy: false, transitioning: false, automationLease: null, automationIsolation: null,
      savedDocumentByTabId: new Map(),
    });
  };
  beforeEach(reset);
  afterEach(reset);

  function openTab(id: string) {
    const layer = createRasterLayer({ id: `${id}-layer`, name: 'Layer 1', width: 2, height: 1 });
    const doc = createDocument({ name: id, width: 2, height: 1, layers: [layer], activeLayerId: layer.id });
    useEditorStore.getState().setDocument(doc);
    const session = useEditorStore.getState().captureDocumentSession();
    const tab: DocumentTabSession = { id, title: id, kind: 'document', dirty: false, memoryBytes: 0, session };
    useDocumentTabsStore.getState().publish([tab], id);
    return { tab, doc, layerId: layer.id };
  }

  const busy = () => plan.contextRestoreStoreBusy(useEditorStore.getState(), useDocumentTabsStore.getState());

  it('counts a pending full-resolution upgrade of the active photo as busy', () => {
    const { doc } = openTab('tab-1');
    expect(busy()).toBe(false);
    pendingId = doc.id;
    registerPendingFullResolutionUpgrade(doc.id, new Promise<void>(() => {}));
    expect(busy()).toBe(true);
  });

  it('counts a failed full-resolution upgrade as busy', async () => {
    const { doc } = openTab('tab-1');
    pendingId = doc.id;
    const failed = Promise.reject(new Error('decode failed'));
    registerPendingFullResolutionUpgrade(doc.id, failed);
    await failed.catch(() => {});
    await Promise.resolve();
    expect(busy()).toBe(true);
  });

  it('counts a pending upgrade in an inactive tab as busy', () => {
    const { tab: first, doc } = openTab('tab-1');
    const { tab: second } = openTab('tab-2');
    useDocumentTabsStore.getState().publish([first, second], 'tab-2');
    pendingId = doc.id;
    registerPendingFullResolutionUpgrade(doc.id, new Promise<void>(() => {}));
    expect(busy()).toBe(true);
  });

  it('refuses the exact restore of a preview before touching the context', () => {
    const { tab, doc, layerId } = openTab('tab-1');
    pendingId = doc.id;
    registerPendingFullResolutionUpgrade(doc.id, new Promise<void>(() => {}));
    const installed = new Map<string, Uint8Array>();
    const signature = resourceCheckpointSignature([tab]);
    const outcome = restoreContextFromCheckpoint({
      checkpoint: { signature, pagedSignature: '[false]', tabs: [tab], activeTabId: 'tab-1', snapshot: { [layerId]: new Uint8Array(4) }, savedSelections: useEditorStore.getState().savedSelections },
      resourceOwner: { pagedResourceSignature: () => '[false]' },
      target: {
        restoreResourceSnapshot: (snapshot: Record<string, Uint8Array>) => { for (const [id, px] of Object.entries(snapshot)) installed.set(id, px); },
        adoptPagedResources: () => {},
        clearRestoredResources: () => installed.clear(),
      },
      currentSignature: signature,
      currentTabs: [tab],
      currentActiveTabId: 'tab-1',
      currentActiveHistory: useEditorStore.getState().history,
      currentActiveDocument: useEditorStore.getState().document,
      currentSavedSelections: useEditorStore.getState().savedSelections,
      tabTransitionActive: false,
      storeBusy: busy(),
      publishActiveSession: (session) => useEditorStore.getState().restoreDocumentSession(session),
      captureActiveSession: () => useEditorStore.getState().captureDocumentSession(),
      publishTabs: (tabs, activeTabId) => useDocumentTabsStore.getState().publish(tabs, activeTabId),
    });
    expect(outcome).toEqual({ kind: 'none', reason: 'store-busy' });
    expect(installed.size).toBe(0);
  });
});

describe('finding 3: a queued raster commit is an edit in flight', () => {
  it('holds the capture and the checkpoint defer while a raster commit is pending', () => {
    const body = autosaveBody();
    expect(body).toContain('sourceEditActive: sourceDocumentEditIsActive() || hasPendingRasterCommit(),');
    const source = canvasSource();
    const defer = between(source, 'const deferMs = contextCheckpointDeferMs({', '});');
    expect(defer).toContain('|| hasPendingRasterCommit()');
  });
});
