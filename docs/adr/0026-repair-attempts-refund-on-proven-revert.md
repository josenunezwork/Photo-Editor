# ADR 0026: Repair Attempts Refund Mutation Authority On Proven Revert

## Status

Accepted. This ADR is an amendment to ADR 0020 (Agent Mutation-Budget
Economics) and ADR 0025 (Cost Budgets Are Not Authority Budgets). It does not
raise `MAX_AGENT_MUTATIONS` or the live mutation grant, and it does not widen
which operations an agent may perform.

## Context

Agent Run already measures whether a mutation achieved its stated goal.
`agentOutcomeAssertion.ts:71` defines a closed vocabulary of sixteen outcome
metrics — including `alpha-mean-opacity` and `alpha-nontransparent-coverage` —
evaluated in basis points against `increase`, `decrease`, `within`, and
`unchanged` comparators. A goal such as "after background removal,
non-transparent coverage must decrease" is expressible today.

That measurement reaches only the operator. Tracing the consumers of an
evaluation leads to `src/ui/automation/runWorkspace/OutcomeVerdictBadge.tsx`
and `StepExplanationCard.tsx`, both of which render a verdict. No code path
acts on a failing verdict. The agent checks its own work, finds it wrong,
reports it, and stops.

Two measured facts block closing that loop (re-verify on the lane tip):

- **Retry is a one-entry special case.** `agentRetryRegistry.ts:2` declares
  `AGENT_RETRY_CODES = ['gaussian-alias-mismatch']` with `maxAttempts: 1`, a
  `provider-terminal-validation` stage, and a single allowed tool. It is a patch
  for one provider quirk, and `isTerminalAgentFailure` treats everything else as
  terminal by design.
- **Mutation authority is monotonic.** `mutationAuthorityConsumed` is never
  decremented, including after a checkpoint revert. With the live grant of
  `maxMutations: 4` (`agentRunProtocol.ts:64`), three failed attempts at one
  target exhaust the authority budget before any success can land.

The second fact is the real blocker. ADR 0025 raised turns and visual
observations precisely so a run could look at its own work repeatedly, but a
run that cannot afford to *re-attempt* can only look at a failure it is unable
to correct.

## Decision

A repair attempt that reverts its checkpoint refunds the mutation-authority
unit it consumed, under proof and under a cap.

- **Refund requires a proven revert.** `agentMutationCheckpoint.ts:55` already
  distinguishes `AgentMutationRevertReceipt` from `AgentMutationRevertFailure`.
  Only the success receipt refunds. A failed, partial, or unproven revert
  refunds nothing and terminates the repair loop for that target immediately.
  The justification for the refund is that the document is byte-identical to its
  pre-attempt state; without proof of that, the justification does not hold.
- **Refunds are capped per run.** `MAX_AGENT_REFUNDED_ATTEMPTS = 8`. Once
  reached, no further refund occurs regardless of revert proof, and the loop
  terminates with a distinct reason. The cap is what preserves ADR 0020's
  intent: unreviewed reach stays bounded even though attempts may repeat.
- **Refunding a budget never erases a record.** Every attempt, including every
  reverted one, remains in the receipt and journal. Auditability is not a budget
  quantity and does not move when a budget moves. A receipt after a three-attempt
  repair reads "3 attempts, 2 reverted, 1 committed."
- **Cost budgets are still spent.** Turns and visual observations are consumed
  per attempt and are never refunded. After ADR 0025 those are the binding
  limiter on a repair loop, which is the intended outcome: iteration is paid for
  in provider capacity, not in document authority.
- **Confirmation is not refundable and not reusable.** A `destructive` or
  `external` command is never auto-retried. A retry is not a standing
  authorization, and an operator's confirmation of one attempt does not
  authorize another.
- **A non-converging loop stops early.** If an attempt does not move the
  governing metric strictly closer to its asserted target than the previous
  attempt, the loop terminates as non-converging rather than spending its
  remaining budget. Repetition does not fix a proposal that is not improving.

## Reachability

Where this loop runs is itself an authority question, so it is decided here
rather than left to the wiring.

- **Milestone-deferred posture only, for the automatic path.** When review has
  already been deferred to a milestone, the run *already* auto-reverts a
  deferred edit whose verdict failed and then stops. Extending that same path to
  revert, refund, and re-attempt adds no reach: the operation class, the
  allowlist, the session consent, and the checkpoint are unchanged, and the only
  new behaviour is how many times an already-permitted operation may be tried.
  The re-attempt pauses for a fresh consented preview like any other edit.
- **The default posture is not automatic, and must not become so.** Under Review
  Every Change the operator sees each failed attempt and decides. Reverting it
  for them would delete a decision point they hold today, and deleting a human
  decision point *is* new agent authority no matter how bounded the retry is.
  The default posture therefore surfaces the decision as an offer, and the
  operator's own click performs the revert — which is also what makes that
  revert proven, and therefore what the refund rests on. This keeps the module's
  framing intact: a decision is a recommendation the execution layer is free to
  refuse.
- **Making the default posture automatic requires a new ADR.** It is a
  consent-model change, not a wiring detail, and this ADR does not authorize it.

The practical consequence is that the six terminal outcomes are reachable from
both postures, but only the milestone posture reaches them without a human
gesture in between.

## Consequences

- Agent Run can correct its own failed edits within one reviewed segment, which
  is the precondition for per-target work across many documents.
- The number of mutations an operator must review does not increase: reverted
  attempts leave nothing behind to review, and committed mutations remain capped
  at the unchanged grant.
- The worst case an operator can be exposed to without review is unchanged at
  `maxMutations` committed mutations, plus at most `MAX_AGENT_REFUNDED_ATTEMPTS`
  attempts that were each proven to leave no trace.
- The receipt version does **not** change. Refund and revert counts are derived
  from the journal rather than carried on the wire, exactly as
  `provenMutations` and `mutationAuthorityConsumed` already are
  (`agentRunReceipt.ts:464`). A count that is computed from the record cannot
  drift from the record, which is the stronger form of the guarantee that a
  refund never erases evidence.
- One parser invariant does change. `agentRunReceipt.ts:474` currently rejects
  any receipt whose mutation-sideEffect journal entries outnumber its consumed
  authority. Refunding is precisely what breaks that inequality, so the check
  becomes `mutationReceipts - revertedRepairAttempts > mutations`. Receipts
  written before this ADR carry zero reverted repair attempts and therefore
  parse identically, so no version bump and no migration are required.
- ADR 0020 remains the governing decision for how much *committed* editing may
  happen unreviewed. This ADR changes only whether a proven-reverted attempt
  counts against that number.

## Amendments

> **Amendment — ADR 0087 Autopilot task grant (2026-09-12).**
>
> Autopilot does not use this ADR's refund path. Its mutation attempts are
> monotone, including a same-run checked revert; an uncertain commit terminates
> the task and cannot trigger a retry. Ordinary repair and refund behavior is
> unchanged.
