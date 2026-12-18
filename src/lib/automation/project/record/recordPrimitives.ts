/**
 * Shared validators, key shape and digest domains for the project record stores (ADR draft-ps-contracts). Pure: no
 * storage and no import from a file under the look digest guard, so the id and hash patterns are copies, not imports.
 */
import type { CanonicalJsonBudget } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';

/** A project, told apart from an earlier project that had the same id. */
export interface ProjectKeyV1 {
  readonly projectId: string;
  readonly projectCreatedAt: number;
}

export const MAX_RECORD_TEXT = 600;
export const RECORD_TOKEN = /^[a-z][a-z0-9-]{0,63}$/;
export const RECORD_HASH = /^[a-f0-9]{64}$/;
export const RECORD_INSTALL_ID = /^[a-f0-9]{32}$/;
const MAX_PROJECT_ID = 256;

/** A stored id or key part: a string of 1 to `max` UTF-16 code units (default MAX_RECORD_TEXT). */
export function isRecordText(value: unknown, max: number = MAX_RECORD_TEXT): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= max;
}

/** A lower-case token that matches RECORD_TOKEN. */
export function isRecordToken(value: unknown): value is string {
  return typeof value === 'string' && RECORD_TOKEN.test(value);
}

/** 64 lower-case hex digits. */
export function isRecordHash(value: unknown): value is Sha256Hex {
  return typeof value === 'string' && RECORD_HASH.test(value);
}

/** A safe integer from 0 to `max` inclusive (default Number.MAX_SAFE_INTEGER). */
export function isRecordCount(value: unknown, max: number = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

/** A time in milliseconds: a safe integer of 0 or more. */
export function isRecordTime(value: unknown): value is number {
  return isRecordCount(value);
}

/** A finite number. */
export function isRecordNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** True when `projectId` is record text of at most 256 code units and `projectCreatedAt` is a record time. */
export function isProjectKeyParts(projectId: unknown, projectCreatedAt: unknown): boolean {
  return isRecordText(projectId, MAX_PROJECT_ID) && isRecordTime(projectCreatedAt);
}

export const RECORD_DIGEST_BUDGET: CanonicalJsonBudget = { maxDepth: 8, maxNodes: 4_096, maxStringCodeUnits: 65_536, maxUtf8Bytes: 131_072 };

export type RecordDigestDomain = 'intent' | 'basis' | 'action' | 'fix-set' | 'sample' | 'catalogue' | 'policy' | 'folder';
/**
 * `policy` is declared now and first used by a later lane. `folder` names a watched folder by its identity (never a
 * path); the lane that adds watching defines that identity. A changed domain string changes every stored digest.
 */
export const RECORD_DIGEST_DOMAINS: Readonly<Record<RecordDigestDomain, string>> = {
  intent: 'gimpshop.record.intent.v1',
  basis: 'gimpshop.record.basis.v1',
  action: 'gimpshop.record.action.v1',
  'fix-set': 'gimpshop.record.fix-set.v1',
  sample: 'gimpshop.record.sample.v1',
  catalogue: 'gimpshop.record.catalogue.v1',
  policy: 'gimpshop.record.policy.v1',
  folder: 'gimpshop.record.folder.v1',
};

/**
 * Digest of one record value. `canonicalStableJson` rejects an object that appears twice, so every caller builds its
 * input as a fresh literal rather than reusing a decoded row's nested objects.
 */
export function recordDigest(domain: RecordDigestDomain, value: unknown): Promise<Sha256Hex> {
  return digestCanonicalJson(value, RECORD_DIGEST_BUDGET, { domain: RECORD_DIGEST_DOMAINS[domain] });
}
