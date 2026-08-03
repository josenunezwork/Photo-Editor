import { useEffect, useId, useState } from "react";

import {
  agentTrustPolicyAvailabilityV1,
  changeAgentTrustPolicyV1,
  type AgentTrustMilestoneEvidenceV1,
  type AgentTrustModeV1,
  type AgentTrustPolicyAvailabilityV1,
  type AgentTrustPolicyChangeV1,
} from "@/lib/automation/agent/agentTrustPolicy";

export interface AgentTrustDialProps {
  /**
   * A local, verified Procedure M audit projection. It is not an execution
   * permit and is used only to decide whether the milestone presentation is
   * available for this mounted session.
   */
  readonly milestoneEvidence?: AgentTrustMilestoneEvidenceV1;
  /** An active execution lease freezes this session-only control. */
  readonly hasActiveLease?: boolean;
  /**
   * Required host boundary. Called synchronously with every resolved request,
   * including an unavailable one. The host must revoke the exact preview,
   * consent, and every unconsumed output, mask, and candidate grant before it
   * renders another actionable state. This dial never grants authority.
   */
  readonly onTrustPolicyChange: (change: AgentTrustPolicyChangeV1) => void;
  /** Opens the local Procedure M setup flow when milestone evidence is absent. */
  readonly onOpenProcedureSetup?: () => void;
}

type AvailabilityByMode = Readonly<
  Record<AgentTrustModeV1, AgentTrustPolicyAvailabilityV1 | null>
>;

const initialAvailability: AvailabilityByMode = {
  "review-every-change": null,
  "review-at-milestones": null,
  "review-destructive-only": null,
};

const modes: readonly AgentTrustModeV1[] = [
  "review-every-change",
  "review-at-milestones",
  "review-destructive-only",
];

function isAvailable(
  availability: AgentTrustPolicyAvailabilityV1 | null,
): boolean {
  return availability?.available === true;
}

/**
 * Session-only review presentation. Selection neither persists nor mints a
 * permit; execution keeps its own preview, consent, and lease checks.
 */
