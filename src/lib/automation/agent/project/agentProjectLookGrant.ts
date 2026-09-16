import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';

/**
 * CR9 (`.codex/cr9-do-this-to-the-rest.md` § 3B) — the counted grant, and
 * everything it deliberately is not.
 *
 * ADR 0075 Decision 2 says keeping the canary grants nothing beyond the canary,
 * and that a second explicit press grants exactly the displayed count. This
 * module is that sentence in code.
 *
 * It is a plain object in memory. It is never serialised, never persisted,
 * never attached to a Jobs record, an Assignment, a receipt, or an export —
 * because a permission a reload can reproduce is a standing permission, and
 * nobody agreed to one. The durable job says `executionAuthority: 'none'` and
 * means it; this registry is the only thing that ever says otherwise, and it
 * dies with the tab.
 *
 * Everything it holds is a WITNESS, not a value it may act on: run id and
 * source, the kept-canary witness, the Assignment id and digest, the project
 * id and the currentness it was granted against, the exact ordered target ids,
 * the recipe digest, and the count the person actually saw. A claim must match
 * all of them, and spends one count for one exact target — never a
 * substitute, never a target that arrived later.
 */

/** ADR 0075 Decision 3 — the grant expires on its own, without a press. */
/** Exact decoded durable scope, held only for the lifetime of one approval. */
export function projectLookGrantScopeBindingV1(scope: unknown): string {
  return canonicalStableJson(scope, { maxDepth: 8, maxNodes: 1_000, maxStringCodeUnits: 64_000, maxUtf8Bytes: 128_000 });
}

export const PROJECT_LOOK_GRANT_TTL_MS = 30 * 60 * 1_000;

export type AgentProjectLookGrantRevocationV1 =
  | 'expired'
  | 'ask-before-each'
  | 'stopped'
  | 'canary-undone'
  | 'run-drift'
  | 'assignment-drift'
  | 'project-drift'
  | 'recipe-drift'
  | 'rehearsal-drift'
  | 'target-drift'
  | 'uncertain-mutation'
  | 'unmounted'
  | 'spent';

export interface AgentProjectLookGrantV1 {
  readonly version: 1;
  readonly runId: string;
  readonly runSource: 'local-planner';
  readonly canaryKeepWitness: string;
  readonly assignmentId: string;
  readonly assignmentRecordDigest: string;
  readonly projectId: string;
  readonly projectUpdatedAt: number;
  readonly orderedTargetIds: readonly string[];
  readonly recipeDigest: string;
  /** Correlation with the displayed rehearsal; absent only on the legacy canary route. */
  readonly rehearsalDigest?: string;
  readonly grantedCount: number;
  readonly remainingCount: number;
  readonly grantedAt: number;
  readonly expiresAt: number;
}

export interface AgentProjectLookGrantRequestV1 {
  readonly runId: string;
  readonly runSource: string;
  readonly canaryKeepWitness: string;
  readonly assignmentId: string;
  readonly assignmentRecordDigest: string;
  readonly projectId: string;
  readonly projectUpdatedAt: number;
  readonly orderedTargetIds: readonly string[];
  readonly recipeDigest: string;
  /** Correlation with the displayed rehearsal; absent only on the legacy canary route. */
  readonly rehearsalDigest?: string;
  /** The number the person read on the button, passed back for comparison. */
  readonly displayedCount: number;
}

export type AgentProjectLookGrantResultV1 =
  | { readonly status: 'granted'; readonly grant: AgentProjectLookGrantV1 }
  | {
      readonly status: 'refused';
      readonly reason: 'provider-seat' | 'count-mismatch' | 'no-targets' | 'duplicate-targets' | 'too-many-targets' | 'invalid-rehearsal-digest';
    };

/** ADR 0060's ceiling minus the canary, which is one of the photos it covers. */
export const MAX_PROJECT_LOOK_GRANT_TARGETS = 23;

/**
 * Mints one grant from one press.
 *
 * The count is not derived here; it is COMPARED. The button showed a number,
 * and if that number is not exactly the number of ordered targets the caller
 * is handing over, the two disagree about what the person agreed to and the
 * grant is refused rather than reconciled.
 */
export function createAgentProjectLookGrantV1(
  request: AgentProjectLookGrantRequestV1,
  now: number,
): AgentProjectLookGrantResultV1 {
  // ADR 0075 Decision 1: this exception exists on the keyless seat only. A
  // provider seat keeps the ADR 0028 bridge, whatever else is true.
  if (request.runSource !== 'local-planner') return { status: 'refused', reason: 'provider-seat' };
  if (request.rehearsalDigest !== undefined && !/^[a-f0-9]{64}$/.test(request.rehearsalDigest)) {
    return { status: 'refused', reason: 'invalid-rehearsal-digest' };
  }
  if (request.orderedTargetIds.length === 0) return { status: 'refused', reason: 'no-targets' };
  if (new Set(request.orderedTargetIds).size !== request.orderedTargetIds.length) {
    return { status: 'refused', reason: 'duplicate-targets' };
  }
  if (request.orderedTargetIds.length > MAX_PROJECT_LOOK_GRANT_TARGETS) {
    return { status: 'refused', reason: 'too-many-targets' };
  }
  if (request.displayedCount !== request.orderedTargetIds.length) {
    return { status: 'refused', reason: 'count-mismatch' };
  }
  return {
    status: 'granted',
    grant: Object.freeze({
      version: 1,
      runId: request.runId,
      runSource: 'local-planner',
      canaryKeepWitness: request.canaryKeepWitness,
      assignmentId: request.assignmentId,
      assignmentRecordDigest: request.assignmentRecordDigest,
      projectId: request.projectId,
      projectUpdatedAt: request.projectUpdatedAt,
      orderedTargetIds: Object.freeze([...request.orderedTargetIds]),
      recipeDigest: request.recipeDigest,
      ...(request.rehearsalDigest !== undefined ? { rehearsalDigest: request.rehearsalDigest } : {}),
      grantedCount: request.orderedTargetIds.length,
      remainingCount: request.orderedTargetIds.length,
      grantedAt: now,
      expiresAt: now + PROJECT_LOOK_GRANT_TTL_MS,
    }),
  };
}

