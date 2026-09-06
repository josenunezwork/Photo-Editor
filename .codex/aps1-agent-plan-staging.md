# APS1 — Extract pure Agent Run plan staging

Written 2026-09-05 following the owner's request to draft a plan and implement the justified pilot.
Baseline: clean `main` at `e3e3871f53d62edae16ba467d16d5d3cf8bd15c2`.
Working branch: `codex/agent-plan-staging`.
Status: planned; implementation and evidence follow below.

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/adr/0068-deliberate-largeness.md`,
`docs/agents/moving-files.md`, and `docs/agents/automation-contracts.md`.
The current owner request authorizes Codex to plan and implement this bounded extraction.

## Why and goal

At the baseline, `AgentRunWorkspace.tsx` is 12,607 lines. Its plan-seat test imports that
whole React coordinator to call two pure functions, even though the test mounts nothing.
`agentPlanCanvasStagingV1` already has five explicit inputs and returns only preview data.
Its dependency closure needs no component refs, store accessor, grant, resolver, or browser API.
The goal is a directly importable and independently testable plan-staging module, with identical
behavior and bundle residency. Reducing the coordinator's line count is not an acceptance target.

## Scope and ownership

The root is the sole checkout writer. Read-only reviewers may inspect concurrently.
Owned paths:

- `.codex/aps1-agent-plan-staging.md`, `.codex/README.md`, and `PLAN.md`.
- `src/ui/automation/agentRun/AgentRunWorkspace.tsx`.
- `src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx`.
- `src/ui/automation/agentRun/AgentRunWorkspace.planSeat.test.ts` (move).
- `src/ui/automation/agentRun/plan/agentPlanCanvasStaging.ts` (new).
- `src/ui/automation/agentRun/plan/agentPlanCanvasStaging.test.ts` (destination).

Other source-reader changes require concrete failure evidence and a recorded scope adjustment.
Canvas measurement hooks, editor-store slices, a new run controller, and Cloud backup repairs are
follow-up candidates, not implementation scope. No user-visible behavior changes are intended,
so no changelog entry is needed unless that assumption changes.

## Constraints

1. Move only `PendingPlanCanvasStagingV1`, `PendingPlanStrengthSeatV1`,
   `agentPlanRailSeatStepIndexV1`, and `agentPlanCanvasStagingV1`, preserving their bodies.
2. Keep `PlanStrengthReleaseV1`, `PendingPlanReview`, the keyless-only call-site gate, and
   every component hook, consent, execution, and rollback path in the workspace.
3. No re-export from the workspace, backward import from the new module, new authority,
   lazy boundary changes, budget increases, or generic context/ref parameter objects.
4. Preserve exact plan/step/document identity, frozen results, read-only-step skipping,
   all-or-nothing staging refusal, and the exactly-one-mutating-step strength-seat rule.
5. Preserve all existing source guard assertions. Retarget the function-body reader before
   extraction; keep call-site and lifecycle ordering readers on the workspace.
6. Preserve imports conventions and existing comments/ESLint justifications.

## Suggested design and sequence

1. Record the source-pin inventory and empirical reader observations. Establish the focused
   test baseline before changing source. Trace filesystem reads rather than changing the
   coordinator's permissions; this safely identifies executed readers without preventing its
   many runtime imports. Record the concrete reader set and limitations in the closeout.
2. Make the existing function-body source assertion discover either the original function or
   the proposed sibling module through an explicit import. Require that the function exists;
   do not accept absent or duplicate implementations. Keep every refusal assertion and the
   separate keyless-only call-site assertion. Prove this reader red for a broken refusal,
   restoring exact bytes afterward. Test this preparatory change before moving source.
3. Extract the four declarations into `plan/agentPlanCanvasStaging.ts`, using existing copy,
   plan-admission, proposal-review, and strength-family helpers. Move the behavioral test
   beside the module and import it directly. Use a Node test environment if the actual runtime
   dependency graph allows it; otherwise record why it still needs jsdom.
4. Compare the extracted declaration text and component body with baseline: identical logic,
   hook sequence, call-site ordering, UI strings, and authority operations are required.
5. Independently review the diff. Run focused tests, then one final integration gate on the
   completed source: `npm run verify`, `npx vitest run --no-file-parallelism`, and the default
   and Agent Run Playwright configurations. Inspect standalone privacy and lazy residency.
   Run heavy checks serially. No provider/live-network evaluation is authorized or needed.
6. Record exact pass/fail/blocked results, baseline attribution for any failure, and remaining
   follow-ups. Commit coherent plan, guard-preparation, and extraction/evidence changes locally.
   No push or deployment is part of this task.

## Source readers and pins at baseline

`npm run docs:source-pins -- src/ui/automation/agentRun/AgentRunWorkspace.tsx` names the
`src/ui/automation/agentRun/` chunk prefix and six direct readers: the workspace main and
local-planner tests, `look/agentLookBoundary.contract.test.ts`,
`workspace/copy.checkpoint.policy.test.ts`, `workspace/touchConsentInvariant.test.ts`, and
`shared/qr1ExhaustiveDeps.behavior.test.ts`. The inventory also reports unresolved computed
readers. Empirical tracing and the final full serial suite supplement this static inventory.
The only known function-body reader is the partial-frame refusal assertion in the local-planner
suite. The adjacent keyless-only gate assertion must remain aimed at the workspace.

## Acceptance and stop conditions

- The behavioral test imports the new module without importing `AgentRunWorkspace`.
- Every existing staging/seat behavior and source refusal guard remains covered and passes.
- The moved declarations and the workspace component body are unchanged apart from imports
  and the removed module-level declarations; no effect or transaction ordering changes.
- Typecheck (application and scripts), lint, documentation, automation, build, privacy, and
  bundle gates pass. New source remains in the existing Agent Run lazy graph.
- Full serial unit and both browser gates have explicit results; environment blockers are
  reported honestly, never generalized to a green claim.
- Stop and reassess if an authority/ref/resolver API is needed, a cycle appears, or bundle
  residency changes. Do not weaken a guard or widen a budget to force the extraction through.

## Implementation record

Pending.
