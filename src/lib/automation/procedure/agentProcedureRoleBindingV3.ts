/**
 * V3's symbolic role authority.  This is intentionally a small facade over
 * the exact-object authority primitive, not over the V2 *runner*.  V3 never
 * turns its control-flow IR into a V2 procedure or dispatches V2 steps.
 */
import type { Document } from '@/model/Document';
import type { AgentProcedureV3 } from './agentProcedureV3';
import type { AgentProcedureV2 } from './agentProcedureV2';
import { canonicalStableJson } from '@/lib/automation/agent/agentProtocolJson';
import {
  confirmAgentProcedureRoleBindingV2,
  createAgentProcedureRoleCandidateSessionV2,
  revokeAgentProcedureRoleCandidateSessionV2,
  resolveAgentProcedureRoleV2,
  revokeAgentProcedureRoleAuthorityV2,
  type AgentProcedureRoleAuthorityV2,
  claimAgentProcedureRoleMutationV2,
  completeAgentProcedureRoleMutationClaimV2,
  executeAgentProcedureRoleSetLayerPropertiesClaimV2,
  releaseAgentProcedureRoleMutationClaimV2,
  type AgentProcedureRoleCandidateSessionV2,
} from './agentProcedureRoleBindingV2';

export const AGENT_PROCEDURE_ROLE_BINDING_V3 =
  'agent-procedure-role-binding-v3' as const;
export interface AgentProcedureRoleAuthorityV3 {
  readonly version: typeof AGENT_PROCEDURE_ROLE_BINDING_V3;
  readonly sourceDigest: string;
  readonly executionDigest: string;
  readonly bindingDigest: string;
  readonly revision: number;
  readonly documentEpoch: number;
  readonly generation: number;
  readonly roleCount: number;
}
export type AgentProcedureRoleCandidateSessionV3 =
  AgentProcedureRoleCandidateSessionV2;
const privateAuthorities = new WeakMap<object, AgentProcedureRoleAuthorityV2>();

function bindingProcedure(procedure: AgentProcedureV3): AgentProcedureV2 {
  // Role binding needs only the closed role schema. It must not carry V3
  // instructions/templates into the legacy execution surface.
  return Object.freeze({
    version: 'agent-procedure-v2',
    title: procedure.title,
    roles: procedure.roles,
    steps: Object.freeze([]),
  }) as AgentProcedureV2;
}
export function createAgentProcedureRoleCandidateSessionV3(
  document: Document | unknown,
  procedure: AgentProcedureV3,
  executionDigest: string,
  epoch: number,
): AgentProcedureRoleCandidateSessionV3 | null {
  return createAgentProcedureRoleCandidateSessionV2(
    document,
    bindingProcedure(procedure),
    executionDigest,
    epoch,
  );
}
/** Local lifecycle fence for a V3 candidate session; it never restores authority. */
export function revokeAgentProcedureRoleCandidateSessionV3(
  session: AgentProcedureRoleCandidateSessionV3 | unknown,
): boolean {
  return revokeAgentProcedureRoleCandidateSessionV2(session);
}
export async function confirmAgentProcedureRoleBindingV3(
  session: AgentProcedureRoleCandidateSessionV3 | unknown,
  selections: unknown,
  procedure: AgentProcedureV3,
  sourceDigest: string,
  executionDigest: string,
  options: Readonly<{
    getSnapshot: () => Readonly<{ document: Document; documentEpoch: number }>;
  }>,
): Promise<
  | Readonly<{ ok: true; authority: AgentProcedureRoleAuthorityV3 }>
  | Readonly<{ ok: false; reason: string }>
