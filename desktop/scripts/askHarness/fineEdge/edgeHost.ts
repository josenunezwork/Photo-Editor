/** What the fine edge asks of this Mac: whether its networks are here, whether there is room for them now, and their work. Nothing is fetched here and nothing is sent. */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { release, totalmem } from 'node:os';
import { join } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';

import { messageReader, writtenMessage, type Block, type Message } from '../../pydesk/frames';
import { deskCode, deskEnv, lacksDesk } from '../../pydesk/lockedPython';
import { afterWork } from '../../pydesk/workTime';
import { freeMemory } from '../freeMemory';
import { areEdgeNetworksHere, areEdgeNetworksSound, edgeFolder, helperIn } from './edgeNetworks';

export interface Drawn {
  readonly made: Uint8Array;
  /** 1 where it may differ from the mask that was given. */
  readonly band: Uint8Array;
  /** The network that looks at the whole thing sees the same one: nowhere do the two part by more than a thin strip. */
  readonly isSame: boolean;
}
export interface Undrawn {
  readonly photo: Pixels;
  readonly mask: Uint8Array;
  /** A program drew the mask, and where its line runs along no edge it was meant so. */
  readonly isOwn: boolean;
  /** Two cut-out models, or one and the light in its openings, had their say on where the thing is open: the networks open nothing else in the midst of it. */
  readonly isSettled: boolean;
}
/** A test has its own. */
export interface EdgeHost {
  /** What is missing: a Mac that can run them, the Python of the desk, or the networks. Quick, and null is not yet a proof. */
  readonly lacks: () => 'mac' | 'desk' | 'networks' | null;
  readonly isSound: () => boolean;
  /** What the system can give now without laying other programs' memory on the disk. */
  readonly freeBytes: () => number;
  /** Other large models that lie in memory now. */
  readonly others: () => Promise<number>;
  /** Null where the networks see something else than the mask does. */
  readonly draw: (asked: Undrawn, signal: AbortSignal) => Promise<Drawn | null>;
}

/** What both processes take together, measured at 2, 12, 24 and 48 megapixels on 31 December 2026: 3.5, 3.7, 4.1 and 5.5 GB. The third is for whoever works beside them. Keeping both Core ML networks warm adds ~1 GB. */
const NETWORK = 3.7e9, BOTH_NETWORKS = 4.7e9, WARM_ROOM = 1.5e9, PIXEL = 40, LEFT = 2e9;
/** Of work, and by the clock twice that at most: a photo of 12 megapixels takes five seconds, and the first one on this Mac half a minute more. What takes this long is not coming. */
const MOST_MS = 60_000, IDLE_MS = 10_000;
/** macOS 15, by the number of its kernel. */
const LEAST_KERNEL = 24;
/** A Mac of 8 GB would never have the room. */
export const suits = ({ arch, memory, platform, system }: { readonly arch: string; readonly memory: number; readonly platform: string; readonly system: string } = { arch: process.arch, memory: totalmem(), platform: process.platform, system: release() }): boolean =>
  platform === 'darwin' && arch === 'arm64' && Number(system.split('.')[0]) >= LEAST_KERNEL && memory > 15e9;
/** In words, for whoever has another one. */
export const NEEDS = 'a Mac with Apple’s own chip, 16 GB of memory and macOS 15';

/** Null where there is room. The models of this process are gone by then (largeModels.ts): what is still there is another program's. */
export async function lacksRoom(pixels: number, host: EdgeHost): Promise<'busy' | 'full' | null> {
  if (host === thisMac && exitingWorkers.size > 0) await restEdgeWorker();
  if (await host.others()) return 'busy';
  const loaded = host === thisMac ? warmLoaded() : 'none';
  const need = loaded !== 'none' ? PIXEL * pixels + LEFT : NETWORK + PIXEL * pixels + LEFT;
  if (host.freeBytes() < need) {
    if (host === thisMac && warmWorker && !warmWorker.closed) {
      await restEdgeWorker();
      return host.freeBytes() < NETWORK + PIXEL * pixels + LEFT ? 'full' : null;
    }
    return 'full';
  }
  return null;
}

