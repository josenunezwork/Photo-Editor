// One on-device object model (IS-Net), with the small person model beside it, shared by a group of Method workers.
// Each worker otherwise compiles its own session, about 1.46 GB resident, so a run at --jobs 4 held four copies. Here
// one child process holds the models and answers the group's workers through the parent: a worker preprocesses its
// photo, sends the input (1x3x1024x1024 for the object model), and computes the probability plane or person mask from
// the raw output itself, so the masks are the ones its own session would give.
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { workerProgram } from '../batchBuild/built';
import { openLocalModelRunner, type LocalModelName, type LocalModelRun } from '../marketplaceBatch/localObjectModel';

/** The reason every failed shared request carries: the worker's object route then refuses as it would on a failed load. */
export const SHARED_OBJECT_MODEL_UNAVAILABLE = 'local-object-model-unavailable';
/**
 * How long one request may run once the child has compiled the model. One inference took 1.33 s on a 4000x3000
 * photo (w-memsharespike); requests wait in the parent, not the child, so this times only the one in flight.
 */
const SHARED_OBJECT_RUN_TIMEOUT_MS = 120_000;
/** The first request on a fresh child also loads the runtime and compiles (and, once per machine, downloads) the model. */
const SHARED_OBJECT_LOAD_TIMEOUT_MS = 600_000;
/** A child that dies (or is stopped for hanging) is started again this many times in a run; after that requests fail. */
const SHARED_OBJECT_RESTARTS = 1;

type ToChild = { readonly kind: 'run'; readonly id: number; readonly model: LocalModelName; readonly input: Float32Array };
type FromChild =
  | { readonly kind: 'ran'; readonly id: number; readonly output: Float32Array }
  | { readonly kind: 'failed'; readonly id: number; readonly reason: string };