> {
  const result = await confirmAgentProcedureRoleBindingV2(
    session,
    selections,
    options,
  );
  if (!result.ok)
    return Object.freeze({ ok: false as const, reason: result.reason });
  const base = result.authority;
  // Defend against accidental cross-procedure/session use before minting V3.
  if (
    base.procedureDigest !== executionDigest ||
    procedure.roles.length !== base.roleCount
  ) {
    revokeAgentProcedureRoleAuthorityV2(base);
    return Object.freeze({ ok: false as const, reason: 'binding-unavailable' });
  }
  const authority = Object.freeze({
    version: AGENT_PROCEDURE_ROLE_BINDING_V3,
    sourceDigest,
    executionDigest,
    bindingDigest: base.bindingDigest,
    revision: base.revision,
    documentEpoch: base.documentEpoch,
    generation: base.generation,
    roleCount: base.roleCount,
  });
  privateAuthorities.set(authority, base);
  return Object.freeze({ ok: true as const, authority });
}
export function resolveAgentProcedureRoleV3(
  authority: AgentProcedureRoleAuthorityV3 | unknown,
  document: Document | unknown,
  role: string,
  epoch: number,
  generation: number,
): boolean {
  const base = privateAuthorities.get(authority as object);
  return (
    !!base &&
    resolveAgentProcedureRoleV2(base, document, role, epoch, generation).ok
  );
}
export function revokeAgentProcedureRoleAuthorityV3(
  authority: AgentProcedureRoleAuthorityV3 | unknown,
): boolean {
  const base = privateAuthorities.get(authority as object);
  return !!base && revokeAgentProcedureRoleAuthorityV2(base);
}
/** V3's interpreter calls this closed native command; no layer handle escapes. */
export interface ExecuteAgentProcedureRoleMutationOptionsV3 {
  readonly signal?: AbortSignal;
  /** Local lifecycle fence; it is evaluated by the V2 executor before commit. */
  readonly assertActive?: () => boolean;
  /** Synchronous local witness after exact publication, before digest settlement. */
  readonly onExactPublication?: (publication: import('@/lib/automation/agent/execution/agentExactStoreCommand').ExactAgentPublication) => void;
}
export interface AgentProcedureRoleMutationResultV3 {
  readonly committed: true;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly commandWitnessDigest: string;
  readonly invariantObservedDigest: string;
  readonly successor: AgentProcedureRoleAuthorityV3;
}

const DIGEST = /^[a-f0-9]{64}$/;
const PERMITTED_LAYER_PROPERTIES = ['visible', 'opacity', 'blendMode'] as const;
type PermittedLayerProperty = (typeof PERMITTED_LAYER_PROPERTIES)[number];

