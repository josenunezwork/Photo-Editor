# Build Plan & Milestones

This file tracks current work and recent outcomes since 2026-09-26. Earlier
rounds are indexed below under [`docs/plan/`](docs/plan/). Archives retain dated
evidence and historical requirements; their prose was edited for clarity on
2026-09-12, and they are not current checkout or deployment proof.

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

# Recent rounds (since 2026-09-26, oldest first)

## UX15 — Continuous experience improvements (2026-09-26) ✅

The owner requested repeating UX work with GPT-6 subagents, autonomous design
decisions, and local commits without testing until explicitly requested.
[The specification](.codex/ux15-continuous-experience.md) records the source
findings, eight exclusive implementation worktrees, and deferred qualification.
**Seventeen passes qualified on 2026-09-27; loop paused.** Navigation, panels, dialogs,
project discovery, Agent Run review and outcomes, canvas overlays, color
controls, and tool preset previews are integrated on `main`. GPT-6 subagents
contributed discovery, isolated implementation, and independent
source review. Review corrections cover shortcut match explanations, long
goal wrapping, annotation wheel isolation/readability, and History follow
intent through typing, filtering, clearing and pruning.

The third pass adds focused-tab keyboard actions, truthful batch download
counts and a wrapping export footer, filter-scoped project actions, retained
RGB view state during Alpha inspection, clearer vector/effect destinations,
percentage draft preservation, a wrapping selection HUD, and local Jobs
History search with truthful empty states. Eight reused Sol lanes and three
Astra source reviewers resolved anchor-row height, HUD/Jobs separation,
inherited draft keys, filename ambiguity, and filtered focus handoffs before
serial integration. The specification records the commits and deferred test
expectation updates.

The fourth pass protects command search and layer renaming during IME input,
explains selected layers outside the filtered view, expands offline text fonts,
and improves recent filenames at phone widths. Crop fields scroll while Apply
and Cancel remain reachable; Cull retains failed writes until explicit recovery
or continuation. Ask preserves retry focus intent and clears settled refusals;
provider setup explains existing requirements and distinguishes unknown key
metadata from absence. Eight Sol lanes and three Astra reviewers completed
source review before serial integration. The spec records exact commits,
review corrections, and the crop/provider test expectations deferred to the
owner's end-of-day instruction.

The fifth pass retains failed project-note drafts within the open tab and
offers explicit Retry, shows failed session restoration inside its dialog,
and distinguishes unreadable Agent Run history from an empty list. Local skill
loading gains Retry with guarded focus; missing History rename targets get an
accurate notice. Font search arrows reach results using exact option IDs,
MenuBar paging honors reduced motion, and the collapsed suggestion control
has a larger touch target. Eight Sol lanes and three Astra reviewers completed
source review. Notes autosave source assertions and all runtime qualification
remain deferred in the specification.

The sixth pass buffers Gradient Map numeric edits and resets local effect
drafts when their document/layer/effect owner changes. Invalid HEX drafts stay
available for correction; zoom-field Escape no longer cancels placement.
Dimensions have complete accessible names, Preferences color controls gain
larger touch targets, and rejected version restores retain their confirmation.
Worked-example choices show local run identity without changing attachment
payloads; receipt-copy feedback stays tied to its selected run and action.
Eight Sol lanes and three Astra reviewers completed source review. The spec
records the restore API's existing no-op/missing-result limit, changed
dimension-label expectations and all deferred qualification.

The seventh pass keeps Saved Selection capacity feedback current, labels
browser downloads as requests, and preserves selection and edit targets when
Shift-clicking a mask toggle. Color Range retains failed settings with an
inline error; remote Cloud deletion retains its exact confirmation on failure.
Ask clears revised-intention refusals and distinguishes incomplete activity
reads from empty results. Dismissed handoff-copy requests cannot reopen their
fallback dialog. Eight Sol lanes and three Astra reviewers completed source
review, including corrections for stale confirmation errors and unreadable
Series records. The spec records exact commits and deferred status-copy,
mask-target, Cloud-dialog and hosted-selector expectations.

The eighth pass shows perspective bounds accurately, surfaces New Guide
refusals inside the modal, protects newer project-title and procedure-JSON
drafts from stale asynchronous results, and opens the exact job named in Review.
Vector numeric fields and custom gradient opacity settle typed edits on blur
or Enter; fractional values remain visible and the gradient popover reserves
the first Escape for its active draft. On-canvas text gains pointer drag
selection through its existing shaped caret mapping. Eight Sol lanes and three
Astra reviewers handled source review. The specification records corrections,
unchanged persistence limitations and deferred interaction/type/test coverage.

