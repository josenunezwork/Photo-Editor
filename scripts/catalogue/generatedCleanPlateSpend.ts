import { open, readFile } from 'node:fs/promises';
import { isAllowedEmptyImageFinishReason } from '@/lib/automation/generalImage/paidActionDisclosure';
import {
  invokeSingleCallViaAiKeys, SINGLE_CALL_ABORT_MICROS, type SingleCallPayload, type SingleCallReply,
} from '../engine-eval/imggenCoreFlowPilot';
import { QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';
import { PRICE, type CropLeaves } from '../quality/cropDoor';
import { nothingLeft } from '../quality/neverSent';
import { dirname } from 'node:path';
import { machineSpendLogPath, spendCallKey, spendRunKey } from '../spendTotal/read';
import { recordSpend } from '../spendTotal/record';

const HARD_CAP = 3_000_000;
type Entry = {
  readonly event: 'reserved' | 'settled'; readonly id: string; readonly micros: number;
  readonly spendCapMicros: number; readonly timestamp: string; readonly status?: string;
  readonly attempt?: 1 | 2; readonly verifiedEmptyReply?: true;
  readonly usage?: Readonly<Record<string, number>> | null; readonly durationMs?: number;
};

export function isRetryableCleanPlateEmptyReply(reply: SingleCallReply | undefined, quote: number): boolean {
  return reply !== undefined && reply.ok === false
    && !reply.fatalBillingOrAuth && reply.errorClass === 'invalid-envelope'
    && reply.costStatus === 'actual' && Number.isSafeInteger(reply.chargedMicros)
    && reply.chargedMicros > 0 && reply.chargedMicros <= quote
    && isAllowedEmptyImageFinishReason(reply.finishReason);
}

export function cleanPlateSpendCap(raw: string | undefined): number {
  if (!raw || !/^\d(?:\.\d{1,6})?$/u.test(raw)) throw new Error('Gemini clean plates require an explicit --spend-cap in USD, up to $3.');
  const micros = Math.round(Number(raw) * 1_000_000);
  if (micros < 1 || micros > HARD_CAP) throw new Error('Gemini clean-plate spend cap must be within $0.000001 and $3.');
  return micros;
}

/** The cap binds this file only. Every hold and charge is also counted, not capped, in the shared `spendLog`. */
export async function openCleanPlateLedger(path: string, cap: number, spendLog: string | null = machineSpendLogPath()) {
  if (!Number.isSafeInteger(cap) || cap < 1 || cap > HARD_CAP) throw new Error('Invalid clean-plate spend cap.');
  const file = await open(path, 'a', 0o600);
  try {
    return await loadLedger(path, cap, async (entry: Entry) => {
      await file.writeFile(JSON.stringify(entry) + '\n');
      await file.sync();
    }, () => file.close(), spendLog);
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function loadLedger(path: string, cap: number, append: (entry: Entry) => Promise<void>, close: () => Promise<void>, spendLog: string | null) {
  const entries = (await readFile(path, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as Entry);
  const opened = new Map<string, { micros: number; attempt: 1 | 2 }>();
  const history = new Map<string, { attempts: 1 | 2; status?: string; micros?: number; verifiedEmptyReply?: true }>();
  let reservations = 0;
  let settled = 0;
  let stopped = false;

  const admits = (id: string, micros: number, attempt: 1 | 2) => {
    if (opened.size || stopped || settled + micros > cap) return false;
    const previous = history.get(id);
    return attempt === 1 ? previous === undefined : previous?.attempts === 1
      && previous.status === 'actual' && previous.micros !== undefined && previous.micros > 0
      && previous.verifiedEmptyReply === true;
  };
  const apply = (entry: Entry) => {
    if (entry.spendCapMicros !== cap || !/^v2-catalogue-mask-\d{4}$/u.test(entry.id)
      || !Number.isSafeInteger(entry.micros) || entry.micros < 0
      || (entry.attempt !== undefined && entry.attempt !== 1 && entry.attempt !== 2)) {
      throw new Error('Invalid clean-plate ledger entry or changed cap.');
    }
    const { id, micros } = entry;
    const attempt = entry.attempt ?? 1;
    const held = opened.get(id);
    if (entry.event === 'reserved' && micros > 0 && admits(id, micros, attempt)) {
      opened.set(id, { micros, attempt });
      history.set(id, { attempts: attempt });
      reservations += 1;
    } else if (entry.event === 'settled' && held && attempt === held.attempt) {
      stopped ||= micros > held.micros || micros > SINGLE_CALL_ABORT_MICROS || entry.status === 'transport-unknown'
        || entry.status === 'provider-fatal' || settled + micros > cap;
      opened.delete(id);
      settled += micros;
      history.set(id, { attempts: attempt, status: entry.status, micros, verifiedEmptyReply: entry.verifiedEmptyReply });
    } else {
      throw new Error('Invalid clean-plate reservation sequence.');
    }
  };
  for (const entry of entries) apply(entry);

  const snapshot = () => ({ capMicros: cap, settledMicros: settled,
    openReservedMicros: [...opened.values()].reduce((a, b) => a + b.micros, 0), attempted: reservations, stopped });
  return {
    snapshot, close,
    async generate(id: string, quote: number, payload: SingleCallPayload,
      dispatch: (payload: SingleCallPayload) => Promise<SingleCallReply> = request => invokeSingleCallViaAiKeys('gemini', request),
      options?: { readonly attempt?: 1 | 2; readonly leaves?: CropLeaves }) {
      const leaves = options?.leaves;
      if (QUALITY_CHOICE_ON && !leaves) throw new Error('A crop leaves only through the quality choice.');
      const attempt = options?.attempt ?? 1;
      if (attempt !== 1 && attempt !== 2) throw new Error('Invalid clean-plate request or reservation.');
      if (!admits(id, quote, attempt)) return null;
      if (payload.provider !== 'gemini' || payload.imageSize !== '1K' || !Number.isSafeInteger(quote) || quote < 1) {
        throw new Error('Invalid clean-plate request or reservation.');
      }
      if (leaves && !await leaves.ask(quote, settled)) return null;
      let reservedAt: string | undefined;
      const run = spendRunKey(dirname(path));
      const record = async (details: Omit<Entry, 'id' | 'spendCapMicros' | 'timestamp'>) => {
        const entry = { ...details, ...(attempt === 2 ? { attempt } : {}), id, spendCapMicros: cap, timestamp: new Date().toISOString() };
        apply(entry);
        reservedAt ??= entry.timestamp;
        const share = () => recordSpend(spendLog, { event: entry.status === 'transport-unknown' ? 'unconfirmed' : entry.event, tool: 'clean-plate',
          run, call: spendCallKey('clean-plate', run, id, attempt, reservedAt!), micros: entry.micros, reservedMicros: quote,
          model: payload.model, at: entry.timestamp });
        // A hold that could not be written throws here and nothing is sent, so it is not shared. A charge always is.
        if (entry.event === 'reserved') { await append(entry); await share(); }
        else try { await append(entry); } finally { await share(); }
      };
      await record({ event: 'reserved', micros: quote });
      const started = performance.now();
      let reply: SingleCallReply | undefined;
      try {
        reply = await dispatch(payload);
      } catch (error) {
        // A transport failure can occur after billing. Record the full hold and halt further dispatch.
        if (leaves && nothingLeft(error)) reply = { ok: false, chargedMicros: 0, costStatus: 'no-charge-reported', fatalBillingOrAuth: true, errorReason: 'missing-gemini-key', errorClass: 'auth' };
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
      await record({ event: 'settled', micros, status, usage: reply?.reportedUsage, durationMs,
        ...(isRetryableCleanPlateEmptyReply(reply, quote) ? { verifiedEmptyReply: true as const } : {}) });
      // A failure nobody can price may have been billed, so it is no clear answer.
      await leaves?.ended(reply?.errorReason === 'missing-gemini-key' ? 'never-left' : reply && (reply.ok || status !== 'upper-bound') ? 'answered' : 'unclear', 
        reply && !reply.ok ? reply.errorReason ?? 'no-picture' : undefined,
        reply?.ok && status === 'upper-bound' ? PRICE.unread : micros > quote || micros > SINGLE_CALL_ABORT_MICROS ? PRICE.more : undefined);
      return { reply, micros, status, durationMs };
    },
  };
}
