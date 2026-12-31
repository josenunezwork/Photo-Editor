/** The last look's measuring in a worker of its own (`overLook.ts`), and the comparison before it in another. */
import { aside, type Aside } from './aside';
import { compared } from './finishedIn';
import { gain, lookOver, type CompareWork, type LookPort, type LookWork } from './overLook';

const open = (): Aside | null => { try { return typeof Worker === 'function' ? new Worker(new URL('./overLook.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { return null; } };
const openCompare = (): Aside | null => { try { return typeof Worker === 'function' ? new Worker(new URL('./compareGiven.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { return null; } };
export const lookAside = (start: () => Aside | null = open, begin: () => Aside | null = openCompare): LookPort => ({
  compare: (all, signal) => aside(begin, { signal, start: { compare: [all[0].map(({ bytes, height, laid, name, width }) => ({ bytes, height, name, width, ...(laid ? { laid } : {}) })), all[1], all[2], all[3]] } satisfies CompareWork, here: () => Promise.resolve(compared(...all)), hands: {} }),
  over: (over, small, large, signal) => aside(start, { signal, start: { over } satisfies LookWork, here: () => lookOver(over, small, large), hands: { small: small as never, large: large as never } }),
  gain: (one, small, signal) => aside(start, { signal, start: { gain: one } satisfies LookWork, here: () => gain(one, small), hands: { small: small as never } }),
});
