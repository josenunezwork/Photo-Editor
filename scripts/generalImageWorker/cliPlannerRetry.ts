/** Shared retry constants and validation-feedback wording for local CLI planner/critic adapters. */

/** Abort a silent CLI turn after this many ms with zero output activity; distinct from the overall turn timeout so slow streaming models are never cut short. */
export const CLI_PLANNER_INACTIVITY_TIMEOUT_MS = 120_000;

/** Formats the exact structural or capability refusal reason for a single in-turn retry prompt. */
export function formatInvalidProposalRetryMessage(role: 'planner' | 'critic', rawDetail: string | null | undefined): string {
  const detail = rawDetail?.trim() || 'The proposal did not match the output schema or request capabilities.';
  return `Your previous response was rejected by schema/contract validation: ${detail}. Return exactly one valid ${role} JSON object matching the output schema and allowed capabilities for this request.`;
}

/** Formats a short in-session format correction when a model turn emits prose or malformed JSON instead of one raw JSON object. */
export function formatInvalidJsonRetryMessage(role: 'planner' | 'critic', compactSchemaReminder?: string): string {
  const lead = `Your previous reply could not be parsed as one raw JSON object. Return ONLY one raw JSON object {"proposal": ...} for this ${role} turn with no prose, no markdown fences, and no tool calls.`;
  return compactSchemaReminder ? `${lead}\n${compactSchemaReminder}` : lead;
}