The ninth pass keeps Continue editing in the Hub after refused tab switches,
settles layer Position and text Size drafts once, reports folder-scan failures,
and wraps handoff actions on narrow screens. Follow This Edit distinguishes
History refusal from emptiness, and skill loads stay tied to the selected
version and parameters. Annotation dragging is separated from editor-opening
clicks. Eight Sol lanes and three Astra reviewers inspected source, including
capture-target lifetime at viewport boundaries. The spec records exact commits
and deferred event-ordering, numeric, file-API and navigation qualification.

The tenth pass restores the Hub's current-document badge, retains prepared
partial archives for an explicit retry, distinguishes stored-run comparison
names, and enlarges filter Reset on touch screens. Brush-tip activation honors
the latest choice, effect deletion restores keyboard focus, finished-outcome
choices refresh on reopening, and performance results stay with their document
and renderer. Eight Sol lanes and three Astra reviewers inspected source and
corrected shared-dialog compatibility, dismissal and stale clipboard feedback.
The spec records exact commits, changed comparison-label expectations and all
deferred interaction, type and runtime qualification.

The eleventh pass keeps shortcut search and saved-palette removal keyboard
focus usable, scopes Navigator thumbnails to their document, retains failed
document-removal confirmations, and enlarges text style controls for touch.
History accepts only its latest read, recent goals refresh on reopening, and
interrupted canvas-pin presses cannot become activation. Eight Sol lanes and
three Astra reviewers inspected source, including corrections for implicit
pointer capture and optional disclosure state. The specification records exact
commits, preserved storage-contract limits and deferred runtime qualification.

The twelfth pass restores Help dialog focus, rejects accidental secondary
color input, keeps pending project creation visible, and scopes notification
Escape handling to its own surface. Procedure roles ignore inherited selection
properties; Use as New Goal reports its actual drafting or enqueue outcome;
Save Look explains supported effects and group restrictions. Eight Sol lanes
inspected source, seven implemented changes and one closed without edits.
Three Astra reviewers caught enqueue wording and group-availability issues.
The specification records exact commits, deferred pointer/callback test updates
and the unchanged external-unmount limitation during project creation.

The thirteenth pass fits transformed layers consistently from menus and Layers,
keeps image paste within its existing editable/automation boundaries, identifies
cached batch status after failed refreshes, and limits minimap panning to its
admitted pointer. Skill saves preserve newer choices and same-content parameter
drafts; Add Current reserves capacity assessment to prevent duplicate snapshots
and discards obsolete preflight results. Seven Sol lanes inspected source, six
implemented changes and navigation closed without edits; dialogs remained idle.
Three Astra reviewers caught implicit pointer capture and reviewed existing
modal ownership of flattened consent. The specification records exact commits,
deferred pointer assertions and the unchanged started-capture/storage limits.

The fourteenth pass makes unreadable-only stored History clearable through its
existing confirmation, keeps active History filters clearable after command
removal, and enables crop shortcuts within geometry fields. Color Pick/Paste
discards obsolete asynchronous results. Project imports own preparation through
file-boundary Stop, and fallback file selections stay tied to their opening
project. Six Sol lanes inspected source and five implemented changes; reference
replacement retention was deferred because it would alter the single-resource
memory contract. Three Astra reviewers inspected source and the fallback chooser
correction. The specification records exact commits, copy/chooser test updates,
and deferred interaction, storage and runtime qualification.

The fifteenth pass enlarges the explicit sharing-review actions, keeps Replay
filmstrip focus with keyboard selection, and scrolls long Layers under pointer
menus without wheel events zooming the canvas. Save Layer Styles stays tied to
its opening owner; vector anchors use one Tab stop with local key navigation.
Project cards reserve drop preparation before asynchronous work and retain
per-project Stop ownership through file-boundary completion. Six Sol lanes and
three Astra reviewers handled implementation and source review, including the
picker wheel correction. The specification records exact commits, deferred
native input/React/storage checks, and the existing hidden-card/cross-surface
import and in-flight persistence limits.

The sixteenth pass binds Scopes to its document and renderer, rejects obsolete
Pixel checks reads, and distinguishes procedure role choices by their existing
review paths and ordinals. Layer Style numbers buffer unfinished typing; saved
versions show precise local times and retain the selected identity in Restore.
A missed Pixel provenance click leaves inspection armed. Six Sol lanes and
three Astra reviewers handled implementation and source review. Review also
identified repeating slider gesture keys across control remounts; the accepted
correction keeps separate gestures in separate undo entries. The specification
records exact commits and deferred async ordering, native input, undo, locale,
layout and accessibility assertions.

