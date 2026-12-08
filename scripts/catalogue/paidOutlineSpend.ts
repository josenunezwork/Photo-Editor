import { open, readFile } from 'node:fs/promises';
import { isRecord } from '@/lib/guards';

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

const tokens = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * Nano Banana 3 standard rates, per million tokens: $1.50 input, $7.50 text and thinking output, $30 image output; one
 * 1K image is 1,120 tokens ($0.0336). STAND-IN for the `gemini-nano-banana-3` row of `imagePrices.ts` on the unlanded
 * cx/banana3 branch (source and review date are recorded there): once that lands, build this object from that row and
 * delete these numbers. The reservation allows 2,048 input tokens (one 1K carrier and the prompt measured near 1,100),
 * the image, and 4,096 thinking tokens at `thinking_level: medium`.
 */
export const NANO_BANANA_3_OUTLINE_PRICING: PaidOutlinePricing = Object.freeze({
  reserve: (model: string) => model === 'gemini-nano-banana-3' ? Math.ceil(2048 * 1.5 + 33_600 + 4096 * 7.5) : null,
  actual: (model: string, usage: unknown) => {
    if (model !== 'gemini-nano-banana-3' || !isRecord(usage)) return null;
    const { total_input_tokens: input, total_output_tokens: output, total_thought_tokens: thought = 0 } = usage;
    if (!tokens(input) || !tokens(output) || !tokens(thought)) return null;
    // Only output the reply itself classifies as text gets the text rate; anything unclassified is charged as image.
    const text = Array.isArray(usage.output_tokens_by_modality)
      ? usage.output_tokens_by_modality.reduce<number>((sum, part) => sum
        + (isRecord(part) && part.modality === 'text' && tokens(part.tokens) ? part.tokens : 0), 0) : 0;
    if (text > output) return null;
    return Math.ceil(input * 1.5 + (output - text) * 30 + (text + thought) * 7.5);
  },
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
  close(): Promise<void>;
}

/**
 * Opens (or creates) the ledger. Earlier runs count against this run's cap, so a rerun cannot spend the cap twice; a
 * reservation left open by an interrupted run stays charged in full because the provider may have billed it.
 */
export async function openPaidOutlineLedger(path: string, capMicros: number): Promise<PaidOutlineLedger> {
  if (!Number.isSafeInteger(capMicros) || capMicros < 1) throw new Error('Invalid paid outline spend cap.');
  const file = await open(path, 'a', 0o600);
  const open_ = new Map<string, number>();
  let settled = 0;
  let queue: Promise<void> = Promise.resolve();
  const apply = (entry: LedgerEntry) => {
    if (typeof entry.id !== 'string' || !Number.isSafeInteger(entry.micros) || entry.micros < 0) throw new Error('Invalid paid outline ledger entry.');
    if (entry.event === 'reserved' && !open_.has(entry.id)) open_.set(entry.id, entry.micros);
    else if (entry.event === 'settled' && open_.has(entry.id)) { open_.delete(entry.id); settled += entry.micros; }
    else throw new Error('Invalid paid outline ledger sequence.');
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
  return {
    committedMicros: committed,
    async reserve(id, micros) {
      if (!Number.isSafeInteger(micros) || micros < 1) throw new Error('Invalid paid outline reservation.');
      // Checked and applied in one synchronous step, so concurrent calls cannot both take the last of the cap.
      if (open_.has(id) || committed() + micros > capMicros) return false;
      await append({ event: 'reserved', id, micros, capMicros, at: new Date().toISOString() });
      return true;
    },
    async settle(id, micros, status, usage) {
      await append({ event: 'settled', id, micros, capMicros, at: new Date().toISOString(), status, ...(usage === undefined ? {} : { usage }) });
    },
    close: async () => { await queue.catch(() => undefined); await file.close(); },
  };
}
