/** The large models that a process uses. Each holds 2 to 5 GB while it is here: one works at a time, and it gives its memory back before another one comes. */
export interface LargeModel { /** Done when its memory is free. The next question starts it again. */ readonly rest: () => Promise<void> }

let isFree: Promise<unknown> = Promise.resolve(), here: LargeModel | null = null;
function inLine<T>(work: () => Promise<T>): Promise<T> { const made = isFree.then(work); isFree = made.catch(() => undefined); return made; }
async function makeRoom(coming: LargeModel | null): Promise<void> {
  const one = here;
  here = coming;
  if (one && one !== coming) await one.rest().catch(() => undefined);
}

/** `work` asks `model` and waits for no other large one in there: that would wait for ever. */
export const inTurn = <T,>(model: LargeModel, work: () => Promise<T>): Promise<T> => inLine(async () => { await makeRoom(model); return work(); });
/** For whoever brings a large model of its own: what is here gives its memory back. */
export const restModels = (): Promise<void> => inLine(() => makeRoom(null));
