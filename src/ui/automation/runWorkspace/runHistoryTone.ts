import {
  AGENT_RUN_TERMINAL_TONE_LABELS,
  agentRunTerminalTone,
  type AgentRunTerminalToneV1 as TerminalStatusTone,
} from "@/lib/automation/agent/agentRunInsights";

export type { TerminalStatusTone };
export { agentRunTerminalTone as terminalStatusTone };

export const TONE_HEADINGS: Readonly<Record<TerminalStatusTone, string>> =
  AGENT_RUN_TERMINAL_TONE_LABELS;

/** Row classes remain UI-only; status classification stays in the agent core. */
export const TONE_ROW_CLASSES: Readonly<Record<TerminalStatusTone, string>> =
  Object.freeze({
    completed: "border-border bg-panel text-secondary",
    stopped: "border-yellow-400/30 bg-yellow-400/10 text-yellow-100",
    attention: "border-danger/60 bg-danger/10 text-primary",
    update: "border-border bg-panel text-secondary",
  });
