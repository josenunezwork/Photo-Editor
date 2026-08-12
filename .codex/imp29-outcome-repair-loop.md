# IMP29 — Outcome-driven repair loop

## Read first

Binding, in order:

1. `AGENTS.md`
2. `CLAUDE.md`
3. `PLAN.md`
4. `docs/adr/0020-agent-mutation-economics.md` — why `MAX_AGENT_MUTATIONS` was not raised.
5. `docs/adr/0022-plan-scoped-budgets.md` — budgets raised only inside an approved plan.
6. `docs/adr/0025-cost-budgets-are-not-authority-budgets.md` — the cost/authority split this builds on.

## The thesis

Agent Run already measures whether an edit achieved its goal, and then does nothing with the answer.

`src/lib/automation/agent/agentOutcomeAssertion.ts` defines 16 outcome metrics — including
`alpha-nontransparent-coverage` and `alpha-mean-opacity` — with `increase` / `decrease` / `within` /
`unchanged` comparators evaluated in basis points. An assertion like *"after background removal,
non-transparent coverage must decrease"* is expressible today.

Trace who consumes the evaluation and you reach `src/ui/automation/runWorkspace/OutcomeVerdictBadge.tsx`
and `StepExplanationCard.tsx`. **The verdict is rendered as a badge for the human. No code path acts
on failure.** The agent checks its own work, finds it wrong, reports it, and stops.

This milestone closes that loop: a failed assertion drives revert → re-attempt → re-evaluate, under
a bounded budget, with a convergence guard.

## Two existing facts that shape the design

**The retry registry exists but has one entry.** `agentRetryRegistry.ts` defines
`AGENT_RETRY_CODES = ['gaussian-alias-mismatch']` with `maxAttempts: 1`, `stage:
'provider-terminal-validation'`, scoped to a single tool. The registry *shape* is right. It is a
patch for one provider quirk, not a general mechanism. Extend it; do not replace it.

**Mutation authority is monotonic — rollback does not refund it.** With `maxMutations: 4`, three
failed attempts at one target exhaust the authority budget before a success can land. This is the
mechanical blocker, and resolving it is the heart of this task.

## Decision (operator-approved) — refund on proven revert, capped

A retry that reverts its checkpoint leaves the document byte-identical to its pre-attempt state. No
editing persisted. Under those *proven* conditions the consumed mutation-authority unit is refunded.

Binding rules:

- **Refund only on a proven revert receipt.** `agentMutationCheckpoint.ts` already models
  `AgentMutationRevertReceipt` and `AgentMutationRevertFailure`. A refund requires the success
  receipt. A failed, partial, or unproven revert refunds nothing and terminates the repair loop for
  that target immediately.
- **Hard per-run refund cap.** Introduce `MAX_AGENT_REFUNDED_ATTEMPTS = 8`. Once reached, no further
  refunds occur regardless of revert proof, and the loop terminates with an explicit reason. This is
  what keeps unreviewed reach bounded and preserves ADR 0020's intent.
- **Refunding budget must never erase the record.** The receipt must show every attempt, including
  reverted ones — "3 attempts, 2 reverted, 1 committed." Auditability is not a budget quantity and
  must not move when the budget moves. Add a test asserting a refunded attempt still appears in the
  receipt and the journal.
- **Retries still consume cost budget normally** — turns and visual observations are spent per
  attempt and are not refunded. After ADR 0025 those are the real limiter, which is the intended
  outcome.
- **Never auto-retry a `destructive` or `external` command.** Those require fresh explicit
  confirmation exactly as today. A retry is not a standing authorization.

Write **ADR 0026** recording this, as an amendment to ADR 0020 and ADR 0025. Match the house style
of `docs/adr/` and cite measured constants with `file.ts:line`.

## The loop

For a mutating step that carries outcome assertions:

