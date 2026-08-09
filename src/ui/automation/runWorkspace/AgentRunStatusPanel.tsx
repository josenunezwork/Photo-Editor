import type { AgentTurnStreamStageV1 } from "@/lib/automation/agent/agentRunProtocol";

import { AgentSaysLiveStream } from "./AgentSaysLiveStream";
import { STREAM_STAGE_COPY, statusMessage } from "./copy";
import type { AgentRunStage, TimelineOutcome } from "./types";

type AgentRunStatusPanelProps = Readonly<{
  latestOutcome: TimelineOutcome | undefined;
  spatialGoal: boolean;
  stage: AgentRunStage;
  statusCode: string;
  streamStage: AgentTurnStreamStageV1 | null;
  subscribeAgentSaysLive: (listener: (text: string | null) => void) => () => void;
}>;

/** Live Agent Run state, excluding Local Region Review's separate local workflow. */
export function AgentRunStatusPanel({
  latestOutcome,
  spatialGoal,
  stage,
  statusCode,
  streamStage,
  subscribeAgentSaysLive,
}: AgentRunStatusPanelProps) {
  if (
    spatialGoal ||
    (stage === "idle" &&
      (statusCode === "checking-companion" ||
        statusCode === "companion-incompatible" ||
        statusCode === "companion-unavailable" ||
        statusCode === "companion-ready"))
  )
    return null;

  return (
    <>
      <div
        {...(latestOutcome === "failed"
          ? { role: "alert" as const }
          : { "aria-live": "polite", role: "status" as const })}
        className="mt-2 rounded border border-border bg-panel p-2 text-[11px] text-secondary"
        data-agent-run-stage={stage}
        data-agent-run-status-code={statusCode}
        data-agent-run-stream-stage={
          streamStage && stage === "requesting" ? streamStage : undefined
        }
      >
        {streamStage && stage === "requesting"
          ? STREAM_STAGE_COPY[streamStage]
          : statusMessage(statusCode)}
      </div>
      {stage === "requesting" ? (
        <AgentSaysLiveStream subscribe={subscribeAgentSaysLive} />
      ) : null}
    </>
  );
}
