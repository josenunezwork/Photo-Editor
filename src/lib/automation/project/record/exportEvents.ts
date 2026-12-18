/**
 * The record's two export rows (ADR draft-ps-m8-record): `exported`, one per file an export handed off, and
 * `export-finished`, one per export attempt. `recordEvents.ts` spreads {@link EXPORT_EVENT_RULES} into its rules.
 * This file must not import `recordEvents.ts` at run time: that file imports this one while it initialises, so a
 * value import back would read the rules before they exist.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { RecordActor } from './recordEvents';
import { isRecordCount, isRecordHash, isRecordText } from './recordPrimitives';

/** The longest stored file name, subfolder included, in UTF-16 code units. */
export const MAX_EXPORT_FILE_NAME = 255;
/** No export holds more photos than this; a larger count cannot be a real row. */
const MAX_EXPORT_COUNT = 1_000_000;
/** Receipt ids are generated tokens (`projectExportActivity.ts`); the same pattern as the delivery ledger's. */
const RECEIPT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
/** A control character in a stored name is refused, not escaped, which also keeps a maximal row under the byte cap. */
function hasControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * One file handed off by an export; `refId` is the photo. `fileName` is the name as written, with any subfolder,
 * or a digest of it (see `EXPORT_FILE_NAMES_KEPT` in `exportRecordWriter.ts`). It is kept on this device only.
 */
export interface ExportedPayloadV1 {
  readonly receiptId: string;
  readonly fileName: string;
  /** SHA-256 of the bytes handed off. */
  readonly fileDigest: Sha256Hex;
  readonly fileByteLength: number;
  /** The kept result's output digest when the export started; null when not known. Null never matches anything. */
  readonly contentKey: Sha256Hex | null;
}

/**
 * One export attempt; `refId` is null. The decoder refuses a row unless `asked === written + failed + notReached`
 * and `inProject === asked + leftOut`, so a stored account always adds up.
 */
export interface ExportFinishedPayloadV1 {
  readonly receiptId: string;
  readonly destination: 'downloads' | 'folder' | 'zip';
  readonly outcome: 'completed' | 'stopped' | 'unconfirmed';
  /** Photos in the project when the export started. */
  readonly inProject: number;
  /** Photos this export was asked to write. */
  readonly asked: number;
  readonly written: number;
  readonly failed: number;
  readonly notReached: number;
  /** `inProject - asked`. */
  readonly leftOut: number;
  /** Written files with no `exported` row (its hash or its write failed). At most `written`. */
  readonly unhashed: number;
}

type Need = 'null' | 'set' | 'any';
/** The same five fields as a row of `EVENT_RULES` in `recordEvents.ts`. */
export interface ExportEventRule {
  readonly keys: readonly string[];
  readonly actors: readonly RecordActor[];
  readonly refId: Need;
  readonly jobId: Need;
  readonly valid: (r: Readonly<Record<string, unknown>>) => boolean;
}

const count = (value: unknown): value is number => isRecordCount(value, MAX_EXPORT_COUNT);
const oneOf = (value: unknown, ...allowed: readonly string[]): boolean => typeof value === 'string' && allowed.includes(value);
const receiptId = (value: unknown): boolean => typeof value === 'string' && RECEIPT_ID.test(value);

/** Every count is a count, and the two sums hold exactly. */
function addsUp(r: Readonly<Record<string, unknown>>): boolean {
  const { inProject, asked, written, failed, notReached, leftOut, unhashed } = r;
  return count(inProject) && count(asked) && count(written) && count(failed) && count(notReached) && count(leftOut) && count(unhashed)
    && asked === written + failed + notReached && inProject === asked + leftOut && unhashed <= written;
}

/** A person's export, or an unattended run that writes kept files (owner decision 2), may write these rows. */
const EXPORT_ACTORS: readonly RecordActor[] = ['person', 'run'];

export const EXPORT_EVENT_RULES: { readonly exported: ExportEventRule; readonly 'export-finished': ExportEventRule } = {
  exported: {
    keys: ['receiptId', 'fileName', 'fileDigest', 'fileByteLength', 'contentKey'], actors: EXPORT_ACTORS, refId: 'set', jobId: 'null',
    valid: r => receiptId(r.receiptId) && isRecordText(r.fileName, MAX_EXPORT_FILE_NAME) && !hasControl(r.fileName)
      && isRecordHash(r.fileDigest) && isRecordCount(r.fileByteLength) && (r.contentKey === null || isRecordHash(r.contentKey)),
  },
  'export-finished': {
    keys: ['receiptId', 'destination', 'outcome', 'inProject', 'asked', 'written', 'failed', 'notReached', 'leftOut', 'unhashed'],
    actors: EXPORT_ACTORS, refId: 'null', jobId: 'null',
    valid: r => receiptId(r.receiptId) && oneOf(r.destination, 'downloads', 'folder', 'zip')
      && oneOf(r.outcome, 'completed', 'stopped', 'unconfirmed') && addsUp(r),
  },
};
