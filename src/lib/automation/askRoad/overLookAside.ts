/** The last look's measuring in a worker of its own (`overLook.ts`). */
import { aside, type Aside } from './aside';
import { compared } from './finishedIn';
import { gain, lookOver, type LookPort, type LookWork } from './overLook';

const open = (): Aside | null => { try { return typeof Worker === 'function' ? new Worker(new URL('./overLook.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { return null; } };
export const lookAside = (start: () => Aside | null = open): LookPort => ({
  compare: (all, signal) => aside(start, { signal, start: { compare: [all[0].map(({ bytes, height, laid, name, width }) => ({ bytes, height, name, width, ...(laid ? { laid } : {}) })), all[1], all[2], all[3]] } satisfies LookWork, here: () => Promise.resolve(compared(...all)), hands: {} }),
  over: (over, small, large, signal) => aside(start, { signal, start: { over } satisfies LookWork, here: () => lookOver(over, small, large), hands: { small: small as never, large: large as never } }),
  gain: (one, small, signal) => aside(start, { signal, start: { gain: one } satisfies LookWork, here: () => gain(one, small), hands: { small: small as never } }),
});
