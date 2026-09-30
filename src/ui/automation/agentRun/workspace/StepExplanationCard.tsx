import { useMemo, useState, type ReactNode } from 'react';

import {
  explainAgentStepV1,
  type AgentStepExplainedV1,
  type AgentStepExplanationV1,
} from '@/lib/automation/agent/capability/agentStepExplanation';
import type { AgentOperationAllowlistStateV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentOutcomeExpectationParseV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentTrustModeV1 } from '@/lib/automation/agent/trust/agentTrustPolicy';
import {
  AGENT_STEP_LOCAL_DERIVATION_COPY,
  AGENT_STEP_PREDICTION_ATTRIBUTION_COPY,
} from './copy';
import { expectationAssertionLine } from './OutcomeVerdictBadge';

/**
 * Session-only disclosure preference. It lives in module memory for exactly as
 * long as the tab does: it is never written to localStorage, IndexedDB, a
 * receipt, or a provider request, and it survives nothing. Remembering it at
 * all is an ergonomics choice, so the review card does not re-collapse under
 * someone who has chosen to keep it open for this session.
 */
let sessionDisclosureOpen = false;

/** Test-only reset of the in-tab disclosure preference. It carries no authority. */
export function resetStepExplanationDisclosureSessionState(): void {
  sessionDisclosureOpen = false;
}

/** Neutral tone; used wherever a fact is informational rather than decision-forcing. */
const NEUTRAL_TONE = 'border-border bg-panel text-secondary';
const CALM_TONE = 'border-success-border bg-success-surface text-primary';
const ATTENTION_TONE = 'border-warn-border bg-warn-surface text-primary';

function destructivenessTone(explanation: AgentStepExplainedV1): string {
  if (explanation.destructiveness.id === 'consequential-always-reviewed')
    return ATTENTION_TONE;
  if (explanation.destructiveness.id === 'non-destructive-parameter-change')
    return CALM_TONE;
  return NEUTRAL_TONE;
}

/**
 * One weighted decision-relevant fact. The heading text always states the fact
 * in words, so the tone colour is redundant reinforcement and never the only
 * carrier of meaning.
 */
function DecisiveFact({
  detail,
  heading,
  term,
  testAttributes,
  tone,
}: {
  readonly detail: string;
  readonly heading: string;
  readonly term: string;
  readonly testAttributes: Readonly<Record<string, string>>;
  readonly tone: string;
}) {
  return (
    <div className={'rounded border p-2 ' + tone} {...testAttributes}>
      <dt className="text-[11px] uppercase tracking-wide opacity-80">{term}</dt>
      <dd className="mt-1">
        <span className="block text-[13px] font-medium leading-5">
          {heading}
        </span>
        <span className="mt-1 block text-[11px] leading-4 opacity-85">
          {detail}
        </span>
      </dd>
    </div>
  );
}

/** One ordinary definition row inside the compact fact list. */
function Fact({
  className = '',
  term,
  children,
}: {
  readonly className?: string;
  readonly term: string;
  readonly children: ReactNode;
}) {
  return (
    <div className={className}>
      <dt className="inline font-medium text-primary">{term}: </dt>
      <dd className="inline break-words">{children}</dd>
    </div>
  );
}

function ExplainedBody({
  explanation,
}: {
  readonly explanation: AgentStepExplainedV1;
}) {
  const deferred = explanation.reviewTiming.timing === 'defer-to-milestone';
  const expectation = explanation.expectation;
  return (
    <dl
      className="grid gap-2 text-[12px] leading-5 text-secondary"
      data-agent-step-status="explained"
    >
      <DecisiveFact
        detail={explanation.destructiveness.label}
        heading={
          explanation.destructiveness.id === 'consequential-always-reviewed'
            ? 'Consequential'
            : explanation.destructiveness.id === 'non-destructive-parameter-change'
              ? 'Not destructive'
              : 'Changes nothing'
        }
        term="Destructive?"
        testAttributes={{
          'data-agent-step-destructiveness': explanation.destructiveness.id,
        }}
        tone={destructivenessTone(explanation)}
      />
      <DecisiveFact
        detail={explanation.reviewTiming.label}
        heading={
          deferred ? 'Deferred to the next milestone' : 'Reviewed now, by you'
        }
        term="When is this reviewed?"
        testAttributes={{
          'data-agent-step-review-timing': explanation.reviewTiming.timing,
          'data-agent-step-review-reason': explanation.reviewTiming.reasonCode,
        }}
        tone={deferred ? ATTENTION_TONE : NEUTRAL_TONE}
      />
      {/* The remaining facts are reference, not decision-forcing: one calm
          list under the two weighted blocks, each row free to wrap. `<div>` is
          a legal grouping child of `<dl>`, so the term/definition pairing
          survives the grouping. */}
      <div className="mt-1 grid gap-1.5 border-t border-border pt-2">
        <Fact term="What it does">
          {explanation.whatItDoes.toolLabel}
          {explanation.whatItDoes.operationLabel
            ? ' (' + explanation.whatItDoes.operationLabel + ')'
            : ''}
        </Fact>
        <Fact term="Capability">
          {explanation.whatItDoes.capabilityTitle} —{' '}
          {explanation.whatItDoes.capabilityDescription}
        </Fact>
        <Fact term="Scope">
          {explanation.scope.label} · {explanation.scope.targetLabel}
        </Fact>
        <Fact term="Operation class">
          {explanation.operationClass}
          {explanation.allowlistable
            ? ' · can be session-allowlisted'
            : ' · never session-allowlistable'}
        </Fact>
        <Fact term="Authority">{explanation.authority.label}</Fact>
        <Fact term="Availability">{explanation.availability.label}</Fact>
        <Fact term="Reversibility">{explanation.reversibility.label}</Fact>
        <Fact term="Expectation">
          {expectation.state === 'predicted' ? (
            <>
              <span className="numeric">
                {expectation.assertions.map(expectationAssertionLine).join('; ')}
              </span>{' '}
              {expectation.label}
              {/* IMP35 (slate 3.4): the three-voice nuance is stated once,
                  here, rather than repeated on every card — the agent sets
                  the bar, this device does the measuring. */}{' '}
              {AGENT_STEP_PREDICTION_ATTRIBUTION_COPY}
            </>
          ) : (
            expectation.label
          )}
        </Fact>
        <Fact term="Source">
          {explanation.provenance.source} entry “
          {explanation.provenance.catalogEntryId}”
        </Fact>
      </div>
    </dl>
  );
}

