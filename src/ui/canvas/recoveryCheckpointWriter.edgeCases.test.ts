import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSession } from '@/lib/document/documentTabs';
import {
  autosaveProtectionForTab,
  resetAutosaveProtection,
} from '@/lib/platform/autosaveStatus';
import { holdRecoveryCopy, releaseRecoveryCopy } from '@/lib/platform/recoveryHold';
import { loadRecoverySession } from '@/lib/platform/sessionRecovery';
import { lookWhetherStorageIsKept } from '@/lib/platform/storageOutlivesWindow';
import { autosaveProtectionSnapshot } from '@/lib/platform/autosaveProtection';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { photoComesBack, RecoveryCopyWaits, writeRecoveryCheckpointTabs } from './recoveryCheckpointWriter';

function makeTab(id: string, title: string, dirty = true): DocumentTabSession {
  const layer = createRasterLayer({ name: 'Pixels', width: 2, height: 2 });
  const document = createDocument({ name: title, width: 2, height: 2, layers: [layer] });
  useEditorStore.getState().setDocument(document);
  return {
    id,
    title,
    kind: 'document',
    dirty,
    memoryBytes: 0,
    session: { ...useEditorStore.getState().captureDocumentSession()!, dirty },
  };
}

function solidPixels() {
  return { width: 2, height: 2, data: new Uint8Array(16).fill(200) };
}

