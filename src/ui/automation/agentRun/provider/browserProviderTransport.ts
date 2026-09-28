/**
 * ADR 0046 — the workspace's seam to the BYO-key browser provider transport
 * (`src/lib/automation/provider/agentBrowserProviderTurn.ts`).
 *
 * Mirrors `hostedProviderTransport.ts` deliberately, because the workspace
 * should have exactly one shape for "a provider route that may or may not be
 * available right now". What differs is which gate has to hold.
 *
 * What this seam guarantees:
 *
 * - **Gate off ⇒ `null`.** A non-agentic artifact, an absent key, or a run the
 *   operator has not armed all resolve to `null`, and the workspace then
 *   behaves exactly as it does with no provider at all. Three independent
 *   conditions, all required, none of them inferable from the other two:
 *   compiled-in (`__AGENTIC_PROVIDERS__`), stored (the key), consented (the
 *   grant). A stored key is emphatically not the third.
 * - **The key is read per turn, never held.** The binding closes over the
 *   provider and the grant, not over key material; each `requestTurn` re-reads
 *   the store, so a key the operator forgot mid-run stops working immediately
 *   rather than living on in a closure.
 * - **The allowance is spent before the request leaves.** Consumption happens
 *   ahead of dispatch and is never refunded, because once bytes are in flight
 *   the operator cannot un-send them — the same reasoning `agentExportAuthority`
 *   applies to a download it has begun.
 * - **Failures arrive as the closed companion codes.** The turn module already
 *   speaks the six hosted codes, which are a strict subset of the companion
 *   set, so re-throwing them as `AgentCompanionFailureError` leaves every
 *   downstream budget, review, consent, witness, and receipt surface untouched.
 *
 * Tests mock this module exactly like they mock `agentCompanion`.
 */
import {
  AgentCompanionFailureError,
} from '@/lib/automation/provider/agentCompanion';
import {
  AGENT_BROWSER_PROVIDER_MODELS_V1,
  agentBrowserProviderTurnAvailable,
  runAutopilotBrowserProviderTurnV1,
  runAgentBrowserProviderTurnV1,
  type AgentBrowserProviderV1,
} from '@/lib/automation/provider/agentBrowserProviderTurn';
import {
  agentBrowserProviderGrantRemainingV1,
  consumeAgentBrowserProviderGrantV1,
} from '@/lib/automation/agent/trust/agentBrowserProviderConsent';
import type { AgentBrowserProviderSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentTurnResponseV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AutopilotAgentTurnResultV1 } from '@/lib/automation/provider/agentCompanion';
import { getProviderKey } from '@/lib/library/providerKeyStore';

/**
 * The run-source member and the provider id are deliberately different strings:
 * `'gemini'` already names the loopback/hosted route, so the BYO-key source has
 * to be distinguishable from it in the selector, the receipt, and every copy
 * table. An exhaustive `Record` makes adding a source without a route a
 * compile error.
 */
export const AGENT_BROWSER_PROVIDER_FOR_SOURCE_V1: Readonly<
  Record<AgentBrowserProviderSourceV1, AgentBrowserProviderV1>
> = Object.freeze({
  'gemini-browser': 'gemini',
  'openai-browser': 'openai',
});

/** Everything the seam needs to decide whether this run may reach a provider. */
export interface AgentBrowserProviderBindingInputV1 {
  readonly documentId: string;
  /** The one-use grant minted by this run's arming gesture; `null` until armed. */
  readonly grant: object | null;
  readonly provider: AgentBrowserProviderV1;
  readonly runId: string;
}

