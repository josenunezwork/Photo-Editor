# Build Plan & Milestones

This is the live plan: what is open, and the rounds since 2026-08-31. Everything older is archived
verbatim under [`docs/plan/`](docs/plan/) — the index is below. Read this file top to bottom; it is
short on purpose.

## Working agreement (current)

**Claude plans and verifies, Codex implements** — in force since 2026-08-21 and recorded in
[`CLAUDE.md`](CLAUDE.md), which is the authoritative statement. The history, so nobody has to
reconstruct it from old entries:

| Period | Implementer | Where it is recorded |
|---|---|---|
| M0 – M7 (to mid-July 2026) | Codex, one milestone per handoff; Claude reviewed | archive `01` |
| Improvement phase, PT/UXP, IMP1–IMP47 (2026-07-16 → 2026-08-13) | Claude directly | archives `02`–`07` |
| 2026-08-11 agreement | Claude directly, restated | archive `07` (IMP29/IMP30) |
| 2026-08-21 → now | Codex implements; Claude writes the spec and owns verification | `CLAUDE.md` |

The owner changes implementer by preference. Follow the most recent instruction in the session; if
there is none, follow `CLAUDE.md`. Every milestone still gets a spec in `.codex/` first
(index: [`.codex/README.md`](.codex/README.md)), and milestones run serially.

## Status legend and file rules