const said = (command: string, args: readonly string[]): Promise<string> => new Promise((done, fail) => { execFile(command, args, { maxBuffer: 1 << 26 }, (error, out) => { if (error) fail(new Error(`${command} did not answer.`)); else done(out); }); });
/** The processes that hold one: the finder by words, the engine's cutters, its fill, and another process's fine-edge worker. A page that cuts or fills for another desk leaves within a minute, and counts by the memory it takes. */
const MODELS = /\b(?:sam31Native|outlineNative|lamaNative|isnetNative|finer_edge)\.py\b|\bstrongFinderProcess\.mjs\b/u;
/** No process of ours may reach the net, whatever its packages would like to do. */
const OFFLINE = '(version 1)(allow default)(deny network*)';
export const edgeRules = (): string => join(deskCode(), 'finer_edge.py');

type LoadedNetworks = 'none' | 'outline' | 'both';
interface WarmWorker {
  readonly child: ReturnType<typeof spawn>;
  readonly folder: string;
  readonly gone: Promise<void>;
  loaded: LoadedNetworks;
  idle?: ReturnType<typeof setTimeout>;
  waiting?: { readonly most: number; readonly done: (value: Drawn | null) => void; readonly fail: (error: Error) => void };
  beside: string;
  closed: boolean;
  exited: boolean;
}
let warmWorker: WarmWorker | null = null;
const exitingWorkers = new Set<WarmWorker>();
const warmLoaded = (): LoadedNetworks => (warmWorker && !warmWorker.closed ? warmWorker.loaded : 'none');

function holdWorker(worker: WarmWorker, isHeld: boolean): void {
  const turn = isHeld ? 'ref' : 'unref';
  worker.child[turn]();
  for (const pipe of [worker.child.stdin, worker.child.stdout, worker.child.stderr]) (pipe as unknown as { ref(): void; unref(): void } | null)?.[turn]();
}

function killWorker(worker: WarmWorker, reason?: Error): void {
  if (worker.idle) clearTimeout(worker.idle);
  if (warmWorker === worker) warmWorker = null;
  if (!worker.closed) {
    worker.closed = true;
    worker.loaded = 'none';
    if (!worker.exited) exitingWorkers.add(worker);
    holdWorker(worker, false);
    if (worker.child.pid) try { process.kill(-worker.child.pid, 'SIGKILL'); } catch { /* It is gone. */ }
  }
  const pending = worker.waiting;
  worker.waiting = undefined;
  if (pending) pending.fail(reason ?? new Error(worker.beside.trim().split('\n').at(-1) || 'The networks did not come to an end.'));
}

export async function restEdgeWorker(): Promise<void> {
  if (warmWorker) killWorker(warmWorker);
  while (exitingWorkers.size > 0) {
    const pending = [...exitingWorkers];
    for (const worker of pending) holdWorker(worker, true);
    await Promise.all(pending.map((worker) => worker.gone));
  }
}

export function endEdgeWorker(): void {
  if (warmWorker) killWorker(warmWorker);
}

process.once('exit', () => { endEdgeWorker(); });

