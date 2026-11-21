/** Keep the worker slots busy while bounding how far CPU work may get ahead of ordered delivery. */
export async function runOrderedMethodBatch<Item, Slot, Result>(
  items: readonly Item[],
  slots: readonly Slot[],
  compute: (item: Item, slot: Slot, index: number) => Promise<Result>,
  deliver: (result: Result, item: Item, index: number) => void | Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  if (slots.length === 0) throw new Error('At least one method worker slot is required.');
  const idle = [...slots];
  const pending = new Map<number, Promise<{ value: Result } | { error: unknown }>>();
  const window = slots.length === 1 ? 1 : slots.length * 2;
  let next = 0;
  let delivered = 0;
  let stopped = false;

  const dispatch = () => {
    while (!stopped && idle.length > 0 && next < items.length && next < delivered + window) {
      const index = next++;
      const slot = idle.pop()!;
      const task = Promise.resolve().then(() => compute(items[index]!, slot, index)).then(
        value => {
          idle.push(slot);
          dispatch();
          return { value };
        },
        error => {
          stopped = true;
          return { error };
        },
      );
      pending.set(index, task);
    }
  };

  try {
    dispatch();
    while (delivered < items.length) {
      const result = await pending.get(delivered)!;
      if ('error' in result) throw result.error;
      await deliver(result.value, items[delivered]!, delivered);
      pending.delete(delivered++);
      dispatch();
    }
  } finally {
    stopped = true;
    // Active workers still own their inputs and child sessions until they settle.
    await Promise.all(pending.values());
  }
}
