/**
 * Agent Run's wire ceilings, kept in a dependency-free leaf.
 *
 * `agentRunProtocol.ts` is the hub of the whole agent tool graph: it statically
 * imports every per-tool parser, the tool surface, and the capability catalog.
 * Durable-storage validators outside the agent surface (the interactive-run
 * checkpoint in `project/jobs/`) need only these four integers, and importing
 * them from the hub pinned ~60 kB of agent-only parsers into the precached
 * automation chunks. Declaring them here keeps one source of truth while
 * leaving the parser graph reachable solely from Agent Run's on-demand segment.
 *
 * `agentRunProtocol.ts` re-exports every constant below, so existing importers
 * are unaffected and must not be migrated en masse — only modules that would
 * otherwise drag the hub across a chunk boundary should import from here.
 */

export const MAX_AGENT_TURNS = 32;
export const MAX_AGENT_MUTATIONS = 8;
// Visual observations are provider-cost capacity, not document authority.
// Their ceiling intentionally does not track the mutation ceiling (ADR 0025).
export const MAX_AGENT_VISUAL_OBSERVATIONS = 24;
export const MAX_AGENT_JOURNAL_ENTRIES = 48;
