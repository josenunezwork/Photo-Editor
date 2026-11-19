import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import {
  MAX_SANE_IMAGE_CHARGE_MICROS,
  MAX_SPEND_SNAPSHOT_CALL_DETAILS,
  SPEND_LEDGER_UNREADABLE_MESSAGE,
  parseGeneralImageClearUnconfirmedHoldResponse,
  parseGeneralImageResetUnreadableLedgerResponse,
  parseGeneralImageSetAllowanceResponse,
  parseGeneralImageSpendCallEntry,
  parseGeneralImageSpendLedgerSnapshot,
  parseGeneralImageWorkerSpendLedgerResponse,
  serializeGeneralImageClearUnconfirmedHoldResponse,
  serializeGeneralImageResetUnreadableLedgerResponse,
  serializeGeneralImageSetAllowanceResponse,
  serializeGeneralImageSpendLedgerSnapshot,
  serializeGeneralImageWorkerSpendLedgerResponse,
  type GeneralImageSpendCallEntry,
  type GeneralImageSpendLedgerSnapshot,
} from './spendLedgerProtocol';

const USAGE = Object.freeze({
  textInputTokens: 420,
  imageInputTokens: 1_200,
  cachedTextInputTokens: 100,
  cachedImageInputTokens: 200,
  imageOutputTokens: 1_120,
});