export function AgentTrustDial({
  milestoneEvidence,
  hasActiveLease = false,
  onTrustPolicyChange,
  onOpenProcedureSetup,
}: AgentTrustDialProps) {
  const groupId = useId();
  const [mode, setMode] = useState<AgentTrustModeV1>("review-every-change");
  const [availability, setAvailability] =
    useState<AvailabilityByMode>(initialAvailability);
  const [requesting, setRequesting] = useState<AgentTrustModeV1 | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void Promise.all(
      modes.map(
        async (candidate) =>
          [
            candidate,
            await agentTrustPolicyAvailabilityV1(candidate, milestoneEvidence),
          ] as const,
      ),
    ).then((result) => {
      if (!current) return;
      setAvailability(Object.fromEntries(result) as AvailabilityByMode);
    });
    return () => {
      current = false;
    };
  }, [milestoneEvidence]);

  const requestMode = async (requested: AgentTrustModeV1) => {
    if (hasActiveLease || requesting || requested === mode) return;
    setRequesting(requested);
    setNotice(null);
    try {
      const change = await changeAgentTrustPolicyV1(
        mode,
        requested,
        milestoneEvidence,
      );
      // This callback is deliberately synchronous: its host boundary revokes
      // stale review material before this component presents the result.
      onTrustPolicyChange(change);
      setAvailability((previous) => ({
        ...previous,
        [requested]: change.availability,
      }));
      if (change.availability.available) {
        setMode(requested);
        setNotice(
          `${change.availability.policy.label} is selected for this session only. Existing previews, consent, and unconsumed grants were revoked.`,
        );
      } else {
        setNotice(change.availability.reason);
        if (requested === "review-at-milestones") onOpenProcedureSetup?.();
      }
    } finally {
      setRequesting(null);
    }
  };

  const milestoneAvailability = availability["review-at-milestones"];
  const destructiveAvailability = availability["review-destructive-only"];
  const leaseReason =
    "An active execution lease cannot be changed. Finish, cancel, or recover the run before changing review policy.";

  return (
    <section
      aria-labelledby={`${groupId}-title`}
      className="rounded border border-border bg-panel p-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3
            className="text-[13px] font-medium text-primary"
            id={`${groupId}-title`}
          >
            Session Review Policy
          </h3>
          <p className="mt-1 text-[11px] leading-4 text-muted">
            This session-only dial changes how review is presented. It does not
            save a preference, grant execution authority, or alter an active
            lease.
          </p>
        </div>
        <span className="shrink-0 rounded border border-border bg-input px-2 py-1 text-[10px] tabular-nums text-secondary">
          Interactive S: 8 turns · 4 edits
        </span>
      </div>

      <fieldset
        aria-describedby={hasActiveLease ? `${groupId}-lease` : undefined}
        className="mt-3 grid gap-2"
        disabled={hasActiveLease}
      >
        <legend className="sr-only">Choose a session review policy</legend>
        <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded border border-border bg-input p-2 text-left hover:bg-hover has-[:checked]:border-accent has-[:checked]:bg-accent/10 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55">
          <input
            aria-describedby={`${groupId}-every-detail`}
            checked={mode === "review-every-change"}
            className="focus-ring mt-0.5"
            disabled={hasActiveLease}
            name={groupId}
            onChange={() => void requestMode("review-every-change")}
            type="radio"
            value="review-every-change"
          />
          <span>
            <span className="block text-[12px] font-medium text-primary">
              Review Every Change
            </span>
            <span
              className="block text-[11px] leading-4 text-muted"
              id={`${groupId}-every-detail`}
            >
              Interactive S. Review each proposed mutation before the run
              continues.
            </span>
          </span>
        </label>

        <label className="flex min-h-11 items-start gap-2 rounded border border-border bg-input p-2 text-left has-[:checked]:border-accent has-[:checked]:bg-accent/10 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55">
          <input
            aria-describedby={`${groupId}-milestone-detail`}
            checked={mode === "review-at-milestones"}
            className="focus-ring mt-0.5"
            disabled={!isAvailable(milestoneAvailability)}
            name={groupId}
            onChange={() => void requestMode("review-at-milestones")}
            type="radio"
            value="review-at-milestones"
          />
          <span className="flex-1">
            <span className="block text-[12px] font-medium text-primary">
              Review At Milestones
            </span>
            <span
              className="block text-[11px] leading-4 text-muted"
              id={`${groupId}-milestone-detail`}
            >
              {milestoneAvailability?.available === false
                ? milestoneAvailability.reason
                : "Procedure M only: up to four checked-local mutations between exact reviews."}
            </span>
          </span>
        </label>
        {!isAvailable(milestoneAvailability) ? (
          <button
            className="focus-ring min-h-11 justify-self-start rounded border border-border px-2 py-1 text-[11px] text-primary hover:bg-hover disabled:opacity-55"
            disabled={hasActiveLease || requesting !== null}
            onClick={() => void requestMode("review-at-milestones")}
            type="button"
          >
            Set Up Procedure M…
          </button>
        ) : null}

        <label className="flex min-h-11 items-start gap-2 rounded border border-border bg-input p-2 text-left has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55">
          <input
            aria-describedby={`${groupId}-destructive-detail`}
            checked={false}
            className="focus-ring mt-0.5"
            disabled
            name={groupId}
            type="radio"
            value="review-destructive-only"
          />
          <span>
            <span className="block text-[12px] font-medium text-primary">
              Review Destructive Only
            </span>
            <span
              className="block text-[11px] leading-4 text-muted"
              id={`${groupId}-destructive-detail`}
            >
              {destructiveAvailability?.available === false
                ? destructiveAvailability.reason
                : "Unavailable in this project."}
            </span>
          </span>
        </label>
      </fieldset>

      <p className="mt-3 rounded border border-yellow-400/35 bg-yellow-400/10 px-2 py-1 text-[11px] leading-4 text-yellow-100">
        Changing policy revokes any exact preview, consent, and unconsumed
        output, mask, or candidate grant. A fresh reviewed path is still
        required before execution.
      </p>
      {hasActiveLease ? (
        <p
          className="mt-2 text-[11px] leading-4 text-secondary"
          id={`${groupId}-lease`}
          role="status"
        >
          {leaseReason}
        </p>
      ) : null}
      {requesting ? (
        <p className="mt-2 text-[11px] text-secondary" role="status">
          Checking the requested local review policy…
        </p>
      ) : null}
      {notice ? (
        <p className="mt-2 text-[11px] leading-4 text-secondary" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
