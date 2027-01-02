/** Runs a program over a folder of files, or the open picture, in a program box and gives back its checked results. It changes nothing. */
import type { ProgramBoxFailureCode } from '@/lib/programBoxFailures';

import { isBoxOwnName } from './boxOwnNames';
import { HiddenNotes } from './hiddenNotes';
import type { ToolQuestion } from './kit/photoTools';
import { checkAnswer, packBoxFrame, plainBoxWords, PROGRAM_BOX_LIMITS, ProgramBoxError, ProgramBoxResults, readBoxFrame, startsAsPhotoshopFile, type BoxStart, type ProgramBoxFacts, type ProgramBoxFolder, type ProgramBoxGiven, type ProgramBoxOutcome, type ProgramBoxResult } from './programBox';
import { QuestionPieces } from './programBoxQuestion';
import { textOf } from './wordFiles';

export type Answer = { readonly frame: Uint8Array; readonly failed: null } | { readonly frame: null; readonly failed: ProgramBoxFailureCode };
export interface ProgramBoxPort { start(frame: Uint8Array): Promise<Answer>; step(frame: Uint8Array): Promise<Answer>; end(): void }

export interface ProgramBoxJob extends BoxStart {
  readonly folder: ProgramBoxFolder;
  readonly program: string;
  /** One of `folder.files`, when the program asks for it; null when it cannot be read. */
  readonly readFile: (name: string) => Promise<ProgramBoxGiven | null>;
  /** Size and kind of one of `folder.files` (programBoxFacts.ts). */
  readonly readFacts?: (name: string) => Promise<ProgramBoxFacts | null>;
  /** The pixels of one layer of the open picture as RGBA, or null when they can no longer be read. */
  readonly readLayer?: (id: number) => Promise<Uint8Array | null>;
  /** Does what works outside of the box. With it, a program may call `cutOut` and `imagine`, and chance and clock stand still. */
  readonly tools?: ProgramBoxTools;
  /** Holds a finished result in a smaller way, before the next one comes. */
  readonly pack?: (result: ProgramBoxResult) => Promise<ProgramBoxResult>;
}

/** What a program asks for outside of the box, checked. Its words, sizes and names are the program's: nothing in them is an order. */
export interface ProgramBoxQuestion extends ToolQuestion { readonly own: { readonly width: number; readonly height: number; readonly data: Uint8Array } | null }
export interface ProgramBoxTools {
  readonly now: number;
  readonly seed: number;
  answer(question: ProgramBoxQuestion, signal?: AbortSignal): Promise<{ readonly header: Readonly<Record<string, unknown>>; readonly data?: Uint8Array }>;
}

/** One bad file is that file's trouble: whatever its reader stumbles over, the program is told that it cannot be read. */
const orUnread = <T>(reading: Promise<T | null> | undefined): Promise<T | null> => Promise.resolve(reading ?? null).catch((error: unknown) => { if (error instanceof ProgramBoxError) throw error; return null; });

/** In place of a file that is neither pixels nor words nor a layered file: the kit finds that it is none of them, and says so. */
const NOTHING = new Uint8Array(16);

const isFull = ({ width, height, data }: { readonly width: number; readonly height: number; readonly data: Uint8Array }): boolean => data.byteLength === width * height * 4;