function openWarmWorker(folder: string): WarmWorker {
  const { HOME = '', TMPDIR = '/tmp' } = process.env, env = { PATH: '/usr/bin:/bin', HOME, TMPDIR, LANG: 'en_US.UTF-8', PYTHONUTF8: '1' };
  const child = spawn('/usr/bin/sandbox-exec', ['-p', OFFLINE, join(deskEnv(), 'bin/python'), '-s', '-P', '-B', edgeRules(), helperIn(folder), folder, '--keep'], { env, stdio: 'pipe', detached: true });
  let resolveGone = (): void => undefined;
  const gone = new Promise<void>((done) => { resolveGone = done; });
  const worker: WarmWorker = { child, folder, gone, loaded: 'none', beside: '', closed: false, exited: false };
  const read = messageReader((message, blocks) => {
    const pending = worker.waiting;
    if (!pending) return;
    const { is, loaded, same } = message;
    const [made, band] = blocks;
    const answer = is === 'made' && made && band ? { made, band, isSame: same === true } : is === 'other' ? null : undefined;
    if (answer !== undefined) {
      const names = Array.isArray(loaded) ? loaded : [];
      worker.loaded = names.includes('outline') && names.includes('strands') ? 'both' : names.includes('outline') ? 'outline' : 'none';
      worker.waiting = undefined;
      pending.done(answer);
    }
  }, () => worker.waiting?.most ?? 0);
  const markGone = (error?: Error): void => {
    worker.exited = true;
    exitingWorkers.delete(worker);
    holdWorker(worker, false);
    killWorker(worker, error);
    resolveGone();
  };
  child.stdout.on('data', (piece: Buffer) => { try { read(piece); } catch (error) { worker.beside = String(error); killWorker(worker); } });
  child.stderr.setEncoding('utf8').on('data', (piece: string) => { worker.beside = (worker.beside + piece).slice(-2000); });
  child.stdin.on('error', () => undefined);
  child.once('error', (error) => { markGone(error); });
  child.once('close', () => { markGone(); });
  warmWorker = worker;
  return worker;
}

function rgbOf({ data, height, width }: Undrawn['photo']): Uint8Array {
  const colors = new Uint8Array(width * height * 3);
  for (let from = 0, to = 0; to < colors.length; from += 4, to += 3) { colors[to] = data[from]!; colors[to + 1] = data[from + 1]!; colors[to + 2] = data[from + 2]!; }
  return colors;
}

export function drawWarm(folder: string, { isOwn, isSettled, mask, photo }: Undrawn, signal: AbortSignal): Promise<Drawn | null> {
  return new Promise((done, fail) => {
    signal.throwIfAborted();
    if (warmWorker && (warmWorker.closed || warmWorker.folder !== folder)) killWorker(warmWorker);
    const worker = warmWorker ?? openWarmWorker(folder);
    if (worker.idle) { clearTimeout(worker.idle); worker.idle = undefined; }
    const keepHeadroom = worker.loaded === 'both' ? WARM_ROOM : worker.loaded === 'outline' ? (BOTH_NETWORKS - NETWORK) + WARM_ROOM : BOTH_NETWORKS;
    const keep = thisMac.freeBytes() >= keepHeadroom + PIXEL * mask.length + LEFT;
    holdWorker(worker, true);
    const cleanup = (): void => { stopClock(); signal.removeEventListener('abort', onStop); };
    const onStop = (): void => { cleanup(); killWorker(worker, signal.aborted ? signal.reason as Error : undefined); };
    const stopClock = afterWork(MOST_MS, onStop);
    signal.addEventListener('abort', onStop, { once: true });
    worker.waiting = {
      most: mask.length * 2,
      done: (value) => {
        cleanup();
        holdWorker(worker, false);
        worker.idle = setTimeout(() => { killWorker(worker); }, IDLE_MS);
        worker.idle.unref();
        done(value);
      },
      fail: (error) => { cleanup(); fail(error); },
    };
    const told = writtenMessage({ is: 'edge', width: photo.width, height: photo.height, own: isOwn, settled: isSettled, keep }, [rgbOf(photo), mask]);
    for (const part of told) worker.child.stdin!.write(part);
  });
}

