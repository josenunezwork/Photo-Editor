/**
 * What each Agent Run tool does in words, and which ADR 0010 operation class it belongs to. Both tables are keyed by
 * the closed tool list; nothing here holds model text or grants anything.
 */

import type { AgentOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  AGENT_TOOL_NAMES,
  type AgentToolNameV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_TOOL_SURFACE_V1 } from '@/lib/automation/agent/agentToolSurface';

/**
 * Exhaustive tool copy. A new entry in `AGENT_TOOL_NAMES` fails to compile
 * until it is described here, which is the point: an unexplained tool must be
 * a deliberate decision, not an omission.
 */
export const AGENT_STEP_TOOL_COPY_V1: Readonly<Record<AgentToolNameV1, string>> = Object.freeze(
  Object.fromEntries(AGENT_TOOL_NAMES.map((tool) => [tool, AGENT_TOOL_SURFACE_V1[tool].stepCopy])) as Record<AgentToolNameV1, string>,
);

/**
 * Exhaustive tool → ADR 0010 operation class. `null` means the tool has no
 * capability-catalog entry backing it, which fails closed to `unexplained`
 * rather than borrowing a neighbouring class.
 */
export const AGENT_STEP_TOOL_CLASS_V1: Readonly<Record<AgentToolNameV1, AgentOperationClassV1 | null>> = Object.freeze(
  Object.fromEntries(AGENT_TOOL_NAMES.map((tool) => [tool, AGENT_TOOL_SURFACE_V1[tool].stepCapabilityClass])) as Record<AgentToolNameV1, AgentOperationClassV1 | null>,
);
