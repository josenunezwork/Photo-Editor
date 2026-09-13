/**
 * ADR 0029 follow-up — the workspace's seam to the hosted `agent-provider-turn`
 * transport (`src/lib/automation/provider/hostedAgentTransport.ts`).
 *
 * The transport itself is deliberately pure: it takes a gate (hosted config +
 * a signed-in session token) per call and holds nothing. The workspace,
 * though, only has the app-wide hosted-access context, whose Supabase client
 * is exposed as `unknown` so the SDK's types stay out of the eager bundle.
 * This module is the narrowing boundary between the two, in the
 * `asSyncClient` idiom: duck-check exactly the surface we call
 * (`auth.getSession()`), fail closed to `null` on anything else.
 *
 * What this seam guarantees:
 *
 * - **Gate off ⇒ `null`.** No context, hosted disabled, no client, or no
 *   signed-in session token all resolve to `null`, and the workspace then
 *   behaves byte-identically to the pre-ADR-0029 build (keyless planner
 *   only). `hostedAgentTransportAvailable` — the ADR's pure predicate — is
 *   the single authority on the decision.
 * - **The token is read per turn, never stored.** Supabase sessions refresh;
 *   a binding resolved minutes ago must not pin a stale token. Each
 *   `requestTurn` re-reads the gate, and a gate that has gone stale fails
 *   closed inside the transport as `companion-unavailable` — the identical
 *   code the workspace already handles for an absent dev companion.
 * - **No credential-shaped state.** The binding holds the access context
 *   reference, not a token; the transport's own option types cannot carry a
 *   provider key (ADR 0029 §5).
 *
 * Tests mock this module exactly like they mock `agentCompanion`.
 */
import type { AgentTurnResponseV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentCompanionStatus, AutopilotAgentTurnResultV1 } from '@/lib/automation/provider/agentCompanion';
import {
  getHostedAgentTransportStatus,
  hostedAgentTransportAvailable,
  requestAutopilotHostedAgentTurn,
  requestHostedAgentTurn,
  type HostedAgentTransportConfig,
  type HostedAgentTransportGate,
} from '@/lib/automation/provider/hostedAgentTransport';

/**
 * The minimal hosted-access surface this seam reads.
 * `HostedAccessContextValue` satisfies it structurally.
 */
export interface HostedProviderAccessLike {
  readonly config: {
    readonly enabled: boolean;
    readonly supabaseUrl: string;
    readonly supabaseAnonKey: string;
  };
  readonly getSyncClient: (() => unknown) | null;
}

/** An inert, resolved hosted transport binding; no key material anywhere. */
export interface HostedAgentRunTransportV1 {
  /** The fixed hosted route's ready status (model/profile, ADR 0029 §7). */
  readonly status: AgentCompanionStatus;
  requestTurn(
    request: unknown,
    options: { readonly planArmed?: boolean; readonly signal?: AbortSignal },
  ): Promise<AgentTurnResponseV1>;
  /** Optional for legacy provider test doubles; callers must fail closed when absent. */
  requestAutopilotTurn?: (
    request: unknown,
    options: { readonly signal?: AbortSignal },
  ) => Promise<AutopilotAgentTurnResultV1>;
}

/**
 * Object-like, not "record": an array passes, deliberately. This duck-checks an
 * opaque SDK object whose shape we do not own, so it asks only the question the
 * reads below depend on — "can I look up a property on this?" — and leaves the
 * rejecting to the per-field checks. Named `isObjectLike` rather than `isRecord`
 * (IMP56 B1) precisely because it is not the house `isRecord` from `@/lib/guards`,
 * which excludes arrays.
 */
function isObjectLike(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/**
 * Duck-read the signed-in session's access token from the opaque Supabase
 * client. Anything unexpected — no client, no `auth.getSession`, a rejected
 * promise, a non-string token — reads as "no session", never as a throw.
 */
async function readSessionAccessToken(
  access: HostedProviderAccessLike,
): Promise<string | null> {
  try {
    const client = access.getSyncClient?.();
    if (!isObjectLike(client) || !isObjectLike(client.auth)) return null;
    const getSession = client.auth.getSession;
    if (typeof getSession !== 'function') return null;
    const result: unknown = await getSession.call(client.auth);
    if (!isObjectLike(result) || !isObjectLike(result.data)) return null;
    const session = result.data.session;
    if (!isObjectLike(session)) return null;
    const token = session.access_token;
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

async function readGate(
  access: HostedProviderAccessLike | null,
): Promise<HostedAgentTransportGate> {
  if (!access || access.config.enabled !== true) {
    return { auth: null, config: null };
  }
  const config: HostedAgentTransportConfig = {
    enabled: true,
    supabaseUrl: access.config.supabaseUrl,
    supabaseAnonKey: access.config.supabaseAnonKey,
  };
  const token = await readSessionAccessToken(access);
  return { auth: token === null ? null : { accessToken: token }, config };
}

/**
 * Resolve the hosted provider transport, or `null` when the ADR 0029 double
 * gate (hosted build config AND a signed-in session) does not hold. The
 * returned binding's `requestTurn` re-runs the entire companion validation
 * ladder inside `requestHostedAgentTurn` and throws the closed
 * `AgentCompanionFailureError` codes, so the workspace's downstream handling
 * is byte-unchanged from a dev-companion turn.
 */
export async function resolveHostedAgentRunTransportV1(
  access: HostedProviderAccessLike | null,
): Promise<HostedAgentRunTransportV1 | null> {
  const gate = await readGate(access);
  if (!hostedAgentTransportAvailable(gate)) return null;
  const status = getHostedAgentTransportStatus(gate);
  return Object.freeze({
    status,
    requestTurn: async (
      request: unknown,
      options: { readonly planArmed?: boolean; readonly signal?: AbortSignal },
    ): Promise<AgentTurnResponseV1> => {
      // Fresh gate per turn: sessions refresh and can end. A gate that no
      // longer holds fails closed inside the transport (companion-unavailable)
      // with zero bytes sent.
      const turnGate = await readGate(access);
      return requestHostedAgentTurn(request, {
        auth: turnGate.auth,
        config: turnGate.config,
        planArmed: options.planArmed,
        signal: options.signal,
      });
    },
    requestAutopilotTurn: async (
      request: unknown,
      options: { readonly signal?: AbortSignal },
    ): Promise<AutopilotAgentTurnResultV1> => {
      const turnGate = await readGate(access);
      return requestAutopilotHostedAgentTurn(request, {
        auth: turnGate.auth,
        config: turnGate.config,
        signal: options.signal,
      });
    },
  });
}
