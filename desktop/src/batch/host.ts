// Runs the command line's `catalogue:release` inside the app: the main process starts the bundled release as an Electron
// utility process, starts the workers and opens the hidden pages it asks for, and passes on its progress lines. The
// pixels never come through here: a worker talks to its parent over a port of their own, a page over loopback.
//
// - Only the bundled programs of `BATCH_PROGRAMS` are started, from the batch folder of the app.
// - The environment is a short list of names, so no provider key and no paid setting reaches a batch, and there is no
//   way here to ask for a paid outline. A saved "Best quality" yes does not count either (batchChild/programArgs.ts).
// - Stop ends the release first. Its workers then see their parent gone, close their models and exit; what is left after
//   `STOP_LIMIT_MS` is ended. Finished photos stay, and the same folders go on from there.

import type { BatchAsk, BatchPort, BatchProgram, BatchTell } from './protocol';
import { isBatchProgram } from './protocol';

export interface BatchProcess {
  readonly stderr: { on(event: 'data', listener: (chunk: Uint8Array) => void): unknown; on(event: 'end', listener: () => void): unknown } | null;
  postMessage(message: unknown, ports?: BatchPort[]): void;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  /** Asks it to end (SIGTERM). */
  kill(): boolean;
  readonly pid?: number | undefined;
}

export interface BatchPage {
  goto(url: string): Promise<unknown>;
  run(script: string): Promise<unknown>;
  close(): void;
}

export interface BatchHostDeps {
  readonly start: (program: BatchProgram, env: Readonly<Record<string, string>>) => BatchProcess;
  readonly openPage: (proxy: { readonly server: string; readonly bypass: string }) => Promise<BatchPage>;
  readonly channel: () => { readonly port1: BatchPort; readonly port2: BatchPort };
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Ends a process that did not end when asked. */
  readonly endNow: (pid: number) => void;
  readonly stopLimitMs?: number;
}

export interface BatchRun {
  /** Settles when the release and every process and page it had are gone. */
  readonly ended: Promise<BatchEnd>;
  stop(): Promise<BatchEnd>;
}

/** `exitCode` is the command line's own: 0 all released, 2 some held, 1 refused. Null when it did not get to its end. */
export interface BatchEnd { readonly exitCode: number | null; readonly stopped: boolean }

export interface BatchRequest { readonly input: string; readonly out: string; readonly jobs?: number }

const STOP_LIMIT_MS = 8000;
/** What a process wrote last can arrive after its exit; a program it started may hold the pipe open. */
const LAST_WORDS_MS = 1000;
const PASSED_ON = /^(?:HOME|USER|LOGNAME|PATH|TMPDIR|LANG|LC_ALL|GIMPSHOP_(?:MODEL_CACHE|ENGINE_SETTINGS|OBJECT_MODEL_THREADS))$/u;

export function batchEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined && PASSED_ON.test(entry[0])));
}

export function releaseArgs({ input, out, jobs }: BatchRequest): string[] {
  return ['--in', input, '--out', out, ...(jobs === undefined ? [] : ['--jobs', String(jobs), '--concurrency', String(jobs)])];
}

/** Whole lines out of chunks that end anywhere, also inside a letter. */
export function lineReader(onLine: (line: string) => void): { read(chunk: Uint8Array): void; end(): void } {
  const decoder = new TextDecoder();
  let rest = '';
  const take = (text: string) => {
    const lines = (rest + text).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) if (line.trim() !== '') onLine(line);
  };
  return { read: chunk => take(decoder.decode(chunk, { stream: true })), end: () => take(decoder.decode() + '\n') };
}

interface Live {
  readonly process: BatchProcess;
  readonly workers: Map<number, Live>;
  readonly pages: Map<number, Promise<BatchPage>>;
}

