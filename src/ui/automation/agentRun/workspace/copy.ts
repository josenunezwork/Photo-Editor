import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { countNoun } from '@/lib/shell/copyFormat';

export function agentRunAutomaticSourceSentence(effectiveLabel: string): string {
  return effectiveLabel
    ? `Chosen automatically: ${effectiveLabel}.`
    : 'Chosen automatically.';
}

export function agentRunProviderRecipientLabelV1(
  runSource: AgentRunSourceV1,
): string {
  return runSource === 'openai-browser' ? 'OpenAI' : 'Google Gemini';
}

export const AGENT_DIFF_COMPARISON_DETAIL_COPY =
  'Local before/after comparison of this edit. Rendered on this device; nothing here is sent anywhere.';

export const AGENT_BROWSER_PROVIDER_KEY_AUTHORITY_COPY =
  'A key you paste here stays on this device, in the same client-only storage as your projects. It is never written into a project file, a recipe, a receipt, an export, or a backup, and it travels only to the provider you chose. Storing one lets you pick that source; each run still asks before it spends the key.';

export function agentBrowserProviderArmSentenceV1(
  recipientLabel: string,
  maxTurns: number,
): string {
  return `Send this run to ${recipientLabel} using my stored key, for up to ${countNoun(maxTurns, 'turn')}. Each turn sends the displayed goal and bounded observations; every edit still needs my review here.`;
}

export function agentBrowserProviderSpendSentenceV1({
  maxProviderRequests,
  maxProviderRequestsPerTurn,
  maxTurns,
  recipientLabel,
}: {
  readonly maxProviderRequests: number;
  readonly maxProviderRequestsPerTurn: number;
  readonly maxTurns: number;
  readonly recipientLabel: string;
}): string {
  return `This run can send at most ${countNoun(maxProviderRequests, 'request')} to ${recipientLabel} — up to ${countNoun(maxTurns, 'turn')}, and up to ${countNoun(maxProviderRequestsPerTurn, 'request')} in a turn when a reply has to be corrected. Each request can carry the goal, a bounded observation, and the consented preview images. These are request counts, never a cost or a price: GIMPshop Web cannot see what your provider charges for them.`;
}

export const AGENT_CANVAS_REPLY_FALLBACK_TITLE = 'this edit';

export const AGENT_CANVAS_REPLY_FALLBACK_TARGET = 'the current document';

export const AGENT_CANVAS_REPLY_PEEK_REGION_LABEL_COPY = 'Agent Preview Controls';
