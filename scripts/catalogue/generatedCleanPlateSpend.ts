import { open, readFile } from 'node:fs/promises';
import {
  invokeSingleCallViaAiKeys, SINGLE_CALL_ABORT_MICROS, type SingleCallPayload, type SingleCallReply,
} from '../engine-eval/imggenCoreFlowPilot';

const HARD_CAP = 3_000_000;
type Entry = {
  readonly event: 'reserved' | 'settled'; readonly id: string; readonly micros: number;
  readonly spendCapMicros: number; readonly timestamp: string; readonly status?: string;
  readonly usage?: Readonly<Record<string, number>> | null; readonly durationMs?: number;
};

export function cleanPlateSpendCap(raw: string | undefined): number {
  if (!raw || !/^\d(?:\.\d{1,6})?$/u.test(raw)) throw new Error('Gemini clean plates require an explicit --spend-cap in USD, up to $3.');
  const micros = Math.round(Number(raw) * 1_000_000);
  if (micros < 1 || micros > HARD_CAP) throw new Error('Gemini clean-plate spend cap must be within $0.000001 and $3.');
  return micros;
}

export async function openCleanPlateLedger(path: string, cap: number) {
  if (!Number.isSafeInteger(cap) || cap < 1 || cap > HARD_CAP) throw new Error('Invalid clean-plate spend cap.');
  const file = await open(path, 'a', 0o600);
  try {
    return await loadLedger(path, cap, async (entry: Entry) => {
      await file.writeFile(JSON.stringify(entry) + '\n');
      await file.sync();
    }, () => file.close());
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function loadLedger(path: string, cap: number, append: (entry: Entry) => Promise<void>, close: () => Promise<void>) {
  const entries = (await readFile(path, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as Entry);
  const opened = new Map<string, number>();
  const attempted = new Set<string>();
  let settled = 0;
  let stopped = false;

  const apply = (entry: Entry) => {
    if (entry.spendCapMicros !== cap || !/^v2-catalogue-mask-\d{4}$/u.test(entry.id)
      || !Number.isSafeInteger(entry.micros) || entry.micros < 0) throw new Error('Invalid clean-plate ledger entry or changed cap.');
    const { id, micros } = entry;
    if (entry.event === 'reserved' && micros > 0 && !opened.size && !attempted.has(id) && !stopped && settled + micros <= cap) {
      opened.set(id, micros);
      attempted.add(id);
    } else if (entry.event === 'settled' && opened.has(id)) {
      stopped ||= micros > opened.get(id)! || micros > SINGLE_CALL_ABORT_MICROS || entry.status === 'transport-unknown'
        || entry.status === 'provider-fatal' || settled + micros > cap;
      opened.delete(id);
      settled += micros;
    } else {
      throw new Error('Invalid clean-plate reservation sequence.');
    }
  };
  for (const entry of entries) apply(entry);

  const snapshot = () => ({ capMicros: cap, settledMicros: settled,
    openReservedMicros: [...opened.values()].reduce((a, b) => a + b, 0), attempted: attempted.size, stopped });
  return {
    snapshot, close,
    async generate(id: string, quote: number, payload: SingleCallPayload,
      dispatch: (payload: SingleCallPayload) => Promise<SingleCallReply> = request => invokeSingleCallViaAiKeys('gemini', request)) {
      if (opened.size || stopped || attempted.has(id) || settled + quote > cap) return null;
      if (payload.provider !== 'gemini' || payload.imageSize !== '1K' || !Number.isSafeInteger(quote) || quote < 1) {
        throw new Error('Invalid clean-plate request or reservation.');
      }
      const record = async (details: Omit<Entry, 'id' | 'spendCapMicros' | 'timestamp'>) => {
        const entry = { ...details, id, spendCapMicros: cap, timestamp: new Date().toISOString() };
        apply(entry);
        await append(entry);
      };
      await record({ event: 'reserved', micros: quote });
      const started = performance.now();
      let reply: SingleCallReply | undefined;
      try {
        reply = await dispatch(payload);
      } catch {
        // A transport failure can occur after billing. Record the full hold and halt further dispatch.
      }
      const confirmedNoCharge = reply?.costStatus === 'no-charge-reported'
        && (reply.fatalBillingOrAuth || /^gemini-http-4\d{2}$/u.test(reply.errorReason ?? ''));
      // Accept provider-reported actual spend on both image replies and billed HTTP 200 no-image replies;
      // zero, missing or malformed charges fail closed to the upper-bound quote.
      const priced = reply?.costStatus === 'actual' && Number.isSafeInteger(reply.chargedMicros) && reply.chargedMicros > 0;
      const micros = priced ? reply!.chargedMicros : confirmedNoCharge ? 0 : quote;
      const status = !reply ? 'transport-unknown' : reply.fatalBillingOrAuth ? 'provider-fatal' : priced ? 'actual'
        : confirmedNoCharge ? 'no-charge-reported' : 'upper-bound';
      const durationMs = Math.round(performance.now() - started);
      await record({ event: 'settled', micros, status, usage: reply?.reportedUsage, durationMs });
      return { reply, micros, status, durationMs };
    },
  };
}
