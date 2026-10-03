# UX252 — Workflow Continuity Across the Editor

## Read first and status

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, UX251 and the relevant earlier
subsystem specs. Baseline is `a0b5df45cd41e22953be5f288e2687fe4931c419` in the attached
agent-engine-ux checkout. The qualified main stays `b2ddd3c18cad99ff3353c9f11f2af382e8aff411`.
This is a local implementation round under the continuing owner request; UX251 and all earlier
unqualified work and reader debt remain intact.

Owner instructions override per-commit verification: no tests, quick/type/lint/docs/whitespace
checks, scanners, builds, browser/smoke runs, dependency installs, new test material or landing gates
until the owner authorizes the end. Source inspection and independent review are the available
method. Git mutations disable hooks. No main integration, fetch, push or deployment.

Only GPT-6.1 Sol and GPT-6 Astra routes are used, with Fast/priority configured. Configuration was
read before dispatch; it does not constitute per-request telemetry. Root inspected clean primary
main and integration, current records and active processes; no matching Photo Editor execution job
was observed. Reuse clean isolated checkouts, preserve prior branches and unrelated worktrees.

## Coordination and discovery ownership

Root owns the integration checkout, contracts/index, PLAN, manuals, Unreleased, ADR pricing and Git.
Each implementation package gets one sole whole-checkout writer with exact non-overlapping products.
Writers must explicitly return that whole checkout. Root integrates serially after a proportionate
independent review; one combined source review follows the frozen set. This is not the landing gate.

Seven independent read-only discovery lanes cover:

- Layers selection and bulk edit workflows.
- Export/save workflow continuity, complementary to UX250 and UX251.
- Library/Hub organization, excluding document Open already handled in UX251.
- Durable-job target outcomes and recovery clarity.
- Ask conversation/context activity and recovery.
- Viewport/selection/transform tool feedback, excluding prior effect/Crop mechanics.
- Command Palette, menus, preferences and help navigation.

Discovery must provide concrete source chronology and a complete user workflow, exact ownership,
native dependencies, cost and existing-reader debt. An unsupported or cosmetic-only idea is declined.
No writer is admitted until its evidence-backed package appears below. A changed factual premise
requires a dated deviation here; unchanged plans need no repeated approval cycle.

## Shared invariants and deferred acceptance

Preserve exact pixels, GIMP/GEGL algorithms, reversible native commands, document/session identity,
resource ownership and accounting, accessibility and user focus, consent and Stop revocation,
provider/client-only boundaries, Cloud opt-in and all fixed bundle limits. No new generic execution
or command authority, schema/backend or automatic retry is implied. Small new UI belongs with its
existing residency; new costly optional work remains on-demand. Price protected-file seams in ADR0068
before import using honest manual source counts, with formal measurement explicitly deferred.

At the authorized end, perform all recorded reader migrations without weakening existing assertions,
then run the repository's one shared gate on the combined frozen tree: install, type/lint/unit/build,
both browser suites, automation/artifact/docs/UI/import/bundle checks and the recorded native smoke
paths. Hosted acceptance applies only if a package actually changes that boundary. Preserve inherited
UX251 and UX244–250 debt separately. Source clearance cannot establish runtime, typing, emitted fit,
GPU/persistence behavior, native accessibility, durability or publication.

Every implementation/review return includes outcome, exact paths/symbol evidence, changes and costs,
source commands used, all unrun acceptance and unknowns. Only root closes PLAN with a warning status
for an unqualified local checkpoint. The broader heartbeat remains active until the owner says stop.

## A. Durable Target Results review

Evidence: jobs coordinator marks an after-dispatch target uncertain (`coordinator.ts:1012`), while
`database.ts:1693` retains exact item evidence but clears activeOrdinal. Jobs view-model recovery
copy cannot name the target; CSV is the only per-target handoff, and Pixel Checks requires processed
> 0. A first-target interruption asks users to inspect the project without identifying the photograph.

Deliver a reachable readonly Target Results review for ordinary batches and a consistent CSV handoff.
Add one readonly IndexedDB transaction across jobs/items returning available/missing/corrupt-job/
unsupported. Project only compact captured name, ordinal, state/reason/download-request count and
explicit missing/corrupt/mismatched evidence; match job ID, ordinal, attachment and document ref before
naming an outcome. Unavailable evidence never implies pending/skipped/success. Keep serializers'
formula neutralization and requested-download honesty. Direct CSV stays direct and uses the same
snapshot reader with originating visit/job/request ownership; departure must retire late downloads.

Review opens explicitly even with zero processed targets, provides All/Needs Review with stable
ordinals and at most fifty rendered rows/page. A changed durable updatedAt marks a captured snapshot
stale; explicit Refresh replaces it. Never poll/reread on each progress event. Own reads by exact
job/request/open/mount lifetime; close releases compact metadata. Keep Resume, Cancel, Open Project,
uncertainty/leases/Stop/consent/native admission unchanged. No target retry/skip/mark-safe authority,
source/file/provider access, schema/backfill, pixels/critic payload/recipe/output-byte retention.

Sole products: `src/lib/automation/project/jobs/database.ts`, new sibling
`targetResultsSnapshot.ts`; `src/ui/automation/jobs/AutomationJobsDialog.tsx`, existing
`automationJobTargetResults.ts`, new siblings `AutomationJobTargetResults.tsx`,
`useAutomationJobTargetResults.ts`, `automationJobTargetResultsCopy.ts`. Reuse current lazy Jobs graph.
Metadata projection is bounded by existing 10,000-target ceiling; price actual retained arrays,
transactions, hooks and closure bindings. No new polling/timer/listener or hydration scan.

Deferred: database ledger/corruption/lease/uncertain export readers, target CSV order/reason/formula
readers, Jobs focus/source and automation-jobs.home-library direct-CSV readers, CR8 and UX120–129
refresh ownership. Preserve UX244 copy and UX251 append-feedback debt. Root updates automation-recipes
Jobs recovery/reports guidance. Rollback is product removal, with no durable repair/backfill.
