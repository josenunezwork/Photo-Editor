# ADR 0062: Pre-Authorized Repair in the Default Posture

## Status

**Accepted 2026-08-27** by the AX round orchestrator under delegated authority. The
number is confirmed against sibling reservations: `docs/adr/` is contiguous through
0046 and then 0056–0057; 0019 was never minted and is a permanent gap; **0047–0053
stay reserved for the Frontier M2–M7 program**; 0054 is released and 0055 remains
conditionally assigned to the IMP61D spec; and 0058–0065 are assigned as one block
to the Agent Experience program by `.codex/north-star-agent-experience.md` §4. This
record takes 0062 from that block, and no sibling AX record claims it.

This is the "new ADR" that ADR 0026's Reachability section demands before the
default posture's repair behaviour may change. This record is provisional in the way
[ADR 0056](0056-bounded-transport-retry-on-rate-limit.md) says of itself: AX25 has
landed the pure grant module (`src/lib/automation/agent/agentPreauthorizedRepair.ts`)
and the opt-in control it authorizes, but no revert has yet executed under this
decision — the harness-side wiring (minting a grant at approve time, consuming it at
outcome time, and taking the milestone branch's revert path on `'auto-revert'`) is a
named handoff to the workspace lane (AX23) and is not landed as of this writing. Any
deviation from this record must be logged against it in the implementing lane's own
`.codex/` spec, and the record is not final until the owner confirms it.

## Context

Under Review Every Change, a failed edit is never reverted automatically. The
position is committed, with rationale, at
`src/ui/automation/AgentRunWorkspace.tsx:5135-5144`:

```tsx
            // ADR 0026 default posture (Review Every Change). Nothing is
            // reverted here. An automatic revert would delete the Keep/Undo
            // decision the operator currently holds, and deleting a human
            // decision point is new agent authority that needs its own ADR.
            // So the decision module's `retry` is deliberately REFUSED and
            // rendered as an offer instead: the operator's click is what
            // performs the revert, and therefore what makes it *proven*, which
            // is the only thing a refund may rest on. The proof value below is
            // the hypothetical "if they undo it, is another attempt warranted?"
            // — it is a question, not a claim, and it refunds nothing.
```

The offer it guards is the `commitRepairOffer` path at `:5145-5161`. The governing
decision is [ADR 0026](0026-repair-attempts-refund-on-proven-revert.md), whose
Reachability section states: "**The default posture is not automatic, and must not
become so.** … deleting a human decision point *is* new agent authority no matter
how bounded the retry is" and "**Making the default posture automatic requires a
new ADR.** It is a consent-model change, not a wiring detail, and this ADR does not
authorize it."

The milestone-deferred posture already auto-reverts and retries
(`AgentRunWorkspace.tsx:4850-4977`, guard at `:4850`); that path ships, is out of
scope here, and is not re-specified.

## Decision

The shared consent doctrine of the AX authority round applies: a decision may be
**narrowed, counted, and made revocable**; it may not be **deleted**. An operator
who could refuse a thing before must still be able to refuse it, with fewer
gestures, and must be able to see how many gestures the harness is spending on
their behalf.

1. **Narrowed, never removed, and conditioned on what is on screen.** The default
   posture does not become automatic. The opt-in is **per proposal**, offered
   *before* the attempt executes, next to the planner's *displayed* prediction
   (`ProposalExpectationNotice`'s "Agent predicts: …"), and it authorizes exactly
   one revert-and-retry of exactly that target. **No displayed expectation, no
   checkbox** — `agentPreauthorizedRepairOfferableV1` refuses the control outright
   when no prediction is on screen, so the grant can never rest on a target the
   operator has not seen. The Keep/Undo decision is not deleted; it is moved one
   step earlier and made explicit: the operator decides, in advance and for one
   attempt only, "if this fails its own assertion, revert it and try once more."
   Declining the opt-in leaves today's behaviour byte-identical.
2. **The revert must still be proven.** ADR 0026's refund rests on the success
   receipt (`agentMutationCheckpoint.ts` distinguishes
   `AgentMutationRevertReceipt` from `AgentMutationRevertFailure`; only the receipt
   refunds). A pre-authorized revert is still a *proven* revert or it is nothing:
   a failed, partial, or unproven revert refunds nothing and terminates the repair
   loop for that target immediately, exactly as ADR 0026 decides. Pre-authorization
   changes who scheduled the revert, never what proves it.
3. **The caps are unchanged.** `MAX_AGENT_REFUNDED_ATTEMPTS = 8` and the
   non-convergence early stop ("If an attempt does not move the governing metric
   strictly closer … the loop terminates as non-converging") apply to
   pre-authorized attempts identically. This ADR raises no budget and widens no
   operation class.
4. **One-use and non-transferable, by an exact six-field identity.** The grant
   binds one `actionId`, one canonical expectation key
   (`agentRepairTargetKeyV1`), one document, one revision, one generation, and one
   run. `agentPreauthorizedRepairConsumeV1` checks all six field-wise and returns a
   distinct closed refusal on the first mismatch — never a structural
   equality that could hide a dropped comparison — and the grant is marked
   consumed only on the exact match it authorizes. Consumption is final: a second
   consumption attempt on the same grant refuses as `already-consumed`, never as a
   second `auto-revert`. Any of the following invalidates the grant before it is
   ever used: a different `actionId`, a different canonical expectation key,
   document/revision/generation drift, a run-identity change, `revise`, `stop`, a
   posture change (the run deferring to a milestone after the grant was made), and
   the consumption itself. Every refusal **degrades to today's ordinary offer,
   never to silence** — a pre-authorization that cannot be honored is not an
   error, it is simply not honored.
5. **Never sticky, and does not compose with graduated trust.** ADR 0026,
   verbatim: "A retry is not a standing authorization, and an operator's
   confirmation of one attempt does not authorize another." The opt-in does not
   persist, does not carry to the next proposal, does not survive a segment or a
   run, and is never a default anywhere — not in a setting, not in an Assignment
   (ADR 0058 records carry no authority), not in a policy. It is not, and does not
   compose with, [ADR 0065](0065-durable-trust-graduation.md)'s durable trust
   graduation: a pre-authorization grant is scoped to one proposal and expires with
   it, where a graduated trust grant is deliberately durable across proposals.
   Nothing here widens what a graduated grant may cover, and nothing a graduated
   grant covers exempts a step from needing its own pre-authorization here.
6. **The retry still gets its own ordinary review.** Pre-authorization authorizes
   the *undo*, and only the undo — never the next attempt's edit. The revert's
   retry mints an ordinary new proposal, which goes through the unchanged policy
   and executor path and is reviewed exactly as any other proposal, unticked
   checkbox included. This is not standing autonomy over a target; it is
   permission to take one specific, already-visible step (undo) in advance.
7. **`destructive` / `external` confirmations are never pre-authorizable.**
   ADR 0026, verbatim: "A `destructive` or `external` command is never
   auto-retried." The same `retryEligible` gate `AgentRunWorkspace.tsx` already
   computes (`proposalConsumesMutationV1(approvedProposal) &&
   isAllowlistableOperationClassV1(policyOperationClass)`) is recomputed by
   `agentPreauthorizedRepairOfferableV1` before the control is even offered, so
   nothing in this ADR reaches a gated command class even by mistake.
8. **The record is untouched, and distinctly so.** ADR 0026, verbatim: "Refunding
   a budget never erases a record." Every attempt, including a pre-authorized
   reverted one, stays in the journal and the receipt. A pre-authorized revert is
   journalled with the constant `actionId`
   (`AGENT_PREAUTHORIZED_REPAIR_REVERT_ACTION_ID = 'preauthorized'`, distinct from
   the operator-click path's `'offer'` and the milestone path's response action
   id), so the three revert origins read apart on the receipt. No new `repair-*`
   `STATUS_COPY` code is minted for this: the `summaryCode` stays
   `repair-attempt-reverted`, so `copy.repair.policy.test.ts`'s closed terminal-
   outcome set is unaffected by this decision.
9. **The written position is superseded in place, not deleted.** The implementing
   lane rewrites the comment at `AgentRunWorkspace.tsx:5135-5144` to cite this ADR
   and to state what the operator still decides (the per-proposal opt-in, and
   Keep/Undo everywhere no opt-in was given). Deleting those ten lines of rationale
   is the tempting edit and is refused: the comment is the fence's memory.

**What this ADR deliberately does not decide.** No operator-picked repair value —
wiring a picked correction into execution is blocked on the unwritten ADR 0028
(`.codex/imp36-repair-picked-value.md`), which would have to supersede "a value the
operator never typed can never execute" by name, and this record does not attempt
that. No change to the milestone-deferred posture (`AgentRunWorkspace.tsx:4850-4977`),
which already auto-reverts and is out of scope here. No widening of
`agentOutcomeAssertion`'s closed metric set — histogram bins and chroma percentiles
stay excluded for the reasons already written there; admitting them is a separate
ADR amendment, not a consequence of this one.

## Alternatives considered

**Make the default posture automatic (posture-level opt-in, or a setting).**
Rejected. That is the exact consent-model change ADR 0026 names; a standing or
sticky pre-authorization deletes the decision point wholesale rather than narrowing
it, and a persisted one would violate ADR 0010's grant-persistence prohibition for
the same reason ADR 0065 refuses to persist a live grant.

**Per-run opt-in ("auto-retry all failures this run").** Rejected. A run-wide grant
covers proposals the operator has not seen; the decision being narrowed is only
honest per proposal, where the operator knows the target, the assertion, and the
stake before spending the gesture.

**Render the corrective before asking.** Out of scope for this record and
structurally impossible where first proposed: the corrective is authored by the
*next provider turn*, and a locally derived value can never execute (IMP36's
invariant, restated by ADR 0031's "a value the operator never typed can never
execute"). The offer's evidence surface is the implementing lane's design, not this
ADR's.

**Silent retry without revert (leave the failed edit, try again on top).**
Rejected outright. It stacks unreviewed mutations, breaks ADR 0026's byte-identity
justification for the refund, and turns a bounded repair into compound editing.

## Consequences

- An operator who opts in per proposal saves the failure-time interruption; one
  that never opts in sees today's flow unchanged.
- Unreviewed reach is unchanged: committed mutations stay capped by the unchanged
  grant, reverted attempts are proven to leave no trace, and the refund cap and
  non-convergence stop bound the loop exactly as before.
- The journal and receipt gain one legible fact (the opt-in gesture), lose nothing,
  and keep ADR 0026's derived-counts property.
- The milestone posture is untouched.

## Verification boundary

Future lanes' tests must pin: that no revert executes in the default posture
without a recorded per-proposal opt-in; that the opt-in authorizes at most one
retry of that target and then expires; that it never survives proposal, segment, or
run boundaries and has no persisted form; that an unproven revert refunds nothing
and ends the loop; that `destructive`/`external` classes are unreachable from the
opt-in path; and that the journal records the gesture. The guard rationale at
`AgentRunWorkspace.tsx:5135-5144` is **converted, not deleted** — after the change
it must still exist, cite this ADR, and state the operator's remaining decisions.
This document does not claim the offer card's UI, the opt-in copy, or any change to
repair targeting.

## Rollback

Remove the opt-in control and the pre-authorized branch; the offer path at
`AgentRunWorkspace.tsx:5145-5161` is the fallback and is byte-unchanged by this ADR.
No persisted state exists to clean up (decision 5, "never sticky"). Restore the original wording of
the `:5135-5144` comment from history if the citation rewrite has landed.

## Amendments

> **Amendment — ADR 0087 Autopilot task grant (2026-09-12).**
>
> Autopilot does not use a pre-authorized repair grant, automatic repair refund,
> or retry after an uncertain commit. Its bounded same-run revert spends a
> mutation attempt, and uncertainty terminates the task. This ADR's ordinary
> proposal opt-in and review behavior remain unchanged.

## References

- [ADR 0010: Session Operation Allowlists](0010-session-operation-allowlists.md)
- [ADR 0020: Agent Mutation-Budget Economics](0020-agent-mutation-economics.md)
- [ADR 0025: Cost Budgets Are Not Authority Budgets](0025-cost-budgets-are-not-authority-budgets.md)
- [ADR 0026: Repair Attempts Refund Mutation Authority On Proven Revert](0026-repair-attempts-refund-on-proven-revert.md)
- [ADR 0031: Model-Facing Outcome and Policy Feedback](0031-model-facing-outcome-and-policy-feedback.md)
- [ADR 0058: The Agent Assignment Record](0058-agent-assignment-record.md)
- [ADR 0065: Durable Trust Graduation](0065-durable-trust-graduation.md)
- [Automation and LLM Tooling](../AUTOMATION.md)
- [Project guardrails](../../AGENTS.md)
