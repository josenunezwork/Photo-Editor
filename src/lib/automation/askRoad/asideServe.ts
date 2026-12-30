/** The worker's side of `aside.ts`. */
import { NoAnswer } from '@/lib/automation/askChain/types';

import type { FromAside, ToAside } from './aside';

class CallFailed extends Error { constructor(readonly call: number) { super('A call to the page failed.'); } }
export type Hand = <T>(what: string) => (...given: readonly unknown[]) => Promise<T>;

/** `work` gets what the page started it with, and hands that ask the page. What it gives back besides `done` moves over without a copy. */
export function serveAside<S>(work: (start: S, hand: Hand) => Promise<{ readonly done: unknown; readonly moves?: Transferable[] }>): void {
  /** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
  const scope = self as unknown as Worker, tell = (said: FromAside, moves: Transferable[] = []): void => { scope.postMessage(said, moves); };
  const open = new Map<number, { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }>();
  let calls = 0;
  const hand: Hand = <T>(what: string) => (...given: readonly unknown[]) => new Promise<unknown>((resolve, reject) => { open.set(calls += 1, { resolve, reject }); tell({ call: calls, what, given }); }) as Promise<T>;
  self.onmessage = ({ data }: MessageEvent<ToAside>) => {
    if ('answers' in data) {
      const one = open.get(data.answers);
      open.delete(data.answers);
      if ('none' in data) one?.reject(data.none ? new NoAnswer('The page had no answer.') : new CallFailed(data.answers)); else one?.resolve(data.value);
      return;
    }
    void work(data.start as S, hand).then(({ done, moves }) => { tell({ done }, moves); }, (error: unknown) => { tell({ failed: error instanceof CallFailed ? error.call : null, why: String(error) }); });
  };
}