1. Capture the mutation checkpoint (existing path).
2. Apply the mutation, evaluate the assertions (existing paths).
3. If evaluation **passes**, continue as today. Nothing below runs.
4. If evaluation **fails** and the step is retry-eligible:
   a. Revert the checkpoint. No proven revert receipt → terminate this target's loop.
   b. Refund one authority unit if under the refund cap.
   c. Re-attempt, feeding the provider the failure context: the metric id, its measured value, the
      asserted direction and target, and the signed delta from target. The provider must receive
      enough to adjust a parameter, not merely be told "that failed."
   d. Re-evaluate. Repeat from (a) while attempts remain.

**Convergence guard.** Track the metric's distance-to-target across attempts. If attempt N+1 is not
strictly closer to target than attempt N, terminate with `non-converging` rather than spending the
remaining budget. A loop that is not converging will not converge by repeating; this guard matters
more than the attempt cap.

**Terminal outcomes**, each distinct and each surfaced in the receipt and UI:
`repaired` · `non-converging` · `retry-budget-exhausted` · `refund-cap-reached` ·
`revert-failed` · `not-retry-eligible`.

A silent fallback to "completed" for any of these is a correctness bug. So is collapsing them into
one generic failure.

## Receipt schema — read this before writing code

`agentRunReceipt.ts:139` parses with `exact()`, which rejects any record whose key set differs. The
counters block will need new keys (`mutationAuthorityRefunded`, `attemptsReverted`, or equivalent),
so adding them **breaks parsing of already-persisted v1 receipts**.

Bump `AGENT_RUN_RECEIPT_VERSION` to `agent-run-receipt-v2` **and retain a working v1 reader** so run
history written before this change still loads and renders. Do not migrate-on-read into v2 silently
without recording that the entry is v1. Add tests for: a v1 receipt still parses and displays, a v2
receipt round-trips, and a v2 reader rejects a malformed v2.

Do **not** change `AgentRunBudgetV1`'s three-key shape (ADR 0025 keeps it fixed).

## Constraints

- Retry attempts must respect the existing operation allowlist, tighten-only policy (ADR 0014), and
  session consent. A repair loop widens nothing about *what* may be done — only how many times an
  already-permitted operation may be attempted.
- The loop must be cancellable mid-attempt and must honour the existing pause/cancel path.
- Every attempt is fenced to its document; a document switch mid-loop terminates it.
- Do not touch bundle-budget constants or the WASM allowlist gate.

## Out of scope

- **Predicate targeting** ("all images" as a query over the project). That is IMP30 and must not be
  started here. This milestone is provably testable against a single document.
- Raising `maxMutations` or `MAX_AGENT_MUTATIONS`. Untouched.
- New outcome metrics. The existing 16 are sufficient; adding metrics is a separate question.
- Any change to the UI's manual review and approval flow.

## Docs

`docs/CAPABILITY_MATRIX.md` (authority/availability rows), `docs/AUTOMATION.md`, `PLAN.md` (IMP29
entry), and ADR 0026.

## Verification

    npm run typecheck
    npm run build
    npx vitest run

Report actual output. `scripts/agent-run-gemini-canary.test.ts` has one **known pre-existing
failure** unrelated to this work (empty replay corpus exits 0, test expects 2). Leave it untouched
and do not count it.

Acceptance criteria:

1. Typecheck and build clean; suite green except the known canary failure.
2. A failed outcome assertion triggers revert → re-attempt, proven by test.
3. A refund occurs only with a proven revert receipt; a failed revert refunds nothing and terminates.
4. The refund cap is enforced and its terminal outcome is distinct.
5. A refunded attempt still appears in the receipt and journal.
6. The convergence guard terminates a non-improving loop before budget exhaustion.
7. All six terminal outcomes are distinguishable in the receipt and surfaced in the UI.
8. `destructive` / `external` commands are never auto-retried.
9. v1 receipts still parse and render; v2 round-trips.
10. `maxMutations`, `MAX_AGENT_MUTATIONS`, and `AgentRunBudgetV1`'s shape are unchanged.

## Final report

State every file changed and why; the convergence metric and stopping rule; how refunds are proven;
what a run's receipt looks like after a 3-attempt repair; and anything in this spec that turned out
to be wrong about the existing code.
