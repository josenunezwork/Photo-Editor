/**
 * A remembered choice: the existing `ProjectAdjustmentV1` idea with an owner, a state and a way back. It reuses the
 * existing never-adjust table and the existing table of allowed overrides from `projectInference.ts`; copying either
 * would let the two drift, so both are imported and the test pins the never-adjust set by identity.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { DENIED_ADJUSTMENT_REASONS, RELAXABLE, type ProjectAdjustmentOutcome, type ProjectAdjustmentV1 } from '@/lib/automation/project/context/projectInference';
import { CONTEXT_HOLD_REASONS, type ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import { MAX_RECORD_REPLACEMENT_EPOCH } from './photoIdentity';
import { isProjectKeyParts, isRecordCount, isRecordHash, isRecordText, isRecordTime, recordDigest, type ProjectKeyV1 } from './recordPrimitives';
import { isAdjustmentOutcome } from './resultBasis';

export { DENIED_ADJUSTMENT_REASONS };   // the same Set object, not a copy

export const MAX_REMEMBERED_FIX_ROWS = 2_000;       // per project, every state counted
export const MAX_ACTIVE_REMEMBERED_FIXES = 200;     // per project
export const MAX_FIX_SOURCE_EVENTS = 32;

export type RememberedFixScopeV1 =
  | { readonly kind: 'photo'; readonly refId: string; readonly replacementEpoch: number }
  | { readonly kind: 'hold-reason'; readonly lookMethodId: string; readonly reason: ContextHoldReason };

/** Four kinds only. A setting-type fix ("make dark photos brighter") has no carrier in version 1. */
export type RememberedFixActionV1 =
  | { readonly kind: 'override'; readonly override: ProjectAdjustmentOutcome }
  | { readonly kind: 'use-original' }
  | { readonly kind: 'leave-out' }
  | { readonly kind: 'check-first' };

export type RememberedFixState = 'proposed' | 'active' | 'forgotten' | 'lapsed';
export type RememberedFixOrigin = 'explicit' | 'inferred';

export interface RememberedFixV1 {
  readonly v: 1;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly id: string;
  readonly scope: RememberedFixScopeV1;
  readonly action: RememberedFixActionV1;
  /** `recordDigest('action', { scope, action })` on fresh literals. */
  readonly actionDigest: Sha256Hex;
  readonly origin: RememberedFixOrigin;
  /** `seq` of the 'choice-made' events it was offered from, ascending, at most MAX_FIX_SOURCE_EVENTS. */
  readonly fromEventSeqs: readonly number[];
  readonly state: RememberedFixState;
  readonly createdAt: number;
  readonly stateAt: number;
  /** A remembered choice never touches a photo that already has a kept result. There is no other value. */
  readonly appliesTo: 'photos-without-a-kept-result';
  /** True exactly when the action is 'use-original' or 'leave-out': the person confirms it at the start of each run. */
  readonly confirmEachRun: boolean;
}

export type RememberedFixRefusal =
  | 'denied-reason' | 'override-not-allowed-for-reason' | 'override-needs-a-reason' | 'bad-shape';

export const REMEMBERED_FIX_TRANSITIONS: Readonly<Record<RememberedFixState, readonly RememberedFixState[]>> = {
  proposed: ['active', 'forgotten'],
  active: ['forgotten', 'lapsed'],
  forgotten: [],
  lapsed: [],
};

const HOLD_REASONS: ReadonlySet<string> = new Set(CONTEXT_HOLD_REASONS);
const STATES: ReadonlySet<string> = new Set<RememberedFixState>(['proposed', 'active', 'forgotten', 'lapsed']);
const ORIGINS: ReadonlySet<string> = new Set<RememberedFixOrigin>(['explicit', 'inferred']);

