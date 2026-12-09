import type { GeneralImageFollowupFailureCause } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { ASK_IMAGE_ROUTE_BLOCKED_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';

export const GENERAL_IMAGE_FOLLOWUP_CAUSE_COPY = Object.freeze({
  scopeRefused: 'The image service can’t be used for this change on this photo.',
  plannerCannot: 'The engine couldn’t work out how to make that change.',
  /** Follows a closed image route: rewording the request cannot open it, so no "try another way" is offered. */
  stillHere: 'Your current result is still here.',
} as const);

/**
 * One plain line for why the latest follow-up pass gave nothing, from the engine's closed cause. The four closed-route
 * causes reuse the Ask wording. `limit` is silent because its notice already says it; `unknown` and null are silent
 * because nothing true can be said.
 */
export function generalImageFollowupCauseLine(cause: GeneralImageFollowupFailureCause | null): string | null {
  switch (cause) {
    case 'consent-off':
    case 'service-unavailable':
    case 'provider-error':
    case 'no-headroom': return ASK_IMAGE_ROUTE_BLOCKED_COPY[cause];
    case 'scope-refused': return GENERAL_IMAGE_FOLLOWUP_CAUSE_COPY.scopeRefused;
    case 'planner-cannot': return GENERAL_IMAGE_FOLLOWUP_CAUSE_COPY.plannerCannot;
    case 'limit':
    case 'unknown':
    case null: return null;
  }
}

/** True when the cause is a closed image route, which another wording of the request cannot open. */
export function isGeneralImageFollowupRouteCause(cause: GeneralImageFollowupFailureCause | null): boolean {
  return cause === 'consent-off' || cause === 'service-unavailable' || cause === 'provider-error' || cause === 'no-headroom';
}