The seventeenth pass enlarges Channels touch targets, confines comparison
divider drags to their admitted pointer, and binds destructive layer dialogs
to their reviewed document and selection. Withdrawn run undo confirmations
retain keyboard focus on their refusal. Cull can wait for a pending save before
closing while offering an explicit early exit, and procedure admission gains
a guarded focus handoff to V2/V3 review. Six Sol lanes and three Astra reviewers
handled source inspection and implementation. Review corrected the rollback
ref-detachment order, Cull's live request guard and busy-region announcements;
the specification records exact commits, remaining storage/lifecycle limits,
and deferred input, focus and persistence assertions.

**Qualification complete on 2026-09-27.** The owner requested testing and a
push to `main` after pass 17. Eight isolated GPT-6 lanes added regression
coverage and repaired IME handling, focus handoffs, two UI token issues, and
PSD packaging. No assertions, timeouts, budgets or authority rules were relaxed.
A sleep-interrupted browser run was preserved and independently correlated
with the macOS power log before rerunning the unchanged source.

The complete Node 24.20.0 gate on `625188f6` is green in 18m24s: 19,541 unit
tests with 32 existing skips, 200 default and 266 Agent Run browser cases,
all five UI census contexts, and every bundle/shape/WASM/precache fence.
Install precache is 1,123.41/1,126 kB gzip. Color-panel clipping improved on
tablet and phone. The existing census does not reach Hub Ask at phone and
short-window sizes; separate Ask breakpoint/zoom cases passed. The
specification records exact repairs, failed attempts, preserved evidence,
and remaining native-device/live-service coverage limits. The development
server booted and served HTTP 200, all lane work is integrated, and the
heartbeat remains paused for the authorized direct-main publication.


## FIX2 — stored History and UI census integrity (2026-09-27) ✅

Repaired the two confirmed code-quality findings after UX15: malformed scalar
journal fields no longer crash stored History summaries, and census qualification
rejects missing or failed measurements. Hub Ask is now measured at all five sizes
without raising existing baseline limits. Bounded qualification repairs preserve
focus during Hub/project restoration, delayed Ask opening and rapid Inspector
Select closure; the latter also prevents a stale blend preview. Three browser
readiness/fixture corrections retain or strengthen the original assertions.

GPT-6 implementation and independent review used isolated worktrees and serial
integration. The full Node 24.20.0 gate passed on `709f046c` in 16m51s: 1,546 unit
files, 19,579 passing tests and 32 existing skips; 200 default and 266 Agent Run
browser cases; all five census contexts; unchanged bundle limits. The final
standalone privacy inspection passed. Earlier thermal/reload failures and a
native Node crash remain documented; the final unchanged run had no recorded
sleep/wake interruption. Execution, consent, undo, provider and Cloud boundaries
remain intact. Committed locally without push or deployment; the UX heartbeat
remains paused. See [the FIX2 specification](.codex/fix2-history-census-integrity.md)
and its retained qualification evidence.

## UX16 — Agent Stop and intake clarity (2026-09-28) ✅

The first pass of the continuing agent-engine and UX work closes a browser
provider cancellation race, brings missing-prerequisite guidance next to Make
It, and keeps first-use starters collapsed until requested. Separate engine
and intake writers used isolated worktrees, independent review and serial
integration. Implementation and verification evidence live
in [the UX16 specification](.codex/ux16-agent-engine-and-intake.md).

The engine slice is committed at `42c5d2d6`. Regression tests fail against the
original source and pass with the cancellation fences. Node 24.20.0 focused
provider tests pass 58 cases; its per-commit quick check passes 581 cases across
39 files. Intake commits `f5b0520d` and `c4921062` keep the actionable
prerequisite beside Make It, remove redundant guidance, and preserve Look and
explicit starter browsing. Independent engine and UX reviews are clear; both
focused desktop/phone browser cases pass. The combined quick check passes
typechecking and lint with no unit files selected for the remaining prose and
browser-test edits. The first full gate passed all 19,585 unit tests and 200
default browser cases, then stopped on one stale prerequisite ancestor locator
among 266 Agent Run cases. The corrected locator adds visible-notice proof and
passes its focused rerun. The full gate on `953aef31` then passed in 16m58s,
including all five census contexts and unchanged bundle limits; standalone
privacy inspection and dev boot also passed. The optional agentic artifact
suite exposed twelve stale fixture failures, independently traced to existing
pace, copy, viewport and confirmation behavior. Bounded test-only repairs retain
all consent, request, document, offline and WebGL assertions. The combined
UX16/UX17 tree `1a6fd36c` passes the final full gate in 17m04s: 19,586 unit tests
with 32 existing skips, 200 default and 266 Agent Run browser cases, all five
census contexts, and unchanged bundle limits. All 24 agentic artifact cases,
standalone privacy inspection and dev boot also pass. Failure evidence is
retained in the specification. The changes are qualified for local main;
the 20-minute continuation heartbeat remains active and publication is local.

