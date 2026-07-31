/**
 * The operational limits for Agent Run.  The protocol remains the single
 * source of the numeric limits; this module owns how the client applies them.
 */
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentRunBudgetV1,
} from './agentRunProtocol';

export const AGENT_RUN_DISPATCH_MIN_INTERVAL_MS = 1_050;

export const AGENT_RUN_OPERATIONAL_BUDGET: Readonly<AgentRunBudgetV1> = Object.freeze({
  maxMutations: MAX_AGENT_MUTATIONS,
  maxTurns: MAX_AGENT_TURNS,
  maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
});

export const AGENT_RUN_DISPATCH_CANCELLED = 'agent-run-dispatch-cancelled';

/** Waits for the local companion admission interval without retaining a timer after abort. */
export async function waitForAgentRunDispatchSlot(
  lastStartedAt: number | null,
  signal: AbortSignal,
  now: () => number = Date.now,
): Promise<void> {
  if (signal.aborted) throw new Error(AGENT_RUN_DISPATCH_CANCELLED);
  const remaining = Math.max(0, AGENT_RUN_DISPATCH_MIN_INTERVAL_MS - (now() - (lastStartedAt ?? 0)));
  if (remaining === 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, remaining);
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      reject(new Error(AGENT_RUN_DISPATCH_CANCELLED));
    };
    function done() {
      signal.removeEventListener('abort', abort);
      resolve();
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}