describe('recoveryCheckpointWriter edge cases (with real sessionRecovery & autosaveStatus)', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    resetAutosaveProtection();
  });

  afterEach(() => {
    resetAutosaveProtection();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('copies a saved tab while its file may be emptied, and sweeps the copy afterwards', async () => {
    const tab = makeTab('tab-held', 'Saved poster', false);
    const write = () => writeRecoveryCheckpointTabs(() => [tab], () => tab.session, {
      readLayerPixels: () => solidPixels(),
      readMaskPixels: () => null,
      onLostMasks: () => undefined,
      masks: { maskIsGone: () => false, reinstallMask: () => undefined, maskGeometryToken: () => '0' },
    });
    holdRecoveryCopy(tab.id, 'file-lost');
    try {
      await write();
      await expect(loadRecoverySession(tab.id)).resolves.not.toBeNull();
    } finally { releaseRecoveryCopy(tab.id, 'file-lost'); }
    await write();
    await vi.waitFor(async () => { expect(await loadRecoverySession(tab.id)).toBeNull(); });
  });

  // DEFECT D6: When pixels.prepareDocument(document) throws (for example, hydrating a paged
  // inactive dirty tab from IndexedDB fails due to storage error), writeTab() catches the error
  // BEFORE saveTiledRecoverySession() runs and returns { saved: false } without reporting the
  // failure to autosaveStatus. Background autosave discards the return value, so the user sees
  // no protection warning or rescue toast even though their inactive dirty tab could not be saved.
  it('reports an unprotected autosave status when prepareDocument fails for a paged dirty tab', async () => {
    const pagedTab = makeTab('tab-paged-dirty', 'Paged Portrait', true);
    const tabs = [pagedTab];
    const releaseDocument = vi.fn(async () => undefined);

    const result = await writeRecoveryCheckpointTabs(
      () => tabs,
      (id) => tabs.find((entry) => entry.id === id)?.session ?? null,
      {
        readLayerPixels: () => solidPixels(),
        readMaskPixels: () => null,
        onLostMasks: () => undefined,
        masks: { maskIsGone: () => false, reinstallMask: () => undefined, maskGeometryToken: () => '0' },
        prepareDocument: async () => {
          throw new Error('Failed to hydrate paged tab from IndexedDB.');
        },
        releaseDocument,
      },
    );

    expect(result).toEqual({ ok: false, saved: 0, failed: ['Paged Portrait'] });
    expect(releaseDocument).toHaveBeenCalledTimes(1);
    // autosaveStatus must reflect that the tab is unprotected rather than staying 'protected'.
    expect(autosaveProtectionForTab(pagedTab.id).code).toBe('failed');
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'failed', tabCount: 1 });
  });

  it('still reports a tab as saved and invokes onTabSaved when releaseDocument throws after the checkpoint commits', async () => {
    const tab = makeTab('tab-release-throw', 'Banner “Q4” 🎨', true);
    const tabs = [tab];
    const onTabSaved = vi.fn();

    const result = await writeRecoveryCheckpointTabs(
      () => tabs,
      (id) => tabs.find((entry) => entry.id === id)?.session ?? null,
      {
        readLayerPixels: () => solidPixels(),
        readMaskPixels: () => null,
        onLostMasks: () => undefined,
        onTabSaved,
        masks: { maskIsGone: () => false, reinstallMask: () => undefined, maskGeometryToken: () => '0' },
        releaseDocument: async () => {
          throw new Error('release failed');
        },
      },
    );

    expect(result).toEqual({ ok: true, saved: 1, failed: [] });
    expect(onTabSaved).toHaveBeenCalledWith(tab.id);
    expect(autosaveProtectionForTab(tab.id).code).toBe('protected');
  });

  it('continues saving later dirty tabs when an earlier tab fails prepareDocument', async () => {
    const brokenTab = makeTab('tab-broken', 'Broken Paged', true);
    const healthyTab = makeTab('tab-healthy', 'Healthy Live', true);
    const tabs = [brokenTab, healthyTab];
    const onTabSaved = vi.fn();

    const result = await writeRecoveryCheckpointTabs(
      () => tabs,
      (id) => tabs.find((entry) => entry.id === id)?.session ?? null,
      {
        readLayerPixels: () => solidPixels(),
        readMaskPixels: () => null,
        onLostMasks: () => undefined,
        onTabSaved,
        masks: { maskIsGone: () => false, reinstallMask: () => undefined, maskGeometryToken: () => '0' },
        prepareDocument: async (doc) => {
          if (doc?.id === brokenTab.session!.document!.id) {
            throw new Error('hydrate failure');
          }
        },
      },
    );

    expect(result).toEqual({ ok: false, saved: 1, failed: ['Broken Paged'] });
    expect(onTabSaved).toHaveBeenCalledTimes(1);
    expect(onTabSaved).toHaveBeenCalledWith(healthyTab.id);
  });

  it('reports quota status when prepareDocument hits QuotaExceededError and does not call a wait for the renderer a failure', async () => {
    const quotaTab = makeTab('tab-paged-quota', 'Quota Paged', true);
    const waitingTab = makeTab('tab-paged-wait', 'Waiting Paged', true);
    const tabs = [quotaTab, waitingTab];

    const result = await writeRecoveryCheckpointTabs(
      () => tabs,
      (id) => tabs.find((entry) => entry.id === id)?.session ?? null,
      {
        readLayerPixels: () => solidPixels(),
        readMaskPixels: () => null,
        onLostMasks: () => undefined,
        masks: { maskIsGone: () => false, reinstallMask: () => undefined, maskGeometryToken: () => '0' },
        prepareDocument: async (doc) => {
          if (doc?.id === quotaTab.session!.document!.id) {
            throw Object.assign(new Error('disk full'), { name: 'QuotaExceededError' });
          }
          throw new RecoveryCopyWaits();
        },
      },
    );

    expect(result).toEqual({ ok: false, saved: 0, failed: ['Quota Paged', 'Waiting Paged'] });
    expect(autosaveProtectionForTab(quotaTab.id).code).toBe('quota');
    expect(autosaveProtectionForTab(waitingTab.id).code).toBe('protected');
  });

  const plain = {
    readLayerPixels: () => solidPixels(), readMaskPixels: () => null, onLostMasks: () => undefined,
    masks: { maskIsGone: () => false, reinstallMask: () => undefined, maskGeometryToken: () => '0' },
  };
  const promise = async (kept: boolean) => { vi.stubGlobal('navigator', { storage: { persisted: async () => kept } }); await lookWhetherStorageIsKept(); };

  it('a copy lets the page go only when the browser promises to keep it', async () => {
    const tab = makeTab('tab-private', 'Private', true), document = tab.session!.document!;
    await writeRecoveryCheckpointTabs(() => [tab], () => tab.session, plain);
    await promise(false);
    expect(photoComesBack(tab.id, document)).toBe(false);
    await promise(true);
    expect(photoComesBack(tab.id, document)).toBe(true);
  });

  it('a 16-bit photo whose copy holds 8 bits does not count as coming back', async () => {
    await promise(true);
    const eight = makeTab('tab-deep', 'Deep', true), document = { ...eight.session!.document!, bitDepth: 16 as const };
    const tab = { ...eight, session: { ...eight.session!, document } };
    const write = (reads: object) => writeRecoveryCheckpointTabs(() => [tab], () => tab.session, { ...plain, ...reads });
    expect((await write({})).ok).toBe(true);
    expect(photoComesBack(tab.id, document)).toBe(false);
    const whole = { ...tab, id: 'tab-deep-whole' };
    await writeRecoveryCheckpointTabs(() => [whole], () => whole.session, { ...plain, readLayerDeepPixels: async () => ({ width: 4, height: 2, data: new Uint8Array(32) }) });
    expect(photoComesBack(whole.id, document)).toBe(true);
  });

  it('a photo a person is drawing on is not copied until they let go', async () => {
    const tab = makeTab('tab-stroke', 'Stroke', true);
    let drawing = false;
    const write = () => writeRecoveryCheckpointTabs(() => [tab], () => tab.session, { ...plain, isBeingEdited: () => drawing, readLayerPixels: () => { drawing = !drawing; return solidPixels(); } });
    expect((await write()).ok).toBe(false);
    await expect(loadRecoverySession(tab.id)).resolves.toBeNull();
  });
});