## UX17 — Agent turn accounting (2026-09-28) ✅

Ordinary runs now commit their turn count and consume one-shot feedback at the
actual planner/provider invocation. Stop during checkpoint preparation consumes
no turn; Stop during companion loading is checked again before dispatch. The
existing progress timing stays intact so live narration is subscribed before
the first streamed text. Autopilot reservation timing and journal telemetry
retain their existing semantics.

Independent review found no remaining code defects. The final settings-counter
regression fails on original source and passes with the fix. Node 24.20.0
focused workspace, feedback and continuation checks pass 85 tests; the builder
quick check passes 301 tests. The slice is integrated at `5568c14b` with UX16's
artifact fixture repairs and passes the combined qualification above. See
[the UX17 specification](.codex/ux17-agent-turn-accounting.md) for exact evidence,
the stream-subscription finding, and the separate journal-counter semantics.

Next bounded candidates are a truthful optional coverage estimate for very
small selections and omission of a truly empty Decide region. The UX16 spec
records the exact scope and focus/recovery checks; Watch remains deferred.

## UX18 — Selection observations and relevant decisions (2026-09-28) ✅

Tiny selections retain their bounds without a misleading zero coverage estimate
in provider observations. Decide now appears only when it contains review,
result, receipt or recovery content; removing its last content returns owned
focus to Watch while respecting newer focus. Exact region admission and Watch's
controls remain intact. Two isolated writers, independent review and real
browser regressions caught and repaired Chromium's focused-node removal timing.

The full Node 24.20.0 gate passes on `f13b60d9` in 17m04s: 1,548 unit files,
19,610 tests with 32 existing skips, 200 default and 268 Agent Run browser
cases, all five census contexts, and unchanged bundle limits. Standalone
privacy inspection and dev boot pass. The first gate's prop-order assertion
failure and earlier focused browser failures are retained. See
[the UX18 specification](.codex/ux18-selection-observation-and-decisions.md)
for qualification, artifacts and limits. The heartbeat stays active and
publication remains local.

The queued layer-authoring cancellation and stale review-status findings from
this round are resolved and qualified by UX19 below.

## UX19 — Queued Stop and review status (2026-09-28) ✅

Stop promptly settles queued layer creation without changing the document or
History; a committed edit still reports its checked result. Watch identifies
an actionable plan or proposal, then reports local checks after manual approval,
without adding receipt rows. Two isolated writers and independent engine/UX
reviews completed the bounded changes.

The clean frozen tree `6558f558` passes the full Node 24.20.0 gate in 17m04s:
1,548 unit files, 19,617 tests with 32 existing skips, 200 editor and 268 Agent Run
browser cases, all five census sizes, and unchanged bundle limits. Standalone
privacy and dev boot pass. Original queued-cancellation failures and final
responsive screenshots are retained. See [the UX19 specification](.codex/ux19-queued-stop-and-review-status.md)
for exact evidence, limits and local landing records. Publication stays local;
the heartbeat remains active.

The proposal-wayfinder wording follow-up is resolved by UX20 below. The broader
Agent execution-gate audit found no additional missing cancellation signal.


## UX20 — Agent review guidance and read outcomes (2026-09-28) ✅

Review guidance now names Decide and Start Over, distinguishing approval from
returning to the editable request. Focus-only navigation keeps the pending review,
request count and document history intact. Image/rect inspection results use
read-specific cancellation, drift and failure outcomes; renderer error text cannot
impersonate a mutation result. The generic mutation classifier remains unchanged.
Final review caught and repaired a captured-revision regression before landing.

The frozen source `790cbc34` passes the one full Node 24.20.0 gate in 17m07s:
1,548 unit files, 19,639 tests with 32 existing skips, 200 editor and 268 Agent Run
browser cases, all five census sizes, and unchanged bundle limits. Standalone
privacy and dev boot pass. Original and intermediate failures are retained with
final desktop/phone screenshots. See [the UX20 specification](.codex/ux20-agent-review-guidance.md)
for evidence, local landing records and limits. Publication stays local and the
heartbeat remains active.

