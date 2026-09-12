# RF1 — Implement the reviewed refactor audit

> **Status clarification (2026-09-12):** The owner reported both outstanding RF1 manual checks passed on 2026-09-10: Archive-result Cancel attribution and Chrome + VoiceOver at 200%. This is owner-session evidence, not a new automated receipt or deployment qualification.
> See [the archived outcome](../docs/plan/15-september-08-10-quality-and-performance.md).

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
identity and refusal semantics; source-text and artifact pins. No unreviewed wire expansion, provider calls,
uploaded editor data, or deployment are implied.

On 2026-09-08 the owner explicitly authorized a size-limit increase. BOOT changes
from 524 to 528 kB after the integrated Node 24.20 artifact at `bf2a3067` measured
524.73 kB with 12 preloads. The threshold adds no shipped bytes and leaves 3.27 kB
of measured headroom; the practical tradeoff is allowing future startup growth.
The Library extractions already recovered 4.38 kB against their matched control.
The same authorization adds Agentic-specific optional aggregates of 668 kB for
Agent code and 357 kB for other optional code. The unchanged A169 Agentic baseline
was already 661.55/353.56 kB against the common 642/351 kB limits; RF1 snapshot
`085f72fb` measured 663.79/354.24 kB, increases of 2.24/0.68 kB. The new limits
leave 4.21/2.76 kB of headroom. Standalone and hosted retain 642/351 kB. Limits
are selected from the strict emitted-artifact classifier, not environment flags.
Entry, install, WASM, residency, privacy and runtime checks remain unchanged.
This authorization supersedes the earlier no-budget-raise constraint.

Engineering choices may narrow unsafe operations with an explicit existing
refusal. They may not infer upload consent, replace byte evidence with pointer
equality, or describe failed rollback as a clean failure. Download does not grant
future upload consent; old unbound backup metadata remains local until explicitly
enabled for the current account. Any server migration must deny legacy writes to
both tables and Storage before mixed-client safety can be claimed.

The reviewed Cloud-backup implementation includes the versioned V2 RPC protocol,
its local capability barrier and server-side write fences. That bounded protocol
is qualified with local PostgreSQL and intercepted browser transports; applying
it to a remote hosted service remains a separate deployment action.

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

All governing bounded implementation packets are integrated. The final scope
review found no omitted packet; broad planner and styled-text feature designs
remain the audit's explicit deferrals. All accepted bounded implementation and
automated qualification gates are complete.

The implementation was published to `main` at
`fb400a86b810352b5b83571d984cd790fa0e21f1`. The publication receipt records
202 commits from `a9aa3359099163214a0d83586c2398622c53d1f0`, exit 0 from the
push, and matching remote and local `main` heads. This record does not assert a
deployment, live provider, or live hosted-service qualification.

The complete serial Vitest corpus passed at clean `3f3ad147`: 1,312 files and
16,653 tests passed, with one file and 33 tests skipped. This is predecessor
evidence. Hosted browser fixtures passed across `4539b342` (four sync cases)
and `1252a291` (Erase Local Data). The integrated SQL migration, test and hosted
function trees match qualified `b236b616`: 15 staged, 106 hosted and 73
project-sync pgTAP checks, plus source concurrency checks.

The geometry source repair `c84a1c27` is integrated as `dd890192`. Its unchanged
built canary passed at clean `8499664a`: offline first use, exact mutation and
History publication, post-edit review without false alerts, durable checkpoint,
real WebGL context loss/restoration, exact pixels and two Undo/Redo cycles.
The ineffective successor-frame waiter was removed; the repair preserves only
the exact pending post-commit capture through its document-identity effect.

The c0 final source-bound gate passed `npm run verify` and all three production
build, privacy, artifact, budget, residency, and mode-map checks. The final
source-equivalence receipt confirms that `fb400a86` changes only an Agent
Playwright assertion file; the scoped production, configuration, and Library
canary source trees remain equal to `c0d0ab2`. Standalone and hosted retain
their numerical limits, and Agentic is covered by the owner-authorized 668/357
kB policy. The rejected Terser experiment is absent from the integrated source.

At clean `fb400a86`, the sanitized Node 24 complete serial Vitest corpus passed:
1,320 files passed, one skipped; 16,692 tests passed, 33 skipped; zero errors.
The five-case built Agent canary passed at `fb400a86`. The one-case Library
offline canary passed at `c0d0ab2`; the final source-equivalence receipt carries
that qualification forward without claiming byte-identical rebuilt bundles.

Two separate qualifications remain open. Archive-result Cancel failed to
dismiss in an earlier trace; whether that failure predates RF1 requires
separate current/baseline runtime attribution. The A157/A186 Chrome plus
VoiceOver check at actual 200% zoom also remains unverified, because automated
focus, portal, Escape, and modal-identity assertions do not establish
spoken-announcement timing. Earlier
localhost `EPERM` and failed-corpus receipts are historical facts, superseded
for automated RF1 qualification by the successful final receipts. No waiver is
inferred for either qualification.
