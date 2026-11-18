import { expect, it, vi } from 'vitest';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from './resourceScope';
import { startProjectTabPresence } from './projectTabPresence';

it('refuses a photo write when a peer answers without Web Locks and allows a lone tab', async () => {
  vi.stubGlobal('navigator', {});
  const peer = new BroadcastChannel(`${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoOpen)}:peers`);
  peer.onmessage = event => { if (event.data === 'ping') peer.postMessage('present'); };
  const write = vi.fn(async () => 'changed');
  try {
    startProjectTabPresence();
    expect(await withProjectPhotoWrite('project', 'photo', write)).toBe('peer-tab');
    expect(write).not.toHaveBeenCalled();
    peer.close();
    expect(await withProjectPhotoWrite('project', 'photo', write)).toBe('changed');
    expect(write).toHaveBeenCalledOnce();
  } finally { peer.close(); vi.unstubAllGlobals(); }
});
