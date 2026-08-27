# ADR 0067: Numeric Verification Evidence

## Status

**Accepted 2026-08-27** by the AX round orchestrator under delegated authority. The
number is confirmed against sibling reservations: `docs/adr/` is contiguous through
0046 and then 0056–0057; 0019 was never minted and is a permanent gap; **0047–0053
stay reserved for the Frontier M2–M7 program**; 0054 is released and 0055 remains
conditionally assigned to the IMP61D spec; 0058–0065 are assigned as one block to
the Agent Experience program by `.codex/north-star-agent-experience.md` §4, and
0067 sits above that block. It was assigned to this decision by the orchestrator
amendment of 2026-08-27 recorded in the north-star §4 table and in
`.codex/ax4-authority-round.md`, after the AX22 lane stopped and escalated rather
than widening a written position for free; the same amendment released 0063 and
0064 unused. No sibling AX record claims 0067.

This record is provisional in the way [ADR 0056](0056-bounded-transport-retry-on-rate-limit.md)
says of itself: no lane has yet exercised the decision, the implementing lane (AX22)
must record any deviation against it in its own `.codex/` spec, and the record is
not final until the owner confirms it.

## Context

The inspect → act → verify fence stops a second mutation until the first has
post-mutation evidence (`src/ui/automation/AgentRunWorkspace.tsx:2351-2365`):

```tsx
      // A receipt-confirmed edit is not evidence that its visual result is
      // suitable for another edit. A provider can still repeat a proposal, so
      // enforce the inspect → act → verify checkpoint at the local authority
      // boundary before the next mutation reaches an executor.
      if (
        proposalConsumesMutationV1(proposal) &&
        !agentJournalHasPostMutationVisualEvidenceV1(
```

Today the only evidence that discharges it is a *visual observation* — a consented
preview round trip. The app already computes honest numbers about the same edit
(the closed metric vocabulary of `agentOutcomeAssertion.ts`, evaluated in basis
points from local receipts), but a written position stands between those numbers
and the fence — invariant 2 of the module's contract
(`src/lib/automation/agent/agentOutcomeAssertion.ts:22-27`):

```
 * 2. **Zero authority.** A verdict is a legibility artifact for the Agent Run
 *    UI. It can never approve, keep, undo, or revert a change, and it never
 *    consumes or grants budget by itself. Consent, budget, witness, and
 *    checkpoint enforcement live entirely in the existing execution layers;
 *    nothing in this module is accepted by them as an authority token.
```

A design in which the evaluation's *verdict* is read by the fence would violate
that sentence — "this verdict is what lets the next mutation execute" is an
authority token under any reading. Separately, ADR 0020's revisit conditions
require that any proposal touching this territory "retain post-mutation visual
evidence" — changing what discharges the fence is movement on a written safety
guarantee, which is why this record exists.

Two boundary facts frame the decision. This is not a consent change: the fence is
not the operator's approval gate (proposal review still runs for every proposal
under the default posture) and not the Keep/Undo gate (the result review still
renders); what it gates is a *provider round trip whose product is a preview*.
And it is not budget relief: `MAX_AGENT_VISUAL_OBSERVATIONS = 24`
(`src/lib/automation/agent/agentRunLimits.ts:21`) is a wire ceiling, and the
default grant is 12 observations against 4 mutations
(`agentRunProtocol.ts:126-130`); this ADR changes neither number.

## Decision

1. **A harness-recorded numeric verification record may discharge the fence, under
   exact, closed conditions — and under nothing else.** The record is written by
   the harness from local receipts of *that mutation*: a before/after pair of
   whole-image inspections or a checkpoint-diff receipt, in the closed
   `AGENT_OUTCOME_METRICS` vocabulary, deterministic basis-point integers only,
   bound to the mutation's action id and revisions. Where **any** condition is
   unmet — wrong scope, missing receipt, unparseable expectation, metric absent —
   the fence falls through to the visual path **unchanged, never open**. This
   amends ADR 0020's "retain post-mutation visual evidence" clause by naming
   numeric verification as a second admissible *form* of post-mutation evidence;
   the requirement that evidence exist after every mutation is not weakened.
2. **The discharge rests on the measurement, never on the verdict — invariant 2
   stands unamended.** What the fence accepts is the bound, harness-written
   verification *record*: a local fact of the same kind as a visual-observation
   journal row. The evaluation's pass/fail **verdict** remains a legibility
   artifact and is still "accepted as an authority token" by nothing: it cannot
   approve, keep, undo, or revert a change, cannot consume or grant budget, and —
   stated here so the boundary is complete — a harness-computed verdict grants
   **no authority beyond the discharge**: satisfying the fence lets the run
   proceed to propose; it authorizes no mutation, no review skip, and no consent.
