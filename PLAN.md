# Build Plan & Milestones

This file tracks current work and recent outcomes since 2026-09-29. Earlier
rounds are indexed below under [`docs/plan/`](docs/plan/). Archives retain dated
evidence and historical requirements. Older entries received prose edits on
2026-09-12; each qualification receipt describes its recorded checkout and scope.

## Working agreement (current)

Follow the owner's most recent session instruction when choosing an implementer,
model, and division of work. Repository guidance does not override the active
session's tool availability or the owner's request. [AGENTS.md](AGENTS.md) defines
implementation and verification requirements; [CLAUDE.md](CLAUDE.md) describes the
Claude handoff workflow.

Write each milestone's bounded spec in [`.codex/`](.codex/README.md) before editing.
Use one writer per worktree, explicit file ownership, serial integration, and a
shared final gate. Historical implementer assignments belong to the dated rounds.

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
| [IMP31R, IMP62, quality and navigation rounds](docs/plan/12-imp31r-imp62-and-navigation-rounds.md) | 20 | 2026-08-31 → 2026-09-03: the IMP31R re-land, the flake diagnosis, billed live-Gemini validations, the branch-estate retirement, ADR 0068, QR1, IMP62 waves 1–4b and B1, the coherence pass, and navigation rounds 1–4. |
| [The Canvas Reply program](docs/plan/13-canvas-reply-program.md) | 35 | 2026-09-03 → 2026-09-05: the planning round, the byte runway, cr1–cr9 and their cuts, the fence reprices, the RENAME lane, the critics and calibration corpus, and the program close. |
| [APS1, TSP1–4, Creative Continuity and Creative Partner](docs/plan/14-tsp-creative-continuity-and-creative-partner.md) | 9 | 2026-09-05 → 2026-09-07: Pure Agent Run plan staging, the four test-suite performance rounds, and the Creative Continuity and Creative Partner programs from planning to delivery. |
| [Refactor, test performance, and quality rounds](docs/plan/15-september-08-10-quality-and-performance.md) | 12 | 2026-09-08–10: RF1–RF3, TSP5, process isolation, parity measurements, Metal blur, browser sharding, CI proof reuse, consent ordering, and GR1–GR2. |
| [Decision history behind AGENTS.md rules](docs/plan/16-agents-md-decision-history.md) | 5 | The dated measurements behind rules that `AGENTS.md` now states without narrating: the Prettier rejection, the IMP56 record guards, the GR1/QR1a hook-dependency backlog, the on-demand evictions and the AX15a boot reprice, and the 2026-09-15 two-tier verification decision. |
| [Comment audit (2026-09-16)](docs/plan/17-comment-audit-2026-09-16.md) | 8 | The read-only comment audit that preceded TRIM1: six Opus readers over every non-test file with ≥ 100 comment lines, one judge; the verdict (13.7 % of lines are comments, ≈ 1.24 % of the tree removable, six lines restate code), the seven defect classes, the seven-rule standard with verified pairs, the test-pinned traps, the gates, and the six lanes. |
| [Bundle fence history](docs/plan/18-bundle-fence-history.md) | 4 | The superseded reprice arguments for the four byte budgets in `scripts/check-bundle-budget.ts`, one section per constant in date order: BOOT 520→700, install-precache 1050→1126, Agent on-demand 300→642, non-Agent on-demand 201→351. The gate keeps each constant's current justification and one lineage line; TRIM1 retired the "a fence carries every reprice it has had" policy that stacked them. |
| [Performance and UX rounds (2026-09-11–22)](docs/plan/19-september-11-22-performance-and-ux.md) | 26 | PERF1–PERF3, HUNT1–HUNT2, the 2026-09-12–16 cleanup, UI, Autopilot, shape, trim and CI rounds, One Agent Surface, and UX10–UX14. Historical outcomes and deferred qualification limits remain with their original headings. |
| [UX rounds (2026-09-26–27)](docs/plan/20-september-26-27-ux.md) | 2 | UX15's seventeen-pass experience program and FIX2's stored-History and UI-census integrity repairs, with their dated qualification evidence and limits. |
| [Agent engine and UX rounds UX16–UX30](docs/plan/21-agent-engine-ux-september-28-29.md) | 15 | 2026-09-28–29: Stop and intake, accounting, selection observations, review and recovery, layer requests, compound goals, and readable adjustment plans. Dated qualification and limits remain with each entry. |

## Open work

This list separates active work from historical proposals and unqualified checks.
A completed round may retain explicitly deferred work; its completion marker applies
only to its accepted scope. Recheck a dated candidate before scheduling it.

