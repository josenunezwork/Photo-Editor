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
  /** What the OS can hand back. macOS `os.freemem()` alone leaves out reclaimable cache and reads far lower. */
  readonly availableBytes: number;
  readonly totalBytes: number;
}

/** Reads the idle cores over a moment, not from the load average, which still counts the command that ran just before. */
export async function readMachine(): Promise<Machine> {
  const times = () => cpus().reduce((sum, { times: t }) => ({ idle: sum.idle + t.idle, all: sum.all + t.idle + t.user + t.nice + t.sys + t.irq }), { idle: 0, all: 0 });
  const before = times();
  await delay(SAMPLE_MS);
  const after = times(), cores = availableParallelism(), all = after.all - before.all;
  return { cores, idleCores: all > 0 ? (after.idle - before.idle) / all * cores : cores,
    availableBytes: process.availableMemory?.() ?? freemem(), totalBytes: totalmem() };
}

/**
 * Leaves a quarter of the cores and an eighth of the RAM (the share the Mac app's project work takes, never under
 * 1 GiB) to everything else on the machine. Memory is a hard limit; a machine busy with other work keeps the old four.
 */
export function machineWorkerCount(machine: Machine, bytesPerWorker: number, maxWorkers: number): number {
  const kept = Math.max(1, Math.ceil(machine.cores / 4));
  const byCores = Math.max(Math.min(BUSY_WORKERS, machine.cores - 1), Math.floor(machine.idleCores) - kept);
  const byMemory = Math.floor((machine.availableBytes - Math.max(GIB, machine.totalBytes / 8)) / bytesPerWorker);
  return Math.max(1, Math.min(maxWorkers, byCores, byMemory));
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
