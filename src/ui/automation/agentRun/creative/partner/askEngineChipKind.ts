import type { EngineConnectionState } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';

/**
 * The five looks of Ask's header engine chip. `hidden` renders nothing: the chip speaks only when there is a fact
 * (connected, working, gone since it was connected, or a problem to look at).
 */
export type AskEngineChipKind = 'hidden' | 'on' | 'working' | 'off' | 'attention';

export const ASK_ENGINE_CHIP_KINDS: readonly AskEngineChipKind[] = Object.freeze(['hidden', 'on', 'working', 'off', 'attention']);

/**
 * Folds an engine state, and whether this browser has connected to an engine before, into the chip's kind. The switch
 * is exhaustive with no default, so a new state fails typecheck here instead of falling silently into a look.
 * `checking` is never a look of its own: the component keeps what it showed before while a check runs.
 */
export function askEngineChipKind(state: EngineConnectionState, seen: boolean): AskEngineChipKind {
  switch (state) {
    case 'checking': return 'hidden';
    // An engine that is not there is news only to someone who has had one.
    case 'absent': return seen ? 'off' : 'hidden';
    case 'connected': case 'replay': return 'on';
    case 'working': return 'working';
    // Found or asking for its link: an engine is running and needs a click to pair, which the door offers.
    case 'found': case 'proof-required':
    case 'origin-refused': case 'wrong-version': case 'model-missing': case 'provider-limited': case 'runtime-unavailable': case 'interrupted': case 'capacity': return 'attention';
  }
}
