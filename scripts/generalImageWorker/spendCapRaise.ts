import { randomBytes } from 'node:crypto';
import {
  parseGeneralImageWorkerSpendCaps,
  type GeneralImageWorkerSpendCaps,
  type GeneralImageWorkerSpendCapsRefusal,
} from '@/lib/automation/generalImage/spendLedgerProtocol';
import { readExactDataRecord } from '@/lib/automation/core/exactData';

export const SPEND_CAP_CONFIRMATION_MS = 120_000;
/** A looping caller must not grow the ledger without end; `appendSpendCapRaise` drops confirmed raises last. */
export const MAX_SPEND_CAP_RAISES = 512;
const RAISE_EVENTS = ['requested', 'confirmed', 'refused', 'expired'] as const;

export interface SpendCapRaiseEntry {
  readonly at: number;
  readonly event: typeof RAISE_EVENTS[number];
  readonly from: GeneralImageWorkerSpendCaps;
  readonly to: GeneralImageWorkerSpendCaps;
}

export function parseSpendCapRaise(value: unknown): SpendCapRaiseEntry | null {
  const entry = readExactDataRecord(value, { required: ['at', 'event', 'from', 'to'] });
  const event = RAISE_EVENTS.find(name => name === entry?.event);
  const from = parseGeneralImageWorkerSpendCaps(entry?.from);
  const to = parseGeneralImageWorkerSpendCaps(entry?.to);
  if (!entry || !event || !from || !to || typeof entry.at !== 'number' || !Number.isSafeInteger(entry.at) || entry.at < 0) return null;
  return { at: entry.at, event, from, to };
}

function appendSpendCapRaise(raises: SpendCapRaiseEntry[], entry: SpendCapRaiseEntry): void {
  raises.push(entry);
  if (raises.length <= MAX_SPEND_CAP_RAISES) return;
  const unconfirmed = raises.findIndex(raise => raise.event !== 'confirmed');
  raises.splice(Math.max(0, unconfirmed), 1);
}

const sameCaps = (a: GeneralImageWorkerSpendCaps, b: GeneralImageWorkerSpendCaps): boolean =>
  a.sessionMicros === b.sessionMicros && a.dailyMicros === b.dailyMicros;

/**
 * Decides one caps change; null means apply it. A raise is applied only with the confirmation issued for the same old and
 * new amounts. One confirmation is open at a time, in memory only: a restart, a newer request or any applied change ends it.
 * Call it inside the ledger's serialized mutation, so `from` cannot change between the decision and the write.
 */
export function createSpendCapGate() {
  let open: Readonly<{ confirmation: string; at: number; ticks: number; from: GeneralImageWorkerSpendCaps; to: GeneralImageWorkerSpendCaps }> | null = null;
  return (
    from: GeneralImageWorkerSpendCaps,
    to: GeneralImageWorkerSpendCaps,
    confirmation: string | null,
    raises: SpendCapRaiseEntry[],
  ): GeneralImageWorkerSpendCapsRefusal | null => {
    const at = Date.now();
    const ticks = performance.now();
    const issued = open;
    // Both clocks: setting the wall clock back must not lengthen the window, and the monotonic one may stop while the Mac sleeps.
    const expired = issued !== null && (at < issued.at || at >= issued.at + SPEND_CAP_CONFIRMATION_MS
      || ticks >= issued.ticks + SPEND_CAP_CONFIRMATION_MS);
    if (expired) {
      open = null;
      appendSpendCapRaise(raises, { at, event: 'expired', from: issued.from, to: issued.to });
    }
    if (confirmation !== null) {
      const presented = issued?.confirmation === confirmation;
      if (presented) open = null;
      if (presented && expired) return { code: 'confirmation-expired' };
      // Checked even when `to` is no longer a raise: the person confirmed a change from amounts that are gone.
      const confirmed = presented && sameCaps(issued.from, from) && sameCaps(issued.to, to);
      appendSpendCapRaise(raises, { at, event: confirmed ? 'confirmed' : 'refused', from, to });
      return confirmed ? null : { code: 'confirmation-refused' };
    }
    if (to.sessionMicros <= from.sessionMicros && to.dailyMicros <= from.dailyMicros) {
      open = null;
      return null;
    }
    open = { confirmation: randomBytes(32).toString('hex'), at, ticks, from, to };
    appendSpendCapRaise(raises, { at, event: 'requested', from, to });
    return { code: 'confirmation-required', confirmation: open.confirmation, from, to };
  };
}
