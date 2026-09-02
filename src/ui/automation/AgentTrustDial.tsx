import { useEffect, useId, useRef, useState } from 'react';

import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
  AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS,
  activeAgentOperationAllowlistClassesV1,
  createAgentOperationAllowlistV1,
  expireAgentOperationAllowlistV1,
  grantAgentOperationClassV1,
  revokeAgentOperationClassV1,
  type AgentOperationAllowlistClockV1,
  type AgentOperationAllowlistStateV1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/agentOperationAllowlist';
import {
  agentTrustPolicyAvailabilityV1,
  changeAgentTrustPolicyV1,
  type AgentTrustAllowlistEvidenceV1,
  type AgentTrustMilestoneEvidenceV1,
  type AgentTrustModeV1,
  type AgentTrustPolicyAvailabilityV1,
  type AgentTrustPolicyChangeV1,
} from '@/lib/automation/agent/agentTrustPolicy';
import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';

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
  /**
   * Content-free, host-resolved reason that session grants cannot be offered.
   * The dial cannot identify a tightened class from aggregate policy state, so
   * any such guard disables every grant rather than promising a deferral that
   * the saved operation policy may override.
   */
  readonly operationPolicyGrantGuard?: string;
  /**
   * ADR 0010 allowlist scope. Both ids must be present to offer session
   * operation allowlist grants; every grant expires the moment either id
   * changes (document switch or close, run end).
   */
  readonly documentId?: string;
  readonly runId?: string;
  /** Injectable clock for grant expiry; defaults to Date.now. */
  readonly clock?: AgentOperationAllowlistClockV1;
  /**
   * Mirrors every session allowlist state change to the host so proposal
   * review timing (evaluateAgentProposalReviewV1) can consult it. The state
   * is in-memory session data and must never be persisted.
   */
  readonly onAllowlistChange?: (state: AgentOperationAllowlistStateV1) => void;
}

type AvailabilityByMode = Readonly<
  Record<AgentTrustModeV1, AgentTrustPolicyAvailabilityV1 | null>
>;

const initialAvailability: AvailabilityByMode = {
  'review-every-change': null,
  'review-at-milestones': null,
  'review-destructive-only': null,
};

const modes: readonly AgentTrustModeV1[] = [
  'review-every-change',
  'review-at-milestones',
  'review-destructive-only',
];

function isAvailable(
  availability: AgentTrustPolicyAvailabilityV1 | null,
): boolean {
  return availability?.available === true;
}

const DEFAULT_CLOCK: AgentOperationAllowlistClockV1 = Object.freeze({
  nowMs: () => Date.now(),
});

interface AllowlistClassCopy {
  readonly label: string;
  readonly covers: string;
  readonly doesNotCover: string;
}

/**
 * Enum-driven local copy for the ADR 0010 allowlistable classes. A class
 * without an entry here gets no grant row (fail closed), even if the library
 * ever admits it.
 */
const ALLOWLIST_CLASS_COPY: Partial<
  Record<AgentOperationClassV1, AllowlistClassCopy>
> = {
  'non-destructive-effects': {
    label: 'Non-Destructive Effects',
    covers:
      'Covers adding, tuning, disabling, or removing scalar-safe adjustment and filter effects. No pixels are baked.',
    doesNotCover:
      'Does not cover pixel edits, selections, transforms, masks, text, exports, deletions, or any other class.',
  },
  'layer-properties': {
    label: 'Layer Properties',
    covers:
      'Covers visibility, opacity, blend mode, and compatible adjustment-layer settings on an observed layer.',
    doesNotCover:
      'Does not cover creating, deleting, reordering, merging, or rasterizing layers, or any other class.',
  },
};

const GRANT_MAX_AGE_MINUTES = AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS / 60_000;

const ALLOWLIST_EXPIRY_NOTE = `Expires with this document and run, or after ${GRANT_MAX_AGE_MINUTES} minutes.`;
const ALLOWLIST_INTRO =
  'Allowing a class defers its review to the next milestone (segment end or budget exhaustion) for this document and run only. Grants are never saved, are not execution authority, and every mutation keeps its checkpoint and witness.';
const ALLOWLIST_SCOPE_REQUIRED =
  'Session allowlist grants become available when a document and run are active.';
const FALLBACK_NOTICE =
  'Milestone review is no longer available for this session, so it returned to Review Every Change. Existing previews, consent, and unconsumed grants were revoked.';
const GRANT_FAILED_NOTICE: Readonly<
  Record<'class-not-allowlistable' | 'invalid-clock', string>
