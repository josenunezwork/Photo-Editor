/**
 * AX7 delegation profiles — a pure codec and applier for named POSTURE bundles.
 *
 * A profile stores what the operator *chose* — trust-dial position, ADR 0014
 * operation policy, plan-mode default — and never what a session *granted*.
 * ADR 0010/0021 session allowlist grants are in-memory-session-only by
 * structural marker and by test; nothing in this module can hold, serialize,
 * or resurrect one. The parser is strict and closed-key, so a grant field
 * cannot even ride along unnoticed: any unknown key refuses the whole
 * document.
 *
 * Persisting a posture grants nothing, because posture is re-adjudicated on
 * every apply: `applyAgentDelegationProfileV1` routes the stored trust mode
 * through `changeAgentTrustPolicyV1` against LIVE evidence, so a stored
 * `review-at-milestones` with no live Procedure M audit and no active session
 * allowlist grant fails closed to `milestone-schedule-required` on every
 * fresh load. The applier forwards upstream verdicts and decides nothing of
 * its own.
 *
 * Import direction mirrors ADR 0014's one-way rule: this module may import
 * from `agentOperationAllowlist` / `agentOperationPolicy` /
 * `agentTrustPolicy`; none of them may ever import from here.
 *
 * Pure and synchronous except the applier's awaited policy adjudication: no
 * DOM, no storage, no I/O, no wall clock. The `localStorage` channel lives in
 * `agentDelegationProfileStore.ts`.
 */
