# HUNT2 — Confirmed defects and mutation-proven regressions

Read `AGENTS.md` and `PLAN.md` first. The owner explicitly requested a fresh defect hunt and fixes on 2026-09-12.

## Baseline and scope

Clean `main`, `c960b8a90231e5e693507f5e63741caf48c6f766`, one checkout, Node 26.3.0. HUNT1 is already included. Audit bounds, discarded gestures, resource retirement, pixel math, ineffective gates, misleading contracts, swallowed errors, persistence inverse pairs, accessibility behavior, and work proportional to unchanged data.

Every suspicion must have a reachable production caller and a concrete counterexample before editing. A refuted suspicion is recorded without changing code. Independent discovery is read-only; implementation uses one writer per isolated checkout. Root owns this report, `PLAN.md`, `CHANGELOG.md`, and integration.

## Constraints and acceptance

1. Preserve exact pixels, undo integrity, user data, authority boundaries, existing tests, and every `eslint-disable`.
2. Add a discriminating regression for each fix, execute it against faulty behavior, restore the fixed source byte-identically, and rerun it. Record the mutation and any survivor explicitly.
3. Use minimal behavior corrections. Do not refactor by file size, widen budgets, or make unrelated cleanup edits.
4. Run focused tests and review, `npm run verify`, and the full `npx vitest run --no-file-parallelism` corpus. Run browser checks relevant to the changed production paths. Report every remaining failure and any unrun proof separately.
5. Record exact evidence and integration outcomes below before closeout. No publication or deployment is requested.

## Findings and evidence

Investigation in progress. Current-source inspection has already refuted the old PERF follow-up claiming `CanvasView` lacks a `planCarveWorking` wiring guard: `CanvasView.deferredPixelWork.contract.test.ts` now pins the call and its source/target scaling.
