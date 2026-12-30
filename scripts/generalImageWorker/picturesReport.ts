import { ENGINE_PICTURES_QUESTION, type DesktopPictureService, type DesktopPicturesReport } from '@/lib/platform/host/desktopBridgeContract';
import { isRecord } from '@/lib/guards';

export interface ReportedPictureService {
  readonly provider: DesktopPictureService;
  readonly usable: () => Promise<boolean>;
}

export const PICTURES_REPORT_WAIT_MS = 1_000;

export function createPicturesReport(services: readonly ReportedPictureService[], waitMs = PICTURES_REPORT_WAIT_MS): () => Promise<DesktopPicturesReport | 'checking'> {
  const held = new Set<DesktopPictureService>();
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

export interface ShellPort { on(event: 'message', listener: (event: { data: unknown }) => void): unknown; postMessage(message: unknown): void }

export function answerPicturesQuestion(port: ShellPort | undefined, picturesInUse: (() => Promise<DesktopPicturesReport | 'checking'>) | undefined): void {
  if (!port || !picturesInUse) return;
  port.on('message', ({ data }) => {
    if (!isRecord(data) || data.ask !== ENGINE_PICTURES_QUESTION || !Number.isSafeInteger(data.id)) return;
    void picturesInUse().then(pictures => { port.postMessage({ answer: ENGINE_PICTURES_QUESTION, id: data.id, pictures }); });
  });
}