export function decodeRememberedFixScope(value: unknown): RememberedFixScopeV1 | null {
  const head = readExactDataRecord(value, { required: ['kind'], ignoreUnknownKeys: true });
  if (head?.kind === 'photo') {
    const r = readExactDataRecord(value, { required: ['kind', 'refId', 'replacementEpoch'] });
    if (!r || !isRecordText(r.refId, 256) || !isRecordCount(r.replacementEpoch, MAX_RECORD_REPLACEMENT_EPOCH)) return null;
    return { kind: 'photo', refId: r.refId, replacementEpoch: r.replacementEpoch };
  }
  if (head?.kind === 'hold-reason') {
    const r = readExactDataRecord(value, { required: ['kind', 'lookMethodId', 'reason'] });
    if (!r || !isRecordText(r.lookMethodId) || typeof r.reason !== 'string' || !HOLD_REASONS.has(r.reason)) return null;
    return { kind: 'hold-reason', lookMethodId: r.lookMethodId, reason: r.reason as ContextHoldReason };
  }
  return null;
}

export function decodeRememberedFixAction(value: unknown): RememberedFixActionV1 | null {
  const head = readExactDataRecord(value, { required: ['kind'], ignoreUnknownKeys: true });
  if (head?.kind === 'override') {
    const r = readExactDataRecord(value, { required: ['kind', 'override'] });
    return r && isAdjustmentOutcome(r.override) ? { kind: 'override', override: r.override } : null;
  }
  if (head?.kind === 'use-original' || head?.kind === 'leave-out' || head?.kind === 'check-first') {
    return readExactDataRecord(value, { required: ['kind'] }) ? { kind: head.kind } : null;
  }
  return null;
}

/** Null when the pair is allowed, else why not. */
export function rememberedFixRefusal(scope: RememberedFixScopeV1, action: RememberedFixActionV1): RememberedFixRefusal | null {
  if (scope.kind === 'photo') return action.kind === 'override' ? 'override-needs-a-reason' : null;
  if (DENIED_ADJUSTMENT_REASONS.has(scope.reason)) return 'denied-reason';
  if (action.kind !== 'override') return null;
  return RELAXABLE[scope.reason]?.includes(action.override) ? null : 'override-not-allowed-for-reason';
}

/** True when `to` is listed for `from`, and the actor is the one allowed: a run may only lapse an active choice. */
export function isLegalRememberedFixMove(from: RememberedFixState, to: RememberedFixState, by: 'person' | 'run'): boolean {
  if (!REMEMBERED_FIX_TRANSITIONS[from].includes(to)) return false;
  return to === 'lapsed' ? by === 'run' : by === 'person';
}

const scopeLiteral = (scope: RememberedFixScopeV1) => scope.kind === 'photo'
  ? { kind: scope.kind, refId: scope.refId, replacementEpoch: scope.replacementEpoch }
  : { kind: scope.kind, lookMethodId: scope.lookMethodId, reason: scope.reason };
const actionLiteral = (action: RememberedFixActionV1) =>
  action.kind === 'override' ? { kind: action.kind, override: action.override } : { kind: action.kind };

export function actionDigestOf(scope: RememberedFixScopeV1, action: RememberedFixActionV1): Promise<Sha256Hex> {
  return recordDigest('action', { scope: scopeLiteral(scope), action: actionLiteral(action) });
}

/** Whether the person confirms this action at the start of each run. */
export const confirmsEachRun = (action: RememberedFixActionV1): boolean => action.kind === 'use-original' || action.kind === 'leave-out';

const REMEMBERED_FIX_KEYS = [
  'v', 'projectId', 'projectCreatedAt', 'id', 'scope', 'action', 'actionDigest', 'origin', 'fromEventSeqs', 'state',
  'createdAt', 'stateAt', 'appliesTo', 'confirmEachRun',
] as const;

