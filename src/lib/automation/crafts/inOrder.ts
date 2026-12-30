/**
 * Many photos side by side, as many as the memory holds, handed on strictly in order. One that fails beside others, or was
 * made while memory was short, is made again with nothing beside it; what fails alone, too, is that photo's own fault.
 */
import { isRecord } from '@/lib/guards';

const MIB = 1024 ** 2, GIB = 1024 ** 3;
/** With less than this free, what was made side by side is not trusted: a failed allocation can be swallowed and give a plainer outline. */
const SLACK = 512 * MIB;
const LOOK_MS = 100;
/** All waits for room and all repeats of a batch together; after that each next answer stands. */
const ALONE_MS = 30_000;

/** Of working photos and waiting results together. `hostProjectWorkBudget()` gives one on the Mac. */
export interface Room { readonly byteLimit: number; readonly hasRoom: (bytes: number) => boolean }

/** What one photo takes at its peak while it is worked on. */
export const workingBytes = (pixels: number): number => 64 * MIB + 64 * pixels;
/** The upper median: one camera file among shop photos must not narrow the whole batch; it waits until it fits. */
export const typicalPixels = (pixels: readonly number[]): number => [...pixels].sort((a, b) => a - b)[pixels.length >> 1] ?? 0;
/** For a browser tab. 1536 MiB is half of what held in every run of scripts/bench/poolMemory/measure.ts (2026-12-10); canvas memory escapes the heap limit. */
export function tabBytes(deviceGiB: number | null, heapBytes: number | null): number {
  return Math.min(deviceGiB !== null && deviceGiB >= 8 ? 1536 * MIB : 768 * MIB, deviceGiB !== null ? deviceGiB * GIB * 0.25 : heapBytes !== null ? heapBytes * 0.45 : 768 * MIB);
}
/** Two cores stay with the page. */
export function workersFor({ byteLimit, cores, count, pixels }: { readonly cores: number; readonly pixels: number; readonly count: number; readonly byteLimit: number }): number {
  const most = Math.max(Math.min(9, Math.max(1, Math.floor(cores / 2))), Math.min(16, cores - 2));
  return Math.max(1, Math.min(count, most, Math.floor(byteLimit / workingBytes(pixels))));
}
/** How long one photo may be silent. Generous for a cold model: a lower limit repeats healthy work. Time spent waiting for a turn or a provider must not count. */
export const mostMs = (pixels: number): number => 120_000 + 20_000 * Math.ceil(pixels / 1_000_000);

export interface Batch<T> {
  /** The first that is not kept yet: a batch that was stopped goes on here. */
  readonly from?: number;
  readonly end: number;
  readonly workers: number;
  readonly room: Room;
  /** In bytes: while it is worked on, and of what waits for its turn to be kept. */
  readonly needs: (n: number) => { readonly working: number; readonly result: number };
  /** Reads its photo itself, so that a waiting one takes no memory. */
  readonly make: (n: number, signal: AbortSignal) => Promise<T>;
  /** In order, one at a time; false ends the batch. */
  readonly keep: (n: number, made: T) => boolean | Promise<boolean>;
  /** What stands for one that failed alone, too; it may throw to end the batch. */
  readonly failed: (n: number, error: unknown) => T;
  /** False once it has paid for something: that is never done twice. */
  readonly mayRepeat?: (n: number) => boolean;
  /** Lets go of caches when memory is short. */
  readonly makeRoom?: () => void;
  readonly signal?: AbortSignal;
}
type Settled<T> = { readonly value: T } | { readonly error: unknown };