Optional readback cancellation remains outside this slice: bounded Canvas work
may finish after Stop, but its result is checked before use and no retained
resource or late publication was found. Measure its cost before deciding whether
to extend the injected request with a signal. No further engine defect is claimed.

## UX21 — Agent Stop and Start Over (2026-09-28) ✅

Revoke the existing browser-provider grant synchronously at every operator Stop
route, while retaining the transport reference needed for fresh preparation.
Return Start Over to the preserved goal, respecting newer focus and existing
consent and cleanup. Source and screenshot findings, ownership, scope limits and
verification are recorded in [the UX21 specification](.codex/ux21-agent-stop-and-start-over.md).
The stale selection-resource and series-intent checkboxes above are closed using
FIX1's existing implementation and evidence. Two serial writers and independent
review precede the shared frozen-tree gate. Publication stays local.

The first full gate passed units and all editor browsers, then found one
Agent Run prerequisite-viewport failure. A signal-based diagnostic reproduces
the same settled Ghost-card layout on the unchanged baseline and candidate.
The final repair defers positive local guidance and the unavailable on-device
preview while no document exists, preserving the actionable prerequisite.
Unsafe, unsupported, ambiguous and provider feedback remain available.

Frozen `f6ff3ac7` passes the shared Node 24.20.0 gate in 17m09s: 1,549 unit files,
19,652 passed / 32 existing skips, 200 editor browsers, 268 Agent Run browsers,
five viewport census and unchanged bundle limits. Standalone privacy inspection,
24 separate agentic-artifact browser cases, and local dev/HTTP smoke also pass.
Independent source and visual reviews are clear. Durable logs, prior failures,
screenshots and the final local landing refs are in
`.artifacts/test-results/ux21-qualification-f6ff3ac7/` on the primary checkout.
The closeout changes documentation only; local main receives the same executable
tree by fast-forward. Nothing is pushed or deployed. The heartbeat stays active.

The exact active-layer visibility phrasing found during this round is addressed
and qualified in UX22 below.


## UX22 — Ordinary Layer Visibility Requests (2026-09-28) ✅

Repair the local intent route for exact active-layer hidden/visible and on/off
phrases already accepted by the proposal builder and execution policy. Preserve
unsafe-term precedence, mixed-goal ambiguity, preview/consent/approval, and native
history. Source findings, ownership and regression evidence live in
[the UX22 specification](.codex/ux22-local-layer-visibility.md). One writer and
serial integration precede the frozen shared gate; publication remains local.

Implementation and focused checks are complete: 238 engine/preflight tests,
15 shared presentation tests, and a 390 × 720 browser flow covering exact review,
approval, one native History entry and Undo. The review now names the state as
Visibility: Hidden or Visible. Engine review found and closed compound-goal
silent-drop and opposing-direction paths.

Frozen `a5012e5a` passes the shared Node 24.20.0 gate in 17m05s: 1,549 unit files,
19,668 tests passed / 32 existing skips, 200 editor browser cases, 269 Agent Run
browser cases, five viewport census and unchanged bundle limits. Standalone
privacy inspection and a local dev/HTTP smoke check pass. Independent engine,
browser and visual reviews are complete. Durable logs, diagnostic failures,
screenshots and final landing refs are in
`.artifacts/test-results/ux22-qualification-a5012e5a/` on the primary checkout.
The final closeout is documentation only; local main receives the same executable
tree by fast-forward. Nothing is pushed or deployed. The heartbeat stays active.

The inaccurate strength-preview notice found in the phone review is resolved
and qualified in UX23 below.

## UX23 — Relevant Agent Strength Controls (2026-09-28) ✅

Remove the misleading strength-preview notice for valid edits that have no
numeric strength. Share the coordinator's existing eligibility rules across
proposal and plan presentation, retaining exact preview, review, Stop and native
history. Keep meaningful opacity/effect strength controls and their runtime
fences. The measured UX22 screenshot, bounded ownership and qualification plan
are in [the UX23 specification](.codex/ux23-strength-control-eligibility.md).
One writer and serial integration precede one frozen landing gate. Publication
remains local.


Implementation and focused acceptance are complete: 75 coordinator/staging/control
tests, 732 affected quick tests and two phone browser cases pass. The phone flow
retains exact approval, Keep, Stop and native Undo without the irrelevant rail,
notice or empty comparison card; numeric opacity strength remains operable.
Independent source and visual reviews are clear. The exact phone test fails on
the prior implementation at its stale notice, proving the negative assertion
catches the defect; the specification records baseline evidence and scope limits.


