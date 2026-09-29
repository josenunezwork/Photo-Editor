# UX29 — Distinct Adjustment Reviews

Date: 2026-09-29
Status: implemented and reviewed; shared frozen qualification pending
Baseline: qualified UX28 `0fdfe870dd650344c188e2a1b55d66b60a0ea7c6`.
Checkout: attached agent-engine-ux, clean; main remains at the qualified baseline.
Read AGENTS.md, PLAN.md, UX28's next candidate and docs/agents/spec-authoring.md.

## Evidence and intended change

UX28's actual compound-run milestone frames give Brightness-Contrast and
Sharpen the same Add Non-destructive Adjustment title. Users must inspect
lower parameter chips to distinguish their Keep/Undo decisions.
`proposalReviewDetails` creates the generic title that immediate review and
stored deferred cards reuse. Display the closed operation name in that title.

Suggested approach: a small copy helper in existing agentProposalHumanization,
with a type-only closed adjustment-operation map, called only for add_adjustment.
Use established labels and retain the generic title when no recognized operation
is available. A proposal envelope does not itself prove every operation argument;
never promote arbitrary provider text into an operation title. Avoid a new runtime
engine/catalog dependency. Keep all values, order, policies, receipts, execution,
consent, Stop, budgets, native History and Keep/Undo behavior unchanged.

## Ownership and acceptance

One writer at a time. Root owns spec/index/PLAN and local landing. Intake builder
owns the copy helper, proposalReview wiring, existing humanization/mounted/native
acceptance tests and CHANGELOG. Architect advises the dependency and fallback
choice; reviewer inspects the bounded diff; verifier owns frozen qualification.
Reuse the existing compound-run test to assert distinct card labels while keeping
exact parameters and native Undo checks. These labels currently render as
paragraphs; no semantic-heading or layout change is implied. The prior screenshots
prove the old copy. Test the closed fallback if a new display lookup is introduced;
avoid tests merely duplicating literal titles.

Run focused existing checks and verify:quick before commit, then one shared full
gate on the combined frozen tree, privacy inspection and local dev/HTTP smoke.
Use Node 24.20.0; keep every bundle limit (Agent Run has 0.25 kB headroom).
Inspect the actual native milestone screenshots for distinct, unclipped labels.
No push, deployment or remote fetch. Record deviations and final evidence here.

## Implementation and review

Commit `365bf98f` adds the closed five-operation display helper and wires only
add_adjustment titles. Plan spellings are used, including Brightness Contrast
without the registry hyphen. The type import emits no runtime dependency.
Unknown/missing/prototype keys retain the generic title. Existing mounted and
native compound acceptance now requires both distinct titles; exact values,
order, verdicts, execution, History and Undo assertions remain intact.
Focused checks: 63 passed. Quick check: 42 files / 754 tests passed.
Independent source review is clear, patch SHA-256
`eb538761a60c63287aae70904511b8251158e129accd2a04b528b7969aeb729f`.

The title-only bundle preflight passed at 641.84/642 kB for Agent Run.
Combined with UX30 it passes at 641.93/642 kB. All limits stay fixed.
One combined frozen gate and actual screenshot review remain before landing.
Evidence lives under /private/tmp/ux29-qualification/ until durable closeout.