import { isPlainRecord } from '@/lib/automation/guards';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { AutomationCoreValidationError, canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { AgentOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  AGENT_OPERATION_POLICY_DOCUMENT_VERSION,
  agentOperationPolicyChecksumV1,
  agentOperationPolicyLooseningsV1,
  createDefaultAgentOperationPolicyV1,
  parseAgentOperationPolicyDocumentV1,
  type AgentOperationPolicyClassMapV1,
  type AgentOperationPolicyDocumentV1,
  type AgentOperationPolicyRefusalCodeV1,
  type AgentOperationPolicyV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import { safeAgentRunGoalTextV1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  changeAgentTrustPolicyV1,
  type AgentTrustAllowlistEvidenceV1,
  type AgentTrustMilestoneEvidenceV1,
  type AgentTrustModeV1,
  type AgentTrustPolicyChangeV1,
} from '@/lib/automation/agent/trust/agentTrustPolicy';

export const AGENT_DELEGATION_PROFILE_VERSION = 'agent-delegation-profile-v1' as const;
export const AGENT_DELEGATION_PROFILE_DOCUMENT_VERSION =
  'agent-delegation-profile-document-v1' as const;

/** Bounded library: a posture bundle list, not a database. */
export const MAX_AGENT_DELEGATION_PROFILES_V1 = 8;
export const MAX_AGENT_DELEGATION_PROFILE_NAME_CHARS = 48;

/**
 * Hard ceiling applied to an import BEFORE `JSON.parse`. The largest legal
 * document is eight profiles, each one short id, one bounded name, one trust
 * mode, one boolean, and one embedded ADR 0014 policy document — well under
 * this cap, which still refuses a paste that could cost anything to parse.
 */
export const AGENT_DELEGATION_PROFILE_DOCUMENT_MAX_BYTES = 16_384;

export const AGENT_DELEGATION_PROFILE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * The storable trust-dial positions. `review-destructive-only` is deliberately
 * absent: ADR 0010 keeps that tier structurally unavailable
 * (`agentTrustPolicy.ts` — "Do not make this reachable"), so a posture the
 * product has decided has no admissible meaning is refused at parse time
 * rather than stored.
 */
export type AgentDelegationProfileTrustModeV1 = Exclude<
  AgentTrustModeV1,
  'review-destructive-only'
>;

/** Posture only. Never a grant, never a lease, never an authority claim. */
export interface AgentDelegationProfileV1 {
  readonly version: typeof AGENT_DELEGATION_PROFILE_VERSION;
  readonly id: string;
  /** LOCAL-ONLY, user-authored. Never travels provider-ward. */
  readonly name: string;
  readonly trustMode: AgentDelegationProfileTrustModeV1;
  readonly operationPolicy: AgentOperationPolicyClassMapV1;
  /** `true` ARMS Plan Mode by default, which adds a review step; `false` is today's default. */
  readonly planModeArmedDefault: boolean;
  /** Structural marker: a stored preference, never live session state. */
  readonly durability: 'local-preference-only';
  /** Always false: a profile can never carry a session grant. */
  readonly carriesSessionGrants: false;
  /** Always false: applying a profile mints no authority. */
  readonly authorityGranted: false;
}

/** Closed refusal set. No repair, no truncation, no coercion, no guess. */
export type AgentDelegationProfileRefusalCodeV1 =
  | AgentOperationPolicyRefusalCodeV1
  | 'profile-malformed'
  | 'profile-version-unsupported'
  | 'profile-id-invalid'
  | 'profile-name-invalid'
  | 'profile-trust-mode-unavailable'
  | 'profile-trust-mode-unknown'
  | 'profile-duplicate-id'
  | 'profile-library-too-large'
  | 'profile-document-too-large'
  | 'profile-document-checksum-mismatch';

export type AgentDelegationProfileParseResultV1 =
  | Readonly<{ readonly ok: true; readonly profile: AgentDelegationProfileV1 }>
  | Readonly<{ readonly ok: false; readonly code: AgentDelegationProfileRefusalCodeV1 }>;

export type AgentDelegationProfileDocumentParseResultV1 =
  | Readonly<{ readonly ok: true; readonly profiles: readonly AgentDelegationProfileV1[] }>
  | Readonly<{ readonly ok: false; readonly code: AgentDelegationProfileRefusalCodeV1 }>;

/** The stored per-profile record shape inside the library document. */
export interface AgentDelegationProfileRecordV1 {
  readonly version: typeof AGENT_DELEGATION_PROFILE_VERSION;
  readonly id: string;
  readonly name: string;
  readonly trustMode: AgentDelegationProfileTrustModeV1;
  readonly operationPolicy: AgentOperationPolicyDocumentV1;
  readonly planModeArmedDefault: boolean;
  readonly durability: 'local-preference-only';
  readonly carriesSessionGrants: false;
  readonly authorityGranted: false;
}

export interface AgentDelegationProfileDocumentV1 {
  readonly schemaVersion: typeof AGENT_DELEGATION_PROFILE_DOCUMENT_VERSION;
  readonly profiles: readonly AgentDelegationProfileRecordV1[];
  /**
   * Non-cryptographic corruption check, mirroring ADR 0014's. It detects a
   * truncated paste or a mangled copy; it is NOT an authenticity or
   * tamper-resistance claim, and nothing downstream treats it as one.
   */
  readonly checksum: string;
}

const STORABLE_TRUST_MODES = new Set<string>([
  'review-every-change',
  'review-at-milestones',
] satisfies readonly AgentDelegationProfileTrustModeV1[]);

const FORBIDDEN_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKey(record: object): boolean {
  const names = Object.getOwnPropertyNames(record);
  for (const name of names) if (FORBIDDEN_KEYS.includes(name)) return true;
  return Object.getOwnPropertySymbols(record).length > 0;
}

const PROFILE_RECORD_KEYS = Object.freeze([
  'version',
  'id',
  'name',
  'trustMode',
  'operationPolicy',
  'planModeArmedDefault',
  'durability',
  'carriesSessionGrants',
  'authorityGranted',
]);

function refuse(code: AgentDelegationProfileRefusalCodeV1): AgentDelegationProfileParseResultV1 {
  return Object.freeze({ ok: false as const, code });
}

function refuseDocument(
  code: AgentDelegationProfileRefusalCodeV1,
): AgentDelegationProfileDocumentParseResultV1 {
  return Object.freeze({ ok: false as const, code });
}

function freezeProfile(input: {
  readonly id: string;
  readonly name: string;
  readonly trustMode: AgentDelegationProfileTrustModeV1;
  readonly operationPolicy: AgentOperationPolicyClassMapV1;
  readonly planModeArmedDefault: boolean;
}): AgentDelegationProfileV1 {
  return Object.freeze({
    version: AGENT_DELEGATION_PROFILE_VERSION,
    id: input.id,
    name: input.name,
    trustMode: input.trustMode,
    operationPolicy: input.operationPolicy,
    planModeArmedDefault: input.planModeArmedDefault,
    durability: 'local-preference-only' as const,
    carriesSessionGrants: false as const,
    authorityGranted: false as const,
  });
}

/**
 * Rebuilds a frozen ADR 0014 policy object from a profile's class map through
 * the policy module's own public parse path, so this module never re-implements
 * the policy codec. A map that cannot round-trip is a caller contract
 * violation and throws, exactly as `createAgentOperationAllowlistV1` does for
 * an empty document id.
 */
function policyFromClassMap(classes: AgentOperationPolicyClassMapV1): AgentOperationPolicyV1 {
  const parsed = parseAgentOperationPolicyDocumentV1({
    schemaVersion: AGENT_OPERATION_POLICY_DOCUMENT_VERSION,
    classes: { ...classes },
    checksum: agentOperationPolicyChecksumV1(classes),
  });
  if (!parsed.ok) {
    throw new Error('delegation profile carries an invalid operation policy: ' + parsed.code);
  }
  return parsed.policy;
}

/**
 * Constructs a profile from caller-supplied posture, refusing everything the
 * document parser would refuse. The input trust mode is deliberately the WIDE
 * union so the destructive-only refusal is a tested runtime behavior, while
 * the output type is the narrowed storable union.
 */
export function createAgentDelegationProfileV1(input: {
  readonly id: unknown;
  readonly name: unknown;
  readonly trustMode: string;
  readonly operationPolicy: AgentOperationPolicyV1;
  readonly planModeArmedDefault: unknown;
}): AgentDelegationProfileParseResultV1 {
  if (typeof input.id !== 'string' || !AGENT_DELEGATION_PROFILE_ID_PATTERN.test(input.id)) {
    return refuse('profile-id-invalid');
  }
  const name = safeAgentRunGoalTextV1(input.name, 1, MAX_AGENT_DELEGATION_PROFILE_NAME_CHARS);
  if (name === null) return refuse('profile-name-invalid');
  if (input.trustMode === 'review-destructive-only') {
    // ADR 0010: "Do not make this reachable." Storing it would be storing a
    // posture the product has decided has no admissible meaning.
    return refuse('profile-trust-mode-unavailable');
  }
  if (!STORABLE_TRUST_MODES.has(input.trustMode)) return refuse('profile-trust-mode-unknown');
  if (typeof input.planModeArmedDefault !== 'boolean') return refuse('profile-malformed');
  return Object.freeze({
    ok: true as const,
    profile: freezeProfile({
      id: input.id,
      name,
      trustMode: input.trustMode as AgentDelegationProfileTrustModeV1,
      operationPolicy: input.operationPolicy.classes,
      planModeArmedDefault: input.planModeArmedDefault,
    }),
  });
}

/**
 * The built-in fallback posture every degraded load resolves toward: review
 * every change, catalog-default (all-`allow`, i.e. no-opinion) policy, Plan
 * Mode off. It is MORE review than any stored profile could have removed,
 * because a policy only tightens and the trust dial's default is already the
 * strictest presentation.
 */
export function baselineAgentDelegationProfileV1(): AgentDelegationProfileV1 {
  return freezeProfile({
    id: 'baseline',
    name: 'Review Every Change',
    trustMode: 'review-every-change',
    operationPolicy: createDefaultAgentOperationPolicyV1().classes,
    planModeArmedDefault: false,
  });
}

/**
 * Strict parser for one stored profile record. Every failure is a coded
 * refusal; nothing is repaired, truncated, or coerced. The embedded operation
 * policy half goes through `parseAgentOperationPolicyDocumentV1` verbatim, so
 * its checksum, closed classes, and closed states are the policy module's own.
 */
export function parseAgentDelegationProfileV1(value: unknown): AgentDelegationProfileParseResultV1 {
  if (!isPlainRecord(value) || hasForbiddenKey(value)) return refuse('profile-malformed');
  const keys = Object.getOwnPropertyNames(value);
  if (keys.length !== PROFILE_RECORD_KEYS.length) return refuse('profile-malformed');
  for (const key of keys) if (!PROFILE_RECORD_KEYS.includes(key)) return refuse('profile-malformed');
  if (value.version !== AGENT_DELEGATION_PROFILE_VERSION) {
    return refuse('profile-version-unsupported');
  }
  if (
    typeof value.id !== 'string' ||
    !AGENT_DELEGATION_PROFILE_ID_PATTERN.test(value.id)
  ) {
    return refuse('profile-id-invalid');
  }
  const name = safeAgentRunGoalTextV1(value.name, 1, MAX_AGENT_DELEGATION_PROFILE_NAME_CHARS);
  if (name === null) return refuse('profile-name-invalid');
  if (value.trustMode === 'review-destructive-only') {
    return refuse('profile-trust-mode-unavailable');
  }
  if (typeof value.trustMode !== 'string' || !STORABLE_TRUST_MODES.has(value.trustMode)) {
    return refuse('profile-trust-mode-unknown');
  }
  if (typeof value.planModeArmedDefault !== 'boolean') return refuse('profile-malformed');
  if (
    value.durability !== 'local-preference-only' ||
    value.carriesSessionGrants !== false ||
    value.authorityGranted !== false
  ) {
    return refuse('profile-malformed');
  }
  const policy = parseAgentOperationPolicyDocumentV1(value.operationPolicy);
  if (!policy.ok) return refuse(policy.code);
  return Object.freeze({
    ok: true as const,
    profile: freezeProfile({
      id: value.id,
      name,
      trustMode: value.trustMode as AgentDelegationProfileTrustModeV1,
      operationPolicy: policy.policy.classes,
      planModeArmedDefault: value.planModeArmedDefault,
    }),
  });
}

/** The one library-shape rule, shared by export, serialize, and the store. */
export function agentDelegationProfileListProblemV1(
  profiles: readonly AgentDelegationProfileV1[],
): 'profile-library-too-large' | 'profile-duplicate-id' | null {
  if (profiles.length > MAX_AGENT_DELEGATION_PROFILES_V1) return 'profile-library-too-large';
  const seen = new Set<string>();
  for (const profile of profiles) {
    if (seen.has(profile.id)) return 'profile-duplicate-id';
    seen.add(profile.id);
  }
  return null;
}

function profileRecord(profile: AgentDelegationProfileV1): AgentDelegationProfileRecordV1 {
  return Object.freeze({
    version: AGENT_DELEGATION_PROFILE_VERSION,
    id: profile.id,
    name: profile.name,
    trustMode: profile.trustMode,
    operationPolicy: Object.freeze({
      schemaVersion: AGENT_OPERATION_POLICY_DOCUMENT_VERSION,
      classes: profile.operationPolicy,
      checksum: agentOperationPolicyChecksumV1(profile.operationPolicy),
    }),
    planModeArmedDefault: profile.planModeArmedDefault,
    durability: 'local-preference-only' as const,
    carriesSessionGrants: false as const,
    authorityGranted: false as const,
  });
}

/** Plain-data mirror of a record for canonical serialization. */
function recordData(record: AgentDelegationProfileRecordV1): Record<string, unknown> {
  return {
    authorityGranted: record.authorityGranted,
    carriesSessionGrants: record.carriesSessionGrants,
    durability: record.durability,
    id: record.id,
    name: record.name,
    operationPolicy: {
      checksum: record.operationPolicy.checksum,
      classes: { ...record.operationPolicy.classes },
      schemaVersion: record.operationPolicy.schemaVersion,
    },
    planModeArmedDefault: record.planModeArmedDefault,
    trustMode: record.trustMode,
    version: record.version,
  };
}

/**
 * Non-cryptographic 64-bit FNV-1a — a local mirror of the private
 * implementation in `agentOperationPolicy.ts` (itself following
 * `project/projectIntentPlan.ts`), mirrored rather than exported from a file
 * this lane does not own. Corruption detection only.
 */
function fnv1a64(source: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= BigInt(source.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

function documentChecksum(records: readonly AgentDelegationProfileRecordV1[]): string {
  const canonical = canonicalStableJson(
    records.map(recordData),
    AUTOMATION_CORE_BUDGETS.parser,
  );
  return AGENT_DELEGATION_PROFILE_DOCUMENT_VERSION + ':' + fnv1a64(canonical);
}

export function exportAgentDelegationProfileDocumentV1(
  profiles: readonly AgentDelegationProfileV1[],
): AgentDelegationProfileDocumentV1 {
  const problem = agentDelegationProfileListProblemV1(profiles);
  if (problem) throw new Error('delegation profile library cannot be exported: ' + problem);
  const records = Object.freeze(profiles.map(profileRecord));
  return Object.freeze({
    schemaVersion: AGENT_DELEGATION_PROFILE_DOCUMENT_VERSION,
    profiles: records,
    checksum: documentChecksum(records),
  });
}

/**
 * Canonical serialization, so export → import → export is byte-identical and
 * a diff of two exported libraries is a diff of two libraries. The record
 * fields are built explicitly, one by one — nothing outside the closed record
 * shape can ever reach the serialized bytes.
 */
export function serializeAgentDelegationProfileDocumentV1(
  profiles: readonly AgentDelegationProfileV1[],
): string {
  const document = exportAgentDelegationProfileDocumentV1(profiles);
  return canonicalStableJson(
    {
      checksum: document.checksum,
      profiles: document.profiles.map(recordData),
      schemaVersion: document.schemaVersion,
    },
    AUTOMATION_CORE_BUDGETS.parser,
  );
}

/**
 * Strict library-document parser. A partially valid document is refused whole
 * rather than merged; a checksum mismatch is a coded refusal, never a repair.
 */
export function parseAgentDelegationProfileDocumentV1(
  value: unknown,
): AgentDelegationProfileDocumentParseResultV1 {
  if (!isPlainRecord(value) || hasForbiddenKey(value)) return refuseDocument('profile-malformed');
  const keys = Object.getOwnPropertyNames(value);
  for (const key of keys) {
    if (key !== 'schemaVersion' && key !== 'profiles' && key !== 'checksum') {
      return refuseDocument('profile-malformed');
    }
  }
  if (!('schemaVersion' in value)) return refuseDocument('profile-malformed');
  if (value.schemaVersion !== AGENT_DELEGATION_PROFILE_DOCUMENT_VERSION) {
    return refuseDocument('profile-version-unsupported');
  }
  const rawProfiles = value.profiles;
  if (!Array.isArray(rawProfiles)) return refuseDocument('profile-malformed');
  if (rawProfiles.length > MAX_AGENT_DELEGATION_PROFILES_V1) {
    return refuseDocument('profile-library-too-large');
  }
  const profiles: AgentDelegationProfileV1[] = [];
  for (const raw of rawProfiles) {
    const parsed = parseAgentDelegationProfileV1(raw);
    if (!parsed.ok) return refuseDocument(parsed.code);
    profiles.push(parsed.profile);
  }
  const problem = agentDelegationProfileListProblemV1(profiles);
  if (problem) return refuseDocument(problem);
  if (typeof value.checksum !== 'string') return refuseDocument('profile-malformed');
  let expected: string;
  try {
    expected = documentChecksum(profiles.map(profileRecord));
  } catch (error) {
    if (error instanceof AutomationCoreValidationError) return refuseDocument('profile-malformed');
    throw error;
  }
  if (value.checksum !== expected) return refuseDocument('profile-document-checksum-mismatch');
  return Object.freeze({ ok: true as const, profiles: Object.freeze(profiles) });
}

/**
 * Text entry point. The byte cap is applied BEFORE `JSON.parse` so an
 * oversized paste never reaches the parser at all.
 */
export function parseAgentDelegationProfileDocumentTextV1(
  text: unknown,
): AgentDelegationProfileDocumentParseResultV1 {
  if (typeof text !== 'string') return refuseDocument('profile-malformed');
  if (new TextEncoder().encode(text).byteLength > AGENT_DELEGATION_PROFILE_DOCUMENT_MAX_BYTES) {
    return refuseDocument('profile-document-too-large');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return refuseDocument('profile-malformed');
  }
  return parseAgentDelegationProfileDocumentV1(parsed);
}

/**
 * What applying a profile would mean, decided entirely by the modules that
 * already own each decision. This object carries the exact
 * `AgentTrustPolicyChangeV1` produced by `changeAgentTrustPolicyV1` — the
 * same frozen object the trust dial's host boundary receives — so every
 * consumer sees the identical revocation contract a human dial click
 * produces.
 */
export interface AgentDelegationProfileApplicationV1 {
  readonly profileId: string;
  /** The exact object `changeAgentTrustPolicyV1` returned. Never rebuilt here. */
  readonly trustPolicyChange: AgentTrustPolicyChangeV1;
  /**
   * The mode the caller holds after this application: the profile's mode only
   * when the live availability verdict admitted it, otherwise `previousMode`
   * unchanged — the same fallback the dial's own host boundary performs.
   */
  readonly adoptedTrustMode: AgentTrustModeV1;
  /** The policy the ADR 0014 setter would then be handed. */
  readonly operationPolicy: AgentOperationPolicyV1;
  /** Classes this profile moves toward LESS review than the live policy: a confirm, not a refusal. */
  readonly loosenedClasses: readonly AgentOperationClassV1[];
  readonly planModeArmedDefault: boolean;
  /** Always empty. A profile can never carry a session grant. */
  readonly sessionGrants: readonly [];
  readonly authorityGranted: false;
}

/**
 * Pure application: re-adjudicates the stored posture against LIVE evidence
 * and forwards every verdict. No storage, no clock, no decision of its own.
 */
export async function applyAgentDelegationProfileV1(
  profile: AgentDelegationProfileV1,
  previousMode: AgentTrustModeV1,
  currentPolicy: AgentOperationPolicyV1,
  milestoneEvidence?: AgentTrustMilestoneEvidenceV1,
  allowlistEvidence?: AgentTrustAllowlistEvidenceV1,
): Promise<AgentDelegationProfileApplicationV1> {
  const operationPolicy = policyFromClassMap(profile.operationPolicy);
  const trustPolicyChange = await changeAgentTrustPolicyV1(
    previousMode,
    profile.trustMode,
    milestoneEvidence,
    allowlistEvidence,
  );
  const adoptedTrustMode = trustPolicyChange.availability.available
    ? profile.trustMode
    : previousMode;
  return Object.freeze({
    profileId: profile.id,
    trustPolicyChange,
    adoptedTrustMode,
    operationPolicy,
    loosenedClasses: agentOperationPolicyLooseningsV1(currentPolicy, operationPolicy),
    planModeArmedDefault: profile.planModeArmedDefault,
    sessionGrants: Object.freeze([]) as unknown as readonly [],
    authorityGranted: false as const,
  });
}