/** A resolved binding. It holds no key material — only the identity of a route. */
export interface AgentBrowserProviderTransportV1 {
  readonly model: string;
  readonly provider: AgentBrowserProviderV1;
  /** Outbound turns the arming gesture has left, for display only. */
  readonly remainingTurns: number;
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
 * True when this artifact compiled the BYO-key transports in at all. Re-exported
 * through the seam so the workspace has one import surface for the whole route
 * and never has to reach past it into the transport module.
 */
export { agentBrowserProviderTurnAvailable };

/**
 * True when a key for this provider exists in the client-only library scope.
 * Deliberately answers only "is a source selectable", never "what is the key" —
 * this is what the source picker and the settings surface are allowed to know.
 */
export async function browserProviderKeyStoredV1(
  provider: AgentBrowserProviderV1,
): Promise<boolean> {
  if (!agentBrowserProviderTurnAvailable()) return false;
  return (await getProviderKey(provider)) !== null;
}

/**
 * Resolve the browser provider transport, or `null` when the ADR 0046 triple
 * gate (agentic artifact AND a stored key AND an armed run) does not hold.
 */
export async function resolveAgentBrowserProviderTransportV1(
  input: AgentBrowserProviderBindingInputV1,
): Promise<AgentBrowserProviderTransportV1 | null> {
  if (!agentBrowserProviderTurnAvailable()) return null;
  if (agentBrowserProviderGrantRemainingV1(input.grant) < 1) return null;
  if ((await getProviderKey(input.provider)) === null) return null;
  return Object.freeze({
    model: AGENT_BROWSER_PROVIDER_MODELS_V1[input.provider],
    provider: input.provider,
    remainingTurns: agentBrowserProviderGrantRemainingV1(input.grant),
    requestTurn: async (
      request: unknown,
      options: { readonly planArmed?: boolean; readonly signal?: AbortSignal },
    ): Promise<AgentTurnResponseV1> => {
      // Fresh read per turn: a key the operator forgot, or a grant that a
      // document change revoked, must stop this run's next turn with zero bytes
      // sent — not merely be absent from the next run.
      if (options.signal?.aborted) throw new AgentCompanionFailureError('timeout');
      const apiKey = await getProviderKey(input.provider);
      if (options.signal?.aborted) throw new AgentCompanionFailureError('timeout');
      if (apiKey === null) throw new AgentCompanionFailureError('companion-unavailable');
      const consumed = consumeAgentBrowserProviderGrantV1(input.grant, {
        documentId: input.documentId,
        provider: input.provider,
        runId: input.runId,
      });
      if (!consumed.ok) throw new AgentCompanionFailureError('companion-unavailable');
      const result = await runAgentBrowserProviderTurnV1({
        apiKey,
        planArmed: options.planArmed,
        provider: input.provider,
        request,
        signal: options.signal,
      });
      if (!result.ok) throw new AgentCompanionFailureError(result.code);
      return result.proposal;
    },
    requestAutopilotTurn: async (
      request: unknown,
      options: { readonly signal?: AbortSignal },
    ): Promise<AutopilotAgentTurnResultV1> => {
      if (options.signal?.aborted) throw new AgentCompanionFailureError('timeout', 0);
      const apiKey = await getProviderKey(input.provider);
      if (options.signal?.aborted) throw new AgentCompanionFailureError('timeout', 0);
      if (apiKey === null) throw new AgentCompanionFailureError('companion-unavailable', 0);
      const consumed = consumeAgentBrowserProviderGrantV1(input.grant, {
        documentId: input.documentId,
        provider: input.provider,
        runId: input.runId,
      });
      if (!consumed.ok) throw new AgentCompanionFailureError('companion-unavailable', 0);
      const result = await runAutopilotBrowserProviderTurnV1({
        apiKey,
        provider: input.provider,
        request,
        signal: options.signal,
      });
      if (!result.ok) throw new AgentCompanionFailureError(result.code, result.providerRequestCount);
      if (result.providerRequestCount !== 1 && result.providerRequestCount !== 2) {
        throw new AgentCompanionFailureError('invalid-response');
      }
      return Object.freeze({ proposal: result.proposal, providerRequestCount: result.providerRequestCount });
    },
  });
}
