import { getPlatformHost, webPlatformHost } from './host/platformHost';

let promised = false;

/** Looks again whether the browser keeps this site's storage. It only looks: nothing is asked of the person. */
export async function lookWhetherStorageIsKept(): Promise<void> {
  try { promised = await navigator.storage.persisted() === true; } catch { promised = false; }
}

/** False in a private window, and wherever the browser has not promised it: what is stored may be gone with the window. */
export const storageOutlivesWindow = (): boolean => promised || getPlatformHost() !== webPlatformHost;
