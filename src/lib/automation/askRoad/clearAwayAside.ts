/** `clearAway` in a worker of its own: a large photo is seconds of arithmetic. */
import { aside, type Aside } from './aside';
import { clearAway } from './clearAway';
import type { ClearAsk, ClearAway } from './contract';

export interface ClearStart { readonly ask: ClearAsk; readonly canFill: boolean }
const open = (): Aside | null => { try { return typeof Worker === 'function' ? new Worker(new URL('./clearAway.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { return null; } };

export const clearAwayAside = (start: () => Aside | null = open): ClearAway => (ask, ports, signal) => aside(start, {
  signal, start: { ask, canFill: ports.fill !== undefined } satisfies ClearStart, here: () => clearAway(ask, ports, signal),
  hands: {
    cutout: (photo) => ports.cutout(photo as Parameters<typeof ports.cutout>[0], signal),
    fill: (part, roles) => ports.fill!(part as Parameters<NonNullable<typeof ports.fill>>[0], roles as Parameters<NonNullable<typeof ports.fill>>[1], signal),
  },
});