Frozen `0bb8ea52` passes the shared Node 24.20.0 gate in 17m11s: 1,549 unit files,
19,692 tests passed / 32 existing skips, 200 editor browsers, 269 Agent Run
browsers, five viewport census and unchanged bundle limits. Standalone privacy
inspection and local dev/HTTP smoke pass. The closeout is documentation only;
local main receives the same executable tree by fast-forward. Durable logs,
baseline failures, trace, screenshots, closure measurements, census report and
actual landing refs are in `.artifacts/test-results/ux23-qualification-0bb8ea52/`
on the primary checkout. Nothing is pushed or deployed. The heartbeat stays active.

The exact layer-value explanation found during this round is addressed and
qualified in UX24 below, with confidence scoring and reasons preserved.


## UX24 — Exact Layer Review Guidance (2026-09-28) ✅

Distinguish missing numeric visual predictions from the exact layer-value check
performed when a local visibility edit is applied. Preserve all confidence
reasons and scoring, exact review, consent, Stop and native history. The bounded
scope and tests are in [the UX24 specification](.codex/ux24-exact-layer-review-guidance.md).
One writer and serial integration precede the shared frozen gate; publication
remains local.


UX24 implementation and focused acceptance are complete: 90 focused tests,
403 affected quick tests and the existing phone visibility browser flow pass.
Independent phone review is clear; source equality and promotion-sensitive tests
confirm unchanged confidence scoring. Fixture diagnostics are retained separately
from the behavioral baseline copy failure.


Frozen `028154fd` passes the shared Node 24.20.0 gate in 17m09s: 1,549 unit files,
19,711 tests passed / 32 existing skips, 200 editor browsers, 269 Agent Run
browsers, five viewport census and unchanged bundle limits. Standalone privacy
inspection and local dev/HTTP smoke pass. The closeout is documentation only;
local main receives the same executable tree by fast-forward. Durable evidence
and actual landing refs are in `.artifacts/test-results/ux24-qualification-028154fd/`
on the primary checkout. Nothing is pushed or deployed. The heartbeat stays active
for further bounded discovery; no additional engine defect is claimed here.


## UX25 — Failed Plan Step Recovery (2026-09-28) ✅

Investigate an approved plan whose final exact edit is refused after its cursor
advances. Prove the real mounted sequence, then preserve that unfinished step
without hiding failed attempts or widening retry authority. Scope, ownership
and evidence live in [the UX25 specification](.codex/ux25-failed-plan-step-recovery.md).
The independent Continue/disabled-Ask presentation finding remains a separate
follow-up. One writer and serial review precede the shared frozen landing gate;
publication stays local.


UX25 implementation and focused acceptance are complete. The native browser
case and 118 focused tests cover executor refusal, policy refusal, final-step
feedback, real cloned-plan restoration and preserved exact-state fences. A
current pending review now says Waiting for you while the earlier failed step
stays in the receipt timeline. Independent source and visual reviews are clear.
The first frozen gate passed units and editor browsers, then stopped on an
existing geometry test that expected the previous Failed frame during a fresh
review. Baseline reproduction confirms the status change owns this mismatch.
The corrected case proves the failed journal receipt and exact GPU restoration
alongside the current Waiting for you state. Its focused run passes and full
failed evidence is preserved in the specification's qualification directory.

Frozen `d5307eac` passes the complete Node 24.20.0 gate in 17m10s: 1,549 unit
files, 19,717 tests passed / 32 existing skips, 200 editor browsers, 270 Agent
Run browsers, five viewport census and unchanged bundle limits. Standalone
privacy inspection and local dev/HTTP smoke pass. ADR 0068 records the measured
22-port coordinator seam. Independent source, visual and recovery-test reviews
are clear. The closeout is documentation only; local main receives the same
executable tree by fast-forward. Durable evidence and actual landing refs are
in `.artifacts/test-results/ux25-qualification-d5307eac/` on the primary checkout.
Nothing is pushed or deployed. The heartbeat remains active for the separate
continuation-layout follow-up.

## UX26 — Clear Run Continuation (2026-09-28) ✅

An eligible finished run should present its Continue action without a redundant
disabled Ask action. Preserve the existing closed continuation seed, retained
goal, fresh preview/consent, Clear, receipts and native History. Keep existing
layout and authority boundaries. The baseline proof, ownership and qualification
plan are in [the UX26 specification](.codex/ux26-clear-run-continuation.md).
One writer and serial review precede the frozen full gate; publication is local.

