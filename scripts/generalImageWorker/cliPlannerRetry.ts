/** Shared retry constants and validation-feedback wording for local CLI planner/critic adapters. */

/** Abort a silent CLI turn after this many ms with zero output activity; distinct from the overall turn timeout so slow streaming models are never cut short. */
export const CLI_PLANNER_INACTIVITY_TIMEOUT_MS = 120_000;

/** Formats the exact structural or capability refusal reason for a single in-turn retry prompt. */
export function formatInvalidProposalRetryMessage(role: 'planner' | 'critic', rawDetail: string | null | undefined): string {
  const detail = rawDetail?.trim() || 'The proposal did not match the output schema or request capabilities.';
  return `Your previous response was rejected by schema/contract validation: ${detail}. Return exactly one valid ${role} JSON object matching the output schema and allowed capabilities for this request.`;
}