/**
 * The "Why this step?" disclosure on one pending proposal review card.
 *
 * It is a thin renderer over `explainAgentStepV1`'s frozen view-model: every
 * string it shows is either local enum copy or a label the capability catalog
 * itself owns. Model narration (`intent`) and expectation prose never appear
 * here — ADR 0009 gives narration exactly one home, the labeled "Agent says"
 * block, and this card is deliberately not a second one.
 *
 * It is collapsed by default so the review card does not grow taller for people
 * who already know what a step does, and it is chrome only: opening, closing,
 * or reading it approves nothing, defers nothing, and changes no policy.
 *
 * Accessibility notes: the native `<details>`/`<summary>` pair is keyboard
 * reachable and operable with Enter/Space, and carries a visible focus ring.
 * There is deliberately no `aria-live` region — the disclosure only ever
 * changes in direct response to the user's own activation, so announcing it
 * would be noise. The only motion is the chevron's 150 ms transform, which the
 * global reduced-motion rule collapses; nothing here loops or auto-advances.
 */
export function StepExplanationCard({
  allowlist,
  documentId,
  expectation,
  now = Date.now,
  proposal,
  runId,
  trustMode,
}: {
  readonly allowlist: AgentOperationAllowlistStateV1 | null;
  readonly documentId: string;
  readonly expectation: AgentOutcomeExpectationParseV1 | null;
  /** Injectable clock for the allowlist scope; the module itself reads none. */
  readonly now?: () => number;
  readonly proposal: AgentProposalV1;
  readonly runId: string;
  readonly trustMode: AgentTrustModeV1;
}) {
  const [open, setOpen] = useState(sessionDisclosureOpen);
  // The disclosure is controlled rather than native-uncontrolled: the browser's
  // `toggle` event is queued asynchronously, so an unmount racing it would lose
  // the session preference. Activation is handled synchronously on the summary
  // and `onToggle` stays wired as an idempotent catch for any programmatic or
  // user-agent expansion (find-in-page, for instance).
  const setDisclosureOpen = (next: boolean) => {
    sessionDisclosureOpen = next;
    setOpen(next);
  };
  const explanation: AgentStepExplanationV1 = useMemo(
    () =>
      explainAgentStepV1({
        proposal,
        trustMode,
        allowlist,
        scope: { documentId, runId, nowMs: now() },
        expectation,
      }),
    [allowlist, documentId, expectation, now, proposal, runId, trustMode],
  );
  return (
    <details
      className="group mt-2 overflow-hidden rounded border border-border bg-panel text-[12px] text-secondary"
      data-testid="agent-run-step-explanation"
      onToggle={(event) => setDisclosureOpen(event.currentTarget.open)}
      open={open}
    >
      <summary
        aria-label="Why this step?"
        className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-3 p-2 hover:bg-hover"
        onClick={(event) => {
          event.preventDefault();
          setDisclosureOpen(!open);
        }}
      >
        <span className="min-w-0">
          <span className="block text-[13px] font-medium text-primary">
            Why this step?
          </span>
          {/* This sentence is the card's whole claim to trust — that nothing in
              it came from the model. It wraps; it is never elided. */}
          <span className="mt-0.5 block text-[11px] leading-4 text-secondary">
            {AGENT_STEP_LOCAL_DERIVATION_COPY}
          </span>
        </span>
        {/* `display:flex` on a summary suppresses the native marker, so the
            disclosure had no visible affordance at all. Transform only, 150ms. */}
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rotate-45 border-b border-r border-muted transition-transform duration-150 ease-pro group-open:-rotate-[135deg]"
        />
      </summary>
      <div className="border-t border-border p-3">
        {explanation.status === 'explained' ? (
          <ExplainedBody explanation={explanation} />
        ) : (
          <p
            className="rounded border border-border bg-input p-2 leading-5"
            data-agent-step-status="unexplained"
            data-agent-step-unexplained-reason={explanation.reasonCode}
          >
            <span className="block text-[13px] font-medium text-primary">
              No system explanation for this step
            </span>
            <span className="mt-1 block text-[12px]">{explanation.reason}</span>
          </p>
        )}
      </div>
    </details>
  );
}
