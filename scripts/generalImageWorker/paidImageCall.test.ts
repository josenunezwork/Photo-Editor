import { describe, expect, it, vi } from 'vitest';
import { MAX_SANE_IMAGE_CHARGE_MICROS } from '@/lib/automation/generalImage/spendLedgerProtocol';
import type { GeneralImageImageReceipt, GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { ImageServiceFailure } from './imageServiceFailure';
import { createPaidImageCallRunner } from './paidImageCall';

const VALID_RESULT: GeneralImageServiceResult = {
  pixels: { width: 1, height: 1, rgbaBase64: 'AQID/w==' },
  summary: 'ok',
  measurements: {},
  chargedMicros: 47_000,
  reservedMicros: 1_500_000,
  costStatus: 'actual',
  usage: {
    textInputTokens: 100,
    imageInputTokens: 200,
    cachedTextInputTokens: 0,
    cachedImageInputTokens: 0,
    imageOutputTokens: 1_120,
  },
};

describe('PaidImageCallRunner (Rulings 3, 6, 7)', () => {
  it('Ruling 3: refuses dispatch and releases a queued hold as notSent when a prior overage put the assignment over budget', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-1', 6_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);

    const runId = await runner.reserveSingle({ assignmentId: 'asg-1', taskId: 't-1', reservedMicros: 1_500_000 });
    const opts = await runner.reserveMany({ assignmentId: 'asg-1', taskId: 't-2', count: 3, reservedMicrosPerCall: 1_500_000 });
    expect(runId).toBeTruthy();
    expect(opts).toHaveLength(3);

    // Running call settles at $2.100001 (overage!).
    const runOutcome = await runner.dispatchReserved({
      reservationId: runId!,
      reservedMicros: 1_500_000,
      signal: new AbortController().signal,
      dispatch: async () => ({ ...VALID_RESULT, chargedMicros: 2_100_001 }),
    });
    expect(runOutcome.kind).toBe('ok');

    // Option 1 must NOT invoke dispatch because $2.100001 + $4.50 > $6.00.
    const spyOpt1 = vi.fn(async () => VALID_RESULT);
    const opt1Outcome = await runner.dispatchReserved({
      reservationId: opts![0]!,
      reservedMicros: 1_500_000,
      signal: new AbortController().signal,
      dispatch: spyOpt1,
    });
    expect(spyOpt1).not.toHaveBeenCalled();
    expect(opt1Outcome.kind).toBe('notSent');
    expect(ledger.get(opts![0]!)?.status).toBe('released');

    // Options 2 and 3 now fit ($2.100001 + $3.00 <= $6.00).
    const opt2Outcome = await runner.dispatchReserved({
      reservationId: opts![1]!,
      reservedMicros: 1_500_000,
      signal: new AbortController().signal,
      dispatch: async () => VALID_RESULT,
    });
    expect(opt2Outcome.kind).toBe('ok');
  });

  it.each([
    ['negative', -1_000_000],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['non-integer', 47_000.5],
    ['over-sane-cap', MAX_SANE_IMAGE_CHARGE_MICROS + 1],
  ])('Ruling 6: treats malformed failure receipt (%s) as no usable usage, settles at pricing figure estimated, and flags invalidUsageFlag', async (_label, badMicros) => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-bad', 2_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);

    const resId = await runner.reserveSingle({ assignmentId: 'asg-bad', taskId: 't-1', reservedMicros: 1_500_000 });
    expect(resId).toBeTruthy();

    const badReceipt = {
      chargedMicros: badMicros,
      costStatus: 'actual' as const,
      reservedMicros: 1_500_000,
      usage: VALID_RESULT.usage,
    } as GeneralImageImageReceipt;

    const outcome = await runner.dispatchReserved({
      reservationId: resId!,
      reservedMicros: 1_500_000,
      pricingMicros: 795_456,
      signal: new AbortController().signal,
      dispatch: async () => {
        throw new ImageServiceFailure('unknown', 'sent', 'Upstream error with corrupt usage', undefined, undefined, badReceipt);
      },
    });

    expect(outcome.kind).toBe('failed-settled');
    if (outcome.kind === 'failed-settled') {
      expect(outcome.estimated).toBe(true);
      expect(outcome.receipt.chargedMicros).toBe(795_456);
      expect(outcome.receipt.costStatus).toBe('upper-bound');
      expect(outcome.record?.invalidUsageFlag).toBe(true);
    }
    const snap = ledger.assignmentSnapshot('asg-bad');
    expect(Number.isFinite(snap.remainingMicros)).toBe(true);
    expect(snap.settledMicros).toBe(795_456);
    expect(snap.remainingMicros).toBe(2_000_000 - 795_456);
    // Balance cannot rise or admit another $1.50 hold under $2.00!
    expect(await runner.reserveSingle({ assignmentId: 'asg-bad', taskId: 't-2', reservedMicros: 1_500_000 })).toBeNull();
  });

  it('Ruling 7: settles sent failures without usage at the request pricing figure (not the hold), labelled estimated', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-pricing', 2_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 5_000);

    const resId = await runner.reserveSingle({ assignmentId: 'asg-pricing', taskId: 't-1', reservedMicros: 1_500_000 });
    const outcome = await runner.dispatchReserved({
      reservationId: resId!,
      reservedMicros: 1_500_000,
      pricingMicros: 795_456,
      signal: new AbortController().signal,
      dispatch: async () => {
        throw new ImageServiceFailure('unknown', 'sent', 'HTTP 500 without usage');
      },
    });
    expect(outcome.kind).toBe('failed-settled');
    if (outcome.kind === 'failed-settled') {
      expect(outcome.estimated).toBe(true);
      expect(outcome.receipt.chargedMicros).toBe(795_456);
      expect(outcome.receipt.costStatus).toBe('upper-bound');
    }
    expect(ledger.assignmentSnapshot('asg-pricing').settledMicros).toBe(795_456);
  });
});
