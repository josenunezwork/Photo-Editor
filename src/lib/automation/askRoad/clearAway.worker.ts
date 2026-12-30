/** Takes a thing off its ground away from the window: a large photo is seconds of arithmetic. Page side: `clearAwayAside.ts`. */
import { NoAnswer } from '@/lib/automation/askChain/types';

import { clearAway } from './clearAway';
import type { ClearHand, ToClearPage, ToClearWorker } from './clearAwayAside';
import type { ToolPorts } from './contract';

/** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
const scope = self as unknown as Worker, tell = (said: ToClearPage, given: Transferable[] = []): void => { scope.postMessage(said, given); };
class CallFailed extends Error { constructor(readonly call: number) { super('A call to the page failed.'); } }
const open = new Map<number, { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }>(), never = new AbortController().signal;
let calls = 0;
const back = <T>(what: ClearHand) => (...given: readonly unknown[]): Promise<T> => new Promise<unknown>((resolve, reject) => {
  open.set(calls += 1, { resolve, reject });
  // The last one is the signal: the page has its own.
  tell({ call: calls, what, given: given.slice(0, -1) });
}) as Promise<T>;

self.onmessage = ({ data }: MessageEvent<ToClearWorker>) => {
  if ('answers' in data) {
    const one = open.get(data.answers);
    open.delete(data.answers);
    if ('none' in data) one?.reject(data.none ? new NoAnswer('The free finder did not answer.') : new CallFailed(data.answers)); else one?.resolve(data.value);
    return;
  }
  const { ask, canFill } = data.start;
  void clearAway(ask, { cutout: back('cutout'), ...(canFill ? { fill: back('fill') } : {}) } as Pick<ToolPorts, 'cutout' | 'fill'> as ToolPorts, never).then((done) => { tell({ done }, done.ok ? [done.made.data.buffer] : []); }, (error: unknown) => { tell({ failed: error instanceof CallFailed ? error.call : null, why: String(error) }); });
};
