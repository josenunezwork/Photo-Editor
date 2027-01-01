/**
 * What the desk host (host.ts) and whoever started it say to each other over the one channel between them. A call has the name and the shape of the
 * bridge's `desk.` call, so the app's main side passes it on as it is. Whatever needs a model the host asks for: it has no key and reaches nobody.
 */
import { readFile } from 'node:fs/promises';

import type { Answer } from '@/lib/automation/programBox/programBoxRun';
import type { AnyDeskRow, DeskJob, DesktopChannel, DesktopDeskLack, DesktopErrorCode, DesktopRequest, DesktopResponse } from '@/lib/platform/host/desktopBridgeContract';

import { isDeskJobOver } from '../../desktop/scripts/pydesk/deskRows';
import type { AskModel, Question } from '../../desktop/scripts/pydesk/resultEye';
import { endProcesses, isJobProcess, type JobProcess } from './jobProcesses';

type NameOf<C> = C extends `desk.${infer Name}` ? Name : never;
/** To go on with a job is for main to decide: the host hears it as the start it is. */
export type DeskCall = Exclude<NameOf<DesktopChannel>, 'goOn'>;
export type DeskGiven<C extends DeskCall> = DesktopRequest<`desk.${C}`>;
/** `why` is ours, for a log: the window goes by the code. */
export interface DeskRefusal { readonly ok: false; readonly code: DesktopErrorCode; readonly why: string }
export type DeskReply<C extends DeskCall> = { readonly ok: true; readonly value: DesktopResponse<`desk.${C}`> } | DeskRefusal;

/** As the desk asks it, with the pictures themselves in the place of their files. */
export interface SentQuestion extends Omit<Question, 'said'> { readonly said: readonly (string | { readonly jpeg: Uint8Array })[] }
export type ModelAnswer = Awaited<ReturnType<AskModel>>;

/** `cutOff`: jobs in the folder that were begun or waited and have no end, in the order they were started in: they are broken off. The host starts none of them, and nor does whoever reads this without the person's word. Each goes on where it was when it is started again as it stands here. */
export interface HostReady { readonly is: 'ready'; readonly lacks: DesktopDeskLack | null; readonly cutOff: readonly DeskJob[] }
export type FromHost =
  | HostReady
  | { readonly is: 'reply'; readonly n: number; readonly reply: DeskReply<DeskCall> }
  /** Each row of each job as it is written. `at`: which one it is, from 0. A row of the kind `process` names one that the job started (jobProcesses.ts): `went` is `begun`, or `over` where it was gone before the job ended. */
  | { readonly is: 'row'; readonly id: string; readonly at: number; readonly row: AnyDeskRow }
  | { readonly is: 'ask'; readonly n: number; readonly id: string; readonly question: SentQuestion }
  /** Nobody waits for that answer any more. */
  | { readonly is: 'hush'; readonly n: number }
  /** A frame for one of the program boxes that main holds (boxWords.ts). */
  | { readonly is: 'box'; readonly n: number; readonly box: number; readonly does: 'start' | 'step'; readonly frame: Uint8Array }
  /** Its program is done or not wanted any more; with `isOver` the box is not, either. */
  | { readonly is: 'box over'; readonly box: number; readonly isOver: boolean };
export type ToHost =
  | { readonly is: 'call'; readonly n: number; readonly call: DeskCall; readonly given: unknown }
  | { readonly is: 'said'; readonly n: number; readonly answer: ModelAnswer | null; readonly why: string | null; /** Without an answer: what it may have cost all the same. */ readonly usd?: number; /** It did not go: the wish has come to its most. */ readonly isAtCap?: boolean }
  | { readonly is: 'boxed'; readonly n: number; readonly answer: Answer }
  /** Everything is ended and the host goes. What was running is not over, unless it was stopped: it stands in `cutOff` the next time. */
  | { readonly is: 'end' };

const KEPT = new Set(['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', '__CF_USER_TEXT_ENCODING', 'GIMPSHOP_MODEL_CACHE', 'GIMPSHOP_OBJECT_MODEL_THREADS']);
/** All that the host may have of an environment: what it needs to find its Python and its models. */
export const deskHostEnv = (from: Readonly<Record<string, string | undefined>>): Record<string, string> => ({ ...Object.fromEntries(Object.entries(from).filter((pair): pair is [string, string] => KEPT.has(pair[0]) && pair[1] !== undefined)), PATH: '/usr/bin:/bin' });

/** The host's side of the questions to a model. */
export function askOverWire(post: (message: FromHost) => void): { readonly of: (id: string) => AskModel; readonly said: (message: Extract<ToHost, { is: 'said' }>) => void } {
  const waiting = new Map<number, (message: Extract<ToHost, { is: 'said' }>) => void>();
  let last = 0;
  return {
    of: (id) => async ({ said, ...question }, signal) => {
      const sent = await Promise.all(said.map(async (one) => (typeof one === 'string' ? one : { jpeg: new Uint8Array(await readFile(one.jpeg)) }))), n = last += 1;
      signal.throwIfAborted();
      return new Promise((done, fail) => {
        const leave = (): void => { waiting.delete(n); post({ is: 'hush', n }); fail(signal.reason as Error); };
        signal.addEventListener('abort', leave, { once: true });
        waiting.set(n, ({ answer, isAtCap = false, usd = 0, why }) => { waiting.delete(n); signal.removeEventListener('abort', leave); if (answer) done(answer); else fail(Object.assign(new Error(why ?? 'No answer came.'), { usd, isAtCap })); });
        post({ is: 'ask', n, id, question: { ...question, said: sent } });
      });
    },
    said: (message) => { waiting.get(message.n)?.(message); },
  };
}

