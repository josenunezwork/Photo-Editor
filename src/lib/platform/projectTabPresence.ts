import { PROCESS_RESOURCE_NAMES, scopedResourceName } from './resourceScope';

let channel: BroadcastChannel | undefined;

export function startProjectTabPresence(): void {
  if (channel || navigator.locks || typeof BroadcastChannel !== 'function') return;
  try {
    channel = new BroadcastChannel(`${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoOpen)}:peers`);
    channel.addEventListener('message', event => {
      if (event.data === 'ping') channel?.postMessage('present');
    });
  } catch { /* A browser can disable inter-tab messaging. */ }
}

export async function anotherProjectTabDetected(): Promise<boolean> {
  // Without Web Locks, keep single-tab behavior unless a live peer answers. A
  // browser that also blocks messaging gives us no sound way to infer a peer.
  const peerChannel = channel;
  if (!peerChannel) return false;
  return new Promise(resolve => {
    const finish = (present: boolean) => {
      clearTimeout(timer);
      peerChannel.removeEventListener('message', onMessage);
      resolve(present);
    };
    const onMessage = (event: MessageEvent) => { if (event.data === 'present') finish(true); };
    const timer = setTimeout(() => finish(false), 150);
    peerChannel.addEventListener('message', onMessage);
    try { peerChannel.postMessage('ping'); }
    catch { finish(false); }
  });
}
