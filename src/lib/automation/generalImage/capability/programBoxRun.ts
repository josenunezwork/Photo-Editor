/** Runs a program over one file in the Mac app's program box and gives back its checked results. It changes nothing. */
import { getPlatformHost, type PlatformProgramBoxSection } from '@/lib/platform/host/platformHost';
import type { ProgramBoxFailureCode } from '@/lib/platform/host/programBoxFailures';

import { packBoxFrame, plainBoxText, PROGRAM_BOX_LIMITS, ProgramBoxError, ProgramBoxResults, readBoxFrame, type ProgramBoxFile, type ProgramBoxResult } from './programBox';

type Answer = { readonly frame: Uint8Array; readonly failed: null } | { readonly frame: null; readonly failed: ProgramBoxFailureCode };
export interface ProgramBoxPort { start(frame: Uint8Array): Promise<Answer>; step(frame: Uint8Array): Promise<Answer>; end(): void }

export interface ProgramBoxJob {
  readonly file: ProgramBoxFile;
  /** The Photoshop file itself; null for the layers of an open picture, which the program asks for one by one. */
  readonly bytes: Uint8Array | null;
  readonly program: string;
  /** The pixels of one layer as RGBA, or null when they can no longer be read. */
  readonly readLayer: (id: number) => Promise<Uint8Array | null>;
  /** Bytes the results may take; all of `PROGRAM_BOX_LIMITS.resultBytes` when nothing is held yet. */
  readonly room?: number;
}

/** Where this app can run a program: the Mac app, started with the switch. The web has no way to end a page that takes all memory, so it has no box. */
export function programBoxPort(section: PlatformProgramBoxSection | null = getPlatformHost().programBox): ProgramBoxPort | null {
  if (!section) return null;
  const call = async (channel: 'start' | 'step', frame: Uint8Array): Promise<Answer> => {
    const reply = await section[channel]({ frame });
    return reply.ok ? reply.value : { frame: null, failed: 'unavailable' };
  };
  return { start: frame => call('start', frame), step: frame => call('step', frame), end: () => { void section.end({}); } };
}

/** For several files, call it once for each with the same port, then `end` the port: the box gives every file a fresh worker. */
export async function runProgramInBox(port: ProgramBoxPort, { file, bytes, program, readLayer, room }: ProgramBoxJob, signal?: AbortSignal): Promise<readonly ProgramBoxResult[]> {
  if (new TextEncoder().encode(program).byteLength > PROGRAM_BOX_LIMITS.programBytes || (bytes?.byteLength ?? 0) > PROGRAM_BOX_LIMITS.itemBytes) throw new ProgramBoxError('input', 'too large');
  if (signal?.aborted) throw new ProgramBoxError('cancelled');
  const cancel = (): void => port.end();
  signal?.addEventListener('abort', cancel, { once: true });
  const results = new ProgramBoxResults(room), lines = program.split('\n').length;
  let reads = 0;
  try {
    let answer = await port.start(packBoxFrame({ op: 'start', file, program }, bytes ?? undefined));
    for (;;) {
      if (signal?.aborted) throw new ProgramBoxError('cancelled');
      if (answer.failed !== null) throw new ProgramBoxError(answer.failed);
      const { header, payload } = readBoxFrame(answer.frame);
      if (header.say === 'done') return results.finish();
      if (header.say === 'unreadable') throw new ProgramBoxError('input', 'file');
      if (header.say === 'failed') {
        // The program can write both: the words must not write over the window, and a line that does not exist could carry words out of the file.
        const line = typeof header.line === 'number' && Number.isInteger(header.line) && header.line >= 1 && header.line <= lines ? header.line : null;
        throw new ProgramBoxError('program', plainBoxText(header.detail, 400), line);
      }
      if (header.say === 'result') {
        results.add(header, payload);
        answer = await port.step(packBoxFrame({ op: 'next' }));
      } else if (header.say === 'want') {
        if ((reads += 1) > PROGRAM_BOX_LIMITS.layerReads(file.layers.length)) throw new ProgramBoxError('program', 'It asks for layers without end');
        const layer = file.layers.find(({ id }) => id === header.layer);
        const pixels = layer ? await readLayer(layer.id) : null;
        if (!layer || !pixels || pixels.byteLength !== layer.width * layer.height * 4) throw new ProgramBoxError(layer ? 'input' : 'reply', 'layer');
        answer = await port.step(packBoxFrame({ op: 'give' }, pixels));
      } else throw new ProgramBoxError('reply');
    }
  } catch (error) {
    // A program that failed may still be working in there. After a cancel the box has ended already, and may be another run's.
    if (!signal?.aborted) port.end();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