> = {
  'class-not-allowlistable':
    'That operation class cannot be allowlisted. Destructive, selection, spatial, export, and cross-document classes always review every change.',
  'invalid-clock':
    'The session clock is unavailable, so no grant was made.',
};
const REVOKED_ALL_NOTICE = 'Every session allowlist grant was revoked.';

function toAllowlistEvidence(
  state: AgentOperationAllowlistStateV1 | null,
  clock: AgentOperationAllowlistClockV1,
): AgentTrustAllowlistEvidenceV1 | undefined {
  if (!state) return undefined;
  return {
    state,
    scope: {
      documentId: state.documentId,
      runId: state.runId,
      nowMs: clock.nowMs(),
    },
  };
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
  documentId,
  runId,
  clock = DEFAULT_CLOCK,
  onAllowlistChange,
  operationPolicyGrantGuard,
}: AgentTrustDialProps) {
  const groupId = useId();
  const [mode, setMode] = useState<AgentTrustModeV1>('review-every-change');
  const [availability, setAvailability] =
    useState<AvailabilityByMode>(initialAvailability);
  const [requesting, setRequesting] = useState<AgentTrustModeV1 | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [allowlist, setAllowlist] =
    useState<AgentOperationAllowlistStateV1 | null>(null);
  const [pendingGrant, setPendingGrant] =
    useState<AgentOperationClassV1 | null>(null);

  const onAllowlistChangeRef = useRef(onAllowlistChange);
  useEffect(() => {
    onAllowlistChangeRef.current = onAllowlistChange;
  }, [onAllowlistChange]);
  const grantButtonRefs = useRef(
    new Map<AgentOperationClassV1, HTMLButtonElement | null>(),
  );
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<AgentOperationClassV1 | null>(null);
  const fallbackInFlight = useRef(false);

  // Document or run switch: every prior grant expires immediately (ADR 0010).
  useEffect(() => {
    const next =
      typeof documentId === 'string' &&
      documentId.length > 0 &&
      typeof runId === 'string' &&
      runId.length > 0
        ? createAgentOperationAllowlistV1(documentId, runId)
        : null;
    setAllowlist(next);
    setPendingGrant(null);
    if (next) onAllowlistChangeRef.current?.(next);
  }, [documentId, runId]);

  // The settings host currently exposes only content-free aggregate policy
  // state. When that state says any class is tightened (or the saved policy is
  // unreadable), fail closed across the grant surface: cancel an armed grant
  // and revoke any live grants before they can continue making a promise the
  // operation-policy gate may override.
  useEffect(() => {
    if (operationPolicyGrantGuard === undefined) return;
    setPendingGrant(null);
    setAllowlist((previous) => {
      if (!previous || previous.grants.length === 0) return previous;
      const next = expireAgentOperationAllowlistV1(previous, 'revoked-all');
      onAllowlistChangeRef.current?.(next);
      return next;
    });
  }, [operationPolicyGrantGuard]);

  useEffect(() => {
    let current = true;
    const evidence = toAllowlistEvidence(allowlist, clock);
    void Promise.all(
      modes.map(
        async (candidate) =>
          [
            candidate,
            await agentTrustPolicyAvailabilityV1(
              candidate,
              milestoneEvidence,
              evidence,
            ),
          ] as const,
      ),
    ).then((result) => {
      if (!current) return;
      setAvailability(Object.fromEntries(result) as AvailabilityByMode);
    });
    return () => {
      current = false;
    };
  }, [milestoneEvidence, allowlist, clock]);

  // Honest fallback: whenever the selected milestone presentation stops being
  // available (last grant revoked, document switched), the dial returns to
  // Review Every Change through the same host boundary as any other change.
  useEffect(() => {
    if (mode !== 'review-at-milestones') return;
    const milestone = availability['review-at-milestones'];
    if (milestone === null || milestone.available) return;
    if (fallbackInFlight.current) return;
    fallbackInFlight.current = true;
    let current = true;
    void changeAgentTrustPolicyV1(
      mode,
      'review-every-change',
      milestoneEvidence,
      toAllowlistEvidence(allowlist, clock),
    )
      .then((change) => {
        // The host must revoke stale review material even mid-unmount.
        onTrustPolicyChange(change);
        if (!current) return;
        setMode('review-every-change');
        setNotice(FALLBACK_NOTICE);
      })
      .finally(() => {
        fallbackInFlight.current = false;
      });
    return () => {
      current = false;
    };
  }, [availability, mode, milestoneEvidence, allowlist, clock, onTrustPolicyChange]);

  const requestMode = async (requested: AgentTrustModeV1) => {
    if (hasActiveLease || requesting || requested === mode) return;
    setRequesting(requested);
    setNotice(null);
    try {
      const change = await changeAgentTrustPolicyV1(
        mode,
        requested,
        milestoneEvidence,
        toAllowlistEvidence(allowlist, clock),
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
        if (requested === 'review-at-milestones') onOpenProcedureSetup?.();
      }
    } finally {
      setRequesting(null);
    }
  };

  const publishAllowlist = (next: AgentOperationAllowlistStateV1) => {
    setAllowlist(next);
    onAllowlistChangeRef.current?.(next);
  };

  const confirmGrant = (operationClass: AgentOperationClassV1) => {
    setPendingGrant(null);
    if (
      !allowlist ||
      hasActiveLease ||
      operationPolicyGrantGuard !== undefined
    )
      return;
    const copy = ALLOWLIST_CLASS_COPY[operationClass];
    const result = grantAgentOperationClassV1(allowlist, operationClass, clock);
    if (!result.granted) {
      setNotice(GRANT_FAILED_NOTICE[result.code]);
      return;
    }
    publishAllowlist(result.state);
    setNotice(
      `${copy?.label ?? 'The class'} now waits for milestone review in this document and run. Revoke it at any time.`,
    );
  };

  const cancelGrant = (operationClass: AgentOperationClassV1) => {
    // The grant button is disabled while its confirm step is armed, so focus
    // can only return to it after the re-render re-enables it (see effect).
    returnFocusRef.current = operationClass;
    setPendingGrant(null);
  };

  const revokeClass = (operationClass: AgentOperationClassV1) => {
    if (!allowlist) return;
    const copy = ALLOWLIST_CLASS_COPY[operationClass];
    publishAllowlist(revokeAgentOperationClassV1(allowlist, operationClass));
    setNotice(`The ${copy?.label ?? operationClass} grant was revoked.`);
  };

  const revokeAll = () => {
    if (!allowlist) return;
    publishAllowlist(expireAgentOperationAllowlistV1(allowlist, 'revoked-all'));
    setNotice(REVOKED_ALL_NOTICE);
  };

  useEffect(() => {
    if (pendingGrant) {
      confirmButtonRef.current?.focus();
      return;
    }
    const returnTo = returnFocusRef.current;
    if (returnTo) {
      returnFocusRef.current = null;
      grantButtonRefs.current.get(returnTo)?.focus();
    }
  }, [pendingGrant]);

  const milestoneAvailability = availability['review-at-milestones'];
  const destructiveAvailability = availability['review-destructive-only'];
  const leaseReason =
    'An active execution lease cannot be changed. Finish, cancel, or recover the run before changing review policy.';
  const activeClasses = allowlist
    ? activeAgentOperationAllowlistClassesV1(allowlist, {
        documentId: allowlist.documentId,
        runId: allowlist.runId,
        nowMs: clock.nowMs(),
      })
    : [];
  const grantableClasses = AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.filter(
    (operationClass) => ALLOWLIST_CLASS_COPY[operationClass] !== undefined,
  );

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
          <p className="mt-1 text-[12px] leading-4 text-muted">
            This session-only dial changes how review is presented. It does not
            save a preference, grant execution authority, or alter an active
            lease.
          </p>
        </div>
        <span className="shrink-0 rounded border border-border bg-input px-2 py-1 text-[11px] tabular-nums text-secondary">
          Interactive S: {AGENT_RUN_OPERATIONAL_BUDGET.maxTurns} turns · {AGENT_RUN_OPERATIONAL_BUDGET.maxMutations} edits
        </span>
      </div>

      <fieldset
        aria-describedby={hasActiveLease ? `${groupId}-lease` : undefined}
        className="mt-3 grid gap-2"
        disabled={hasActiveLease}
      >
        <legend className="sr-only">Choose a session review policy</legend>
        <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded border border-border bg-input p-2 text-left hover:bg-hover transition-colors duration-150 ease-pro has-[:checked]:border-accent-muted has-[:checked]:bg-active motion-reduce:transition-none has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55">
          <input
            aria-describedby={`${groupId}-every-detail`}
            checked={mode === 'review-every-change'}
            className="focus-ring mt-1"
            disabled={hasActiveLease}
            name={groupId}
            onChange={() => void requestMode('review-every-change')}
            type="radio"
            value="review-every-change"
          />
          <span>
            <span className="block text-[13px] font-medium text-primary">
              Review Every Change
            </span>
            <span
              className="block text-[12px] leading-4 text-muted"
              id={`${groupId}-every-detail`}
            >
              Interactive S. Review each proposed mutation before the run
              continues.
            </span>
          </span>
        </label>

        <label className="flex min-h-11 items-start gap-2 rounded border border-border bg-input p-2 text-left transition-colors duration-150 ease-pro has-[:checked]:border-accent-muted has-[:checked]:bg-active motion-reduce:transition-none has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55">
          <input
            aria-describedby={`${groupId}-milestone-detail`}
            checked={mode === 'review-at-milestones'}
            className="focus-ring mt-1"
            disabled={!isAvailable(milestoneAvailability)}
            name={groupId}
            onChange={() => void requestMode('review-at-milestones')}
            type="radio"
            value="review-at-milestones"
          />
          <span className="flex-1">
            <span className="block text-[13px] font-medium text-primary">
              Review At Milestones
            </span>
            <span
              className="block text-[12px] leading-4 text-muted"
              id={`${groupId}-milestone-detail`}
            >
              {milestoneAvailability?.available === false
                ? milestoneAvailability.reason
                : milestoneAvailability?.available === true
                  ? milestoneAvailability.policy.description
                  : 'Procedure M only: up to four checked-local mutations between exact reviews.'}
            </span>
          </span>
        </label>
        {!isAvailable(milestoneAvailability) ? (
          <button
            className="focus-ring min-h-11 justify-self-start rounded border border-border px-2 py-1 text-[11px] text-primary hover:bg-hover disabled:opacity-55"
            disabled={hasActiveLease || requesting !== null}
            onClick={() => void requestMode('review-at-milestones')}
            type="button"
          >
            Set Up Procedure M…
          </button>
        ) : null}

        <label className="flex min-h-11 items-start gap-2 rounded border border-border bg-input p-2 text-left has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55">
          <input
            aria-describedby={`${groupId}-destructive-detail`}
            checked={false}
            className="focus-ring mt-1"
            disabled
            name={groupId}
            type="radio"
            value="review-destructive-only"
          />
          <span>
            <span className="block text-[13px] font-medium text-primary">
              Review Destructive Only
            </span>
            <span
              className="block text-[12px] leading-4 text-muted"
              id={`${groupId}-destructive-detail`}
            >
              {destructiveAvailability?.available === false
                ? destructiveAvailability.reason
                : 'Unavailable in this project.'}
            </span>
          </span>
        </label>
      </fieldset>

      {allowlist ? (
        <div
          aria-labelledby={`${groupId}-allowlist-title`}
          className="mt-3 rounded border border-border bg-input p-2"
          role="group"
        >
          <h4
            className="text-[13px] font-medium text-primary"
            id={`${groupId}-allowlist-title`}
          >
            Session Operation Allowlist
          </h4>
          <p className="mt-1 text-[12px] leading-4 text-muted">
            {ALLOWLIST_INTRO}
          </p>
          {operationPolicyGrantGuard !== undefined ? (
            <p
              className="mt-2 rounded border border-warn-border border-l-4 border-l-warn bg-warn-surface px-2 py-2 text-[12px] leading-4 text-primary"
              id={`${groupId}-operation-policy-grant-guard`}
              role="status"
            >
              {operationPolicyGrantGuard}
            </p>
          ) : null}

          {activeClasses.length > 0 ? (
            <div className="mt-2">
              <ul
                aria-label="Active allowlist grants"
                className="flex flex-wrap items-stretch gap-2"
              >
                {activeClasses.map((operationClass) => {
                  const copy = ALLOWLIST_CLASS_COPY[operationClass];
                  if (!copy) return null;
                  return (
                    <li
                      /*
                        A live grant is a settled state, not a request for the
                        operator's attention, so IMP30 keeps the accent border
                        for the confirm step below and leaves this neutral. The
                        word "Revoke" beside the class name carries the meaning.
                      */
                      className="flex items-center overflow-hidden rounded border border-border bg-panel-raised"
                      key={operationClass}
                    >
                      <span className="px-2 text-[12px] text-primary">
                        {copy.label}
                      </span>
                      <button
                        aria-label={`Revoke ${copy.label} grant`}
                        className="focus-ring min-h-11 border-l border-border px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55"
                        disabled={hasActiveLease}
                        onClick={() => revokeClass(operationClass)}
                        type="button"
                      >
                        Revoke
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-1 text-[11px] leading-4 text-secondary">
                {ALLOWLIST_EXPIRY_NOTE}
              </p>
              <button
                className="focus-ring mt-1 min-h-11 rounded border border-border px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55"
                disabled={hasActiveLease}
                onClick={revokeAll}
                type="button"
              >
                Revoke All Grants
              </button>
            </div>
          ) : null}

          <ul className="mt-2 grid gap-2">
            {grantableClasses.map((operationClass) => {
              const copy = ALLOWLIST_CLASS_COPY[operationClass];
              if (!copy) return null;
              const active = activeClasses.includes(operationClass);
              return (
                <li
                  className="rounded border border-border bg-panel p-2"
                  key={operationClass}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex-1">
                      <span className="block text-[13px] font-medium text-primary">
                        {copy.label}
                      </span>
                      <span
                        className="block text-[12px] leading-4 text-muted"
                        id={`${groupId}-${operationClass}-covers`}
                      >
                        {copy.covers} {copy.doesNotCover}
                      </span>
                    </span>
                    {active ? (
                      <span className="shrink-0 rounded border border-border bg-panel-raised px-2 py-1 text-[11px] text-secondary">
                        Granted
                      </span>
                    ) : (
                      <button
                        aria-describedby={
                          operationPolicyGrantGuard === undefined
                            ? `${groupId}-${operationClass}-covers`
                            : `${groupId}-${operationClass}-covers ${groupId}-operation-policy-grant-guard`
                        }
                        aria-label={`Allow ${copy.label} until milestone review`}
                        className="focus-ring min-h-11 shrink-0 rounded border border-border px-2 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55"
                        disabled={
                          hasActiveLease ||
                          pendingGrant !== null ||
                          operationPolicyGrantGuard !== undefined
                        }
                        onClick={() => {
                          if (operationPolicyGrantGuard !== undefined) return;
                          setNotice(null);
                          setPendingGrant(operationClass);
                        }}
                        ref={(element) => {
                          grantButtonRefs.current.set(operationClass, element);
                        }}
                        type="button"
                      >
                        Allow Until Milestone…
                      </button>
                    )}
                  </div>
                  {pendingGrant === operationClass &&
                  operationPolicyGrantGuard === undefined ? (
                    <div
                      aria-label={`Confirm allow ${copy.label}`}
                      /*
                        A confirm step is the "waiting on the operator" state,
                        so it keeps the accent border. It is spelled without an
                        opacity modifier because Tailwind 3 emits no rule for
                        tinted `border-accent` or `bg-accent` on a bare
                        `var(--token)` colour — this box has been rendering
                        borderless and untinted.
                      */
                      className="mt-2 rounded border border-accent bg-panel-raised p-2"
                      onKeyDown={(event) => {
                        if (event.key !== 'Escape') return;
                        event.stopPropagation();
                        cancelGrant(operationClass);
                      }}
                      role="group"
                    >
                      <p className="text-[12px] leading-4 text-primary">
                        Defer review of {copy.label} to the next milestone? This
                        applies to this document and run only, keeps every
                        checkpoint and witness, and grants no execution
                        authority. {ALLOWLIST_EXPIRY_NOTE}
                      </p>
                      {/*
                        The one fact the grant copy previously omitted (trust-calibration review,
                        2026-08-12): deferral PROMOTES the expectation check from advisor to actor.
                        Under review-every-change the verdict badge "never keeps or reverts an edit
                        by itself"; while review is deferred, a deferred edit that misses its stated
                        expectation is undone automatically. Defensible — no human is watching — but
                        a person granting the deferral deserves to know the advisory badge stops
                        being advisory while their back is turned. Radical honesty is this surface's
                        stated philosophy; this sentence is that philosophy applied to itself.
                      */}
                      <p className="mt-1 text-[12px] leading-4 text-secondary">
                        While review is deferred, an edit that misses its stated
                        expectation is undone automatically.
                      </p>
                      <div className="mt-2 flex gap-2">
                        <button
                          aria-label={`Confirm allow ${copy.label}`}
                          className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white ring-1 ring-inset ring-action-border transition-colors duration-150 ease-pro hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none"
                          disabled={hasActiveLease}
                          onClick={() => confirmGrant(operationClass)}
                          ref={confirmButtonRef}
                          type="button"
                        >
                          Confirm Allow
                        </button>
                        <button
                          className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover"
                          onClick={() => cancelGrant(operationClass)}
                          type="button"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="mt-3 text-[12px] leading-4 text-muted">
          {ALLOWLIST_SCOPE_REQUIRED}
        </p>
      )}

      <p className="mt-3 rounded border border-warn-border border-l-4 border-l-warn bg-warn-surface px-2 py-2 text-[12px] leading-4 text-primary">
        Changing policy revokes any exact preview, consent, and unconsumed
        output, mask, or candidate grant. A fresh reviewed path is still
        required before execution.
      </p>
      {hasActiveLease ? (
        <p
          className="mt-2 text-[12px] leading-4 text-secondary"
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
        <p className="mt-2 text-[12px] leading-4 text-secondary" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
