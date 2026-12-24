// `node:child_process` for the command line's code in the app. Everything is Node's own, except starting a TypeScript
// worker through vite-node: the app has no Node program to run it with (the RunAsNode fuse stays off), so the main
// process starts the bundled worker as another utility process and this makes it look like the `ChildProcess` it replaces.

import { spawn as nodeSpawn, type ChildProcess, type ForkOptions, type SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { basename } from 'node:path';
import { PassThrough } from 'node:stream';
import { deserialize, serialize } from 'node:v8';

import { isBatchProgram, type BatchPort, type BatchProgram } from '../batch/protocol';
import { onTold, tell } from './control';

export * from 'node:child_process';

/** Above every real process id, so that one of these numbers never reaches a process of somebody else. */
const FIRST_PID = 1_000_000_000;
/** How long the last messages of a worker that ended may take. */
const LAST_MESSAGES_MS = 1000;
const workers = new Map<number, UtilityChild>();
let last = 0;

class UtilityChild extends EventEmitter {
  readonly pid: number;
  readonly stdin = null;
  readonly stdout = null;
  readonly stderr: PassThrough | null;
  connected = true;
  exitCode = null as number | null;
  signalCode = null as string | null;
  private port = null as BatchPort | null;
  private held: Buffer[] = [];
  private killedWith = null as string | null;
  private ended = false;

  constructor(private readonly id: number, program: BatchProgram, args: readonly string[], options: ForkOptions | SpawnOptions) {
    super();
    this.pid = FIRST_PID + id;
    this.stderr = Array.isArray(options.stdio) && options.stdio[2] === 'pipe' ? new PassThrough() : null;
    const env = Object.fromEntries(Object.entries(options.env ?? process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
    tell({ op: 'fork', id, program, args: [...args], env });
  }

  attach(port: BatchPort): void {
    if (this.ended || !this.connected) { port.postMessage(null); port.close(); return; }
    this.port = port;
    port.on('message', ({ data }) => this.emit('message', deserialize(data as Uint8Array)));
    port.on('close', () => this.lose());
    port.start();
    for (const message of this.held.splice(0)) port.postMessage(message);
  }

  send(message: unknown, callback?: (error: Error | null) => void): boolean {
    if (!this.connected) {
      const error = Object.assign(new Error('Channel closed'), { code: 'ERR_IPC_CHANNEL_CLOSED' });
      if (callback) setImmediate(callback, error);
      else setImmediate(() => this.emit('error', error));
      return false;
    }
    const bytes = serialize(message);
    if (this.port) this.port.postMessage(bytes);
    else this.held.push(bytes);
    if (callback) setImmediate(callback, null);
    return true;
  }

  disconnect(): void {
    this.port?.postMessage(null);
    this.lose();
  }

  kill(signal: string = 'SIGTERM'): boolean {
    if (this.ended) return false;
    this.killedWith = signal;
    tell({ op: 'kill', id: this.id, signal });
    return true;
  }

  wrote(bytes: Uint8Array): void {
    if (this.stderr) this.stderr.write(bytes);
    else process.stderr.write(bytes);
  }

  /** The process is gone. As in Node, what it said last comes first. */
  end(code: number): void {
    this.ended = true;
    workers.delete(this.id);
    const finish = () => {
      this.lose();
      setImmediate(() => {
        if (this.killedWith) this.signalCode = this.killedWith;
        else this.exitCode = code;
        this.stderr?.end();
        this.emit('exit', this.exitCode, this.signalCode);
        this.emit('close', this.exitCode, this.signalCode);
      });
    };
    if (!this.connected || !this.port) { finish(); return; }
    const timer = setTimeout(finish, LAST_MESSAGES_MS);
    this.once('disconnect', () => { clearTimeout(timer); finish(); });
  }

  private lose(): void {
    if (!this.connected) return;
    this.connected = false;
    this.port?.close();
    setImmediate(() => this.emit('disconnect'));
  }
}

onTold((message, [port]) => {
  if (message.op === 'forked' && port) workers.get(message.id)?.attach(port);
  else if (message.op === 'worker-stderr') workers.get(message.id)?.wrote(message.bytes);
  else if (message.op === 'worker-exit') workers.get(message.id)?.end(message.code);
});

// The code ends a worker with its whole process group, `kill(-pid)`. A utility process has none.
const processKill = process.kill.bind(process);
process.kill = (pid, signal) => {
  if (Math.abs(pid) < FIRST_PID) return processKill(pid, signal);
  const worker = workers.get(Math.abs(pid) - FIRST_PID);
  if (!worker) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
  worker.kill(typeof signal === 'string' ? signal : 'SIGTERM');
  return true;
};

function startWorker(script: string | undefined, args: readonly string[], options: ForkOptions | SpawnOptions): ChildProcess {
  const program = basename(script ?? '', '.ts');
  if (!isBatchProgram(program)) throw new Error(`The app has no worker called ${program}.`);
  const id = ++last;
  const child = new UtilityChild(id, program, args, options);
  workers.set(id, child);
  return child as unknown as ChildProcess;
}

const viaViteNode = (path: string | undefined): boolean => path !== undefined && basename(path) === 'vite-node.mjs';

export function fork(modulePath: string | URL, args: readonly string[] = [], options: ForkOptions = {}): ChildProcess {
  if (!viaViteNode(String(modulePath))) throw new Error('The app starts only its own bundled workers.');
  return startWorker(args[0], args.slice(1), options);
}

export const spawn = ((command: string, ...rest: [readonly string[], SpawnOptions]): ChildProcess => {
  const [args, options] = rest;
  if (command !== process.execPath) return nodeSpawn(command, ...rest);
  // This program is the app, not Node: started with anything else it would open a second app.
  if (!Array.isArray(args) || !viaViteNode(args[0])) throw new Error('The app starts only its own bundled workers.');
  return startWorker(args[1], args.slice(2), options ?? {});
}) as typeof nodeSpawn;
