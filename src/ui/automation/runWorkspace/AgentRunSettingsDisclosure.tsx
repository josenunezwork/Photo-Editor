import { AGENT_RUN_OPERATIONAL_BUDGET } from "@/lib/automation/agent/agentRunBudget";
import { MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 } from "@/lib/automation/agent/agentProviderTurn";
import type { AgentAuthorityProfileId } from "@/lib/automation/agent/agentAuthorityProfile";
import type { AgentRunBudgetV1 } from "@/lib/automation/agent/agentRunProtocol";
import type { AgentOperationAllowlistStateV1 } from "@/lib/automation/agent/agentOperationAllowlist";
import type {
  AgentOperationPolicyRefusalCodeV1,
  AgentOperationPolicySummaryV1,
} from "@/lib/automation/agent/agentOperationPolicy";
import type { AgentTrustPolicyChangeV1 } from "@/lib/automation/agent/agentTrustPolicy";
import { AgentTrustDial } from "../AgentTrustDial";

import { IntakeDisclosure } from "./intakeDisclosure";

/**
 * A budget row: the same numbers as before, plus a bar so "how much is left" is
 * readable at a glance instead of being reconstructed from two integers. The
 * bar is decoration on top of the text, never instead of it, and it is not
 * transitioned — IMP30 animates only opacity and transform.
 */