Implemented and independently reviewed through `1071e472`: eligible finished
runs have one Continue action, obsolete preparation routes yield, keyboard focus
survives the recovery-to-continuation transition, and summary counts use correct
singular forms. The 159 related tests, five card tests, final 445-test quick
check, docs check and scoped browser acceptance passed. The measured Workspace
seam has 10 residual ports, within ADR 0068's limit.

The user paused, then explicitly resumed continuous work on 2026-09-29. The
heartbeat is active. The first full gate at `c8a6b77c` passed verification/build
and stopped on one static ownership test: the primary-action inventory omitted
the new Continue card. Baseline reproduction passed; candidate reproduction
failed. `5804ddb5` updates the exact owner set, retaining the runtime single-action
checks. `625caaaa` also scopes checkpoint-save messages so they do not contradict
an already-applied edit. Focused checks and the post-mutation browser case pass.
Frozen `4189cc21` passes the shared Node 24.20.0 gate in 17m49s: 1,549 unit files,
19,724 tests passed / 32 existing skips, 200 editor browsers, 271 Agent Run
browsers, five viewport census and unchanged bundle limits. Standalone privacy
inspection and local dev/HTTP smoke pass; owned servers are stopped. Independent
source and final desktop/phone reviews are clear. The closeout is documentation
only; local main receives the same executable tree by fast-forward. Durable
evidence and actual landing refs are in
`.artifacts/test-results/ux26-qualification-4189cc21/` on the primary checkout.
Nothing was pushed or deployed. The resumed heartbeat remains active for a
separate investigation into supported clauses dropped by local goal matching.


## UX27 — Preserve Supported Compound Goals (2026-09-29) ✅

Independent source reviews found that whole-goal keyword ranking can select a
brightness/contrast edit and silently omit a following supported sharpen edit.
Reproduce the full local-planner sequence, then preserve the authored compound
through the existing reviewed synthesis/partition flow. Keep exact argument
binding, approval, consent, budgets, plan drift and native History unchanged.
The [UX27 specification](.codex/ux27-supported-compound-goals.md) records the
bounded design, duplicate-intent refusal, safety matrix and ownership. One
writer and serial integration precede the shared frozen landing gate. Main
remains at the qualified UX26 landing while this separate slice is developed.

Engine commit `2d687d62` preserves distinct supported clauses through the
existing reviewed plan and exact partition paths. The original example lacked
a required contrast value; the corrected baseline proves the first exact edit
and visual check previously completed the run while dropping sharpen. The
builders and argument binding remain unchanged. Four focused files / 247 tests,
the 1,638-test quick check and independent source review pass. Canonical single
edits with parameter continuations remain direct; ambiguous repeated anchors
plus parameter fragments refuse. Mounted/browser acceptance and the frozen
landing gate remain pending, including the unchanged tight Agent bundle limit.

Implementation and focused acceptance are complete through `a54f68b1`.
The first two bundle measurements exceeded the unchanged limit; exact shared
goal guards now remove the duplication within the existing Agent Run chunk.
The targeted build passes at 641.75/642 kB, with all five bundle limits intact.
The 53 mounted tests and native compound browser case pass. Both exact edits,
two outcome checks, milestone review and native Undo are covered; initial plan
rows retain their deliberately argument-free contract. Independent source and
desktop/phone review are clear. The specification preserves invalid fixture
assumptions and failed measurements separately. The combined frozen landing
gate is next. Humanizing the visible milestone parameter label is a bounded
future polish candidate; inert AX26 plan controls remain outside this round.

Frozen `8a59d522` passes the complete Node 24.20.0 gate in 17m18s: 1,550 unit
files, 19,735 tests passed / 32 existing skips, 200 editor browsers, 272 Agent
Run browsers, five viewport census and unchanged bundle limits. Standalone
privacy inspection and local dev/HTTP smoke pass; owned processes are stopped.
The closeout is documentation only, and local main receives the same executable
tree by fast-forward. Durable evidence and actual landing refs are in
`.artifacts/test-results/ux27-qualification-8a59d522/` on the primary checkout.
Nothing is pushed or deployed. The heartbeat stays active for bounded polish;
the observed stdDev caption can use the registry's existing Radius label
without changing the value, units, proposal grammar or execution behavior.


## UX28 — Readable Adjustment Review (2026-09-29) ✅

Use the registry's familiar Radius label for stdDev in the shared proposal
copy helper, preserving exact values, raw arguments and all execution behavior.
The [UX28 specification](.codex/ux28-readable-adjustment-review.md) records the
observed milestone caption and the small presentation-only scope. Existing
mounted/native acceptance will retain value and Undo assertions. One writer,
independent review and the shared frozen gate precede local-only landing.