function active(options: ExecuteAgentProcedureRoleMutationOptionsV3): boolean {
  try {
    return (
      options.signal?.aborted !== true && options.assertActive?.() !== false
    );
  } catch {
    return false;
  }
}
async function digestNativeFacts(
  domain: 'command-witness' | 'invariant-observed',
  facts: Readonly<Record<string, unknown>>,
): Promise<string | null> {
  try {
    const bytes = new TextEncoder().encode(
      canonicalStableJson({
        version: AGENT_PROCEDURE_ROLE_BINDING_V3,
        domain,
        ...facts,
      }),
    );
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    let output = '';
    for (const byte of new Uint8Array(digest))
      output += byte.toString(16).padStart(2, '0');
    return DIGEST.test(output) ? output : null;
  } catch {
    return null;
  }
}
function isAllowedLayerDifference(
  before: Document,
  after: Document,
): Readonly<Record<PermittedLayerProperty, unknown>> | null {
  if (
    before.id !== after.id ||
    before.revision + 1 !== after.revision ||
    before.layers.length !== after.layers.length
  )
    return null;
  const documentKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of documentKeys)
    if (
      key !== 'layers' &&
      key !== 'revision' &&
      !Object.is(
        (before as unknown as Record<string, unknown>)[key],
        (after as unknown as Record<string, unknown>)[key],
      )
    )
      return null;
  let changedLayer = -1;
  let changedProperties: Readonly<
    Record<PermittedLayerProperty, unknown>
  > | null = null;
  for (let index = 0; index < before.layers.length; index += 1) {
    const previous = before.layers[index]!,
      next = after.layers[index]!;
    if (previous === next) continue;
    if (changedLayer !== -1 || previous.id !== next.id) return null;
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
    for (const key of keys)
      if (
        !(PERMITTED_LAYER_PROPERTIES as readonly string[]).includes(key) &&
        !Object.is(
          (previous as unknown as Record<string, unknown>)[key],
          (next as unknown as Record<string, unknown>)[key],
        )
      )
        return null;
    const values = Object.create(null) as Record<
      PermittedLayerProperty,
      unknown
    >;
    let materiallyChanged = false;
    for (const property of PERMITTED_LAYER_PROPERTIES) {
      values[property] = (next as unknown as Record<string, unknown>)[property];
      materiallyChanged ||= !Object.is(
        (previous as unknown as Record<string, unknown>)[property],
        values[property],
      );
    }
    if (!materiallyChanged) return null;
    changedLayer = index;
    changedProperties = Object.freeze(values);
  }
  return changedLayer === -1 ? null : changedProperties;
}
export async function executeAgentProcedureRoleMutationV3(
  authority: AgentProcedureRoleAuthorityV3,
  document: Document,
  role: string,
  epoch: number,
  args: Readonly<Record<string, unknown>>,
  snapshot: () => Readonly<{ document: Document | null; epoch: number }>,
  options: ExecuteAgentProcedureRoleMutationOptionsV3 | AbortSignal = {},
): Promise<AgentProcedureRoleMutationResultV3 | null> {
  const executionOptions: ExecuteAgentProcedureRoleMutationOptionsV3 =
    options instanceof AbortSignal ? { signal: options } : options;
  const base = privateAuthorities.get(authority);
  const initial = snapshot();
  if (
    !base ||
    !active(executionOptions) ||
    initial.document !== document ||
    initial.epoch !== epoch ||
    authority.documentEpoch !== epoch ||
    authority.revision !== document.revision
  )
    return null;
  const claim = claimAgentProcedureRoleMutationV2(
    base,
    document,
    role,
    epoch,
    authority.generation,
  );
  if (!claim) return null;
  const refuse = (): null => {
    releaseAgentProcedureRoleMutationClaimV2(claim);
    return null;
  };
  const outcome = await executeAgentProcedureRoleSetLayerPropertiesClaimV2(
    claim,
    document,
    epoch,
    authority.generation,
    args,
    {
      signal: executionOptions.signal,
      assertActive: executionOptions.assertActive,
      onExactPublication: executionOptions.onExactPublication,
    },
  );
  // A stop fence applies before dispatch and inside V2's native commit. Once
  // that executor returns its exact +1 receipt, settle its proven effect even
  // when Stop races in just after publication.
  if (
    !outcome ||
    outcome.code !== 'committed' ||
    outcome.revisionBefore !== document.revision ||
    outcome.revisionAfter !== document.revision + 1
  )
    return refuse();
  const next = snapshot();
  if (
    !next.document ||
    next.epoch !== epoch + 1 ||
    !isAllowedLayerDifference(document, next.document)
  )
    return refuse();
  const properties = isAllowedLayerDifference(document, next.document);
  if (!properties) return refuse();
  const advanced = completeAgentProcedureRoleMutationClaimV2(
    claim,
    next.document,
    next.epoch,
  );
  if (!advanced.ok) return null;
  const successor = Object.freeze({
    version: AGENT_PROCEDURE_ROLE_BINDING_V3,
    sourceDigest: authority.sourceDigest,
    executionDigest: authority.executionDigest,
    bindingDigest: advanced.authority.bindingDigest,
    revision: advanced.authority.revision,
    documentEpoch: advanced.authority.documentEpoch,
    generation: advanced.authority.generation,
    roleCount: advanced.authority.roleCount,
  });
  privateAuthorities.set(successor, advanced.authority);
  const facts = Object.freeze({
    sourceDigest: authority.sourceDigest,
    executionDigest: authority.executionDigest,
    bindingDigest: authority.bindingDigest,
    role,
    revisionBefore: outcome.revisionBefore,
    revisionAfter: outcome.revisionAfter,
    epochBefore: epoch,
    epochAfter: next.epoch,
    generationBefore: authority.generation,
    generationAfter: successor.generation,
  });
  const commandWitnessDigest = await digestNativeFacts(
    'command-witness',
    facts,
  );
  const invariantObservedDigest = await digestNativeFacts(
    'invariant-observed',
    Object.freeze({ ...facts, properties }),
  );
  if (!commandWitnessDigest || !invariantObservedDigest) {
    revokeAgentProcedureRoleAuthorityV2(advanced.authority);
    return null;
  }
  return Object.freeze({
    committed: true,
    revisionBefore: outcome.revisionBefore,
    revisionAfter: outcome.revisionAfter,
    commandWitnessDigest,
    invariantObservedDigest,
    successor,
  });
}
