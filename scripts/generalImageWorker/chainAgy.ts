/**
 * Ask's pictures through the person's own Antigravity. The service that is there makes them, with every check of its own
 * (agyImageService.ts); here stand only the books of a job in steps and what the person is told.
 */
import { randomBytes } from 'node:crypto';
import { PLAN_SHAPES } from '@/lib/automation/askChain/part';
import { AGY_IMAGE_NOMINAL_CEILING_MICROS } from '@/lib/shell/agyPlan';
import { GENERAL_IMAGE_SERVICE_FAILURE_COPY } from '@/lib/automation/generalImage/errors';
import { AGY_IMAGE_EXECUTION_REVISION, createAgyImageService, type AgyImageService } from './agyImageService';
import type { SendPicture } from './chainPaint';
import { IMAGE_NO_ROOM_COOLDOWN_MS, IMAGE_PROVIDER_COOLDOWN_MS } from './imageProviderFallback';
import { IMAGE_ESCALATION_RECIPIENTS } from './imageEscalationReceipt';
import type { ImageReservationLedger } from './imageReservationLedger';
import { DEFAULT_IMAGE_FAILURE_MESSAGE, ImageServiceFailure, isImageNoRoomRefusal, isImageQuotaRefusal } from './imageServiceFailure';
import type { GeneralImageLauncherBackendConfiguration } from './launcherBackend';
import { attachAdapterSettlementEvidence, type PaidImageCallRunner } from './paidImageCall';

/** The person's agy where it is chosen for pictures, by the same file and the same approval as the engine's other pictures; else null. */
export function agyOfEngine({ agyImageChoiceFile, agyImageExecutable, agyImageExecutableProfile, criticExecutable, criticExecutableProfile, criticProvider, imageCost, imageProvider, imageProviders, plannerExecutable, plannerExecutableProfile, plannerProvider }: GeneralImageLauncherBackendConfiguration): AgyImageService | null {
  if (imageCost === null || !(imageProviders ?? [imageProvider]).includes('agy')) return null;
  const [path, approved] = agyImageExecutable !== undefined ? [agyImageExecutable, agyImageExecutableProfile] : plannerProvider === 'agy-cli' ? [plannerExecutable, plannerExecutableProfile] : criticProvider === 'agy-cli' ? [criticExecutable, criticExecutableProfile] : [];
  return createAgyImageService({
    ...(path ? { executablePath: path } : {}),
    ...(approved ? { executableProfile: { version: 'approved at launch', versionLine: approved.versionLine ?? '', bytes: approved.bytes, sha256: approved.sha256 } } : {}),
    ...(agyImageChoiceFile === undefined ? {} : { choiceFile: agyImageChoiceFile }),
  });
}

/** Nothing here is billed, so `usd` is always 0. `isRefusal`: other words do not help, and this wish asks for no more pictures. */
const told = (say: string, more: { readonly notSent?: true; readonly isRefusal?: true; readonly isPlan?: true }): Error => Object.assign(new Error(say), { usd: 0, ...more });
const NOT_WRITTEN = 'The engine could not write down what it was about to send.';

