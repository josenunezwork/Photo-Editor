/** The worker's half of `aside.ts`: it starts once, and asks the page for what only the page has. */
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { preprocessForSalientObject } from '@/lib/segmentation/salientObjectModel';
import type { Pixels } from '@/lib/automation/askChain/types';

import type { ToPage, ToWorker } from './aside';
import type { SmallFind } from './smallFind';

type Find = (photo: Pixels, signal: AbortSignal) => Promise<Uint8Array>;
/** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
const scope = self as unknown as Worker;
class CallFailed extends Error { constructor(readonly call: number) { super('A call to the page failed.'); } }
const open = new Map<number, { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }>();
let calls = 0;
export const back = <T>(what: string) => (...given: readonly unknown[]): Promise<T> => new Promise<unknown>((resolve, reject) => {
  open.set(calls += 1, { resolve, reject });
  // The last one is the signal: the page has its own.
  scope.postMessage({ call: calls, what, given: given.slice(0, -1) } satisfies ToPage<never>, what === 'findSmall' ? [(given[0] as Float32Array).buffer] : []);
}) as Promise<T>;
/** The photo is here: it is made small here, and the small mask as large as the photo again. Only those two go to the page and back. */
export const findHere = (has: readonly string[]): Find => {
  const whole = back<Uint8Array>('find') as Find, small = back('findSmall') as SmallFind;
  return !has.includes('findSmall') ? whole : async (part, signal) => {
    const { data, height, width } = part, found = await small(preprocessForSalientObject(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height), signal);
    return found ? coverAt(found, { width, height }) : whole(part, signal);
  };
};
export function onStart<Start, Done>(work: (start: Start) => Promise<Done>, gives: (done: Done) => Transferable[]): void {
  const tell = (said: ToPage<Done>, given: Transferable[] = []): void => { scope.postMessage(said, given); };
  scope.onmessage = ({ data }: MessageEvent<ToWorker<Start>>) => {
    if ('answers' in data) {
      const one = open.get(data.answers);
      open.delete(data.answers);
      if ('isFailed' in data) one?.reject(new CallFailed(data.answers)); else one?.resolve(data.value);
      return;
    }
    void work(data.start).then((done) => { tell({ done }, gives(done)); }, (error: unknown) => { tell({ failed: error instanceof CallFailed ? error.call : null, why: String(error) }); });
  };
}
