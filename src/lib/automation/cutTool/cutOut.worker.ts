/** Cuts a thing out away from the window: a large photo is seconds of arithmetic. Page side: `cutOutAside.ts`. */
import { cutOut } from './cutOut';
import type { AskedBack, ToPage, ToWorker } from './cutOutCalls';

/** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
const scope = self as unknown as Worker, tell = (said: ToPage, given: Transferable[] = []): void => { scope.postMessage(said, given); };
class CallFailed extends Error { constructor(readonly call: number) { super('A call to the page failed.'); } }
const open = new Map<number, { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }>(), never = new AbortController().signal;
let calls = 0;
const back = <T>(what: AskedBack) => (...given: readonly unknown[]): Promise<T> => new Promise<unknown>((resolve, reject) => {
  open.set(calls += 1, { resolve, reject });
  // The last one is the signal: the page has its own.
  tell({ call: calls, what, given: given.slice(0, -1) });
}) as Promise<T>;

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if ('answers' in data) {
    const one = open.get(data.answers);
    open.delete(data.answers);
    if ('isFailed' in data) one?.reject(new CallFailed(data.answers)); else one?.resolve(data.value);
    return;
  }
  const { ask, has } = data.start, hands = { find: back('find'), ...(has.includes('byName') ? { sam: { byName: back('byName'), inBox: back('inBox') } } : {}), ...(has.includes('eye') ? { eye: back('eye') } : {}), ...(has.includes('exact') ? { exact: back('exact') } : {}) } as Pick<Parameters<typeof cutOut>[0], 'find' | 'sam' | 'eye' | 'exact'>;
  void cutOut({ ...ask, ...hands }, never).then((done) => { tell({ done }, done.ok ? [done.pixels.data.buffer] : []); }, (error: unknown) => { tell({ failed: error instanceof CallFailed ? error.call : null, why: String(error) }); });
};