describe('spendLedgerProtocol shared serializer and parser (Ruling 4)', () => {
  it('round-trips every receipt kind through JSON wire serialization without losing fields', () => {
    const calls: readonly GeneralImageSpendCallEntry[] = [
      // 1. Actual with usage tokens
      {
        reservationId: 'res-actual',
        assignmentId: 'asg-1',
        taskId: 'task-1',
        reservedMicros: 1_500_000,
        heldAt: 1_700_000_000_000,
        status: 'settled',
        dispatched: true,
        chargedMicros: 47_000,
        costStatus: 'actual',
        estimated: false,
        usage: USAGE,
        settledAt: 1_700_000_005_000,
      },
      // 2. Estimated (pricing bound without usage, plus invalidUsageFlag case)
      {
        reservationId: 'res-estimated',
        assignmentId: 'asg-1',
        taskId: 'task-1',
        reservedMicros: 1_500_000,
        heldAt: 1_700_000_010_000,
        status: 'settled',
        dispatched: true,
        chargedMicros: 795_456,
        costStatus: 'upper-bound',
        estimated: true,
        invalidUsageFlag: true,
        usageStatus: 'unavailable',
        settledAt: 1_700_000_015_000,
      },
      // 3. Refused (released / notSent)
      {
        reservationId: 'res-refused',
        assignmentId: 'asg-1',
        taskId: 'task-1',
        reservedMicros: 1_500_000,
        heldAt: 1_700_000_020_000,
        status: 'released',
        settledAt: 1_700_000_021_000,
      },
      // 4. Overage with usage tokens and conflict metadata
      {
        reservationId: 'res-overage',
        assignmentId: 'asg-1',
        taskId: 'task-2',
        reservedMicros: 1_500_000,
        heldAt: 1_700_000_030_000,
        status: 'settled',
        dispatched: true,
        chargedMicros: 2_100_001,
        costStatus: 'actual',
        estimated: false,
        usage: USAGE,
        overageMicros: 600_001,
        settledAt: 1_700_000_035_000,
        conflictCount: 1,
        conflictingMicros: [47_000],
        conflicts: [
          {
            chargedMicros: 47_000,
            costStatus: 'actual',
            estimated: false,
            usage: USAGE,
            recordedAt: 1_700_000_036_000,
          },
        ],
      },
      // 5. Unconfirmed hold
      {
        reservationId: 'res-unconfirmed',
        assignmentId: 'asg-1',
        taskId: 'task-2',
        reservedMicros: 1_500_000,
        heldAt: 1_700_000_040_000,
        status: 'unconfirmed',
        dispatched: true,
      },
      // 6. Cleared hold
      {
        reservationId: 'res-cleared',
        assignmentId: 'asg-1',
        taskId: 'task-2',
        reservedMicros: 1_500_000,
        heldAt: 1_700_000_050_000,
        status: 'cleared',
        dispatched: true,
        clearedAt: 1_700_000_060_000,
      },
      // 7. Held call in flight
      {
        reservationId: 'res-held',
        assignmentId: 'asg-1',
        taskId: 'task-3',
        reservedMicros: 1_500_000,
        heldAt: 1_700_000_070_000,
        status: 'held',
        dispatched: true,
      },
      // 8. Settled after clear
      {
        reservationId: 'res-settled-after-clear',
        assignmentId: 'asg-1',
        taskId: 'task-3',
        reservedMicros: 1_500_000,
        heldAt: 1_700_000_080_000,
        status: 'settled',
        dispatched: true,
        chargedMicros: 1_300_000,
        costStatus: 'actual',
        estimated: false,
        usage: USAGE,
        clearedAt: 1_700_000_085_000,
        settledAt: 1_700_000_090_000,
        settledAfterClear: true,
      },
    ];

    const snapshot: GeneralImageSpendLedgerSnapshot = {
      assignmentId: 'asg-1',
      allowanceMicros: 10_000_000,
      settledMicros: 47_000 + 795_456 + 2_100_001 + 1_300_000,
      heldMicros: 1_500_000,
      unconfirmedMicros: 1_500_000,
      unmatchedMicros: 123_457,
      remainingMicros: 10_000_000 - (47_000 + 795_456 + 2_100_001 + 1_300_000) - 1_500_000 - 1_500_000 - 123_457,
      priorSpendUnknown: true,
      calls,
      unmatched: [
        {
          reservationId: 'res-unknown',
          assignmentId: 'asg-1',
          chargedMicros: 123_457,
          costStatus: 'actual',
          estimated: false,
          usage: USAGE,
          recordedAt: 1_700_000_095_000,
        },
      ],
    };

    const serializedSnapshot = serializeGeneralImageSpendLedgerSnapshot(snapshot);
    const wireSnapshot = JSON.parse(JSON.stringify(serializedSnapshot)) as unknown;
    expect(parseGeneralImageSpendLedgerSnapshot(wireSnapshot)).toEqual(serializedSnapshot);

    const response = serializeGeneralImageWorkerSpendLedgerResponse({
      version: GENERAL_IMAGE_PROTOCOL,
      ledgerState: 'ready',
      priorSpendUnknown: true,
      assignment: serializedSnapshot,
      unconfirmed: [calls[4]!],
    });
    const wireResponse = JSON.parse(JSON.stringify(response)) as unknown;
    expect(parseGeneralImageWorkerSpendLedgerResponse(wireResponse)).toEqual(response);

    const clearResponse = serializeGeneralImageClearUnconfirmedHoldResponse({
      version: GENERAL_IMAGE_PROTOCOL,
      cleared: true,
      reservationId: 'res-unconfirmed',
      assignmentId: 'asg-1',
      ledgerState: 'ready',
      assignment: serializedSnapshot,
      unconfirmed: [],
    });
    expect(parseGeneralImageClearUnconfirmedHoldResponse(JSON.parse(JSON.stringify(clearResponse)))).toEqual(clearResponse);

    const allowanceResponse = serializeGeneralImageSetAllowanceResponse({
      version: GENERAL_IMAGE_PROTOCOL,
      assignment: serializedSnapshot,
      unconfirmed: [calls[4]!],
    });
    expect(parseGeneralImageSetAllowanceResponse(JSON.parse(JSON.stringify(allowanceResponse)))).toEqual(allowanceResponse);

    const resetResponse = serializeGeneralImageResetUnreadableLedgerResponse({
      version: GENERAL_IMAGE_PROTOCOL,
      reset: true,
      archivedPath: '/tmp/image-reservations.json.unreadable-123.bak',
      priorSpendUnknown: true,
      ledgerState: 'ready',
      unconfirmed: [],
    });
    expect(parseGeneralImageResetUnreadableLedgerResponse(JSON.parse(JSON.stringify(resetResponse)))).toEqual(resetResponse);
  });

  it('round-trips unreadable and locked ledger responses and rejects corrupt entries', () => {
    const unreadable = serializeGeneralImageWorkerSpendLedgerResponse({
      version: GENERAL_IMAGE_PROTOCOL,
      ledgerState: 'unreadable',
      ledgerMessage: SPEND_LEDGER_UNREADABLE_MESSAGE,
      assignment: null,
      unconfirmed: [],
    });
    expect(parseGeneralImageWorkerSpendLedgerResponse(JSON.parse(JSON.stringify(unreadable)))).toEqual(unreadable);

    // Rejects settled call missing chargedMicros
    expect(parseGeneralImageSpendCallEntry({
      reservationId: 'res-bad',
      assignmentId: 'asg-1',
      taskId: 'task-1',
      reservedMicros: 1_500_000,
      heldAt: 1000,
      status: 'settled',
    })).toBeNull();

    // Rejects chargedMicros exceeding sane cap
    expect(parseGeneralImageSpendCallEntry({
      reservationId: 'res-huge',
      assignmentId: 'asg-1',
      taskId: 'task-1',
      reservedMicros: 1_500_000,
      heldAt: 1000,
      status: 'settled',
      chargedMicros: MAX_SANE_IMAGE_CHARGE_MICROS + 1,
      costStatus: 'actual',
    })).toBeNull();
  });

  it('bounds receipt details to latest N with olderCount and olderTotalMicros while keeping complete totals at 0, N, N+1, and 5,000 calls', () => {
    const N = MAX_SPEND_SNAPSHOT_CALL_DETAILS;
    for (const totalCount of [0, N, N + 1, 5_000]) {
      const allCalls: GeneralImageSpendCallEntry[] = Array.from({ length: totalCount }, (_, index) => ({
        reservationId: `res-${String(index)}`,
        assignmentId: 'asg-history',
        taskId: `task-${String(index)}`,
        reservedMicros: 1_500_000,
        heldAt: 1_700_000_000_000 + index,
        status: 'settled',
        dispatched: true,
        chargedMicros: 1_000,
        costStatus: 'actual',
        estimated: false,
        usage: USAGE,
        settledAt: 1_700_000_000_001 + index,
      }));
      const totalSettled = totalCount * 1_000;
      const allowance = 10_000_000;
      const serialized = serializeGeneralImageSpendLedgerSnapshot({
        assignmentId: 'asg-history',
        allowanceMicros: allowance,
        settledMicros: totalSettled,
        heldMicros: 0,
        unconfirmedMicros: 0,
        unmatchedMicros: 0,
        remainingMicros: allowance - totalSettled,
        calls: allCalls,
        unmatched: [],
      });
      const parsed = parseGeneralImageSpendLedgerSnapshot(JSON.parse(JSON.stringify(serialized)));
      expect(parsed).toEqual(serialized);
      expect(parsed?.settledMicros).toBe(totalSettled);
      expect(parsed?.remainingMicros).toBe(allowance - totalSettled);
      if (totalCount <= N) {
        expect(parsed?.calls).toHaveLength(totalCount);
        expect(parsed?.olderCount).toBeUndefined();
        expect(parsed?.olderTotalMicros).toBeUndefined();
      } else {
        expect(parsed?.calls).toHaveLength(N);
        expect(parsed?.calls[0]?.reservationId).toBe(`res-${String(totalCount - N)}`);
        expect(parsed?.calls[N - 1]?.reservationId).toBe(`res-${String(totalCount - 1)}`);
        expect(parsed?.olderCount).toBe(totalCount - N);
        expect(parsed?.olderTotalMicros).toBe((totalCount - N) * 1_000);
        const visibleTotal = parsed!.calls.reduce((sum, call) => sum + (call.chargedMicros ?? 0), 0);
        expect(visibleTotal + (parsed?.olderTotalMicros ?? 0)).toBe(totalSettled);
      }
    }
  });
});
