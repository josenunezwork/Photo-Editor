import type { AgentRunHistoryEntryV1 } from './agentRunHistoryStore';

/** String keys whose properties are optional on one stored history entry. */
type AgentRunHistoryEntryOptionalName = Extract<
  {
    [Name in keyof AgentRunHistoryEntryV1]-?: object extends Pick<
      AgentRunHistoryEntryV1,
      Name
    >
      ? Name
      : never;
  }[keyof AgentRunHistoryEntryV1],
  string
>;

/**
 * Compile-time parity with `AgentRunHistoryEntryV1`: adding, removing, or
 * making one of its properties optional breaks this record until the shared
 * exact-key grammar is updated deliberately.
 */
const AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAME_SET = {
  rewind: true,
  outcome: true,
  restorePoint: true,
  planBoard: true,
  autopilot: true,
} as const satisfies Readonly<
  Record<AgentRunHistoryEntryOptionalName, true>
>;

/**
 * The one optional-key grammar for every exact-shape reader of a stored Agent
 * Run history entry. Exact-record readers must consume this constant directly;
 * `agentRunHistoryEntryParity.test.ts` discovers and pins the complete set.
 */
export const AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES: readonly AgentRunHistoryEntryOptionalName[] =
  Object.freeze(
    Object.keys(
      AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAME_SET,
    ) as AgentRunHistoryEntryOptionalName[],
  );