export function startBatch(request: BatchRequest, deps: BatchHostDeps, onLine: (line: string) => void): BatchRun {
  const live = new Set<Live>();
  let exitCode = null as number | null, stopped = false, stopTimer: ReturnType<typeof setTimeout> | undefined;
  let settle!: (end: BatchEnd) => void;
  const ended = new Promise<BatchEnd>(resolve => { settle = resolve; });

  const start = (program: BatchProgram, args: readonly string[], env: Readonly<Record<string, string>>, port: BatchPort | null,
    onStderr: (chunk: Uint8Array) => void, onExit: (code: number) => void): Live => {
    const child = deps.start(program, env);
    const self: Live = { process: child, workers: new Map(), pages: new Map() };
    live.add(self);
    child.stderr?.on('data', onStderr);
    const lastWords = child.stderr ? new Promise<void>(resolve => { child.stderr!.on('end', resolve); }) : Promise.resolve();
    child.on('message', message => ask(self, message as BatchAsk));
    child.on('exit', (code) => {
      void Promise.race([lastWords, new Promise<void>(resolve => { setTimeout(resolve, LAST_WORDS_MS); })]).then(() => gone(code));
    });
    const gone = (code: number) => {
      live.delete(self);
      // A page has no owner of its own: it ends with the process that asked for it.
      for (const page of self.pages.values()) void page.then(open => open.close(), () => undefined);
      onExit(code);
      if (live.size > 0) return;
      clearTimeout(stopTimer);
      settle({ exitCode, stopped });
    };
    child.postMessage({ op: 'start', program, args } satisfies BatchTell, port ? [port] : []);
    return self;
  };

  const ask = (from: Live, message: BatchAsk): void => {
    const say = (reply: BatchTell, ports?: BatchPort[]) => { if (live.has(from)) from.process.postMessage(reply, ports); };
    const answer = (call: number, work: Promise<unknown>) => {
      work.then(value => say({ op: 'answer', call, value }), (error: unknown) => say({ op: 'answer', call, error: error instanceof Error ? error.message : String(error) }));
    };
    const page = async (id: number): Promise<BatchPage> => {
      const open = from.pages.get(id);
      if (!open) throw new Error('This page is closed.');
      return open;
    };
    switch (message.op) {
      case 'fork': {
        const { id, program } = message;
        if (stopped || !isBatchProgram(program)) { say({ op: 'worker-exit', id, code: 1 }); return; }
        const { port1, port2 } = deps.channel();
        // Its parent's own variables, so names the app never passed on can only be ones the release made itself.
        from.workers.set(id, start(program, message.args, message.env, port1,
          bytes => say({ op: 'worker-stderr', id, bytes: new Uint8Array(bytes) }),
          code => { from.workers.delete(id); say({ op: 'worker-exit', id, code }); }));
        say({ op: 'forked', id }, [port2]);
        return;
      }
      case 'kill': {
        const worker = from.workers.get(message.id)?.process;
        if (message.signal === 'SIGKILL' && worker?.pid !== undefined) deps.endNow(worker.pid);
        else worker?.kill();
        return;
      }
      case 'page-open': {
        const opened = stopped ? Promise.reject<BatchPage>(new Error('The batch is stopping.')) : deps.openPage(message.proxy);
        from.pages.set(message.id, opened);
        answer(message.call, opened.then(() => undefined));
        return;
      }
      case 'page-goto': answer(message.call, page(message.id).then(open => open.goto(message.url)).then(() => undefined)); return;
      case 'page-run': answer(message.call, page(message.id).then(open => open.run(message.script))); return;
      case 'page-close': {
        const closing = page(message.id);
        from.pages.delete(message.id);
        answer(message.call, closing.then(open => open.close(), () => undefined));
        return;
      }
      case 'finished': if (from === release) { exitCode = message.exitCode; release.process.kill(); } return;
    }
  };

  const lines = lineReader(onLine);
  const release = start('releaseCli', releaseArgs(request), batchEnv(deps.env), null, chunk => lines.read(chunk), () => lines.end());

  return {
    ended,
    stop: () => {
      if (!stopped && live.size > 0) {
        stopped = true;
        if (live.has(release)) release.process.kill();
        stopTimer = setTimeout(() => { for (const { process: left } of live) if (left.pid !== undefined) deps.endNow(left.pid); }, deps.stopLimitMs ?? STOP_LIMIT_MS);
      }
      return ended;
    },
  };
}
