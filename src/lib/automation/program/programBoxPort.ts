import { boxesAtOnce } from '@/lib/automation/programBox/programBox';
import type { Answer, ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { primeDeviceMemoryFromHost, readDeviceMemoryGb } from '@/lib/platform/deviceMemoryBudget';
import { getPlatformHost, type PlatformHost, type PlatformProgramBoxSection } from '@/lib/platform/host/platformHost';

/** Where this app can run a program: the Mac app. The web has no way to end a page that takes all memory, so it has no box. */
export function programBoxPort(section: PlatformProgramBoxSection | null = getPlatformHost().programBox, box = 0): ProgramBoxPort | null {
  if (!section) return null;
  const which = box ? { box } : {};
  const call = async (channel: 'start' | 'step', frame: Uint8Array): Promise<Answer> => {
    const reply = await section[channel]({ frame, ...which });
    return reply.ok ? reply.value : { frame: null, failed: 'unavailable' };
  };
  return { start: frame => call('start', frame), step: frame => call('step', frame), end: () => { void section.end(which); } };
}

/** For many photos: every box this Mac may have side by side; none on the web. The Mac is asked first how much memory it has: a browser never says more than a few GB. */
export async function programBoxPorts(host: PlatformHost = getPlatformHost()): Promise<readonly ProgramBoxPort[]> {
  const memoryBytes = await primeDeviceMemoryFromHost(host) ?? (readDeviceMemoryGb() ?? 0) * 1024 ** 3;
  return Array.from({ length: boxesAtOnce(memoryBytes) }, (_, box) => programBoxPort(host.programBox, box)).flatMap(one => (one ? [one] : []));
}
