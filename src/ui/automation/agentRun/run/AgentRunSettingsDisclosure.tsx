import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import { AGENT_AUTOPILOT_MAX_TURNS_V1 } from '@/lib/automation/agent/run/agentAutopilotLimits';
import { AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1 } from '@/lib/automation/agent/trust/agentInstantSession';
import type { AgentIntakeEntryV1 } from '@/ui/automation/agentRun/autopilot/agentIntakeProofRule';
import { MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 } from '@/lib/automation/agent/agentProviderDeclarationBudget';
import type { AgentAuthorityProfileId } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import type { AgentRunBudgetV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentOperationAllowlistStateV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type {
  AgentOperationPolicyRefusalCodeV1,
  AgentOperationPolicySummaryV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import type { AgentTrustPolicyChangeV1 } from '@/lib/automation/agent/trust/agentTrustPolicy';
import { AgentTrustDial } from '@/ui/automation/agentRun/AgentTrustDial';

import {
  AGENT_AUTHORITY_PROFILE_LOCKED_COPY,
  AGENT_CHECKPOINT_REPLACEMENT_COPY,
  AGENT_COMPANION_KEY_LOCAL_SUFFIX_COPY,
  AGENT_HOSTED_GEMINI_DISCONNECTED_COPY,
  AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY,
  agentOperationPolicyDegradedSentenceV1,
  agentRunTransferDetailsCopyV1,
} from '@/ui/automation/agentRun/workspace/copy';
import { IntakeDisclosure } from '@/ui/automation/agentRun/workspace/intakeDisclosure';
import { countNoun } from '@/lib/shell/copyFormat';
import type { AgentRunSourcePresentationV1 } from './agentRunSourcePresentation';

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
  checkpointReplacementDisabled = true,
  missingCheckpoint = null,
  documentId,
  hasActiveLease,
  intakeEntry = 'reviewed-run',
  mutations,
  onAllowlistChange,
  onOpenProcedureSetup,
  onRecheckCompanion,
  onSaveCheckpoint,
  onReplaceMissingCheckpoint,
  onSelectAuthorityProfile,
  onTrustPolicyChange,
  operationPolicyDegradedCode,
  operationPolicySummary,
  providerConnected,
  recheckDisabled,
  runId,
  sourcePresentation,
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
  readonly checkpointReplacementDisabled?: boolean;
  readonly missingCheckpoint?: 'available' | 'pending' | 'consumed' | null;
  readonly documentId: string | undefined;
  readonly hasActiveLease: boolean;
  /**
   * OAS M6 (root's review, finding 4) — where the one seat sends the next
   * press, so the footer renders the rung's truth: the reviewed run's
   * profile and turn counter under the reviewed positions; the task rung's
   * copy and 24-turn ceiling, or Instant's four edits, under "Don't stop".
   * Defaults to the reviewed footer every earlier caller rendered.
   */
  readonly intakeEntry?: AgentIntakeEntryV1;
  readonly mutations: number;
  readonly onAllowlistChange: (state: AgentOperationAllowlistStateV1) => void;
  readonly onOpenProcedureSetup: () => void;
  readonly onRecheckCompanion: () => void;
  readonly onSaveCheckpoint: () => void;
  readonly onReplaceMissingCheckpoint?: () => void;
  readonly onSelectAuthorityProfile: (next: AgentAuthorityProfileId) => void;
  readonly onTrustPolicyChange: (change: AgentTrustPolicyChangeV1) => void;
  /** ADR 0014 degraded read; present means the stored policy could not be used. */
  readonly operationPolicyDegradedCode?: AgentOperationPolicyRefusalCodeV1;
  /** ADR 0014 content-free counts only; never a class list. */
  readonly operationPolicySummary: AgentOperationPolicySummaryV1;
  readonly recheckDisabled: boolean;
  readonly runId: string | undefined;
  /** The active run source's display-only locality facts. */
  readonly sourcePresentation: AgentRunSourcePresentationV1;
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
  const { providerVariant, sourceLabel } = sourcePresentation;
  const transferDetails =
    sourcePresentation.kind !== 'provider' || providerVariant === null
      ? null
      : agentRunTransferDetailsCopyV1({
          budget,
          maxProviderRequestsPerTurn:
            MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,
          providerVariant,
        });
  const transferDetailsStoreFalseParts =
    transferDetails?.firstParagraph.split('store:false') ?? [];
  const operationPolicyDegradedSentence = operationPolicyDegradedCode
    ? agentOperationPolicyDegradedSentenceV1(operationPolicyDegradedCode)
    : undefined;
  const operationPolicyGrantGuard =
    operationPolicyDegradedSentence ??
    (operationPolicySummary.tightenedCount > 0
      ? AGENT_TRUST_DIAL_TIGHTENED_POLICY_GUARD_COPY
      : undefined);
  return (
      <IntakeDisclosure
        className="mt-2 text-[12px] text-secondary"
        meta={
          intakeEntry === 'autopilot-task' ? (
            <span className="text-[11px] numeric text-muted">
              up to {countNoun(AGENT_AUTOPILOT_MAX_TURNS_V1, 'turn')}
            </span>
          ) : intakeEntry === 'instant-run' ? (
            <span className="text-[11px] numeric text-muted">
              up to {countNoun(AGENT_INSTANT_MAX_UNREVIEWED_MUTATIONS_V1, 'edit')}
            </span>
          ) : authorityProfile === 'interactive-s' ? (
            <span className="text-[11px] numeric text-muted">
              {turns}/{countNoun(budget.maxTurns, 'turn')}
            </span>
          ) : null
        }
        summaryLabel="Run Settings & Privacy"
        supporting={
          intakeEntry === 'autopilot-task' ? (
            <>Make It · {sourceLabel} · a new editable copy</>
          ) : intakeEntry === 'instant-run' ? (
            <>Make It · On-device · the open document, restore point first</>
          ) : (
            <>
              {authorityProfileLabel} · {sourceLabel} ·{' '}
              {planAllowanceActive
                ? 'approved plan allowance'
                : 'bounded local authority'}
            </>
          )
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
                    'interactive-s',
                    'Interactive S',
                    planAllowanceActive
                      ? `Current approved plan · ${countNoun(budget.maxTurns, 'turn')}, ${countNoun(budget.maxMutations, 'edit')}, ${countNoun(budget.maxVisualObservations, 'view')} · listed steps only`
                      : `Standard run · ${countNoun(AGENT_RUN_OPERATIONAL_BUDGET.maxTurns, 'turn')}, ${countNoun(AGENT_RUN_OPERATIONAL_BUDGET.maxMutations, 'edit')}, ${countNoun(AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations, 'view')} · review after every edit`,
                  ],
                  [
                    'project-l',
                    'Project L',
                    'Durable Batch Treatment · route to Jobs · no interactive mutation',
                  ],
                ] as const
              ).map(([id, label, detail]) => (
                <button
                  aria-describedby={
                    authorityLocked
                      ? 'agent-authority-profile-unavailable'
                      : undefined
                  }
                  aria-pressed={authorityProfile === id}
                  className="focus-ring min-h-11 rounded border border-border bg-panel px-2 py-2 text-left text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45 aria-pressed:border-accent-muted aria-pressed:bg-active motion-reduce:transition-none"
                  disabled={authorityLocked}
                  key={id}
                  onClick={() => onSelectAuthorityProfile(id)}
                  ref={id === 'project-l' ? bindProjectLProfile : undefined}
                  type="button"
                >
                  <span className="block text-[13px] font-medium">{label}</span>
                  <span
                    className={
                      authorityProfile === id
                        ? 'mt-1 block text-[12px] leading-4 text-primary'
                        : 'mt-1 block text-[12px] leading-4 text-secondary'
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
              {AGENT_AUTHORITY_PROFILE_LOCKED_COPY}
            </p>
          ) : null}
          {authorityProfile === 'interactive-s' ? (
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
              {sourcePresentation.kind === 'local' ? (
                <p className="mt-2 rounded border border-border bg-panel p-2 text-[12px] leading-4 text-secondary">
                  Local planner is deterministic and on-device. It makes no network request, needs no account, and every proposed edit still goes through the same review and native Undo.
                </p>
              ) : sourcePresentation.kind === 'direct-provider' ? null : providerVariant === 'hosted' ? (
                <div className="mt-2 flex min-h-11 items-center justify-between gap-2 rounded border border-border bg-input pl-2 text-[12px] text-secondary">
                  <span>
                    {providerConnected
                      ? 'Connected · Hosted Gemini'
                      : AGENT_HOSTED_GEMINI_DISCONNECTED_COPY}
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
                    Start the local companion with{' '}
                    <code>
                      ~/.config/ai-keys/run.zsh npm run automation:agent-companion
                    </code>
                    {AGENT_COMPANION_KEY_LOCAL_SUFFIX_COPY}
                  </p>
                </details>
              )}
              <button
                className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                disabled={checkpointDisabled}
                onClick={() => onSaveCheckpoint()}
                type="button"
              >
                {AGENT_CHECKPOINT_REPLACEMENT_COPY.save}
              </button>
              {missingCheckpoint ? <div className="mt-2 space-y-2 rounded border border-warn-border bg-warn-surface p-3 text-primary">
                <p role="status">{AGENT_CHECKPOINT_REPLACEMENT_COPY[missingCheckpoint === 'available' ? 'missing' : missingCheckpoint]}</p>
                <button
                  className="focus-ring min-h-11 w-full rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                  disabled={checkpointReplacementDisabled || !onReplaceMissingCheckpoint}
                  onClick={onReplaceMissingCheckpoint}
                  type="button"
                >{AGENT_CHECKPOINT_REPLACEMENT_COPY.replace}</button>
                {missingCheckpoint === 'available' && checkpointReplacementDisabled
                  ? <p className="text-secondary">{AGENT_CHECKPOINT_REPLACEMENT_COPY.unavailable}</p> : null}
              </div> : null}
              {operationPolicyDegradedCode ? (
                <p
                  className="mt-2 rounded border border-warn-border border-l-4 border-l-warn bg-warn-surface px-2 py-2 text-[12px] leading-4 text-primary"
                  data-testid="agent-run-settings-policy-degraded"
                  role="alert"
                >
                  {operationPolicyDegradedSentence}
                </p>
              ) : (
                <p className="mt-2 text-[11px] leading-4 text-muted">
                  Your policy tightens {operationPolicySummary.tightenedCount} of{' '}
                  {operationPolicySummary.totalCount} classes.
                </p>
              )}
              <AgentTrustDial
                documentId={documentId}
                hasActiveLease={hasActiveLease}
                operationPolicyGrantGuard={operationPolicyGrantGuard}
                runId={runId}
                onAllowlistChange={onAllowlistChange}
                onOpenProcedureSetup={onOpenProcedureSetup}
                onTrustPolicyChange={onTrustPolicyChange}
              />
              {sourcePresentation.kind === 'direct-provider' && !spatialGoal ? (
                <details className="mt-2 rounded border border-border bg-input px-2 text-[12px] leading-4 text-secondary">
                  <summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded text-[13px] font-medium text-primary">
                    {sourceLabel} Transfer Details
                  </summary>
                  <p className="mt-2 pb-2">
                    {sourcePresentation.directTransferSentence}
                  </p>
                </details>
              ) : sourcePresentation.kind === 'provider' && providerVariant !== null && !spatialGoal && transferDetails ? (
                <details className="mt-2 rounded border border-border bg-input px-2 text-[12px] leading-4 text-secondary">
                  <summary className="focus-ring flex min-h-11 cursor-pointer items-center rounded text-[13px] font-medium text-primary">
                    Google Gemini Transfer Details
                  </summary>
                  <p className="mt-2">
                    {transferDetailsStoreFalseParts[0]}
                    <code>store:false</code>
                    {transferDetailsStoreFalseParts[1]}
                  </p>
                  <p className="mt-2 pb-2">
                    {transferDetails.secondParagraph}
                  </p>
                </details>
              ) : null}
            </>
          ) : null}
        </div>
      </IntakeDisclosure>
  );
}
