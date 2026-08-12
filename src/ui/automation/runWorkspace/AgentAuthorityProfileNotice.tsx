import type { AgentAuthorityProfileId } from "@/lib/automation/agent/agentAuthorityProfile";

import { statusMessage } from "./copy";

type AgentAuthorityProfileNoticeProps = Readonly<{
  authorityProfile: AgentAuthorityProfileId;
  statusCode: string;
}>;

/**
 * Status copy attached to the selected authority profile.
 *
 * Both notices are informational: they state what a profile does, and neither
 * is blocked on the operator. That is why neither carries an accent border any
 * more — on this surface an accent edge means "this is waiting for you", and
 * spending it on a standing fact is what made the waiting states invisible.
 */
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
          className="mt-3 rounded border border-border bg-panel p-3 text-[12px] leading-5 text-secondary"
          data-agent-run-status-code={statusCode}
          role="status"
        >
          {statusMessage(statusCode)}
        </p>
      ) : null}
      {authorityProfile === "project-l" ? (
        <p
          className="mt-3 rounded border border-border bg-panel p-3 text-[12px] leading-5 text-secondary"
          role="status"
        >
          Project L opens durable Batch Treatment in Jobs. It never grants
          interactive Agent Run mutation authority.
        </p>
      ) : null}
    </>
  );
}
