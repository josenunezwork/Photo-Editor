/**
 * ADR 0010 session operation allowlists.
 *
 * A grant here relaxes review *timing* for one closed, non-destructive
 * operation class from review-every-change to review-at-milestones. It is
 * never execution authority: per-mutation checkpoints and witnesses are
 * untouched. Only the closed reviewed, reversible class set is eligible;
 * destructive, spatial-pixel-writing, durable-output, whole-document geometry,
 * and every other excluded class stay review-every-change unconditionally.
 * This state must never be persisted (no IndexedDB, no localStorage) or
 * recorded in receipts as an authority claim.
 */
import { AGENT_CAPABILITY_CATALOG_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';

export const AGENT_OPERATION_ALLOWLIST_VERSION = 'agent-operation-allowlist-v1' as const;

/**
 * The closed operation-class vocabulary: exactly one class per capability
 * catalog entry. A test keeps this literal list byte-equal to the catalog ids
 * so a catalog change cannot silently widen or orphan a class.
 */
export const AGENT_OPERATION_CLASS_IDS_V1 = Object.freeze([
  'inspect-document',
  'non-destructive-effects',
  'portable-looks',
  'photo-actions',
  'layer-properties',
  'layer-stack',
  'layer-style-presets',
  'selection-algebra',
  'layer-transform',
  'raster-layer-flip',
  'canvas-size',
  'text-creation',
  'text-content-update',
  'paint-and-fill',
  'healing-and-clone',
  'liquify-and-content-aware',
  'palette-and-match-color',
  'crop-and-pixel-transform',
  'masks-and-merge',
  'layer-mask-authoring',
  'reviewed-bounded-export',
  'reviewed-cross-document-copy',
  'open-save',
  'local-3d-lut-import',
] as const);

export type AgentOperationClassV1 = (typeof AGENT_OPERATION_CLASS_IDS_V1)[number];

const OPERATION_CLASS_IDS = new Set<string>(AGENT_OPERATION_CLASS_IDS_V1);

export function parseAgentOperationClassV1(value: unknown): AgentOperationClassV1 | null {
  return typeof value === 'string' && OPERATION_CLASS_IDS.has(value)
    ? (value as AgentOperationClassV1)
    : null;
}

/**
 * ADR 0010/0021's closed non-destructive grant vocabulary. ADR 0021 adds
 * selection algebra, layer-mask authoring, and text creation as reversible,
 * undoable local operations. Expanding this list requires a new ADR, not a
 * code change.
 */
const ADR_0010_NON_DESTRUCTIVE_CLASSES = Object.freeze([
  'non-destructive-effects',
  'layer-properties',
  'selection-algebra',
  'layer-mask-authoring',
  'text-creation',
] as const satisfies readonly AgentOperationClassV1[]);

function catalogAdmitsAllowlisting(operationClass: AgentOperationClassV1): boolean {
  const item = AGENT_CAPABILITY_CATALOG_V1.find((candidate) => candidate.id === operationClass);
  return item !== undefined
    && item.availability === 'agent-run'
    && item.authority === 'agent-with-review'
    && (item.profiles ?? []).includes('procedure-m');
}

/**
 * Fail-closed intersection of the ADR list with live catalog authority
 * metadata: a class the catalog stops describing as a non-destructive,
 * milestone-capable, reviewed agent-run capability silently stops being
 * allowlistable, and a catalog edit alone cannot admit a class ADR 0010 does
 * not name.
 */
export const AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1: readonly AgentOperationClassV1[] =
  Object.freeze(ADR_0010_NON_DESTRUCTIVE_CLASSES.filter(catalogAdmitsAllowlisting));

export function isAllowlistableOperationClassV1(value: unknown): value is AgentOperationClassV1 {
  const parsed = parseAgentOperationClassV1(value);
  return parsed !== null && AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.includes(parsed);
}

/** Injectable clock so expiry is unit-testable without timers. */
export interface AgentOperationAllowlistClockV1 {
  readonly nowMs: () => number;
}

/** Bounded in-session lifetime; an abandoned tab must not hold a live grant. */
export const AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS = 30 * 60_000;

export const AGENT_OPERATION_ALLOWLIST_EXPIRY_REASONS_V1 = Object.freeze([
  'document-switched',
  'document-closed',
  'revoked-all',
] as const);

export type AgentOperationAllowlistExpiryReasonV1 =
  (typeof AGENT_OPERATION_ALLOWLIST_EXPIRY_REASONS_V1)[number];

export interface AgentOperationAllowlistGrantV1 {
  readonly operationClass: AgentOperationClassV1;
  readonly grantedAtMs: number;
  readonly expiresAtMs: number;
  /** The only admissible origin of a grant. */
  readonly gesture: 'explicit-human-toggle';
}

export interface AgentOperationAllowlistStateV1 {
  readonly version: typeof AGENT_OPERATION_ALLOWLIST_VERSION;
  /** The exact document this session allowlist is scoped to. */
  readonly documentId: string;
  /** The exact run this session allowlist is scoped to. */
  readonly runId: string;
  readonly grants: readonly AgentOperationAllowlistGrantV1[];
  /** Structural marker: this state must never reach durable storage. */
  readonly durability: 'in-memory-session-only';
  /** Always false: a grant changes review timing, never authority. */
  readonly authorityGranted: false;
}

export type AgentOperationAllowlistGrantResultV1 =
  | Readonly<{ readonly granted: true; readonly state: AgentOperationAllowlistStateV1 }>
  | Readonly<{
      readonly granted: false;
      readonly state: AgentOperationAllowlistStateV1;
      readonly code: 'class-not-allowlistable' | 'invalid-clock';
    }>;

/** Evaluation scope: allowlists never apply across documents, runs, or time. */
export interface AgentOperationAllowlistScopeV1 {
  readonly documentId: string;
  readonly runId: string;
  readonly nowMs: number;
}

function freezeState(
  documentId: string,
  runId: string,
  grants: readonly AgentOperationAllowlistGrantV1[],
): AgentOperationAllowlistStateV1 {
  return Object.freeze({
    version: AGENT_OPERATION_ALLOWLIST_VERSION,
    documentId,
    runId,
    grants: Object.freeze(grants.map((grant) => Object.freeze({ ...grant }))),
    durability: 'in-memory-session-only' as const,
    authorityGranted: false as const,
  });
}

function isValidTimeMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function createAgentOperationAllowlistV1(
  documentId: string,
  runId: string,
): AgentOperationAllowlistStateV1 {
  if (typeof documentId !== 'string' || documentId.length === 0) throw new Error('allowlist requires a document id');
  if (typeof runId !== 'string' || runId.length === 0) throw new Error('allowlist requires a run id');
  return freezeState(documentId, runId, []);
}

/**
 * Grants one allowlistable class from an explicit human gesture. Re-granting
 * an already granted class refreshes its expiry (it is the same gesture).
 * Any non-allowlistable, destructive, or unknown class fails closed and
 * leaves the state unchanged.
 */
export function grantAgentOperationClassV1(
  state: AgentOperationAllowlistStateV1,
  operationClass: unknown,
  clock: AgentOperationAllowlistClockV1,
): AgentOperationAllowlistGrantResultV1 {
  if (!isAllowlistableOperationClassV1(operationClass)) {
    return Object.freeze({ granted: false as const, state, code: 'class-not-allowlistable' as const });
  }
  const nowMs = clock.nowMs();
  if (!isValidTimeMs(nowMs)) {
    return Object.freeze({ granted: false as const, state, code: 'invalid-clock' as const });
  }
  const grant: AgentOperationAllowlistGrantV1 = {
    operationClass,
    grantedAtMs: nowMs,
    expiresAtMs: nowMs + AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS,
    gesture: 'explicit-human-toggle',
  };
  const remaining = state.grants.filter((existing) => existing.operationClass !== operationClass);
  return Object.freeze({
    granted: true as const,
    state: freezeState(state.documentId, state.runId, [...remaining, grant]),
  });
}

/** One-click revocation; revoking an absent class is a safe no-op. */
export function revokeAgentOperationClassV1(
  state: AgentOperationAllowlistStateV1,
  operationClass: AgentOperationClassV1,
): AgentOperationAllowlistStateV1 {
  return freezeState(
    state.documentId,
    state.runId,
    state.grants.filter((grant) => grant.operationClass !== operationClass),
  );
}

/** Document switch/close and revoke-all clear every grant at once. */
export function expireAgentOperationAllowlistV1(
  state: AgentOperationAllowlistStateV1,
  _reason: AgentOperationAllowlistExpiryReasonV1,
): AgentOperationAllowlistStateV1 {
  return freezeState(state.documentId, state.runId, []);
}

function grantIsLive(grant: AgentOperationAllowlistGrantV1, nowMs: number): boolean {
  return isValidTimeMs(grant.grantedAtMs)
    && isValidTimeMs(grant.expiresAtMs)
    // A clock observed before the grant existed is evidence of skew: fail closed.
    && nowMs >= grant.grantedAtMs
    && nowMs < grant.expiresAtMs;
}

/** Drops aged-out grants; useful for presentation, never required for safety. */
export function pruneAgentOperationAllowlistV1(
  state: AgentOperationAllowlistStateV1,
  nowMs: number,
): AgentOperationAllowlistStateV1 {
  if (!isValidTimeMs(nowMs)) return freezeState(state.documentId, state.runId, []);
  return freezeState(state.documentId, state.runId, state.grants.filter((grant) => grantIsLive(grant, nowMs)));
}

/**
 * The single fail-closed membership check. Every mismatch — absent state,
 * version drift, wrong document, wrong run, unknown class, non-allowlistable
 * class, invalid clock, expired or not-yet-valid grant — evaluates false.
 */
export function isAgentOperationClassAllowlistedV1(
  state: AgentOperationAllowlistStateV1 | null | undefined,
  operationClass: unknown,
  scope: AgentOperationAllowlistScopeV1,
): boolean {
  if (!state || state.version !== AGENT_OPERATION_ALLOWLIST_VERSION) return false;
  if (typeof scope.documentId !== 'string' || scope.documentId.length === 0) return false;
  if (typeof scope.runId !== 'string' || scope.runId.length === 0) return false;
  if (state.documentId !== scope.documentId || state.runId !== scope.runId) return false;
  if (!isValidTimeMs(scope.nowMs)) return false;
  if (!isAllowlistableOperationClassV1(operationClass)) return false;
  const grant = state.grants.find((candidate) => candidate.operationClass === operationClass);
  return grant !== undefined && grantIsLive(grant, scope.nowMs);
}

export function activeAgentOperationAllowlistClassesV1(
  state: AgentOperationAllowlistStateV1 | null | undefined,
  scope: AgentOperationAllowlistScopeV1,
): readonly AgentOperationClassV1[] {
  return AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.filter((operationClass) =>
    isAgentOperationClassAllowlistedV1(state, operationClass, scope));
}

/**
 * The only allowlist fact a receipt may carry (ADR 0010): that a milestone
 * review policy was active, and for how many classes. It is not consent, not
 * a grant record, and never an authority claim.
 */
export interface AgentOperationAllowlistReceiptNoteV1 {
  readonly kind: 'review-policy-note';
  readonly milestoneReviewPolicyActive: boolean;
  readonly activeClassCount: number;
  readonly authorityClaim: false;
}

export function agentOperationAllowlistReceiptNoteV1(
  state: AgentOperationAllowlistStateV1 | null | undefined,
  scope: AgentOperationAllowlistScopeV1,
): AgentOperationAllowlistReceiptNoteV1 {
  const activeClassCount = activeAgentOperationAllowlistClassesV1(state, scope).length;
  return Object.freeze({
    kind: 'review-policy-note' as const,
    milestoneReviewPolicyActive: activeClassCount > 0,
    activeClassCount,
    authorityClaim: false as const,
  });
}
