import { describe, expect, it } from 'vitest';
import { assertFullResolutionReady, awaitPendingFullResolutionUpgrade, forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from './fullResolution';
import { FULL_RESOLUTION_COPY } from './fullResolutionCopy';

describe('full image readiness', () => {
  it('blocks edits and waits until full pixels replace the preview', async () => {
    let finish!: () => void;
    registerPendingFullResolutionUpgrade('pending', new Promise<void>((resolve) => { finish = resolve; }));
    expect(() => assertFullResolutionReady('pending')).toThrow(FULL_RESOLUTION_COPY.pending);
    let ready = false;
    const waiting = awaitPendingFullResolutionUpgrade('pending').then(() => { ready = true; });
    await Promise.resolve();
    expect(ready).toBe(false);
    finish();
    await waiting;
    expect(ready).toBe(true);
    expect(() => assertFullResolutionReady('pending')).not.toThrow();
  });

  it('keeps edits and exports blocked after a decode failure', async () => {
    registerPendingFullResolutionUpgrade('failed', Promise.reject(new Error('Decode failed')));
    await expect(awaitPendingFullResolutionUpgrade('failed')).rejects.toThrow(FULL_RESOLUTION_COPY.failed);
    expect(() => assertFullResolutionReady('failed')).toThrow(FULL_RESOLUTION_COPY.failed);
    forgetFullResolutionUpgrade('failed');
  });

  it('says the file is safe and what to do when the full-size photo fails, not that edits were lost', () => {
    expect(FULL_RESOLUTION_COPY.failed).toBe('The full-size photo could not be loaded. The file is unchanged and nothing was saved over it. Close this tab and open the photo again.');
    expect(FULL_RESOLUTION_COPY.failed).not.toContain('before editing or saving');
  });

  it('does not let an older completion clear a newer decode for the same document', async () => {
    let finishOld!: () => void;
    let finishNew!: () => void;
    registerPendingFullResolutionUpgrade('replaced', new Promise<void>((resolve) => { finishOld = resolve; }));
    registerPendingFullResolutionUpgrade('replaced', new Promise<void>((resolve) => { finishNew = resolve; }));
    finishOld();
    await Promise.resolve();
    expect(() => assertFullResolutionReady('replaced')).toThrow(FULL_RESOLUTION_COPY.pending);
    finishNew();
    await awaitPendingFullResolutionUpgrade('replaced');
    expect(() => assertFullResolutionReady('replaced')).not.toThrow();
  });
});
