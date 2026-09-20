import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

import {
  agentRunDirectProviderTransferSentenceV1,
  agentRunProviderRecipientLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';

/**
 * Display-only locality facts for the source whose bytes a run would use.
 *
 * The workspace supplies its locked-or-draft `activeRunSource`; this mapper
 * never examines a selection, a key, or a transport binding. Keeping the
 * source and variant together prevents a null ordinary-provider transport
 * from being rendered as the unrelated local planner.
 */
interface AgentRunSourcePresentationBaseV1 {
  readonly providerVariant: 'companion' | 'hosted' | null;
  readonly sourceLabel: string;
}

export type AgentRunSourcePresentationV1 =
  | Readonly<
      AgentRunSourcePresentationBaseV1 & {
        readonly kind: 'local';
      }
    >
  | Readonly<
      AgentRunSourcePresentationBaseV1 & {
        readonly directTransferSentence: string;
        readonly kind: 'direct-provider';
      }
    >
  | Readonly<
      AgentRunSourcePresentationBaseV1 & {
        readonly kind: 'provider';
      }
    >;

function unreachableRunSourceV1(runSource: never): never {
  throw new Error(`Unsupported Agent Run source: ${runSource}`);
}

/** Projects the active source into the one locality description shared by chrome and Settings. */
export function presentAgentRunSourceV1({
  providerVariant,
  runSource,
}: {
  readonly providerVariant: 'companion' | 'hosted' | null;
  readonly runSource: AgentRunSourceV1;
}): AgentRunSourcePresentationV1 {
  switch (runSource) {
    case 'local-planner':
      return {
        kind: 'local',
        providerVariant,
        sourceLabel: 'On-device',
      };
    case 'openai-browser':
    case 'gemini-browser': {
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
    case 'gemini':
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
    default:
      return unreachableRunSourceV1(runSource);
  }
}
