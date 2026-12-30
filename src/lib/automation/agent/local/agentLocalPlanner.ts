export const AGENT_LOCAL_PLANNER_SOURCE = 'local-planner' as const;

/**
 * ADR 0046 browser transports, reachable only in the agentic artifact and only
 * with a key the operator stored. Named distinctly from `'gemini'` — that
 * member is the loopback dev companion / hosted route, which holds no key of
 * the operator's and spends nothing of theirs.
 */
export const AGENT_BROWSER_PROVIDER_SOURCES_V1 = ['openai-browser', 'gemini-browser'] as const;
export type AgentBrowserProviderSourceV1 = typeof AGENT_BROWSER_PROVIDER_SOURCES_V1[number];

export type AgentRunSourceV1 =
  | 'gemini'
  | typeof AGENT_LOCAL_PLANNER_SOURCE
  | AgentBrowserProviderSourceV1;