function BudgetMeter({
  label,
  max,
  used,
}: {
  readonly label: string;
  readonly max: number;
  readonly used: number;
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, used / max)) : 0;
  return (
    <div className="min-w-0">
      <span className="block text-[11px] leading-4 numeric text-secondary">
        {label} {used}/{max}
      </span>
      <span
        aria-hidden="true"
        className="mt-1 block h-1 w-full overflow-hidden rounded bg-panel"
      >
        <span
          className="block h-full bg-accent-muted"
          style={{ width: `${String(Math.round(ratio * 100))}%` }}
        />
      </span>
    </div>
  );
}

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
  budget,
  checkpointDisabled,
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
  providerConnected,
  recheckDisabled,
  runId,
  providerVariant,
  spatialGoal,
  turns,
  visuals,
}: {
  /** A bounded action or exact recovery holds the execution lease. */
  readonly authorityLocked: boolean;
  readonly authorityProfile: AgentAuthorityProfileId;
  readonly authorityProfileLabel: string;
  readonly bindProjectLProfile: (node: HTMLButtonElement | null) => void;
  /** The exact live segment allowance, including an approved plan allowance. */
  readonly budget: Readonly<AgentRunBudgetV1>;
  readonly checkpointDisabled: boolean;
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
  /** Null is the on-device planner; otherwise names the actual provider route. */
  readonly providerVariant: "companion" | "hosted" | null;
  /** True only when that exact provider route is connected right now. */
  readonly providerConnected: boolean;
  readonly spatialGoal: boolean;
  readonly turns: number;
  readonly visuals: number;
}) {
  const planAllowanceActive =
    budget.maxTurns !== AGENT_RUN_OPERATIONAL_BUDGET.maxTurns ||
    budget.maxMutations !== AGENT_RUN_OPERATIONAL_BUDGET.maxMutations ||
    budget.maxVisualObservations !==
      AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations;
  const sourceLabel =
    providerVariant === "hosted"
      ? "Hosted Gemini"
      : providerVariant === "companion"
        ? "Gemini companion"
        : "On-device";
  return (
      <IntakeDisclosure
        className="mt-2 text-[12px] text-secondary"
        meta={
          authorityProfile === "interactive-s" ? (
            <span className="text-[11px] numeric text-muted">
              {turns}/{budget.maxTurns} turns
            </span>
          ) : null
        }
        summaryLabel="Run Settings & Privacy"
        supporting={
          <>
            {authorityProfileLabel} · {sourceLabel} ·{" "}
            {planAllowanceActive
              ? "approved plan allowance"
              : "bounded local authority"}
          </>
        }
        testId="agent-run-settings"
        title="Run Settings & Privacy"
      >
        <div>
          <fieldset className="rounded border border-border bg-input p-2">
            <legend className="px-1 text-[11px] uppercase tracking-wide text-muted">
              Automation Authority
            </legend>
            <div className="grid grid-cols-1 gap-2">
              {(
                [
                  [
                    "interactive-s",
                    "Interactive S",
                    planAllowanceActive
                      ? `Current approved plan · ${budget.maxTurns} turns, ${budget.maxMutations} edits, ${budget.maxVisualObservations} views · listed steps only`
                      : `Standard run · ${AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} turns, ${AGENT_RUN_OPERATIONAL_BUDGET.maxMutations} edits, ${AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations} views · review after every edit`,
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
                  className="focus-ring min-h-11 rounded border border-border bg-panel px-2 py-2 text-left text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45 aria-pressed:border-accent-muted aria-pressed:bg-active motion-reduce:transition-none"
                  disabled={authorityLocked}
                  key={id}
                  onClick={() => onSelectAuthorityProfile(id)}
                  ref={id === "project-l" ? bindProjectLProfile : undefined}
                  type="button"
                >
                  <span className="block text-[13px] font-medium">{label}</span>
                  <span
                    className={
                      authorityProfile === id
                        ? "mt-1 block text-[12px] leading-4 text-primary"
                        : "mt-1 block text-[12px] leading-4 text-secondary"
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
              className="mt-2 text-[12px] leading-4 text-secondary"
              id="agent-authority-profile-unavailable"
            >
              Authority profiles are temporarily unavailable while a bounded
              action or exact recovery holds the execution lease.
            </p>
          ) : null}
          {authorityProfile === "interactive-s" ? (
            <>
              <div className="mt-2 grid grid-cols-3 gap-2 rounded border border-border bg-input p-2">
                <BudgetMeter
                  label="Turns"
                  max={budget.maxTurns}
                  used={turns}
                />
                <BudgetMeter
                  label="Edits"
                  max={budget.maxMutations}
                  used={mutations}
                />
                <BudgetMeter
                  label="Views"
                  max={budget.maxVisualObservations}
                  used={visuals}
                />
              </div>
              {providerVariant === null ? (
                <p className="mt-2 rounded border border-border bg-panel p-2 text-[12px] leading-4 text-secondary">
                  Local planner is deterministic and on-device. It makes no network request, needs no account, and every proposed edit still goes through the same review and native Undo.
                </p>
              ) : providerVariant === "hosted" ? (
                <div className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded border border-border bg-input pl-2 text-[12px] text-secondary">
                  <span>
                    {providerConnected
                      ? "Connected · Hosted Gemini"
                      : "This run used Hosted Gemini · not connected now"}
                  </span>
                  <button
                    className="focus-ring min-h-11 rounded border-l border-border px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                    disabled={recheckDisabled}
                    onClick={() => onRecheckCompanion()}
                    type="button"
                  >
                    Recheck Hosted Service
                  </button>
                </div>
              ) : providerConnected ? (
                <div className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded border border-border bg-input pl-2 text-[12px] text-secondary">
                  <span>Connected · Gemini 3.6 Flash</span>
                  <button
                    className="focus-ring min-h-11 rounded border-l border-border px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                    disabled={recheckDisabled}
                    onClick={() => onRecheckCompanion()}
                    type="button"
                  >
                    Recheck Connection
                  </button>
                </div>
              ) : (
                <details className="mt-2 rounded border border-border bg-input px-2 text-[12px] leading-4 text-secondary">
                  <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-[13px] font-medium text-primary">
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
                  className="mt-2 rounded border border-warn-border border-l-4 border-l-warn bg-warn-surface px-2 py-2 text-[12px] leading-4 text-primary"
                  data-testid="agent-run-settings-policy-degraded"
                  role="alert"
                >
                  Your saved agent operation policy could not be read
                  ({operationPolicyDegradedCode}), so every operation is reviewed
                  before it runs and nothing is blocked. Open Agent Operation
                  Policy to repair or reset it.
                </p>
              ) : (
                <p className="mt-2 text-[11px] leading-4 text-muted">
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
              {providerVariant !== null && !spatialGoal ? (
                <details className="mt-2 rounded border border-border bg-input px-2 text-[12px] leading-4 text-secondary">
                  <summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded text-[13px] font-medium text-primary">
                    Google Gemini Transfer Details
                  </summary>
                  <p className="mt-2">
                    The displayed goal, the exact reviewed preview images you
                    consent to, a provider-safe editor observation, and bounded
                    run-progress receipts are sent to Google Gemini{" "}
                    {providerVariant === "hosted" ? (
                      <>
                        through the GIMPshop hosted service. The service holds
                        the provider key; this browser never does.
                      </>
                    ) : (
                      <>through your local Gemini API key.</>
                    )}{" "}
                    One consented visual observation can carry up to four
                    labeled image parts — the current view, a before/after pair,
                    an amplified difference heatmap, and any requested 1:1
                    close-up crop — each at most 1024 px on its long edge, plus
                    a small manifest naming exactly which parts ride the request
                    and the document dimensions they map to. The app requests
                    stateless turns (<code>store:false</code>) and does not
                    persist raw provider output locally. After approval, this
                    bounded run segment may send the displayed goal, later
                    provider-safe observations, and sanitized progress receipts
                    for up to {budget.maxTurns} turns, until
                    a new exact preview, a goal edit, Stop, or run end. When a
                    reply fails one of the closed call-shape checks, one taught
                    corrective request may follow in the same turn — at most{" "}
                    {MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1} Gemini requests
                    per turn — and that corrective request
                    may retransmit the same consented image parts. Stop can
                    discard a late result and prevent new local actions, but it
                    cannot retract content already sent to Google. Google
                    project/account settings and paid or unpaid terms still apply;
                    on unpaid quota, content may be used to improve Google
                    products.
                  </p>
                  <p className="mt-2 pb-2">
                    Each turn sends a name-, text-, path-, and local-ID-free
                    observation: canvas dimensions; exact selection bounds; layer
                    counts; and an opaque graph for every layer’s order, nesting,
                    transforms, mask/clipping state, effect/style types,
                    visibility, read-only lock state, opacity, and blend mode. A
                    local inspection can add up to four bounded numeric-only read
                    results (for example luminance, channel means, clipping,
                    contrast, noise, edge sharpness, alpha coverage, zone
                    statistics, white-balance ratios, saturation, selection
                    coverage, and color-difference summaries); it never sends
                    pixels, coordinates, local IDs, names, paths, or inspection
                    source imagery. After a measured edit, the next request may
                    also carry harness-computed feedback: the pre-edit numeric
                    baseline reads, a measured-outcome verdict with bounded
                    before/after numbers and signed shortfalls, and a fixed
                    policy-hint code naming why a proposal was refused — closed
                    codes and bounded numbers only, never free text. Up to 24
                    sanitized run-progress receipts may also be resent; they
                    contain only tool type, outcome, side-effect class, document
                    revision numbers, and fixed summary/error codes—not local
                    IDs, names, pixels, provider prose, or raw errors. Recognized
                    spatial goals are forced into local review before provider
                    dispatch. Maximum:{" "}
                    {budget.maxTurns} agent turns,{" "}
                    {budget.maxTurns * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1} Gemini requests,{" "}
                    {budget.maxMutations} local mutations, and{" "}
                    {budget.maxVisualObservations}{" "}
                    visual observations. Corrective requests stay within a turn’s
                    {MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1}-request cap; there
                    is no automatic transport retry.
                    Hidden reasoning and raw provider output are not shown or
                    stored.
                  </p>
                </details>
              ) : null}
            </>
          ) : null}
        </div>
      </IntakeDisclosure>
  );
}