function decodeSeqs(value: unknown): readonly number[] | null {
  const list = readDenseDataArray(value, MAX_FIX_SOURCE_EVENTS);
  if (!list) return null;
  const out: number[] = [];
  for (const seq of Array.from(list)) {
    if (!isRecordCount(seq) || seq < 1 || (out.length > 0 && !(out[out.length - 1]! < seq))) return null;
    out.push(seq);
  }
  return out;
}

export function decodeRememberedFix(value: unknown): RememberedFixV1 | null {
  const r = readExactDataRecord(value, { required: REMEMBERED_FIX_KEYS });
  if (!r || r.v !== 1 || !isProjectKeyParts(r.projectId, r.projectCreatedAt) || !isRecordText(r.id)) return null;
  const scope = decodeRememberedFixScope(r.scope);
  const action = decodeRememberedFixAction(r.action);
  const fromEventSeqs = decodeSeqs(r.fromEventSeqs);
  if (!scope || !action || !fromEventSeqs || !isRecordHash(r.actionDigest)
    || typeof r.origin !== 'string' || !ORIGINS.has(r.origin) || typeof r.state !== 'string' || !STATES.has(r.state)
    || !isRecordTime(r.createdAt) || !isRecordTime(r.stateAt) || r.stateAt < r.createdAt
    || r.appliesTo !== 'photos-without-a-kept-result' || r.confirmEachRun !== confirmsEachRun(action)
    || rememberedFixRefusal(scope, action) !== null) return null;
  return {
    v: 1, projectId: r.projectId as string, projectCreatedAt: r.projectCreatedAt as number, id: r.id, scope, action,
    actionDigest: r.actionDigest, origin: r.origin as RememberedFixOrigin, fromEventSeqs, state: r.state as RememberedFixState,
    createdAt: r.createdAt, stateAt: r.stateAt, appliesTo: 'photos-without-a-kept-result', confirmEachRun: r.confirmEachRun,
  };
}

/** An existing inferred adjustment as a proposal. Null when the pair is not allowed. */
export async function rememberedFixFromAdjustment(
  adjustment: Pick<ProjectAdjustmentV1, 'version' | 'reason' | 'kind' | 'override'>,
  at: { readonly project: ProjectKeyV1; readonly lookMethodId: string; readonly id: string; readonly now: number; readonly fromEventSeqs: readonly number[] },
): Promise<RememberedFixV1 | null> {
  const scope: RememberedFixScopeV1 = { kind: 'hold-reason', lookMethodId: at.lookMethodId, reason: adjustment.reason };
  let action: RememberedFixActionV1;
  if (adjustment.kind === 'relax' && adjustment.override !== undefined) action = { kind: 'override', override: adjustment.override };
  else if (adjustment.kind === 'check-first') action = { kind: 'check-first' };
  else return null;
  if (rememberedFixRefusal(scope, action) !== null) return null;
  const row: RememberedFixV1 = {
    v: 1, projectId: at.project.projectId, projectCreatedAt: at.project.projectCreatedAt, id: at.id, scope, action,
    actionDigest: await actionDigestOf(scope, action), origin: 'inferred', fromEventSeqs: [...at.fromEventSeqs], state: 'proposed',
    createdAt: at.now, stateAt: at.now, appliesTo: 'photos-without-a-kept-result', confirmEachRun: confirmsEachRun(action),
  };
  return decodeRememberedFix(row);
}

/** The existing adjustment shape for a remembered choice the run already knows how to apply. Null for the rest. */
export function adjustmentShapeOf(fix: RememberedFixV1): Pick<ProjectAdjustmentV1, 'version' | 'reason' | 'kind' | 'override'> | null {
  if (fix.scope.kind !== 'hold-reason') return null;
  if (fix.action.kind === 'override') return { version: 1, reason: fix.scope.reason, kind: 'relax', override: fix.action.override };
  // No `override` key at all, matching how `inferProjectAdjustments` builds a check-first adjustment.
  if (fix.action.kind === 'check-first') return { version: 1, reason: fix.scope.reason, kind: 'check-first' };
  return null;
}
