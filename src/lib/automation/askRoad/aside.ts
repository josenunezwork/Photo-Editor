/** Work on a large photo in a worker of its own, so that the window never waits for it; what it asks for on the way, the page does. Worker side: `asideServe.ts`. */
import { NoAnswer } from '@/lib/automation/askChain/types';

export type ToAside = { readonly start: unknown } | { readonly answers: number; readonly value: unknown } | { readonly answers: number; readonly none: boolean };
export type FromAside = { readonly done: unknown } | { readonly failed: number | null; readonly why: string } | { readonly call: number; readonly what: string; readonly given: readonly unknown[] };
/** The part of `Worker` that is used here, so that a test can stand in for it. */
export type Aside = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;

export interface AsideWork<T> {
  readonly start: unknown;
  /** What the page does for it, by name. */
  readonly hands: Readonly<Record<string, (...given: unknown[]) => Promise<unknown>>>;
  /** The same work in the page, where no worker starts. */
  readonly here: () => Promise<T>;
  readonly signal: AbortSignal;
}
export async function aside<T>(open: () => Aside | null, { hands, here, signal, start }: AsideWork<T>): Promise<T> {
  signal.throwIfAborted();
  const worker = open();
  if (!worker) return here();
  const errors = new Map<number, unknown>(), send = (said: ToAside): void => { worker.postMessage(said); };
  let stop = (): void => undefined, hasBegun = false;
  try {
    return await new Promise<T>((resolve, reject) => {
      stop = () => { reject(signal.reason as Error); };
      signal.addEventListener('abort', stop, { once: true });
      // One that does not start at all did nothing yet: the page does the work.
      worker.onerror = (event) => { event.preventDefault(); if (hasBegun) reject(new Error('The work on the photo broke off.')); else here().then(resolve, reject); };
      worker.onmessage = ({ data }: MessageEvent<FromAside>) => {
        hasBegun = true;
        if ('done' in data) resolve(data.done as T);
        else if ('failed' in data) reject(data.failed !== null && errors.has(data.failed) ? errors.get(data.failed) as Error : new Error(data.why));
        else {
          const { call, given, what } = data;
          hands[what]!(...given).then((value) => { if (!signal.aborted) send({ answers: call, value }); }, (error: unknown) => { errors.set(call, error); if (!signal.aborted) send({ answers: call, none: error instanceof NoAnswer }); });
        }
      };
      send({ start });
    });
  } finally { signal.removeEventListener('abort', stop); worker.terminate(); }
}
