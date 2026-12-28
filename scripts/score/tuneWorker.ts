/** One helper of `tune.ts`: keeps its share of the cases ready and scores them with every setting it is sent. */
import { createRequire } from 'node:module';
import { getPriority, setPriority } from 'node:os';
import type { Area, Outcome, Part } from './tuneKnobs';

export interface Order { readonly id: number; readonly part: Part; readonly cases: readonly number[]; readonly settings: readonly Readonly<Record<string, number>>[] }
export interface Answer { readonly id: number; readonly outcomes: readonly (readonly Outcome[])[] }

// Never up: a helper that already stands further back may not, and should not, move forward.
if (getPriority() < 15) setPriority(15);
const ready = new Map<string, unknown>(), kept = new Map<string, unknown>();
let load: ((turned: Readonly<Record<string, number>>) => Area) | null = null;
process.on('message', (message: { code: string } | Order) => {
  if ('code' in message) {
    // The area is loaded anew for each setting: some of its numbers are read only while it loads.
    const make = new Function('TURNED', 'KEPT', 'require', message.code) as (turned: unknown, kept: unknown, need: unknown) => Area;
    load = turned => make(turned, kept, createRequire(import.meta.url));
    return;
  }
  const outcomes = message.settings.map(setting => {
    const area = load!(setting);
    return message.cases.map(index => {
      const key = `${message.part} ${String(index)}`;
      if (!ready.has(key)) ready.set(key, area.prepare(message.part, index));
      return area.score(ready.get(key));
    });
  });
  // The tuner may have been stopped meanwhile; then nobody waits for this.
  if (process.connected) process.send!({ id: message.id, outcomes } satisfies Answer, () => undefined);
});
process.on('disconnect', () => process.exit(0));