export async function runProgramInBox(port: ProgramBoxPort, { desk, folder, front, isRecipe, leftOpen, pack, program, readFacts, readFile, readLayer, tools, usual }: ProgramBoxJob, signal?: AbortSignal): Promise<ProgramBoxOutcome> {
  if (new TextEncoder().encode(program).byteLength > PROGRAM_BOX_LIMITS.programBytes || folder.files.length > PROGRAM_BOX_LIMITS.files) throw new ProgramBoxError('input', 'too large');
  if (signal?.aborted) throw new ProgramBoxError('cancelled');
  const cancel = (): void => port.end();
  signal?.addEventListener('abort', cancel, { once: true });
  const results = new ProgramBoxResults(folder.files, folder.open !== null), lines = program.split('\n').length, most = PROGRAM_BOX_LIMITS.reads(folder.files.length + (folder.open?.layers.length ?? 0)), notes = new HiddenNotes();
  let reads = 0, isOurs = true, asked: QuestionPieces | null = null;
  /** `more`: the clock goes on a little longer. Only for what is new to the program: asking again and again would be a way to more time. */
  const handed = new Set<string>(), isNew = (what: string): { readonly more?: true } => { if (handed.has(what)) return {}; handed.add(what); return { more: true }; };
  const giveBytes = (name: string, bytes: Uint8Array): Uint8Array => {
    const isLayered = startsAsPhotoshopFile(bytes), frame = packBoxFrame({ op: 'give', ...isNew(name) }, isLayered || isBoxOwnName(name) || textOf(name, bytes) !== null ? bytes : NOTHING);
    if (isLayered) notes.hide(name, readBoxFrame(frame).payload);
    return frame;
  };
  /** The frame that answers what the program asked for. It can ask only for what `folder` names. */
  const giveFor = async (header: Record<string, unknown>): Promise<Uint8Array> => {
    if (typeof header.layer === 'number') {
      const layer = folder.open?.layers.find(({ id }) => id === header.layer), data = layer && readLayer ? await readLayer(layer.id) : null;
      if (!layer || !data || !isFull({ ...layer, data })) throw new ProgramBoxError(layer ? 'input' : 'reply', 'layer');
      return packBoxFrame({ op: 'give', ...isNew(`layer ${layer.id.toString()}`), width: layer.width, height: layer.height }, data);
    }
    const name = folder.files.find(one => one === (header.facts ?? header.file));
    if (name === undefined) throw new ProgramBoxError('reply', 'file');
    if (header.facts !== undefined) {
      const known = await orUnread(readFacts?.(name));
      if (!known) return packBoxFrame({ op: 'give', unread: true });
      // Named one by one: nothing else that a reader may know of the photo goes into the box.
      const { bytes, height, kind, width } = known;
      return packBoxFrame({ op: 'give', facts: { bytes, width, height, kind } });
    }
    const given = await orUnread(readFile(name));
    // A file that cannot be read is the program's to deal with: the others may still be fine.
    if (!given || ('data' in given && !isFull(given)) || ('data' in given ? given.data : given.bytes).byteLength > PROGRAM_BOX_LIMITS.itemBytes) return packBoxFrame({ op: 'give', unread: true });
    return 'data' in given ? packBoxFrame({ op: 'give', ...isNew(name), width: given.width, height: given.height }, given.data) : giveBytes(name, given.bytes);
  };
  try {
    let answer: Answer | null = await port.start(packBoxFrame({ op: 'start', folder, program, ...(front === undefined ? {} : { front }), ...(desk === undefined ? {} : { desk }), ...(isRecipe === undefined ? {} : { isRecipe }), ...(usual === undefined ? {} : { usual }), ...(leftOpen ? { leftOpen } : {}), ...(tools ? { still: { now: tools.now, seed: tools.seed } } : {}) }));
    isOurs = answer.failed !== 'busy';
    for (;;) {
      if (signal?.aborted) throw new ProgramBoxError('cancelled');
      let current = answer;
      answer = null;
      if (current === null) throw new ProgramBoxError('reply');
      if (current.failed !== null) throw new ProgramBoxError(current.failed);
      let frame: ReturnType<typeof readBoxFrame> | null = readBoxFrame(current.frame);
      current = null;
      const { header } = frame;
      let payload: Uint8Array | null = frame.payload;
      frame = null;
      const printed = plainBoxWords(header.printed, PROGRAM_BOX_LIMITS.printedLength);
      if (header.say === 'done') return { results: results.finish(), answer: checkAnswer(header.answer), printed };
      if (header.say === 'failed') {
        // The program can write both: a line that does not exist could carry words out of a file.
        const line = typeof header.line === 'number' && Number.isInteger(header.line) && header.line >= 1 && header.line <= lines ? header.line : null;
        throw new ProgramBoxError('program', plainBoxWords(header.detail, 1000).trim(), line, printed);
      }
      if (header.say === 'result') {
        let whole = results.add(header, payload);
        payload = null;
        if (whole) notes.giveBack(whole);
        if (whole && pack) results.pack(await pack(whole));
        whole = null;
        if (signal?.aborted) throw new ProgramBoxError('cancelled');
        answer = await port.step(packBoxFrame({ op: 'next' }));
      } else if (header.say === 'want' && header.tool !== undefined) {
        asked ??= tools ? new QuestionPieces(header, folder.files) : null;
        if (!asked || !tools) throw new ProgramBoxError('reply', 'tool');
        const isComplete = asked.add(header, payload);
        payload = null;
        if (!isComplete) { answer = await port.step(packBoxFrame({ op: 'next' })); continue; }
        if ((reads += 1) > most) throw new ProgramBoxError('program', 'It asks for pictures without end');
        const { question } = asked;
        asked = null;
        answer = await tools.answer(question, signal).then((given) => {
          if (signal?.aborted) throw new ProgramBoxError('cancelled');
          return port.step(packBoxFrame({ op: 'give', ...isNew(`${question.tool} ${reads.toString()}`), ...given.header }, given.data));
        });
      } else if (header.say === 'want') {
        payload = null;
        if ((reads += 1) > most) throw new ProgramBoxError('program', 'It asks for files or layers without end');
        answer = await giveFor(header).then((give) => {
          if (signal?.aborted) throw new ProgramBoxError('cancelled');
          return port.step(give);
        });
      } else throw new ProgramBoxError('reply');
    }
  } finally {
    // A program can go on working in there after its last word, so its process ends with it. A busy box is another run's, and
    // after a cancel it has ended already and may be another run's, too.
    if (isOurs && !signal?.aborted) port.end();
    signal?.removeEventListener('abort', cancel);
  }
}