⬜ todo · 🔵 in progress · ✅ done · ⚠️ needs rework · ⚪ closed here (the landed part is done; any
remainder is tracked elsewhere or was superseded — the entry's *Status note* says which).

- **Newest at the bottom.** Append new rounds to the end of "Recent rounds"; never prepend.
- **One entry per round**, dated in the heading, with the gate evidence in the body.
- **When "Recent rounds" grows past roughly 1,000 lines**, move the oldest closed entries into a new
  numbered archive file under `docs/plan/` and add a row to the index below.
- Older documents and specs cite sections as `PLAN.md § <name>`; those sections now live in the
  archive files below, under the same headings, so search `docs/plan/` for the heading text.
- A stale marker is a defect. When a later entry closes an earlier one, go back and change the marker,
  adding a one-line dated *Status note* under the heading.
- Live entries cite symbols or section-map numbers (`── N.`), never `file:line`. Line numbers belong
  only in dated archives and ADRs.

## Archive index

| File | Sections | What it holds |
|---|---|---|
| [Foundation milestones M0–M7](docs/plan/01-foundation-m0-m7.md) | 10 | The original build: scaffold, WebGL2 engine, layers and masks, the GEGL-style adjustment graph, paint and selection tools, import/export and history, then the correctness, polish and robustness passes that closed the project as first specified. |
| [Improvement phase I1–I30 and the hardening pass](docs/plan/02-improvement-i1-i30.md) | 34 | New filters, creative color ops, presets, layer styles, text layers, transforms, export options, and the audits between them. Ends with the resume-grade hardening pass. |
| [Improvement items I31–I199](docs/plan/03-improvement-i31-i199.md) | 169 | Clipboard and edit workflow, clone stamp, dialogs, tool-options honesty, and the long run of small editor improvements. |
| [Improvement items I200–I399](docs/plan/04-improvement-i200-i399.md) | 200 | Panels, canvas, color, history and workspace refinements, one item per entry. |
| [Improvement items I400–I489 and R6 (ship it)](docs/plan/05-improvement-i400-i489-and-r6.md) | 91 | The last of the numbered improvement items, then R6: PWA, deploy, presentation and a fresh audit. |
| [Pro tooling (PT) and UX polish (UXP)](docs/plan/06-pro-tooling-pt-and-uxp.md) | 67 | Scopes, liquify, pixel ops and the other resume-grade signature features, plus the three UXP sweeps. |
| [IMP rounds 1–47, the Project Hub, and Agent Run](docs/plan/07-imp-rounds-1-47-and-agent-run.md) | 43 | Breadth rounds, the PM-first shell, deployment, and the Agent Run harness from its first legible run through the Outcome Editor and Sighted Agent programs. Opens with the Procedure M automation milestone, which sat near the top of the old file. |
| [Creative Studio and the Designer Team](docs/plan/08-creative-studio-and-designer-team.md) | 3 | The zero-authority design surface and the DT0–DT8 program that turned it into a measured design team. |
| [IMP rounds 48–61 and Frontier-agency M1](docs/plan/09-imp-rounds-48-61-and-frontier-agency.md) | 14 | Photoshop-parity rounds (Blend If, PSD effects, Channels, Smart Objects), the enforcement and quality-debt rounds, BYO-key providers, and the agentic-weakness and carry-forward rounds. |
| [Agent-experience (AX) program](docs/plan/10-agent-experience-ax.md) | 14 | Thirty-three lanes, 2026-08-27 to 2026-08-30: the runway, the run loop, briefing and restore, repair and provenance, the budget decision, and the AX13 recovery. |
| [The UX and agent improvement sweep (2026-08-24)](docs/plan/11-ux-agent-sweep-menu.md) | 1 | The dated survey menu: 33 lanes, 75 agents, 129 proposals, 128 survivors, and the later IMP62 re-screen that now governs reuse. |

## Open work

The entries below are the only ones not marked done. Everything else in this file and the archive
is closed.

- 🔵 **RF1 — reviewed refactor implementation (2026-09-08)** — All accepted bounded implementation and automated qualification gates are complete and published to `main` at `fb400a86`. The publication receipt records 202 commits from `a9aa3359`, a successful push, and matching remote and local `main` heads. Two separate qualifications remain open: Archive-result Cancel current/baseline attribution and Chrome + VoiceOver at 200%. No deployment is asserted. [Program](.codex/rf1-audit-implementation.md).

- ✅ **RF2 — geometry, styled text and custom Library transactions (2026-09-09)** — Whole-document geometry, styled-text splicing/native input, custom Library transactions and the small selector cleanup are implemented and qualified locally. The complete serial corpus passed 16,824 tests; all 12 combined Chromium journeys, `npm run verify` and three-mode artifact/privacy/budget checks passed. Native OS IME remains manually unqualified. The owner authorized direct main publication after qualification. [Program](.codex/rf2-followup-geometry-text-library.md).

- ✅ **Creative Partner — CP00–CP19 (2026-09-07)** — Delivered on `main` at `479390be` after five Claude-orchestrated waves (48 Opus lanes, one landing gate per wave): Ask is the persistent editing conversation with the three involvement modes, reversible local drafts, partial drafts, up to three reviewed areas and a protected area, taste comparisons, Follow This Edit, the model sharing review with its allowance, Review a Series, Context and Forget, Stop/Continue, carried clauses with Withdraw, the 12/24 MP streamed tier, and the Advanced Details handoff; native History, publication boundaries, offline behaviour and recovery semantics preserved; every public journey proven through displayed UI on the dev server and the built artifacts. Final gate: verify green; bundle green (Agent 638.21/642); full corpus 16,365 / 0 / 33 skipped; cp-* 41/41; legacy 184/185 (R121, attributed below); default 113 + 4 + 7; shipped 20/20; agentic 23/23. *Status note 2026-09-07:* deferred by necessity — live-model and human quality rows (need owner credentials and raters) and legacy creative-surface retirement (a separate program once a replacement row is ready); backlog R114–R118 recorded in the ledger. [Ledger](.codex/cp-execution-ledger.md), [handoff](.codex/cp-claude-handoff.md).
- ✅ **Creative Continuity — CC0–CC9 (2026-09-06)** — All six waves are implemented and verified locally: continuous correction/Keep/Undo, Light Balance, retained directions, reviewed visual planning, explicit local examples/preferences and adaptive series. Full gate and artifact checks pass; measured latency and supported-source limits remain explicit. [Program and execution order](.codex/north-star-creative-continuity.md).
- ✅ **TSP4 — Minutes off complete verification (2026-09-06)** — The owner requires whole-command gains measured in minutes. GPU rendering now saves 248.51 s (27.02%) across the complete default and Agent browser commands with all 266 expected outcomes. GPU/workflow and serial-worker improvements are published. The qualified two-worker ordinary mode is accepted; browser scheduling experiments are preserved separately at the owner-requested stopping point. [Spec](.codex/tsp4-minute-scale-test-runtime.md).

- ⬜ **Agent selection-mask resources (2026-09-06)** — TSP2 baseline diagnostics found selection-mask metadata without selection-derived pixel resources; repair remains separate from test optimization. [Evidence](.codex/tsp2-test-system-big-reductions.md#separate-product-follow-up).
- 🔵 **The last three open items (2026-09-01)** — LIVE1 and the QR2 pilot landed with IMP62 wave 1;
  IMP62 waves 1, 2, 4a, 4b and B1 have landed. See the entry under "Recent rounds" for what is
  left to confirm.
- ⬜ **The UX and agent improvement sweep (2026-08-24)** — a menu, not a schedule. The original
  [sweep is archived](docs/plan/11-ux-agent-sweep-menu.md); draw from the
  [IMP62 re-screen](.codex/imp62-improvement-round.md) (60 still open, 4 verdicts overturned).

---

# Recent rounds (since 2026-08-31, oldest first)

## IMP31R — re-landed manual, current atlas, and dated Gemini evidence (2026-08-31)  ✅

The original IMP31 documentation/evidence lane was lost from main. IMP31R reconstructed its durable
parts without merging the stale source branch: historical artifacts were read only with explicit
`git show codex/live-gemini-manual:<path>`. The first round then claimed that every manual claim had
been rechecked against the current AX-expanded product. A separate adversarial audit disproved that
claim with 39 confirmed defects, including a blocker where correct whole-layer selection semantics
from main had been replaced with the opposite behavior. Its per-chapter kept/corrected/dropped table
and closure attestation are therefore historical failed-review records, not manual-truth evidence.

IMP31R-b performed the missing source pass with parallel read-only audits over all manual chapters,
then repaired all 39 findings and the cross-file contradictions those audits exposed. The repair
restores whole-layer photo-action semantics, current accessibility and Agent Run consent/reference
surfaces, the three build/privacy modes, 24-record recovery, Standing Project Brief and Jobs controls,
complete Select/text/color/shortcut enumerations, current save destinations, and the 474 × 152 export
caption. It also shortens the root Agent Run overview to stable current boundaries instead of
retaining obsolete provider budgets.

The 2026-08-12 live-Gemini manifests, capture records, and JPEGs remain byte-for-byte **dated
historical evidence**. IMP31R-b adds explicit historical-scope warnings to the two narrative wrappers
and repins their digests. `docs:check` validates the retained tree, pinned artifacts, capture records,
and frame hashes; the seven evaluator-source digests remain recorded attestations and are not
reconstructed with `git show`. The current atlas was freshly captured transactionally in the first
round; IMP31R-b strengthens the state assertions and re-runs that transaction rather than treating
`docs:check` as freshness proof.

The owned offline live-evaluation boundary is materially harder: a mode-0600 unlinked one-use
descriptor primitive and an atomic, strict-child, symlink-resistant evidence publisher now have 21
focused tests. Mutation checks proved the one-use, outside-root, repository-root, and symlink-root
tests each go red when their guard is removed. Adversarial review found and fixed the repository-root
equality gap, then reported no remaining correctness or security finding in the owned files.

**One acceptance item remains blocked by the spec's absolute ownership boundary.** The config,
live scenario, and wrapper test needed to replace the ambient admission marker and publish evidence
from the billed browser path are out of scope. The lane did not install a decorative unused
descriptor or make a provider call; both live playbooks say not to run that path until those files are
explicitly admitted. Full details are in DEVIATION 1.

First-round reported gate sweep (useful regression evidence, but not proof of the failed manual
truth pass): lint **0 errors / 33 warnings** · typecheck · production build · focused live hardening
**21/21** · Vitest **969 files / 12,402 passed / 1 skipped** · docs check **104 Markdown / 12 current
atlas / 12 dated evidence frames** · fresh atlas **1 passed (59.0 s)** · shipped Agent Run browser
artifact **7/7** · standalone privacy inspection clean · bundle entry `298.15`/340, boot
`522.67`/524, install-precache `1120.14`/1122, Agent on-demand `331.42`/355, non-Agent on-demand
`214.87`/220. A fixed-build-identity comparison against pre-lane `80e136f3` produced **176/176
byte-identical dist files** and byte-identical bundle-gate output. No `src/**` file changed and no
live provider command ran.

Post-repair gate sweep (the evidence for IMP31R-b): lint **0 errors / 33 pre-existing warnings** ·
typecheck · production build over **2,632 modules** · serial Vitest **969 passed / 1 skipped files,
12,402 passed / 1 skipped tests** · repair-focused Vitest **105/105** · live admission **21/21** ·
shipped artifact **7/7** · evidence publication **15/15** · docs check **104 Markdown / 12 current
atlas / 12 dated evidence frames** · final strengthened atlas **1 passed (58.3 s)** ·
`git diff --check` clean. The repair contains no `src/**` change and made no provider call.

One deliberately unclaimed documentation boundary remains: the explicit ownership grant allowed
only two dimension fixes in `docs/USER_GUIDE.md`. A verifier found older three-section Project Hub,
eight-document, Agent Run budget, and static/hosted-availability prose there; IMP31R-b records those
as out of scope instead of widening the checkout. The out-of-scope billed browser-entry integration
also remains blocked under DEVIATION 1.

**Orchestrator closeout (2026-08-31).** Round 1's manual pass failed an independent audit — 39
confirmed defects (1 blocker, 16 major, 22 minor), including deleting main's correct
selection-semantics text and self-contradicting `filters.md`. Round 2 (the repair) closed 38/39
but introduced 19 new confirmed defects (a fabricated Gradient Map description, the 60-vs-61 /
3D-LUT omission, three wrongly-deleted known-gaps entries). Round 3 split per file: three Codex
lanes (filters+adjustments · agent-run · accessibility) with findings inlined, plus direct
orchestrator fixes for the twice-failed items (justify enumeration, the ledger's phantom
390 × 420 viewport — corrected with a dated ledger note and digest re-pin) and a user-guide
refresh lane. Every round-3 lane passed a fresh adversarial audit (filters/agent-run: zero
findings; accessibility/user-guide: one minor each, fixed on top). Verbatim coverage: all 61
`opSearch` descriptions present exactly; 23 whole-layer actions stated once, consistently.
Capture note: one re-run of `docs:screenshots` reproduced 11/12 images byte-identically;
`project-detail.jpg` drifted (capture nondeterminism, committed bytes kept). The pre-existing
suite flake (1 red in one of five full runs today, identity not captured) predates this work
and remains open for a verifier pass.

Gate sweep at merge: lint 0 errors / 33 warnings · typecheck · build (bundle unchanged) ·
Vitest 12,402 passed / 1 skipped · docs:check (104 MD, 12 atlas, 12 evidence) ·
docs:screenshots 1/1.

## IMP31RC — the billed live-eval path is admission-gated (2026-08-31)  ✅

Closes the gap IMP31R's ownership boundary left open: `GIMPSHOP_AGENT_LIVE_BROWSER_EVAL=1` in the
ambient environment is no longer what stands between a stray export and a provider-billed browser
run. The wrapper (`scripts/agent-run-live-browser-eval.ts`) is now the only creator of a one-use,
title-bound, mode-0600, **unlinked** admission passed as fd 3; `playwright.agent-live.config.ts`
consumes it exactly once before workers collect and fails closed to zero tests (naming the wrapper
on stderr); the spec gates on config metadata, never env. The legacy variable survives only as the
wrapper's **child-scoped** bridge to the companion fuse (an owner-authorized spec amendment —
without it a billed run would have completed the provider call and then failed to emit the
dispatch-count evidence headers) and is proven by test never to touch the operator's environment.

**Orchestrator mutation audit, all red as required:** `unlink`+`rm` pair removed → the new ENOENT
property test fails (the one gap round 1 left open); config consume → `null` → 5 tests fail; spec
metadata gate neutralised → 1 test fails; companion fuse always-armed → 65 tests fail. Round-1
guard families (perms, expiry, exact-keys, containment, 3-guard symlink layer) re-verified after
the module's +19/−7 change. Bare `playwright test --config=playwright.agent-live.config.ts`
resolves to **No tests found**.

Gate sweep: lint 0/33 · typecheck · build (bundle untouched — scripts/tests lane) · docs:check ·
focused 155/155 · full Vitest **12,410 passed / 1 skipped** (+8 new guard tests). The merged
evidence ledger carries both the overclaim rewording and the dated 390 × 420 correction, re-pinned
once from the merged bytes. Deliberately unclaimed: no live provider call was made — first billed
validation is an owner-attended run per `docs/agents/agent-run-live-gemini-evaluation.md`.

## Suite-flake diagnosis — the prototype-poison / IPC collision (2026-08-31)  ✅

The intermittent full-suite red (~1-in-5 runs; noted open in the IMP31R closeout) is **pinned**:
19 test files install throwing `Object.prototype.toJSON` / counting `then` tripwires held open
across `await`s; vitest's forks-pool IPC flush (`JSON.stringify` consults inherited `toJSON`)
landing inside a poisoned window throws from node's child-process serialization — a suite-level
unhandled error with zero failing files, and the dropped batch silently loses up to ~15 test
results. Captured red: `approvedMaskAuthority.test.ts` (install at :38-40); reproduced at clean
`935bccee` run 3/3 while 5/5 green solo; deterministic standalone repro preserved. Corollary
worth remembering: **a red of this class under-reports — "969 files passed" on a red run is not
proof every test reported a verdict.** Fix lane specced at `.codex/flake1-prototype-poison-ipc.md`
(shared recording-passthrough helper in `src/test/`, product-frame-filtered assertions, tripwire
intent preserved across all 19 files).

**FLAKE1 closeout.** `src/test/prototypePoison.ts` now installs an identity-returning recording
`toJSON` hook and an undefined-returning recording `then` getter, filters complete stacks to the
owned product roots, restores exact descriptors in `finally`, and rolls back atomically if the
second hook cannot install. Its two unit tests prove test/node-internal exclusion, synthetic product
detection for both hooks, unchanged JSON/await behavior, restoration, and rollback. The 19 granted
async-window files now assert zero product-frame calls while retaining every guarded path, test
case, result-shape check, and the three original authority-receiver predicates.

Verification: all 19 migrated files green as separate solo runs (**293 tests**) plus helper **2/2**;
lint **0 errors / 33 pre-existing warnings**; typecheck; production build over **2,632 modules**;
`git diff --check`; five strictly serial normal full-suite runs, each **970 passed / 1 skipped files,
12,412 passed / 1 skipped tests** (52.56s · 51.68s · 49.91s · 51.47s · 53.28s); and the required
`--no-file-parallelism` hygiene run at the same counts (327.10s). Five greens meet the acceptance bar
but are not proof against every probabilistic recurrence. No product source or Vitest config changed.

**Known ownership-limited remainder:** independent review found a twentieth alias-based async
`Object.prototype.then` hook in `regionSuggestionRequestReceipt.test.ts` that the 19-file inventory
missed. It retains the never-settling-then hazard. The handoff made the 19-file ownership absolute,
so FLAKE1 records rather than silently edits that file; it needs an explicit follow-up grant. Exact
inventory, receiver-filter rationale, and evidence are in `.codex/flake1-prototype-poison-ipc.md`.

## Live-Gemini billed validation — the admission-gated path works (2026-08-31)  ✅

Owner-authorized. One flip-horizontal scenario through the IMP31RC strict wrapper: **1 passed,
9.8 s** — fd-3 admission consumed once, companion source chosen through the real Run source
disclosure, 20/4 segment consent, ≤2 upstream `gemini-3.6-flash` dispatches in one companion
POST (header-asserted), one checked reversible revision, receipt validated and scored. It took
five attempts: two free failures (dead pre-IMP30 Automation-panel entry; consent sentence
templated wrong — the green suite's `AGENT_RUN_DEFAULT_BUDGET_V1` template is the fix), one
billed attempt that completed its provider turn but failed at the receipt step (IMP30 portals
the receipt into the Run ledger drawer), then the pass. All repairs were to the 19-day-stale
billed spec — zero product changes; every UI string the spec depends on now comes from source
constants or mirrors the daily-green suite's patterns, so the next drift shows up in the free
suites first. Ledger carries the dated entry; the playbook status is flipped with the
one-scenario scope caveat. Estimated spend: ≤4 flash dispatches on a 64 × 48 fixture.

## Live-Gemini billed validation, second pass — opacity ✅, Gaussian Blur blocked on a real boundary (2026-08-31)  ✅

Opacity scenario: **1 passed, 10.0 s**, first try, full chain. Gaussian Blur: **deterministic
failure ×2** — the current agent issues a second companion turn POST for the effect-add flow and
the evaluation's designed one-POST evidence fuse aborts it; the 2026-08-12 evidence predates this
behavior. Recorded as a bounded negative result in the ledger with the open decision: admit an
asserted-observation second POST (weakens the one-POST evidence claim) or leave blur unvalidated
live. Not a product defect; no product or fuse change made. Total second-pass spend ≤6 flash
dispatches.

> **Superseded 2026-09-01 (LIVE1).** The fuse diagnosis above is wrong and is retained only as the
> record of what was believed. The scenario asserted an effect-parameter capability the product
> **deliberately removed on 2026-08-17** (`45a82526`) — `manage_effect` is lifecycle-only — so the
> goal was not expressible in one declared call and widening the fuse would not have fixed it (a
> param-free add yields the registry default, not 2). Repaired by rewriting the goal to a single
> turn; the fuse, the companion admission, and the ≤2-dispatch ceiling were never touched. See
> `.codex/live1-blur-scenario-repair.md`.

## Branch estate retired — 195 refs to 1, zero loss (2026-08-31)  ✅

Per the capability ledger's recipe, on the owner's instruction: 157 fully-main-reachable refs
deleted; 38 unique tips archive-tagged (`archive/<branch>`) then deleted; the last three lane
worktrees removed. `git fsck` clean; every commit ever referenced remains reachable. The
capability record for what each branch held lives in `.codex/branch-capability-ledger.md`.

## The big-file question settled — ADR 0068, deliberate largeness (2026-09-01)  ✅

Owner asked whether the seven largest files work better big. Seven independent deep-reads plus
an adversarial verifier per verdict, plus a full mining of the five prior decomposition rounds
(pre-IMP17 → IMP54 → IMP58 → IMP59 → IMP61D/AX0/AX2). **All seven verdicts survived
verification; none came back "should shrink wholesale."** Three are better big outright
(`editorStore.ts`, `CanvasView.tsx`, `AiTreatmentWorkspace.tsx`); four are mixed with named
load-bearing cores and named, priced accretion margins (`AgentRunWorkspace.tsx`,
`useCanvasInteraction.ts`, `MenuBar.tsx`, `PropertiesPanel.tsx`). The binding forces are
mechanisms, not taste: shared-closure authority minting, ordering-as-semantics transactions,
the empirically-counted source-text scanner sets (2 named → 4 assumed → 8 real, IMP60B), and
the single-closure command catalog. Decision, per-file region maps, margins, and the five
binding rules for any future extraction: `docs/adr/0068-deliberate-largeness.md`, cross-linked
from ARCHITECTURE.md §UI Layout. Improvement sweeps must stop ranking these files by size.

## QR1 wave 1 — greppability, lint backlog, session-machine dedup (2026-09-01)  ✅

Three Codex lanes, concurrent in disjoint worktrees, all mutation-audited before merge.

**QR1b (greppability)** — every JSX-broken consent/authority sentence now lives as one constant in
`runWorkspace/copy.ts` and is interpolated; tests import the constants instead of quoting them.
`git grep "I approve Interactive S sending this exact preview…"` now returns exactly one source
hit where it previously returned **zero** — that grep-blindness burned a billed provider call on
2026-08-31 and cost four wrong turns in one audit. Copy scanners rewritten first with
two-direction mutation proof; PropertiesPanel's twice-instantiated Add-popover collapsed to one.
Convention landed in AGENTS.md.

**QR1a (lint backlog)** — 28 of 33 warnings retired with per-warning triage: 16 class-(a)
identity-stable additions, 11 class-(b) behavior-bearing (each with a mutation-proven pin, all 11
red on mutation, green on restore), 1 class-(c) removal. Eight of AgentRunWorkspace's nine proved
to be stable `useCallback([])` identities after the authority-spine audit; its pending-goal
mailbox stayed class (b). **The chmod-000 reader discovery found exactly 8 source-reader suites —
independently confirming ADR 0068 §1.3's count.** Hook-call sequence identical, 268/268. The
remaining 5 warnings live in files no lane owned (an orchestrator scoping miss, honestly
reported): handed to QR1a-b.

**QR1d (session machines)** — convolve/smudge/clone/liquify folded into one parameterised factory
**in place**; all four intra-file scanners untouched and green. Machine surface 554 → 494 lines
while the file grew 238 (explicit contracts) — recorded as fact, not as the win. The win is *a fix
lands once instead of four times*, and the fold immediately proved it: adversarial review found
the shared finish callbacks retained the whole ports object and session for each undo entry's
lifetime, fixed by narrowing the closure to `restoreTarget`/`target`/`finalId`/`backupId`.

Gate sweep: lint 0 errors / 5 warnings (down from 33) · typecheck · build · docs:check ·
Vitest **12,458 passed / 1 skipped** (+46 new pins). Orchestrator mutation audit: qr1a's dep pins
red in both directions, qr1b's copy scanner red on a reintroduced bare-recipient violation, qr1d's
narrowed-closure pin red on re-capturing `ports`.

## QR1 wave 2 — lint zero reached, MenuBar margins retired (2026-09-01)  ✅

**QR1a-b (the five orphan warnings)** — the warnings QR1a could not reach, each a genuine trap
rather than a mechanical fix: a lazy **remint token** ESLint called "unnecessary" (deleting it
breaks bounded retry after a failed chunk fetch), two **deliberately narrowed** dependency arrays
(widening them would reset user-edited variables), a ref-cleanup false positive on a never-
reassigned ref, and one real missing dependency. All five closed with pins first. Orchestrator
mutation audit: the naive "fix" for the remint token (drop it, empty the array) and the naive
widening of the recipe dependency each turn a pin red. **`npm run lint` is now 0 errors / 0
warnings** — binary gate restored, 134 → 33 → 0 across the program.

**QR1c (MenuBar margins)** — the five tail dialogs (About, Editor Handoff Fallback, Preferences,
Save Project As, Shortcuts) moved to the shared lazy dialog barrel, shortcut-help data moved off
the MenuBar source path, and Color Range converted to the zero-prop store-owned host precedent
(`SavedSelectionDialog`'s shape). ADR 0068 §4 followed: empirical reader discovery first, scanners
rewritten before the move, and **the menu-tree and command-catalog pin fixtures are byte-identical
and green** — which is the proof the product did not change. Independent review caught a
StrictMode effect-replay edge in the new Color Range host; fixed with a teardown before landing.

**Bundle moved the right way, verified independently by the orchestrator:** entry 298.14 → **296.11
kB**, boot 522.66 → **520.63 kB**, no budget reprice, shape guard clean.

Final gate sweep: **lint 0/0** · typecheck · build · docs:check · Vitest **12,470 passed / 1
skipped** (+58 pins over the round) · Agent Run e2e **91 passed** (the suite that drives the
consent checkboxes QR1b rewrote — the real proof that refactor was copy-neutral).

`AGENTS.md` and `CLAUDE.md` lint policy updated from "33-warning backlog" to the zero-warning
binary gate, with the classification method recorded so the next lane inherits it.

**QR1 is complete.** All four planned lanes plus the orphan-warning follow-up landed; nothing
deferred except the items ADR 0068 deliberately left for feature lanes in the neighborhood
(PropertiesPanel's sibling sections).

## The last three open items, planned on evidence (2026-09-01)  🔵

*Status note (2026-09-02): LIVE1 and the QR2 pilot landed with IMP62 wave 1; IMP62 waves 1, 2, 4a, 4b and B1 have landed. Whether anything of wave 3 beyond B1 remains is not recorded here — check `.codex/imp62-improvement-round.md` before scheduling more.*

A 30-agent investigation (every SHIPPED/SUPERSEDED call and every M/L still-open call adversarially
verified) turned three loose ends into three committed specs. The headline is that **one of the
three was framed wrongly all along**:

**`.codex/live1-blur-scenario-repair.md`** — the Gaussian Blur live failure was never an
evidence-boundary decision. The test asserts an effect-parameter capability the product
**deliberately removed on 2026-08-17** (`45a82526`): `manage_effect`'s declaration is lifecycle-only
and rejects any `params` key, so the goal is not expressible in one declared call and the run loop
posts a second continuation turn. **Widening the fuse would not have fixed it** — a param-free add
yields 1.5, not 2, so fuse work would have spent billed dispatches to reach a different red. Also
established: the fuse is a *spend* bound (one POST composed with the ≤2-dispatch companion cap gives
each ledger row a closed arithmetic ceiling), the one-mutation claim never rested on it, and
"widening the fuse" would really mean relaxing the companion's server-side containment. Decision:
rewrite the scenario to a single-turn goal, touch nothing else, correct the ledger's 2026-08-31
analysis.

**`.codex/imp62-improvement-round.md`** — the 2026-08-24 sweep re-screened against today's tree:
**60 still-open, 1 superseded, 4 verdicts overturned**. The overturns cut both ways and are the
lesson: `Track B #13` had shipped *before the sweep was written* under vocabulary it never grepped
for; `Track B #3` and `#10` and `Recipes #1` had shipped **partially**, which reads as done to a
screener and as lost work to a verifier. Organised into four waves; wave 3's `B1` is materially
**wider than the sweep measured** — `agentRunComparison` decodes stored rows with no `optional`
list while the store grew four optional keys, so Compare Runs fails on exactly the runs worth
comparing, and Insights and the delegation record break too.

**`.codex/qr2-properties-panel-sections.md`** — a pre-audited move path for the PropertiesPanel
margin, ordered VectorSection → LayerPositionSection → TextEditorSection, with the mandatory
ADR 0068 §4.2 empirical scanner step. **ADR 0068 §2 corrected in the same commit**: its
"boolean-and-callback pair" description was an undercount (1 / 4 / 5 props respectively, and
TextEditorSection carries two disclosure pairs).

## IMP62 wave 1 + LIVE1 + QR2 pilot — six lanes, one falsified hypothesis (2026-09-01)  ✅

Six Codex lanes, concurrent in disjoint worktrees, all mutation-audited before merge.
Gate sweep: **lint 0/0** · typecheck · build · docs:check · Vitest **12,488 passed / 1 skipped**.

**A1 — the destroy-data fix (the sweep's #1).** Dismissing the crash-recovery notice was calling
`discardRecoverySessions()`, destroying the checkpoints; it now clears only local UI state, so
dismissal no longer destroys. The autosave tooltip stopped telling users to *"clear site data"* —
which would have destroyed their uniquely-held projects — and now tells them to export first.
Mutation-audited: restoring the destructive dismissal turns the new pin red.

**A2 — the "intentionally absent" instruction.** Rather than deleting the false clause, the lane
rewrote the teaching to enumerate the **actual** wire shape (graph/document/layer/transform key
scopes, `effectParams` index-aligned with `effectTypes`, the optional-key compatibility nuance).
Its pin builds a real graph through `buildAgentDocumentGraphV1` and set-compares the teaching
against all four emitted key scopes, so the rest of the graph cannot drift silently either.

**B3 — BYO-key legibility (arm 3).** `forgetProviderKey`'s boolean is no longer discarded: a
storage failure can no longer make the UI claim a credential was forgotten while it is still
stored. **B4 — repair honesty.** Give-ups no longer render as "Repaired"; the state→wording map is
pinned so a new terminal state cannot silently inherit it.

**QR2 pilot — VectorSection extracted**, with an ADR 0068 §4.2 finding worth recording: the
mandatory chmod-000 probe found **eleven** source-text readers where grep found **one**. The ADR
warned grep undercounts by ~4×; here it undercounted by 11×. Seven were class-A recursive walkers
(no rewrite needed), the class-C LUT reader correctly stays parent-local. The advertised shared
primitives were also wrong — `VectorSection` uses `TextActionButton`, not the two named — so the
lane corrected the seam while keeping the no-duplication ruling.

**LIVE1 — repaired, then its own hypothesis falsified by the billed run.** The scenario rewrite
landed (the old `stdDev = 2` assertion was unrunnable since `45a82526`, so it could never have
passed). But one billed acceptance run — against a main *already carrying A2* — still failed at
`paused`: **the agent takes a second companion turn for an effect-add regardless**. Neither the
parameter nor the instruction was the cause. Blur is reclassified as genuine multi-turn behaviour
needing its own budgeted scenario id; the one-POST fuse on the three single-turn scenarios stays
untouched. Spend: one attempt, ≤2 dispatches. The orchestrator also fixed two out-of-ownership
blockers the lane flagged: the playbook still carried the retired admission title (its command
would have failed admission) and PLAN's superseded fuse diagnosis is now marked as such.

## IMP62 wave 2 — the half-pressure bug, the sidecar cross-cut, recipient truth (2026-09-01)  ✅

Three lanes, disjoint, all mutation-audited. Gate sweep: **lint 0/0** · typecheck · build ·
docs:check · Vitest **12,507 passed / 1 skipped** · Agent Run e2e **91 passed** · bundle clean
(entry 296.37 / boot 521.10, both inside budget).

**A3 — every mouse user has been painting at half strength.** Brush pressure was read as
`event.pressure || 1`, but the Pointer Events spec has a pressure-less device report **0.5** while
a button is held, and `0.5` is truthy — so the fallback never fired. The new `pointerPressure()`
helper returns a true 1.0 for the mouse/touch sentinel while **a pen's genuine 0.5 passes through
unchanged**, which is the half the naive fix would have broken. The lane found **10** call sites
where the orchestrator's brief named 6 — it verified rather than trusting the count.

**Sidecar cross-cut, both halves.** Human: the gesture refusal now covers layers carrying
text/vector content, reusing the Smart Object toast and keeping the refusal *at the gesture* (a
null target would refuse silently). Agent: the recipe-execution guard requires real pixel content,
and the document graph now carries `contentKind` so the agent can see what it is about to act on.
**A2's contract pin worked exactly as designed** — adding the wire field failed the build until the
system instruction taught it, which was the entire point of sequencing A2 first. An adversarial
review inside the lane also found and closed a fail-closed hole in the first guard shape.

**B2 — recipient truth.** The falsehood tier the verifier proved never shipped: status and stage
copy can no longer name a recipient the run is not bound to. Mutation: hardcoding `'Google Gemini'`
back in turns 4 tests red.

Mutation audits (orchestrator): restoring `|| 1` reddens the pressure pin; making the recipe guard
fail open reddens 2; un-teaching `contentKind` reddens the A2 graph pin; the recipient hardcode
reddens 4.

**Remaining in IMP62:** B1 (now unblocked — the sidecar agent half has landed, so `graphDigest` has
settled), then wave 4's opportunistic tail.

## IMP62 B1 — Compare Runs works again, and a fifth reader can no longer drift (2026-09-01)  ✅

The round's highest-value item, landed as the two commits its ordering required.

**The defect.** `exactData` is fail-closed on membership, and the four readers of a stored run row
had drifted apart: the store admitted `rewind`/`outcome`/`restorePoint`/`planBoard`, Insights and
the delegation record admitted two of those, and `agentRunComparison.decodeRun` admitted **none**.
Production writes `rewind` on every run and `restorePoint` on any AX21 run — so **Compare Runs
returned "not comparable" for exactly the runs worth comparing** (any run whose mutations are still
undoable), and Insights and the delegation record failed the same way. Three broken readers, one
root cause.

**The fix, and why it should not recur.** All four readers now consume one shared grammar
(`agentRunHistoryEntryNames.ts`). Crucially the constant is **derived from the entry type** by a
mapped conditional, so adding an optional property to `AgentRunHistoryEntryV1` is a **compile
error** naming the offending record — stronger than the runtime parity test the spec asked for.
Orchestrator-verified: adding a fifth optional key fails `tsc` with
`TS1360 … does not satisfy the expected type`, and narrowing either reader back to its old list
reddens the parity pin (2 cases each). The second commit wired `agentOutcomeRecordV1` into the real
append path, so the outcome badge documented in the manual is reachable at last —
landed **after** the read side, since writing `outcome` first would have widened the defect from
most rows to all rows.

Gate sweep: lint **0/0** · typecheck · build · docs:check · Vitest **12,514 passed / 1 skipped** ·
Agent Run e2e **91 passed** · bundle clean.

**IMP62 waves 1–3 are complete.** What remains is wave 4 — the opportunistic tail, explicitly not
scheduled: attach those to feature lanes already in the neighbourhood, keeping the sweep's two hard
constraints (the three export proposals must be one spec; ADR 0068 §4 governs the seven big files).

## IMP62 wave 4a — three surfaces that were quietly lying (2026-09-01)  ✅

Wave 4 was drafted as "opportunistic, attach to feature lanes." These three were promoted to a
scheduled wave because they are the same species as the rest of the round: **the app displaying
numbers that are not true.**

**Scopes no longer plot transparent pixels as opaque black.** `src/lib/shell/scopes.ts` (then `src/lib/scopes.ts`) read only offsets
0/1/2 in every accumulator, so a fully transparent composite pixel was counted as pure black — erase
a hole, open a transparent PNG, or nudge a layer off-frame and the waveform grew a **false black
floor at 0 IRE**, exactly the reading a colorist uses to set black point. Alpha is now coverage:
transparent contributes nothing, partial alpha contributes proportional density. Orchestrator
mutation, **both directions**: forcing weight to 1 (ignore alpha) reddens 3 tests; forcing it to 0
(the naive over-suppression that would also erase a legitimate opaque-black floor) reddens 9.

**Four Auto commands no longer fail silently.** `captureLayerHistogram` returns null for non-raster
layers, so with an adjustment layer active — the primary non-destructive tone workflow — the
Properties histogram was blank and Auto Levels / Color / Contrast / White Balance did nothing, with
no way to tell "not applicable" from "broken". The lane took the legible-refusal option: a typed
reason (`unavailable` | `empty`) rendered through the existing one-shot refusal channel, with the
copy in a module per the QR1b convention. Mutation: stripping the refusal to restore silence
reddens 5.

**The library tells the truth about storage.** Size figures built their id set from
`tileDocumentId` alone, ignoring `document.versions`, so a fully-versioned document's true residency
was up to **6×** what "Size here" reported — and what `automationProjectAnalytics` handed an agent;
it now uses the documented complete accounting. And `claimTileDeletion` had one caller inside crash
recovery, so deleting a project freed **zero bytes until reload** — a user deleting 2 GB to unblock
a save got nothing back, because the quota gate kept counting the deleted project. Deletions now
drain eagerly at project-delete while the integrity reconciliation keeps its own path. Mutation:
reverting to `tileDocumentId`-only accounting reddens 1.

**Bundle budget repriced 1122 → 1124 kB (owner decision).** The gate went red by 1.39 kB and did
exactly its job: no new precached chunk appeared, so there was nothing structural to evict, and the
1.53 kB bought the three fixes above. The constant and its pinned test both carry the measurement
and the rejected alternative — the pin exists so this can never be silent drift, and it worked.

Gate sweep: lint **0/0** · typecheck · build · docs:check · Vitest **12,536 passed / 1 skipped** ·
Agent Run e2e **91 passed** · bundle green at the new ceiling.

## IMP62 wave 4b — keyboard contracts, authority honesty, two wrong surfaces (2026-09-01)  ✅

Three lanes. Gate sweep: lint **0/0** · typecheck · build · docs:check · Vitest **12,564 passed /
1 skipped** · Agent Run e2e **91 passed**.

**Keyboard contracts the markup already promised.** Curves had **no keyboard route to create a
control point** — a keyboard-only or switch user could open it and never produce anything but the
identity line. The Layers panel is marked up as a `treegrid`, advertising Left/Right/Home/End to
assistive tech, and handled only Up/Down. The history timeline had zero `onKeyDown` and 121 bare
tab stops at the command cap, **each firing a full-canvas preview and a thumbnail capture on
focus** — an a11y defect and a performance one at once; it now has a roving tab stop and focus no
longer triggers the expensive path.

**The trust dial no longer promises authority the engine overrides.** `grep operationPolicy` in the
dial returned zero hits, so an operator could spend the two-click grant gesture and be told a
relaxation happened that the saved operation policy would never honour. Grants for such classes are
now refused at the gesture, ADR 0021's widened classes are disclosed, and the dead `'run-ended'`
expiry reason is retired. **Defect 3 (a durable record of how much review actually happened) was
NOT attempted**: the lane found it ripples through 10+ files including a generated bundle, recorded
the scope, and explicitly disclaimed completion rather than half-landing it. That is the correct
call and it remains open.

**Two surfaces stopped showing the wrong thing.** With Quick Mask on, the status bar said "Editing
pixels for <layer>" while strokes routed to the selection mask — and it is the only standing signal,
since marching ants are suppressed. And the inline text editor never hid the layer being edited, so
the committed raster stayed painted under the live draft; the restore path is pinned so an editor
abandoned by unmount cannot strand a layer invisible.

**Two integration regressions caught at the merge gate, not in production.** (1) The Curves keyboard
route added a `role="status"` point-count region, which made wave 4a's histogram assertion ambiguous
(`getByRole('status')` found two). Fixed by naming the message rather than assuming a single live
region — and re-proven to still fail when the product stops rendering the refusal. (2) The honest
trust dial disables a grant the policy would override, so an older ADR 0014 test could no longer
complete its setup through the dial. Rewritten to assert **both** layers — the dial disables the
grant AND the engine still forces review — so the tighten-only proof got stronger, not weaker.
Neither lane could have seen these: both were cross-lane, in files the lanes did not own.

**Bundle repriced 1124 → 1126 kB (owner decision, the second today).** Eviction was investigated and
found unavailable rather than skipped — no new precached chunk, growth is boot-resident, and the
trust dial already lives in agent-lazy. The constant now carries the **trend** (1122 → 1124 → 1126,
+4 kB in one day) so a third reprice must do eviction work first: a ceiling that only ever rises is
not a budget.

## Coherence pass — the docs stopped contradicting the tree (2026-09-02)  ✅

A five-auditor sweep with adversarial verification over `.codex/`, PLAN.md, the binding contract
docs, the live-Gemini chain, and the ADR set. **133 raw findings → 16 confirmed** — the verifier
rejected 117, correctly refusing to flag this repo's deliberately-preserved superseded entries as
defects. Two things it found were worth the whole pass:

**One shipped fix was incomplete in the way that mattered most.** IMP62 A1 removed the tooltip that
told users to "clear site data" when storage is full — guidance that destroys the very projects the
badge is warning about. But `docs/manual/performance-and-privacy.md` **still gave that advice in two
places**, present tense, describing current UI. The manual now quotes the shipped tooltip verbatim
and states plainly why clearing site data is the wrong move here. A1 is only now actually done.

**ADR 0004 carried the same falsehood A2 had just corrected in the model teaching** — it said the
provider receives "no … parameters", while `effectParams` has shipped since ADR 0031 and
`contentKind` landed in wave 2. Amended, with the amendment explaining itself.

**Fourteen status lines were lying about their own work.** Five active-program specs said ⬜
"awaiting owner go" or "blocked — do not start" for rounds that had fully merged (QR1, IMP62,
IMP31RC, the IMP31R merge plan, QR2's pilot); nine older specs and north-stars claimed "nothing here
is started" for programs that shipped weeks ago. **This is the highest-value class of finding in the
sweep**: a lane handed `imp62-improvement-round.md` as its brief reads line 3 before it reads
PLAN.md, and would either stall waiting for permission already given or re-dispatch merged work.
Every one now states what shipped and points at the PLAN entry, with the original planning prose
preserved below it.

Also closed: the branch-capability ledger contradicted itself (§3 said IMP31 was unlanded and its
source branches undeletable; §4 fifty lines later described the retirement that already happened);
FLAKE1's record still said a twentieth poisoned file needed a follow-up grant, when the orchestrator
migrated it in `7eebe42a`; and seven IMP62 user-visible changes had no CHANGELOG entry.

**The convention this pass establishes:** a spec's Status line is not a historical record — it is
read as an instruction by the next agent, and it must be updated on landing. Deviation records and
superseded analyses below it *are* history and stay untouched.

## Navigation round — PLAN.md archived, three gated indexes, `src/lib` clustered (2026-09-02)  ✅

Owner asked what would make the codebase easier to navigate, then said "fix all of those". Eight
findings, seven fixed as proposed and one fixed differently because `AGENTS.md` forbids the obvious
cleanup:

- **`PLAN.md` was 11,589 lines with 663 sections, 16 stale 🔵 markers, a reverse-chronological
  tail, and a preamble that contradicted `CLAUDE.md`.** It is now this short file; the history is
  archived verbatim under `docs/plan/01…10-*.md`, the 19 non-done markers were corrected with dated
  *Status notes*, and the file rule is newest-at-the-bottom.
- **Three indexes, gated.** `.codex/README.md` (200 specs by series; `I15` ≠ `IMP15`),
  `docs/adr/README.md` (55 records; the gaps 0019, 0047–0055, 0059, 0063–0064 are declined
  numbers), `scripts/README.md` (file → alias). `scripts/check-docs-indexes.ts` fails `docs:check`
  when any is incomplete — mutation-audited by dropping a row (red) and restoring (sha-identical).
- **`src/lib` clusters moved** into twelve subdirectories (103 files by `git mv`, 325 specifiers
  rewritten, no chunk-routing rule touched). `pixel*`/`tool*`/`toolbar*`/`image*`/`project*` stay
  loose on purpose: several are pinned by exact path in `vite.config.ts`.
- **The manual split is finished.** Every `docs/USER_GUIDE.md` section was audited against the
  chapters; 24 had substance migrated and five features had no chapter (Smart Objects, Blend If,
  Replace Contents, Channels, layer centring) and were written from source. USER_GUIDE is a 54-line
  redirect stub. Chapter-internal errors fixed on the way: project-hub's "eight documents" (24),
  the stale "anchors cannot be edited" entry, the hub shortcut allowlist.
- **One directory map.** README points at the gated `AGENTS.md` tree instead of carrying its own;
  `compositor.ts` → `Compositor.ts` in that tree; empty `gs/` removed.
- **Not done, and why:** the three duplicate npm aliases and the six root Playwright configs stay.
  `AGENTS.md` § Session hygiene makes npm scripts additive-only and the configs forward
  `--port` through `npm run`; both are now documented as deliberate instead of removed.

**Codex follow-through (gpt-5.6-sol, effort high, one serial lane in the primary checkout, no git
operations):** aligned `AGENTS.md`, `CLAUDE.md`, and the spec-authoring playbook with the
live-plan/archive model and the gated spec, ADR, and script indexes; the service-worker comment
now cites the manual chapter that owns the on-first-use segmentation promise. Verified by the
orchestrator: only its four files changed; `docs:check`, focused ESLint, and the two documentation
Vitest files passed.

**Gates (orchestrator, serial):** typecheck · lint 0/0 · build (bundle gates green) · `docs:check`
(116 files, 59 directories, 314 indexed entries) · Vitest **989 files / 12,574 tests passed, 1
skipped** on the second run — the first run had one elapsed-time assertion fail in
`AgentRunWorkspace.test.tsx` under suite load; it passed alone and on rerun, and its source changed
by one import line only. **Not claimed:** no Playwright project was run (docs and a mechanical move);
the vendored `supabase/…/hosted_agent_turn_core.mjs` still carries ~105 old `src/lib` path comments
and was left as build output.

## Navigation round 2 — the tree finished clustering, and the docs got a front door (2026-09-02)  ✅

Owner asked for the eight follow-ups from the morning's navigation assessment, run as Codex lanes
(`gpt-5.6-sol`, effort ultra, `service_tier="fast"`), four concurrent worktrees with file-disjoint
ownership, merged in the order B → D → C → A with zero conflicts.

- **Lane A — source tree (`nav2-A-moves`, 7 commits).** 88 loose `src/lib` production modules
  moved into `pixelOps/` (27), `shell/` (43), `platform/` (14) and existing automation domains; the
  24 exact `whole-layer-pixel-ops` pins collapsed to one `src/lib/pixelOps/` prefix pin.
  `src/lib/automation/agent/` split into 13 feature directories (run, layer, brief, local, plan,
  trust, selection, recipe, project, operation, delegation, capability, mcp — each ≥ 3 production
  modules, basenames unchanged, singletons left at the root). `src/ui/automation/runWorkspace/`
  split into seven (run, proposal, repair, reviewed, plan, hooks, provider). `src/app` renamed to
  `src/automationRuntime` (35 files, 55 importers, coverage thresholds, lint boundary, two chunk
  pins). Deliberately **not** moved: 13 eagerly-imported algorithms (`poisson`, `patchMatch`,
  `seamCarving`, `homography`, `matchColor`, `medianCut`, `autoEnhance`, `flattenImage`, …) — putting
  them under the lazy prefix would have dragged boot code across the chunk boundary; and
  `agentRunProtocol.ts` / `agentRunBudget.ts`, whose bytes are SHA-pinned by evaluator files that
  `docs:check` owns. 461 renames, zero stale path literals in living docs/configs/scripts/e2e.
- **Lane B — indexes (`nav2-B-indexes`).** `docs/README.md` routes all 10 top-level docs and 9
  directories, with "which of the four automation docs / four hosting docs do I read" routes.
  `docs/GLOSSARY.md` defines 29 automation terms with owning source directory, manual chapter, and
  contract; three terms (cassette, evidence ladder, ghost plan) have no manual chapter and say so.
  `scripts/check-docs-indexes.ts` now gates both (directory-aware index; glossary paths must exist).
  Mutation-audited by the orchestrator: dropped row → red, misspelt path → red, restored sha-identical.
- **Lane C — capability matrix (`nav2-C-matrix`).** 60 table rows (21 cells over 800 chars, one over
  4,000) became 106 status-led `###` sections; no tables remain; fact-parity script shows zero lost
  literals (inline code 110 → 123, ADR ids 16 → 17, paths 18 → 24); Agent Run reconciled with ADRs
  0024/0025/0029/0031/0032/0033/0046 — the old rows were stale (18 protocol names not 15, 53
  scalar-safe effects not 48); four dated entries in a new *Corrections log*.
- **Lane D — README (`nav2-D-readme`).** A 12-line *Contributing? Start here* block at line 24 (four
  commands, ten doc links), the two new docs in the Documentation index, badge 872 → 989 files.
- **Orchestrator reconciliation:** the first full Vitest run on the merged tree failed two
  source-reading guards, both path fallout from lane A. `creativeStudioAgentRunHandoff.test.ts`
  forbids any static import from `automation/agent/`, and the lane had moved
  `agentWorkspaceGoalDraft` and `agentWorkspaceLayout` there; they are editor-shell state, so they
  now live in `src/lib/shell/` (the guard, not the brief, decided). `MenuBar.commandPaletteBoundary`
  expected the pre-move relative path; the expectation follows the file. `docs/manual/README.md` no longer says the matrix lags ADR 0024
  and links the glossary and router; `CLAUDE.md` "Read first" lists both; this file's
  `src/lib/scopes.ts` mention repointed.
- **Not done, and why:** the six root Playwright configs and three duplicate npm aliases stay
  (additive-only rule, `AGENTS.md § Session hygiene`); the vendored
  `supabase/…/hosted_agent_turn_core.mjs` keeps its ~105 old `src/lib` path comments (build output).

**Gates (orchestrator, serial, on the merged tree):** typecheck · lint 0/0 · build (bundle gates
green, 77 pins live) · `docs:check` (118 files, 76 directories, 333 entries across 4 indexes, 13
glossary paths) · Vitest **989 files / 12,580 tests passed, 1 skipped** (second run; the first run failed the two guards above). **Not claimed:** no Playwright project was run — the e2e
specs changed only in path literals; the first real-input run after this lands should be the
default `chromium-desktop` project.

## Navigation round 3 — names, pins, section maps, the last two flat piles (2026-09-02)  ✅

Owner graded the tree after nav rounds 1–2 (B+: docs A-grade, source B — the remaining confusion
was in names, not structure), then said "orchestrate and do all of those". Spec
`.codex/nav3-navigation-round-3.md`; seven concurrent Codex lanes (`gpt-5.6-sol`, effort ultra,
`service_tier="fast"`, one worktree each, file-disjoint ownership, briefs in the scratchpad), merged
B → H → C → A → D → E2 → E1 with two conflicts (both E1-moved tests whose `agent/` specifiers E2
had rewritten — resolved by combining both sides). Wave 2 (F, G) ran as two concurrent worktrees off the wave-1 main afterwards.

- **Lane A — source-pin inventory.** `npm run docs:source-pins` indexes 181 live paths: 77 chunk
  pins, 22 SHA references, 10 boundary-script paths, 2 docs-check literals, 120 resolved
  source-reader relationships, and 67 computed readers listed explicitly as unresolved rather than
  guessed. `docs:check` now fails on any dangling pinned path, naming its dependents (mutation-
  audited: dead pin → red by name, restore → sha-identical). `docs/agents/moving-files.md` (95
  lines) is the checklist before any move; linked from spec-authoring.
- **Lane B — names.** `src/lib/generatedReferences/` → `src/lib/referenceImages/` (9 hand-written
  files that read as a build artifact; the rename exposed 5 lint errors the old global ignore had
  hidden, fixed behavior-neutrally); `src/lib/workspace/` folded into `src/lib/shell/` (4 files).
  `AGENTS.md` now states why 17 modules stay loose in `src/lib` (the eager editor graph vs the
  `pixelOps/` prefix pin, verified against `chunk-policy.ts`). `docs/GLOSSARY.md` gained an
  *Editor and shell vocabulary* section — shell ×3, workspace ×2, hub/library/projects, history ×2,
  runtime vs library, reference image — 36 gated paths now.
- **Lane C — test naming.** Audited 20 candidate infixes with evidence: `.browser`, `.lint`,
  `.contract`, `.policy`, `.parity`, `.authority` are reserved with a defined meaning
  (`AGENTS.md § Conventions`); `.behavior` is a free-form topic; `.wiring` has no users.
  `docs/agents/e2e-discipline.md` routes all six Playwright configs and 35 specs in 12 rows and
  explains why two Vitest files stay beside SHA-pinned evaluator helpers in `tests/e2e/` (one tests
  them, the other has a pinned importer) — all nine current evaluator hashes unchanged.
- **Lane D — section maps.** 32 numbered sections across `CanvasView`, `editorStore`,
  `useCanvasInteraction`, `MenuBar`, `PropertiesPanel`: a `SECTION MAP` block after the last import
  naming each file's text readers, plus `// ── N.` banners at module-scope boundaries. 117
  insertions, 0 deletions; 22 direct source readers re-run. Found ADR 0068 drift (stale line
  counts, 8 not 6 CanvasView readers, 15 not 16 slices, three "margins" that had already landed) —
  recorded as a dated status note on the ADR.
- **Lane E1 — `src/ui/automation/` clustered.** All 154 root entries (69 modules + 85 tests) into
  seven product-lane directories (`agentRun/`, `projectMission/`, `aiTreatment/`,
  `reviewedProcedure/`, `localRegion/`, `jobs/`, `shared/`); zero root files. 151 specifiers, 36
  reader/boundary literals, 3 chunk pins rewritten (the Agent Run pin deliberately widened from 16
  `Agent*` files to the 20 modules of `agentRun/`; budgets unchanged). Section maps added to
  `AgentRunWorkspace.tsx` (12) and `AiTreatmentWorkspace.tsx` (10).
- **Lane E2 — `agent/` root filed.** 34 modules + 35 tests moved by 69 `git mv` into nine existing
  packages and two new ones (`execution/` 5, `review/` 9); root 121 → 52 entries. 275 specifiers
  across 158 files rewritten, 3 text readers updated, pinned bytes byte-identical. 23 modules stay
  at the root and are listed with the pin that holds each: 8 directly pinned (3 chunk-prefix pins,
  3 boundary/parity scripts, `agentRunProtocol` + `agentRunBudget` via SHA-pinned evaluators), 14
  held by a pinned importer's exact path, and `canvasPort.ts` (the injected seam).
- **Lane H — indexes.** `docs/agents/README.md` and `docs/benchmarks/README.md` created and gated
  (4 → 6 gated indexes, recursive for benchmarks; mutation-audited). 24 `.codex` specs gained a
  true H1 and their "(no H1)" cells were replaced; review found a 25th (`imp16-f`, whose apparent
  H1 was a comment inside a fenced formula) — fixed by the orchestrator.
- **Wave 2, lane F — ARCHITECTURE refreshed and gated.** `docs/ARCHITECTURE.md` now names all 88
  documented source directories in the section that owns their flow, all 200 rooted `src/`/`scripts/`
  paths in it resolve, and its stale 54-op inventory reads 61. `scripts/check-architecture-map.ts`
  (10 fixture tests; alias `docs:check:architecture`, also run inside `docs:check`) fails when a tree
  directory is absent from the map or the map names a dead path — mutation-audited on the merged
  tree, both arms, restore sha-identical. `documentedSourceDirectories` moved into the import-safe
  checker and is re-exported from `check-docs.ts` (importing the aggregate gate runs it).
- **Wave 2, lane G — imports canonicalised.** A retained codemod (`scripts/codemod-parent-imports.ts`,
  `npm run lint:imports` for `--check`) rewrote 1,255 parent-relative specifiers in 503 files
  (1,231 static, 5 exports, 11 dynamic, 8 import-types); 2,438 sibling `./` specifiers untouched;
  three source-reader expectations followed the `@/` spelling. ESLint now bans `../` specifiers in
  `src/` (a second composition block, because flat config replaces repeated rule options for the
  lower-layer files). All 82 logical JS chunks kept identical raw sizes. Two tests that import
  repository scripts now read `@/../scripts/…` — legal, ugly, and left as the honest spelling.
- **Orchestrator reconciliation:** the `docs:source-pins` alias and two `scripts/README.md` rows,
  the moving-files row in the new playbook index, the CLAUDE.md six-index bullet, the obsolete
  `generatedReferences` ESLint ignore removed, 5 glossary owning-directory cells narrowed to
  `agent/<package>/`, stale source-comment paths in 5 files, 27 path prefixes in the a11y audit,
  and the ADR 0068 status note.

**Gates (orchestrator, serial, merged tree):** typecheck · lint 0/0 · `docs:check` (121 files, 88
directories, 348 entries across 6 indexes, 36 glossary paths, architecture map 88/200) · `lint:imports` clean · build + bundle gates green (entry
296.61 / boot 522.65 / precache 1124.79 / Agent Run 332.95 / other 214.87 kB; 65 precache URLs) ·
Vitest wave 1: **989 files / 12,597 tests passed, 1 skipped** after one path-fallout fix (lane A's
live inventory assertion hardcoded two pre-E1 paths; the expectation followed the files); wave 2: **991 files / 12,612 tests passed, 1 skipped**, then one real failure —
`canonicalization.browser.test.ts` serves its module graph through its own `configFile: false` Vite
server, which had no `@/` alias, so lane G's `@/lib/guards` spelling could not be fetched by
Chromium; the test now mirrors the alias (reproduced alone, fixed, green alone). **Not claimed:** no Playwright project was run — e2e specs changed only in path
literals; the first real-input run after this lands should be `chromium-desktop`.

## Navigation round 4 — read order, gates, the typecheck blind spot, section maps, the last flat piles (2026-09-02, landed 2026-09-03)  ✅

Spec: `.codex/nav4-navigation-round-4.md`. Rounds 1–3 finished the structure; this round removed
what still confused a reader after them: which three documents to read before any change, which one
command runs every static gate, the fact that `typecheck` never saw `scripts/` or `tests/`, the 22
big files without a section map, two flat piles, the agent-root residency rule, the directory
homonyms, grep noise, and `file:line` citations in the live plan. Wave 1 ran five concurrent Codex
lanes (gpt-5.6-sol, ultra, default tier; 15–35 min each, all `produced_work=yes`); wave 2 runs three
move lanes serially.

**Wave 1 (five lanes, file-disjoint, merged into `nav4-int` with zero conflicts).**

- **Lane A — read order and sweep archive (2 commits).** Replaced the 13-document flat list with 3
  first-tier items and 9 subsystem routes; `CLAUDE.md` ended at 76 lines and names `npm run verify`
  as the gate. README carries the same three-item route and the split typecheck coverage. The UX
  sweep entry moved verbatim to `docs/plan/11-ux-agent-sweep-menu.md`; Open work points at it and at
  the IMP62 re-screen; the live-plan rule now bars `file:line`. Orchestrator reconciliation restored
  the README *Testing & quality* bullets the lane had collapsed to one sentence, and the
  `.codex/README.md` bullet.
- **Lane B — gates (3 commits).** `tsconfig.scripts.json` (strict, extends the root; `lib` ES2022,
  `paths` for `@/*` and the browser-URL `/src/*` imports e2e specs run inside `page.evaluate`,
  `allowImportingTsExtensions`, the `src/types` and `vite-env` ambient shims). The exact config
  exposed 90 `scripts/**`, 299 `tests/**`, 0 `src/**` diagnostics (the spec's probe had said 481/247:
  the `/src/*.ts` extension errors were miscounted); `scripts/**` went to 0 with behaviour-neutral
  fixes, 288 focused tests over 16 files green. New aliases `typecheck:scripts` and `verify` (the
  eleven static gates plus build; no test suite), a CI step, an alias-index gate (all 83 aliases must
  be named in `scripts/README.md`; the 30 unnamed ones are now indexed), `.gitattributes`
  (`linguist-generated` for `docs/generated/**`, the agent kit, the JSON pins, the golden file,
  the lockfile), and `.vscode/settings.json` (`search.exclude` only; nothing hidden).
- **Lane B2 — e2e types (1 commit).** Twenty test files plus `tests/e2e/window.d.ts` (the real
  `GimpshopAutomationApi` on `Window`): 101 substantive diagnostics to 0 with erased casts,
  annotations, and declaration-only projections; emitted-JS AST parity 20/20; pinned SHAs unchanged;
  30/30 evaluator tests green.
- **Lane D — section maps (7 commits, 910 insertions, 0 deletions).** 129 numbered sections across
  the 22 unmapped files; `scripts/check-section-maps.ts` (13 fixture cases) requires the canonical
  header and a one-to-one match between map entries and `── N.` banners for every non-test source at
  or above 1,500 lines under `src/` and `scripts/`; 29 files verified. Thirteen source-reader files
  (89 tests) re-run. Two nav3 maps (`AgentRunWorkspace`, `AiTreatmentWorkspace`) used a legacy
  `/* */` heading; the orchestrator normalized them.
- **Lane G — residency and homonyms (1 commit).** `AGENTS.md` gained "Loose files in
  `src/lib/automation/agent`, on purpose": all 23 root modules by holder (3 chunk-prefix pins, 3
  boundary/parity scripts, the SHA-pinned live spec, 14 exact-path importers, `canvasPort.ts`).
  `docs/GLOSSARY.md` gained *Directory homonyms*: `project` ×4, `recipe` ×2, `layer` ×2,
  `automation` ×3 layers, `hooks` ×3, `history`, `guards.ts` ×2, `database.ts` ×3, `types.ts` ×7.
  The glossary validator only admitted `src/…/` directories; the orchestrator widened it to files
  (36 → 52 verified paths).

**Orchestrator reconciliation (3 commits).** Besides the items above: the section-map gate wired into
`docs:check` with the `docs:check:section-maps` alias and its README row; one fix inside lane B's
Gemini-canary envelope check (it now pins the protocol's `strict: false` deliberately — a probe with
the real builders showed both requests accepted unchanged, and that `procedureSkillCompanion.ts`
emits `strict: true` against `responsesProtocol.ts`'s declared `false`, a contract drift left for
its owner).

**Known gap, recorded:** `tsconfig.scripts.json` excludes 8 files — the three SHA-pinned live
evaluators (`agent-run-live-score.ts`, `agent-run.live-gemini.spec.ts`,
`live-gemini-evidence-publication.ts`) carry 6 type errors nobody may edit while pinned, and
TypeScript follows imports past `exclude`, so their five importers (including
`tests/e2e/agent-run.browser.spec.ts`) are excluded too. The next deliberate re-pin should fix them.

**Gates (orchestrator, serial, merged tree):** `npm run verify` green end to end · mutation audits,
each red by name and restored sha-identical: alias index (`verify` removed from the README),
section-map header removed and banner renamed in `Compositor.ts`, a type error appended to
`scripts/stats.ts` under `typecheck:scripts`, a dead `src/` file path in the glossary ·
Vitest after wave 1: **993 files / 12,629 tests passed, 1 skipped** (348 s serial).

**Wave 2 (three move lanes, serial, each from the gate-swept `main`).**

- **Lane F — canvas clustered (3 commits).** 50 files (26 modules + 24 tests) left the root of
  `src/ui/canvas/` for `overlay/`, `creativeStudio/`, `snapshot/`, `pixelOps/`, and `agent/`; the
  entry set (`CanvasView`, `CanvasActionsContext`, `optionalSurfaceLoader`,
  `transientDocumentLifecycle`) stays at the root and the tree says so. 49 specifiers, 8 chunk pins,
  5 reader literals, and the `CanvasView` readers line rewritten; 55 canvas files / 395 tests and 10
  consumer files / 82 tests green; all 82 logical chunks byte-identical raw. The orchestrator
  rewrote the two ENTRY/BOOT shape-guard prefixes in `scripts/check-bundle-budget.ts` that
  `docs:source-pins` had not inventoried (a blind spot to close before the next move round) and one
  source-bound comment path.
- **Lane E — one Agent Run directory (1 commit, 210 files).** `runWorkspace/` is gone: its 46 root
  files live in `agentRun/workspace/` and its eight topic directories folded under `agentRun/`
  (`run/` 80, `plan/` 12, `hooks/` 8, `provider/` 7, `proposal/` 7, `repair/` 6, `reviewed/` 4,
  `ghost/` 2); the root keeps its 20 stable surfaces. The residency rule in `AGENTS.md` was written
  from the import graph, not the spec: the spec's "root = mounted from outside the lane" was false
  (most panels mount internally, and `AppShell` loads `workspace/AgentWorkspaceShell` directly), so
  the paragraph records the stable-surface cluster and that entry exception. The `runWorkspace/`
  prefix pin retired, the ghost pin rewritten, five e2e specs and 35 a11y-audit paths updated;
  173 UI files / 1,572 tests and 5 outside readers / 138 tests green; `agent-run` 502,908 B and
  `agent-learn` 23,379 B raw unchanged. Three comment paths applied by the orchestrator.
- **Lane K — one import style repo-wide, one canonical manifest (4 commits).** The codemod now
  scans `src/`, `scripts/`, and `tests/`; it rewrote 221 specifiers in 55 files and the ESLint ban
  on `../` into `src/` covers all three roots. `lint:imports` lists the 20 imports it deliberately
  leaves: 15 in the three modules `vite.config.ts` loads before the alias exists (rewriting them
  reproduced `Cannot find package '@/lib'` at config load), and 5 in SHA-pinned evaluator sources;
  the AGENTS convention says so. Both `configFile: false` tests re-run green.
  `docs/generated/gimpshop-automation-tools.json` is canonical; the agent-kit writer copies its bytes
  verbatim and `automation:artifacts:check` fails closed on any byte or newline drift (proved red
  on the old pair, then regenerated: four files).

**Wave-2 gates:** `npm run verify` green after each lane; bundle after E: entry 296.61 / boot
522.64 / precache 1124.69 / Agent Run 332.94 kB gzip, shape guard clean · final Vitest on the merged
tree: **994 files / 12,632 tests passed, 1 skipped** (346 s serial) · Playwright `chromium-desktop`
once, real input: 106 tests, 104 passed and 2 failed on the first run, both attributed by the baseline playbook before anything was blamed: the AI Treatment consent test failed identically at the round's base commit `f2c384b7` in a throwaway worktree (an `evaluateAll` read racing the asynchronously painted gridded preview) and is fixed here by gating on the image; the Project Mission focus test passed alone and belongs to the known order-sensitive focus class, left as is. Both pass on re-run..

## Canvas Reply program — planning round (2026-09-03)  🔵

**Owner ask:** *"be creative; look at how the agentic harness works … we are not married to how it
functions … think of giving the user a magical experience."* A 69-agent pass (seven source readers,
ten angle designers, fifty judged proposals, synthesis, adversarial critic) plus one live keyless run
driven through `window.gimpshopAutomation` produced the vision, published to the owner as the
artifact "The Canvas Is the Reply" and distilled into
[`.codex/north-star-canvas-reply.md`](.codex/north-star-canvas-reply.md). Measured live: the
two-node "warm vintage look" costs **12 gestures, 2 consent ticks, ≈700 words of chrome, ≈100 s**;
the Looks panel does it in one click. Organising idea: **the canvas is the reply** — proposals render
on the live canvas through the speculative-document slot the Looks hover already uses.

**Nine specs, nine parallel Codex planning lanes** (`gpt-5.6-sol`, ultra, fast tier, one worktree
each, ~32 min): `cr1-canvas-reply` … `cr9-do-this-to-the-rest`, 565–1,526 lines each, 6–16 dated
planning deviations apiece — the lanes corrected the north-star on five live regions (not four),
auto-enhance tiering (reviewed-local, not recipe steps), the impossibility of literal eager-byte
identity, the missing fourth root-registration test, and the ADR-number collisions (schedule
0069–0075 assigned). All nine lanes exited 1 at 09:44 when the Codex account hit its usage limit
(resets 2026-09-07 06:34); every spec was complete on disk and was committed by the orchestrator.

**Review (Opus, 29 agents, 0 errors):** three lenses per spec (pointer truth, invariant compliance,
implementability), one cross-spec pass (56 files claimed by more than one lane; four hotspots:
`CanvasView.tsx`, `CanvasActionsContext.tsx`, `AgentRunWorkspace.tsx`, `agent-run.browser.spec.ts`),
one verdict pass. All nine **revise**, none rejected. The eight cross-spec decisions (single chip
host as a composition contract, peek-strip contract and program verbs, non-modal peek, precedence
matrix, cr7 owns the mask-plane seam, `vite.config.ts` ownership, roots `agent-look` + `editor-coach`
only, ADR minting order, the serial train) are recorded in north-star §11. Spec revisions are being
applied by nine Opus fixer agents; implementation of cr1 (the seam) started on Opus the same day.

**Implementer note:** mid-round the owner said *"use opus for workflows and implementation here
after … and on anything you can"*; the working agreement in `CLAUDE.md` still names Codex and is
left for the owner to amend.

*Status note:* 🔵 planning complete and indexed; implementation in progress (cr1 first, train per
north-star §11.10). Gate evidence lands per lane in later entries.

## Canvas Reply — cr1-canvas-reply: The canvas is the reply (2026-09-03)  ✅

Landed on `main` at `9a067cab` by fast-forward (15 commits on `cr1-impl`, implemented by Opus in one
worktree, verified by the orchestrator). Local-planner proposals for `manage-effect` (document add;
layer add/update/toggle/remove), `add-adjustment` (document, raster, group) and
`set-layer-properties` (visibility/opacity/blend/combined) now render on the live canvas the instant
the proposal review mounts, through one agent-agnostic transient-`Document` slot in `CanvasView`
(`previewTransientDocument`, revision-fenced, object-identity ABA-proof), without touching the
store, History, isolation, or receipts. The shared after-shape parity matrix passed 12 success and
17 refusal cases under controlled UUID streams; the three executor suites are unchanged; Approve
still produces exactly one checked command. Phone review enters a **non-modal peek** (the sheet
drops `role=dialog`, `aria-modal`, backdrop and canvas isolation in one AppShell commit; review
column and ledger go `inert`), with a measured strip inset, focus landing on the peek host region,
and the three-control strip rendered **only in effective peek** — on desktop the chip host is the
focusable twin and the conversation region keeps the single Approve. The lane froze the three
contracts every sibling inherits: one `AgentCanvasReplyControls` frame-group host, the four-slot peek
strip with the program verb table (Approve pre-commit · Keep post-commit · Back to Review · Cancel ·
Put Back), and a nine-row render-precedence matrix (run-checkpoint comparison and pointer-down
revocation encoded as `present: false` for cr4/cr8). Document-only by decision; cr7 adds the mask
plane as its own seam. **No ADR minted:** a presentation seam under existing ADR 0004 exact-preview
discipline (north-star §11.9). Sized XL against the map's "M".

**Orchestrator verification:** `npm run verify` green · serial Vitest **1,003 files / 12,781
tests, 1 skipped** (336 s) · two orchestrator mutants — the ABA identity fence (2 red) and the
canonical after-shape validator (1 red) — each restored to its original sha256 · Playwright
`chromium-agent-run` over `agent-run.browser.spec.ts` + `touch-agent-run.browser.spec.ts`: first
run 60/62 (a real peek-exit re-entry loop and a missing focus hand-back, both fixed at `847d905a`;
the "failing" pre-existing test was a 390-px case that legitimately entered the new peek, verified
passing at baseline on `main` first), final run **62/62** (4.2 min). Bundle: entry
296.60→297.78, boot 522.63→523.81, install-precache 1124.73→1125.94, Agent on-demand
332.94→336.82, non-Agent 214.88→214.86 kB gzip; every fence green, shape guard clean, no budget
raised. **Escalations recorded:** Agent on-demand +3.87 kB (over bundle-audit §5's 2 kB
threshold, accepted by the orchestrator against 18 kB of headroom) and **boot headroom 0.19 kB /
precache 0.06 kB** — the byte runway in north-star §11.14 lands next, before cr2. One ownership
incident (a test file overwritten, then restored byte-for-byte) is recorded in the spec.

## Canvas Reply — the byte runway (2026-09-03)  ✅

Orchestrator lane (north-star §11.14), Opus in one worktree, landed by fast-forward: three of four
measured moves. **B3** pinned `agentRunLimits`/`agentToolNames` and four Creative Studio design
modules to the on-demand roots their only importers live in (install-precache −4.28 kB). **B1** loads
the GIMPshop and OpenRaster codecs at their call sites, the way the PSD codec already did; a new
synchronous `src/lib/project/projectFileKinds.ts` keeps the file-kind predicates and download-name
helpers in boot because the in-place save must keep the permission prompt as the first async
operation after the Cmd+S gesture (boot −14.35 kB; a relocation, precache +2.89). **B4** cut the two
precached static edges into `agentExactStoreCommand` and pinned it and cr1's
`agentCanonicalDocumentAfter` to `agent-run` (precache −1.56; measured unpinned first, where Rollup
minted a fresh precached chunk). **B2** (`seamCarving.ts`) was measured at 0.00 kB and reverted:
`CanvasView`'s synchronous `contentAwareScale` pins it to boot, and making that async is an
ordering change the lane did not own. Net: entry 297.77→283.27, boot **523.79→509.30**, precache
1125.97→**1123.02**, Agent 337.03→337.58, non-Agent 214.87→216.42 kB gzip; no budget, root or fence
changed. Headroom for the rest of the program: **boot 14.70 kB, precache 2.98 kB**. Verified: the
lane's full `verify` sweep, 75 dead-pin guard tests, 221 I/O tests, the nine `CanvasView`
source-text readers; orchestrator mutant on a moved predicate (2 red, restored by sha256), clean
re-run 172/172. The full serial Vitest and Playwright gates run once at the end of this wave (with
cr2 and cr3a). Follow-up recorded for the root-reservation lane: a shape-guard forbidden prefix for
the two codecs, since the boot gate alone would not catch a re-import.

## Canvas Reply — cr2-numbers-are-our-job: Numbers are our job (2026-09-03)  ✅

Landed on `main` at `bcae2bf0` by fast-forward (Opus lane `5aa74ee4` + the orchestrator's pin
commit). CR2 routes keyless, direction-only goals through the existing shipped-preset plan path:
**13 frozen intent/sign rules over six intents select 12 of the unchanged 23 preset ids** (vibrance
excluded — its intent and both its presets ship deliberately empty metric templates, so no honest
baseline row exists), and the plan card shows the repository-authored label and every concrete value
before approval ("Warm slightly — shipped preset values · temperature 0.18 · tint 0.04"). Direct
numeric goals still win; ambiguous, unmatched, negated, conflicting, target-unavailable, no-op and
malformed or partial-number cases still refuse, including "Make it pop somehow." Each accepted
change is one native undo command through ADR 0021 `approvedPlanStep`, the existing parsers,
checkpoint and witness; provider seats and the plan card's preview-consent checkbox are unchanged;
`AgentRunWorkspace.tsx` needed no edit. Authority: the ADR 0034 amendment and its ADR 0027 §3
companion (minted `690f2f94`). Sized L, not S; landed as one commit. **The CR1 canvas hookup was
refused and returned:** the frame-group host renders only inside the decision region's
proposal-review branch, and a plan-card proposal never enters it — that seam becomes **cr2b**
(owning `AgentRunDecisionRegion.tsx`), scheduled before cr3b, which needs the same seam.

**Verification:** 276 targeted tests green across 17 files; the lane's four mutation arms
(eligibility predicate; numeric veto; numeric + residue pair, which proved neither guard is an
equivalent mutant; routed-act equality) each red then restored by sha256; orchestrator mutant on the
route table (`warm-subtle` → `warm-strong`) red on six tests, restored, clean re-run 232/232; the
browser scenario "routes a direction-only keyless goal to a shipped preset plan" passed under the
agent config (zero provider requests; after Approve Plan the one mutating step merges click-free).
Bundle after the pin (`agent-run`): entry 283.27, boot 509.29, install-precache 1123.03, Agent
on-demand 339.21 (+1.63 over the runway baseline), non-Agent 216.42 kB gzip; every fence green.
Full serial Vitest and Playwright run once at the wave gate with cr3a.

## Canvas Reply — cr3a: the pure half of "The handle" (2026-09-03)  ✅

Landed on `main` at `ceacc5cb` by fast-forward (six Opus commits + the orchestrator's pin commit).
Pure substrate that enables nothing on its own: the shared strength scaler now accepts a
caller-supplied per-mille scale (`deriveProposalStrengthVariants(request, { strengthsPermille })`,
V2 derivation with its own digest domain, explicit-0 identity candidate retained, magnitude-purity
refusal, the ≥2-variant guard re-scoped) while the shipped 50/100/150 tuple, every `scalePercent`
pin and every provider seat stay byte-behaviourally unchanged; the taste ledger gains a **V2 row**
(`AgentTasteClassRowV2` with an integer per-mille strength aggregate; zero-write in-memory V1
migration; five-sample floor; saturating decay) under the consolidated AX27 §1D.3 amendment — the
row cr4 will write through; the speculative-render device limits (24 MP / 4,000 ms) are extracted
and re-exported by the ghost stage; and the plan-bound one-use **release token**
(`agentProposalStrengthRelease.ts`: mint recomputes both fingerprints, consume spends before it
validates, the ADR 0069 unplanned-authority member is absent at compile time). Nothing mounts a rail
or mints a token — that is cr3b, legally downstream of the ADR 0034 second amendment, the ADR 0027 §3
and AX33 §3.5 narrowings (minted `bf6a5d7e`). Deviations recorded: the interim fixed-tuple hand-over
was not built because V2's purity refusal would have silently dropped a provider seat's Compare
Options; two refusal codes added; the vite pin handed up.

**Verification:** 39 coordinator, 18 release-token, 65 taste-ledger and 17 ghost/limits tests green
plus 11 unedited consumer suites; the lane's Arm A red (and it found and fixed an equivalent mutant
by pinning the V2 re-parse) and the cr3a half of Arm B red, each restored by sha256; orchestrator
mutant removing the one-use spend: 3 red (second consume, one-per-mille neighbour, revoke), restored,
clean re-run 122/122. Bundle after the `agent-learn` pin: entry 283.26, boot 509.29, install-precache
**1122.98**, Agent on-demand 339.45, non-Agent 216.42 kB gzip; every fence green.

## Canvas Reply — cr-roots: reserve `agent-look` and `editor-coach` (2026-09-03)  ✅

Orchestrator lane (north-star §11.8), Opus, landed on `main` at `59e56795` by fast-forward.
Reserved the two first-use roots ahead of their lanes — `agent-look` → `agent-look-lazy/` (CR6,
charged to the Agent on-demand family; 355 kB fence unchanged, six roots now summed) and
`editor-coach` → `editor-coach-lazy/` (CR8, charged to the non-Agent aggregate; 220 kB unchanged) —
across `chunk-policy.ts`, `vite.config.ts`, `sw-build.ts` and `check-bundle-budget.ts`, with no
source pins (a dead pin fails the gate; pins land with the lanes). Added the program's **fourth
registration test**, `scripts/vite.config.chunk-policy.test.ts`, over the chunk-name → emitted-root
map none of the three existing tests could see (eight cases: routing, exact directories, distinct
family roots, fail-closed fallthrough, precache filtering, exactly-one budget family, boot-forbidden,
manifest enumeration) — and it immediately found that DT0's five `design-*-lazy/` roots were
policy-listed but never filtered by `sw-build.ts` (two omissions cancelling), now fixed. Protected
the byte runway's boot eviction structurally: `src/lib/project/gimpshop.` and `openRaster.` are in
`BOOT_FORBIDDEN_SOURCE_PREFIXES` (`projectFileKinds.ts` stays boot-resident); a re-added static
import reds the gate while every byte fence stays green (proved by mutation). One file outside the
ownership list, recorded as a deviation: `vitest.config.ts` gained an exclude filter because
Vitest's default excludes `*.config.*` and the mandated test filename would otherwise never run.
Measured cost of the reservation: zero (a root has no `__vite__mapDeps` entry until a lane pins into
it). **Warning carried forward:** non-Agent on-demand headroom is 3.58 kB against cr8's 4–8 kB
estimate for the Guard root; cr8 will hit its stop rule unless the owner takes the
`whole-layer-filters-lazy/` + 220→232 decision (north-star §11.14) or an eviction lands first.

**Verification:** the lane's six mutations (dispatch arm, two precache predicates, family list,
and the two codec forbidden-prefix arms with a rebuild) each red and restored by sha256;
orchestrator mutant removing `agent-look-lazy` from the Agent family list: 2 red (the fourth test
and the precache-policy test), restored; 141 registration tests green; `typecheck:scripts` clean;
gate after landing: entry 283.25, boot 509.28, install-precache **1123.00**, Agent 339.45,
non-Agent 216.42 kB gzip. Follow-up left: three remaining "300 kB" phrasings in
`check-bundle-budget.ts:86` and its test (:295, :844) still describe the pre-ADR-0024 fence.

## Canvas Reply — wave 1 gate (2026-09-03)  ✅

Serial gate over the union tree at `a57bad9a` (cr1, the byte runway, cr2, cr3a, cr-roots), run
once by the orchestrator after every lane had landed by fast-forward: full Vitest
`--no-file-parallelism` **1,007 files / 12,892 tests passed, 1 skipped** (335 s) · Playwright
`playwright.agent.config.ts` (every agent-run spec, `chromium-agent-run`) **94 passed** (6.6 min),
detached from the shell time limit and never concurrent with another suite · `npm run verify`
green per lane at landing · bundle gate green at every landing (last: entry 283.25, boot 509.28,
install-precache 1123.00, Agent on-demand 339.45, non-Agent 216.42 kB gzip). Next in the train:
cr2b (the plan-card canvas moment; in progress), then cr3b, cr4 Half B, cr4 Half A, the RENAME
lane, cr6, cr7, cr5a, cr8, cr9.

## Canvas Reply — cr2b: the plan-card canvas moment (2026-09-03)  ✅

Landed on `main` at `4f9231da` (five Opus commits + one test-only fix). The moment cr2 refused now
exists: a pending keyless plan whose every mutating step resolves to a shipped-preset act in a
previewable family derives the plan's **staged after-state** (a pure fold of cr1's proposal mapper
in plan order — `agentPlanPreviewDocument.ts`; read steps contribute nothing; one unstageable step
refuses the whole frame rather than staging part of what Approve Plan grants), admits it through
cr1's `previewTransientDocument` under the plan card's own owner token, registers a `Plan` frame
group in the same single chip-and-listbox host, and makes `Approve Plan` the peek strip's
caller-supplied primary. One offer, one lease, one host, one occupant of the speculative source; the
plan resolver clears the frame synchronously before it answers, so every teardown clears. Only
document-target preset acts stage (the four layer-property presets refuse — their act needs the
observed active-layer handle); provider seats are gated twice and pinned by a provider plan naming
`warm-subtle`. Deviations recorded in the cr2 spec (nine, including that composite-recipe plans get
no frame yet because their act mapping is private to the ghost planner — a later seam).

**Verification:** 39 local-planner, 65 workspace and 12 fold/authority tests green; the lane's four
mutation arms red with files restored by sha256, and two sentinel-degenerate `indexOf` pins (one of
them cr1's) repaired; orchestrator mutant "the fold stops accumulating": 6 red, restored. Playwright
(agent config, one run each): cr2b's "shows the staged preset plan on the live canvas before Approve
Plan", cr1's "shows the exact local proposal on the live canvas", and cr2's "routes a direction-only
keyless goal to a shipped preset plan" — the last first failed at its 375-px step because the plan
card now legitimately enters the non-modal peek there; the test was corrected to assert the peek
entry, leave through Back to Review, and then make its byte-identical card assertions (the same
repair cr1's phone-width case needed). **Process note:** the landing chain fast-forwarded before
that result gated it; fixed forward within the hour, and the rule is now written down. Bytes: entry
283.26, boot 509.29, install-precache 1123.06, Agent on-demand 339.91 (+0.69), non-Agent 216.43 kB
gzip; zero eager bytes; the new module landed in the existing `agent-lazy/agentRunReplay` chunk.

## Canvas Reply — cr-fences: the two fence reprices and the whole-layer-filters root (2026-09-03)  ✅

Applied the owner's two decisions from north-star §11.14/§11.15 ("go with your decisions, I agree",
2026-09-03) and landed the root they depend on; Opus implementer lane, orchestrator audit, landed by
fast-forward at `c3ec2fd9` after a rebase over the same-day docs commit (ADR 0069 accepted
keyless-only; `CLAUDE.md` working agreement).
- `ON_DEMAND_JS_GZIP_BUDGET_BYTES` 355 → 430 kB, with §11.15's measured argument written onto the
  constant (350.81 kB measured with cr3b's rail; the sourcemap audit found no duplication and no dead
  code worth deleting, largest candidate 0.26 kB, so bundle-audit §5.7's order is exhausted at step 2
  and this is step iii; the fence prices the first-use fetch of an explicitly opened surface;
  install-precache 1126 and boot 524 unmoved; the per-lane 2 kB stop-and-escalate clause unchanged).
  The AX3 300 → 355 argument is kept beneath it as history, the shape `PRECACHED` already uses.
- Reserved `whole-layer-filters` → `whole-layer-filters-lazy/` across all four registration files and
  their four tests, and pinned `wholeLayerFilterRegistry.ts` plus the 21 `src/lib/pixelOps/` modules
  only it imports into it. Layer › Merge's float-pyramid trio (`imagePyramid`, `exposureFusion`,
  `focusStack`, 2.53 kB) stays install-precached because `CanvasView` reaches it through its own
  `await import()`, not the registry door — so the drop is 12.22 kB, not §11.14's 14.84.
- `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES` 220 → 232 kB to pay for the relocation (a move from
  install cost to first-use cost, not a size win).

**Measured** (five gate numbers, before → after): entry 283.27 → 283.31, boot 509.30 → 509.34,
install-precache 1123.03 → **1110.81**, Agent on-demand 340.13 → 340.13 (this tree is without cr3b;
§11.15's 350.81 is the live figure), non-Agent 216.42 → **229.12** kB gzip; every fence green, shape
guard clean, precache static-import boundary clean (`wholeLayerFilterActions.ts:6` is `import type`;
the dynamic door at `:117` is the only value edge). Two consecutive builds byte-identical.

**Audit.** The lane's own mutation pass found a defect the registration machinery cannot see:
hoisting the `src/lib/pixelOps/` prefix pin above the exact pins returns 10.95 kB to install
precache with every fence green and every registry list agreeing — the four registration files
prove a root is *wired*, never that the right *sources* resolve into it. Closed with three
assertions over `manualChunkForPinnedSource`. Orchestrator mutations, each restored by sha256:
delete one exact filter pin → 2 red; make the service-worker predicate return false → 3 red; and
the surviving direction — a filter added to the registry without a pin — was closed by a fourth
test that derives the pinned set from the registry's own `@/lib/pixelOps/*` value imports (an extra
unpinned import → 1 red). 153 script tests green; `typecheck:scripts`, `lint`, `docs:check` green.

**Warning carried forward:** non-Agent headroom is 2.88 kB against cr8's 4–8 kB `editor-coach`
estimate; 232 is not room for it — cr8 needs an eviction of its own or a decision. The earlier
landing note that the Agent fence was "349.40/355" in lane briefs is superseded: cr3c and later
lanes measure against 430 but keep the 2 kB escalation.

## Canvas Reply — cr3b: the handle on the proposal seat (2026-09-03)  ✅

`.codex/cr3-the-handle.md` Cut 1 as it can lawfully be built today: the pure canvas-edge geometry
with its 160 px refusal, the displayed-frame readback (a split seam: descriptor + inspection, no
fallback to the source), the rail's pure model, its session machine and copy, the decision-region
mount on a *proposal review* for the keyless seat in the three previewable families, the run-loop
handoff that turns a captured release into one revision, the AX33 carve-out proof, four exact
`agent-review` pins, and seventeen dated deviations. Opus lane, Opus fixer, orchestrator audit;
landed by fast-forward at `3f83b6e1` after a clean rebase over cr-fences.

**What the browser arms found (fixer, all product):** the rail was dead in the dev build — a
one-way `mountedRef` latch that `React.StrictMode`'s setup → cleanup → setup cleared and never
restored, so the session never left `idle` and painted nothing; a grab now focuses the rail's one
tab stop so § 4.5's mid-drag Escape reaches it (`preventDefault` on pointer-down had suppressed the
browser's own focus move); at the proposed position the rail announces cr1's sentence instead of a
strength reading (`proposedAnnouncement`, so cr1's pin holds); and a withdrawn rail withdraws from
the peek strip too (`railMounted`, the paint's own condition, instead of session state). The phone
arm needed a real precondition, not a fix: at 375 × 812 the fit-to-window sample leaves a ~132 px
band, under the floor, so the arm zooms to 100% through `actualSize()` first.

**Blocker carried to cr3c (authority, not settings):** cr2's preset-born plan steps are
`defer-to-milestone` and merge click-free after Approve Plan, so no proposal review exists for the
program's headline moment; the fixer also proved the policy-forced route cannot open it (the same
policy guard refuses at both altitudes, `agentRunPlan.ts:509-511`). The ADR 0034 second amendment
authorises the plan-seat rail; that is cr3c.

**Verification.** Fixer's mutation arms red and restored (StrictMode latch, focus-on-grab, strip
gate); orchestrator mutant "neutralise the 160 px refusal" → 1 red, restored by sha256. Wave gate
over the rebased tree at `3f83b6e1`: agent config **98 passed**; `chromium-desktop` 105 passed,
1 failed — `project-mission.browser.home-library.spec.ts:321` (Gemini Rule Helper goal textarea
`toBeFocused` received `inactive` mid-type), a surface cr3b never touches. Three-way attribution:
alone on the cr3b tree 2/2 green; alone on main *without* cr3b 1 of 2 red — **pre-existing focus
race at baseline**, recorded here, not fixed in this lane. Bytes: Agent on-demand 350.81 kB
(north-star §11.15; fence now 430), eager bytes zero.

## Canvas Reply — cr3c: the handle on the plan seat (2026-09-03)  ✅

The moment cr3b could not reach. cr2's preset-born steps are `defer-to-milestone` under ADR 0021
Decision 4, so the plan card is the last review at which a magnitude can still be authored: cr3b's
rail now mounts there for a keyless plan whose one mutating step is a preset-born previewable act,
scrubs it through cr3a's V2 derivation and re-derives the plan's staged whole through cr2b's fold,
and a captured release stages values the card re-displays on the step row (`— released values`,
`released at 102%`, with the shipped values kept beneath as the labelled `100% reference`). A release
resolves **no** decision — `Approve Plan` remains the only press that approves a plan, so AX33 §3.5
is not bent on this seat — and the scaled step rides the same `approvedPlanStep` channel, with
`presetPlanAdmission` gaining a token-proven released resolution (`agentPresetPlanReleasedResolutionV1`:
same preset, same frozen step, same tool and closed arg shape, only finite numbers may differ, the
permille equal to the token's own) so the exact-values check compares against the values now
displayed. Under the ADR 0034 second amendment; ADR 0069 stays unminted at compile time and
`unplanned-keyless` unrepresentable (that is cr3d). Opus lane, Opus guard fixer, orchestrator audit;
landed by fast-forward at `ea805288`.

**Two defects the lane's own arms found:** `freezeState` clones every plan step, so the first cut's
object-identity proof silently unbound the token and executed the shipped values (the surviving chain
binds `proposedAtMs`, run/document ids, step count and shape, cursor and `planActionId`); and the
rail outlives its own release here, so a terminal `settling` state froze the handle at the value it
had just staged. **One the orchestrator found:** the "exactly one mutating step" seat rule survived
the mutation `=== 1 → >= 1` across 106 workspace tests — no fixture had a two-step plan, and the
guard was written twice (`seatStepIndex` and `seatClass`), so mutating one copy was an equivalent
mutant. Fixed by consolidating onto one exported pure decision (`agentPlanRailSeatStepIndexV1`) and a
six-case `AgentRunWorkspace.planSeat.test.ts` driven through the real admission route; the same
mutation is now 2 red there while the 106 stay green.

**Verification.** Lane's four mutation arms red and restored by sha256 (exact released args → 2 red
including cr3b's own pin; the plan-action binding; the released-params shape check; the workspace
carry-through). 117 targeted tests green; typecheck, lint, lint:imports, docs:check, ui:contract,
parity, automation checks green. **Bytes:** Agent on-demand 350.86 → 353.28 kB (+2.42, above the 2 kB
per-lane clause; escalated and **accepted**, north-star §11.16), everything else unmoved, zero eager
bytes, no new modules, no new pin. Wave gate: see the cr4 Half B entry below (one union gate).

## Canvas Reply — cr4 Half B: the run-history frames and live rewind (2026-09-03)  ✅

The agent-agnostic substrate for "undo is the consent": a run-checkpoint before-source the
Compositor holds separately from its effects snapshot and `render()` deliberately never frees (the
checkpoint fence binds window, canvas size, viewport/DPR and GL generation — deliberately not the
document revision, since a checkpoint exists so the document can move beneath it); explicit command
provenance written at the proven commit boundary and read through a function that mints nothing
(`markAgentRunHistoryCommandV1` returns `null` for a conflicting second mark); a live-rewind proof
strictly stronger than the terminal planner on command identity, an empty redo stack and per-step
re-admission under the shared execution gate; `pushProjectDocumentVersionIfCapacityV1`, a
capacity-safe Library version push that refuses at five (`version-slots-full`, atomic under a race)
instead of evicting; the taste ledger's first production writer serialized on a Web Lock with the
§3.11 verdict state machine (an observed Undo is not yet a preference); Backslash as a hold inside
Agent Run sharing `SHORTCUTS.peekBeforeEffects` with one named collision exception; and witnessed
edits projected into a "Run history" frame group inside cr1's single host ("N agent edits · undoable ·
hold to compare") whose every interaction selects a rewind target and stops. History rows carry an
"Agent edit" badge supplied to the eager panel as data through a nullable slot inside
`HistoryPanel.tsx` itself (10.1.20 forbids it importing `automationRuntime`). Eleven dated deviations;
one four-line edit outside §8 (cr1's precedence-matrix row flipped `present` and corrected its marker
to `renderTransientComparisonCheckpoint`), accepted. `libraryDb.ts` is listed under Half A in §8 but
the primitive is CR4's and Half B's by §8's own sentence — read as amended (north-star §11.16). Opus
lane, orchestrator audit; landed by fast-forward at `05be6100` after a clean rebase over cr3c (zero
shared files).

**Stop condition, decided:** the landed host has no press-and-hold audition, no group-scoped action
slot and no `disabled` descriptor member, so hold-to-compare on the chip and "Rewind to This Point…"
have nowhere to render. Decision north-star §11.16: lane **cr4-host** adds the three generic
affordances to cr1's host and wires the frames module; it runs alongside cr4 Half A.

**Verification.** Lane mutations red and restored (redo-not-empty; the frame group's `onCommit` wired
to `executeRewind` → both AX33 clauses red; `render()` freeing the checkpoint; the drawing-buffer size
guard; draining `unresolved-applied`); orchestrator mutant "the capacity push admits a sixth version"
→ 2 red, restored by sha256; HistoryPanel carries no agent literal of its own (grep clean). §10.2
regression group 6/6 green, 14 focused files green, typecheck / lint / lint:imports / docs:check
green. **Bytes:** entry 285.09 → 285.87 (+0.78), boot 511.12 → 511.97 (+0.85), install-precache
1112.71 → 1113.73 (+1.02), Agent on-demand +0.41 (three modules — `agentRunLiveRewind`,
`agentInstantSurfacePort`, `AgentInstantRunHistoryFrames` — are not emitted until Half A mounts
them; expect the rest then), non-Agent unmoved; shape guard clean, precache root set unchanged.
Wave gate over the union tree at `05be6100`: typecheck, lint, build and both byte gates green (entry 285.88, boot 511.98, install-precache 1113.75, Agent on-demand 353.76 kB, WASM allowlist clean); agent config **99 passed** (cr3c's plan-seat scenario included, run for the first time here); `chromium-desktop` **106 passed** (the baseline Project Mission focus race did not recur this run). Landed in order, cr3c at `ea805288` then Half B at `05be6100`.

## Canvas Reply — cr4-host: the three chip-host affordances (2026-09-03)  ✅

Closes cr4 Half B's stop condition (north-star §11.16). cr1's single `AgentCanvasReplyControls`
grows exactly three optional, generic affordances — a per-group `hold` (250 ms press on the trigger,
pointer captured at pointer-down, `onHoldEnd` exactly once across pointerup / pointercancel / lost
capture / blur / hidden tab / keyup / unmount, and a hold never fires `onClick` or `onCommit`), a
per-group `action` rendered as one labelled button in both presentations and scoped fail-closed to
that group's selected frame, and `disabled` on a frame descriptor (rendered, `aria-disabled`, stepped
over by the arrows, never committed) — with no agent word, no CR4 identifier and no registration
API. Half B's frames module consumes all three: the hold auditions the run-checkpoint before-source
and every end restores current pixels; "Rewind to This Point…" is a two-press confirmation whose
second press calls a caller-supplied `onConfirmRewind` (the live-rewind proof stays Half A's, in the
file this lane may not touch); boundary frames set `disabled` instead of refusing inside their own
`onCommit`, one enforcement point so the guard is provable. §3.12's copy relocation into `copy.ts` is
complete. Ten dated deviations across the cr1 and cr4 specs (the matrix takes an entry point, not a
row; pointer capture at pointer-down; a held Space/Enter suppresses native activation for the press;
`description`/`onDismiss` added to §11.16's action shape). Opus lane, orchestrator audit; landed by
fast-forward at `1c45180b` after a clean rebase over the same-day north-star commits.

**Verification.** 29 host + 15 frames + 29 AX33 cases green; 66 files / 694 tests over the three
touched directories; every gate but Vitest-full and Playwright green in the lane. Lane mutations
3-red each and restored by sha256 (a hold that commits; a committable disabled frame; a first press
that confirms); orchestrator mutant "drop the pointercancel release path" → 2 red (the host case and
AX33 clause 6's one-destination pin), restored. Wave gate over the rebased tree: agent config
**99 passed** (7.4 min; `chromium-desktop` not re-run — the lane touched no eager editor file). **Bytes:** Agent on-demand 353.77 → 354.67 kB (+0.90 of 430), everything
else unmoved, zero new modules, roots or pins. **Handed to Half A by name:** `selectedCheckpointIndex`,
`onReleaseCheckpoint`, `onConfirmRewind` on the frames module, the host's `selectedFrameId`, and the
run-history group in `frameGroups`. **Handed to the RENAME/helper lane:** seven browser scenarios
(Half B's four plus a hold ended by `visibilitychange`, a held Space/Enter that auditions without
opening the listbox, and a press released off the chip that still ends the hold).

## Canvas Reply — cr4 Half A: the keyless "Instant" posture (2026-09-03)  ✅

A session-only, exact-local-planner Instant posture (ADR 0070, Accepted) now waits for a
capacity-safe Library restore point before each four-edit child window — `admitsAgentInstantWindowV1`
admits only `runSource === 'local-planner'` with a minted restore proof, and any persisted `ask`
policy on an admitted class makes Instant unavailable outright (`persisted-ask-not-overridable`);
persisted Block is absolute. Provider and Ask consent are unchanged and byte-identical (the two
consent sentences in `copy.ts` untouched). The posture control is a radiogroup plus "Run Instantly"
before the goal; the fork in `AgentRunWorkspace.tsx` skips Prepare and the checkbox, auto-mints the
five ADR 0010 classes for the child window, auto-approves plan-listed inspect reads, keeps Keep from
`setStage('finished')`, marks each witnessed commit through Half B's provenance, and settles the
ledger (`kept` only on explicit Keep or the next unrelated commit; `undone` only on an observed undo
of the agent's own entry). The restore coordinator threads the atomic capacity reason so a race-time
refusal reports `version-slots-full`; `libraryStore.pushDocumentVersionIfCapacity` is the wrapper.
Half B's frames, cr4-host's `hold` / `action` / `disabled` and the live-rewind driver are wired by
name (`selectedCheckpointIndex`, `onReleaseCheckpoint`, `onConfirmRewind`). Twelve dated deviations,
two flagged and accepted (north-star §11.21): 25 additive lines in `AgentRunDecisionRegion.tsx` as
the frame-group seam, and the host's missing mount point during an admitted window, which is lane
cr4-mount. Not built, by ADR 0070's own words: automatic child-window re-admission (a fifth proposal
falls back to Ask; Keep + Run Instantly reaches the next window) and plan-less inspect reads, which
still pause. Opus lane, Opus e2e fixer, orchestrator audit; landed by fast-forward at `838970c2`.

**Verification.** §10.2 regression group 6/6 green; 20 focused files green including the four new
ones (26/16/11/8); every `npm run verify` step green in the lane. Lane mutation arms on the admission
guard (run-source and restore-proof spellings) 22 and 16 red, restored by sha256 — with a finding
worth keeping: the spec's `perl` mutation script is not global, so a literal quoted in the guard's
own doc comment absorbed the substitution and the mutant survived until the comment was reworded;
literals under mutation must be unique in the file, comments included. Orchestrator mutant "a
persisted Ask no longer refuses Instant" → 1 red, restored. **Bytes:** Agent on-demand 354.68 →
363.52 kB (+8.84, of which +1.21 is Half B's frames and port emitted for the first time and the
rest Half A's posture plus Half B's live-rewind proof), boot +0.38, install-precache +1.10
(`libraryStore`'s wrapper), all fences green, shape guard clean, precache root set unchanged;
above the 2 kB clause, escalated and **accepted** (north-star §11.21). **What the first gate found (both code, neither test):** the run coincided with a macOS media-analysis daemon
at 118 % CPU (both suites three times slower); eight of ten failures pass alone and are load timing, two
persisted on this tree only. (1) The Instant posture mounted on a *provisional* keyless resolution: with a
provider source offered, `resolveAgentRunSourceV1` answers local-planner before the companion probe replies,
so the 245 px fieldset flashed into what became a Gemini intake and at 390 × 720 pushed the goal under the
fold, failing the landed first-screen pin at `agent-run.browser.spec.ts:1169` on its `scrollTop === 0`
clause. Instant is now absent for every frame in which the seat is not proven keyless (a new unit case pins
both sides of the fork). (2) The "Ask before each edit" exit revoked the window but not the consent the
gesture bought — `runInstantly` writes the ordinary consent state because for that window the gesture is
the consent, and the exit left it standing, so Ask resumed reading "Refresh Exact Preview"; the exit now
routes through `invalidatePreviewAuthority` when nothing is mid-flight (jsdom cannot produce a preview, so
only the browser spec can hold this). The fixer stalled after committing; the orchestrator finished its
audit: mutant "mount Instant on the provisional seat" → 1 red (unit); mutant "the exit no longer clears
consent" → the browser scenario red; both restored by sha256. Wave gate over the repaired tree at
`838970c2`: agent config **104 passed** (the five Instant scenarios run for the first time), `chromium-desktop` **106 passed**, both at normal wall clock once the load had eased.

## Canvas Reply — cr4-mount: the host renders for a live run-history group (2026-09-03)  ✅

Closes cr4 Half A's flagged blocker (north-star §11.21). cr1's single `AgentCanvasReplyControls` host
now renders for a live run-history group as well as for a pending review, so during ordinary Instant
work the filmstrip, cr4-host's hold-to-compare and the two-press rewind have a host on screen. The seat
is gated on the same proof Half A's posture is (`instantAvailability !== null`), a live grant, and at
least one witnessed edit — a window that applied nothing shows no group and no host. Its primary is
**Keep**, wired to `settleInstantWindowKept()`, the four statements extracted byte-for-byte out of
`keepReviewedResult` so there is one settlement path and not two; `Back to Review` renders only while a
review is pending; Half A's "Ask before each edit" exit is the third control. `copy.ts` crossed ADR
0068's 1,500-line threshold and received its SECTION MAP header and eight banners in their own commit.
The chip-host occupant matrix is a six-state executable table in the wiring contract test; AX33 gains
clauses 7 and 8. Seven dated deviations, one of them a live blocker decided the same evening: **the peek
strip is unreachable on this seat** — peek is requested only by the canvas-reply owner registration, so
Keep / Back / exit are supplied to the host and render nowhere on a phone; north-star §11.22 gives cr1's
peek registration a second owner kind, lane cr4-peek. Opus lane, Opus e2e fixer, orchestrator audit; landed by
fast-forward at `776310c3` after rebases over the two isolation-scan repairs.

**A pre-existing red this lane surfaced:** `agentRunRollback.test.ts › human-gesture isolation` had been
red on main since cr4 Half B landed (`05be6100`) — the live-rewind source names `agentRunRollback.ts`
in its header comment, the scan is textual, and every lane since ran targeted vitest only. Reproduced
at base in a throwaway worktree by the lane; allowlisted on main by the orchestrator with the
justification (no import, no port; the workspace's `onConfirmRewind` seam drives the single port) at
`84c8f6c4`. The full serial Vitest run this gate restored then found a second one: `agentEditCritic.test.ts`'s
critic isolation scan, red since cr3b (`3f83b6e1`) because cr3b's CanvasView boundary test names the
critic in its list of modules CanvasView must never import; allowlisted with that justification at
`ad4b1678`. 13,227 tests green after both. The lesson is written into the lane preamble (five textual
scan suites are mandatory for any Agent Run lane) and into this gate: every wave gate runs the full
serial Vitest suite again, not only the lanes' targeted files.

**Verification.** 97 tests across the five touched suites plus 144 in the neighbouring Agent Run
suites green; all eleven `verify` steps green in the lane. Lane mutation arms 1–2 red each and
restored by sha256 (the zero-edit seat; the pending-review precedence; the absent Back to Review).
Orchestrator mutant "the seat ignores the keyless proof" survived 10 tests and is recorded as an
**equivalent mutant**: a live Instant grant cannot exist unless `instantAvailability` was non-null when
it was minted, so the other conjuncts already carry the proof and the guard is defence in depth.
**Bytes:** Agent on-demand 363.53 → 364.02 kB (+0.49 of 430); entry, boot and install-precache 0.00;
no new module. **What the browser found (the lane's own never-run scenario; both product, plus one fixture):** an admitted
Instant window never dispatched anything — `runInstantly` awaited the preview and then called `run()` from
the closure built before the preview existed, so every guard was true except `reviewedPreview`, and "Run
Instantly" saved a restore point, prepared a preview, wrote consent and applied nothing (jsdom cannot
produce a preview, so the unit suite passed either way); and with dispatch restored, §3.11's foreign-commit
watchdog revoked the window on its own first edit, because a command reaches the undo stack before the
mutation-checkpoint boundary marks it. `runInstantly` now arms the exact generation it prepared and a
sibling effect spends it one render later under `canRun`; the observer latches an in-flight arrival and
takes the verdict at the flight boundary (still-unmarked at flight end still revokes). The fixture's goal
was one the local planner refuses; it now sets the active layer's opacity. The fixer also flagged from
source that the grant's `documentGeneration` fence makes a window one edit long, not four — north-star
§11.23, lane cr4-window. Fixer mutations red and restored (dispatch reverted to the closure call; latch
removed; zero-edit gate dropped — the last now caught in the browser); orchestrator browser mutant "the
armed generation is never spent" → the scenario red, restored by sha256. First wave gate over `c4f28c36`:
full Vitest 13,226 green + the critic-scan red above, agent config 104/105 (this scenario), desktop
106/106. Second wave gate over the repaired tree at `776310c3`: full serial Vitest **13,227 passed**, byte gates green (Agent on-demand 364.19 of 430), agent config **105 passed**, `chromium-desktop` **106 passed**.

## Canvas Reply — cr4-peek: the peek substrate learns the run-history owner (2026-09-04)  ✅

Closes cr4-mount's handed-up blocker (north-star §11.22). cr1's phone-peek registration now carries an
owner **kind** (a discriminated union; the run-history member is `{ kind, ownerToken, active }` and
deliberately carries no verb — a second route to the settlement path would be a decision surface
outside every scan guarding the first). An admitted Instant window holding at least one witnessed
edit asks for the peek strip through exactly the rule that decides whether the seat exists at all
(`agentInstantCanvasReplyHostV1`), so on a phone `Keep` is a labelled press for the first time and the
"Ask before each edit" exit rides beside it; a pending review always outranks a settled window
(`agentWorkspacePeekOwnerV1` decides by kind, never by registration order), which makes §11.21's
"`Back to Review` only if a review is pending" true by construction. The Shell holds one registration
per kind instead of one slot, because a proposal arriving inside a live window would otherwise
silently evict the seat (ADR 0070 decision 2's fifth-proposal fallback). Peek entry, exit, focus
hand-back, the re-entry guard and the 375-px geometry stay cr1's; two additive sibling effects give
this seat the focus rule cr1's `status !== 'showing'` clause cannot see. The chip-host matrix gains a
`stripOwner` column; AX33 gains clause 9. Eight dated deviations across the cr1 and cr4 specs,
including one read the orchestrator accepts: the desktop scenario keeps its two `toHaveCount(0)`
assertions with their meaning narrowed (the desktop half is true and is clause 4's echo), and the
positive 375 × 812 scenario is added beside it. Opus lane, Opus e2e fixer, orchestrator audit; landed by fast-forward at `2116b813`.

**Verification.** Six textual scan suites 127 green; 65 workspace, 11 Instant, 33 host and 158
layout cases green; every `verify` step green in the lane. Four lane mutation arms killed and restored
by sha256 (kind precedence; the Shell's unregister; the seat gate; a verb added to the run-history
owner → AX33 clause 9). Orchestrator mutant "the Shell is a single slot again" **survived** 53 tests: with a single slot every
standing arrangement looks identical, and the eviction the per-kind registry exists to prevent is
observable only on a departure — the later arrival overwrote the earlier, and the leaver's cleanup then
empties the slot while an owner that never left still holds the strip. The fixer added both departure
orders to `AgentWorkspaceShell.test.tsx`; the same mutation is now 2 red, restored by sha256.
**Bytes:** entry 0.00, boot 0.00, install-precache +0.06, Agent on-demand +0.16 (364.34 of 430),
non-Agent +0.01; no new module. **What the browser found:** the phone scenario's substrate held on the first run — peek entry, the
non-modal render with the review column inert, the strip's three slots, focus on the peek host, the
hand-back to the decision heading, the settlement. The failure was the last assertion: Keep's
acknowledgement is destroyed 22 ms after it appears, because `checkpointStatus` is one shared
`role="status"` line and Keep's own receipt re-fires the safe-boundary auto-checkpoint, whose sentence
ends "nothing in your document changed" — a pre-existing defect that costs the desktop result-card Keep
its confirmation too (north-star §11.24; fixed in cr4-window). The scenario now installs a
MutationObserver on quiet ground before the press and asserts the acknowledgement was emitted
(`expect.poll`), plus a durable discriminator (the posture stays Instant, where the exit flips it to
Ask); deleting the acknowledgement turns it red. First gate over `616bfcc5` (copied `node_modules`):
full Vitest 13,248, byte gates green, agent config 105/106 (this scenario), desktop 106/106. Second gate
over the repaired tree at `2116b813`: six scan suites plus the two touched unit files **160 passed**; agent config **106 passed** (the phone scenario included); `chromium-desktop` not re-run — no product source changed after its 106/106.

## Canvas Reply — cr4-window: an Instant window applies four edits, and Keep keeps its confirmation (2026-09-04)  ✅

North-star §11.23 named one defect — the grant's `documentGeneration` fence, fixed at admission, refused the
window's second proposal — and two more sat in front of it, both measured in Chromium: a grant is minted
fenced to the goal before any ADR 0013 plan exists while Half A's digest carried the plan's cursor, so the
window refused its own *first* plan step; and Instant's relief arm was short-circuited out of evaluation on
every plan run (every plan step is plan-deferrable, `||` stops early), so no child-run latch, no mark, and the
§3.11 observer revoked the window over its own first edit. The fences now re-arm where the proof is —
generation at the mark (`advanceAgentInstantGrantGenerationV1`), plan identity once at the approval
(`advanceAgentInstantGrantPlanFenceV1`, digest `runId:proposedAtMs:teardownCode`) — the window is asked first
among the relief sources with the ADR 0014 policy guard still leading, records its answer for the mark, and
arms the preview for its own next plan step so nothing pauses between its edits; an exhausted window hands
the ordinary consent surfaces straight back. The only route to four edits over one admission is a multi-step
keyless plan (`planSteppedLocalTurn`); a plan-less goal is one proposal and a new goal is a new child run.
**§11.24 fixed too:** decision acknowledgements have their own `role="status"` channel the auto-save never
writes (22 additive lines in `AgentRunStreamRegion.tsx`, accepted — the brief named the wrong file; ordering
the receipt first cannot work because both setters batch into one render and the effect fires after its
commit), so both Keeps keep their confirmation and cr4-peek's phone scenario asserts persistence again. Nine
dated deviations plus the ADR 0023/0061 reading (north-star §11.25). Opus lane (the one lane allowed to run
Playwright, with a copied `node_modules`), orchestrator audit; landed by fast-forward at `b969ef3e`.

**Proven in Chromium:** four keyless edits in one window over one restore point (a four-clause ADR 0027
synthesis, one `Approve Plan` press, the group reading "4 agent edits · undoable · hold to compare", undo
depth 4); the fifth refused and, taken through its fallback, unmarked and window-ending; a hand edit
mid-window still revoking; the whole `instant-local` spec (10) and the whole agent config (109) green in
the lane. Five lane mutation arms red and restored by sha256 (the generation advance; the foreign
predicate; the mark's admission gate; the plan fence; Keep back on the shared status line). Orchestrator
mutant "the generation advance accepts a mark from another document" → 1 red (`refuses a generation the mark did not produce`), restored by sha256. Six textual
scans plus touched units 202 green; every `verify` step green. **Bytes:** Agent on-demand 364.35 → 364.70
(+0.35 of 430), everything else unmoved, no new module. **Handed up:** an Instant run writes two Library
versions (ADR 0070 decision 3 says one) — lane cr4-restore; AX26's `tightenAgentRunPlanEvaluationV1` has no
consumer; no `Edits N/4` surface exists (the group label is the counter). Wave gate over the rebased tree
at `b969ef3e`: full serial Vitest **13,258 passed**, byte gates green (Agent on-demand 364.73 of 430), agent config **109 passed**, `chromium-desktop` 105/106 — the one failure, `projects-responsive.home-library.spec.ts:61` (Project Hub at phone widths), passes 2/2 alone on this tree and 2/2 alone on main: an in-suite timing flake in a file this lane never touches, recorded, not fixed here.

## Canvas Reply — cr4-restore: one restore point per Instant run (2026-09-04)  ✅

Closes ADR 0070 decision 3's "exactly one editable Library version" (north-star §11.25). An Instant run
wrote two — §3.3's awaited admission and AX21's ordinary per-run-id trigger, measured stable at +2 by
cr4-window — spending two of the five capacity slots per run. The trigger now recognises the version its
own run's admission already minted (the workspace publishes the admission proof behind a
`readAdmittedInstantRestorePoint(runId)` whose claim is taken once; the trigger proves the document half
itself against the live document's tracked Library ref) and mints nothing; every non-Instant run is
byte-identical and still saves its own single version. The lane found a second face of the same defect
nobody had measured: on a one-edit window the duplicate mint often refuses `capture-failed` mid-window
and tells the operator a protected run is unprotected — adoption cures both, the notice now names the
version that exists. The §11.25 ADR 0023/0061 reading (the count governs; a "fresh visual-preview
requirement" is one the window did not itself arm) and ADR 0070's decision-3 clarification are written
as dated blockquotes. Five dated deviations, one an accepted fourth `run/` file
(`AgentRunHistoryRegion.tsx`, the actual mount owner, one optional prop). Opus lane (Playwright in-lane
with a copied `node_modules`), orchestrator audit; landed by fast-forward at `0668072b`.

**Verification.** Proven in Chromium: exactly one new version after a one-edit and after a four-edit
Instant window, exactly one after an ordinary consented run; the `instant-local` spec 12 green in the
lane. Lane mutation arms red and restored by sha256 (the trigger mints anyway → `Received: 2`; the
branch widened to skip ordinary runs → the ordinary pin red, the Instant one green — clean isolation).
Orchestrator mutant "any run id may claim the admitted restore point" → 1 red (`publishes the admission's one version to the first run that asks, and to no other`), restored by sha256. Six textual scans 127 green; 207 touched/adjacent unit cases
green; typecheck, lint, lint:imports, docs:check green. **Bytes:** Agent on-demand 364.73 → 364.94
(+0.21 of 430), install-precache +0.04, entry and boot 0.00, no new module. Wave gate over `0668072b`:
full serial Vitest **13,265 passed**, byte gates green (Agent on-demand 364.94 of 430), agent config **111 passed**, `chromium-desktop` **106 passed**. This closes the cr4 train: Half B, Half A, host, mount, peek, window, restore.

## Canvas Reply — the RENAME lane (2026-09-04)  ✅

The canonical e2e helper now states its seat: `prepareAndRunProviderGoal` (11 provider call sites in
`agent-run.browser.spec.ts`, body unchanged — its third statement ticks the direct-provider consent
checkbox) and `runInstantLocalGoal` (9 call sites reaching 13 scenarios in
`instant-local.agent-run.browser.spec.ts`; it chooses local-planner, waits on the admission settling and
asserts neither consent surface exists), so a keyless regression can no longer hide inside a green
provider suite. cr4 §1.14's "82 expectation changes" was falsified by measurement: the 87-file inventory
(the 85 plus two the cr4 train added) ran 1,448 tests green before the lane touched anything, because
Half A shipped provider and Ask consent byte-identical; the seat ambiguity is closed once — the helper
split and AX33 clause 10 (the checkbox has one suppression condition, `admittedInstantChild`) — rather
than restated 87 times. AX33's scan list is exhaustive at 15 surfaces (29 → 49 cases): the consent
checkbox's own file, the Instant gesture, cr3b's rail with ADR 0069's carve-out bounded to three declared
routes, the plan board and the centaur card. The program's final copy pass found two hand-copies of one
refusal sentence (now one constant, no rendered byte changes), a status channel that had escaped the
inline-sentence scan for a whole landing (`setDecisionStatus`, now scanned with a usage-derived coverage
test), and six of eight `copy.ts` SECTION MAP banners buried inside the doc comments that follow them
(the guard now reads comment ranges from the parse tree). Five of Half B's and cr4-host's seven prose
scenarios are now code; **Half B's Backslash hold is refused and handed up — dormant in the product**
(the workspace never supplies its gate or handlers and binds key-up nowhere; north-star §11.26, lane
cr4-hold). Seven dated deviations in the cr4 spec and a helper-name note in seven other specs. Opus lane,
orchestrator audit; landed by fast-forward at `7ff4b3bf`.

**Verification.** 87 inventory files 1,448 green; `src/ui/automation/agentRun/` 122 files 1,395 green;
six textual scans 141 green; typecheck, typecheck:scripts, lint, lint:imports, docs:check green. Seven
lane mutation arms killed and restored by sha256 (the seat gate; an uncaptured pointerup on the rail;
Run Instantly on `onPointerUp` → 2 red; a hardcoded sentence in `setDecisionStatus`; a banner back inside
a doc comment → 3 red; the section-map header row deleted; the verb table relabelling Keep).
Orchestrator mutant "drop `setDecisionStatus` from the inline-sentence scan" → 1 red (`scans every setter that is fed from these tables, so no channel escapes it`), restored by sha256. **Bytes:** Agent on-demand 364.94 → 364.93 (the
de-duplication, the only bundled change), everything else unmoved. First wave gate (copied `node_modules`) over `76624725`: full Vitest 13,291 green, byte gates green
(Agent on-demand 364.91 of 430), `chromium-desktop` 106 green, agent config 114/116 — the two reds were
two of the five new scenarios, both **test bugs** proven in Chromium by the fixer: the chip sits below
the fold of the 1000-px viewport and `boundingBox()` neither scrolls nor complains, so the raw press hit
empty viewport (fixed by gating the press on `hover()`); and Playwright cannot background a tab
(`newPage()` + `bringToFront()` occludes nothing; the emulation command does not exist), so the
visibility transition is now driven honestly — the properties overridden before a bubbling
`visibilitychange`, deleted afterwards — with the pointer still physically captured. No product change;
cr4-host's contract is confirmed by two browser mutations (delete the `visibilitychange` listener →
red; delete `setPointerCapture` at pointer-down → the audition strands on the canvas, exactly the
failure cr1's §11.16 deviation predicted). Second gate over the repaired tree at `7ff4b3bf`:
agent config **116 passed** (all five new scenarios green on their second run).

## Canvas Reply — cr4-hold: the Backslash hold goes live (2026-09-04)  ✅

Closes the dormancy the RENAME lane refused to paper over (north-star §11.26): cr4 Half B's Backslash
hold had a keymap entry, a release resolver and hook members that nothing supplied, so the keystroke
resolved to nothing on every seat. The Instant fork now supplies the gate (`instantGrant !== null` — the
checkpoint is released with the grant that owns it, so the specced second conjunct is entailed and was
dropped rather than shipped as unmutatable dead logic), both hold handlers routed through the **same**
audition port the chip's press-and-hold uses (`auditionInstantCheckpoint` / `releaseInstantComparison`),
and `onKeyUp` bound beside `onKeyDown` on the surface root; blur, a hidden tab and unmount already ended
a hold exactly once and are now reachable. The keymap's text-field exemption governs unchanged. AX33
gains clause 14, which pins the held key to audition-only *and* pins the supply site as text — the cheap
guard that was missing when the hold went dormant. Five dated deviations, one a measurement: a real
`window` blur is unobtainable in Playwright (0 blurs on the opener behind `bringToFront()`), so the
scenario drives the notification with the key genuinely down and the trailing `keyboard.up` real. One
recorded coverage gap: no case holds over an exhausted window (still live by construction). Opus lane
(Playwright in-lane, copied `node_modules`), orchestrator audit; landed by fast-forward at `72ae1169`
with the `CHANGELOG` row the lane could not write.

**Verification.** Two browser scenarios green on the first attempt; the whole `instant-local` spec 19/19
in the lane. Lane mutation arms red and restored by sha256 (`onKeyUp` unbound → both scenarios red; the
gate always true → the no-window unit case red on `defaultPrevented`, the gate's own observable, since
the audition also refuses without a grant). Orchestrator mutant "the key's hold-start no longer auditions" → 1 red (`shows this window's before-source while Backslash is held, and restores on release`), restored by sha256. Six textual scans
plus touched units 287 green (AX33 49 → 51); every `verify` step green. **Bytes:** Agent on-demand
364.93 → 364.95 (+0.02 of 430), everything else flat or down, no new module. Wave gate over `72ae1169`:
full serial Vitest **13,296 passed**, byte gates green (Agent on-demand 364.94 of 430), agent config **118 passed**, `chromium-desktop` **106 passed**. The cr4 train is closed: Half B, Half A, host, mount, peek, window, restore, hold; the five `CHANGELOG` rows for the whole train land with this entry.

## Canvas Reply — cr6 Cut A: Look, the photo points back (2026-09-04)  ✅  ·  Cut B → CR6b ⬜

A gesture-only **Look** at the blank idle keyless Agent Run intake, after the primary action and before
Plan Mode (north-star §11.17's door), keyless-seat only and absent until the seat is proven keyless (the
same proof cr4 Half A's posture uses, so the landed first-screen pin holds). It loads the reserved
`agent-look` root only after a human Look gesture — document-open issues no fetch — and before an edit
takes nine sequential 3,640-sample rect reads plus one 32,768-sample whole-document baseline (65,528
pixels for the batch) to produce at most three local findings (clipping, colour cast, low contrast),
drawn on the photograph through a new agent-agnostic transient marks layer in CanvasView's graph
(`TransientCanvasMarksOverlay`, `transientCanvasMarkPainters`, a narrowable readback cap). A finding
auditions through cr1's one transient-document slot and approves `editor.image.auto-levels` /
`auto-contrast` / `auto-white-balance` only after a separate gesture, with one exact witness and one
mutation checkpoint; findings retire with the frame they measured. ADR 0072 minted Accepted
(2026-09-03, decision 8 carrying the "accepted but unimplemented" note for Cut B), manual and
accessibility sections, a CHANGELOG row, thirteen dated deviations. **Cut B stopped as CR6b** under the
spec's §3.1 split: Cut A's shared `agent-lazy` charge is +0.92 kB, and adding only Cut B's
connected-component pass took it to +2.13 kB against §11.17's 2.00 kB stop — irreducibly shared, since
its only caller is the checkpoint-diff group CanvasView reaches dynamically — after the available
de-duplication had been spent (the copy module moved behind the root, −0.86 kB); north-star §11.27
accepts CR6b at that charge as a later lane. Opus lane, orchestrator audit; landed by fast-forward at
`3539492e`.

**Three defects only a real browser could find** (the lane drove the flow by hand in Chromium, which
lanes may do; Playwright it may not): the ports hook rebuilt on every identity change of CanvasView's
actions object — including the re-render Look's own approval causes — so Look silently took a second,
ungestured ten-read batch (pinned to the mount); the same rebuild ran the unmount teardown and bumped
the generation the Look check's answer waited on, so an operator saw an edit land and never learned
whether it matched; and the post-commit focus fall overwrote the kept sentence. Each fixed and pinned
by a regression test. **A registration gap:** `agent-look` was reserved in all four registration files
and the emitted-root map yet had no `manualChunks` dispatch arm, so its first pinned module landed in
install-precached `assets/` until the static-import gate caught it; the lane added the arm, and the
orchestrator closes the class on main (north-star §11.27).

**Verification.** 137 focused tests across eleven files green; six textual scans 143 green; every
`verify` step green. Lane mutation arm A (commit the staged fix at the end of the audition — one-press
Look-and-Apply, which ADR 0072 §10 refuses) red and restored; arm B found the spec's named case to be an
**equivalent mutant** (`executeExactAgentDocumentCommand` refuses a copied source independently) and
replaced it with the two non-equivalent guards (a parameter fingerprint that moved under the audition —
the mutant commits; a revoked binding), 4 red together; three more on the browser-found fixes.
Orchestrator mutant "remove the `stale-source` refusal alone" **survived** 14 tests and is recorded as an equivalent mutant over layered guards: `executeExactAgentDocumentCommand` refuses the same copied source downstream, which is precisely the layering the lane's arm B documented (both guards together → 4 red; the fingerprint guard alone → red and the mutant commits). The property that matters — no execution on a stale source — is held by the pair, not by either line. **Bytes:** entry 285.86 → 287.29 (+1.43), boot 512.34 →
513.79 (+1.45), install-precache 1114.86 → 1116.35 (the marks layer; inside §4.9's measured eager
rule), Agent on-demand 364.93 → 373.84 (+8.91 = the 7.98 kB `agent-look-lazy/` root + 0.92 shared),
non-Agent unmoved; every fence green, shape guard clean, precache root set unchanged. **What the first gate found** (full Vitest 13,423 green; byte gates green; desktop 106 green; agent
config 121/124 — three of the six blind Look scenarios): one test bug (the "no provider request"
filter matched the dev server's own module URLs, `…/provider/openaiBrowser.ts`; it now matches
cross-origin or non-probe `/__gimpshop/` routes, proven live by deleting the probe exclusion) and
**four product defects on the phone path**, each fixed and pinned: a tap leaves a mouse cursor, and
when Look's findings render where the door was, Chromium re-hit-tests and fires `pointerenter` with no
`pointermove`, auditioning a finding nobody chose (hover now rides `pointermove` at both sites); the
same press that created an audition then committed it on `click` — the one-press "Look and Apply"
ADR 0072 §10 refuses (`transientCanvasMarkPressActivatesV1`: a press may not resolve its own
audition); peek's inert column read as a departure and revoked the audition 110 ms after it began (an
inert ancestor is an imposed blur); and Cancel focused `document.body` because the door's button was
unmounted when the focus call ran. The fixer flagged a design gap — two findings in one cell draw one
pin, so the covered one has no touch target — decided as CR6b's de-collision rule (north-star §11.28).
Fixer mutations red and restored (five arms); orchestrator mutant "a press born of its own audition
activates" → 3 red (the pure press rule, the overlay pin, the findings row), restored by sha256. Second gate over the repaired tree at `3539492e`:
full serial Vitest **13,435 passed**, byte gates green (Agent on-demand 373.97 of 430), agent config **124 passed** (all six Look scenarios), `chromium-desktop` **106 passed**.

## Canvas Reply — cr7: Circle It (2026-09-04)  ✅

Landed as one union of two lanes under north-star §11.29 (a seam and its consumer in one landing).
**cr7 (Opus, no browser):** Cut 0's lease-keyed transient resource plane (`transientResourcePlane.ts`,
CR7's one additive CanvasView/CanvasActionsContext seam — the plane's only store touch is three reads of
`resourceBridge`, and it calls none of the commit paths, pinned by the wiring contract); ADR 0073
Accepted (2026-09-03); Cut 1's substrate — the inert plan, a one-use capability, the duplicate executor,
the reviewed-mask executor whose mask is read *back* and digest-compared before anything commits (a
bridge that corrupts one texel commits nothing — the guard that separates it from the shipped
metadata-only mask executor), the three-stage coordinator with one mutation checkpoint per stage, the
keyless fence at the two conditioned policy sites (a live read, never a literal: a plan alone never
suffices), `agentSelectionInspectionPair`, `CircleItReviewStrip` with its copy, AX33 clause 14 — and
seven dated deviations; it then refused the planner routing and the workspace mount without a browser
and stopped, correctly, at a cut boundary. **cr7b (Opus, Playwright in-lane from cr7's tip):**
the reviewed-region route in `agentLocalPlanner.ts`
(the keyless planner's ordinary `add_adjustment` proposal over a live selection compiles to the inert
plan; the *unchanged* policy is asked about the compiled call), the exact-preview preparation (cr1's
Document lease plus Cut 0's plane, in that order) and the `AgentRunWorkspace.tsx` mount; the lexicon's
document-target adjustment rebound to the reviewed raster (the lexicon emits only `target:
'document'`, so without the rebinding the composite is permanently unreachable); the parity re-tier of
`select.subject` / `select.background` → `reviewed-local` (423 decisions, exactly §7's two-row shift);
`CircleItReviewStrip` portalling its own controls into the peek host (the shared chip is asserted to
have one owning module outside §8); and **two defects in the shipped mask readback that no unit test
could see**: `readMaskPixels` returns RGBA8 with coverage in R, not a packed plane, and its rows are the
reverse of the uploaded rows (measured on 1600 × 1000: 113,202 differing bytes direct, zero
row-reversed) — stage 2 had refused `mask-readback-mismatch` on every real run while every unit stayed
green, because cr7's two fake bridges returned a shape the real one never produces. Fixed in
`reviewedMaskReadbackAlpha8V1`; both fakes now return the shipped shape. The same flip lives in the
shipped `selectFromActiveLayerMask` (Mask → Selection appears vertically inverted), reported as a task
outside this program. cr7b stopped at the Cut 1/Cut 2 boundary (an unaccepted byte breach must not be
widened; Cut 2's ≤ 1.8 kB estimate against 2.89 kB of non-Agent headroom; Cut 3 dormant without Cut
2's host): **Cuts 2 and 3 are the tail lane cr7c** (north-star §11.30). `agentSelectionInspectionPair`
stays unwired and unemitted until cr7c wires it with its pin. Nine dated deviations (§16). Landed as
the union at `df7dd4b8`.

**Verification (cr7).** 233 tests across 15 files green; full serial Vitest on its tree 13,585 green;
every cheap `verify` step green; provider snapshots 59/59; the 54 pre-existing policy tests unchanged.
Lane mutation arms 2 red each and restored by sha256 (`selectionDigestMatches`,
`maskResourceDigestMatches`, `transientLayerIdIsUncommitted`). Orchestrator mutant "the keyless fence
names a provider source" → 2 red (`admits the composite only when the live source and the minted plan
agree`; `the keyless fence is a live read, not a literal`), restored. Bytes for the substrate alone:
entry +0.73, boot +0.73, install-precache +0.68 (Cut 0's seam, inside §6's ≤ 1.0 kB estimate), Agent
on-demand +0.29, non-Agent 0.00 (the 2.88 kB headroom preserved).
**Verification (cr7b).** 21 vitest files / 481 tests green including the six scans; typecheck, lint,
lint:imports, docs:check, ui:contract, automation, parity, build clean; the two spec files under the
agent config 76 passed in the lane (a desktop arm: exact preview, zero mutation while auditioning, three
History entries, one masked duplicate above the original, the effect only on the copy, the selection
still live, three undos back to identical; a 375 × 812 touch arm: non-modal peek, no dialog, the review
column inert, controls portalled beside the peek host at ≥ 44 px, a canvas touch resolves nothing, one
labelled press costs three steps). The three-arm mutation script red-then-green with byte-identical
restores; orchestrator mutant "the readback is read top-down again" → 5 red (every commit-path case of `executeAgentReviewedSelectionMaskV1`, including `refuses to commit when the uploaded bytes do not read back as the approved region`), restored by sha256.
**Bytes (union):** entry 288.11, boot 514.61, install-precache 1117.12 (eager flat or down), Agent
on-demand 374.28 → **381.24** (+6.96: cr7's already-audited substrate emitted now that it has a
consumer — accepted, north-star §11.30), non-Agent 229.11. Wave gate over the union at `df7dd4b8`:
full serial Vitest **13,604 passed**, byte gates green (Agent on-demand 381.22 of 430), agent config **126 passed** (both Circle It arms included), `chromium-desktop` **106 passed**.

## Canvas Reply — cr6b: Look Cut B, the photo points at what changed (2026-09-04)  ✅

The Cut B cr6 reverted, built at the charge north-star §11.27 accepted. After a witnessed **keyless** edit
(`runSourceRef.current === 'local-planner'` — the live run's recorded source, never the provisional
`effectiveRunSource`), the checkpoint diff's own two bounded sample buffers also yield at most three
8-connected components — no second render, no readback, no PNG decode, and nothing at all on a seat that
did not ask — drawn as marks through Cut A's agent-agnostic layer with captions that name the largest
honestly measured movement and never a defect; a smooth whole-image edit yields one hotspot, not three
invented zones. Activating a pin opens the shipped human-only Pixel Provenance reading with a
display-only "Agent step N · checkpoint G" marker matched on exact layer/node identity and the revision
the publication produced; any drift omits it. **North-star §11.28's de-collision rule** was rebuilt in
screen pixels after the document-space version separated the 96 × 96 fixture's two coincident pins by
4 px: marks sharing an anchor fan around it in finding order at the smallest radius whose chord is a
whole pin (22 px for two, 26 for three), and the fan translates as a whole at a canvas edge rather than
clamping one pin at a time (clamping collapsed it to 38 px). The hotspot pass sits inside
`computeAgentCheckpointDiffImage` behind an optional geometry (no geometry, no pass, no cost). ADR 0072
decision 8's "accepted but unimplemented" note became a dated implementation note. Ten dated
deviations. Opus lane, orchestrator audit; landed by fast-forward at `82f0d7f5`.

**Verification.** 58 new tests across 10 files; 270 targeted green; six textual scans 149 green; every
cheap `verify` step green. Lane mutations red and restored by sha256 (an executing hotspot activation →
the authority scan; the deleted keyless request gate → the provider-seat test; the deleted fan → 5 red);
the publication gate alone is a recorded equivalent mutant over the request gate, caught by the scan.
Orchestrator mutant "the hotspot cap is five" → 1 red (`caps the output at three however many components survive`), restored by sha256. **Bytes:** entry +0.43, boot
+0.44, install-precache +0.45 (the screen-space fan and CanvasView's activation branch), Agent on-demand
381.22 → 383.24 (+2.02, all shared `agent-lazy`; `agent-look-lazy` −0.02 as the copy moved to the
bridge), non-Agent 229.10 → **229.47** (`provenance-lazy`; headroom now 2.53 kB — cr8c's squeeze
tightens); every fence green, shape guard clean, precache root set unchanged, `vite.config.ts`
untouched. First wave gate (copied `node_modules`) over `91b2843d`: full Vitest 13,661 green, byte gates green, desktop
106 green, agent config 127/129 — the provider-seat scenario green, the desktop and phone ones red. **What
the browser found:** one product defect — Cut A's "a press may not resolve its own audition" rule had been
applied to every marks host, so on Cut B's hotspots, which never audition, every click and tap was swallowed
and the reading was reachable only by Tab-then-Enter (fixed: the rule now applies only when the host
auditions; regression test and mutation proof) — and two things outside the lane: `inspectPixelProvenance`
blocks the main thread for ~20 s on the layered sample with or without CR6b's sidecar (the shipped 64-stage
walk; a task for the owner; the scenarios carry a named 45 s budget with both measurements), and **Cut B has
no phone form** — after a keyless commit the workspace sheet is modal again and covers the photograph, every
pin is inert, and Close retires the marks; the isolation is correct, and its consequence is decided as lane
cr6c in the program's tail (north-star §11.32). The phone scenario pins that truth for now with `aria-modal`,
`inert` and `elementFromPoint`. Orchestrator mutant "a non-auditioning host's press is always its own tail" →
2 red (`activates on the first press when the host does not audition at all`; `activates when the audition came from a hover or a Tab`), restored by sha256. Second gate over the repaired tree at `82f0d7f5`: six scans plus the overlay suites 243 green; agent config **129 passed** (all three Cut B scenarios); `chromium-desktop` **106 passed**.

## Canvas Reply — cr8b: the Jobs receipt, in-transient capture, digest and session inbox row (2026-09-04)  ✅

Cut C of the critics. Jobs landed the optional `AutomationJobCriticReceipt` — a closed contract and
decoder (the eight ids in source order, `deltaBp` 0…20,000, `executionAuthority: 'none'`; unknown keys,
duplicate or out-of-order ids, more than eight combined, non-integers, negatives and any authority but
`none` rejected; receipts forbidden on pending, running, skipped and uncertain targets and settled
atomically with `finishItem` on succeeded ones only) — in-transient before/after capture inside the exact
transient lease for ordinary and adaptive targets (the after-state read at the lease's closing edge for
ordinary targets, whose export step is inside the recipe; no raw evidence persisted; an import or
inspection failure never blocks mutation, export or settlement), the one literal
`await import('@/lib/automation/agent/agentEditCritic')` in `projectBatchExecutor.ts` (the allowlist
entry and its dynamic-only assertion were the orchestrator's edit on main at `9c4aaf5b`, because two
concurrent lanes needed one guard file), the pure unsure-first eight-row digest (rank: not fully
measured → clipping → normalised excess → ordinal; categories summing to processed; an eight-row cap
with exact overflow and corruption counts), the disclosure component, the aggregate sentence appended to
the terminal status narration through one granted optional prop on `AutomationJobLiveRegion.tsx`, and
`job-critic` as a session-only notification (deduplicated, opening the exact record, clearing for the
session, never claiming waiting work — §11.19 items 5–6). Critic data is absent from adaptive decisions,
outcome grading, repair, trust, Needs Attention, retry and Put Back. Six dated deviations, pasted into the
cr8 spec by the orchestrator (the spec's rule 2 forbids the lane): the port ships `diff: null` in v1 (no
port-private checkpoint-diff capability exists — cr8c's deliverable), `metrics` flows through the
evidence identity, the ordinary-target after-state timing, the injected `thresholdBpByCriticId` (wired by
the cr8a evidence-feed lane), the two ownership grants, and the documentation group left to the
integration. Opus lane, orchestrator audit; landed by fast-forward at `eb215c96`, ahead of 8a
(north-star §11.34).

**Verification.** 28 files / 652 tests over the §10.4 list, the six textual scans and the four
registration suites; every cheap `verify` step green. Lane mutation arms red and restored by sha256 (a
static value import of the critic → the orchestrator's dynamic-only assertion; the editor-coach
precache predicate → 4 red; a finding forcing `resumeSafety: 'uncertain'` → 2 red) — and one arm that
**survived** and forced a fix: ranking `listItems` by finding count stayed green because every fixture
settled in ordinal order, so a ledger whose cleanest target is ordinal 0 and noisiest ordinal 1 was
added and the mutation now reverses it visibly. Orchestrator mutant "the receipt's delta bound is ten times looser" → 1 red (`bounds every delta to a safe integer from 0 through 20,000`), restored by sha256. A heavy-process
breach (three sweeps overlapping cr8a's suite) was reported by the lane and re-run cold. **Bytes:**
install-precache 1117.63 → 1121.76 (+4.13: 1.94 the feature, 2.33 Rollup regrouping `projectBatchPlan`
+ `projectIntentPlan` into `providerDefaults`), Agent on-demand +2.01 (the evaluator's first emission
and one small channel), non-Agent −0.01; every fence green, shape guard clean, precache root set
unchanged; accepted (north-star §11.34; headroom 4.24 kB against cr9's ≤ 1.5 kB eager cap). First wave gate (copied `node_modules`) over `f25a3b53`: full Vitest 13,726 green, byte gates green, agent
config 129 green, `chromium-desktop` 106/107 — the one red is the lane's own blind Jobs scenario
(`automation-jobs.home-library.spec.ts:1989`). **The fixer's verdict: spec debt, not a product defect** — the scenario asserted the metric outcome sentence, which `automationJobOutcomeSummary` emits only when the record carries a report artifact with metrics, and the shared fixture's job has none (the lane copied the string from another spec whose fixture does write a report); the assertion now reads the sentence the fixture produces, the "disclosure sits above the outcome" claim became a real adjacency assertion, and the "processed nothing → no disclosure, no ledger read" clause gained browser coverage; three mutations red (the disclosure moved above the outcome; the processed-zero guard dropped; laziness dropped → 7 hydration reads); the spec file 7/7; product tree byte-identical. Second gate over the repaired tree at
`eb215c96`: the spec file 7/7 under `chromium-desktop` after the repair with the product tree byte-identical to the fully gated one, so the union gate was not repeated.

## Canvas Reply — cr5a: the Fan, Cut 1 (2026-09-04)  ✅

Refusal becomes a live choice. An eligible keyless refusal now keeps its exact reason and copy while
offering two to four shipped portable Looks (a declared 24-Look union, an eight-row word table, a
`look:`-only filter that refuses unknown and cross-namespace ids without fallback) as one frame group on
cr1's host through the full-canvas transient preview path — an audition on hover or focus, a labelled
`Approve` that lands one native undo command with an `AgentMutationCheckpoint` and an exact commit
witness from `executeAgentLocalToolV1`, gated on cr1's admission lease plus the exact source witness
re-read at click time; a stale press never enters the executor and gets the honest stale sentence.
ADR 0071 minted Accepted (2026-09-03, north-star §11.18); provider seats unchanged; bare Space stays
canvas pan; `gimpshop:agentFanTaste:v1` unused until CR5c. Two readings stand (north-star §11.35): the
mount seam is a context declared in the owned lazy surface and published by the workspace, and the fan
mounts cr1's host in effective peek only (the desktop column's strip is the desktop surface; a desktop
chip seat for a settled refusal is deferred). CR5b (Spin), CR5c (the seven comparisons and taste
counters) and CR5d stay held. Eleven dated deviations. Opus lane, orchestrator audit; landed by
fast-forward at `fa537783`.

**Verification.** 19 candidate, 47 workspace (both "Make it pop somehow." pins re-pinned), 9 strip, 27
regression cases green; six textual scans green; every cheap `verify` step green. Lane mutation arms red
and restored by sha256 — with the program's standing lesson on layered guards: deleting the click-time
witness arm **survived first run** because the executor's own `expectedDocument` fence and the
controller's revocation effect cover the same case (three guards, one observable result), so the session
suite now counts executor entries through a pass-through spy over the real executor and the arm is 1 red;
and the spec's expected byte red for a static import of the barrel does not hold (the prefix pin already
routes `fan/**` to `agent-run`), so the honest guard is the source contract. Orchestrator mutant
"any namespaced id passes the look-only filter" → 3 red (`admits look ids and refuses the whole plan namespace` and two neighbours), restored by sha256. **Bytes:** Agent on-demand 383.26 → 388.47 (+5.21, all in `agent-lazy`; accepted),
eager gates flat or down, no new root; the `agentFanCandidates` pin is handed up (Rollup places it in
`agentRunReplay`, same root, same fence). First wave gate (copied `node_modules`) over `23928d1a`: full Vitest 13,720 green, byte gates green
(Agent on-demand 388.48 of 430), agent config 130/131 — the lane's `refused goal keeps its refusal and
offers two shipped Looks` scenario red, its other scenario green — and `chromium-desktop` 105/106, the one
red being the recurring in-suite Project Hub phone-width flake (passes alone on every tree; a task for the
owner). **The fixer's verdict: test error, not a product defect** — the scenario auditioned by `hover()` and then pressed Escape with focus on `document.body`; the fan's Escape lives on its own section, the same shape as the Look list's and cr1's host, which deliberately does not swallow Escape from whatever else owns it. The scenario now presses through `locator.press()` and pins the negative half (an Escape addressed outside the fan leaves the audition alone); a unit case guards the window-listener boundary that every focused-target test was blind to; two mutations red. Handed up: the fan keeps the exclusive transient slot after `pointerleave` (deliberate, per §2's blur rule; a CR5b call), and a finished keyless run drops focus to `document.body` (pre-existing, not a fan file). Second gate over the repaired tree at `fa537783`: agent config **131 passed** in the lane after the repair with the product tree byte-identical to the fully gated one; six scans plus the strip suite 160 green; the desktop project was not repeated (its one red was the recorded hub flake).

## Canvas Reply — cr8a + cr8a-feed: the critics speak on the displayed frame (2026-09-04)  ✅

Landed as one union under north-star §11.33 (a mount and its evidence in one landing). **cr8a (Opus,
no browser):** the shared projection (`agentCriticProjectionV1`), the calibration constant — the two
clipping voices ship enabled and every other voice and every Guard offer stays off until a dated,
blinded corpus says otherwise (`AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1 = false`; §11.19 item 4) — the
voice table in `copy.ts` §9 with its formatter, `CriticFrameVoices`, the one narrow
`TONE_BANDING_TRIGGER_BP` export from the critic, the classified isolation scan
(`CR8A_CRITIC_REFERENCES`, the reviewed-four ceiling declared), ADR 0074 Accepted (a new record
clarifying ADR 0009's narration boundary; 0009 now points at it), and the host mount as one additive
optional prop `frameMeasurements` plus one `aria-describedby`. Three deviations stand (§11.33): the
adapter gains `codeOrder` because declared order without `Object.keys` needs it; `formatCriticVoiceV1`
takes the finding, not `(code, magnitudeBp, runtime)`, because the spec's arity would have invented a
severity §2.1 forbids; and a displayed run-history frame gets readings and **no control at all**,
because §3.3's premise that history frames have no `onCommit` is false in source. **cr8a-feed:**
the mount stopped being inert. `AgentRunWorkspace.tsx`
measures the ONE frame CR1's host is displaying and supplies 8a's optional prop at the decision
region's proposal and plan seats: the committed half through the shipped store-bound `inspectImage`
against the review's own source document (cached per document identity), the speculative half
through cr3b's displayed-frame readback — the consumer that seam's own docblock names — with the
critic's own inspection groups fetched across 8a's memoised dynamic edge, so the workspace names no
threshold, metric or code and the allowlist stays at four. Every capture is fenced by a monotonic
generation and the live lease's owner token, and the readings are withdrawn *before* a new capture
starts, so a reading never sits beside pixels it does not describe. AX33 gained clause 15 (a voice
is copy: no program verb in the file, the reading paragraph's only child is the formatted sentence,
one `onCommit` call, no role added to CR1's host), and cr8b's `thresholdBpByCriticId` got its
supplier — the Jobs disclosure is now the fourth reviewed dynamic consumer. Seven deviations, of
which two are refusals: the brief's premise that the run's before/after pair could feed a
speculative frame is false (that pair is captured after the review resolves, around the approved
mutation, under an outcome expectation), and neither the run-history host seat nor Look's mount is
supplied — the first needs the run loop's capture gate widened and keyed to the marked command, the
second needs `AgentLookController.tsx`, a cr6-owned file.

**Verification (cr8a).** 136 tests across the seven §10.2 files; 48 files / 694 over the three touched
directories; 43 / 426 over the host-consumer directories; six textual scans 153 green; every cheap
`verify` step green; full serial Vitest on its tree **13,735 passed**. Lane mutation arms red and
restored by sha256 (the memoised literal `import()` made a top-level value import → the scan names the
file; the clipping-first sort clause deleted; the calibration gate on `voiceRows` neutralised → 3 red).
Orchestrator mutant "Guard offers enabled" → 1 red (`ships measurement without suggestion`), restored.
**Bytes (cr8a):** Agent on-demand 383.26 → 387.96 (+4.70: 2.92 its own code in `agent-lazy`, 1.77 the
critic evaluator emitted for the first time in `agent-learn-lazy`; accepted, §11.33), zero eager
delta, no duplication. **Verification (union).** the two browser arms RUN and green under
`playwright.agent.config.ts` over a flat `#f0f0f0` raster chosen so the committed document clips
nothing and a subtle brighten clips everything: the desktop arm reads the clipping voice beside the
plan frame, moves the handle to neutral and watches the reading go, brings it back at 200% (which is
what makes the withdrawal a measurement rather than a teardown), and ends by proving `Approve Plan`
still produces exactly one undoable edit; the phone arm reads the same measurement inside CR1's
non-modal peek. Full spec files: `agent-run.browser.spec.ts` **75 passed** (6.3 min; the two `✘`
lines are the file's pre-existing documented expected-failures), `touch-agent-run.browser.spec.ts`
**8 passed**; the Jobs pixel-check scenario re-run green on `chromium-desktop`. Mutations, restored
by sha256: before/after swapped in the feed → the jsdom case and the browser scenario both red; a
verb added to a reading → 2 red in AX33 clause 15. 257 targeted unit tests + the six textual scans
(159) green; typecheck, typecheck:scripts, lint, lint:imports, docs:check, ui:contract, parity,
automation, automation:artifacts, hosted all clean. **Bytes (before → after):** entry 288.55 →
288.56, boot 515.05 → 515.06, install-precache 1121.65 → 1122.46 (+0.81), Agent on-demand 393.45 →
394.07 (+0.62, all in `agent-lazy`), non-Agent 229.45 → 229.47; every delta under the 2 kB clause,
precached URL count unchanged at 64, shape guard clean. The first cut of the Jobs wiring cost 2.03
kB of install precache by loading `agentCriticRuntimeFromModuleV1` on the disclosure's dynamic edge
— §6.4's exact prohibition — and was replaced by an inline trigger map with an equality assertion
against the projection adapter.
**Union gate (orchestrator, copied `node_modules`) over `9d0905eb` (the gated tip, rebased onto main as `44f0acce`):** full serial Vitest **13,865 passed**, byte
gates green (install-precache 1122.40 of 1126, Agent on-demand 394.07 of 430), agent config **133 passed**
(both critic arms included), `chromium-desktop` **107 passed**. Orchestrator mutant "the capture ignores the
lease's owner token" **survived** 116 tests and is recorded as an equivalent mutant over layered guards (the
monotonic generation and the live-lease check cover a stale owner); a discriminating case — a lease replaced
by a different owner mid-capture — is handed to the cr8-evidence tail lane. Landed by fast-forward at `44f0acce` (a first landing chain on 2026-09-04 recorded `c3c17f3a` by mistake: its fast-forward was refused because main had moved by one docs commit after the gate's rebase, and the branch was recreated from the gated tip and landed here).


## Canvas Reply — cr8c + cr8c-wire: the Guard, the measured reprice, and real ΔE receipts (2026-09-04)  ✅

Landed as one union under north-star §11.37 (a root and its publisher in one landing). **cr8c (Opus, no
browser):** the Guard root under `editor-coach-lazy/` — the editor-side history cache (`editorStore` gains
`command` + `generation` on the post-render history target; a divergent push pinned), the two verified
correction candidates (white-balance drift → Auto White Balance, zone-contrast collapse → Auto Contrast,
compiled from the shipped auto-enhance math: the staged node proven byte-identical to the node the store's
own command appends from the same histogram, and the committed node byte-identical to the staged one, with
a node-fingerprint fence at commit), the Guard line and its copy, the controller behind a memoised dynamic
edge, and suppression that is keyless, tightening-only (a repeat press cannot shorten a live row), expiring
(seven days, `gimpshop:editor-guard-suppressions-v1`, ≤ 4 rows, expiry needs no write, unreadable storage →
no line and no offer) — with `AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1 = false` by §11.19 item 4, so the line
shows and no correction control renders in this build. **The non-Agent fence repriced 232 → 240** (N =
ceil(229.45 + 7.79 + 2.55), headroom-neutral, north-star §11.31's argument written onto the constant:
no eviction set exists, 58 % of the family is LiteRT's hash-pinned glue, zero duplication anywhere in the
build; `bundle-audit.md` §1/§5 updated). **The private checkpoint-diff capability** cr8b's evidence port
needed, wired through `useAutomationRuntime.ts`: a Jobs run can now yield a real ΔE receipt and reach the
digest's "clear batch" copy outside tests. Three pins beyond the granted scope, accepted: the Guard became
the second importer of the critic projection and the mutation checkpoint, Rollup extracts a module shared
by two manual chunks into install-precached `assets/` (+3.96 kB against 4.35 of headroom on the first
build), and pinning by fetcher — projection and calibration beside the evaluator in `agent-learn`, the
checkpoint in `agent-run` — took that to +0.93 with the Agent fence −0.14. Eight deviations (pasted by the
wire lane): the commit's binding proof through the executor rather than a re-evaluated witness (the exact
publication carries no `DocumentCommitWitness`); `generation` as a monotonic per-mint sequence; the
keyless eligibility fact declared as an authority-free session publication that fails closed, with no
production publisher (the wire); the Guard's own `checkpointDiff` null; cr1's owner-keyed transient slot
refusing a Guard with no token (unreachable while offers are off); the staged announcement carrying the
bench's clause once; `useAutomationRuntime.ts` and two tests edited for deliverable 3; the documentation
group left to the wire. **cr8c-wire:** the publisher — `AgentRunWorkspace` publishes the retained, explicit `runSourceChoice === 'local-planner'` through a layout effect that fails closed on unmount and on any move to a provider seat (not `effectiveRunSource`, not `instantAvailability`, not a live run's source: each is one of §2.1 constraint 1's forbidden inferences) — plus AX33 clause 16 over the Guard composite (the first surface the scan reads outside `src/ui/automation`), two browser scenarios (a keyless inert Exposure → the clean sentence with zero controls; a Threshold → "Guard · Highlight clipping increased …%" with exactly one suppression button and no Approve; a provider seat → the line goes; a session that never opens Agent Run fetches no `editor-coach-lazy`), the manuals and the changelog row, and **two granted product fixes without which the Guard reached no browser at all**: the seed effect's one-way latch (set before `await loadEvaluator()`, never released in cleanup — StrictMode's remount cancelled the only seed, and any mid-flight dependency change does the same in production; the same class as cr3b's rail) and a clean report that claimed it had not been measured (six of eight critics `clean`, the two perceptual ones `notMeasured` by design → three honest sentences routed off the projection). A third defect the wire could not own — `AgentRunSourceSelector` rendering `checked` from the effective source, so the explicit local-planner choice can never be made on the keyless-only static build — was fixed by a short successor: `AgentRunSourceSelector` painted a *resolution* as a *selection* (`checked={effective === option.value}`), and `resolveAgentRunSourceV1('auto', companionReady=false)` returns `local-planner`, so a press on the already-checked radio fired no change and `runSourceChoice` could never leave `'auto'`; now `checked={choice === option.value}` (`'auto'` checks nothing; the collapsed summary still names the effective source), four selector cases, one workspace case that reproduces the swallowed change event behaviourally, the Guard scenario's manufactured double press removed, three reds under mutation; fourteen unit settle gates in two workspace suites that had leaned on the pre-checked radio now read the source summary (orchestrator edit). The whole agent config ran 134/134 in the fixer's tree, 0.6 min faster than baseline. Seven further deviations, including that reachability narrowing.

**Verification (cr8c).** 86 Guard unit/component tests; 55 files / 882 tests on the Jobs side including
the new real-receipt case; every cheap `verify` step green; the four registration suites green. Lane
mutation arms red and restored by sha256 (a candidate offered without proof; the improvement floor
deleted; the commit's fingerprint fence deleted; the editor-coach precache predicate → 4 red).
Orchestrator mutant "the suppression duration is zero" → 2 red (`suppresses for exactly seven days`; `suppresses only the implicated code, and expires on its own`), restored by sha256. **Bytes (cr8c):** entry
+0.75, boot +0.74, install-precache +0.93 (`CanvasView` / `CanvasActionsContext` / `editorStore` /
`useAutomationRuntime` seams), Agent on-demand −0.14, non-Agent 229.45 → **237.24 of 240** (M = 7.62 kB,
one chunk holding exactly the nine pinned modules; churn outside the root 0.17 kB). **Verification
(union).** Full serial Vitest on cr8c's rebased tree (the allowlist merged from the feed lane's rewrite and
cr8c's seven additive entries; the critic scan 19 green) **13,960 passed**. Union gate over the rebased tree (`9b4ebb3c`, the lint debt from the settle-gate repair cleared first): full serial Vitest **13,976 passed** on the union tree, byte gates green (install-precache 1123.42, Agent on-demand 393.96, non-Agent 237.37 of 240), `chromium-desktop` **108 passed**; agent config 130/134 in a 29-minute run under a load average near eight (the three Wave 1 lanes building alongside it, north-star §12) — the four reds are long-landed consent and history scenarios cr8 never touches, and all four pass alone on the same tree, so they are in-suite load timing, not cr8's. The wave-gate rule that follows: the wave gate runs on quiet ground with no lane building.


## Canvas Reply — cr-precache-evict: two install-precache evictions (2026-09-05)  ✅

North-star §11.38, executed. A read-only attribution of the precached family had found zero duplicated
modules and no dead code anywhere in the build, and the `PRECACHED` constant's own stacked comment
demanded the eviction lane before any fourth reprice. **Eviction A:** the automation workspace chunk —
already behind `AutomationWorkspaceHost`'s `await import()`, precached only because it emitted to
`assets/` for want of a reserved root — moved to a reserved `project-automation-lazy/` root registered
in all four registration files and their four tests, with its dispatch arm and 35 exact pins (Rollup
does not follow a manual chunk's exclusive dependencies into it: the six pins the brief named moved
63 kB, and the pin list had to name every member of the baseline chunk with no external static
importer — now a rule in `bundle-audit.md` §5.5). **Eviction C:** the provider seat's remaining
precached modules (`responsesProtocol`, `openaiSmoke`, `openaiBrowser`, `visionGrid`) moved to a
reserved `agent-provider-lazy/` root behind seven static import sites converted to `await import()`,
the model-name constant relocated to `providerDefaults.ts` and the run-event guard to `recipe/bridge.ts`
(it had to stay synchronous), the offline mock harness pinned to keep working after the first online
visit; `agentProviderTurn.ts` under `agent-lazy/` is a second fetcher, stated on the constant. **The
non-Agent fence repriced once for the move, 240 → 348** (a relocation from install cost to first-use
cost, not a size win; the honest cost is a cold offline first open of the AI Treatment, Full Project
Request and Local Region Cleanup workspaces, whose engines were already un-precached; the `.psd` graph,
103.58 kB, is the next eviction and is not taken). The CHANGELOG row says so in the user's words. Nine
dated deviations appended to the lane brief (the panel's real path is `src/ui/panels/`;
`agentKit.ts` is not in the browser bundle, so two of the brief's seven sites bought nothing; the second
fetcher). Opus lane, orchestrator audit; landed with Wave 1 at `704e7532`.

**Measured:** install-precache 1123.42 → **1020.49** (−102.93; headroom 2.58 → 105.51 kB, which is
cr9's room), non-Agent 237.38 → 345.42 of 348, entry +0.01, boot +0.02, Agent +0.04, precache URLs
64 → 65; the sum grew 5.11 kB of chunk framing — splitting relocates, it never shrinks. **The lane's
own mutation pass found the source-resolution gap again:** hoisting one prefix pin above the eviction
block returned 23 of the 35 workspace modules to install precache with every registration suite green,
every fence green and the boundary satisfied — the same gap the whole-layer-filters lane found on
2026-09-03 — closed with four assertions over `manualChunkForPinnedSource`; then all three mutations red
(hoist → 2, delete the arm → 1, delete a pin → 1), restored by sha256. Orchestrator mutant "delete one
exact workspace pin" → 2 red (`binds every project automation source to the first-use root`; `keeps the
eviction pins ahead of every prefix pin`), restored. 186 registration-suite tests and the touched
provider, panel and bridge units green; typecheck, typecheck:scripts, lint, lint:imports, docs:check,
automation checks green.


## Canvas Reply — cr3d: the handle's Cut 2, the unplanned keyless release (2026-09-05)  ✅

Legally downstream of ADR 0069 (Accepted 2026-09-03, keyless-only) and its ADR 0027 §3 narrowing. A
handle release over an already-admissible proposal on `runSource === 'local-planner'` with no plan step
now satisfies the execution policy's numeric-authorship term: one `unplanned-keyless` token, minted
against a displayed frame, consumed once with no plan transition stated, and read by exactly one policy
option (`operatorReleasedProposal`) that replaces the goal's numeric *literal* and nothing else — naming,
verb, target, region review, the document fence and the class all still prove themselves — with
provider seats refused three times over (mint, consume, policy). The authority decision moved from the
rail into the session module (a resolver returning the member only when the run's recorded source is the
local planner and both plan seats are null; `AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY` is now the
second of two layered guards and is pinned per layer, not dead). **A shipped cr3b defect, found and fixed:**
on the proposal seat the rail staged its minted token in a ref and then called the resolver, which
unmounts the rail, whose cleanup revoked the grant before the run loop could consume it — every
proposal-seat release had died as `release-already-consumed` and torn the run down as plan drift, unseen
because every test stopped at the handoff array or asserted the refusal; the ref is now cleared at the
handoff, and the lane preamble carries the rule. Six dated deviations. Three ownership extensions granted
(the rail's one arm, the keyless positive arm in the local-planner suite, the touch spec's one scenario
tail). Opus lane (Playwright in-lane), orchestrator audit; landed with Wave 1 at `704e7532`.

**Verification.** 584 targeted unit tests plus the six textual scans green; every `verify` step green;
four browser scenarios run green in `chromium-agent-run` (the desktop and touch arms re-pinned from
cr3b's refusal to the applied release — one revision, one undo — plus the provider-seat and plan-card
arms). Four lane mutation arms red and restored by sha256 (both provider-seat layers; both exact-args
matchers; the un-cleared ref; the two-reader fence). Orchestrator mutant "the ADR 0069 reader admits every
call" → 7 red across the release and policy suites (a plan-bound release admitted; a provider seat spending a released value; a copied literal; a token never consumed), restored by sha256. **Bytes:** Agent on-demand 393.96 → 394.18 (+0.22, `agent-lazy` and
`agent-review-lazy`), everything else flat, no new module.


## Canvas Reply — cr9: "Do this to the rest", the inert half (2026-09-04)  ✅  ·  Phase B's branch and Phase D → cr9b ⬜

Under **ADR 0075** (Accepted 2026-09-03; its ADR 0008 clause narrowed per north-star §11.20 to admit exactly
one Library write kind), cr9 landed the durable output and the counted grant with the reachable branch
deliberately absent: the closed `library-version` compiler and the awaited target-explicit AX21 arm;
cr4's `pushProjectDocumentVersionIfCapacityV1` extended — never a second primitive — with a
head-preserving append (`preserve-head`) and an expected-head compare-and-set (`install-head`), so each
admitted target reserves a non-evicting version before mutation and commits an exact editable head; the
transient lease generalised as `withTransientLibrarySnapshotDocument`; the `project-look-rollout-v1`
plan, receipt and decoders; the grant-gated coordinator branch with fenced receipt writes and a
per-target executor that performs zero mutation, capture or commit when the reservation refuses; Phase
C's derivation adapter, rehearsal host and Rehearsal Sheet (one shared compositor, one live source,
≤ 192 px, generation abort, context loss terminal); the six ADR 0028 bridge strings pinned before any
branch; and Phase B's counted session-only grant (23 others: the canary counts inside ADR 0060's 24,
proven at the grant, the plan decoder and the preflight) with its registry and Library port. **Phase B's
reachable branch was refused and Phase D deferred**: §3B's eligibility needs cr4's explicit kept-canary
witness (the nearest value, an Instant *admission*, is not a Keep verdict, and treating it as one would
grant cross-document authority from a value the operator never released) and the Assignment id/digest
(private to `AgentRunWorkspace.tsx`, beyond the one conditional mount permitted); building the branch
would have invented sibling semantics, so every run keeps the ADR 0028 bridge verbatim — now enforced by
six assertions each proven red on rename — and the grant gate is left unwired because wiring it cost
+1.67 kB of install precache for a path nothing could reach. Both go to lane **cr9b** (north-star §11.38's
eviction lands first). Eight dated deviations plus the two refusals in §1M. Two orchestrator actions:
the two exact `agent-project` pins for `projectLookRolloutPlan.ts` and `libraryVersionOutput.ts`
(without them the dynamic rollout chunk fell into precached `assets/` at 1128.32, red) and the landing
itself. One process incident, reported by the lane and harmless: a `git checkout main -- .` while
probing, restored by `git reset --hard HEAD` with everything committed. Opus lane, orchestrator audit;
landed by fast-forward at `704e7532`.

**Verification.** 672 targeted tests including the six textual scans; every cheap `verify` step green;
parity unchanged at 423 decisions. Lane mutation arms red in the CR9-owned contract test and restored by
sha256 (the post-mint skip branch; `preserve-head` adopting `next`; the `install-head` expectation
comparison; an evicting Library writer imported into a CR9 sink), with cr4's five-slot assertions green
throughout and a positive control proving the assertions are not vacuous. Orchestrator mutant "the
`install-head` CAS ignores a moved head" → 1 red (`install-head refuses every expectation that moved,
and changes nothing`), restored. **Bytes** (on cr9's own tree with the pins): entry 288.57 → 288.75,
**boot 515.07 → 515.60** (the whole eager Library reservation/CAS slice, +0.53 against the ≤ 1.5 kB cap),
install-precache 1122.39 → 1125.54, Agent on-demand 394.07 → 397.54 (`agent-project-lazy` 3.49),
non-Agent unmoved; all fences green on that tree — and precisely because install-precache was left with
0.46 kB of room while cr8 adds its own +0.93, the eviction lane of §11.38 lands before this one. Wave
gate over the rebased tree at `704e7532`: Wave 1 gate (quiet ground, copied `node_modules`) over the stacked tip `83835693` (rebased over one docs commit to land as `704e7532`): full serial Vitest **14,226 passed**, byte gates green (install-precache 1025.38 of 1126, Agent on-demand 399.52 of 430, non-Agent inside 351), the segmentation-boundary evaluator green against the real build, agent config **137 passed**, `chromium-desktop` **108 passed**. An earlier run of the same gate under a load average near twenty (system daemons plus an accidental concurrent suite) had produced sixteen unattributed browser reds; the quiet run is the record.


## Canvas Reply — cr7c: Circle It Cuts 2 and 3 (2026-09-05)  ✅

**Cut 2, the ring assist** inside the existing Lasso lifecycle: a `ring-assist` mode where pointer-up
*stages* and publishes nothing, `CircleItCandidateHost` reviews the candidates, one bound capture and one
inference derive every candidate (`segmentSelectionSet`, `withLogits` de-duplicated), thresholds
boundary-tested at exactly 1500 and 5000 bps, ties falling back to the raw ring, Face never a candidate;
consent is the labelled `Use Selected Region` press; the canvas *reports* the exact binding rather than
the caller asserting a revision it never read. **Cut 3, the nouns:** `agentCircleItNounPreflight` admits
Subject / Background / Sky Estimate only over a document with a settled inspection pair (two requests, the
reading before the offer, one guard deciding both), `useCircleItNounCandidate` and the `GoalComposer`
hook-in, `agentSelectionInspectionPair` wired as the inspection twin's first consumer with its `agent-run`
pin, the CHANGELOG row. Three `local-segmentation` pins the emitted artifact demanded were written and are
ratified (north-star §11.39); parity is unchanged at 423 decisions (the subject/background re-tier landed
in cr7b). **The browser found a real defect the unit suite could not:** `Use Selected Region` rendered
inside the canvas section, which takes pointer capture, so a real press was swallowed — blind-spot 1 of
the e2e discipline doc — fixed with that section's own remedy and pinned in the consent contract. Ten
dated deviations (§17): the `Circle Region` tool-options toggle and the ring's phone form could not be
built inside Cut 2's ownership and join cr6c (§11.39); `AgentRunWorkspace.tsx` untouched (the composer
reads the canvas registry itself); §3.8's latency measurement is owed and is a task for the owner —
Circle It ships explicit-only, §3.8's own > 1000 ms tier. Opus lane (Playwright in-lane; one stall,
resumed), orchestrator audit; landed with Wave 1 at `704e7532`.

**Verification.** 380 targeted unit assertions plus the six textual scans (164) green; every `verify`
step green; the full `chromium-agent-run` suite **137 passed** in the lane including its three new
scenarios. Two lane mutation arms red and restored by sha256 (a released ring falls through to publish; a
noun over an unreadable document). Orchestrator mutant "the noun preflight admits a face candidate" →
4 red (the preflight's two face cases and the hook's two), restored by sha256. **Bytes (cr7c alone, against its tree's fences):** entry +1.78, boot +1.78,
install-precache +1.79, Agent on-demand +1.73, **non-Agent +2.58** (Cut 2 on the segmentation root;
above the 2 kB clause; accepted, §11.39). Module → chunk: the candidate host, model and copy in
`segmentation-lazy/`; the noun preflight and the inspection pair in `agent-lazy/`. **Two integration
defects where Wave 1's lanes met, found by the wave's full unit suite and fixed by a wave fixer:** the noun
hook read the canvas actions context through the throwing accessor, so the intake and the workspace —
which legitimately render with no canvas beneath them — threw `CanvasActionsProvider is missing` (cr6's
seven Look-door cases and one workspace case red); the hook now reads a new `useOptionalCanvasActions()`
and absent means absent (idle, no sentence, no request), pinned by a case and a mutation (the throwing
accessor restored → 9 red). And the segmentation-boundary evaluator's test fixtures predated cr7c's three
reviewed modules; the reviewed membership is now named once in the fixture, the evaluator untouched
(dropping one module from the shared list → all four cases red). The wave's non-Agent fence was set once
more from the measured stack, 348 → 351, because this lane's Cut 2 consumed the eviction lane's churn
margin (the stack measured 348.01).


**Wave 1 landing note.** The four lanes above landed as one stack under north-star §12 — eviction → cr3d → cr9 → cr7c — plus the orchestrator's non-Agent reprice (348 → 351) and a wave fixer's two integration repairs (the noun hook reading the canvas optionally; the segmentation-boundary fixtures naming the reviewed set once). Wave 1 gate (quiet ground, copied `node_modules`) over the stacked tip `83835693` (rebased over one docs commit to land as `704e7532`): full serial Vitest **14,226 passed**, byte gates green (install-precache 1025.38 of 1126, Agent on-demand 399.52 of 430, non-Agent inside 351), the segmentation-boundary evaluator green against the real build, agent config **137 passed**, `chromium-desktop` **108 passed**. An earlier run of the same gate under a load average near twenty (system daemons plus an accidental concurrent suite) had produced sixteen unattributed browser reds; the quiet run is the record.

## Canvas Reply — cr9b: "Do this to the other N" made reachable (2026-09-05)  ✅  ·  Phase D and the rehearsal mount → post-program follow-ons ⬜

cr9's refused branch is now built on two values published on `AgentRunDecisionRegion`'s seam in one
bannered region of `AgentRunWorkspace.tsx`: a kept-canary witness **derived** from the run's own status
code — all four explicit Keep presses write it, and every undo, rewind, rollback and Stop clears it on the
same render, so ADR 0075 decision 3 needs no second latch and an Instant *admission* is never mistaken for
a Keep verdict — and a call-time Assignment identity reader, because the binding moves between two refs at
the receipt's one-shot close. The branch lives inside `ApplyRunToProject` as §3B specifies, gated on four
synchronous preconditions (local-planner source, minted recipe, standing Keep verdict, bound Assignment) so
a provider seat or an un-kept run renders the ADR 0028 bridge with zero new bytes fetched — proven by two
cases that require the Assignment store never to be read. The press re-resolves the whole eligibility and
refuses unless the project, currentness, digests and *ordered* targets still match the screen, then writes
one `executionAuthority: 'none'` job and registers one memory-only grant against its id before nudging the
pump; the grant gate is wired to its producer at last. Four exact `agent-project` pins (ratified); the two
modules the synchronous coordinator seam must reach stay precached. Eight dated deviations (§1N),
including: the seam publishes the Assignment id, not its digest; the spec's e2e file name routed to a config
without the local planner, so the scenario lives in `canvas-reply-project-rollout.agent-run.browser.spec.ts`;
one copy sentence added for a failed durable write. **Refused, recorded, post-program (north-star §11.40):**
Phase D — Morning Review's Cull half is charged to the non-Agent family, 3.02 kB of room against a
+6–10 kB estimate; §11.20 item 4 defers it rather than raising a fence — and the rehearsal adapters (a
second hidden compositor, composite loader, tile-document builder, encoder), a lane of their own. Both are
task chips for the owner. Opus lane (Playwright in-lane), orchestrator audit; landed with Wave 2 at
`9c0b8cd6`.

**Verification.** 470 targeted tests over 18 files including the six textual scans; lint 0/0; parity
unchanged at 423; the browser scenario **2 passed** in `chromium-agent-run` on quiet ground, after the
browser corrected the scenario three times (the exposure goal is a two-turn plan, so approval loops; the
canary needs real pixels; the count is one because the fixture's second photo is open in a tab and is refused
*by name*, which the scenario now asserts beside the count). Three lane mutation arms red and restored by
sha256 (the Keep-verdict gate; the 23-target cap; the five-version refusal). Orchestrator mutant
"the workspace publishes a Keep witness for every run" **survived** 16 tests: the branch's gate is pinned
at the decision-region altitude with an injected witness (the lane's M1), but the workspace's derivation
from the run's status code has no test of its own at the workspace altitude — a run that ended by undo or
Stop must publish no witness. Recorded as a debt for the post-program follow-on that mounts Phase D (one
workspace-altitude case), not a defect: the derivation is four lines and the region gate is proven. **Bytes:** entry 291.37 → 291.41, boot 518.24 → 518.27 (the eager slice +0.07
against the ≤ 1.5 kB cap), install-precache 1025.27 → 1028.17 (+2.90: the grant gate and the two
precached modules, against 97.83 of room after §11.38), Agent on-demand 399.51 → 403.07
(`agent-project-lazy` 3.49 → 4.35), non-Agent 347.99 of 351 — all fences green, precache URLs 65 → 66.

## Canvas Reply — cr6c: Look's phone seat, Circle It's toggle and the ring's phone seat (2026-09-05)  ✅

cr1's peek registration learns two more owner kinds and its precedence becomes a declared table
(`canvas-reply > run-history > look-marks > ring-assist`), pinned in both registration orders across all six
ordered pairs — the earlier control-flow shape could not express a third kind, and an unranked kind can no
longer win the strip at all. **Look's post-edit marks** (north-star §11.32): after a keyless commit at
375 × 812 the sheet enters the non-modal seat instead of going back to `aria-modal` over the photograph;
every value cr6b measured to prove the marks unreachable has flipped; a pin tap opens the shipped
human-only provenance reading, the strip's `Read this change` reaches the same reading (a forwarded press
— the canvas host is the only thing that starts a reading; a first attempt that recorded the focused pin on
the published activation turned the authority scan red and was withdrawn, not weakened), and `Keep`,
bound by identity to the one existing retirement, settles the marks and hands focus back. **cr7c's two tail
items** (north-star §11.39): `Circle Region` is a visible Lasso mode arming the ring from the options bar
(`LassoMode` gains `ring-assist`; the toggle table is exhaustive; the options bar needed no edit), and an
armed ring gets its own seat entered by a labelled press in the composer's noun readout, because peek
takes the goal field out of the tab order. **The browser found a real defect:** the ring seat's strip covered
the candidate review it exists to make reachable — `CircleItCandidateHost` sat `absolute bottom-4` inside
the canvas section while cr1's strip is `fixed` at the same band and wins on z-order, so a touch aimed at
`Use Selected Region` landed on `Back to Review`, which aborted the request; fixed with the inset cr1
already publishes (`0px` with no strip, so desktop geometry is byte-identical), pinned in the wiring
contract. Twelve dated deviations across the cr1 and cr6 specs, including six files beyond the brief's list
with their reasons (a toggle that arms nothing is dormant code; the ring's state and abort controller live in
the noun hook and the composer). Opus lane (Playwright in-lane), orchestrator audit; landed with Wave 2 at
`9c0b8cd6`.

**Verification.** 303 files / 3,934 targeted tests green across the touched directories; the six textual
scans green; every `verify` step green; the four new browser scenarios plus the two touched spec files
**14/14** in `chromium-agent-run`. Two lane mutation arms red and restored by sha256 (swapping
`run-history` below `look-marks` → the ordered-pair assertion; a second settlement → AX33 clause 17).
Orchestrator mutant "ring-assist outranks look-marks" → 1 red (`ranks all four owner kinds, in both registration orders`), restored by sha256. **Bytes:** Agent on-demand 399.51 → 400.54 (+1.03, all
`agent-lazy`), every other fence ≤ +0.14, no new module, `vite.config.ts` untouched. Known and recorded:
`inspectPixelProvenance` still blocks ~20 s and is now reachable from the strip too (the owner's task).

## Canvas Reply — cr8-evidence: the critics on run-history frames and Look auditions, and the calibration corpus (2026-09-05)  ✅

North-star §11.36's two refused seats, fed. **History frames:** the run loop's capture gate unions
`AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1` into the one readback the outcome expectation already pays for —
only while a live Instant grant could mark the edit, with the outcome halves still assigned under their
original conditions so no verdict moves — and `markInstantCommand` binds the pair to the command it has
just proven through a pure predecessor fence (`agentInstantRunHistoryReadingV1`: after = the published
revision, before = exactly the revision below it, same document, or the edit carries no reading); the
readings live on the witnessed-edit record, session-only, retired with the window, and reach **both** chip
seats (the orchestrator's two forwarding lines on main gave the ordinary Instant seat its prop). **Look:**
`AgentLookController` measures the auditioned frame through the same two ports the feed uses and hands
`frameMeasurements` to its peek host, revoked on every generation bump. **The clipping calibration corpus**
(§3.11, §10.6) landed and ran in `chromium-desktop`: 390 real handle presses over three fixture families
in three sessions, adjudicated by an exhaustive per-pixel reference — 40 true positives, 350 true
negatives, **zero false negatives and zero false positives per clipping code**; the point estimates meet
§11.19 item 4 (FNR 0 ≤ 2 %, FPR 0 ≤ 5 %), the FPR interval is inside its target (1.09 %), and the
false-negative 95 % Wilson upper bound is 8.76 % because 40 positives cannot tighten it (≈ 150 would;
more sweep legs, not a different method) — recorded as the dated measurement in the cr8 spec, the constant
byte-identical and asserted so by the corpus itself. Also: cr8b's disclosure gained its threshold supplier
line, and the owner-token conjunct at the capture fence is no longer an equivalent mutant
(`canvasReplyMeasurementIsLiveV1`, an exported predicate with the discriminating case). Seven dated
deviations, including: two history seats, not one; the checkpoint diff refused because the run's receipt
describes the *previous* mutation; a third bannered region in `AgentRunWorkspace.tsx`; Look's browser
proof in `agent-run.browser.spec.ts` under a scoped 375 × 812 `test.use`. Opus lane (Playwright
in-lane), orchestrator audit; landed with Wave 2 at `9c0b8cd6`.

**Verification.** 13 files / 321 targeted tests including the six textual scans, plus the heavier
workspace suites (152 more), green; every `verify` step green. Browser, run green: the Instant window
scenario (posterize then sepia over an opaque ramp) shows "Printer — Highlight clipping increased …"
under frame 1 only, `aria-describedby` links the option to it, the `Frame suggestions` region carries no
control, and frame 2 loses the voice; the Look scenario at 375 × 812 renders the reading beside the staged
Auto Contrast and loses it on `Back to Review`. Three lane mutation arms red and restored by sha256 (the
predecessor conjunct; a verb in Look's record; the owner-token conjunct). Orchestrator mutant
"the pairing fence accepts a before from another document" (`agentInstantRunHistoryReadingV1`) → 1 red
(`refuses a pair read from a different document`) in 102, restored by sha256. Stacking note: cr6c and
cr8-evidence each appended an "AX33 clause 17" to the touch-consent scan; the orchestrator kept both
(cr8-evidence's is clause 18) and restored the two closers git had treated as shared suffix (8ad93193). **The union gate found what the lane could not:** with the reading mounted in the phone peek strip the strip grows to its 45 vh cap and covers the Look pins (44 px targets reduced to 11 px), so the second tap of cr6b's tap-twin rule landed on the strip and the pin's blur returned the audition to review; the `w2fix` Opus lane (d38c78a2…9c0b8cd6) proved it with `elementFromPoint`, made the marks overlay consume the strip inset cr1 publishes (0 px without a strip, desktop byte-identical), guarded a pin blur that lands inside Look's own surface, and adapted the pre-program Procedure Skill scenario to cr6c's designed seat (Keep first at 390 wide). Its two mutation arms red and restored by sha256 (the clamp; the blur boundary); the orchestrator's browser mutant "the reserved band ignores the canvas's bottom controls" → the Look phone scenario red (the pin under the zoom controls never activates), `CanvasView.tsx` restored by sha256. Trap 7 recorded in `docs/agents/e2e-discipline.md` (ea04043a). **Bytes:** Agent on-demand 399.52 → 400.55 (+1.03: `agent-lazy` +0.68,
`agent-look-lazy` +0.35), every other fence flat, no new module, no new pin.

## Canvas Reply — program close (2026-09-05)  ✅

The nine-spec program "The Canvas Is the Reply" (`.codex/north-star-canvas-reply.md`, cr1–cr9) is landed on
main as of `9c0b8cd6`. Thirty-odd lanes over three days: cr1, cr2, cr2b, cr3a, cr3b, cr3c, cr3d, the
cr4 train (Half B, Half A, host, mount, peek, window, restore, hold), the RENAME lane, cr6, cr6b, cr6c,
cr7 (Cut 0 + 1), cr7c, cr5a, cr8a with its evidence feed, cr8b, cr8c with its wire and the selector fix,
cr8-evidence, cr9's inert half and cr9b, plus the orchestrator lanes for fences, roots, the byte runway, the
two install-precache evictions and the dispatch-arm guard. Every lane was implemented by a Claude Opus
subagent in its own worktree under a file-ownership brief, audited by the orchestrator with at least one
mutation of its own, and landed by fast-forward behind a gate that, from the cr4 train on, ran the full
serial Vitest suite, both byte gates and both Playwright configs — one gate per lane, then one per wave.

**What the owner gets.** On the on-device planner seat: the canvas is the reply (a proposal, a plan step,
a released strength, a Look, a Circle It region, a Fan candidate, a kept Instant window all appear on the
photograph before anything commits, and one labelled press commits exactly one undoable entry); the
strength handle on the proposal seat, the plan seat and the unplanned keyless seat; Instant windows of up
to four edits over one restore point with the run-history chip, hold-to-compare, the Backslash hold and a
two-press rewind; Look before and after an edit with pins that de-collide; Circle It over a live selection
and with the ring assist and nouns; the Fan's two-to-four shipped Looks under a refusal; the critics' voices
on the reviewed frame, on history frames and on Look auditions, the Jobs receipt with real ΔE, the Guard
line after a keyless edit; and "Do this to the other N" over a kept canary with one non-evicting Library
version per target. Provider seats are byte-identical throughout. Eight ADRs minted or amended (0069–0075
and the 0034 amendments), forty-one north-star decisions (§11), a lane preamble with six textual scan
suites and five browser traps, and an e2e discipline doc that now names the traps.

**What the browser kept finding.** Roughly half of the blind scenarios failed on first run; roughly half
of those were product defects nothing in jsdom could see. The ones worth remembering: a rail dead under
StrictMode, an Instant window that never dispatched, a watchdog that revoked the window on its own first
edit, a one-edit window, a Guard unreachable in every dev session and then unreachable on the keyless
build, a proposal-seat release revoked by its own resolver's unmount, a consent button swallowed by pointer
capture, a mask readback that is RGBA8 and row-reversed (and a shipped Mask → Selection that is therefore
inverted — a task for the owner). Every one became a rule in the lane preamble.

**Bytes at close.** Entry 291.96 of 340, boot 518.83 of 524, install-precache
1028.75 of 1126 (after the evictions; 1123 before), Agent on-demand 405.06 of 430,
non-Agent 348.03 of 351 — every fence green, every reprice measured and argued on the constant.

**Left for the owner as task chips:** Phase D (Morning Review) with its own byte room; the rehearsal
adapters and mount; Circle It's latency measurement; the Mask → Selection inversion; the Pixel Provenance
stall; the vendor/editor split of the non-Agent fence; the in-suite Project Hub flake; the hardcoded
status sentences; and cr9b's workspace-altitude witness case.


## APS1 — Pure Agent Run plan staging (2026-09-05)  ✅

The owner requested a plan and implementation of the justified extraction pilot. The plan is
[APS1](.codex/aps1-agent-plan-staging.md): move the two pure plan-staging functions and their
plain-data result types into the existing Agent Run plan directory, with direct behavioral-test
imports. Keep consent, promise resolvers, execution, rollback, and the keyless-only caller in
`AgentRunWorkspace`. Source-reader preparation precedes extraction; final verification and the
measured result will be recorded here. Canvas/store extraction remains follow-up work.


**Status note (2026-09-05):** implemented the four-declaration pilot and moved its six-case test
to Node in `plan/agentPlanCanvasStaging.test.ts`. The workspace component body is byte-identical;
source refusal and duplicate-ownership guards were mutation-proven. Independent review found no
remaining issue. `verify`, standalone privacy, and all bundle fences pass; full serial Vitest
passes 14,288 tests (one existing skip), editor Playwright 122, and Agent Run Playwright 144
expected outcomes (two existing expected-failure sentinels). The precise evidence, scope limits,
and reader-tracing deviation are recorded in the spec. The owner has now requested optimization
of the complete test system; that is separate follow-up work with its own baseline and plan.


## TSP1 — Test-suite performance (2026-09-05)  ✅

The owner requested a comprehensive suite audit and optimization with several subagents, up to 20.
[The plan](.codex/tsp1-test-suite-performance.md) records the APS1 full-run baseline, disjoint
implementation ownership, serial measurement slots, isolation constraints, and acceptance gates.
Optimize repeated setup, fixture input, clocks, scans, and browser work only when equivalent
coverage and behavior are demonstrated. Keep complete diagnostics and the canonical serial gates.

**Status note (2026-09-05):** completed the measured pass after 18 Astra whole-system audits.
Test/harness changes retain file/context isolation, all coverage floors, calibration samples and
pixel/history/authority proof. Full serial Vitest passes 14,288 tests (one existing skip),
coverage passes every threshold, default Chromium passes 122, and Agent Run records 144 expected
outcomes (143 ordinary passes and one narrow historical expected failure). A malformed drift
fixture is now a strict passing regression test; a separately baseline-reproduced Look input race
was repaired without relaxing inspection counts. Verify, privacy and bundle gates pass; final
source is `a5a61e67`, with this documentation-only closure afterward. Observed three-suite wall
fell from approximately 26.86 to 23.38 minutes (13%); Agent fell about 20%, default 7%, Vitest 6%.
The spec records focused CPU/RSS evidence, passive full-run attribution, the rejected screenshot
experiment, and bounded next investigations into browser work, isolated-runner lifecycle and
coverage. CI scheduling and runtime architecture changes remain measured follow-up opportunities.
Committed locally on `codex/test-suite-performance`; no publication requested.

## TSP2 — Largest test-system reductions (2026-09-05)  ✅

The owner requested the biggest remaining reductions after TSP1. The [TSP2 plan](.codex/tsp2-test-system-big-reductions.md)
prioritizes compilation caching with fresh processes, provenance synchronization, repeated thumbnail
work and qualified remaining interaction fixtures. Five Astra investigations run independently;
heavy probes stay serial. Accept changes only with substantial measured benefit and preserved
precision, invalidation, authority, isolation and coverage. Implementation follows causal probes.

**Status note (2026-09-06):** integrated the independently reviewed compact fixtures for 22 Agent
browser outcomes. Four matched eight-case runs passed; median wall fell 59.4% and CPU 83.8%.
Compile-cache and renderer-cache hypotheses did not establish a large removable cost and produced
no runtime changes. Two full-size mask-completion cases remain unchanged after paired diagnostics
exposed an existing selection-mask resource gap; the spec records its precise follow-up boundary.
Final integrated verify, serial Vitest and both browser suites are pending. Covered source/tests,
runner configuration and thresholds remain identical to TSP1's green coverage result.


**Verification note (2026-09-06):** verify/build, full serial Vitest (14,288 passed / one existing
skip), full Agent browser gate (143 ordinary passes / one retained expected failure), strict scripts
checks, lint, privacy and bundle checks pass. Agent command wall measured 613.76 → 462.52 s and
CPU 2814.83 → 1873.21 s; changed outcomes fell 163.225 → 48.030 s, while retained outcomes also
ran faster, so the whole-run delta is not attributed solely to fixtures. The repeated eight-case
59.4% wall / 83.8% CPU reduction remains the strongest controlled evidence.

The first default gate exposed a baseline-reproduced culling test assumption about grid/Cull order;
`4a660bcb` binds its native toggle to the exact picked document, adds identity/initial-state proof,
and passes two focused runs. The full rerun then encountered four system sleeps and unrelated
timeouts. It is invalid for timing and is not a green gate. TSP2 remains open for one uninterrupted
full default run when the Mac is awake; source/input equivalence and preserved traces are recorded
in the spec. The separate selection-mask resource issue is tracked in Open work. No product code
changed and no publishing action was taken.


**Final status (2026-09-06):** the successor TSP3 gate at `c5ed465c` passed all 122 unchanged
default-browser cases without retries or sleep interruption. TSP2 correctness is now complete;
its missing post-repair timing baseline remains missing.


## TSP3 — Seven further measured performance rounds (2026-09-06) ✅

The owner requested seven more creative optimization rounds. Parallel Astra analysis selects
mechanisms from the remaining measured costs; implementation and benchmarks retain isolated
worktrees and one serial test slot. The [spec](.codex/tsp3-seven-performance-rounds.md) records
round ownership, proof preservation, rejection criteria and the final integration gates.

Six rounds are integrated: compact real editor fixtures, secondary mounted goal entry, source-scan
reuse, isolated module-browser hosting, exhaustive numerical scans and compiler/CLI startup. Each
has controlled before/after evidence and review. The seventh round demonstrated isolated-thread
savings but rejected automatic routing: its broad fingerprint would require frequent manual
requalification for a small whole-suite gain. Existing runner behavior remains. The combined full
gates are pending.


**Final status (2026-09-06):** all integrated gates pass at `c5ed465c`: verify/build, 14289 ordinary
unit passes plus one skip, full coverage with all 28 floors, 122 default and 144 expected Agent
browser outcomes, privacy and bundle checks. Ordinary command wall is 347.00 s, coverage 446.38 s,
default 412.87 s and Agent 506.94 s. Focused improvements are supported; a whole-suite speedup is
not. The owner requested minutes-scale gains, which continue in TSP4.

## TSP4 — Minutes off complete verification commands (2026-09-06) ✅

The [spec](.codex/tsp4-minute-scale-test-runtime.md) raises the acceptance bar to complete-command
minutes, with CPU and wall time reported separately. The local gate duplicates the complete unit
corpus before coverage; a consolidated entrypoint can remove that 347-second pass. Runtime work
first compares actual GPU backends, then qualifies a broad fresh-thread test family with stable
process-sensitive exceptions. Shared server startup and another small fixture sweep are rejected
by their measured ceilings. Existing assertions, isolation, coverage floors and failure evidence
remain binding. The owner subsequently requested publishing every verified improvement directly to main.


**Status note (2026-09-06):** TSP4 GPU implementation `f5e6932d` is integrated. Default browser
412.87 → 331.35 s; Agent browser 506.94 → 339.95 s. Combined savings are **4m08.51s (27.02%)**,
with reported command CPU down 59.23%. All 266 expected outcomes remain, zero retries; the LUT
oracle has one documented title/contract correction with stronger inputs and unchanged numerical
bounds. Canonical shader interpolation fixes a product precision discrepancy exposed by Metal.
The `verify:full` entrypoint also removes the duplicate ordinary unit pass from local acceptance;
that workflow saving is separate. Full-runner qualification and final integrated build/coverage
continue; no push has been requested.


**Publication update (2026-09-06):** the owner authorized direct pushes after each verified
improvement. The broad-thread full candidate failed native-build-tool collection in two files;
twenty missing cases invalidate its apparent timing gain. It remains isolated. Root final
acceptance now prioritizes the integrated GPU/workflow improvement for publication, with subsequent
runner work retaining its own complete verification boundary.


**Verified publication checkpoint (2026-09-06):** GPU/workflow acceptance is complete at
5985ebaa: actual npm coverage 14289 passes plus one skip, all 28 floors; static/build,
scripts typing/lint/docs, standalone privacy and bundle/WASM/precache gates pass. Browser gates
retain all 266 expected outcomes by verified unchanged inputs. This portion is being pushed
directly to main; the broad-thread candidate remains isolated. The owner requested two further
hours on large levers, with each subsequent accepted improvement published after verification.

**Second-window checkpoint (2026-09-06):** GPU/workflow publication succeeded at `9e6f02da`.
The corrected fresh-worker prototype passes all 14290 cases, saving 94.36 s (26.89%) ordinary
command wall time and 21.22% CPU, with reported maximum RSS increasing 59.29%. Production
integration/full coverage remain pending; this is not yet a published runner gain. An independent
two-server Agent browser candidate is under review with a theoretical 156.8-second scheduling
ceiling, not a measured result.

**Runner acceptance (2026-09-06):** production serial worker routing is verified at `b164c644`.
Actual full coverage falls **449.90 → 326.18 s**, saving **2m03.72s (27.50%)**, with CPU down
23.34% and reported maximum RSS up 13.57%. All 14290 original outcomes, 1075 covered source paths,
statement coordinates/denominator and 28 floors remain. V8 function/branch maps and incidental async
counts differ; source review found no weakened assertion. Build/static, Node 24/26 qualification,
privacy and bundle gates pass. This improvement is ready for the requested direct-main push;
two-worker scheduling and independent Agent/default browser lanes continue separately.


**Owner-requested stopping point (2026-09-06):** the new opt-in `test:parallel` ordinary mode saves
100.44 s (37.86%) in its matched complete-unit comparison, with 1.44% more CPU and 22.73% more
reported maximum RSS. Production qualification on Node 24/26, exact discovery/scheduling, complete
coverage, verify/build, privacy and bundle checks pass. The final parallel coverage gate takes
331.95 s, so no additional coverage speedup is claimed; canonical coverage and full verification
remain unchanged. Browser scheduling, recovery and fixture experiments are preserved on
`codex/tsp5-browser-candidates` and excluded from this publication. No further optimization work
is active; this verified unit checkpoint is being pushed directly to main.

## Creative Continuity — implementation planning (2026-09-06)  ✅

*Status note:* the planning deliverable is complete. The later all-wave entry records implementation and current verification; the following paragraphs preserve the original planning boundary.

The owner requested plans that Codex can execute with many agents in parallel or in waves. The
Creative Continuity program defines ten owned specifications and a five-wave implementation
schedule plus the initial contract/evidence checkpoint. Planning used a stable isolated checkout
at `f69f12b6`; product code and the active test-performance work were unchanged.

The first release is one source photo, a useful whole-photo tone audition, a detached reviewed
region, a correction that preserves the chosen outside treatment, and exact final acceptance with
coherent native Undo. Source review identified the existing
`executeExactAgentDocumentCommand`/`commitCompletedDocumentResourceCommand` seam for one history
publication, avoiding a general history rewrite. The generic mask-resource defect remains a
separate open issue until the mandatory diagnosis records a repair or a reviewed-path disposition.

Later waves add bounded instruments and retained directions, actual-recipe project rehearsal,
visual model planning, explicit reference borrowing, project examples and per-target exposure/white
balance decisions. Existing `AgentAssignmentRecordV1` supplies identity; new creative state does
not become a second task system. Shared types have one owner; numerical/candidate derivation has
one owner; existing Workspace/Canvas/store integration has one writer at a time. Independent
packets run in separate worktrees and the integrated release receives one quiet full gate.

The [program](.codex/north-star-creative-continuity.md) is the dependency and ownership authority;
[CC0](.codex/cc0-contracts-and-authority.md) contains symbolic draft decisions with unassigned ADR
numbers. Planning approval does not silently accept new mutation, provider, persistence or adaptive
batch authority. No implementation has started, and no runtime or human-experience proof is claimed
by this documentation round. Status remains todo for implementation.

**Planning verification (2026-09-06):** all eleven program/lane documents are indexed; local links,
source-reference bounds, dependency/ownership checks and independent contradiction review pass.
`npm run docs:check` passes, and `git diff --check` is clean. The docs gate first reproduced a
pre-existing baseline failure: `test:parallel` and `test:coverage:parallel` were absent from the
script index. This planning branch adds those two alias entries without changing either command.
No product tests, provider calls or human experience study ran for this documentation-only change.


## Creative Continuity — all-wave implementation (2026-09-06) ✅

All six waves are implemented in the isolated `codex/creative-continuity` integration branch,
including the latest test-performance main baseline `22720d98`. Independent agents used owned
worktrees and one shared-host writer. ADRs 0076–0079 record the delegated decisions. The
[program and evidence map](.codex/north-star-creative-continuity.md) records exact boundaries.

The mounted experience now includes request → whole-photo preview → reviewed regional
correction → exact Keep → Undo/Redo, Light Balance, retained directions, reviewed visual
planning in the agentic artifact, explicit local references and preferences, project rehearsal,
per-photo adaptation, Stop, expected-head Put Back and fresh review of remaining photos.
Stage-specific native browser tests cover all of these paths, including RGBA8 fallback,
3 MP admission, resource cleanup, phone input and post-disposal preference withdrawal.

The final Compare ownership regression is causally green on `a65b4cf4`. Quiet timing at
`a748b899` measured small-photo warm correction median 86.35 ms and 3 MP median 1496.6 ms;
the latter misses the proposed 150 ms / 1 s targets. Full integration and artifact gates pass as recorded below. Human preference, live-model quality
and remote publication are not claimed.

**Final gate:** `npm run verify:full` passed at `e1469779`: typing, lint 0/0, docs/contracts,
automation/readiness, build, full coverage **14,883 passed / 1 skipped**, editor browser **122
passed**, Agent browser **183 expected outcomes** (one unchanged marked authoring failure),
standalone privacy and all bundle/WASM/precache fences. Coverage thresholds remain unchanged.
Later product/config/dependency diff is empty. Seven legacy standalone cases plus the new
strict visible-photo correction/Keep/Undo/Redo artifact case pass in the documented runs;
agentic **11/11** and its privacy inspector pass. Hosted build/inspection passes with offline
PWA disabled; no production service or deployment claim follows from that artifact check.

The Agent aggregate was deliberately repriced to 487 kB from a fully mounted 483.900 kB
measurement, with all five deltas and the no-duplication/boundary audit recorded on the constant.
Entry, boot, install, non-Agent and WASM ceilings remain fixed. The [program closeout](.codex/north-star-creative-continuity.md#final-implementation-and-verification-closeout--2026-09-06)
records the exact commands, known expected failure, native proof, latency limits and local-only
delivery boundary. All required CC feature waves are complete.

## Creative Partner — detailed experience and delivery planning (2026-09-06) ✅

The owner requested a creative rethink of the agentic harness, followed by a detailed UI/UX
implementation plan for many agents working in parallel and in waves. This documentation round
uses clean `main` at `29f2682e` as its source baseline and records the plan on
`codex/creative-partner-plan`. Product implementation remains todo.

The [CP program](.codex/north-star-creative-partner.md) and five linked specifications define
persistent Ask; Guide Me, Work With Me and Finish for Me; global/local/Keep/global continuity;
typed photographic composition; reviewed regions/protection; visual comparisons; explicit
project context; draft-first series; Activity; manual demonstration; and route migration.
The experience specification includes desktop/phone/keyboard/IME states, ordinary conversational
replies, partial/no-change/unsupported outcomes, source drift, Stop/recovery and return to manual
editing. Finish prepares an editable result for exact final Keep.

Twenty owned execution packets run through W0–W6. CP06-A supplies the first-wave pure compiler
alongside CP02 native resources; later operation expansion follows native qualification. W0
requires design/prototype dispositions and an exact path-to-owner manifest, with later proof
assigned to explicit joins. Storage compatibility precedes writes, and the W4 context-consumer
join covers interpretation, dispatch, stale-work invalidation and private publication. Shared
integration has one writer, with explicit Library/Jobs/verification exceptions. Source-scale,
human/model quality and deployment evidence retain separate status.

**Planning verification:** `npm run docs:check` passes; all six documents are indexed; 38 local
links/anchors resolve; CP00–CP19 coverage and a 33-node staged dependency DAG check pass;
independent architecture, UX and adversarial review findings are reconciled; `git diff --check`
is clean. The existing product, build and dependency files are unchanged. No product tests,
provider calls, human study, implementation completion or deployment are claimed by this plan.


## RF1 — reviewed refactor implementation (2026-09-08) 🔵

The owner authorized implementing the completed audit against landed `a9aa3359`.
All governing bounded packets are integrated; the [program](.codex/rf1-audit-implementation.md)
records their ownership, invariants, exact evidence and explicit feature deferrals.
The original planning checkout remains untouched.

The accepted implementation is published to `main` at
`fb400a86b810352b5b83571d984cd790fa0e21f1`. The publication receipt records
202 commits from `a9aa3359`, a successful push, and matching remote and local
`main` heads. This is publication evidence only; it makes no deployment claim.

Accepted scoped evidence includes the complete predecessor corpus at `3f3ad147`
(1,312 files / 16,653 tests passed; one file / 33 tests skipped), the five-case
hosted browser composite, local SQL 15/106/73 pgTAP and concurrency qualification,
and the unchanged built geometry flow at `8499664a`: offline execution, exact
pixels and History, post-edit review, real context loss/restoration and repeated
Undo/Redo. These receipts retain their exact source and external-service limits.

The source-bound c0 final gate passed `npm run verify` and all three build,
privacy, artifact, budget, residency, and mode-map checks. Its exact
source-equivalence receipt confirms that `fb400a86` changes only the Agent
Playwright assertion file; the scoped production, configuration, and Library
canary source trees are unchanged. That gate used the owner-approved BOOT cap
of 528 kB, and the Agentic-only optional aggregates remain 668/357 kB.

At clean `fb400a86`, the sanitized Node 24 serial Vitest corpus passed: 1,320
files passed, one skipped; 16,692 tests passed, 33 skipped; zero errors. The
five-case built Agent canary also passed at that head. The one-case Library
offline canary passed at `c0d0ab2`; the final source-equivalence receipt carries
that qualification to `fb400a86` without claiming rebuilt bundles are
byte-identical.

Two separate qualifications remain open. The Archive-result Cancel failed to
dismiss in an earlier trace; whether that failure predates RF1 remains
unresolved pending current/baseline attribution. The Chrome + VoiceOver check
at actual 200% zoom also remains open. Historical localhost `EPERM` and earlier
failing-corpus receipts remain historical observations; they are superseded for
automated RF1 qualification by the successful final receipts. No deployment,
live provider, or live hosted-service qualification is asserted.

## RF2 — geometry, styled text and custom Library transactions (2026-09-09) ✅

The owner authorized the [RF2 program](.codex/rf2-followup-geometry-text-library.md)
against published `fb400a86`. The immediate RF1 documentation correction is complete.
Independent worktrees isolate pure geometry planning, checked resource transforms,
styled-text splicing and native input, Library transaction lifecycle changes, and
host integration. RF2 is preserved in a separate local worktree; the original
checkout and remote `main` were at `fb400a86` at the initial local handoff.

The geometry plan preserves editable text/vector sources through the existing
affine and perspective-quad model, maps active selection coverage and document
metadata, and distinguishes source-local masks from document-grid masks. Text
splices retain explicit input ranges, paragraph split/join semantics and source
style ownership through Unicode resegmentation. The custom Library envelope
preserves transaction scope and completion-only publication; project companion
cleanup streams primary-key deletes with transaction rollback. The small Ask
display selector has no claimed performance improvement.

Implementation and automated qualification are complete. Clean `c49f3022` passed
16,824 tests across 1,336 files (33 tests and one file skipped), all 12 combined
Chromium geometry/text/Library journeys, and `npm run verify`. The corpus includes
the real WebGL resource matrix. The later budget/spec-only `831b4833` passed
standalone, hosted and agentic artifact/privacy/budget checks; its largest boot
bundle is 530.45 kB gzip under the calibrated 531 kB cap. All other numerical and
residency guards remain intact. Product sources are unchanged after `c49f3022`;
final closeout after `831b4833` changes documentation only.

On 2026-09-09, the owner subsequently raised `BOOT_GZIP_BUDGET_BYTES` to
**700 kB gzip** for development headroom. This changes the acceptance threshold
without adding shipped bytes or changing loading paths; the rationale is recorded
beside the constant. All other budgets and source-shape guards remain intact.

The durable local worktree and receipts are under
`/Users/josenunez/Documents/Photo Editor Refactor Followups 2026-09-09` on
`codex/refactor-followups-20260909`. The owner subsequently authorized direct
publication of the completed round to `origin/main`; the external
`publication-receipt.json` records the confirmed remote SHA. Publication changes
only documentation after qualification. No deployment qualification is claimed.
Native OS IME remains manually unqualified, and RF1's two separate
manual/attribution qualifications remain open.
