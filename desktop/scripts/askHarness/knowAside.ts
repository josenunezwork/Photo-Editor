/** Cuts out photos of a set side by side, as the app does with workers: here each has a process and a cut-out model of its own. */
import { fork, type ChildProcess } from 'node:child_process';
import { availableParallelism, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { KeptCut } from '@/lib/automation/askSet/keptCuts';
import type { KnowAsk } from '@/lib/automation/askSet/knowCut';
import type { SamCall } from '@/lib/automation/askSet/knowCutCalls';
import { places, sideBySide, type SideBySide } from '@/lib/automation/askSet/sideBySide';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';

import { loadHandImage } from '../../../scripts/hand/io';

export const readSetPhoto = (path: string): Pixels => { const { photo: { data, height, width } } = loadHandImage(path); return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };

export type ToChild = { readonly ask: KnowAsk; readonly path: string; readonly hasSam: boolean } | { readonly answers: number; readonly value: unknown };
export type FromChild = { readonly open: true } | { readonly kept: KeptCut; readonly by: string } | { readonly why: string } | { readonly call: number; readonly what: SamCall; readonly given: readonly unknown[] };
export interface KnowAside { readonly atOnce: SideBySide; know(path: string, ask: KnowAsk, signal: AbortSignal): Promise<KeptCut>; close(): void }
/** `made` hears by which finder each photo was cut out. */
export function knowAside(masks: string, sam: SamFinder | null = null, made: (name: string, by: string) => void = () => undefined): KnowAside {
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
      const waiting = free.pop(), child = waiting ?? start(), hear = (): Promise<Exclude<FromChild, { call: number }>> => new Promise((resolve, reject) => {
        const gone = (): void => { all.delete(child); reject(new Error('The process that cuts out has ended.')); }, listen = (said: FromChild): void => {
          if (!('call' in said)) { child.off('exit', gone); child.off('message', listen); resolve(said); return; }
          const answer = (value: unknown): void => { if (child.connected) child.send({ answers: said.call, value } satisfies ToChild); };
          (sam![said.what] as (...all: unknown[]) => Promise<unknown>)(...said.given, signal).then(answer, () => { answer(null); });
        };
        child.once('exit', gone);
        child.on('message', listen);
      });
      if (!waiting) await hear();
      const hears = hear();
      child.send({ ask, path, hasSam: sam !== null } satisfies ToChild);
      const said = await hears;
      free.push(child);
      if (!('kept' in said)) throw new Error('why' in said ? said.why : 'The process that cuts out gave no answer.');
      made(ask.name, said.by);
      return said.kept;
    }),
    close: () => { for (const child of all) child.disconnect(); },
  };
}
