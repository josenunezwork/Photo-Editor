# GIA worker static-gate recovery

Read first: `AGENTS.md`, `PLAN.md`, and `docs/agents/spec-authoring.md`.

## Goal

Resolve the inherited worker lint, section-map, and comment findings while preserving
intermediate-artifact cleanup and refusal behavior. The retained baseline is
`c1a01978f0425206bcff18258cedf8d41da55516`, and its full lint reports two
`no-unsafe-finally` errors in `intermediateArtifactExecution.ts` and an unused
catch binding in `service.ts`. Section-map and comment checks also report the
worker files in this scope. Sibling work owns browser-side diagnostics.

## Constraints

1. Stage cleanup always releases both leases. Task-release failure takes precedence
   over resource-release failure, and cleanup failure takes precedence over the
   action outcome. Cleanup failure remains sticky and pending-stage settlement runs.
2. Compose always attempts cancellation after an invoked experiment. Cancellation
   failure retires the registry and raises `cleanup-uncertain`, including when the
   experiment has already failed. Falsy thrown values retain their identity.
3. Preserve allocation, task authority, admission, registry, and pixel cleanup
   contracts. No provider calls or execution authority are added.
4. Keep documentation comments with the symbols they describe. Add a section map
   that reflects the existing service structure without moving code.

## Ownership and verification

This isolated worktree owns `scripts/generalImageWorker/intermediateArtifactExecution.ts`,
its focused test, `service.ts`, `geminiProviderRouting.ts`, `geminiVariantRanker.ts`,
and `modelContract.ts`. The orchestrator owns `PLAN.md`, `CHANGELOG.md`, integration,
and final release checks.

Run focused regression tests on baseline and candidate, both typechecks, changed-file
ESLint, section-map and comment checks. The integrated landing gate remains the
orchestrator's responsibility. Preserve the baseline and candidate test logs.

## Evidence and remaining checks

The 20 cleanup regressions passed on both the baseline and the candidate. A
separate real worker delivery-gate suite passed 11 tests. Five nearby suites
passed 200 tests with three baseline failures excluded from that focused rerun.
The excluded scheduler, pending-limit and model-guidance tests also fail on the
clean baseline. Their retained logs are in the private qualification workspace.

Both typechecks, changed-file ESLint and section-map checks passed. The comment
check now reports one inherited browser-side finding, assigned to the sibling
lane. `verify:quick` stops at four inherited browser-side lint findings. The
aggregate docs check progresses past the section map and reports six missing
entries in `docs/README.md`. Full integration, the remaining checks, and release
qualification remain open.