/** Runs a program of the desk's Python that asks the networks in `folder`, in a process of its own, which gives all its memory back at its end. `heard` finds the answer in what it says; `most`: so many bytes may come with a line. */
function inProcess<T>(program: string, folder: string, told: readonly Uint8Array[], most: number, heard: (message: Message, blocks: readonly Block[]) => T | undefined, signal: AbortSignal): Promise<T> {
  return new Promise((done, fail) => {
    signal.throwIfAborted();
    const { HOME = '', TMPDIR = '/tmp' } = process.env, env = { PATH: '/usr/bin:/bin', HOME, TMPDIR, LANG: 'en_US.UTF-8', PYTHONUTF8: '1' };
    const child = spawn('/usr/bin/sandbox-exec', ['-p', OFFLINE, join(deskEnv(), 'bin/python'), '-s', '-P', '-B', program, helperIn(folder), folder], { env, stdio: 'pipe', detached: true });
    let beside = '', answer: T | undefined;
    const failed = (): void => { fail(new Error(beside.trim().split('\n').at(-1) || 'The networks did not come to an end.')); };
    // All of its group, or a helper that hangs would stay in memory. Nobody waits for it: on a busy graphics chip it took two seconds to be gone.
    const end = (): void => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* It is gone. */ } failed(); }, stopClock = afterWork(MOST_MS, end), isOver = (): void => { stopClock(); signal.removeEventListener('abort', end); };
    signal.addEventListener('abort', end, { once: true });
    const read = messageReader((message, blocks) => { if (answer === undefined) answer = heard(message, blocks); }, () => most);
    child.stdout.on('data', (piece: Buffer) => { try { read(piece); } catch (error) { beside = String(error); end(); } });
    child.stderr.setEncoding('utf8').on('data', (piece: string) => { beside = (beside + piece).slice(-2000); });
    // It may end while it is still being told; `close` says so.
    child.stdin.on('error', () => undefined);
    child.once('error', (error) => { isOver(); fail(error); });
    child.once('close', () => { isOver(); if (answer !== undefined) done(answer); else failed(); });
    for (const part of told) child.stdin.write(part);
    child.stdin.end();
  });
}
export function drawIn(folder: string, { isOwn, isSettled, mask, photo }: Undrawn, signal: AbortSignal): Promise<Drawn | null> {
  const told = writtenMessage({ is: 'edge', width: photo.width, height: photo.height, own: isOwn, settled: isSettled }, [rgbOf(photo), mask]);
  return inProcess<Drawn | null>(edgeRules(), folder, told, mask.length * 2, ({ is, same }, [made, band]) => (is === 'made' && made && band ? { made, band, isSame: same === true } : is === 'other' ? null : undefined), signal);
}
export interface Tried {
  /** Which of the two does not see what is there. */
  readonly wrong: readonly string[];
  /** Whether an edge came of what they see. */
  readonly isDrawn: boolean;
}
/** Shows both of them a thing that is known (desktop/python/edge_trial.py). */
export const tryIn = (folder: string, signal: AbortSignal): Promise<Tried> =>
  inProcess(join(deskCode(), 'edge_trial.py'), folder, [], 0, ({ drawn, is, wrong }) => (is === 'tried' && Array.isArray(wrong) ? { wrong: wrong.map(String), isDrawn: drawn === true } : undefined), signal);

export const thisMac: EdgeHost = {
  lacks: () => !suits() ? 'mac' : lacksDesk() !== null ? 'desk' : areEdgeNetworksHere() ? null : 'networks',
  isSound: () => areEdgeNetworksSound(),
  freeBytes: freeMemory,
  others: async () => {
    const ownPid = warmWorker && !warmWorker.closed ? warmWorker.child.pid : undefined;
    return (await said('/bin/ps', ['-axo', 'pid=,ppid=,command='])).split('\n').filter((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/u.exec(line);
      if (!match) return false;
      const pid = Number(match[1]), ppid = Number(match[2]), command = match[3]!;
      if (ownPid !== undefined && (pid === ownPid || ppid === ownPid)) return false;
      return MODELS.test(command);
    }).length;
  },
  draw: (asked, signal) => drawWarm(edgeFolder(), asked, signal),
};
/** Goes into the print of each call, or answers from before the networks came are given out for new ones. Null where they are not here. */
export function edgeName(host: Pick<EdgeHost, 'lacks'> = thisMac): string | null {
  return host.lacks() === null ? `fine edge ${createHash('sha256').update(edgeFolder()).update(readFileSync(edgeRules())).digest('hex').slice(0, 12)}` : null;
}
