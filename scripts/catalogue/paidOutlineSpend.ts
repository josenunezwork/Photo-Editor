import { open, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { geminiImageActualCost, geminiRegionalLowCostBound, geminiTotalsOnlyCost } from '../generalImageWorker/imagePrices';
import { machineSpendLogPath, spendCallKey, spendRunKey, type SpendEvent } from '../spendTotal/read';
import { recordSpend } from '../spendTotal/record';

/**
 * Money for the release command's paid outline: the cap the person typed, the price of one call, and an append-only
 * ledger that reserves before a call starts and settles from the reply's own usage block. Amounts are micro-dollars.
 */

/** `--spend-cap` in USD. There is no default: a release that may send photos needs the person's own number. */
export function paidOutlineSpendCap(raw: string | undefined): number {
  if (!raw || !/^\d{1,4}(?:\.\d{1,6})?$/u.test(raw)) throw new Error('--paid-outline needs --spend-cap USD (for example --spend-cap 2.50).');
  const micros = Math.round(Number(raw) * 1_000_000);
  if (micros < 1) throw new Error('--spend-cap must be more than zero.');
  return micros;
}

export interface PaidOutlinePricing {
  /** The most one call can cost; reserved before the call starts. Null when the model has no price: nothing is sent. */
  reserve(model: string): number | null;
  /** What a reply cost, from its usage block. Null when the block cannot be priced: the reservation is charged in full. */
  actual(model: string, usage: unknown): number | null;
}

/**
 * Nano Banana 3 from the reviewed price row in `imagePrices.ts`. The reservation is that file's bound for a 1K regional
 * call at `thinking_level: medium` (two 1K images in, one out, the thinking allowance); the real cost is its
 * usage arithmetic, falling back to the totals-only price when the reply does not classify its tokens.
 */
export const NANO_BANANA_3_OUTLINE_PRICING: PaidOutlinePricing = Object.freeze({
  reserve: (model: string) => geminiRegionalLowCostBound(model, 1024, 1024, 512, 'medium', 0),
  actual: (model: string, usage: unknown) => (geminiImageActualCost(model, usage, '1K') ?? geminiTotalsOnlyCost(model, usage))?.chargedMicros ?? null,
});

export type PaidOutlineSettlement = 'actual' | 'upper-bound' | 'no-charge';
interface LedgerEntry {
  readonly event: 'reserved' | 'settled'; readonly id: string; readonly micros: number; readonly capMicros: number;
  readonly at: string; readonly status?: PaidOutlineSettlement; readonly usage?: unknown;
}

export interface PaidOutlineLedger {
  /** Settled spend plus every reservation still open (a call whose outcome was never recorded counts in full). */
  committedMicros(): number;
  /** Records the reservation and returns true, or returns false, writing nothing, when it would pass the cap. */
  reserve(id: string, micros: number): Promise<boolean>;
  settle(id: string, micros: number, status: PaidOutlineSettlement, usage?: unknown): Promise<void>;
  /** What an earlier run left on record for this photo: a call it never finished recording, or a charge above zero. */
  earlierCall(id: string): 'open' | 'charged' | null;
  /** Charges in full a reservation an earlier run left open, so a repeat has its own beside it. Both count. */
  chargeEarlier(id: string): Promise<void>;
  /** The cap the last recorded hold or charge was made under; null for a new ledger. */
  lastCapMicros(): number | null;
  close(): Promise<void>;
}

/**
 * Opens (or creates) the ledger. Earlier runs count against this run's cap, so a rerun cannot spend the cap twice; a
 * reservation left open by an interrupted run stays charged in full because the provider may have billed it.
 * The cap binds this file only. Every hold and charge is also counted, not capped, in the shared `spendLog`.
 */
export async function openPaidOutlineLedger(path: string, capMicros: number, spendLog: string | null = machineSpendLogPath()): Promise<PaidOutlineLedger> {
  if (!Number.isSafeInteger(capMicros) || capMicros < 1) throw new Error('Invalid paid outline spend cap.');
  const file = await open(path, 'a', 0o600);
  const open_ = new Map<string, number>();
  const charged = new Set<string>();
  const held = new Map<string, { at: string; micros: number }>();
  const share = (event: SpendEvent, id: string, micros: number, at: string) => recordSpend(spendLog, { event, tool: 'paid-outline', run: spendRunKey(dirname(path)),
    call: spendCallKey('paid-outline', spendRunKey(dirname(path)), id, 1, held.get(id)!.at), micros, reservedMicros: held.get(id)!.micros, at });
  let settled = 0;
  let lastCap: number | null = null;
  let queue: Promise<void> = Promise.resolve();
  const apply = (entry: LedgerEntry) => {
    if (typeof entry.id !== 'string' || !Number.isSafeInteger(entry.micros) || entry.micros < 0) throw new Error('Invalid paid outline ledger entry.');
    if (entry.event === 'reserved' && !open_.has(entry.id)) open_.set(entry.id, entry.micros);
    else if (entry.event === 'settled' && open_.has(entry.id)) { open_.delete(entry.id); settled += entry.micros; if (entry.micros > 0) charged.add(entry.id); }
    else throw new Error('Invalid paid outline ledger sequence.');
    if (Number.isSafeInteger(entry.capMicros)) lastCap = entry.capMicros;
  };
  const committed = () => settled + [...open_.values()].reduce((a, b) => a + b, 0);
  const append = (entry: LedgerEntry) => {
    apply(entry);
    queue = queue.then(async () => { await file.writeFile(JSON.stringify(entry) + '\n'); await file.sync(); });
    return queue;
  };
  try {
    for (const line of (await readFile(path, 'utf8')).split('\n').filter(Boolean)) apply(JSON.parse(line) as LedgerEntry);
  } catch (error) { await file.close(); throw error; }
  const settle: PaidOutlineLedger['settle'] = async (id, micros, status, usage) => {
    const at = new Date().toISOString();
    try { await append({ event: 'settled', id, micros, capMicros, at, status, ...(usage === undefined ? {} : { usage }) }); }
    finally { if (held.has(id)) await share('settled', id, micros, at); }
  };
  const leftOpen = new Map(open_);
  const chargedEarlier = new Set(charged);
  return {
    committedMicros: committed,
    earlierCall: id => leftOpen.has(id) ? 'open' : chargedEarlier.has(id) ? 'charged' : null,
    async chargeEarlier(id) {
      const micros = leftOpen.get(id);
      if (micros !== undefined && leftOpen.delete(id)) await settle(id, micros, 'upper-bound');
    },
    async reserve(id, micros) {
      if (!Number.isSafeInteger(micros) || micros < 1) throw new Error('Invalid paid outline reservation.');
      // Checked and applied in one synchronous step, so concurrent calls cannot both take the last of the cap.
      if (open_.has(id) || committed() + micros > capMicros) return false;
      const at = new Date().toISOString();
      held.set(id, { at, micros });
      await append({ event: 'reserved', id, micros, capMicros, at });
      await share('reserved', id, micros, at);
      return true;
    },
    settle,
    lastCapMicros: () => lastCap,
    close: async () => { await queue.catch(() => undefined); await file.close(); },
  };
}
