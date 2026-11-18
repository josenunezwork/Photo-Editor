import { expect, it, vi } from 'vitest';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { startProjectTabPresence } from './libraryNotifications';

it('refuses a photo write when a peer answers without Web Locks and allows a lone tab', async () => {
  vi.stubGlobal('navigator', {});
  const peer = new BroadcastChannel(`${scopedResourceName(PROCESS_RESOURCE_NAMES.libraryChanges)}`);
  peer.onmessage = event => { if (event.data?.kind === 'presence-probe') peer.postMessage({ kind: 'presence-present' }); };
  const write = vi.fn(async () => 'changed');
  const stop = startProjectTabPresence();
  try {
    expect(await withProjectPhotoWrite('project', 'photo', write)).toBe('peer-tab');
    expect(write).not.toHaveBeenCalled();
    peer.close();
    expect(await withProjectPhotoWrite('project', 'photo', write)).toBe('changed');
    expect(write).toHaveBeenCalledOnce();
  } finally { stop(); peer.close(); vi.unstubAllGlobals(); }
});
