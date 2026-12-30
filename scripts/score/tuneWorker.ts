import { createRequire } from 'node:module';
import { getPriority, setPriority } from 'node:os';
import type { Area, Outcome, Part } from './tuneKnobs';

export interface Order { readonly id: number; readonly part: Part; readonly cases: readonly number[]; readonly settings: readonly Readonly<Record<string, number>>[] }
export interface Answer { readonly id: number; readonly outcomes: readonly (readonly Outcome[])[] }

if (getPriority() < 15) setPriority(15);
const ready = new Map<string, unknown>(), kept = new Map<string, unknown>();
let load: ((turned: Readonly<Record<string, number>>) => Area) | null = null;
process.on('message', (message: { code: string } | Order) => {
  if ('code' in message) {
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
  if (process.connected) process.send!({ id: message.id, outcomes } satisfies Answer, () => undefined);
});
process.on('disconnect', () => process.exit(0));
