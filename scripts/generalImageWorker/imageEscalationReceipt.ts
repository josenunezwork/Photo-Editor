import { AsyncLocalStorage } from 'node:async_hooks';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { MAX_SANE_IMAGE_CHARGE_MICROS } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { GENERAL_IMAGE_MAX_WIRE_BYTES } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS } from '@/lib/automation/generalImage/approvedReferences';
import type { GeneralImageImageServiceDescriptor, GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure } from './imageServiceFailure';

export const IMAGE_ESCALATION_RECIPIENTS = Object.freeze({
  openai: 'https://api.openai.com/v1/images/edits',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/interactions',
  /** The person's signed-in agy, which sends the picture to Google itself. */
  agy: 'agy-cli:image-generator',
});
type Recipient = typeof IMAGE_ESCALATION_RECIPIENTS[keyof typeof IMAGE_ESCALATION_RECIPIENTS];
export type ImageEscalationOutcome = 'success' | 'failure';

interface OutboundImageBody {
  readonly recipient: Recipient;
  readonly model: string;
  readonly executionRevision: string;
  readonly requestBytes: number;
  readonly crop: GeneralImageInspectionRect;
  readonly quotedMicros: number;
}

interface ImageEscalationConsent {
  readonly intentEpoch: number;
  readonly editArea: 'person-mask' | 'engine-mask' | 'whole-photo';
  readonly originalReference: boolean;
  readonly approvedReferences: number;
}

export interface ImageEscalationDisclosure extends OutboundImageBody {
  readonly reservationId: string;
  readonly consent: ImageEscalationConsent;
  readonly outcome?: ImageEscalationOutcome;
}

const context = new AsyncLocalStorage<Readonly<{
  recipient: GeneralImageImageServiceDescriptor;
  record: (body: OutboundImageBody, signal: AbortSignal) => Promise<boolean>;
}>>();

export function withImageEscalationAudit<T>(
  recipient: GeneralImageImageServiceDescriptor,
  record: (body: OutboundImageBody, signal: AbortSignal) => Promise<boolean>,
  dispatch: () => Promise<T>,
): Promise<T> {
  return context.run({ recipient, record }, dispatch);
}

export function auditsImageEscalation(): boolean {
  return context.getStore() !== undefined;
}

/** Save the exact encoded request metadata before the transport can attempt any upload. */
export async function recordImageEscalation(body: OutboundImageBody, signal: AbortSignal): Promise<void> {
  const audit = context.getStore();
  if (audit) {
    const { provider, model, executionRevision } = audit.recipient;
    const approved = provider === 'openai' || provider === 'gemini' || provider === 'agy' ? IMAGE_ESCALATION_RECIPIENTS[provider] : null;
    if (approved !== body.recipient || model !== body.model || executionRevision !== body.executionRevision) {
      throw new ImageServiceFailure('model-unavailable', 'notSent');
    }
    if (signal.aborted || !await audit.record(body, signal) || signal.aborted) {
      throw new ImageServiceFailure('billing', 'notSent', 'The worker could not record this image disclosure.');
    }
  }
}

const integerIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

export function parseImageEscalationDisclosure(value: unknown): ImageEscalationDisclosure | null {
  const entry = readExactDataRecord(value, {
    required: ['recipient', 'model', 'executionRevision', 'requestBytes', 'crop', 'quotedMicros', 'reservationId', 'consent'],
    optional: ['outcome'],
  });
  if (!entry) return null;
  const { recipient, model, executionRevision, quotedMicros, requestBytes, reservationId, outcome } = entry;
  const crop = readExactDataRecord(entry.crop, { required: ['x', 'y', 'width', 'height'] });
  const consent = readExactDataRecord(entry.consent, { required: ['intentEpoch', 'editArea', 'originalReference', 'approvedReferences'] });
  if ((recipient !== IMAGE_ESCALATION_RECIPIENTS.openai && recipient !== IMAGE_ESCALATION_RECIPIENTS.gemini && recipient !== IMAGE_ESCALATION_RECIPIENTS.agy)
    || typeof model !== 'string' || !/^[\w.-]{1,128}$/.test(model)
    || typeof executionRevision !== 'string' || !/^[\w.-]{1,128}$/.test(executionRevision)
    || typeof reservationId !== 'string' || !reservationId || reservationId.length > 128
    || !integerIn(quotedMicros, 0, MAX_SANE_IMAGE_CHARGE_MICROS)
    || !integerIn(requestBytes, 1, GENERAL_IMAGE_MAX_WIRE_BYTES)
    || outcome !== undefined && outcome !== 'success' && outcome !== 'failure'
    || !crop || !integerIn(crop.x, 0, 65_535) || !integerIn(crop.y, 0, 65_535)
    || !integerIn(crop.width, 1, 65_535) || !integerIn(crop.height, 1, 65_535)
    || !consent || !integerIn(consent.intentEpoch, 0, Number.MAX_SAFE_INTEGER)
    || (consent.editArea !== 'person-mask' && consent.editArea !== 'engine-mask' && consent.editArea !== 'whole-photo')
    || typeof consent.originalReference !== 'boolean'
    || !integerIn(consent.approvedReferences, 0, GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount)) return null;
  return {
    recipient, model, executionRevision, quotedMicros, requestBytes, reservationId,
    crop: { x: crop.x, y: crop.y, width: crop.width, height: crop.height },
    consent: { intentEpoch: consent.intentEpoch, editArea: consent.editArea,
      originalReference: consent.originalReference, approvedReferences: consent.approvedReferences },
    ...(outcome === undefined ? {} : { outcome }),
  };
}
