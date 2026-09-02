import {
  useCallback,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';

import type { AgentOperationAllowlistStateV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  agentOperationPolicySummaryV1,
  createDefaultAgentOperationPolicyV1,
  defaultAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyClassMapV1,
  type AgentOperationPolicyResolutionV1,
  type AgentOperationPolicySummaryV1,
  type AgentOperationPolicyV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import {
  clearAgentOperationPolicyV1,
  loadAgentOperationPolicyV1,
  saveAgentOperationPolicyV1,
  type AgentOperationPolicyWriteResultV1,
} from '@/lib/automation/agent/operation/agentOperationPolicyStore';

/** The workspace state this hook mirrors into, as explicit inputs. */
export interface AgentOperationPolicyWorkspaceInputsV1 {
  /**
   * ADR 0010: the session allowlist mirror stays owned by the workspace,
   * because proposal review timing reads it inside closures this hook never
   * sees. The hook only writes the mirror on the editor's explicit change
   * gesture.
   */
  readonly allowlistStateRef: MutableRefObject<AgentOperationAllowlistStateV1 | null>;
}

export interface AgentOperationPolicyWorkspaceV1 {
  /** The resolved tighten-only policy, as loaded or last edited. */
  readonly operationPolicy: AgentOperationPolicyResolutionV1;
  /**
   * The same resolution for closures that must read it at press time rather
   * than at render time (`run()` and `executeProposal` consult this).
   */
  readonly operationPolicyRef: MutableRefObject<AgentOperationPolicyResolutionV1>;
  /** ADR 0014 display projection: content-free counts only. */
  readonly operationPolicySummary: AgentOperationPolicySummaryV1;
  /** ADR 0014 display projection: closed enum values only. */
  readonly operationPolicyStates: AgentOperationPolicyClassMapV1 | undefined;
  readonly handleAllowlistChange: (
    state: AgentOperationAllowlistStateV1,
  ) => void;
  readonly handleOperationPolicyChange: (
    policy: AgentOperationPolicyV1,
  ) => AgentOperationPolicyWriteResultV1;
  readonly handleOperationPolicyReset: () => AgentOperationPolicyWriteResultV1;
}

/**
 * ADR 0014 operation-policy ownership, extracted verbatim from
 * `AgentRunWorkspace.tsx` (IMP61D E1).
 *
 * Invariant this module owns: the operation policy is **tighten-only** and
 * changes **only through an explicit human gesture** in the policy editor. It
 * only ever removes a deferral or refuses a class; it never grants anything,
 * and it is never placed in a provider request. An `unreadable` resolution is
 * a fail-closed state that survives a write that did not land: flipping to
 * `ready` on a failed write would hand back ADR 0010 milestone deferral for
 * every class on the strength of a gesture that repaired nothing.
 */
export function useAgentOperationPolicy({
  allowlistStateRef,
}: AgentOperationPolicyWorkspaceInputsV1): AgentOperationPolicyWorkspaceV1 {
  /**
   * ADR 0014 tighten-only operation policy, read once from local storage. It
   * only ever removes a deferral or refuses a class; it never grants anything,
   * and it is never placed in a provider request.
   */
  const [operationPolicy, setOperationPolicy] =
    useState<AgentOperationPolicyResolutionV1>(loadAgentOperationPolicyV1);
  const operationPolicyRef = useRef(operationPolicy);
  /**
   * ADR 0014 display projections. Both are content-free: counts and closed
   * enum values only, and neither is ever sent anywhere.
   */
  const operationPolicySummary = agentOperationPolicySummaryV1(
    operationPolicy.status === 'ready'
      ? operationPolicy.policy
      : createDefaultAgentOperationPolicyV1(),
  );
  const operationPolicyStates: AgentOperationPolicyClassMapV1 | undefined =
    operationPolicy.status === 'ready' ? operationPolicy.policy.classes : undefined;
  const handleAllowlistChange = useCallback(
    (state: AgentOperationAllowlistStateV1) => {
      // ADR 0010: mirror the session allowlist so proposal review timing can
      // consult it; never persisted, never authority.
      allowlistStateRef.current = state;
    },
    [allowlistStateRef],
  );
  /**
   * ADR 0014: the operation policy changes only through an explicit human
   * gesture in the policy editor. Persisting is best-effort — a failed write
   * returns a code to the editor and never throws into a render.
   *
   * An `unreadable` resolution is a fail-closed state, so it survives a write
   * that did not land: the write is attempted FIRST and the degraded resolution
   * is only cleared once the stored document was actually replaced. Flipping to
   * `ready` on a failed write would hand back ADR 0010 milestone deferral for
   * every class, and retire the forced-review notice, on the strength of an
   * operator gesture that repaired nothing.
   */
  const handleOperationPolicyChange = useCallback(
    (policy: AgentOperationPolicyV1) => {
      const write = saveAgentOperationPolicyV1(policy);
      if (!write.ok && operationPolicyRef.current.status === 'unreadable')
        return write;
      const resolution: AgentOperationPolicyResolutionV1 = Object.freeze({
        origin: 'stored' as const,
        policy,
        status: 'ready' as const,
      });
      operationPolicyRef.current = resolution;
      setOperationPolicy(resolution);
      return write;
    },
    [],
  );
  /**
   * ADR 0014 Reset to Catalog Defaults: the one path that overwrites an
   * unreadable stored document, and it removes the key rather than writing an
   * all-`allow` one, so "no policy" stays literally absent. A removal that
   * failed left the unreadable document on disk, so it leaves the degraded
   * resolution standing for the same reason as above.
   */
  const handleOperationPolicyReset = useCallback(() => {
    const write = clearAgentOperationPolicyV1();
    if (!write.ok && operationPolicyRef.current.status === 'unreadable')
      return write;
    const resolution = defaultAgentOperationPolicyResolutionV1();
    operationPolicyRef.current = resolution;
    setOperationPolicy(resolution);
    return write;
  }, []);
  return {
    handleAllowlistChange,
    handleOperationPolicyChange,
    handleOperationPolicyReset,
    operationPolicy,
    operationPolicyRef,
    operationPolicyStates,
    operationPolicySummary,
  };
}
