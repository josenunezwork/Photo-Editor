import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { availableParallelism, cpus, freemem, totalmem } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';

const GIB = 1024 ** 3;
const HEADER_BYTES = 512 * 1024;
const SAMPLE_MS = 400;
/** What every machine got before the count followed its cores. A busy machine still gets it, where memory allows. */
const BUSY_WORKERS = 4;

export interface Machine {
  readonly cores: number;
  /** Cores nothing is using now. */
  readonly idleCores: number;
  /**
   * What the OS says it can hand back. macOS `os.freemem()` alone leaves out reclaimable cache and reads far lower; this
   * figure also counts idle app memory that must first go to swap, so it reads high on a Mac that already swaps.
   */
  readonly availableBytes: number;
  /** macOS memory already moved to disk; 0 elsewhere, where the available figure leaves app memory out. */
  readonly swappedBytes: number;
  readonly totalBytes: number;
}

/** Swap in use from `sysctl vm.swapusage`. Its total is no limit: macOS adds swap files as they fill. */
export function parseSwapUsed(text: string): number {
  const match = /\bused = ([\d.]+)M\b/.exec(text);
  return match ? Number(match[1]) * 1024 ** 2 : 0;
}

function readSwapped(): Promise<number> {
  if (process.platform !== 'darwin') return Promise.resolve(0);
  return new Promise(resolve => {
    execFile('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], { timeout: 2000, env: { LC_ALL: 'C' } }, (error, stdout) => resolve(error ? 0 : parseSwapUsed(stdout)));
  });
}

/** Reads the idle cores over a moment, not from the load average, which still counts the command that ran just before. */
export async function readMachine(): Promise<Machine> {
  const times = () => cpus().reduce((sum, { times: t }) => ({ idle: sum.idle + t.idle, all: sum.all + t.idle + t.user + t.nice + t.sys + t.irq }), { idle: 0, all: 0 });
  const before = times();
  const [swappedBytes] = await Promise.all([readSwapped(), delay(SAMPLE_MS)]);
  const after = times(), cores = availableParallelism(), all = after.all - before.all;
  return { cores, idleCores: all > 0 ? (after.idle - before.idle) / all * cores : cores,
    availableBytes: process.availableMemory?.() ?? freemem(), swappedBytes, totalBytes: totalmem() };
}

/**
 * Leaves a quarter of the cores and an eighth of the RAM (the share the Mac app's project work takes, never under
 * 1 GiB) to everything else on the machine. The available memory is a hard limit. A machine busy with other
 * work keeps the old four, and one with more than a quarter of its RAM in swap (an idle
 * Mac keeps some there for days) never gets above them.
 */
export function machineWorkerCount(machine: Machine, bytesPerWorker: number, maxWorkers: number): number {
  const kept = Math.max(1, Math.ceil(machine.cores / 4));
  const byCores = Math.max(Math.min(BUSY_WORKERS, machine.cores - 1), Math.floor(machine.idleCores) - kept);
  const byMemory = Math.floor((machine.availableBytes - Math.max(GIB, machine.totalBytes / 8)) / bytesPerWorker);
  const bySwap = machine.swappedBytes > machine.totalBytes / 4 ? BUSY_WORKERS : maxWorkers;
  return Math.max(1, Math.min(maxWorkers, byCores, byMemory, bySwap));
}

/** One consistency worker: vite-node and its modules, plus 64 bytes a pixel for the one photo it holds. */
export function consistencyWorkerBytes(largestPixels: number | undefined): number {
  return largestPixels === undefined ? 5 * GIB : Math.min(5 * GIB, Math.max(2 * GIB, 1.5 * GIB + largestPixels * 64));
}

/** Pixel count of the largest photo from file headers alone; undefined if any photo cannot be probed. */
export async function largestPhotoPixels(paths: readonly string[]): Promise<number | undefined> {
  const prefix = new Uint8Array(HEADER_BYTES);
  let largest = 0;
  for (const path of paths) {
    try {
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (!info.isFile()) continue;
        const { bytesRead } = await file.read(prefix, 0, prefix.byteLength, 0);
        const size = parseImageMetadataDimensionsFromPrefix(prefix.subarray(0, bytesRead), info.size);
        if (!size) return undefined;
        largest = Math.max(largest, size.width * size.height);
      } finally { await file.close(); }
    } catch { return undefined; }
  }
  return largest || undefined;
}
