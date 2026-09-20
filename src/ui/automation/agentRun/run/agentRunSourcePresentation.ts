import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

import {
  agentRunDirectProviderTransferSentenceV1,
  agentRunProviderRecipientLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';

export type AgentRunSourcePresentationKindV1 = 'direct-provider' | 'local' | 'provider';

/**
 * Display-only locality facts for the source whose bytes a run would use.
 *
 * The workspace supplies its locked-or-draft `activeRunSource`; this mapper
 * never examines a selection, a key, or a transport binding. Keeping the
 * source and variant together prevents a null ordinary-provider transport
 * from being rendered as the unrelated local planner.
 */
export interface AgentRunSourcePresentationV1 {
  readonly directTransferSentence?: string;
  readonly kind: AgentRunSourcePresentationKindV1;
  readonly providerVariant: 'companion' | 'hosted' | null;
  readonly sourceLabel: string;
}

/** Projects the active source into the one locality description shared by chrome and Settings. */
export function presentAgentRunSourceV1({
  providerVariant,
  runSource,
}: {
  readonly providerVariant: 'companion' | 'hosted' | null;
  readonly runSource: AgentRunSourceV1;
}): AgentRunSourcePresentationV1 {
  if (runSource === 'local-planner') {
    return {
      kind: 'local',
      providerVariant,
      sourceLabel: 'On-device',
    };
  }
  if (runSource === 'openai-browser' || runSource === 'gemini-browser') {
    const recipientLabel = agentRunProviderRecipientLabelV1(runSource);
    return {
      directTransferSentence: agentRunDirectProviderTransferSentenceV1(
        recipientLabel,
        true,
      ),
      kind: 'direct-provider',
      providerVariant,
      sourceLabel:
        runSource === 'openai-browser'
          ? 'OpenAI (your API key)'
          : 'Gemini (your API key)',
    };
  }
  return {
    kind: 'provider',
    providerVariant,
    sourceLabel:
      providerVariant === 'hosted'
        ? 'Hosted Gemini'
        : providerVariant === 'companion'
          ? 'Gemini companion'
          : 'Gemini unavailable',
  };
}
