# RF1 — Implement the reviewed refactor audit

## Read first

Read `AGENTS.md`, `PLAN.md`, ADR 0068, and the applicable playbooks in
`docs/agents/`. The reviewed audit is retained at
`/Users/josenunez/Documents/Photo Editor Refactor Audit 2026-09-07`;
`WORK_PACKETS.md` and `POST_LANDING_REVIEW.md` take precedence over earlier
agent reports. This record tracks implementation rather than reopening that audit.

## Baseline and purpose

The implementation begins from fetched `origin/main` at
`a9aa3359099163214a0d83586c2398622c53d1f0`. The previous planning checkout at
`3e291cfec22fbade743ac64ef8afd61fd05b942c` remains untouched. The audit's last
live source check was `479390be`; the intervening landing commit changes only
documentation. Thirty-one of 32 primary source anchors still match the frozen
audit. The recorded boot budget is 523.70/524.00 kB, so extra eager code must
earn and fit its measured cost.

The purpose is to replace duplicated semantic boundaries and repair the
reproduced correctness failures. File size is not an acceptance metric.

## Ownership and integration

One writer owns each isolated `codex/refactor-20260908-*` worktree. Root owns
the integration branch, this spec, PLAN and CHANGELOG. Commits merge serially;
overlapping Canvas/runtime, history and persistence changes are reconciled by
the integration owner with the affected previous tests rerun. Separate source
worktrees have cloned dependencies, never shared writable Vite caches.

| Lane | Owned boundary | Governing packets |
|---|---|---|
| adapter | Explicit live automation adapter and separate Library capture port | A158, A181 |
| sliders | Shared effect gesture lifecycle; separate Levels repair | A159, A182 |
| receipts | Era-aware decoder, corpus and consumer eligibility adapters | A160, A183, A196 |
| idb | Automation, recovery and one-store Library transaction lifecycle | A163, A185 |
| publication | Withdrawn review state/latches and in-flight publication identity | A152 |
| mask | Paint history format compatibility; then retained command parts | A187, A170 |
| scanner | One-hop/literal source-reader inventory | A164 |
| witness | Canonical exact witness reuse and scanner provenance | A162 |
| studio | Transient teardown proof and Studio-only poisoned generation | A161, A184 |
| geometry | Checked initial resource mutation and rollback | A167, A126, A179 |
| sync | Account/consent sidecar, local owner fences and server compatibility design | A151, A174 |
| modal | Stable modal ownership across loading/ready/failure | A157, A186 |
| buildpins | Ordered pin lookup with independent collision oracle | A169 |
| vector | Projected hit geometry with existing gesture integration | A153 |
| demonstration | Origin-preserving failures and native-session recovery latch | A168 |
| selection | Early exact-byte refusal; separate retained-buffer billing | A189 |
| frame | Terminal displayed-frame invalidation and post-render health check | A180 |
| planner | Remove redundant request wrapper, preserve host currentness | A140 |

## Waves and constraints

1. Implement independent bounded lanes and their focused regressions. Resolve
   geometry and sync contracts in parallel before their source changes.
2. Integrate mechanical and compatibility changes, then their distinct repairs.
   Mask compatibility must pass its renderer gate before tile-command extraction.
   Library lifecycle changes precede sync; exact witness changes precede Studio
   integration. Canvas and store changes each receive a serial integration review.
3. Run independent adversarial reviews, fix findings, and qualify real browser,
   GPU, multi-tab persistence and build boundaries. Full suites run against a
   fixed checkout with no concurrent edits.
4. Record the final commits, test outcomes and any external qualification limits.

Preserve dynamic optional capabilities and invocation-time receiver/callback
forwarding; historical receipts; no-await exact publication fences; resource
ownership and history atomicity; portal-confirmation input; distinct 800 px
chrome and 640 px sheet thresholds; late Jobs cancellation; submitted clause
identity and refusal semantics; source-text and artifact pins. No budget raises,
wire expansion, provider calls, uploaded editor data, or deployment are implied.

Engineering choices may narrow unsafe operations with an explicit existing
refusal. They may not infer upload consent, replace byte evidence with pointer
equality, or describe failed rollback as a clean failure. Download does not grant
future upload consent; old unbound backup metadata remains local until explicitly
enabled for the current account. Any server migration must deny legacy writes to
both tables and Storage before mixed-client safety can be claimed.

Styled-text splice behavior and broad whole-document routing remain the audit's
deferred feature designs. They are not hidden prerequisites for the bounded
repairs. No new large-selection Clear capability is introduced.

## Acceptance

Each lane retains exact command/output evidence under the implementation
program's `evidence/` directory and reports its commits, files, negative controls,
pending gates and changelog text. Characterization and fake-port tests do not
substitute for real resource qualification.

Shared acceptance is `npm run verify`, the complete serial Vitest corpus (or a
qualified full-coverage equivalent), the affected browser cohorts and real GPU
regressions, and three-mode artifact/budget/privacy checks where pin or residency
changes require them. Hosted source changes additionally run
`npm run hosted:functions:verify` and the local database tests when a local stack
is available. Missing external prerequisites are reported explicitly. Provider
and deployment evidence remain separate from local verification.

The final status is recorded here and in PLAN only after integration review and
the required gates; a passing lane unit suite alone does not close RF1.

## Status

Implementation in progress. No final gate result is asserted yet.
