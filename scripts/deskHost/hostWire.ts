/**
 * What the desk host (host.ts) and whoever started it say to each other over the one channel between them. A call has the name and the shape of the
 * bridge's `desk.` call, so the app's main side passes it on as it is. Whatever needs a model the host asks for: it has no key and reaches nobody.
 */
import { readFile } from 'node:fs/promises';

import type { AnyDeskRow, DeskJob, DesktopChannel, DesktopDeskLack, DesktopErrorCode, DesktopRequest, DesktopResponse } from '@/lib/platform/host/desktopBridgeContract';

import type { AskModel, Question } from '../../desktop/scripts/pydesk/resultEye';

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

/** `cutOff`: jobs in the folder that were begun or waited and have no end. Each goes on where it was when it is started again as it stands here. */
export interface HostReady { readonly is: 'ready'; readonly lacks: DesktopDeskLack | null; readonly cutOff: readonly DeskJob[] }
export type FromHost =
  | HostReady
  | { readonly is: 'reply'; readonly n: number; readonly reply: DeskReply<DeskCall> }
  /** Each row of each job as it is written. `at`: which one it is, from 0. */
  | { readonly is: 'row'; readonly id: string; readonly at: number; readonly row: AnyDeskRow }
  | { readonly is: 'ask'; readonly n: number; readonly id: string; readonly question: SentQuestion }
  /** Nobody waits for that answer any more. */
  | { readonly is: 'hush'; readonly n: number };
export type ToHost =
  | { readonly is: 'call'; readonly n: number; readonly call: DeskCall; readonly given: unknown }
  | { readonly is: 'said'; readonly n: number; readonly answer: ModelAnswer | null; readonly why: string | null; /** Without an answer: what it may have cost all the same. */ readonly usd?: number }
  /** Everything is ended and the host goes. What was running is not over: it stands in `cutOff` the next time. */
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
        waiting.set(n, ({ answer, usd = 0, why }) => { waiting.delete(n); signal.removeEventListener('abort', leave); if (answer) done(answer); else fail(Object.assign(new Error(why ?? 'No answer came.'), { usd })); });
        post({ is: 'ask', n, id, question: { ...question, said: sent } });
      });
    },
    said: (message) => { waiting.get(message.n)?.(message); },
  };
}

export interface DeskHostDoor {
  /** Fails where the host went before it was ready. */
  readonly ready: Promise<HostReady>;
  readonly call: <C extends DeskCall>(call: C, given: DeskGiven<C>) => Promise<DeskReply<C>>;
  readonly end: () => void;
  /** For every message of the host's. */
  readonly hear: (message: unknown) => void;
  /** The host is gone: whoever waits is told. */
  readonly lost: () => void;
}
/** The side of whoever started the host. */
export function deskHostDoor(post: (message: ToHost) => void, { ask, onRow }: { readonly ask: (id: string, question: SentQuestion, signal: AbortSignal) => Promise<ModelAnswer>; readonly onRow: (id: string, row: AnyDeskRow, at: number) => void }): DeskHostDoor {
  const waiting = new Map<number, (reply: DeskReply<DeskCall>) => void>(), asked = new Map<number, AbortController>(), gone: DeskRefusal = { ok: false, code: 'unavailable', why: 'The desk host is gone.' };
  let last = 0, isLost = false, come: (ready: HostReady) => void = () => undefined, fail: (error: Error) => void = () => undefined;
  const ready = new Promise<HostReady>((done, failed) => { come = done; fail = failed; });
  ready.catch(() => undefined);
  const answer = async (n: number, id: string, question: SentQuestion): Promise<void> => {
    const stop = new AbortController();
    asked.set(n, stop);
    const said = await ask(id, question, stop.signal).then((one) => ({ answer: one, why: null }), (error: unknown) => ({ answer: null, why: error instanceof Error ? error.message : String(error), usd: (error as { readonly usd?: number } | null)?.usd ?? 0 }));
    if (asked.delete(n) && !isLost) post({ is: 'said', n, ...said });
  };
  return {
    ready,
    call: <C extends DeskCall>(call: C, given: DeskGiven<C>) => new Promise<DeskReply<C>>((done) => {
      if (isLost) { done(gone); return; }
      const n = last += 1;
      waiting.set(n, done as (reply: DeskReply<DeskCall>) => void);
      post({ is: 'call', n, call, given });
    }),
    end: () => { if (!isLost) post({ is: 'end' }); },
    hear: (said) => {
      const message = said as FromHost;
      if (message.is === 'ready') come(message);
      else if (message.is === 'reply') { waiting.get(message.n)?.(message.reply); waiting.delete(message.n); }
      else if (message.is === 'row') onRow(message.id, message.row, message.at);
      else if (message.is === 'ask') void answer(message.n, message.id, message.question);
      else { asked.get(message.n)?.abort(new Error('The job that asked was stopped.')); asked.delete(message.n); }
    },
    lost: () => {
      isLost = true;
      fail(new Error(gone.why));
      for (const done of waiting.values()) done(gone);
      for (const stop of asked.values()) stop.abort(new Error(gone.why));
      waiting.clear(); asked.clear();
    },
  };
}
