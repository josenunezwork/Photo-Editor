/**
 * A wish becomes a program: the model the person has connected writes it, the program box runs it, and what went wrong goes
 * back at most twice (docs/adr/draft-askdoor.md). This is the third caller of the desktop turn's grant
 * (desktopCliProviderTurn.ts): it is minted only in the person's click on the window that shows what is sent, for one wish,
 * one photo and one model, and each turn is spent before it leaves.
 */
import { ProgramBoxError, type ProgramBoxOutcome } from '@/lib/automation/generalImage/capability/programBox';
import {
  consumeDesktopCliProviderGrantV1, DESKTOP_CLI_PROVIDER_GRANT_V1, DESKTOP_CLI_PROVIDER_MAX_PROMPT_LENGTH_V1, DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1,
  desktopCliProviderSourcesV1, mintDesktopCliProviderGrantV1, settlingDesktopCliAiV1, type DesktopCliSourceV1,
} from '@/lib/automation/provider/desktopCliProviderTurn';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';

import { happenedIn, programIn, PROGRAMS_FOR_A_WISH, promptFor, type EarlierTry, type ProgramTask } from './programTask';

export { desktopCliProviderSourcesV1 as programWriters, type DesktopCliSourceV1 as ProgramWriter };

export type WriterTrouble = 'consent' | 'too-long' | 'timeout' | 'cancelled' | 'no-program' | 'failed';
export class WriterError extends Error {
  constructor(readonly code: WriterTrouble) { super(`program-writer:${code}`); this.name = 'WriterError'; }
}

const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

export interface WriterConsent { readonly grant: object | null; readonly runId: string; readonly documentId: string; readonly writer: DesktopCliSourceV1 }
/** Call it in the click itself: without one the grant is null and nothing is sent. */
export function consentToWrite(writer: DesktopCliSourceV1, documentId: string): WriterConsent {
  const runId = newId();
  return { runId, documentId, writer, grant: mintDesktopCliProviderGrantV1({ descriptor: { version: DESKTOP_CLI_PROVIDER_GRANT_V1, runId, documentId, sourceId: writer.id, billing: writer.billing, maxTurns: PROGRAMS_FOR_A_WISH } }) };
}

async function askOnce(ai: PlatformAiSection, { documentId, grant, runId, writer }: WriterConsent, prompt: string, picture: Uint8Array | null, signal: AbortSignal): Promise<string> {
  if (prompt.length > DESKTOP_CLI_PROVIDER_MAX_PROMPT_LENGTH_V1) throw new WriterError('too-long');
  if (signal.aborted) throw new WriterError('cancelled');
  if (!consumeDesktopCliProviderGrantV1(grant, { runId, documentId, source: writer }).ok) throw new WriterError('consent');
  const settling = settlingDesktopCliAiV1(ai), turn = newId(), cancel = (): void => { void settling.cancel({ runId: turn }).catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const reply = await settling.run({ runId: turn, id: writer.id, prompt, timeoutMs: DESKTOP_CLI_PROVIDER_TIMEOUT_MS_V1, ...(picture ? { images: [picture] } : {}) });
    if (signal.aborted) throw new WriterError('cancelled');
    if (!reply.ok) throw new WriterError(reply.code === 'timeout' || reply.code === 'cancelled' ? reply.code : 'failed');
    return reply.value.text;
  } finally { signal.removeEventListener('abort', cancel); }
}

export interface WishJob {
  readonly ai: PlatformAiSection;
  readonly consent: WriterConsent;
  readonly page: string;
  readonly task: ProgramTask;
  readonly picture: Uint8Array | null;
  readonly run: (program: string) => Promise<ProgramBoxOutcome>;
  readonly onStep: (step: 'writing' | 'mending' | 'running') => void;
  readonly signal: AbortSignal;
}
export interface WrittenProgram { readonly program: string; readonly outcome: ProgramBoxOutcome }

/** The program that ended well, with what it gave. Throws the last program's `ProgramBoxError` when none did, or a `WriterError`. */
export async function writeProgram({ ai, consent, onStep, page, picture, run, signal, task }: WishJob): Promise<WrittenProgram> {
  const earlier: EarlierTry[] = [];
  for (let left = PROGRAMS_FOR_A_WISH; ; left -= 1) {
    onStep(earlier.length > 0 ? 'mending' : 'writing');
    const program = programIn(await askOnce(ai, consent, promptFor(page, task, earlier, left), picture, signal));
    if (program === '') throw new WriterError('no-program');
    onStep('running');
    try {
      const outcome = await run(program);
      if (outcome.answer || left <= 1) return { program, outcome };
      earlier.push({ program, happened: happenedIn(null, outcome.printed) });
    } catch (error) {
      if (!(error instanceof ProgramBoxError) || signal.aborted || left <= 1 || ['cancelled', 'busy', 'unavailable'].includes(error.code)) throw error;
      earlier.push({ program, happened: happenedIn(error, error.printed) });
    }
  }
}