Implementation `f7c2afb7` changes the exact display alias and existing consumer
copy expectations. The 62 focused tests and 753-test quick check pass; raw
arguments, native defaults, History and Undo assertions remain intact.
Independent source review and frozen full qualification are complete.

Frozen `ed026c30` passes the pinned Node 24.20.0 gate in 17m15s: 1,550 unit
files, 19,735 tests passed / 32 existing skips, 200 editor browsers, 272 Agent
Run browsers, five viewports and unchanged bundle limits. Agent Run is
641.75/642 kB gzip. Independent visual review confirms Radius: 0.9 without
clipping and distinct Keep/Undo actions. Privacy inspection and local dev/HTTP
smoke pass; owned processes are stopped. The closeout changes only documentation
and local main receives the qualified executable tree by fast-forward. Durable
evidence and final refs are in `.artifacts/test-results/ux28-qualification-ed026c30/`
on the primary checkout. Nothing is pushed or deployed. The heartbeat remains
active; a later bounded candidate is operation-specific review headings, since
the actual milestone cards currently give both distinct adjustments one generic
title. That follow-up is recorded in the specification and is unimplemented.


## UX29 — Distinct Adjustment Reviews (2026-09-29) ✅

Name the closed adjustment operation in shared review titles so a compound
run's Keep/Undo cards are easy to distinguish. Retain the generic fallback
and all execution, parameters and review controls. The actual UX28 frames and
bounded acceptance are recorded in [the UX29 spec](.codex/ux29-distinct-adjustment-reviews.md).
One writer and independent source/visual review precede the frozen landing gate.
Publication remains local.

UX29 implementation `365bf98f` uses a type-only closed display map and preserves
the generic fallback. Focused checks pass 63 tests; verify:quick passes 754.
Source review is clear. It shares one frozen gate with the reproduced UX30
repair below.

## UX30 — Repeated Adjustment Goals (2026-09-29) ✅

Reproduce the documented UX27 repeated-intent limit: Plan pace may turn two
independently valid Exposure commands into one edit and then report completion.
If confirmed, refuse duplicate complete intent anchors before the legacy direct
shortcut, preserving canonical parameter continuations and distinct-operation
plans. [The UX30 spec](.codex/ux30-repeated-adjustment-goals.md) distinguishes
source inference from required baseline evidence and sets the narrow ownership.
One shared frozen UX29/UX30 gate precedes local-only integration.

UX30 reproduced at the real mounted coordinator with valid luminance readings:
only Exposure 0.2 ran before result-kept / finished, dropping Exposure 0.5.
Earlier probes lacked observations or captured a transition; their outputs are
preserved as diagnostic limits. Commit `924ef0f4` refuses repeated independently
bound numeric commands while preserving parameterless restatements and exact
parameter continuations. Original downstream duplicate safeguards remain.
The pinned Node 24 baseline fails four new checks; candidate focused checks pass
302 tests and quick passes 1,641. Independent review is clear. The combined
UX29/UX30 bundle preflight passes at 641.93/642 kB for Agent Run with all limits
unchanged. One shared frozen gate and native visual acceptance are next.

Frozen `5199225a` qualifies UX29 and UX30 together on Node 24.20.0 in
17m31s: 1,550 unit files, 19,739 tests passed / 32 existing skips, 200 editor
browsers, 273 Agent Run browsers, five viewport census and unchanged bundle
limits. Agent Run is 641.93/642 kB gzip. The native repeated-command refusal
and compound Keep/Undo cases pass; independent visual review confirms distinct,
unclipped adjustment titles. Privacy inspection and local dev/HTTP smoke pass;
all owned processes are stopped. Documentation-only closeout preserves the
frozen executable tree for local main fast-forward. Durable evidence and final
refs are in `.artifacts/test-results/ux29-ux30-qualification-5199225a/` on the
primary checkout. Nothing is pushed or deployed. Parameterless repeated effects
and repeated bindings in one unsegmented clause remain outside UX30's scope.
The heartbeat stays active for further evidence-backed improvements.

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


## UX37 — Unsegmented Mixed Goals (2026-09-29) 🔵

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


## UX38 — Fresh Goal Recovery (2026-09-29) 🔵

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

## UX39 — Continuation and Plan Clarity (2026-09-29) 🔵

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

## UX40 — Continuation Focus (2026-09-29) 🔵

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

## UX41 — Preview Cancellation Recovery (2026-09-29) 🔵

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
