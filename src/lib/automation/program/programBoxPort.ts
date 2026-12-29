import type { Answer, ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { getPlatformHost, type PlatformProgramBoxSection } from '@/lib/platform/host/platformHost';

/** Where this app can run a program: the Mac app, started with the switch. The web has no way to end a page that takes all memory, so it has no box. */
export function programBoxPort(section: PlatformProgramBoxSection | null = getPlatformHost().programBox): ProgramBoxPort | null {
  if (!section) return null;
  const call = async (channel: 'start' | 'step', frame: Uint8Array): Promise<Answer> => {
    const reply = await section[channel]({ frame });
    return reply.ok ? reply.value : { frame: null, failed: 'unavailable' };
  };
  return { start: frame => call('start', frame), step: frame => call('step', frame), end: () => { void section.end({}); } };
}
