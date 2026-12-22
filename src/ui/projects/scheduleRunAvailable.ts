import { getPlatformHost } from '@/lib/platform/host/platformHost';

/** Whether this build can schedule a run: the dialog and its ⋯ item exist only where the host runs in the background. */
export function scheduleRunAvailable(): boolean {
  return Boolean(getPlatformHost().background);
}