export interface AgentProjectLookGrantRegistryV1 {
  /** Binds one grant to one durable job id. A second bind for that id refuses. */
  register(jobId: string, grant: AgentProjectLookGrantV1, scopeBinding?: string): boolean;
  /** True while a live, unexpired grant is bound to this job. */
  hasLiveGrant(jobId: string, now: number): boolean;
  /** Spends one count on one exact target. `false` means: do not mutate it. */
  claimTarget(jobId: string, documentRefId: string, now: number, rehearsalDigest?: string, scopeBinding?: string): boolean;
  revoke(jobId: string, reason: AgentProjectLookGrantRevocationV1): void;
  revokeAll(reason: AgentProjectLookGrantRevocationV1): void;
  /** Read-only view for copy and tests. Never handed to durable code. */
  peek(jobId: string): AgentProjectLookGrantV1 | null;
  /** Why a grant is gone, for the sentence a person reads. */
  lastRevocation(jobId: string): AgentProjectLookGrantRevocationV1 | null;
}

/**
 * The process-wide registry. It is a module singleton because a grant belongs
 * to a tab, not to a component: a re-render, a remount, or a route change must
 * not create a second grant, and closing the tab must destroy this one.
 */
export function createAgentProjectLookGrantRegistryV1(): AgentProjectLookGrantRegistryV1 {
  const grants = new Map<string, AgentProjectLookGrantV1>();
  const scopeBindings = new Map<string, string>();
  const claimed = new Map<string, Set<string>>();
  const revocations = new Map<string, AgentProjectLookGrantRevocationV1>();

  const dropExpired = (jobId: string, now: number): void => {
    const grant = grants.get(jobId);
    if (grant && now >= grant.expiresAt) {
      grants.delete(jobId);
      scopeBindings.delete(jobId);
      claimed.delete(jobId);
      revocations.set(jobId, 'expired');
    }
  };

  return {
    register(jobId, grant, scopeBinding) {
      dropExpired(jobId, grant.grantedAt);
      // One press, one grant, one job. Re-registering would let a second press
      // silently top the count back up.
      if (grants.has(jobId)) return false;
      grants.set(jobId, grant);
      if (scopeBinding !== undefined) scopeBindings.set(jobId, scopeBinding);
      claimed.set(jobId, new Set());
      revocations.delete(jobId);
      return true;
    },
    hasLiveGrant(jobId, now) {
      dropExpired(jobId, now);
      return grants.has(jobId);
    },
    claimTarget(jobId, documentRefId, now, rehearsalDigest, scopeBinding) {
      dropExpired(jobId, now);
      const grant = grants.get(jobId);
      if (!grant) return false;
      // Never downgrade a rehearsed approval to the legacy route. Drift
      // revokes the entire remaining grant, rather than skipping one target.
      if (grant.rehearsalDigest !== rehearsalDigest
        || (scopeBindings.has(jobId) && scopeBindings.get(jobId) !== scopeBinding)) {
        grants.delete(jobId);
        scopeBindings.delete(jobId);
        claimed.delete(jobId);
        revocations.set(jobId, 'rehearsal-drift');
        return false;
      }
      // The target must be one the person saw counted, and must not already
      // have been claimed. A replacement for a skipped photo is a different
      // decision, and this grant does not cover it.
      if (!grant.orderedTargetIds.includes(documentRefId)) return false;
      const spent = claimed.get(jobId) ?? new Set<string>();
      if (spent.has(documentRefId)) return false;
      if (grant.remainingCount <= 0) return false;
      spent.add(documentRefId);
      claimed.set(jobId, spent);
      const next: AgentProjectLookGrantV1 = { ...grant, remainingCount: grant.remainingCount - 1 };
      if (next.remainingCount <= 0) {
        grants.delete(jobId);
        scopeBindings.delete(jobId);
        revocations.set(jobId, 'spent');
      } else {
        grants.set(jobId, Object.freeze(next));
      }
      return true;
    },
    revoke(jobId, reason) {
      if (!grants.has(jobId) && !revocations.has(jobId)) return;
      grants.delete(jobId);
      scopeBindings.delete(jobId);
      claimed.delete(jobId);
      revocations.set(jobId, reason);
    },
    revokeAll(reason) {
      for (const jobId of [...grants.keys()]) {
        grants.delete(jobId);
        scopeBindings.delete(jobId);
        claimed.delete(jobId);
        revocations.set(jobId, reason);
      }
    },
    peek(jobId) {
      return grants.get(jobId) ?? null;
    },
    lastRevocation(jobId) {
      return revocations.get(jobId) ?? null;
    },
  };
}
