/**
 * Lets "Erase local workspace" (`src/lib/hosted/localPrivacy.ts`) see and reach the app's other open windows. Every
 * window starts this at boot, so it holds only a lock and a listener; what a told window does is loaded when it is told.
 */
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from './resourceScope';

let channel: BroadcastChannel | null = null;

export function announceOpenWindow(): void {
  try {
    // Shared and never released: it is held for exactly as long as the window is open.
    void navigator.locks?.request(scopedResourceName(PROCESS_RESOURCE_NAMES.openWindow), { mode: 'shared' }, () => new Promise(() => {})).catch(() => undefined);
    channel = new BroadcastChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.workspaceErase));
    channel.onmessage = () => { void import('./workspaceErasedElsewhere').then(m => m.stopStoringWork()).catch(() => undefined); };
  } catch { /* Without them Erase still reports what it finds left. */ }
}

/** Posted on this window's own channel, so it reaches every window but this one. */
export function tellOtherWindowsOfErase(): void {
  try { channel?.postMessage('erase'); } catch { /* As above. */ }
}
