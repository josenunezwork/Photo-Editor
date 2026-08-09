import type { AgentAuthorityProfileId } from "@/lib/automation/agent/agentAuthorityProfile";

import { statusMessage } from "./copy";

type AgentAuthorityProfileNoticeProps = Readonly<{
  authorityProfile: AgentAuthorityProfileId;
  statusCode: string;
}>;

/** Status copy attached to the selected authority profile. */
export function AgentAuthorityProfileNotice({
  authorityProfile,
  statusCode,
}: AgentAuthorityProfileNoticeProps) {
  return (
    <>
      {statusCode === "profile-changed-recapture-required" &&
      authorityProfile !== "interactive-s" ? (
        <p
          aria-live="polite"
          className="mt-2 rounded border border-border bg-panel p-2 text-[11px] text-secondary"
          data-agent-run-status-code={statusCode}
          role="status"
        >
          {statusMessage(statusCode)}
        </p>
      ) : null}
      {authorityProfile === "project-l" ? (
        <p
          className="mt-2 rounded border border-accent/30 bg-accent/10 p-2 text-[11px] leading-4 text-secondary"
          role="status"
        >
          Project L opens durable Batch Treatment in Jobs. It never grants
          interactive Agent Run mutation authority.
        </p>
      ) : null}
    </>
  );
}
