/** Cuts out photos of a set side by side, as the app does with workers: here each has a process and a cut-out model of its own. */
import { fork, type ChildProcess } from 'node:child_process';
import { availableParallelism, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { KeptCut } from '@/lib/automation/askSet/keptCuts';
import type { KnowAsk } from '@/lib/automation/askSet/knowCut';
import { places, sideBySide, type SideBySide } from '@/lib/automation/askSet/sideBySide';

import { loadHandImage } from '../../../scripts/hand/io';

export const readSetPhoto = (path: string): Pixels => { const { photo: { data, height, width } } = loadHandImage(path); return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };

export interface KnowAside { readonly atOnce: SideBySide; know(path: string, ask: KnowAsk, signal: AbortSignal): Promise<KeptCut>; close(): void }
export function knowAside(masks: string): KnowAside {
  const atOnce = sideBySide(availableParallelism(), totalmem()), free: ChildProcess[] = [], all = new Set<ChildProcess>(), inTurn = places(atOnce.cuts);
  const start = (): ChildProcess => {
    const child = fork(fileURLToPath(new URL('../../../node_modules/vite-node/vite-node.mjs', import.meta.url)), [fileURLToPath(new URL('./knowChild.ts', import.meta.url)), '--', masks], { serialization: 'advanced', env: { ...process.env, GIMPSHOP_OBJECT_MODEL_THREADS: atOnce.threads.toString() } });
    all.add(child);
    return child;
  };
  return {
    atOnce,
    know: (path, ask, signal) => inTurn(async () => {
      signal.throwIfAborted();
      const waiting = free.pop(), child = waiting ?? start(), hear = <T>(): Promise<T> => new Promise((resolve, reject) => {
        const gone = (): void => { all.delete(child); reject(new Error('The process that cuts out has ended.')); };
        child.once('exit', gone);
        child.once('message', (said) => { child.off('exit', gone); resolve(said as T); });
      });
      if (!waiting) await hear();
      const said = hear<{ kept?: KeptCut; why?: string }>();
      child.send({ ask, path });
      const { kept, why } = await said;
      free.push(child);
      if (!kept) throw new Error(why);
      return kept;
    }),
    close: () => { for (const child of all) child.disconnect(); },
  };
}
