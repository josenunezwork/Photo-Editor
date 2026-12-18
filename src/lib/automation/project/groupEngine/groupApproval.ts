/**
 * One approval for sending one group of project photos to the image engine (ADR draft-ps-m6-approval).
 *
 * An approval is a value: it is never stored, and nothing here sends, reads a connection or keeps state between
 * calls. It is tied to a digest of everything the person saw when they approved, and `approvalStillHolds` names the
 * first thing that changed since, so the caller stops before the next send.
 */
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';
import type { CanonicalJsonBudget } from '@/lib/automation/core/canonicalJson';

export const MAX_GROUP_MEMBERS = 256;

export interface GroupEngineMemberV1 {
  readonly refId: string;
  /** head identity of the photo when it was named */
  readonly headKey: string;
}

export interface GroupEngineFactsV1 {
  readonly projectId: string;
  readonly jobId: string;
  /** The person's own kept request. */
  readonly words: string;
  readonly members: readonly GroupEngineMemberV1[];
  /** Exactly the string the existing prompt shows. */
  readonly recipients: string;
  readonly sharePreviews: boolean;
  /** The image service may receive the photos. */
  readonly wholePhotos: boolean;
  /** The existing spending limit, unchanged. */
  readonly limitMicros: number;
  /** `askSetEngineConsentKey(...)` as given to `startEngine`. */
  readonly consentKey: string;
}

export type GroupApprovalRefusal = 'no-members' | 'too-many-members' | 'duplicate-member' | 'no-recipient' | 'no-limit' | 'no-consent-key' | 'no-words';
export type GroupApprovalVoid = 'members-changed' | 'recipients-changed' | 'sent-changed' | 'limit-changed' | 'connection-changed' | 'words-changed' | 'run-changed';

export interface GroupEngineApproval {
  readonly by: 'person';
  readonly at: number;
  readonly digest: Sha256Hex;
  readonly facts: GroupEngineFactsV1;
}

const GROUP_APPROVAL_DOMAIN = 'gimpshop.group-engine-approval.v1';

/**
 * Sized so a full group digests: 256 members whose refId and headKey are 256 code units each, plus a long request.
 * A value past it throws rather than digesting a prefix, so an oversized group gets no approval.
 */
const GROUP_DIGEST_BUDGET: CanonicalJsonBudget = {
  maxDepth: 4,
  maxNodes: 16 + MAX_GROUP_MEMBERS * 3,
  maxStringCodeUnits: 1_000_000,
  maxUtf8Bytes: 4_000_000,
};

function byRefId(a: GroupEngineMemberV1, b: GroupEngineMemberV1): number {
  return a.refId < b.refId ? -1 : a.refId > b.refId ? 1 : 0;
}

/** Members are sorted by refId first, so the order they were listed in never changes the digest. */
export function groupFactsDigest(facts: GroupEngineFactsV1): Promise<Sha256Hex> {
  const members = [...facts.members].sort(byRefId).map(member => ({ refId: member.refId, headKey: member.headKey }));
  return digestCanonicalJson({
    domain: GROUP_APPROVAL_DOMAIN,
    projectId: facts.projectId,
    jobId: facts.jobId,
    words: facts.words,
    members,
    recipients: facts.recipients,
    sharePreviews: facts.sharePreviews,
    wholePhotos: facts.wholePhotos,
    limitMicros: facts.limitMicros,
    consentKey: facts.consentKey,
  }, GROUP_DIGEST_BUDGET);
}

function refusalFor(facts: GroupEngineFactsV1): GroupApprovalRefusal | null {
  if (facts.members.length === 0) return 'no-members';
  if (facts.members.length > MAX_GROUP_MEMBERS) return 'too-many-members';
  if (new Set(facts.members.map(member => member.refId)).size !== facts.members.length) return 'duplicate-member';
  if (facts.recipients.trim() === '') return 'no-recipient';
  if (!Number.isSafeInteger(facts.limitMicros) || facts.limitMicros <= 0) return 'no-limit';
  if (facts.consentKey.trim() === '') return 'no-consent-key';
  if (facts.words.trim() === '') return 'no-words';
  return null;
}

/** Called only from the card's Approve handler: `by` is always the person, and there is no parameter to say otherwise. */
export async function approveGroup(
  facts: GroupEngineFactsV1,
  at: number,
): Promise<{ readonly ok: true; readonly approval: GroupEngineApproval } | { readonly ok: false; readonly refusal: GroupApprovalRefusal }> {
  const refusal = refusalFor(facts);
  if (refusal) return { ok: false, refusal };
  const digest = await groupFactsDigest(facts);
  return { ok: true, approval: { by: 'person', at, digest, facts } };
}

function membersChanged(approved: readonly GroupEngineMemberV1[], now: readonly GroupEngineMemberV1[], settled: ReadonlySet<string>): boolean {
  const approvedByRef = new Map(approved.map(member => [member.refId, member.headKey]));
  const nowRefs = new Set(now.map(member => member.refId));
  if (nowRefs.size !== now.length || nowRefs.size !== approvedByRef.size) return true;
  for (const member of now) {
    const headKey = approvedByRef.get(member.refId);
    if (headKey === undefined) return true;
    // A settled member was already sent; keeping its result moves its head, which must not void the rest.
    if (!settled.has(member.refId) && headKey !== member.headKey) return true;
  }
  return false;
}

/** `settled`: members already sent under this approval; they are matched by refId only (keeping one changes its head). */
export async function approvalStillHolds(
  approval: GroupEngineApproval,
  now: GroupEngineFactsV1,
  settled: ReadonlySet<string>,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly why: GroupApprovalVoid }> {
  const was = approval.facts;
  // The order is the contract: the first difference found is the one named.
  if (was.projectId !== now.projectId || was.jobId !== now.jobId) return { ok: false, why: 'run-changed' };
  if (was.words !== now.words) return { ok: false, why: 'words-changed' };
  if (membersChanged(was.members, now.members, settled)) return { ok: false, why: 'members-changed' };
  if (was.recipients !== now.recipients) return { ok: false, why: 'recipients-changed' };
  if (was.sharePreviews !== now.sharePreviews || was.wholePhotos !== now.wholePhotos) return { ok: false, why: 'sent-changed' };
  if (was.limitMicros !== now.limitMicros) return { ok: false, why: 'limit-changed' };
  if (was.consentKey !== now.consentKey) return { ok: false, why: 'connection-changed' };
  // The facts compared equal; an approval whose digest does not match its own facts was not made by approveGroup.
  if (approval.by !== 'person' || (await groupFactsDigest(was)) !== approval.digest) return { ok: false, why: 'run-changed' };
  return { ok: true };
}
