/** `clearAway` in a worker of its own, so that the window never waits for a large photo; its memory goes with it. As cutTool/cutOutAside.ts. */
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';

import { clearAway } from './clearAway';
import type { ClearAsk, ClearAway, Tooled, ToolPorts } from './contract';

export type ClearHand = 'cutout' | 'fill';
export type ToClearWorker = { readonly start: { readonly ask: ClearAsk; readonly canFill: boolean } } | { readonly answers: number; readonly value: unknown } | { readonly answers: number; readonly none: boolean };
export type ToClearPage = { readonly done: Tooled<Pixels> } | { readonly failed: number | null; readonly why: string } | { readonly call: number; readonly what: ClearHand; readonly given: readonly unknown[] };

/** The part of `Worker` that is used here, so that a test can stand in for it. */
export type ClearWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
const start = (): ClearWorker | null => { try { return typeof Worker === 'function' ? new Worker(new URL('./clearAway.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { return null; } };

export const clearAwayAside = (open: () => ClearWorker | null = start): ClearAway => async (ask, ports, signal) => {
  signal.throwIfAborted();
  const worker = open();
  if (!worker) return clearAway(ask, ports, signal);
  const hands = ports as Pick<ToolPorts, 'fill' | 'cutout'> as Record<ClearHand, (...given: unknown[]) => Promise<unknown>>, errors = new Map<number, unknown>(), send = (said: ToClearWorker): void => { worker.postMessage(said); };
  let stop = (): void => undefined, hasBegun = false;
  try {
    return await new Promise((resolve, reject) => {
      stop = () => { reject(signal.reason as Error); };
      signal.addEventListener('abort', stop, { once: true });
      // One that does not start at all did nothing yet: the page does the work.
      worker.onerror = (event) => { event.preventDefault(); if (hasBegun) reject(new Error('Taking it away broke off.')); else clearAway(ask, ports, signal).then(resolve, reject); };
      worker.onmessage = ({ data }: MessageEvent<ToClearPage>) => {
        hasBegun = true;
        if ('done' in data) resolve(data.done);
        else if ('failed' in data) reject(data.failed !== null && errors.has(data.failed) ? errors.get(data.failed) as Error : new Error(data.why));
        else {
          const { call, given, what } = data;
          hands[what](...given, signal).then((value) => { if (!signal.aborted) send({ answers: call, value }); }, (error: unknown) => { errors.set(call, error); if (!signal.aborted) send({ answers: call, none: error instanceof NoAnswer }); });
        }
      };
      send({ start: { ask, canFill: ports.fill !== undefined } });
    });
  } finally { signal.removeEventListener('abort', stop); worker.terminate(); }
};
