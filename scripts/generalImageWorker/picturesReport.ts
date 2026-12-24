import type { DesktopPictureService, DesktopPicturesReport } from '@/lib/platform/host/desktopBridgeContract';

/** One picture service of this engine, and whether it would be used if a picture were asked for now. */
export interface ReportedPictureService {
  readonly provider: DesktopPictureService;
  /** Sends nothing. A failed check is a no, as it is for a picture. */
  readonly usable: () => Promise<boolean>;
}

/** How long an answer waits for a check, which can be a program asked for its version, before it says `checking`. */
export const PICTURES_REPORT_WAIT_MS = 1_000;

/** What this engine makes pictures with, for the Mac app's Power screen (`DesktopPicturesReport`). Names only, never a key. */
export function createPicturesReport(services: readonly ReportedPictureService[], waitMs = PICTURES_REPORT_WAIT_MS): () => Promise<DesktopPicturesReport | 'checking'> {
  const held = new Set<DesktopPictureService>();
  // One check at a time, however often the screen asks.
  let running = null as Promise<DesktopPicturesReport> | null;
  const check = async (): Promise<DesktopPicturesReport> => {
    const usable = await Promise.all(services.map(service => service.usable().catch(() => false)));
    const uses = services.filter((_service, index) => usable[index]).map(service => service.provider);
    for (const provider of uses) held.add(provider);
    return { uses, holds: services.map(service => service.provider).filter(provider => held.has(provider)) };
  };
  return async () => {
    running ??= check().finally(() => { running = null; });
    let timer = undefined as ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'checking'>(resolve => { timer = setTimeout(() => resolve('checking'), waitMs); });
    try { return await Promise.race([running, late]); } finally { clearTimeout(timer); }
  };
}