3. **A harness-authored expectation may never discharge the fence, drive a repair,
   or be presented as the model's prediction.** Default expectations the harness
   writes for unasserted steps are legibility work (ADR 0009): they are never a
   `repairTargetKey`, never fence evidence, and every surface labels them as
   measuring the *edit's effect*, not the model's intent. Only this ADR's
   decision-1 record — which is a measurement, not an expectation — touches the
   fence.
4. **The predicate keeps its meaning; the discharge is a separate check.**
   `agentJournalHasPostMutationVisualEvidenceV1` and its pins
   (`src/lib/automation/agent/agentRunProtocol.test.ts:331-333`) are preserved
   unchanged — "visual evidence" continues to mean visual evidence. The fence's
   call site composes it with the new record check
   (`visual evidence OR bound numeric verification record`); the new branch is
   pinned by its own new tests. No existing fence assertion is deleted or
   weakened; the conversion is additive at the call site and named here so the
   implementing lane cannot mistake deletion for conversion.
5. **No budget, wire, or consent surface changes.** The observation grant, the
   wire ceilings, the tool declarations
   (`MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`, `agentProviderTurn.ts:502`),
   and every consent flow are byte-unchanged. Replacing a preview round trip with
   a local measurement strictly *reduces* what crosses the wire, in the direction
   ADR 0031 already moved (harness-computed numeric feedback replacing narration);
   nothing new leaves the browser.

## Alternatives considered

**Let the verdict discharge the fence.** Rejected. It is the direct violation of
invariant 2, and it would make a UI legibility artifact load-bearing for
execution — the exact confusion the module's contract was written to prevent.

**Amend invariant 2 instead (declare the verdict an authority token).** Rejected.
The invariant is what keeps every existing consumer of verdicts (badges,
explanation cards, history) safely powerless; widening it to serve one fence would
trade a module-wide guarantee for a call-site convenience. The record/verdict
split in decision 2 gets the capability without the trade — and this ADR states
the choice explicitly rather than leaving it ambiguous.

**Widen the metric vocabulary while we are here (histogram bins, chroma
percentiles).** Rejected, and deliberately not numbered anywhere in the AX round:
"Histogram bins, clip shares, and chroma percentiles stay out on purpose: they are
diagnosis surfaces, not outcome targets"
(`agentOutcomeAssertion.ts:88-92`). That widening is an amendment to ADR 0031 if it
is ever wanted.

**Grant observation-budget relief alongside.** Rejected — the budget is not the
binding constraint (default grant 12 observations against 4 mutations), and
coupling a budget change to an evidence change would blur ADR 0025's cost/authority
split for no measured benefit.

## Consequences

- Every mutation can be verified — numerically where the closed conditions hold,
  visually otherwise — so unasserted steps stop being ungradeable dead ends, and a
  run spends fewer consented preview round trips on evidence a local measurement
  already carries.
- The fence never opens: its fail-closed direction is preserved on every unmet
  condition, and its visual path is byte-unchanged.
- Verdicts stay powerless everywhere; a reader of `agentOutcomeAssertion.ts` finds
  its contract still true, with this ADR cited beside the fence rather than an
  edit inside the module's invariants.
- What crosses the wire shrinks or stays the same; nothing grows.

## Verification boundary

Future lanes' tests must pin: each closed condition of decision 1 (scope, binding,
vocabulary, determinism) with an unmet-condition case falling through to the
visual requirement; that the fence branch reads the record and never the verdict
(a deliberate mutation routing the verdict into the fence must turn a test red);
that a harness-authored expectation can never appear as fence evidence or as a
`repairTargetKey`; that `agentRunProtocol.test.ts:331-333` still passes unchanged;
and that budgets, declarations, and receipts are byte-identical. This document does
not claim the record's exact schema, its journal representation, or any UI, and it
makes no claim that numeric evidence is as informative as a human looking at the
image — it is sufficient for the *fence*, not for taste.

## Rollback

Remove the record check from the fence call site; the composed condition collapses
back to `agentJournalHasPostMutationVisualEvidenceV1` alone, which is today's
behaviour. The record type and its tests can be deleted with it; nothing is
persisted and no wire shape changed, so no cleanup or migration is needed.

## References

- [ADR 0009: Legible Agent Runs](0009-legible-agent-runs.md)
- [ADR 0020: Agent Mutation-Budget Economics](0020-agent-mutation-economics.md)
- [ADR 0025: Cost Budgets Are Not Authority Budgets](0025-cost-budgets-are-not-authority-budgets.md)
- [ADR 0026: Repair Attempts Refund Mutation Authority On Proven Revert](0026-repair-attempts-refund-on-proven-revert.md)
- [ADR 0031: Model-Facing Outcome and Policy Feedback](0031-model-facing-outcome-and-policy-feedback.md)
- [ADR 0033: Multi-Image Verify Turns](0033-multi-image-verify-turns.md)
- [Automation and LLM Tooling](../AUTOMATION.md)
- [Project guardrails](../../AGENTS.md)