export async function inOrder<T>({ end, failed, from = 0, keep, make, makeRoom, mayRepeat = () => true, needs, room, signal, workers }: Batch<T>): Promise<void> {
  const halt = new AbortController(), stop = signal ? AbortSignal.any([signal, halt.signal]) : halt.signal, most = Math.max(1, Math.floor(workers)), slots = new Map<number, { readonly result: number; done?: Settled<T> }>();
  let next = from, starts = 0, active = 0, solos = 0, held = 0, running = 0, shorts = 0, patience = ALONE_MS;
  let wake: (() => void) | undefined, quiet: (() => void) | undefined, tail: Promise<unknown> = Promise.resolve();
  const stir = (): void => { wake?.(); wake = undefined; }, hush = (): void => { if (active === solos) { quiet?.(); quiet = undefined; } };
  const look = (): void => { if (active && !room.hasRoom(SLACK)) shorts += 1; };
  const tried = async (n: number): Promise<Settled<T>> => { try { return { value: await make(n, stop) }; } catch (error) { return { error }; } };
  const isStop = (last: Settled<T>): boolean => stop.aborted || ('error' in last && isRecord(last.error) && last.error.name === 'AbortError');

  const alone = (n: number, bytes: number): Promise<Settled<T>> => {
    solos += 1;
    hush();
    const turn = tail.then(async (): Promise<Settled<T>> => {
      if (active > solos) await new Promise<void>((go) => { quiet = go; });
      // Not Date.now(): a clock that is set back would make this wait for as long.
      const until = performance.now() + patience, isRoomy = (): boolean => room.hasRoom(bytes + SLACK);
      for (;;) {
        if (!isRoomy()) makeRoom?.();
        while (!stop.aborted && performance.now() < until && !isRoomy()) await new Promise<void>((go) => { setTimeout(go, LOOK_MS); });
        if (stop.aborted) return { error: stop.reason as unknown };
        const seen = shorts, last = await tried(n);
        look();
        if (shorts !== seen && performance.now() < until && !isStop(last) && mayRepeat(n)) continue;
        patience = Math.max(0, until - performance.now());
        return last;
      }
    }).finally(() => { solos -= 1; });
    tail = turn.catch(() => undefined);
    return turn;
  };
  const made = async (n: number, bytes: number, wasAlone: () => boolean): Promise<Settled<T>> => {
    const seen = shorts;
    let last = await tried(n);
    if (isStop(last)) return last;
    look();
    if (('error' in last || (!wasAlone() && shorts !== seen)) && mayRepeat(n)) last = await alone(n, bytes);
    return 'error' in last && !isStop(last) ? { value: failed(n, last.error) } : last;
  };
  const fill = (): void => {
    while (!stop.aborted && next < end && active < most && slots.size < most * 2) {
      const n = next, { result, working } = needs(n), bytes = result + working;
      // With nothing else in hand it starts in any case: a photo larger than the limit must be possible, too.
      if (slots.size && (solos || held + bytes > room.byteLimit || !room.hasRoom(running + bytes + SLACK))) return;
      const slot: { readonly result: number; done?: Settled<T> } = { result }, isFirst = active === 0;
      next += 1; starts += 1; active += 1; held += bytes; running += working;
      const start = starts;
      slots.set(n, slot);
      if (isFirst && !room.hasRoom(bytes + SLACK)) makeRoom?.();
      const settle = (done: Settled<T>): void => { active -= 1; held -= working; running -= working; hush(); slot.done = done; stir(); fill(); };
      void made(n, bytes, () => isFirst && starts === start).then(settle, (error: unknown) => { settle({ error }); });
    }
  };

  const clock = setInterval(look, LOOK_MS);
  stop.addEventListener('abort', stir);
  try {
    fill();
    for (let n = from; n < end; n += 1) {
      let slot = slots.get(n);
      while (!slot?.done) { stop.throwIfAborted(); await new Promise<void>((go) => { wake = go; }); slot = slots.get(n); }
      stop.throwIfAborted();
      if ('error' in slot.done) throw slot.done.error;
      if (!await keep(n, slot.done.value)) return;
      held -= slot.result;
      slots.delete(n);
      fill();
    }
  } finally {
    clearInterval(clock);
    stop.removeEventListener('abort', stir);
    halt.abort();
    slots.clear();
  }
}

/** Who works on a batch, until when, and when that was written; times by the wall clock. */
export interface Lease { readonly owner: string; readonly until: number; readonly seen: number }
/** `bumped` times lie a little ahead of the clock without any jump. */
const AHEAD_MS = 1000, GRACE_MS = 60_000;
/**
 * The lease as it stands now, to be saved when it is another one; null when the batch is free. After the clock was set back an end
 * can lie hours ahead: it is neither believed nor broken, its owner gets one more minute to renew it.
 */
export function leaseNow(lease: Lease, now: number): Lease | null {
  if (lease.seen - now > AHEAD_MS && lease.until - now > GRACE_MS) return { ...lease, until: now + GRACE_MS, seen: now };
  return lease.until > now ? lease : null;
}
