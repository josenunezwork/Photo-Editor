/**
 * Pins what happens when a sibling task spends a shared allowance between this task's planning and its extra paid
 * call: the worker's reservation ledger checks the shared remainder again when it reserves, so the call is refused
 * unsent. Two real task ledgers reserve through one real worker ledger; only the provider is a double.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageSpendLedger } from '@/automationRuntime/generalImage/generalImageSpendLedger';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageTaskView, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GEMINI_LITE_WHOLE_PHOTO_MIN_HOLD_MICROS, GEMINI_WHOLE_PHOTO_MIN_HOLD_MICROS, wholePhotoMinimumHoldMicros } from '@/automationRuntime/generalImage/imageRouteAvailability';
import { GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS, GEMINI_IMAGE_LITE_REVISION_SUFFIX, GEMINI_IMAGE_MIN_RESERVATION_MICROS, GEMINI_ROUTED_REVISION_SUFFIX } from './geminiImageService';
import { createInMemoryImageReservationLedger, type ImageReservationLedger } from './imageReservationLedger';

const HOLD = 200_000;
const SHARED = 'shared-photos';
const source: GeneralImageAsset = { id: 'source', name: 'photo.webp', role: 'source', ...encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(120))! };
const disposers: (() => void)[] = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

/** One task's ledger. Its calls reserve in `workerLedger` before the provider double is reached, as the worker does. */
function task(workerLedger: ImageReservationLedger, taskId: string, sent: string[], chargedMicros: number) {
  let calls = 0;
  const imageEdit: GeneralImageWorkerPort['imageEdit'] = async request => {
    const reservationId = `${taskId}-${String(++calls)}`;
    const reserved = await workerLedger.reserveAssignmentCall('image',
      { reservationId, assignmentId: SHARED, taskId, reservedMicros: request.maxCostMicros }, new AbortController().signal);
    if (!reserved) throw new GeneralImageImageServiceError('unknown', 'notSent');
    sent.push(reservationId);
    await workerLedger.settle(reservationId, { chargedMicros, costStatus: 'reported', estimated: false });
    return { pixels: encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(140))!, summary: 'Edited.', measurements: {}, chargedMicros, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros };
  };
  let view = { assignmentId: SHARED, taskId, imageReceipts: [] } as unknown as GeneralImageTaskView;
  const spend = createGeneralImageSpendLedger({ imageEdit } as unknown as GeneralImageWorkerPort, {
    view: () => view,
    set: partial => { view = { ...view, ...partial, assignmentId: SHARED, taskId }; },
    disposed: () => false, hasSharedAllowance: () => true, now: Date.now, journal: vi.fn(),
  });
  disposers.push(() => spend.dispose());
  const dispatch = () => spend.dispatchImageEdit({
    version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, prompt: 'Edit.', source, mask: null, maxCostMicros: HOLD,
  }, { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels });
  return { spend, dispatch };
}

it('the browser reads the same whole-photo minimums the Gemini service enforces', () => {
  const service = (executionRevision: string) => ({ provider: 'gemini', model: 'm', maxCostMicrosPerCall: 1, executionRevision });
  expect(GEMINI_WHOLE_PHOTO_MIN_HOLD_MICROS).toBe(GEMINI_IMAGE_MIN_RESERVATION_MICROS);
  expect(GEMINI_LITE_WHOLE_PHOTO_MIN_HOLD_MICROS).toBe(GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS);
  expect(wholePhotoMinimumHoldMicros(service(`gemini-image-jpeg-v4${GEMINI_IMAGE_LITE_REVISION_SUFFIX}`))).toBe(GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS);
  expect(wholePhotoMinimumHoldMicros(service(`gemini-image-jpeg-v4${GEMINI_ROUTED_REVISION_SUFFIX}`))).toBeNull();
});

describe('an extra paid call on an allowance shared with a sibling task', () => {
  it.each([
    ['a sibling\'s image call lands in between: the extra call is refused unsent', 'image', ['b-1', 'a-1']],
    ['a sibling\'s model spend lands in between: the extra call is refused unsent', 'model', ['a-1']],
    ['nobody else spends: the extra call is sent', null, ['a-1', 'a-2']],
  ] as const)('%s', async (_name, siblingSpends, expectedSent) => {
    const workerLedger = createInMemoryImageReservationLedger();
    // The shared total covers exactly two holds, whoever takes them and for images or the model.
    expect((await workerLedger.checkOrCreateAssignment(SHARED, 2 * HOLD, { modelMicros: HOLD, totalMicros: 2 * HOLD })).ok).toBe(true);
    const sent: string[] = [];
    const a = task(workerLedger, 'a', sent, 47_000);
    const b = task(workerLedger, 'b', sent, HOLD);

    // Task A reads the shared remainder ($0.40) and plans its first call and one retry beside it.
    a.spend.startAssignment(10 * HOLD, false, ['regional']);
    a.spend.planTurn(HOLD, workerLedger.assignmentSnapshot(SHARED).remainingMicros);
    expect(a.spend.pendingPaidTurn()).toEqual({ remainingImages: 2, pausedProposalImages: null, remainingExtraHolds: [HOLD] });

    if (siblingSpends === 'image') {
      b.spend.startAssignment(10 * HOLD, false);
      await b.dispatch();
    } else if (siblingSpends === 'model') {
      // Model spend leaves the image category untouched: only the shared total can refuse the extra call.
      const hold = { reservationId: 'b-model', assignmentId: SHARED, taskId: 'b', reservedMicros: HOLD };
      expect(await workerLedger.reserveAssignmentCall('model', hold, new AbortController().signal)).toBe(true);
      await workerLedger.settle('b-model', { chargedMicros: HOLD, costStatus: 'reported', estimated: false });
    }
    await a.dispatch();
    const beforeExtra = workerLedger.assignmentSnapshot(SHARED);
    if (siblingSpends) {
      // A's own slot is still free, so A's ledger lets the call through; the worker's ledger refuses the reservation.
      expect(a.spend.turnSlots().freeExtraHolds).toEqual([HOLD]);
      expect(beforeExtra.remainingMicros).toBeLessThan(HOLD);
      await expect(a.dispatch()).rejects.toBeInstanceOf(GeneralImageImageServiceError);
      expect(workerLedger.assignmentSnapshot(SHARED)).toMatchObject({ heldMicros: 0, remainingMicros: beforeExtra.remainingMicros });
      expect(a.spend.state.imageHeldMicros).toBe(0);
    } else {
      await a.dispatch();
    }
    expect(sent).toEqual(expectedSent);
    // Whatever the order, the shared total is never exceeded and nothing stays held.
    const end = workerLedger.assignmentSnapshot(SHARED);
    expect(end.settledMicros + end.heldMicros + end.unconfirmedMicros).toBeLessThanOrEqual(2 * HOLD);
    expect(end.calls.filter(call => call.status !== 'settled')).toEqual([]);
  });
});