/** The parent's end of the shared child; tests substitute an in-process stand-in. */
export interface SharedObjectModelChild {
  readonly connected: boolean;
  send(message: ToChild, callback: (error: Error | null) => void): unknown;
  disconnect(): void;
  kill(signal?: NodeJS.Signals): unknown;
  on(event: 'message', listener: (message: FromChild) => void): unknown;
  once(event: 'exit', listener: () => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
}

/** A line to one shared object model: a model's preprocessed input in, its raw output out. */
export interface SharedObjectModelPort {
  readonly run: LocalModelRun;
}

export interface SharedObjectModelOptions {
  readonly fork?: () => SharedObjectModelChild;
  readonly runTimeoutMs?: number;
  readonly loadTimeoutMs?: number;
  readonly restarts?: number;
}

/**
 * For every process a run starts. The terminal sends Ctrl+C to the whole process group, and a run that is asked to stop still
 * needs these to finish the photos in hand. They end when the run closes them or its process is gone.
 */
export const OWN_PROCESS_GROUP = { detached: process.platform !== 'win32' } as const;

function forkSharedObjectModel(): SharedObjectModelChild {
  const [program, ...args] = workerProgram(fileURLToPath(import.meta.url));
  return fork(program, [...args, '--shared-object-model'],
    { ...OWN_PROCESS_GROUP, serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [] }) as SharedObjectModelChild;
}

/**
 * One shared object model. The child starts on the first request, so a run whose photos never reach the object
 * route starts nothing. Requests reach the child one at a time, first come first served. A child that exits, errors
 * or overruns its timeout fails the request in flight and every queued one (each worker's object route refuses that
 * photo with `local-object-model-unavailable`, as it does when its own model cannot load); the next request starts a
 * fresh child, at most `restarts` times. `close` stops the child.
 */
export function openSharedObjectModel(options: SharedObjectModelOptions = {}): SharedObjectModelPort & { close(): Promise<void>; readonly starts: number } {
  const start = options.fork ?? forkSharedObjectModel;
  const runTimeoutMs = options.runTimeoutMs ?? SHARED_OBJECT_RUN_TIMEOUT_MS;
  const loadTimeoutMs = options.loadTimeoutMs ?? SHARED_OBJECT_LOAD_TIMEOUT_MS;
  const restarts = options.restarts ?? SHARED_OBJECT_RESTARTS;
  type Waiter = { readonly model: LocalModelName; readonly input: Float32Array; resolve(output: Float32Array): void; reject(error: Error): void };
  const queue: Waiter[] = [];
  let live = null as { child: SharedObjectModelChild; exited: Promise<void>; answered: boolean } | null;
  let flight = null as { id: number; waiter: Waiter; timer: NodeJS.Timeout } | null;
  let starts = 0, nextId = 0, closed = false;
  const unavailable = () => new Error(SHARED_OBJECT_MODEL_UNAVAILABLE);
  const failAll = () => {
    const failed = [...(flight ? [flight.waiter] : []), ...queue.splice(0)];
    if (flight) clearTimeout(flight.timer);
    flight = null;
    for (const waiter of failed) waiter.reject(unavailable());
  };
  const launch = () => {
    starts++;
    const child = start();
    let resolveExit!: () => void;
    const current = { child, answered: false, exited: new Promise<void>(resolve => { resolveExit = resolve; }) };
    const gone = () => {
      resolveExit();
      if (live !== current) return;
      live = null;
      failAll();
    };
    child.once('exit', gone);
    child.once('error', gone);
    child.on('message', message => {
      if (live !== current || !flight || flight.id !== message.id) return;
      const { waiter, timer } = flight;
      clearTimeout(timer);
      flight = null;
      current.answered = true;
      if (message.kind === 'ran') waiter.resolve(message.output); else waiter.reject(new Error(message.reason));
      pump();
    });
    return current;
  };
  const pump = () => {
    if (closed || flight || queue.length === 0) return;
    if (!live) {
      if (starts > restarts) { failAll(); return; }
      live = launch();
    }
    const current = live;
    const waiter = queue.shift()!;
    const id = ++nextId;
    const timer = setTimeout(() => {
      // A hung child is stopped; its exit fails what was waiting on it.
      if (live === current) current.child.kill('SIGKILL');
    }, current.answered ? runTimeoutMs : loadTimeoutMs);
    flight = { id, waiter, timer };
    current.child.send({ kind: 'run', id, model: waiter.model, input: waiter.input }, error => { if (error && live === current) current.child.kill('SIGKILL'); });
  };
  return {
    get starts() { return starts; },
    run(model, input) {
      return new Promise((resolve, reject) => {
        if (closed) { reject(unavailable()); return; }
        queue.push({ model, input, resolve, reject });
        pump();
      });
    },
    async close() {
      closed = true;
      const current = live;
      live = null;
      failAll();
      if (!current) return;
      if (current.child.connected) current.child.disconnect();
      const stop = setTimeout(() => current.child.kill('SIGKILL'), 5_000);
      await current.exited;
      clearTimeout(stop);
    },
  };
}

/** After `spare`, how many requests may wait behind an object-model run before a group loads a second model. */
const SPARE_OBJECT_MODEL_WAITS = 1;

/**
 * The object-model ports for a run's workers: one shared model per group of `perChild` workers (the SAM 3.1 groups),
 * each started on its group's first request and stopped by `close`.
 *
 * `spare` lets a group whose requests keep waiting load one more, for the person check, which may ask about many photos
 * of a folder: 72 photos took two workers 110-125 s on one model, 73-91 s with a spare and 67-92 s with one each.
 */
export function shareObjectModels(perChild: number, open: () => ReturnType<typeof openSharedObjectModel> = openSharedObjectModel) {
  const models: ReturnType<typeof openSharedObjectModel>[] = [];
  const ports: SharedObjectModelPort[] = [];
  let sparing = false;
  const openGroup = (): SharedObjectModelPort => {
    const start = () => { const model = open(); models.push(model); return { model, objects: 0 }; };
    const first = start();
    let second = undefined as ReturnType<typeof start> | undefined;
    let waits = 0;
    return {
      async run(model, input) {
        if (sparing && !second && first.objects > 0 && ++waits > SPARE_OBJECT_MODEL_WAITS) second = start();
        const chosen = second && second.objects < first.objects ? second : first;
        if (model === 'object') chosen.objects++;
        try { return await chosen.model.run(model, input); } finally { if (model === 'object') chosen.objects--; }
      },
    };
  };
  return {
    forWorker(index: number): SharedObjectModelPort {
      const group = Math.floor(index / Math.max(1, perChild));
      return ports[group] ??= openGroup();
    },
    spare() { sparing = true; },
    async close() { await Promise.allSettled(models.map(model => model.close())); },
  };
}

/** The child's end of its parent; `process` in a real child. */
export interface SharedObjectModelParent {
  readonly connected: boolean;
  send?(message: FromChild, callback: (error: Error | null) => void): unknown;
  on(event: 'message', listener: (message: ToChild) => void): unknown;
  once(event: 'disconnect', listener: () => void): unknown;
}

/** The child side: the local models, each compiled on its first request, answering one input at a time. */
export function serveSharedObjectModel(parent: SharedObjectModelParent, options: {
  readonly runner?: { readonly run: LocalModelRun; close(): void };
  readonly exit?: () => void;
} = {}) {
  const runner = options.runner ?? openLocalModelRunner();
  let queue: Promise<unknown> = Promise.resolve();
  const send = (message: FromChild) => { if (parent.connected) parent.send?.(message, () => undefined); };
  parent.once('disconnect', () => { runner.close(); (options.exit ?? (() => process.exit()))(); });
  parent.on('message', message => {
    if (message.kind !== 'run') return;
    const { id, model, input } = message;
    queue = queue.then(() => runner.run(model, input)).then(
      output => send({ kind: 'ran', id, output }),
      (error: unknown) => send({ kind: 'failed', id, reason: error instanceof Error ? error.message : SHARED_OBJECT_MODEL_UNAVAILABLE }),
    );
  });
}

if (process.argv.includes('--shared-object-model')) {
  serveSharedObjectModel(process as SharedObjectModelParent);
  process.once('SIGTERM', () => process.exit());
  process.once('SIGINT', () => process.exit());
}
