import { AGENT_RUN_OPERATIONAL_BUDGET } from "@/lib/automation/agent/agentRunBudget";
import type { AgentAuthorityProfileId } from "@/lib/automation/agent/agentAuthorityProfile";
import type { AgentOperationAllowlistStateV1 } from "@/lib/automation/agent/agentOperationAllowlist";
import type {
  AgentOperationPolicyRefusalCodeV1,
  AgentOperationPolicySummaryV1,
} from "@/lib/automation/agent/agentOperationPolicy";
import type { AgentTrustPolicyChangeV1 } from "@/lib/automation/agent/agentTrustPolicy";
import { AgentTrustDial } from "../AgentTrustDial";

import type { CompanionState } from "./types";

/**
 * The collapsed "Run Settings & Privacy" disclosure: authority-profile choice,
 * the live budget counters, companion connection, the checkpoint handoff, the
 * ADR 0010 trust dial, and the Gemini transfer disclosure.
 *
 * It is presentation only. Every gate it renders — whether a profile can be
 * switched, whether a lease is held, whether a checkpoint can be saved — is
 * decided by the workspace and arrives already resolved, so this surface can
 * neither widen authority nor outlive the run that granted it.
 */
export function AgentRunSettingsDisclosure({
  authorityLocked,
  authorityProfile,
  authorityProfileLabel,
  bindProjectLProfile,
  checkpointDisabled,
  companionState,
  documentId,
  hasActiveLease,
  mutations,
  onAllowlistChange,
  onOpenProcedureSetup,
  onRecheckCompanion,
  onSaveCheckpoint,
  onSelectAuthorityProfile,
  onTrustPolicyChange,
  operationPolicyDegradedCode,
  operationPolicySummary,
  recheckDisabled,
  runId,
  showCompanion,
  spatialGoal,
  turns,
  visuals,
}: {
  /** A bounded action or exact recovery holds the execution lease. */
  readonly authorityLocked: boolean;
  readonly authorityProfile: AgentAuthorityProfileId;
  readonly authorityProfileLabel: string;
  readonly bindProjectLProfile: (node: HTMLButtonElement | null) => void;
  readonly checkpointDisabled: boolean;
  readonly companionState: CompanionState;
  readonly documentId: string | undefined;
  readonly hasActiveLease: boolean;
  readonly mutations: number;
  readonly onAllowlistChange: (state: AgentOperationAllowlistStateV1) => void;
  readonly onOpenProcedureSetup: () => void;
  readonly onRecheckCompanion: () => void;
  readonly onSaveCheckpoint: () => void;
  readonly onSelectAuthorityProfile: (next: AgentAuthorityProfileId) => void;
  readonly onTrustPolicyChange: (change: AgentTrustPolicyChangeV1) => void;
  /** ADR 0014 degraded read; present means the stored policy could not be used. */
  readonly operationPolicyDegradedCode?: AgentOperationPolicyRefusalCodeV1;
  /** ADR 0014 content-free counts only; never a class list. */
  readonly operationPolicySummary: AgentOperationPolicySummaryV1;
  readonly recheckDisabled: boolean;
  readonly runId: string | undefined;
  readonly showCompanion: boolean;
  readonly spatialGoal: boolean;
  readonly turns: number;
  readonly visuals: number;
}) {
  return (
      <details
        className="mt-2 overflow-hidden rounded border border-border bg-panel text-[11px] text-secondary"
        data-testid="agent-run-settings"
      >
        <summary
          aria-label="Run Settings & Privacy"
          className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 px-2 py-1.5 hover:bg-hover"
        >
          <span className="min-w-0">
            <span className="block font-medium text-primary">
              Run Settings &amp; Privacy
            </span>
            <span className="block truncate text-[10px] text-muted">
              {authorityProfileLabel} · bounded local authority
            </span>
          </span>
          {authorityProfile === "interactive-s" ? (
            <span className="shrink-0 text-[10px] numeric text-muted">
              {turns}/{AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} turns
            </span>
          ) : null}
        </summary>
        <div className="border-t border-border p-2">
          <fieldset className="rounded border border-border bg-input p-1">
            <legend className="px-1 text-[10px] font-medium text-primary">
              Automation Authority
            </legend>
            <div className="grid grid-cols-1 gap-1">
              {(
                [
                  [
                    "interactive-s",
                    "Interactive S",
                    `Runs here · ${AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} turns, ${AGENT_RUN_OPERATIONAL_BUDGET.maxMutations} edits, ${AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations} views · review after every edit`,
                  ],
                  [
                    "procedure-m",
                    "Procedure M",
                    "Runs locally · up to 16 edits · review after every edit by default; separately approved checked-local spans may include up to four edits",
                  ],
                  [
                    "project-l",
                    "Project L",
                    "Durable Batch Treatment · route to Jobs · no interactive mutation",
                  ],
                ] as const
              ).map(([id, label, detail]) => (
                <button
                  aria-describedby={
                    authorityLocked
                      ? "agent-authority-profile-unavailable"
                      : undefined
                  }
                  aria-pressed={authorityProfile === id}
                  className="focus-ring min-h-11 rounded border border-transparent px-2 py-1 text-left text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45 aria-pressed:border-accent aria-pressed:bg-active"
                  disabled={authorityLocked}
                  key={id}
                  onClick={() => onSelectAuthorityProfile(id)}
                  ref={id === "project-l" ? bindProjectLProfile : undefined}
                  type="button"
                >
                  <span className="block font-medium">{label}</span>
                  <span
                    className={
                      authorityProfile === id
                        ? "block text-[10px] leading-4 text-primary"
                        : "block text-[10px] leading-4 text-secondary"
                    }
                  >
                    {detail}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>
          {authorityLocked ? (
            <p
              aria-live="polite"
              className="mt-1 text-[10px] leading-4 text-secondary"
              id="agent-authority-profile-unavailable"
            >
              Authority profiles are temporarily unavailable while a bounded
              action or exact recovery holds the execution lease.
            </p>
          ) : null}
          {authorityProfile === "interactive-s" ? (
            <>
              <div className="mt-2 grid grid-cols-3 gap-1 rounded border border-border bg-input p-2 text-[10px] numeric text-muted">
                <span>
                  Turns {turns}/{AGENT_RUN_OPERATIONAL_BUDGET.maxTurns}
                </span>
                <span>
                  Edits {mutations}/{AGENT_RUN_OPERATIONAL_BUDGET.maxMutations}
                </span>
                <span>
                  Views {visuals}/
                  {AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations}
                </span>
              </div>
              {!showCompanion ? (
                <p className="mt-2 rounded border border-accent/30 bg-accent/10 p-2 text-[10px] leading-4 text-secondary">
                  Local planner is deterministic and on-device. It makes no network request, needs no account, and every proposed edit still goes through the same review and native Undo.
                </p>
              ) : companionState === "ready" ? (
                <div className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded border border-border bg-input pl-2 text-[10px] text-muted">
                  <span>Connected · Gemini 3.6 Flash</span>
                  <button
                    className="focus-ring min-h-11 rounded border-l border-border px-2 text-[11px] text-primary hover:bg-hover disabled:opacity-45"
                    disabled={recheckDisabled}
                    onClick={() => onRecheckCompanion()}
                    type="button"
                  >
                    Recheck Connection
                  </button>
                </div>
              ) : (
                <details className="mt-2 rounded border border-border bg-input px-2 text-[10px] leading-4 text-muted">
                  <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-primary">
                    Connection Help
                  </summary>
                  <p className="pb-2">
                    Start the local companion with{" "}
                    <code>
                      ~/.config/ai-keys/run.zsh npm run automation:agent-companion
                    </code>
                    , then choose Recheck Connection. Your provider key stays in
                    the local wrapper.
                  </p>
                </details>
              )}
              <button
                className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                disabled={checkpointDisabled}
                onClick={() => onSaveCheckpoint()}
                type="button"
              >
                Save Checkpoint to Jobs
              </button>
              {operationPolicyDegradedCode ? (
                <p
                  className="mt-2 rounded border border-yellow-400/35 bg-yellow-400/10 px-2 py-1 text-[10px] leading-4 text-primary"
                  data-testid="agent-run-settings-policy-degraded"
                  role="alert"
                >
                  Your saved agent operation policy could not be read
                  ({operationPolicyDegradedCode}), so every operation is reviewed
                  before it runs and nothing is blocked. Open Agent Operation
                  Policy to repair or reset it.
                </p>
              ) : (
                <p className="mt-2 text-[10px] leading-4 text-muted">
                  Your policy tightens {operationPolicySummary.tightenedCount} of{" "}
                  {operationPolicySummary.totalCount} classes.
                </p>
              )}
              <AgentTrustDial
                hasActiveLease={hasActiveLease}
                documentId={documentId}
                runId={runId}
                onAllowlistChange={onAllowlistChange}
                onOpenProcedureSetup={onOpenProcedureSetup}
                onTrustPolicyChange={onTrustPolicyChange}
              />
              {showCompanion && !spatialGoal ? (
                <details className="mt-2 text-[10px] leading-4 text-muted">
                  <summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded">
                    Google Gemini Transfer Details
                  </summary>
                  <p className="mt-1.5">
                    The displayed goal, exact low-resolution preview,
                    provider-safe editor observation, and bounded run-progress
                    receipts are sent through your local Gemini API key. The app
                    requests stateless turns (<code>store:false</code>) and does
                    not persist raw provider output locally. After approval, this
                    bounded run segment may send the displayed goal, later
                    provider-safe observations, and sanitized progress receipts
                    for up to {AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} turns, until
                    a new exact preview, a goal edit, Stop, or run end. One
                    same-turn format repair may make a second Gemini request and
                    may retransmit the exact preview on its preview-bearing turn.
                    Stop can discard a late result and prevent new local actions,
                    but it cannot retract content already sent to Google. Google
                    project/account settings and paid or unpaid terms still apply;
                    on unpaid quota, content may be used to improve Google
                    products.
                  </p>
                  <p className="mt-1.5">
                    Each turn sends a name-, text-, path-, and local-ID-free
                    observation: canvas dimensions; exact selection bounds; layer
                    counts; and an opaque graph for every layer’s order, nesting,
                    transforms, mask/clipping state, effect/style types,
                    visibility, read-only lock state, opacity, and blend mode. A
                    local inspection can add up to four bounded numeric-only read
                    results (for example luminance, channel means, clipping,
                    contrast, noise, edge sharpness, and alpha coverage); it never
                    sends pixels, coordinates, local IDs, names, paths, or
                    inspection source imagery. Up to 24 sanitized run-progress
                    receipts may also be resent; they contain only tool type,
                    outcome, side-effect class, document revision numbers, and
                    fixed summary/error codes—not local IDs, names, pixels,
                    provider prose, or raw errors. Recognized spatial goals are
                    forced into local review before provider dispatch. Maximum:{" "}
                    {AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} agent turns,{" "}
                    {AGENT_RUN_OPERATIONAL_BUDGET.maxTurns * 2} Gemini requests,{" "}
                    {AGENT_RUN_OPERATIONAL_BUDGET.maxMutations} local mutations,
                    and {AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations}{" "}
                    visual observations. One same-turn format repair may occur;
                    there is no automatic transport retry. Hidden reasoning and
                    raw provider output are not shown or stored.
                  </p>
                </details>
              ) : null}
            </>
          ) : null}
        </div>
      </details>
  );
}