export interface AgyPainter {
  /** Why it draws nothing now, or null. */
  readonly why: (signal: AbortSignal) => Promise<string | null>;
  readonly paint: (one: Parameters<SendPicture>[0], isKept: Promise<void>) => ReturnType<SendPicture>;
}
export function agyPainter(agy: Pick<AgyImageService, 'draw' | 'status'>, { calls, ledger, slot }: { readonly calls: PaidImageCallRunner; readonly ledger: () => ImageReservationLedger; readonly slot: (signal: AbortSignal) => Promise<() => void> }): AgyPainter {
  let rest: { readonly say: string; readonly until: number } | null = null;
  const never = new AbortController().signal, HOLD = AGY_IMAGE_NOMINAL_CEILING_MICROS;
  const why = async (signal: AbortSignal): Promise<string | null> => {
    if (rest && Date.now() < rest.until) return rest.say;
    try { return await agy.status(signal).then(() => null); } catch (error) { signal.throwIfAborted(); return error instanceof ImageServiceFailure ? error.message : 'Antigravity could not be checked.'; }
  };
  const restAfter = (error: unknown): void => {
    if (!(error instanceof ImageServiceFailure)) return;
    const [say, ms] = isImageQuotaRefusal(error) ? [GENERAL_IMAGE_SERVICE_FAILURE_COPY['agy-used-up'], IMAGE_PROVIDER_COOLDOWN_MS] : isImageNoRoomRefusal(error) ? [GENERAL_IMAGE_SERVICE_FAILURE_COPY['agy-no-room'], IMAGE_NO_ROOM_COOLDOWN_MS] : [null, 0];
    if (say !== null) rest = { say, until: Date.now() + ms };
  };

  async function paint({ height, key, others, png, shape, whole, width, words }: Parameters<SendPicture>[0], isKept: Promise<void>): ReturnType<SendPicture> {
    const missing = (PLAN_SHAPES as readonly string[]).includes(shape) ? await why(never) : 'Antigravity does not draw in this shape.';
    if (missing !== null) throw told(missing, { notSent: true, isRefusal: true });
    const assignmentId = `chain-${key.slice(0, 24)}-${randomBytes(6).toString('hex')}`, images = [png, ...others].map((bytes) => ({ bytes, extension: 'png' as const }));
    let isBegun = false, free: () => void;
    try { free = await slot(never); } catch { throw told('Too many pictures are being made at once.', { notSent: true, isRefusal: true }); }
    try {
      const reservationId = await ledger().ensureAssignment(assignmentId, HOLD) ? await calls.reserveSingle({ assignmentId, taskId: assignmentId, reservedMicros: HOLD }) : null;
      if (reservationId === null) throw told(ledger().healthMessage() ?? NOT_WRITTEN, { notSent: true, isRefusal: true });
      return await new Promise((give, fail) => {
        void calls.dispatchReserved({ reservationId, assignmentId, reservedMicros: HOLD, signal: never, dispatch: async (late) => {
          const isWritten = await ledger().recordImageEscalation({
            recipient: IMAGE_ESCALATION_RECIPIENTS.agy, model: (await agy.status(late)).model, executionRevision: AGY_IMAGE_EXECUTION_REVISION, requestBytes: images.reduce((sum, { bytes }) => sum + bytes.length, Buffer.byteLength(words)), crop: { x: 0, y: 0, width, height }, quotedMicros: 0, reservationId,
            consent: { intentEpoch: 0, editArea: whole ? 'whole-photo' : 'engine-mask', originalReference: false, approvedReferences: others.length },
          }, late);
          if (!isWritten || late.aborted) throw new ImageServiceFailure('billing', 'notSent', NOT_WRITTEN);
          isBegun = true;
          let image: Awaited<ReturnType<AgyImageService['draw']>>;
          try { image = await agy.draw({ images, words, shape }, late); } catch (error) { restAfter(error); throw error; }
          give({ raw: new Uint8Array(), image, usd: 0 });
          await isKept;
          return attachAdapterSettlementEvidence({ pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'A part was painted for a job in steps.', measurements: {}, chargedMicros: 0, costStatus: 'reported' as const }, { quoteMicros: HOLD, subscriptionNotBilled: true });
        } }).then((outcome) => {
          // After `give` nothing here reaches the painter any more.
          if (outcome.kind === 'ok') { fail(told('The reply was lost.', { isPlan: true })); return; }
          const { failure } = outcome, { dispatch, kind, message, reason } = failure, say = reason ? GENERAL_IMAGE_SERVICE_FAILURE_COPY[reason] : message === DEFAULT_IMAGE_FAILURE_MESSAGE ? 'Antigravity gave no picture.' : message;
          // A picture sent without its check ends the wish's pictures; so does a refusal that other words do not mend.
          const isRefusal = reason === 'unchecked-send' || isImageQuotaRefusal(failure) || isImageNoRoomRefusal(failure) || kind === 'auth' || kind === 'model-unavailable';
          fail(told(say, { ...(dispatch === 'notSent' ? { notSent: true } : { isPlan: true }), ...(isRefusal ? { isRefusal: true } : {}) }));
        }, () => { fail(told('The spending record could not be written.', isBegun ? { isPlan: true } : { notSent: true, isRefusal: true })); });
      });
    } finally { free(); }
  }
  return { why, paint };
}
