/** What the fine edge asks of this Mac: whether its networks are here, whether there is room for them now, and their work. Nothing is fetched here and nothing is sent. */
import { execFile, spawn } from 'node:child_process';
import { release, totalmem } from 'node:os';
import { join } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';

import { messageReader, writtenMessage } from '../../pydesk/frames';
import { deskCode, deskEnv, lacksDesk } from '../../pydesk/lockedPython';
import { areEdgeNetworksHere, areEdgeNetworksSound, edgeFolder, helperIn } from './edgeNetworks';

export interface Drawn { readonly made: Uint8Array; /** 1 where it may differ from the mask that was given. */ readonly band: Uint8Array }
/** A test has its own. */
export interface EdgeHost {
  /** What is missing: a Mac that can run them, the Python of the desk, or the networks. Quick, and null is not yet a proof. */
  readonly lacks: () => 'mac' | 'desk' | 'networks' | null;
  readonly isSound: () => boolean;
  /** What the system can give now without laying other programs' memory on the disk. */
  readonly freeBytes: () => Promise<number>;
  /** Other large models that lie in memory now. */
  readonly others: () => Promise<number>;
  /** Null where the networks see something else than the mask does. */
  readonly draw: (photo: Pixels, mask: Uint8Array, signal: AbortSignal) => Promise<Drawn | null>;
}

/** What both processes take together, measured at 2, 12, 24 and 48 megapixels on 31 December 2026: 3.5, 3.7, 4.1 and 5.5 GB. The third is for whoever works beside them. */
const NETWORK = 3.7e9, PIXEL = 40, LEFT = 2e9;
/** A photo of 12 megapixels takes five seconds, on a Mac under full load a minute. What takes this long is not coming. */
const MOST_MS = 120_000;
/** macOS 15, by the number of its kernel. */
const LEAST_KERNEL = 24;
/** A Mac of 8 GB would never have the room. */
export const suits = ({ arch, memory, platform, system }: { readonly arch: string; readonly memory: number; readonly platform: string; readonly system: string } = { arch: process.arch, memory: totalmem(), platform: process.platform, system: release() }): boolean =>
  platform === 'darwin' && arch === 'arm64' && Number(system.split('.')[0]) >= LEAST_KERNEL && memory > 15e9;
/** In words, for whoever has another one. */
export const NEEDS = 'a Mac with Apple’s own chip, 16 GB of memory and macOS 15';
/** So long another model gets to leave the memory after it was asked to. */
const LEAVE_MS = 5_000, LOOK_MS = 250;

/** Null where there is room. `makeRoom` puts the caller's own large models to rest: two never lie in memory side by side. */
export async function lacksRoom(pixels: number, host: EdgeHost, signal: AbortSignal, makeRoom?: (() => void) | undefined): Promise<'busy' | 'full' | null> {
  let others = await host.others();
  if (others) makeRoom?.();
  for (let waited = 0; others && makeRoom && waited < LEAVE_MS; waited += LOOK_MS) {
    others = await host.others();
    if (others) await new Promise((done) => { setTimeout(done, LOOK_MS); });
    signal.throwIfAborted();
  }
  if (others) return 'busy';
  return await host.freeBytes() < NETWORK + PIXEL * pixels + LEFT ? 'full' : null;
}

const said = (command: string, args: readonly string[]): Promise<string> => new Promise((done, fail) => { execFile(command, args, { maxBuffer: 1 << 26 }, (error, out) => { if (error) fail(new Error(`${command} did not answer.`)); else done(out); }); });
/** The processes that hold one: the finder by words, the cutters and the engine's fill. The page that fills for the desk takes half a gigabyte and is none. */
const MODELS = /\b(?:sam31Native|outlineNative|lamaNative|isnetNative)\.py\b|\bstrongFinderProcess\.mjs\b/u;
/** No process of ours may reach the net, whatever its packages would like to do. */
const OFFLINE = '(version 1)(allow default)(deny network*)';
export const edgeRules = (): string => join(deskCode(), 'finer_edge.py');

/** In a process of its own, which gives all its memory back at its end. */
export function drawIn(folder: string, { data, height, width }: Pixels, mask: Uint8Array, signal: AbortSignal): Promise<Drawn | null> {
  const colors = new Uint8Array(width * height * 3);
  for (let from = 0, to = 0; to < colors.length; from += 4, to += 3) { colors[to] = data[from]!; colors[to + 1] = data[from + 1]!; colors[to + 2] = data[from + 2]!; }
  return new Promise((done, fail) => {
    signal.throwIfAborted();
    const { HOME = '', TMPDIR = '/tmp' } = process.env, env = { PATH: '/usr/bin:/bin', HOME, TMPDIR, LANG: 'en_US.UTF-8', PYTHONUTF8: '1' };
    const child = spawn('/usr/bin/sandbox-exec', ['-p', OFFLINE, join(deskEnv(), 'bin/python'), '-s', '-P', '-B', edgeRules(), helperIn(folder), folder], { env, stdio: 'pipe', detached: true });
    let beside = '', answer: Drawn | null | undefined;
    const failed = (): void => { fail(new Error(beside.trim().split('\n').at(-1) || 'The networks did not come to an end.')); };
    // All of its group, or a helper that hangs would stay in memory. Nobody waits for it: on a busy graphics chip it took two seconds to be gone.
    const end = (): void => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* It is gone. */ } failed(); }, clock = setTimeout(end, MOST_MS), isOver = (): void => { clearTimeout(clock); signal.removeEventListener('abort', end); };
    signal.addEventListener('abort', end, { once: true });
    const read = messageReader(({ is }, [made, band]) => { if (is === 'made' && made && band) answer = { made, band }; else if (is === 'other') answer = null; }, () => mask.length * 2);
    child.stdout.on('data', (piece: Buffer) => { try { read(piece); } catch (error) { beside = String(error); end(); } });
    child.stderr.setEncoding('utf8').on('data', (piece: string) => { beside = (beside + piece).slice(-2000); });
    // It may end while the photo is still being written to it; `close` says so.
    child.stdin.on('error', () => undefined);
    child.once('error', (error) => { isOver(); fail(error); });
    child.once('close', () => { isOver(); if (answer !== undefined) done(answer); else failed(); });
    for (const part of writtenMessage({ is: 'edge', width, height }, [colors, mask])) child.stdin.write(part);
    child.stdin.end();
  });
}

export const thisMac: EdgeHost = {
  lacks: () => !suits() ? 'mac' : lacksDesk() !== null ? 'desk' : areEdgeNetworksHere() ? null : 'networks',
  isSound: () => areEdgeNetworksSound(),
  freeBytes: async () => Number(await said('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level'])) / 100 * totalmem(),
  others: async () => (await said('/bin/ps', ['-axo', 'command='])).split('\n').filter((line) => MODELS.test(line)).length,
  draw: (photo, mask, signal) => drawIn(edgeFolder(), photo, mask, signal),
};
