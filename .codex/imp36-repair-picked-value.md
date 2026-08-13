# IMP36 — Operator-picked values for repair re-attempts (needs ADR 0028)

**Status:** ⬜ todo — blocked, correctly, on an ADR. Do not implement without it.
**Origin:** slate item 2.2b. An implementation agent was dispatched with an explicit STOP condition
("if no existing legal channel admits an operator-picked value on a re-attempt, implement nothing
and report what an ADR would need") and hit it. Its findings are the ground truth below; every
citation was made against the live tree on 2026-08-13.

## Why there is no legal channel today (verified)

- The execution policy admits numerics through exactly two proofs: **goal-text binding**
  (`locallyBindsNumericValue`, `agentExecutionPolicy.ts:742-770`, `Object.is`-exact) and the
  **ADR 0021 `approvedPlanStep` channel** (`:357-369`), which matches tool/operation/target and
  **never values**.
- Compare Strengths' apply path stages a pick in `approvedProposalOverrideRef` and executes through
  the **unchanged** policy against the run goal — so a picked value executes only when the goal
  independently proves it. This is pinned by test: `AgentRunWorkspace.test.tsx:1821-1866`,
  *"the goal proof is never widened by a variant choice."*
- The plan channel cannot rescue a re-attempt: the cursor advances at proposal evaluation
  (`agentRunPlan.ts:738-749`), so a failed-then-undone attempt has consumed its step.
- Independent second blocker: a swapped proposal deliberately **drops its expectation**
  (`expectationForEvaluation` requires `!proposalWasSwapped`), so a picked re-attempt would be
  invisible to the ADR 0026 attempt/convergence ledger — violating the accounting it exists for.
- Goal revision is not a route: `revise` resets run identity and the run-scoped repair ledger.

## What ADR 0028 must decide (the agent's requirements, kept verbatim in spirit)

1. **The authorship extension as the decision:** a value chosen from the bounded, locally derived,
   closed-parser-re-validated strength-variant set (50/100/150% of an already-admissible proposal,
   clamped in range, re-parsed by `deriveProposalStrengthVariants`), selected by an explicit
   operator gesture, counts as operator authorship. A pick can never introduce a new operation,
   target, class, or out-of-range value — that bound is the justification.
2. **A third, narrow admission channel** (`operatorPickedProposal`): the exact frozen picked
   proposal matched by fingerprint identity *including args*, supplied only by the run loop, valid
   for one execution, restricted to the closed previewable families, invalidated by
   revision/document/run-identity drift.
3. **Explicit supersession of two pinned invariants**, by name: the
   `AgentRunWorkspace.test.tsx:1821` test and `agentLocalPlanner.ts:37`'s sentence. An ADR that
   does not name and replace them is contradicted by the tree.
4. **The expectation decision** for picked re-attempts: rescale the band by the chosen strength, or
   keep direction-only — and stop dropping the expectation for *repair-pick* swaps specifically.
5. **Provenance and non-grants:** a distinct journal entry (`repair-value-picked`); ADR 0026
   arithmetic byte-unchanged (3/target, 8 refunds/run); destructive/external never re-attempted;
   fresh preview + review always follow; the milestone-deferred automatic path never picks.
6. **Rejected alternatives on record:** workspace-minted one-step plans (cursor semantics do not
   fit re-attempts) and goal revision (resets the ledger).

## Why this stopped rather than shipped

Wiring the repair card to the variant sheet while execution fail-closes the pick would ship a
button that always dead-ends at `adjustment_goal_unproven` — worse than today's honest card. And
superseding a load-bearing safety sentence is an owner-visible authority decision, not a tail-end
judgment call. The right shape: write ADR 0028 first, at full attention, then implement against it.
