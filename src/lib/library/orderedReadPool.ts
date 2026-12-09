/**
 * Reads a list of items on a few lanes at once while the consumer takes the results strictly in input
 * order. Lanes run at most one pool's width ahead of the consumer, so one lane is exactly the serial
 * path and a stopped batch over-reads by less than a pool.
 *
 * Memory is bounded by the read-ahead window: a result is held from the moment its lane finishes until
 * the consumer takes it, and not afterwards.
 */

/** One item's result: what its lane read, the error it threw, or `halted` when the pool stopped first. */
export type PooledRead<T> = { readonly value: T } | { readonly error: unknown } | { readonly halted: true };

export interface OrderedReadPool<T> {
  /** The result for `index`. Take each index once, in ascending order. */
  take(index: number): Promise<PooledRead<T>>;
  /** Says the consumer has finished with the first `count` items, letting lanes read further ahead. */
  release(count: number): void;
  /**
   * Stops lanes claiming new items, waits for the reads in flight, and returns every value that was
   * read but never taken, so its owner can reclaim what the read stored.
   */
  stop(): Promise<T[]>;
}

export function createOrderedReadPool<T>(
  total: number,
  laneCount: number,
  read: (index: number, lane: number) => Promise<T>,
  shouldStop: () => boolean = () => false,
): OrderedReadPool<T> {
  const width = Math.max(1, Math.floor(laneCount));
  /** Read and not yet taken. */
  const ready = new Map<number, PooledRead<T>>();
  /** Taken before its lane finished. */
  const takers = new Map<number, (result: PooledRead<T>) => void>();
  /** Lanes paused at the read-ahead limit. Woken together and cleared, so the list never grows with the batch. */
  let waiting: (() => void)[] = [];
  let nextIndex = 0;
  let released = 0;
  let halt = false;
  let finished = false;

  const wakeLanes = () => {
    const woken = waiting;
    waiting = [];
    for (const resume of woken) resume();
  };

  const settle = (index: number, result: PooledRead<T>) => {
    const taker = takers.get(index);
    if (taker) {
      takers.delete(index);
      taker(result);
    } else {
      ready.set(index, result);
    }
  };

  const lane = async (laneIndex: number): Promise<void> => {
    while (!halt && !shouldStop()) {
      const index = nextIndex;
      if (index >= total) return;
      if (index >= released + width) {
        await new Promise<void>((resolve) => { waiting.push(resolve); });
        continue;
      }
      nextIndex += 1;
      try {
        settle(index, { value: await read(index, laneIndex) });
      } catch (error) {
        settle(index, { error });
      }
    }
  };

  const lanesDone = Promise.all(Array.from({ length: total === 0 ? 0 : width }, (_, laneIndex) => lane(laneIndex))).then(() => {
    finished = true;
    // Every claimed item was settled by its lane, so a taker still waiting asked for an unread item.
    for (const taker of takers.values()) taker({ halted: true });
    takers.clear();
  });

  return {
    take(index) {
      const result = ready.get(index);
      if (result) {
        ready.delete(index);
        return Promise.resolve(result);
      }
      if (finished) return Promise.resolve({ halted: true });
      return new Promise((resolve) => { takers.set(index, resolve); });
    },
    release(count) {
      released = Math.max(released, count);
      wakeLanes();
    },
    async stop() {
      halt = true;
      wakeLanes();
      await lanesDone;
      const unread: T[] = [];
      for (const result of ready.values()) {
        if ('value' in result) unread.push(result.value);
      }
      ready.clear();
      return unread;
    },
  };
}
