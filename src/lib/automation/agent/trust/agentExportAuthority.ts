/**
 * The closed export vocabularies. Element order is part of the contract: the
 * request parser's `includes` checks and the declared provider schema both
 * read these arrays, so `agentExportRequest.ts` imports them rather than
 * restating them.
 */
export const AGENT_EXPORT_FORMATS_V1 = ['png', 'jpeg', 'webp', 'avif', 'tiff'] as const;
export const AGENT_EXPORT_BACKGROUNDS_V1 = ['transparent', 'white', 'black'] as const;
export const AGENT_EXPORT_SCOPES_V1 = ['document', 'active-layer', 'selection'] as const;

export type AgentExportFormatV1 = typeof AGENT_EXPORT_FORMATS_V1[number];
export type AgentExportBackgroundV1 = typeof AGENT_EXPORT_BACKGROUNDS_V1[number];
export type AgentExportScopeV1 = typeof AGENT_EXPORT_SCOPES_V1[number];
