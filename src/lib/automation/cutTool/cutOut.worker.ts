/** Cuts a thing out away from the window: a large photo is seconds of arithmetic. Page side: `cutOutAside.ts`. */
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { preprocessForSalientObject } from '@/lib/segmentation/salientObjectModel';

import { cutOut, type FindThing } from './cutOut';
import type { AskedBack, ToPage, ToWorker } from './cutOutCalls';
import type { SmallFind } from './smallFind';

/** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
const scope = self as unknown as Worker, tell = (said: ToPage, given: Transferable[] = []): void => { scope.postMessage(said, given); };
class CallFailed extends Error { constructor(readonly call: number) { super('A call to the page failed.'); } }
const open = new Map<number, { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }>(), never = new AbortController().signal;
let calls = 0;
const back = <T>(what: AskedBack) => (...given: readonly unknown[]): Promise<T> => new Promise<unknown>((resolve, reject) => {
  open.set(calls += 1, { resolve, reject });
  // The last one is the signal: the page has its own.
  tell({ call: calls, what, given: given.slice(0, -1) }, what === 'findSmall' ? [(given[0] as Float32Array).buffer] : []);
}) as Promise<T>;
/** The photo is here: it is made small here, and the small mask as large as the photo again. Only those two go to the page and back. */
const findHere = (whole: FindThing, small: SmallFind): FindThing => async (part, signal) => {
  const { data, height, width } = part, found = await small(preprocessForSalientObject(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height), signal);
  return found ? coverAt(found, { width, height }) : whole(part, signal);
};

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if ('answers' in data) {
    const one = open.get(data.answers);
    open.delete(data.answers);
    if ('isFailed' in data) one?.reject(new CallFailed(data.answers)); else one?.resolve(data.value);
    return;
  }
  const { ask, has } = data.start, find = back<Uint8Array>('find') as FindThing, hands = { find: has.includes('findSmall') ? findHere(find, back('findSmall')) : find, ...(has.includes('byName') ? { sam: { byName: back('byName'), inBox: back('inBox') } } : {}), ...(has.includes('eye') ? { eye: back('eye') } : {}), ...(has.includes('exact') ? { exact: back('exact') } : {}) } as Pick<Parameters<typeof cutOut>[0], 'find' | 'sam' | 'eye' | 'exact'>;
  void cutOut({ ...ask, ...hands }, never).then((done) => { tell({ done }, done.ok ? [done.pixels.data.buffer] : []); }, (error: unknown) => { tell({ failed: error instanceof CallFailed ? error.call : null, why: String(error) }); });
};
