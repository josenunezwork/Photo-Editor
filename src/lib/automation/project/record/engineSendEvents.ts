/**
 * The two record rows the contract reserved for sending a group to the image engine (ADR draft-ps-m6-record): `sent`,
 * one per photo that left the device, and `spent`, one per group run. They join `RecordEventV1` and `EVENT_RULES` in
 * `recordEvents.ts` by spread, so the decoder reads them like every other type and an older build counts them as
 * unreadable. Both are person-only: the record has no way to say that a run, a remembered choice or an import sent
 * photos or spent money, and widening `actors` would give it one.
 *
 * Imports only `recordPrimitives` and, type-only, `RecordActor`: a value import from `recordEvents.ts` would make a
 * real cycle, since that file spreads this one's rules.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { RecordActor } from './recordEvents';
import { isRecordCount, isRecordHash, isRecordText } from './recordPrimitives';

/** The longest recipients string a `sent` row holds. */
export const MAX_SENT_TO = 200;
const MAX_MICROS = 1e12;
const MAX_GROUP_PHOTOS = 5_000;

export interface SentPayloadV1 {
  /** `groupFactsDigest` of the approval this send ran under. */
  readonly approvalDigest: Sha256Hex;
  /** The recipients string the person was shown: the only free text in these rows. */
  readonly sentTo: string;
  /** True: the photo itself, made smaller; false: a small preview only. */
  readonly whole: boolean;
  /** The one sent before the rest. */
  readonly first: boolean;
}

export interface SpentPayloadV1 {
  readonly approvalDigest: Sha256Hex;
  /** What the spend ledger reported as settled for the set when the run ended. 0 is valid (a run stopped early). */
  readonly settledMicros: number;
  readonly limitMicros: number;
  /** How many photos were sent under this approval. */
  readonly photos: number;
  readonly ended: 'done' | 'stopped';
}

/** Same shape as `recordEvents.ts`'s private `EventRule`, so the spread there type-checks. */
export interface EngineSendEventRule {
  readonly keys: readonly string[];
  readonly actors: readonly RecordActor[];
  readonly refId: 'null' | 'set' | 'any';
  readonly jobId: 'null' | 'set' | 'any';
  readonly valid: (r: Readonly<Record<string, unknown>>) => boolean;
}

const PERSON: readonly RecordActor[] = ['person'];

export const ENGINE_SEND_EVENT_RULES: { readonly sent: EngineSendEventRule; readonly spent: EngineSendEventRule } = {
  sent: {
    keys: ['approvalDigest', 'sentTo', 'whole', 'first'], actors: PERSON, refId: 'set', jobId: 'set',
    valid: r => isRecordHash(r.approvalDigest) && isRecordText(r.sentTo, MAX_SENT_TO)
      && typeof r.whole === 'boolean' && typeof r.first === 'boolean',
  },
  spent: {
    keys: ['approvalDigest', 'settledMicros', 'limitMicros', 'photos', 'ended'], actors: PERSON, refId: 'null', jobId: 'set',
    valid: r => isRecordHash(r.approvalDigest) && isRecordCount(r.settledMicros, MAX_MICROS)
      && isRecordCount(r.limitMicros, MAX_MICROS) && r.limitMicros >= 1
      && isRecordCount(r.photos, MAX_GROUP_PHOTOS) && r.photos >= 1
      && (r.ended === 'done' || r.ended === 'stopped'),
  },
};