export interface DeskHostDoor {
  /** Fails where the host went before it was ready. */
  readonly ready: Promise<HostReady>;
  /** With `stop` the processes of that job are ended from here as well: the host may be busy with a tool and hear of it only seconds later. */
  readonly call: <C extends DeskCall>(call: C, given: DeskGiven<C>) => Promise<DeskReply<C>>;
  /** The processes of every job are ended from here as well, as with `stop`. */
  readonly end: () => void;
  /** For every message of the host's. */
  readonly hear: (message: unknown) => void;
  /** The host is gone: whoever waits is told. */
  readonly lost: () => void;
}
/** Who holds the program boxes for the host. */
export interface BoxKeeper { readonly run: (box: number, does: 'start' | 'step', frame: Uint8Array) => Promise<Answer>; readonly over: (box: number, isOver: boolean) => void; readonly allOver: () => void }
const NO_BOXES: BoxKeeper = { run: () => Promise.resolve({ frame: null, failed: 'unavailable' }), over: () => undefined, allOver: () => undefined };
/** The side of whoever started the host. */
export function deskHostDoor(post: (message: ToHost) => void, { ask, boxes = NO_BOXES, onRow }: { readonly ask: (id: string, question: SentQuestion, signal: AbortSignal) => Promise<ModelAnswer>; readonly boxes?: BoxKeeper; readonly onRow: (id: string, row: AnyDeskRow, at: number) => void }): DeskHostDoor {
  const waiting = new Map<number, (reply: DeskReply<DeskCall>) => void>(), asked = new Map<number, AbortController>(), gone: DeskRefusal = { ok: false, code: 'unavailable', why: 'The desk host is gone.' };
  const processes = new Map<string, JobProcess[]>();
  let last = 0, isLost = false, come: (ready: HostReady) => void = () => undefined, fail: (error: Error) => void = () => undefined;
  const ready = new Promise<HostReady>((done, failed) => { come = done; fail = failed; });
  ready.catch(() => undefined);
  const answer = async (n: number, id: string, question: SentQuestion): Promise<void> => {
    const stop = new AbortController();
    asked.set(n, stop);
    const said = await ask(id, question, stop.signal).then((one) => ({ answer: one, why: null }), (error: unknown) => ({ answer: null, why: error instanceof Error ? error.message : String(error), usd: (error as { readonly usd?: number } | null)?.usd ?? 0, ...((error as { readonly isAtCap?: boolean } | null)?.isAtCap ? { isAtCap: true } : {}) }));
    if (asked.delete(n) && !isLost) post({ is: 'said', n, ...said });
  };
  return {
    ready,
    call: <C extends DeskCall>(call: C, given: DeskGiven<C>) => new Promise<DeskReply<C>>((done) => {
      if (isLost) { done(gone); return; }
      const n = last += 1;
      waiting.set(n, done as (reply: DeskReply<DeskCall>) => void);
      post({ is: 'call', n, call, given });
      // The word first, and then its processes: so it is stopped, and not ended by trouble.
      if (call === 'stop') void endProcesses(processes.get((given as DeskGiven<'stop'>).id) ?? []);
    }),
    end: () => { if (isLost) return; post({ is: 'end' }); for (const all of processes.values()) void endProcesses(all); },
    hear: (said) => {
      const message = said as FromHost;
      if (message.is === 'ready') come(message);
      else if (message.is === 'reply') { waiting.get(message.n)?.(message.reply); waiting.delete(message.n); }
      else if (message.is === 'row') {
        const { id, row } = message;
        if (row.is === 'process' && isJobProcess(row)) { const { pid, since } = row, others = (processes.get(id) ?? []).filter((one) => one.pid !== pid); processes.set(id, row.went === 'over' ? others : [...others, { pid, since }]); }
        if (isDeskJobOver([row])) processes.delete(id);
        onRow(id, row, message.at);
      }
      else if (message.is === 'box') { const { box, does, frame, n } = message; void boxes.run(box, does, frame).catch((): Answer => ({ frame: null, failed: 'crashed' })).then((made) => { if (!isLost) post({ is: 'boxed', n, answer: made }); }); }
      else if (message.is === 'box over') boxes.over(message.box, message.isOver);
      else if (message.is === 'ask') void answer(message.n, message.id, message.question);
      else { asked.get(message.n)?.abort(new Error('The job that asked was stopped.')); asked.delete(message.n); }
    },
    lost: () => {
      isLost = true;
      boxes.allOver();
      fail(new Error(gone.why));
      for (const done of waiting.values()) done(gone);
      for (const stop of asked.values()) stop.abort(new Error(gone.why));
      waiting.clear(); asked.clear();
    },
  };
}
