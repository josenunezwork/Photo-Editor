import type { EngineConnectionState } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';

/** The five looks of Ask's header engine chip; the thirteen engine states fold into them. */
export type AskEngineChipKind = 'device' | 'linking' | 'ready' | 'working' | 'attention';

export const ASK_ENGINE_CHIP_KINDS: readonly AskEngineChipKind[] = Object.freeze(['device', 'linking', 'ready', 'working', 'attention']);

/**
 * Folds an engine state into the chip's kind. The switch is exhaustive with no default, so a fourteenth state fails
 * typecheck here instead of falling silently into one of the looks.
 */
export function askEngineChipKind(state: EngineConnectionState): AskEngineChipKind {
  switch (state) {
    case 'absent': return 'device';
    case 'checking': case 'found': case 'proof-required': return 'linking';
    case 'connected': case 'replay': return 'ready';
    case 'working': return 'working';
    case 'origin-refused': case 'model-missing': case 'provider-limited': case 'runtime-unavailable': case 'interrupted': case 'capacity': return 'attention';
  }
}
