import { getPlatformHost } from '@/lib/platform/host/platformHost';

// Apart from the two panels, which load on demand: the page asks these before it fetches either.

/** Whether this build can watch a folder: the panel and its ⋯ item exist only where the host has folders. */
export function hotFolderAvailable(): boolean {
  return Boolean(getPlatformHost().folders);
}

/** Whether this build can schedule a run: the dialog and its ⋯ item exist only where the host runs in the background. */
export function scheduleRunAvailable(): boolean {
  return Boolean(getPlatformHost().background);
}