- ✅ **Node 24 bundle qualification** — resolved on 2026-09-12 by AUTOPILOT1's
  production minification and dependency-routing work. The final standalone
  artifact at `99a2d3a0` measures 346.03/351.00 kB for non-Agent on demand, with
  every other byte, shape and precache gate also passing on Node 24.20.0.
  [Final evidence](.codex/autopilot1-one-prompt-mode.md#verification-evidence).
  The cleanup round originally reproduced the non-Agent
  aggregate failure on its starting revision: 351.53 kB gzip against 351 kB,
  compared with 351.51 kB after cleanup. Both artifacts passed when measured with
  the installed Node 26 compressor, which did not qualify the required Node 24
  gate.
  [Matched measurements](.codex/cleanup-docs-20260912.md#bundle-baseline-investigation).
  The subsequent UI round measured 351.50 kB before its changes and 351.53 kB
  afterward on Node 24.20.0 with unchanged budgets; the aggregate still failed then.
  [UI-round measurements](.codex/ux-20260912-editor-experience.md#fresh-baseline-evidence).
  UI round 2 measured 351.52 kB on both its baseline and final executable source
  at the reported precision; that dated result preceded the resolution above.
  [Round 2 measurements](.codex/ux2-20260912-workflow-clarity.md#verification-evidence).
- ✅ **Agent selection-mask resources** — resolved by FIX1's native resource
  allocation and exact undo/redo; the repair includes selection-derived pixel
  coverage and refusal without a resource bridge.
  **Status note (2026-09-28):** current execution and Canvas wiring confirm that
  this earlier checkbox was stale. [FIX1 evidence](.codex/fix1-20260916-ci-fences-tooling.md).
- ⬜ **Unscheduled UX and automation proposals** — use the
  [IMP62 re-screen](.codex/imp62-improvement-round.md), with the
  [original sweep](docs/plan/11-ux-agent-sweep-menu.md) as historical context.
  The re-screen's counts are dated findings, not a current backlog census.
- ✅ **Series-intent browser intermittency** — FIX1 traced HUNT1's timeout to a
  late companion route probe overwriting the kept-run status. The guarded writer
  preserves that status and its witness; a regression failed on the original
  source and 72 browser repetitions passed under the reproducing load.
  **Status note (2026-09-28):** the current guard and regression remain present;
  this closes the stale checkbox using [FIX1's recorded evidence](.codex/fix1-20260916-ci-fences-tooling.md).
- ⬜ **Text wrap parity divergence (CS3b)** — `src/lib/text/text.ts` unifies the two
  pre-CS3a wrappers into one implementation while each caller keeps its exact behaviour for
  a token wider than its box (three recorded differences); `text.legacyParity.test.ts` pins
  both modes. Converging them on data is CS3b's work and changes auto-fit font sizes on any
  layer whose text carries a word wider than its box. Recorded here from the JSDoc by TRIM1.
- ✅ **Agent Run focus handoff `kept-typing`** — UX10 added the persistent
  Review waiting notice and focus-only route to protected plan/proposal decisions.
  **Status note (2026-09-19):** closed by UX10; its full gate and browser evidence
  are recorded in [the UX10 receipt](.codex/ux10-agent-experience.md).
- ⬜ **Lab council seam cassettes** — `studio/lab/labCouncilSeam.ts` still needs a
  cassette-backed `LabCandidateSourceV1`, passed to `runDesignLabV1`, and one re-baseline that
  drops the scorecard's "council is not in this loop" line. Recorded from a work plan in
  source by TRIM1 lane L2.
- **Separate qualification limits** — RF2 did not qualify native OS IME. PERF3
  did not newly qualify dedicated Content-Aware Scale VoiceOver, actual 200% zoom,
  coarsened-clock latency, or the 512 MiB retained-byte ceiling. These remain
  distinct from the recorded automated passes.

RF1's manual Cancel-attribution and VoiceOver checks were reported passed by the
owner on 2026-09-10; they are recorded in [archive 15](docs/plan/15-september-08-10-quality-and-performance.md).
Other dated follow-ups remain with their owning records until reviewed; this list
is not an assertion that every historical proposal has been implemented.

The one-prompt Autopilot task landed under
[the one-prompt mode specification](.codex/autopilot1-one-prompt-mode.md) and
[ADR 0087](docs/adr/0087-agent-autopilot-task.md); the One Agent Surface program then moved
the consent ladder into that task's grant under
[ADR 0088](docs/adr/0088-one-agent-surface.md) and
[its north star](.codex/north-star-one-agent-surface.md), whose integration record holds each
milestone's receipts. Delivery evidence and qualification limits are recorded in the rounds below.

---

# Recent rounds (since 2026-09-28, oldest first)
## UX31 — Explicit Repeated Effects and Plan Consent (2026-09-29) ✅

Align the plan preview-consent checkbox with its first text line; qualified
desktop and phone captures show the existing control midway down its detail.
The one-class layout change is committed at `8dd25192` with 394 quick tests.
Separately reproduce the source-identified repeated-invert completion path
before changing the classifier. Preserve semantic restatements and all consent,
execution, resource and bundle boundaries. [The UX31 spec](.codex/ux31-explicit-repeated-effects.md)
defines serial ownership, decisive baseline evidence and one shared frozen gate.

The mounted baseline confirms one invert followed by local-agent-completed for
the explicit repeated request. Commit `d0ee3211` refuses that shape before
planning, preserves single/restatement controls, and reuses exact shared
imperative grammar. Four original-product regressions fail; candidate focused
310 tests and quick 1,989 tests pass. Source review is clear. Correct standalone
preflight passes at 641.94/642 kB Agent Run; an accidental optional-agentic
measurement is retained for separate baseline attribution. Final combined qualification is recorded below. The spec records
the distinct one-clause followed-by candidate for later reproduction.

First frozen gate `1fb31149` is red on one existing consent-revocation pointer
timeout: units (19,746) and editor browsers (200) pass; Agent browsers pass 273
and fail one. The exact old test passes three baseline and three candidate
repetitions, leaving timing attribution inconclusive. Test-only `8ee585f5`
revokes during the pending inspection decision, pins its action identity and
requires fresh consent while unfinished. Three native repetitions, quick and
independent review pass; combined qualification follows below. Desktop/phone visual acceptance
and new refusal/consent interaction cases passed in the first gate. Optional
agentic size attribution confirms the baseline already exceeds 668 kB at
676.07; no limits change and that artifact remains unqualified.

UX31 focus follow-up: frozen `63223476` has a timing-sensitive AppShell focus
failure: `verify` passes in 54s, then `test:parallel` reports 1,549 files /
19,745 passed, one failed, 32 skipped in 3m21s, and downstream stages do not
run after 4m16s. At `63223476`, the full AppShell file reproduces narrow
fail/pass/fail evidence; AppShell source is unchanged from `1fb31149`. A clean
`519a1b62` baseline full-file run is fail/pass/pass, establishing a preexisting
latent defect without a three-run frequency comparison. The initial modal
repair remains an independent ordered-candidate restoration
fix: it never queries a future tree and yields to newer focus. Trace confirms
the shared-gate Inspector failure comes from `AppShell.tsx`'s hub/Zen handoff
frame. The final AppShell repair snapshots its current canvas, rechecks lost
focus and target eligibility, and cancels stale frames on cleanup; focused tests
cover unmount/new-tree and same-mount deliberate-focus cases.


Final frozen `78566449` qualifies the combined changes on Node 24.20.0 in
17m26s: 1,550 unit files / 19,753 tests passed with 32 existing skips, 200 editor
browsers, 274 Agent Run browsers, five viewport census and unchanged bundle
limits. Agent Run measures 641.97/642 kB gzip. Native repeated-effect refusal,
consent activation/revocation and normal focus restoration pass; fresh desktop
and phone visual review is clear. Privacy inspection and local HTTP smoke pass;
all owned processes are stopped. Earlier red gates and their actual diagnoses
remain preserved. Documentation-only closeout retains frozen executable parity
for local main fast-forward and quick verification. Durable evidence and final
landing refs live in the primary checkout's
`.artifacts/test-results/ux31-qualification-1fb31149/`.
Publication remains local and the heartbeat stays active. The separate
optional-agentic artifact remains over its prior baseline budget and unqualified;
the followed-by one-clause defect is subsequently confirmed in UX32 below.


## UX32 — Conflicting Parameter Bindings (2026-09-29) ✅

**Status note (2026-09-29):** combined repair and unused-metadata removal are
qualified at frozen 28970619. The shared gate passes, with the final standalone
Agent bundle at 641.25/642.00 kB. Local landing uses documentation-only closeout.

Reproduce the UX31 follow-up where a single clause requests Exposure 0.2 followed
by another Exposure 0.5. The source hypothesis is that Plan pace can keep the
first value and finish after one edit. Establish actual mounted completion with
valid observations before a bounded ambiguity refusal, preserving supported
single goals and parameter continuations. [The UX32 spec](.codex/ux32-conflicting-parameter-bindings.md)
sets serial ownership, original-source proof and unchanged authority/bundle
limits. Main begins at qualified `95e2c810`; no product repair is accepted yet.


The corrected exact-goal mounted baseline at `73cffbe9` confirms both differing
and equal repeated Exposure values collapse to one exposure 0.2 edit, then
result-kept / finished. Single Exposure and canonical brightness/contrast
continuation controls pass with valid measurements. Early wrong-goal and fixture
probes are retained as diagnostic errors. The accepted repair scope is numeric
binding uniqueness before direct-plan admission for adjustments and effects,
preserving the existing grammar and one value per field. A minimal existing
refusal-copy correction explains that rule. No implementation is qualified yet.

The reviewed candidate checks numeric bindings per matched raw clause, preserving
normalization, forward-first reads, parameter continuations, adjacent settings,
parameterless restatements and distinct operations sharing a field. It rejects
equal or unequal repeated values before direct or partitioned plans, with clearer
one-value-per-setting recovery copy. Original focused source fails five new
regressions / 253 pass; exact original shared-threshold controls pass 2/2.
Root quick checks pass 101 files / 1,662 tests, and the standalone build passes.
Independent review clears the retained semantics. The final root test assertion
and documentation have a separate quick/check log in the retained-candidate
evidence directory.

The bundle remains 0.12 kB over the unchanged limit on pinned Node 24.20.0.
A larger shared-analysis experiment measured 642.17 kB and was discarded in favor
of the simpler reviewed prepass. All measured failures and available diagnostics
remain in `.artifacts/test-results/ux32-candidate-0534ff19/` in the primary checkout.
Native cases are prepared but unrun; the shared frozen landing gate, privacy and
dev smoke await a candidate that fits. Main stays clean at qualified 95e2c810;
this round is not landed or published. Follow-up must establish a bounded,
behavior-preserving size reduction rather than relaxing limits or hiding cost.

Size continuation at daa1b889 confirms the same 642.12 kB baseline. Root finds
the unused exported lexicon-breadth audit table still emitted as a discarded
freeze call. Independent review clears a pure initializer around that fresh
literal only, preserving its direct-import value and recursive freezing while
allowing the unused production data to disappear. Exact artifact absence and
unchanged bundle limits must be measured before combined qualification.

The pure initializer preserves the exact exported table and recursive freezing.
Direct-import coverage and 264 focused tests pass; quick verification passes
1,663 tests. The actual standalone bundle is 641.21/642.00 kB, with audit markers
absent from emitted Agent roots and every existing bundle limit passing.
Independent final review is clear. The combined candidate is ready for a frozen
shared gate, including the new native repeated-value cases, then privacy and
HTTP smoke. Main remains 95e2c810 until that qualification completes.


**Closeout:** frozen 28970619 passes the shared standalone gate in 17m44s:
1,550 unit files / 19,766 tests passed with 32 existing skips, 200 editor browser
cases, 276 Agent Run cases, five viewport checks and every unchanged bundle limit.
Both new equal/conflicting numeric browser refusals pass before mutation; the
supported Brightness/Contrast plus Sharpen plan still keeps both edits. Final
Agent Run is 641.25/642.00 kB gzip; unused audit markers are absent and operative
planner data remains. Privacy and HTTP startup checks pass; owned processes stop.
Only docs differ from the frozen executable tree before clean local main
fast-forward and quick verification. Durable evidence and exact landing refs live
in .artifacts/test-results/ux32-qualification-28970619/ in the primary checkout.
The optional agentic artifact remains separately unqualified. Nothing is pushed
or deployed, and the continuous heartbeat stays active.

**Next bounded UX finding:** the secondary status panel falls through to a raw
local-planner-no-safe-action label. Reuse the existing polished status sentence
for that exact key, preserve telemetry and the detailed notice, and extend the
existing copy.policy.test.ts contract. Record native focus after refusal if that
slice investigates focus; current source review alone does not establish it.


## UX33 — Clear Local Refusal Status (2026-09-29) ✅

Follow the bounded status-copy finding in the UX32 closeout. Main and the reused
agent-engine-ux worktree begin clean at d93d2e90. A focused regression confirms
that local-planner-no-safe-action renders the raw code while the existing
local-agent-no-safe-action key has the correct sentence. The repair shares that
sentence across both keys, preserving the recorded reason, stage, detailed
notice, consent and every execution boundary. The sentence makes no claim that
an earlier step changed nothing or was undone.

One builder owns copy.ts, its existing policy test, the existing four native
refusal cases and CHANGELOG; root owns this record and integration. This is a
bounded fix covered by its commit and tests, not a new subsystem or authority.
Baseline: one expected failure / 21 passing tests. Fixed: 22 focused tests and
79 quick-test files / 1,222 tests pass. A misplaced mounted assertion against an
unmatched-goal fixture was removed; its diagnostic is retained. Independent
review clears diff 71ac81462b7e34c5b0af95be79caa0a688460e86a554e9142b07f957b43ac426.
The four existing browser refusal cases now also assert the readable sentence
on the exact finished/status-code panel while preserving their no-mutation checks.

Freeze the combined source, then npm install and one shared standalone gate on
Node 24.20.0, followed by privacy inspection and owned local HTTP smoke. Keep all
bundle limits and lazy boundaries. Only documentation may differ before local
main fast-forward and its quick check. Evidence is staged under
/private/tmp/ux33-status-copy/ and will be copied to primary .artifacts/test-results/.
No browser pass or new qualification is claimed yet. The heartbeat remains
active; publication stays local. The native refusal-focus question recorded in
UX32 is still an evidence gap, with no focus change in this repair.


**Closeout:** frozen 5db9cccf4489831c4ac0c7a18328e288cb0ba790 passes the shared
standalone gate in 17m32s: 1,550 unit files / 19,767 tests passed with 32 existing
skips, 200 editor browsers, 276 Agent Run browsers, five viewport checks and every
unchanged bundle limit. All four native refusal cases display the readable
sentence on the exact finished/status-code panel, retain the goal, and preserve
document revision and History. Agent Run measures 641.22/642.00 kB gzip.
Privacy inspection passes; owned HTTP smoke returns 200 with 2,601 bytes and the
server process group stops with no listener remaining. Runtime stays Node
24.20.0 / npm 11.16.0 / zlib 1.3.2.1-motley-42c2f19; both build-mode flags are
unset and package-lock.json is unchanged.

The first gate launch accidentally used primary main d93d2e90 despite recording
candidate preflight. Root detects primary paths and the old unit count, confirms
the running process cwd, stops only its owned process tree, and preserves the
run as INVALID_CHECKOUT. It provides no candidate qualification. The corrected
launch binds cwd, clean status and exact SHA in the same invocation; an independent
verifier confirms those process paths and all passing candidate results.

Only PLAN.md and the existing UX32 spec change after qualification. Local main
landing requires executable parity, a clean fast-forward and its quick check.
Durable evidence and exact landing refs live in primary
.artifacts/test-results/ux33-qualification-5db9cccf/. Publication remains local;
the continuous heartbeat stays active. Optional agentic remains separately
unqualified from the earlier rounds.

**Follow-up status (2026-09-29):** UX34 below resolves this bounded finding.
The read-only audit confirmed that other closed local
refusal codes still become machine phrases in the live status and stored Agent
Run history. The ordinary unmatched-goal fixture is an example. Keep the existing
detailed live notice; consider a compact closed-code status summary and the
existing reason explanation in opened history, preserving stored codes and the
new exact no-safe-action wording. Avoid claims that nothing changed when a prior
step may have committed. No implementation or new browser proof for that broader
follow-up is included here; refusal-focus behavior remains a separate evidence gap.


## UX34 — Local Refusal Explanations (2026-09-29) ✅

At clean 26bf2837, the remaining closed local-planner refusal reasons still show
machine phrases in live status and stored Agent Run History. Keep the live detail,
resolve known reasons through the existing closed copy table, use a short summary
and compact History row label, and restore the exact explanation in opened History.
Scope earlier-edit context explicitly without changing recorded reasons or state.
[The UX34 spec](.codex/ux34-local-refusal-explanations.md) records the hypotheses,
serial ownership, original-source regressions, native acceptance and unchanged
limits. Implementation b7a3fca4 is reviewed: a closed own-key reason resolver,
compact status and row copy, and exact opened details with prior-edit context.
Original-source behavioral regressions fail; final focused tests pass 118 cases
and the quick gate passes 79 files / 1,228 cases. Two new desktop/phone browser
cases pass along with the shared gate on frozen d7377008 in 17m33s: 1,550 unit
files / 19,773 passes / 32 existing skips, 200 editor browser cases, 278 Agent Run
browser cases, five census viewports and every unchanged bundle limit. Agent
on demand is 641.38/642.00 kB gzip. Standalone privacy and the owned dev HTTP
smoke pass; all qualification listeners are stopped. Desktop/phone screenshot
review is clear. Only documentation changes after the gate, including archive 19
under this plan's size rule. Exact parity, local landing refs and final main quick
are retained in primary .artifacts/test-results/ux34-qualification-d7377008/.
No new authority or remote publication is included; the heartbeat stays active.

**Follow-up status:** UX35 below resolves the phone History header's compressed
privacy description. The separate refusal-focus audit finds no proven defect;
no focus change is included.


## UX35 — Responsive Run History Header (2026-09-29) ✅

At clean 0d67bbe6, UX34's native phone screenshot shows History's privacy
sentence compressed beside Compare/Refresh. The header is an unwrapped flex
row inside an inherited-width panel. Use intrinsic wrapping so the description
keeps useful width and controls move below it when needed; preserve copy, focus,
buttons and storage semantics. [The UX35 spec](.codex/ux35-responsive-run-history-header.md)
records class-only scope, exclusive ownership, native baseline/acceptance and
the unchanged shared gate. Implementation 725e6bab changes three class strings.
The native baseline passes desktop and fails phone at 76px copy width in a 245px
header; the initial changed-label locator diagnostic is retained separately.
Existing History units pass 44 cases and final quick passes 20 files / 374 cases.
Review is clear. Frozen 5c0d573b passes the shared gate in 17m30s: 1,550 unit
files / 19,773 passes / 32 existing skips, 200 editor browser cases, 278 Agent Run
browser cases, five viewport checks and every unchanged bundle limit. Agent Run
remains 641.38/642.00 kB gzip. Root and independent UX review clear the actual
desktop/phone header and detail captures; phone copy uses the panel width and
actions wrap below it. Privacy inspection and the owned dev HTTP smoke pass;
qualification listeners are stopped. Only this plan and the UX35 spec change
after qualification. Exact parity, local landing refs and main quick evidence
are retained in primary .artifacts/test-results/ux35-qualification-5c0d573b/.
Publication remains local and the continuation heartbeat stays active.

**Follow-up status:** UX36 below reproduces and resolves long unbroken goal
overflow in narrow History Compare rows.


## UX36 — Contained History Compare Rows (2026-09-29) ✅

At clean fd601e82, inspect UX35's source-only question about long unbroken goals
inside narrow History Compare rows. [The UX36 spec](.codex/ux36-contained-history-compare-rows.md)
requires a real local run and stored receipt before measuring native desktop/phone
geometry. Product editing is contingent on a baseline failure; the suggested
repair adds min-w-0 to the existing row button without changing goal text,
selection, focus, storage or authority. Original short-goal acceptance remains.
The native baseline establishes a real long-goal phone failure: its right edge
is 386px against the History boundary of 362px; the other three cases pass.
The one-class implementation 7eee793d is reviewed, existing History units pass
44 cases, and final quick passes 20 files / 374 cases. Frozen c4726cf2 passes
the shared gate in 17m37s: 1,550 unit files / 19,773 passes / 32 existing skips,
200 editor browser cases, 280 Agent Run browser cases, five census viewports
and every unchanged bundle limit. Agent Run measures 641.37/642.00 kB gzip.
Native geometry and keyboard checks pass; root and independent UX review clear
the actual desktop/phone Compare rows. Privacy inspection and owned dev HTTP
smoke pass, with qualification listeners stopped. Only this plan and the UX36
spec change after the gate. Exact parity, local landing refs and main quick
evidence are retained in primary .artifacts/test-results/ux36-qualification-c4726cf2/.
Publication remains local and the continuation heartbeat stays active.

**Next engine question:** a mixed Invert and Brightness-Contrast request joined
with plus may follow only the higher-ranked intent and later report completion.
This is an untested source hypothesis; first reproduce the exact planner/policy
sequence and compare then-separated and standalone controls. UX36 adds no engine
or grammar change.


## UX37 — Unsegmented Mixed Goals (2026-09-29) ✅

**Status note (2026-09-29):** Qualified with UX38–UX42 on frozen 58a42fee;
the interrupted gate below is historical. See UX42 for complete evidence.

At clean 5a941a46, UX36's source hypothesis reproduces in the mounted Plan path:
Invert plus Brightness-Contrast yields only one adjustment and finishes with
Invert omitted. Ordinary execution is not demonstrated; its probe stays paused
at inspection review. [The UX37 spec](.codex/ux37-unsegmented-mixed-goals.md)
records the exact baseline and a refusal-only repair before incomplete plans can
be presented. Raw-clause and exclusive full-operand checks preserve parameter
continuations, ordered then plans, composite precedence and authority boundaries.
Independent review is clear; focused tests pass 344 cases and quick passes 1,692.
Pinned standalone build/bundle preflight pass with Agent Run 641.57/642.00 kB gzip.
**Owner Stop (2026-09-29):** heartbeat PAUSED; work is locally committed at
d423eaf0 and has not landed. The shared gate passed verify, 1,550 unit files /
19,795 tests (32 existing skips), and all 200 editor browser cases, then was
interrupted by the user's Stop during Agent Run browsers. Owned processes and
listeners are gone. No full qualification, native UX37 completion, census,
privacy or smoke is claimed. Main remains clean at 5a941a46. Partial evidence
and cleanup receipts are in primary .artifacts/test-results/ux37-stopped-d423eaf0/.
Owner resumed on 2026-09-29 with testing deferred until they say done; UX38
records the new verification timing. UX37 remains unqualified for landing.


## UX38 — Fresh Goal Recovery (2026-09-29) ✅

**Status note (2026-09-29):** Testing was later authorized; the prepared
regressions and shared frozen gate pass under UX42. Earlier deferral is historical.

The owner resumed work with all testing deferred until they say done. Source
inspection and independent review guide bounded local changes; no tests, builds,
quick checks, browser checks or gates run meanwhile. Main stays at 5a941a46.
[UX38](.codex/ux38-fresh-goal-recovery.md) addresses old local refusal presentation
retained after an editable goal changes. Preserve actual stored receipts,
current-source recapture warnings, locked decisions and authority boundaries.
Native reproduction and combined qualification are explicitly deferred.
Source implementation clears stale refusal notice/intent/suggestions on a changed
unlocked goal and in explicit non-controller Start Over/Clear. Idle status hides
only known local refusals; actual terminal codes and persistent History stay
unchanged. Active Stop and current recapture warnings remain intact by source
inspection. A few assertions are prepared but unrun; all execution stays deferred.

## UX39 — Continuation and Plan Clarity (2026-09-29) ✅

**Status note (2026-09-29):** Qualified in UX42's shared gate on 58a42fee;
changed-source and same-source continuation plus mixed-plan list checks pass.

[UX39](.codex/ux39-continuation-and-plan-clarity.md) follows two independent source
findings: changed-source continuation rejection retains old continuation context,
and the plan list heading implies every step changes the document. Clear the
closed continuation seed beside the existing handoff rejection and use “Plan
Steps” for the mixed read/edit list. Keep the current flow, consent, Stop and
accounting. Implementation and source review proceed locally; all dynamic checks
and combined qualification remain deferred until the owner authorizes testing.
Both changes are implemented. Source review corrected the prepared continuation
assertion to target the carried seed, with a positive assertion before rejection.
The existing same-source context and plan list assertions are retained. No test,
build, browser or other qualification command has run for this candidate.

## UX40 — Continuation Focus (2026-09-29) ✅

**Status note (2026-09-29):** Qualified under UX42, including Space activation
of Continue with the retained goal focused and in view, without a new request/edit.

[UX40](.codex/ux40-continuation-focus.md) addresses a source-proven focus gap:
Continue in a New Run removes its focused button without focusing the retained
editable goal. Use the existing focus registry after the transition, preserving
any newer connected focus. Run preparation, consent, budgets and document state
stay unchanged. Implementation and independent review are source-only; all
testing and combined qualification remain deferred by the owner.
Implementation returns to the retained goal after the existing state updates and
preserves a newer connected focus owner. One existing assertion is prepared but
unrun. The spec records a separate source-supported preview recovery candidate:
a revoked capture can overwrite the new source's recapture status with a capture
failure. Its lock-release/render implications need a separate bounded pass.

## UX41 — Preview Cancellation Recovery (2026-09-29) ✅

**Status note (2026-09-29):** Qualified under UX42 after its bounded repair
for stale preparing UI on document replacement and goal editing.

[UX41](.codex/ux41-preview-cancellation-recovery.md) addresses the old preview
capture overwriting current source-recapture guidance with a renderer failure.
Source review checks revocation identity, lock ownership, rendering after cleanup
and the post-commit/local-recovery callers before implementation. Preserve exact
preview admission, genuine failures, Stop, consent, accounting and undo. All
tests, builds and combined qualification remain deferred by the owner; main stays
at the last qualified baseline.
Implemented quiet stale-capture retirement and a render-state preparation flag
while retaining synchronous exclusion until cleanup. Current capture errors and
exact retained post-commit Stop capture keep their existing behavior by source
review. A small delayed-source-change regression is prepared but unrun; existing
genuine-failure coverage remains intact. No runtime or bundle result is claimed.

## UX42 — Agent Run Closeout (2026-09-29) ✅

The owner requested a stopping point, testing/fixes, then a push to main. The
heartbeat is PAUSED. [UX42](.codex/ux42-agent-closeout.md) qualifies UX37–UX41
together and fixes stale preparing UI after document replacement or a goal edit.
Both delayed-capture regressions fail before the repair and pass afterward;
independent source and screenshot review are clear. UX15/FIX2 plan archive parity
is preserved. The two later source discoveries remain deferred.

Frozen 58a42fee passes the complete gate in 18m31s: verify, 1,550 unit files /
19,800 tests (32 existing skips), 200 editor and 282 Agent Run browser cases,
five-viewport UI census, and unchanged bundle/WASM/precache guards. Agent Run is
641.71/642.00 kB gzip; install-precache is 1123.66/1126.00. Standalone privacy
inspection and owned dev HTTP smoke/cleanup pass. Native Space continuation
focus and both mixed-goal refusals pass. No live paid-provider, VoiceOver,
shipped/agentic artifact or hosted-database result is claimed.

Evidence, including original red regressions and complete browser/census output,
is retained in primary .artifacts/test-results/ux42-qualification-58a42fee/.
Only closeout documentation follows the frozen source. Main publication is
authorized; retain final ancestry, remote SHA and clean-state receipts there.

## UX43 — Preparation Focus (2026-09-29) 🔵

The owner resumed tasteful UI and UX improvements until Stop and said to defer
testing until the end. Published main and the attached worktree begin at clean
b2ddd3c1. The heartbeat resumes with tests, quick checks, builds, browsers,
installs and gates deferred. [UX43](.codex/ux43-preparation-focus.md) addresses
the source-supported late preparation fallback stealing a newer control's focus.
Use existing focus protection and recheck scheduled fallbacks; preserve run
authority, preview/consent, Stop, undo and bundle limits. Source review guides
local implementation. Record unrun acceptance and keep main unchanged.
The null-result fallback preserves connected focus; the finished frame also
checks the current stage. Independent source review has no concrete blocker.
The existing source-switch fixture now asserts focus before and after release;
it is unrun, and no runtime or bundle qualification is claimed.

## UX44 — Result Saving (2026-09-29) 🔵

[UX44](.codex/ux44-result-saving.md) follows the source-supported misleading
repeat decisions while an opted-in local planning example is saving. Keep and
Undo should be inert with a quiet saving label, the consumed checkbox retained,
and Stop available. Reuse the existing one-use eligibility and identity to
protect newer workspace state from late save completion. Root remains the sole
writer, independent review checks the design, and all testing stays deferred.
The candidate uses an opaque-identity presentation hook, derives its saving
sentence only while current, and fences completion against the live document.
An admitted Keep retires the consumed repair offer; repeated settlement gestures
are quiet no-ops. The existing thread fixture has unrun busy/Stop assertions.
No runtime, closure or bundle qualification is claimed; main stays unchanged.
Independent adversarial source review is CLEAR; the local candidate is unqualified.

## UX45 — Reversal Focus (2026-09-29) 🔵

[UX45](.codex/ux45-reversal-focus.md) repairs source-supported keyboard focus
loss when whole-run Undo and checkpoint Rewind reveal or cancel confirmation.
Open on safe Cancel and return to the local reveal control only for an owned
gesture with no newer connected focus owner. Preserve explicit confirmation,
plan withdrawal, async verdict focus and native history/execution semantics.
Root is the sole writer; independent design/review is read-only. All testing
and emitted-byte qualification remain deferred, and main stays unchanged.
The paired candidate consumes local focus requests once, preserves newer
connected focus, and enters on safe Cancel. Existing Cancel and keyboard
fixtures have unrun focus assertions. Independent UX and adversarial source
reviews are CLEAR; the local candidate remains unqualified.

## UX46 — Reversal Verdict Focus (2026-09-29) 🔵

[UX46](.codex/ux46-reversal-verdict-focus.md) follows the asynchronous verdict
focus transition in whole-run Undo and checkpoint Rewind. Preserve a newer
connected control selected while the admitted port is pending, while retaining
verdict recovery for dropped focus and the existing status/alert announcement.
Root is the sole writer; discovery/review is independent and read-only. Keep
execution, outcome classification and history unchanged. All testing and bundle
qualification stay deferred, and published main remains unchanged.
The candidate guards the existing effects without adding a hook, ref or execution
call. Existing held-rollback and unverified-rewind fixtures now establish newer
focus before settlement and assert that it remains, while preserving their
outcome and single-call checks. These assertions are unrun; qualification is deferred.
Independent adversarial source review is CLEAR; the local candidate is unqualified.

## UX47 — Candidate Apply Selection (2026-09-29) 🔵

[UX47](.codex/ux47-candidate-apply-selection.md) follows the source-supported
opacity radio change while another exact candidate is applying. Reuse native
disabled state to hold the displayed choice through the existing busy operation.
Keep proposal nomination, checked application, release, History, Undo and Stop
unchanged. Root is the sole writer and review is independent. All testing and
bundle qualification stay deferred; published main remains unchanged.
The local candidate disables the opacity radios during Apply. A held-application
fixture now checks exact choice, one call and restored availability after stale
settlement; its assertions are unrun. Independent adversarial source review is
CLEAR. The candidate remains unqualified until the authorized end gate.

## UX48 — Output Review Containment (2026-09-29) 🔵

[UX48](.codex/ux48-output-review-containment.md) follows the source-supported
output-review layout risk in a narrow Agent pane on a wide viewport. Reuse
container grids and contain full exact names, patterns and preview images.
Preserve declaration validation, separate output approvals, native controls,
transaction witnesses, release, History, Undo and Stop. Root is the sole writer;
independent review is read-only. All testing and bundle qualification remain
deferred, and published main stays unchanged.
The local candidate changes classes only, using existing container helpers and
full exact-value wrapping. Independent product and adversarial source reviews
are CLEAR. Native containment, zoom/keyboard behavior and emitted bundle fit
remain unrun; this candidate is unqualified.

## UX49 — Live Receipt Feedback (2026-09-29) 🔵

[UX49](.codex/ux49-live-receipt-feedback.md) follows the source-supported older
Copy completion overwriting a newer receipt Download acknowledgment. Use a
two-input presentation satellite with exact action/receipt/run ownership, while
retaining the original clipboard lock through settlement. Preserve explicit
gestures, exact JSON/filename, native fallback, download cleanup and execution
boundaries. Root is the sole writer; design and review are independent and
read-only. All testing, ADR 0068 empirical checks and bundle qualification stay
deferred, and published main remains unchanged.
The local candidate adds the satellite and held resolve/reject assertions,
including same-tick admission, A → B → same A retirement, live run reset,
closure and exact repeated downloads. The copy-policy scanner now covers the
feedback object's message field, with prepared synthetic source forms.
Independent architecture, product and adversarial source reviews are CLEAR;
the reported guard gap is resolved by source inspection. No acceptance ran.
Discarded-render acknowledgment retirement, native behavior, empirical reader
and hook/closure proof, and bundle fit remain deferred. The candidate is unqualified.

## UX50 — Stored Receipt Copy Identity (2026-09-30) 🔵

[UX50](.codex/ux50-stored-receipt-copy-identity.md) follows the source-supported
History label describing B as copying while A's native Copy is pending. Track
the pending entry and distinguish own/other receipt labels while preserving
global clipboard admission, explicit Downloads and late-feedback fences.
Root is the sole writer; design/review is independent and read-only. All testing
and bundle qualification remain deferred, and qualified main stays unchanged.
The local candidate replaces the boolean with a pending id at the existing
state position and adds module-owned idle/own/another labels. Prepared held
resolve/reject assertions cover navigation, explicit Download and next B Copy;
Refresh has an observable reconstructed-entry witness. Independent architecture,
product and adversarial source reviews are CLEAR. All acceptance remains unrun;
the candidate is unqualified.

## UX51 — Unserved Clause Containment (2026-09-30) 🔵

[UX51](.codex/ux51-unserved-clause-containment.md) follows the source-supported
clipping risk for long exact unserved goal text in narrow receipt rows. Reuse
the existing wrapping utility on the shared clause row and preserve full text,
reasons, defensive filtering and receipt/execution semantics. Root is the sole
writer; independent review is read-only. All testing and bundle qualification
remain deferred, and qualified main stays unchanged.
The local candidate adds one existing wrapping class. Independent product and
adversarial source reviews are CLEAR; defensive fixtures and source readers
remain unchanged. Native long-text/near-cap containment, zoom and bundle fit
are unrun. This candidate remains unqualified.

## UX52 — Stored Replay Retirement (2026-09-30) 🔵

[UX52](.codex/ux52-stored-replay-retirement.md) follows the source-supported
revival of a pending Replay after leaving and returning to the same stored run.
Retire its existing id on detail navigation and History reload, while preserving
fresh explicit Replay, lazy loading and native focus. Root is the sole writer;
independent architecture/product design is read-only. All testing and bundle
qualification stay deferred; qualified main remains unchanged.
The local candidate retires Replay at all three boundaries and prepares held
navigation/Refresh/store-replacement assertions with reconstructed-entry
witnesses and fresh reopening. Independent product and adversarial source
reviews are CLEAR. No acceptance ran; this candidate remains unqualified.

## UX53 — History Compare Selection (2026-09-30) 🔵

**Status note (2026-09-30):** pending viewer retirement is implemented in the
local UX54 candidate. Its acceptance remains unrun; pending removal across a
store change remains a separate concern. UX55's independent source reads find
replacement is currently a documented test seam; this is conditional hardening,
and older native same-store reads are already fenced.

[UX53](.codex/ux53-history-compare-selection.md) follows the source-supported
count/action mismatch when a selected stored run is deleted or disappears in
Refresh. Prune only after admitted list results and confirmed removal, keeping
surviving order and same-id choices. Root is the sole writer; independent
architecture design is read-only. All testing and bundle qualification remain
deferred, and qualified main stays unchanged. A separate pending comparison
request can revive after its missing pair is refilled; retirement is a follow-up
with its own held-dialog acceptance, recorded in the spec.
The local candidate applies both functional filters and prepares held Delete,
Clear, missing/same-id Refresh, rejected/unavailable Retry and older-read
assertions. Reverse selection order gives reconstruction an observable age
witness. Independent architecture, product and adversarial source reviews are
CLEAR. All acceptance remains unrun; the candidate is unqualified. The spec
also retains the separate pending-removal/store-replacement ownership concern.

## UX54 — Stored Review Handoff (2026-09-30) 🔵

[UX54](.codex/ux54-stored-review-handoff.md) follows the source-supported
pending comparison revival and older viewer opening over a newer review.
Retire existing requests on changed choices, navigation/reload and explicit
viewer/confirmation handoff; preserve fresh opening, selections and native
focus. Root is the sole writer; independent architecture, product and
adversarial source designs agree. All testing and bundle qualification remain
deferred, and qualified main stays unchanged. The pending-removal/store change
concern in UX53 remains separate.
The local candidate uses the existing viewer states at the reviewed admission
sites and prepares held choice/navigation/reload, reciprocal viewer and safe
Cancel assertions. Fresh comparisons have distinct pair-value witnesses.
Independent architecture, product and adversarial source reviews are CLEAR.
No acceptance ran. Native focus/modal/effect timing and bundle fit remain
deferred; this candidate is unqualified.

## UX55 — History Goal Handoff (2026-09-30) 🔵

**Status note (2026-09-30):** UX56 implements the collapse/reopen follow-up
in a local candidate; acceptance and bundle qualification remain unrun.

[UX55](.codex/ux55-history-goal-handoff.md) follows the source-supported
duplicate brief admission when Use as New Goal is activated again during its
pending live-run handoff. Retain the originating entry identity, disable repeat
admission in the mounted panel, and preserve immediate callback invocation,
feedback ownership and fresh gestures after settlement. Root is the sole writer;
independent specialist review is read-only. All acceptance and bundle measurement
remain deferred, and qualified main stays unchanged. Source inspection rejects
same-store removal resurrection and leaves injected-store ownership as conditional
hardening, with its complete confirmation lifecycle recorded in the spec.
The local candidate adds one pending entry id, shared own/another action copy
and held repeat/navigation/Refresh assertions with exact callback witnesses.
Independent architecture, product and adversarial source reviews are CLEAR.
No acceptance ran; typing, native behavior and bundle fit remain unverified.
The candidate is unqualified. Disclosure collapse/remount remains a separate
handoff-ownership follow-up.

## UX56 — History Handoff Owner (2026-09-30) 🔵

**Status note (2026-09-30):** UX57 implements the separate accessible-hint
follow-up locally; native acceptance and combined qualification remain unrun.

[UX56](.codex/ux56-history-handoff-owner.md) addresses UX55's source-supported
remaining collapse/reopen boundary. Retain only pending goal identity in the
existing disclosure, with an optional controlled state for its panel and local
fallback for standalone panels. Preserve immediate callback invocation, original
goal text, fresh reads on reopen, discarded detail feedback and viewer retirement.
Root is the sole writer; independent source designs agree. All acceptance and
bundle qualification remain deferred, and published main stays unchanged.
The local candidate adds one disclosure state and the controlled/fallback seam,
preserving the one-text callback and existing outcome fence. Prepared real-panel
assertions establish child removal, fresh reads, own/other identity, exact fresh
arguments, open/collapsed settlement and retired-owner isolation. Independent
architecture, product and adversarial source reviews are CLEAR. No acceptance
ran; typing, native behavior and bundle fit remain unverified. The candidate is
unqualified. Whole disclosure/workspace replacement remains outside its scope.

## UX57 — History Accessible Hint (2026-09-30) 🔵

[UX57](.codex/ux57-history-accessible-hint.md) follows UX56's retained
source-supported accessibility issue: History's short aria-label overrides
its visible local-storage subtitle. Remove that single summary attribute so
the visible title and hint supply its name, matching the existing Insights
pattern. Root is the sole writer; independent product and selector review is
read-only. No new fixture is needed for this reversible attribute change.
Native acceptance and all checks remain deferred; published main stays unchanged.
The local candidate removes one attribute and changes no visible text, layout,
state, focus or handoff binding. Independent product and adversarial source
reviews are CLEAR; current selectors, census and source readers need no migration.
No acceptance ran. Native announcements, interaction and combined bundle fit
remain unverified; the candidate is unqualified.

## UX58 — Provider Action Names (2026-09-30) 🔵

[UX58](.codex/ux58-provider-action-names.md) addresses the generic Save and
Forget names in the shared two-provider key control. Include each provider's
API key in the accessible action name while keeping its visible label compact.
Root is the sole writer; independent source review is read-only. No new fixture
is needed for this reversible naming change. All testing, native acceptance
and bundle qualification remain deferred; published main stays unchanged.
The local candidate adds two names and two copy templates. Independent product
and adversarial source reviews are CLEAR; current readers need no migration.
No acceptance ran; native behavior and emitted bundle fit remain unverified.
The candidate is unqualified.

## UX59 — Local Copy Source Choice (2026-09-30) 🔵

[UX59](.codex/ux59-local-copy-source-choice.md) addresses Output Assembly
offering its current target as a source and then reporting a misleading change
when preparation refuses it. Keep that option visible but unavailable, derive
Prepare from current source/target eligibility, and reread the live inventory
at the gesture. Root is the sole writer; independent source design is read-only.
Prepare meaningful same-runtime assertions without running them. All testing,
native acceptance and bundle qualification remain deferred; published main
stays unchanged. Inactive inventory subscriptions and delayed encoding focus
remain separate.
The local candidate adds render/gesture eligibility, module-owned guidance
and six meaningful unrun scenarios with positive real-review and negative
coordinator-admission witnesses. Existing copy readers share unchanged labels.
Independent architecture, product and adversarial source reviews are CLEAR.
No acceptance ran; typing, native behavior and emitted bundle fit remain
unverified. This candidate is unqualified.

## UX60 — Encoding Verdict Focus (2026-09-30) 🔵

[UX60](.codex/ux60-encoding-verdict-focus.md) follows the supported delayed
encoding-focus issue retained by UX59. Preserve a newer connected focus choice
when an uncertain or stale verdict settles, while recovering dropped focus at
the existing status. Check ownership and focus inside the queued callback;
preserve copy, announcements and successful Download handoff. Root is the sole
writer; independent architecture and product source designs agree. Prepare
meaningful held real-coordinator assertions without executing them. All testing,
native acceptance and bundle qualification remain deferred; main stays unchanged.
The local candidate shares one guarded queued callback across both verdicts
and prepares eight real-coordinator scenarios with focus and release witnesses.
Independent GPT-6.1 Sol architecture, product and adversarial source reviews
are CLEAR. No acceptance ran; typing, native behavior and emitted bundle fit
remain unverified. This candidate is unqualified.

## UX61 — Export Declaration Guidance (2026-09-30) 🔵

[UX61](.codex/ux61-export-declaration-guidance.md) explains the hidden
filename-prefix requirement beside the visible pattern and avoids assigning
the wrong cause to a refused export review. Root is the sole writer; independent
source review is read-only. Preserve the authoritative parser, frozen exact
reviews and explicit approval/Download boundaries. Add no parallel validation.
This reversible copy/ARIA change needs no new fixture. All acceptance and
automated checks remain deferred; qualified published main stays unchanged.
Separate intake naming and milestone confirmation findings are retained in
the spec for later source-based selection.
The local candidate adds static, module-owned guidance and a native field
description, plus honest null-result copy. Independent GPT-6.1 Sol architecture,
product and adversarial source reviews are CLEAR. Existing names and readers
remain compatible. No acceptance ran; native descriptions, narrow layout,
typing and emitted bundle fit remain unverified. This candidate is unqualified.

## UX62 — Milestone Confirmation Focus (2026-09-30) 🔵

[UX62](.codex/ux62-milestone-confirmation-focus.md) follows the retained
milestone batch Undo focus finding. Give an owning reveal gesture safe Cancel
focus after commit and return explicit Cancel to its own reveal; preserve newer
connected focus and consume requests even when withdrawal declines them.
Root is the sole writer; independent source design is read-only. Preserve
suffix-count withdrawal, exact Undo fences and existing batch sequencing.
Prepare meaningful keyboard/interleaving assertions without executing them.
All acceptance and automated checks remain deferred; main stays unchanged.
The local candidate adds one-use focus intent with count/phase guards and
seven unrun scenarios covering native keys, newer focus, changed suffixes and
fresh admission after retirement. Independent GPT-6.1 Sol architecture,
product and adversarial source reviews are CLEAR. Existing touch-consent and
membership readers remain compatible. Native behavior, typing and emitted
bundle fit remain unverified. This candidate is unqualified.

## UX63 — Milestone Action Context (2026-09-30) 🔵

[UX63](.codex/ux63-milestone-action-context.md) follows the retained per-edit
milestone naming finding. Associate each Keep/Undo button with its existing
Turn/title heading, with the visible action first in its accessible name.
Root is the sole writer; independent source design and review are read-only.
Preserve compact visible controls, React keys, newest-first order, exact
consent bindings and UX62 focus. Migrate existing behavioral readers without
running them; this low-impact ARIA change needs no new fixture. All acceptance
and automated checks remain deferred; qualified published main stays unchanged.
The local candidate pairs action-first names with each existing Turn/title and
migrates six current reader fixtures, including exact operation context before
and after pruning. Independent GPT-6.1 Sol architecture, product and adversarial
source reviews are CLEAR. No acceptance ran; native behavior, typing, source
guards and combined emitted fit remain unverified. This candidate is unqualified.

## UX64 — Capability Action Context (2026-09-30) 🔵

[UX64](.codex/ux64-capability-action-context.md) follows the retained capability
naming finding. Associate each example or starter action with its existing
card title, with the visible action first in its accessible name. Root is the
sole writer; independent source design and review are read-only. Preserve
compact controls, availability descriptions, disabled policy, zero-authority
selection and existing handoff focus. Migrate current behavioral readers without
running them; this low-impact ARIA change needs no new fixture. All acceptance
and automated checks remain deferred; qualified published main stays unchanged.
The local candidate names each action from its visible words and existing card
heading, with per-card IDs for the new references. Three current reader files
migrate while preserving selection, disabled and handoff evidence. Independent
GPT-6.1 Sol architecture, product and adversarial source reviews are CLEAR.
No acceptance ran; native behavior, typing, source guards and combined emitted
fit remain unverified. This candidate is unqualified.

## UX65 — Plan Pace Label (2026-09-30) 🔵

[UX65](.codex/ux65-plan-pace-label.md) selects the retained intake naming
finding. Make the middle pace's accessible name start with its exact visible
Review plan phrase, retaining the longer then-run explanation. Root is the sole
writer; independent source review is read-only. Preserve pace identifiers,
proof/plan derivation, selection and disabled rules, descriptions and layout.
Current readers import the choice or select its stable pace value; no new
fixture is needed. All acceptance and automated checks remain deferred;
qualified published main stays unchanged.
The sole product change is the shared accessible label. Independent GPT-6.1
Sol source review is CLEAR; existing readers remain compatible. Native
behavior, typing, source guards and combined emitted fit remain unverified.
This candidate is unqualified.

## UX66 — Recent Goal Handoff (2026-09-30) 🔵

[UX66](.codex/ux66-recent-goal-handoff.md) follows independent intake discovery.
Give recent-goal recall the same existing draft-selection handoff as starters:
adopt the exact stored text, then let the production host close the chooser
and reveal/focus the editable goal. Root is the sole writer; independent source
review is read-only. Preserve goal locks, revocation, read retirement, callbacks
and zero execution authority. No new fixture is needed for this small wiring
correction; current recall fixtures remain unrun and do not prove the handoff.
Native/mounted acceptance and all checks remain deferred; main stays unchanged.
The local candidate invokes only the existing presentation callback after the
unchanged verbatim goal update. Independent GPT-6.1 Sol architecture, product
and adversarial source reviews are CLEAR. No acceptance ran; typing, native
behavior, source guards and combined emitted fit remain unverified. This
candidate is unqualified. A separate Reuse This Run clipboard/Download feedback
finding is retained in the spec for later design.

## UX67 — Procedure Reuse Feedback (2026-09-30) 🔵

[UX67](.codex/ux67-procedure-reuse-feedback.md) selects the retained Reuse This
Run timing case: a pending Copy can overwrite a later Download acknowledgment.
Give the shared status one latest admitted action owner across Copy, Download,
Save, name edits and Review. Preserve admitted clipboard/file/storage work,
factual saved-skill results, busy settlement, exact payloads and one-use Review.
Root is the sole writer; independent GPT-6.1 Sol source review is read-only.
Prepare held-operation acceptance without running it. All tests/checks/builds,
native/browser acceptance and gates stay deferred; main stays unchanged.
The local candidate guards asynchronous status publication only; successful
saved-skill facts and actual busy release remain independent. Twelve meaningful
held cases are prepared but unrun, including real persistence, late rejection
and claimed/refused one-use Review. Independent GPT-6.1 Sol architecture,
product and adversarial combined source reviews are CLEAR; final witness
refinements also received adversarial source clearance. No runtime acceptance
ran. Typing, lifecycle/native behavior, announcements, Steps focus and fixed
combined emitted fit remain unverified. UX43–67 remain local/unqualified.

## UX68 — Working Status Announcements (2026-09-30) 🔵

[UX68](.codex/ux68-working-status-announcements.md) follows source discovery of
native recovery preparation retaining an older failed timeline outcome. The
status panel says Working visually but still uses an urgent alert role. Use
its existing current failed predicate for the live role as well as the visible
state. Root is the sole writer; independent GPT-6.1 Sol source review is
read-only. Preserve diagnostic alerts, failed receipts, exact recovery,
consent, Stop and resources. Extend only the existing working fixture's role
assertions; add no new test case. All acceptance/checks remain deferred and
main stays unchanged.
The local candidate changes only the live-role condition and extends two
observable assertions in the existing requesting-after-failure case. Independent
GPT-6.1 Sol architecture, product and adversarial actual-diff source reviews
are CLEAR. No acceptance ran. Preparing/executing coverage, held native recovery,
announcements/focus, typing, source guards and fixed combined emitted fit remain
unverified; UX43–68 stay local/unqualified. Separate preview-trigger and source
summary naming findings are retained in the spec for later bounded work.

## UX69 — Canvas Preview Action Name (2026-09-30) 🔵

[UX69](.codex/ux69-canvas-preview-action-name.md) selects the retained preview
trigger naming finding. Begin its accessible name with the existing current
visible action/state and retain complete caller context, using the host's
existing name-composition pattern. Root is the sole writer; independent
GPT-6.1 Sol source review is read-only. Preserve visible text, states, holds,
listbox/focus, actions, Undo/consent/Stop and all authority/resource boundaries.
Migrate seven exact-name queries in three existing readers; add no new fixture
or test case. All acceptance/checks remain deferred; main stays unchanged.
The local candidate changes only the trigger's accessible-name assembly.
Exact readers use showing/busy/re-show copy according to their current
production bindings; every existing behavior and authority assertion remains.
Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR. No acceptance ran. Native names, voice matching,
announcements, keyboard/hold/focus/peek behavior, typing, source guards and
fixed combined emitted fit remain unverified; UX43–69 stay local/unqualified.
The separate Run source summary finding is selected by UX70.

## UX70 — Run Source Summary Name (2026-09-30) 🔵

[UX70](.codex/ux70-run-source-summary-name.md) selects the retained source
summary naming finding. Include the complete existing visible effectiveLabel
after the Run source title; retain the bare title when no visible option
matches. Root is the sole writer; independent GPT-6.1 Sol source review is
read-only. Preserve effective source versus retained choice, automatic
fallback, locks, source/consent retirement, Stop and resource boundaries.
Keep shared disclosure and production caller logic unchanged. Migrate the
direct exact assertion and native selectors, including the two generic
helpers and only the current live-evaluator digest. Historical evidence stays
unchanged. Add no new fixture or test case. All acceptance/checks remain
deferred; qualified published main stays unchanged.
The local candidate changes only summaryLabel and keeps the existing visible
effective source derivation. The direct assertion, seventeen direct selectors
and two helper seats are migrated; only the current evaluator digest changes.
Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR. No acceptance ran. Native names, provider/empty
fallback seats, announcements, voice matching, keyboard/focus, typing,
source/docs guards and fixed combined emitted fit remain unverified;
UX43–70 stay local/unqualified.

## UX71 — Export Terminal Feedback (2026-09-30) 🔵

[UX71](.codex/ux71-export-terminal-feedback.md) follows source evidence that
an uncertain browser download resolves the export card as approved, leaving
a false confirmed-handoff acknowledgment in its parent. Keep exact confirmed
handoff and uncertainty distinct, make rejection truthful before/after local
encoding, and retire old output feedback after existing card effect cleanup.
Root is the sole writer; independent GPT-6.1 Sol source review is read-only.
Preserve both human presses, output authority/fences, admitted browser work,
receipts, cleanup, Undo/data, Stop and fixed resource/bundle limits. Actual
adversarial review rejected a guard-only replacement lock; reset the existing
review phase and retain exact pending/prepared identity across each await.
Replacement requires fresh encoding approval; old encoding artifacts release
without replacing the new review. Synchronous cancellation remains outside
the passive-effect boundary. Prepare real coordinator/parent and held
retirement cases without execution. All acceptance,
checks and gates remain deferred; qualified published main stays unchanged.
The corrected candidate has independent GPT-6.1 Sol architecture, product
and adversarial actual-diff source CLEAR reviews. Sixteen real coordinator
cases and semantic copy acceptance are prepared and unrun. Native focus,
speech, browser I/O/persistence, canvas resource cleanup, StrictMode/scheduling,
typing, source/docs guards and fixed combined emitted fit remain unverified.
UX43–71 remain local/unqualified; this slice supplies no gate qualification.

## UX72 — Decision Detail Readability (2026-09-30) 🔵

[UX72](.codex/ux72-decision-detail-readability.md) selects two retained
readability findings. Step explanation attribution uses secondary text on
the existing hover surface. Exact long unserved plan clauses gain the
existing anywhere-wrapping rule in their list item. Fresh source review
confirms both the recorded contrast admission and checked local-planner
path for an unbroken original remainder. Root is the sole writer; GPT-6.1
Sol specialists review independently. Preserve all text, disclosure/focus,
preferences, decisions, callbacks, data/Undo, consent/Stop, provider and
resource boundaries. Add no class-mirroring test or new fixture; inspect
existing readers and acceptance. All tests/checks/native inspection and
gates remain deferred; the combined candidate stays local/unqualified and
qualified main stays unchanged.
The product diff is exactly two class changes. Architecture design is GO;
independent GPT-6.1 Sol product and adversarial combined source reviews are
CLEAR. No reader migration, fixture or test is added. Native contrast,
narrow/zoomed long-text containment, disclosure/focus, typing, source/docs
guards and fixed combined emitted fit remain unverified. UX43–72 remain
local/unqualified; no acceptance or gate ran.

## UX73 — Shortcuts Opener Residency (2026-09-30) 🔵

[UX73](.codex/ux73-shortcuts-opener-residency.md) repairs the missing visible
Keyboard Shortcuts opener in the normal closed workspace. Move the existing
button into persistent AuxiliaryRegions, retain the conditional lazy sheet
and share unchanged control/title copy. Root is the sole writer; GPT-6.1 Sol
specialists review independently. Preserve keymap/gates, live rows, modal and
focus policy, workspace boundary, data/Undo, consent/Stop and resources.
Migrate renderer-only fixture openers and prepare actual host/hook acceptance
without execution. Cold loading retains commit-time focus attribution;
the existing overlapping close-frame policy is outside this bounded slice.
All tests/checks/builds/native inspection and gates remain deferred. The
combined candidate stays local/unqualified; qualified main stays unchanged.
Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR. Six actual host/hook/conditional-sheet cases and
eleven migrated renderer cases are prepared and unrun. Modal shortcut
refusal has an available outside-shortcut positive control. No held cold
import fixture or native focus/speech result is claimed. Native activation,
cold loading, overlapping restore frames, narrow/zoomed placement, typing,
source/docs guards and fixed combined emitted fit remain unverified.
UX43–73 remain local/unqualified; no acceptance or gate ran.

## UX74 — Catch-Up Run Ownership (2026-09-30) 🔵

[UX74](.codex/ux74-catch-up-run-ownership.md) binds catch-up read state to
the retained journal's run key. Reading an earlier execution can otherwise
hide a new execution's early turns. Direct authority-ID forwarding is
rejected: that ID changes before asynchronous preparation clears the old
journal, and settlement can null it while retaining the journal. Use the
existing history journal key: ordinary admission publishes it after a
synchronous reset, and hydrated admission starts from explicitly cleared
raw refs. Key only a private catch-up owner inside the Tail. Keep that owner
mounted across same-key empty snapshots. Root is the sole writer; GPT-6.1
Sol source specialists review independently. Preserve numeric projection,
first-turn plan admission, sibling disclosure/control identity, data/Undo,
consent/Stop, provider/resource boundaries and fixed limits. Prepare actual
Region/Tail ownership acceptance without execution. All tests/checks/builds,
native inspection and gates remain deferred; qualified main stays unchanged.
Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR, including checkpoint publication and raw-ref
input boundaries. Five real Region/Tail ownership cases are prepared and
unrun; seven existing direct mounts receive the required key. Native
disclosure/focus/scroll/speech, held Workspace binding/settlement and restored
checkpoint paths, first-turn plan behavior, React scheduling, typing,
source/docs/ADR proof and fixed combined emitted fit remain unverified.
Same/lower-turn additions retain existing per-turn watermark semantics;
entry-level unread tracking remains outside this slice. UX43–74 remain
local/unqualified; no acceptance or gate ran.

## UX75 — Shortcuts Focus Return (2026-09-30) 🔵

[UX75](.codex/ux75-shortcuts-focus-return.md) removes the shortcuts sheet's
duplicate local restoration. Its unguarded frame can overwrite a newer
focus choice after Close, Escape or conditional unmount; shared Dialog
already captures the origin and restores with a fresh connected-focus
guard. Keep that primitive as the sole owner. Preserve normal return,
canvas fallback, StrictMode, mount-time cold-load capture, names/rows,
keymap, lazy routing, data/Undo, consent/Stop and provider/resource limits.
Reopened-modal protection uses the current-focus guard; no frame-cancellation
guarantee is added. Root is the sole writer; GPT-6.1 Sol source specialists
review independently. Prepare meaningful held-frame renderer and actual
host/hook cases without execution. All testing/checks/builds/native inspection
and gates remain deferred; the combined candidate stays local/unqualified
and qualified main stays unchanged.
Independent GPT-6.1 Sol architecture, product/accessibility and adversarial
actual-diff source reviews are CLEAR. Seven held-frame cases are prepared
and unrun, with actual modal/claimant focus, pending-frame witnesses,
old-origin focus spies, normal/fallback recovery and no-run-handler controls.
The renderer and actual host now contain twelve cases each. Native frame
order/traps, StrictMode scheduling, cold loading and remembered-opener
competition, touch/speech, narrow/zoomed layout, typing, source/docs guards
and fixed combined emitted fit remain unverified. UX43–75 remain local/
unqualified; no acceptance or gate ran.
