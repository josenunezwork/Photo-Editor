/** Runs a program over a folder of files, or the open picture, in the Mac app's program box and gives back its checked results. It changes nothing. */
import { getPlatformHost, type PlatformProgramBoxSection } from '@/lib/platform/host/platformHost';
import type { ProgramBoxFailureCode } from '@/lib/platform/host/programBoxFailures';

import { checkAnswer, packBoxFrame, plainBoxWords, PROGRAM_BOX_LIMITS, ProgramBoxError, ProgramBoxResults, readBoxFrame, type ProgramBoxFacts, type ProgramBoxFolder, type ProgramBoxGiven, type ProgramBoxOutcome } from './programBox';

type Answer = { readonly frame: Uint8Array; readonly failed: null } | { readonly frame: null; readonly failed: ProgramBoxFailureCode };
export interface ProgramBoxPort { start(frame: Uint8Array): Promise<Answer>; step(frame: Uint8Array): Promise<Answer>; end(): void }

export interface ProgramBoxJob {
  readonly folder: ProgramBoxFolder;
  readonly program: string;
  /** One of `folder.files`, when the program asks for it; null when it cannot be read. */
  readonly readFile: (name: string) => Promise<ProgramBoxGiven | null>;
  /** Size, date and kind of one of `folder.files` (programBoxFacts.ts). */
  readonly readFacts?: (name: string) => Promise<ProgramBoxFacts | null>;
  /** The pixels of one layer of the open picture as RGBA, or null when they can no longer be read. */
  readonly readLayer?: (id: number) => Promise<Uint8Array | null>;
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

const isFull = ({ width, height, data }: { readonly width: number; readonly height: number; readonly data: Uint8Array }): boolean => data.byteLength === width * height * 4;

export async function runProgramInBox(port: ProgramBoxPort, { folder, program, readFacts, readFile, readLayer }: ProgramBoxJob, signal?: AbortSignal): Promise<ProgramBoxOutcome> {
  if (new TextEncoder().encode(program).byteLength > PROGRAM_BOX_LIMITS.programBytes || folder.files.length > PROGRAM_BOX_LIMITS.files) throw new ProgramBoxError('input', 'too large');
  if (signal?.aborted) throw new ProgramBoxError('cancelled');
  const cancel = (): void => port.end();
  signal?.addEventListener('abort', cancel, { once: true });
  const results = new ProgramBoxResults(folder.files), lines = program.split('\n').length, most = PROGRAM_BOX_LIMITS.reads(folder.files.length + (folder.open?.layers.length ?? 0));
  let reads = 0;
  /** The frame that answers what the program asked for. It can ask only for what `folder` names. */
  const giveFor = async (header: Record<string, unknown>): Promise<Uint8Array> => {
    if (typeof header.layer === 'number') {
      const layer = folder.open?.layers.find(({ id }) => id === header.layer), data = layer && readLayer ? await readLayer(layer.id) : null;
      if (!layer || !data || !isFull({ ...layer, data })) throw new ProgramBoxError(layer ? 'input' : 'reply', 'layer');
      return packBoxFrame({ op: 'give', width: layer.width, height: layer.height }, data);
    }
    const name = folder.files.find(one => one === (header.facts ?? header.file));
    if (name === undefined) throw new ProgramBoxError('reply', 'file');
    if (header.facts !== undefined) {
      const known = await readFacts?.(name);
      if (!known) return packBoxFrame({ op: 'give', unread: true });
      // Named one by one: nothing else that a reader may know of the photo goes into the box.
      const { bytes, height, kind, taken, width } = known;
      return packBoxFrame({ op: 'give', facts: { bytes, taken, width, height, kind } });
    }
    const given = await readFile(name);
    // A file that cannot be read is the program's to deal with: the others may still be fine.
    if (!given || ('data' in given && !isFull(given)) || ('data' in given ? given.data : given.bytes).byteLength > PROGRAM_BOX_LIMITS.itemBytes) return packBoxFrame({ op: 'give', unread: true });
    return 'data' in given ? packBoxFrame({ op: 'give', width: given.width, height: given.height }, given.data) : packBoxFrame({ op: 'give' }, given.bytes);
  };
  try {
    let answer = await port.start(packBoxFrame({ op: 'start', folder, program }));
    for (;;) {
      if (signal?.aborted) throw new ProgramBoxError('cancelled');
      if (answer.failed !== null) throw new ProgramBoxError(answer.failed);
      const { header, payload } = readBoxFrame(answer.frame), printed = plainBoxWords(header.printed, PROGRAM_BOX_LIMITS.printedLength);
      if (header.say === 'done') return { results: results.finish(), answer: checkAnswer(header.answer), printed };
      if (header.say === 'failed') {
        // The program can write both: a line that does not exist could carry words out of a file.
        const line = typeof header.line === 'number' && Number.isInteger(header.line) && header.line >= 1 && header.line <= lines ? header.line : null;
        throw new ProgramBoxError('program', plainBoxWords(header.detail, 1000).trim(), line, printed);
      }
      if (header.say === 'result') {
        results.add(header, payload);
        answer = await port.step(packBoxFrame({ op: 'next' }));
      } else if (header.say === 'want') {
        if ((reads += 1) > most) throw new ProgramBoxError('program', 'It asks for files or layers without end');
        const give = await giveFor(header);
        if (signal?.aborted) throw new ProgramBoxError('cancelled');
        answer = await port.step(give);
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
