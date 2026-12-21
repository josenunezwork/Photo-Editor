import { afterEach, describe, expect, it } from 'vitest';

import { assertFullResolutionReady, forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';

import { contextAutosaveStillAllowed, contextRestoreStoreBusy } from './contextRestorePlan';

/**
 * Autosave (the raw GPU checkpoint and the stored crash-recovery copy) is gated
 * in CanvasView by `contextAutosaveStillAllowed({ storeBusy: contextRestoreStoreBusy(...) })`
 * before and after every await. These pin that the gate refuses while any open
 * photo is still only its preview, so a recovery copy never stores preview
 * pixels as the photo.
 */
const ids = ['active-photo', 'background-photo'];
afterEach(() => ids.forEach(forgetFullResolutionUpgrade));

function editor(activeId: string) {
  return {
    opacityDraft: null,
    effectDraft: null,
    automationDocumentIsolationActive: false,
    assertDocumentMutationAuthority: () => assertFullResolutionReady(activeId),
  };
}

function tabs(...documentIds: string[]) {
  return { busy: false, transitioning: false, automationLease: null, automationIsolation: null, tabs: documentIds.map((id) => ({ session: { document: { id } } })) };
}

function autosaveAllowed(storeBusy: boolean): boolean {
  return contextAutosaveStillAllowed({ compositorLive: true, halted: false, tabTransitionActive: false, isolationActive: false, storeBusy, signatureAtStart: null, signatureNow: '' });
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('autosave and recovery copies while a photo is still its preview', () => {
  it('refuses while the active photo upgrades, and resumes once the full pixels land', async () => {
    expect(autosaveAllowed(contextRestoreStoreBusy(editor('active-photo'), tabs()))).toBe(true);
    const upgrade = deferred();
    registerPendingFullResolutionUpgrade('active-photo', upgrade.promise);
    // The tab list can lag the store by a render; the active document alone refuses.
    expect(autosaveAllowed(contextRestoreStoreBusy(editor('active-photo'), tabs()))).toBe(false);
    upgrade.resolve();
    await upgrade.promise;
    await Promise.resolve();
    expect(autosaveAllowed(contextRestoreStoreBusy(editor('active-photo'), tabs()))).toBe(true);
  });

  it('refuses while a background tab upgrades', () => {
    registerPendingFullResolutionUpgrade('background-photo', new Promise<void>(() => {}));
    expect(autosaveAllowed(contextRestoreStoreBusy(editor('other'), tabs('other', 'background-photo')))).toBe(false);
    expect(autosaveAllowed(contextRestoreStoreBusy(editor('other'), tabs('other')))).toBe(true);
  });

  it('keeps refusing after a failed full decode', async () => {
    const upgrade = deferred();
    registerPendingFullResolutionUpgrade('active-photo', upgrade.promise);
    upgrade.reject(new Error('decode failed'));
    await upgrade.promise.catch(() => {});
    await Promise.resolve();
    expect(autosaveAllowed(contextRestoreStoreBusy(editor('active-photo'), tabs('active-photo')))).toBe(false);
  });
});
