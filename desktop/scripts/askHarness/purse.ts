/**
 * One purse for everything a test run pays, whoever sends it. The most a question can cost is written down before it is
 * sent and put right by its answer; so runs side by side, in one process or several, cannot pass the limit together, and
 * a question whose answer never came counts as paid.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { NoAnswer } from '@/lib/automation/askChain/types';

export type Paid = 'claude' | 'pictures';
export interface Hold { /** What it really cost, 0 when surely nothing was sent. */ settle(usd: number, facts?: Readonly<Record<string, unknown>>): void }
interface Line { readonly kind?: Paid; readonly hold?: string; readonly settles?: string; readonly usd: number }

export class Purse {
  constructor(private readonly ledger: string, private readonly most: Readonly<Record<Paid, number>>, private readonly facts: Readonly<Record<string, unknown>> = {}) {
    // Nothing is more than a limit that is no number.
    for (const [kind, usd] of Object.entries(most)) if (!(usd >= 0)) throw new Error(`The limit for ${kind} is no number.`);
    mkdirSync(dirname(ledger), { recursive: true });
  }

  /** Lines without a kind are from before there were two. */
  spent(kind: Paid): number {
    const lines = existsSync(this.ledger) ? readFileSync(this.ledger, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Line).filter((line) => (line.kind ?? 'claude') === kind) : [], settled = new Set(lines.map(({ settles }) => settles));
    return lines.reduce((sum, { hold, usd }) => sum + (hold !== undefined && settled.has(hold) ? 0 : usd), 0);
  }

  hold(kind: Paid, usd: number): Hold {
    const id = randomUUID(), write = (line: object): void => { appendFileSync(this.ledger, `${JSON.stringify({ ...this.facts, kind, ...line })}\n`); };
    write({ hold: id, usd });
    // Written first and added up after: of two at the same time each sees the other.
    if (this.spent(kind) > this.most[kind] + 1e-9) { write({ settles: id, usd: 0 }); throw Object.assign(new NoAnswer(`The limit of $${this.most[kind].toString()} for ${kind} is reached.`), { notSent: true }); }
    return { settle: (real, facts = {}) => { write({ settles: id, ...facts, usd: real }); } };
  }
}
