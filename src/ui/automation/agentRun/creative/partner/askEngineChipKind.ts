import type { EngineConnectionState } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';

/** The seven looks of Ask's header engine chip; the thirteen engine states, and whether a check is running, fold into them. */
export type AskEngineChipKind = 'unchecked' | 'checking' | 'device' | 'linking' | 'ready' | 'working' | 'attention';

export const ASK_ENGINE_CHIP_KINDS: readonly AskEngineChipKind[] = Object.freeze(['unchecked', 'checking', 'device', 'linking', 'ready', 'working', 'attention']);

/**
 * Folds an engine state into the chip's kind. The switch is exhaustive with no default, so a fourteenth state fails
 * typecheck here instead of falling silently into one of the looks. `probing` says a check is running now.
 */
export function askEngineChipKind(state: EngineConnectionState, probing = false): AskEngineChipKind {
  switch (state) {
    case 'absent': return 'device';
    // 'checking' is also where the engine starts before anyone has looked; the chip never looks by itself, so it
    // says "Not checked yet" unless a check is known to be running.
    case 'checking': return probing ? 'checking' : 'unchecked';
    case 'found': case 'proof-required': return 'linking';
    case 'connected': case 'replay': return 'ready';
    case 'working': return 'working';
    case 'origin-refused': case 'model-missing': case 'provider-limited': case 'runtime-unavailable': case 'interrupted': case 'capacity': return 'attention';
  }
}
