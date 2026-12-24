# Build Plan & Milestones

This file tracks open work and recent rounds. Finished rounds up to 2026-12-05
are indexed below under [`docs/plan/`](docs/plan/). Archives retain dated evidence
and historical requirements. Older entries received prose edits on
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

On 2026-11-21 the Playwright suites and UI census were deleted in `e760e57db`.
The [landing gate](scripts/gate.mjs) selects editor, engine worker and offline
pipeline tests. Check visible changes once in a private desktop browser with
real mouse and keyboard input at 1440 × 900. Also check 1280 × 720 when layout
changes. Earlier suite and census results remain part of their dated receipts.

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
| [Agent engine and UX rounds UX31–UX42](docs/plan/22-agent-engine-ux-september-29.md) | 12 | 2026-09-29: explicit effects and numeric bindings, refusal recovery, History containment, continuation and focus, preview cancellation, and the qualified closeout. Interrupted results and dated limits remain with each entry. |
| [Agent engine and UX chronology UX43–UX254](docs/plan/23-agent-engine-ux-september-30-october-03.md) | 137 | 2026-09-29 → 2026-10-03: preparation, review, recovery, native editor and agent workflows, parallel source checkpoints, and the shared qualified closeout preceding published `94eb32eaf`. Original chronology, evidence, residuals and manual qualification limits are retained. |
| [Adjustment drag measurements](docs/plan/24-adjustment-feel-measurements.md) | 57 | 2026-11-15: display-preview timings, browser proof and remaining acceptance limits. |
| [Native editing above the GPU texture limit](docs/plan/25-native-editing-above-texture-limit.md) | 1 | 2026-11-17: deferred plan for paged rasters and region rendering so photos above MAX_TEXTURE_SIZE edit at native size; measurements on an M5 Pro, halo table, lane order. |
| [UX rounds UX255–UX269 (2026-10-03–04)](docs/plan/26-ux255-ux269-october-03.md) | 17 | 2026-10-03 → 2026-10-04: fifteen workflow rounds across the editor and their shared qualified closeout. |
| [General Image and local selection (2026-10-25 – 2026-11-02)](docs/plan/27-general-image-october-25-november-02.md) | 16 | 2026-10-25 → 2026-11-02: steerable assignments, the image workspace, SAM selection, model-created skills, repair, and the manufacturer redo. |
| [General Image source follow-ups (November 2026)](docs/plan/28-general-image-follow-ups-november.md) | 21 | Early November 2026: reliability, private intermediates, PSD fidelity, collection revisions, critic and transport follow-ups after the manufacturer redo. |
| [Product graphics and native editing (2026-11-06–08)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md) | 21 | 2026-11-06 → 2026-11-08: retail tickets, campaigns, studio batches, camera intake, feature graphics, image sizes, layered PSD import and the native editing releases. |
| [Image harness, Ask sets and project delivery (2026-11-11–21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md) | 19 | 2026-11-11 → 2026-11-21: the harness rounds, editable Ask sets, project Looks, catalogue delivery, browser suite retirement and large linked catalogues. |
| [Ask, editor and project screens (2026-11-12 – 2026-12-05)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md) | 24 | 2026-11-12 → 2026-12-05: the simpler UI programme, ASK6, UX10–UX14, MAGIC1–MAGIC9, one AI surface, project screens PM2, and items closed in Open work. |

## Open work

**November 21 integration follow-ups.** Land10 through land16 and the engine merge are in `876700b78`.
Land11 closed the stale Ask Set message after Keep. Land16 verified Apply, Keep and Undo on 500 linked photos.
[Archive 30](docs/plan/30-image-harness-and-project-sets-november-11-21.md) records each landing and the scope of its checks.

- 🔵 **Engine quality.** The [scoring loop](docs/engine-loop/README.md) landed in `173e1678d`. Iterate on 31 dev
  tasks, then freeze the candidate for the benchmark operator to score both splits. The 19 held-out tasks
  include ten on fresh photos. Three repeats produce 120 dev and 57 held-out photo trials, including the catalogue.
  Keep held-out photos, crops and trial receipts private. Share family totals.
  Main A and the isolated Main B both completed all 177 receipts with zero terminal refusals.
  Visual passes moved from 22/93 to 23/93 on dev, 14/57 to 11/57 on held-out, and 7/30 to 3/30 on fresh held-out.
  The [acceptance rule](docs/engine-loop/ledger.md#accept-rule) requires the fresh family's visual pass and
  mean rubric gains to exceed their own absolute Main A to B differences. The ledger update in
  `c5d660e51` records all 28 family thresholds. Fresh glass and overlay text need two more passes out of six.
  Fresh color variants, composites, framing, background and upscale each need one more out of three.
  Fresh badge removal already scored 3/3 on Main A, so it cannot clear its three-pass gain threshold on this
  set. Mean rubric gains must exceed 0.166667 for glass, 0.055556 for overlay text, 0.111111 each for color
  variants and composites, 0.222222 for badge removal, and zero for framing, background and upscale.
  Use the unrounded thresholds from the scores. Check all held-out families for regressions beyond their
  measured variation, and inspect preservation, measurement coverage, first-draft latency and spend.
  A qualifying score must complete and stay at or below 5% terminal model or transport refusals.
  Glass edges and shelf contact, mailbox lettering and rail traces, and the floor and panel findings on
  the composite remain open. The archived R11 and R12 results lack streamed branch receipts for a
  retrospective early-exit check.
- 🔵 **Checklist-first harness.** `cx/harness-checklist1` puts measured checks and visual questions ahead of
  the first edit, records results on each round, and limits image-backed observations to approved preview
  sharing. The branch is in development. Freeze the candidate and apply the complete held-out scoring
  rule before claiming an improvement.
- ⬜ **Apply, Keep and Undo speed at ordinary photo sizes.** The 500-photo run used linked shop photos up to
  2.682 MP. Measure cold and warm paths with ordinary 12 MP or larger photos, including cached IS-Net, and
  check the 2,000-photo target. Keep the linked-file and crash recovery checks in that proof.
- ⬜ **Editor walkthrough follow-ups.** Land10b closed integration. The chained background-to-recolor flow after
  Undo, recolor spill, keyboard travel to Ask and integrated cold-start timings remain open.
- ⬜ **Project screens wave 3.** Deferred PM2 cards and follow-ups: export receipts (pmhub-2), sample Inspect
  (pmmethod-3), export Escape back to Review (pmkeys-4b), the "Stopped · Resume" strip label, a browser walk of the
  PM2 screens, and detaching agent-run from the project-method closure. Owner decisions: the Free action for stopped
  runs' prepared results and re-basing the 4 GiB limit.

**Image harness and marketplace follow-up (2026-11-06).** The subscription Codex planner
and critic delivered 9 of 12 development cases for $1.22 in Gemini charges. The earlier
Claude run delivered 11 of the same 12 for $5.37. Two Codex cases reached the deadline
while still choosing regions. A third candidate was vetoed for product colour drift.
The corrected research report counts published files and excludes that draft. Replay
the two timed-out cases offline before spending on another comparison.

The Project Hub batch flow is browser-qualified for transparent sRGB PNG inputs.
Worker-assisted photos and shadows remain on hold with marketplace cutout quality.
The 132-image benchmark exposed real shadows and reflections in outputs marked pass.
Preserve the reviewed examples when evaluating the next change. See the
[marketplace batch UI scope and browser evidence](.codex/mkt2-marketplace-editor-ui.md).

This list separates active work from historical proposals and unqualified checks.
A completed round may retain explicitly deferred work; its completion marker applies
only to its accepted scope. Recheck a dated candidate before scheduling it.

- 🔵 **General image agent (2026-10-24–25)** — the owner requests broad visual problem
  solving, using the catalogue playbook as one example, and selected native tools plus
  optional image services and a sandboxed local programmable worker. The first programmable
  vertical slice is implemented locally: an agentic-only paired loopback worker, bounded
  container experiments, optional explicitly disclosed image-service calls, a planner/critic
  repair loop, browser-measured mask preservation, and one checked Keep/Undo/Redo publication.
  [ADRs 0090–0093](docs/adr/README.md) and the [program design](.codex/north-star-general-image-agent.md)
  record the authority boundary and remaining program. The first slice passed the full Node 24
  gate, built-agentic native browser proofs and actual local OCI qualification at `aacd7302f`;
  see the [qualification ledger](.codex/north-star-general-image-agent.md#local-qualification).
  The [feedback follow-up](.codex/gia-feedback-investigation.md) adds safe diagnostic repair,
  gated findings and close-ups, independent critic evidence, explicit human review, and frozen
  full-chain qualification fixtures. Its [final receipt](.codex/gia-feedback-investigation.md#qualified-feedback-milestone--2026-10-25)
  records a green 17m21s gate at `ddaa1ce46`, 20,644 passing unit tests, 498 passing browser
  cases across the separate suites, five UI-census contexts, both artifact privacy checks,
  and actual OCI/full-chain mechanical proof. The [authorized code-resend follow-up](.codex/gia-feedback-investigation.md#qualified-code-resend-follow-up--2026-10-25)
  passes a fresh 17m15s gate at `45cab3651`, with 20,648 passing unit tests, the same 498
  browser cases across separate suites, five UI-census contexts, both privacy inspections
  and unchanged bundle limits. The owner deferred the live canary after a rejected key;
  no candidate or model-quality result was produced. Mocked responses do not establish model quality.
  The [Fable-planned assignment milestone](.codex/gia-multitask-assignments.md#qualified-assignment-milestone--2026-10-25)
  adds requirement attribution, up to eight explicitly continued tasks on the current photo,
  retained context/methods, one shared image-service allowance, and separate reversible Keeps.
  It passed a fresh 17m38s full gate at `04a94d5ca`: 20,695 unit tests, 500 browser cases across
  the separate suites, five census contexts, both artifact privacy checks and actual OCI
  compound-task qualification. The live canary remains deferred; assignments are memory-only.
  The [steerable assignment round](.codex/gia-steerable-assignment.md#implementation-and-qualification-checkpoint--2026-10-25)
  is qualified for the approved local landing: safe holds, queued directions, truthful progress
  and a preview-first workspace. The final 17m42s combined gate at `a991540e6`, 503 browser
  cases across separate suites, both privacy checks, OCI mock and development boot pass.
  The owner-approved 785 kB agentic allowance passes the official checker at 782.32 kB;
  application source is unchanged from the built-agentic qualification at `de1498e5e`.
  **Status note (2026-11-21).** Collection can run several photos under one allowance. Ask Set can Keep
  native adjustments, editable compositions and region-locked raster edits. Cross-platform worker isolation,
  live provider quality and cost, and the broader GIA4 collection/reuse/delivery work remain open.

- ⬜ **Unscheduled UX and automation proposals** — use the
  [IMP62 re-screen](.codex/imp62-improvement-round.md), with the
  [original sweep](docs/plan/11-ux-agent-sweep-menu.md) as historical context.
  The re-screen's counts are dated findings, not a current backlog census.
- ⬜ **Text wrap parity divergence (CS3b)** — `src/lib/text/text.ts` unifies the two
  pre-CS3a wrappers into one implementation while each caller keeps its exact behaviour for
  a token wider than its box (three recorded differences); `text.legacyParity.test.ts` pins
  both modes. Converging them on data is CS3b's work and changes auto-fit font sizes on any
  layer whose text carries a word wider than its box. Recorded here from the JSDoc by TRIM1.
- ⬜ **Lab council seam cassettes** — `studio/lab/labCouncilSeam.ts` still needs a
  cassette-backed `LabCandidateSourceV1`, passed to `runDesignLabV1`, and one re-baseline that
  drops the scorecard's "council is not in this loop" line. Recorded from a work plan in
  source by TRIM1 lane L2.
- **Separate qualification limits** — RF2 did not qualify native OS IME. PERF3
  did not newly qualify dedicated Content-Aware Scale VoiceOver, actual 200% zoom,
  coarsened-clock latency, or the 512 MiB retained-byte ceiling. These remain
  distinct from the recorded automated passes.
- ⬜ **Native editing above the GPU texture limit (deferred, 2026-11-17)** — photos with a side above the
  device's `MAX_TEXTURE_SIZE` are refused and offered **Keep Smaller Version**. Apple Silicon reports 16,384 px, so
  today's 48–50 MP camera photos open at native size there; only 8,192 px devices are affected. The fix is an
  eight-lane engine programme (paged rasters, region rendering, sparse selections, streamed export), planned in
  [archive 25](docs/plan/25-native-editing-above-texture-limit.md). Deferred by the planning session under the
  owner's delegation: high cost and risk to Undo for a minority of machines.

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
milestone's receipts. Delivery evidence and qualification limits are recorded in the
archived rounds.

### Archived commitments to reconcile

The [UX43–UX254 archive](docs/plan/23-agent-engine-ux-september-30-october-03.md)
preserves every dated follow-up and future-only design. The shared qualification
closes its accepted automated scope; it does not implement an excluded proposal
or complete every manual checklist. Reconcile these residuals against later
accepted scopes before scheduling work; their inclusion is no new source grant.

- **History ownership and feedback:** [UX53](.codex/ux53-history-compare-selection.md)
  records separate pending-removal/store-replacement ownership concerns;
  [UX164](.codex/ux164-delayed-resume-presentation-ownership.md) records acknowledgement coalescing
  and earlier Review/Pin/Start Now presentation residuals. The archive also retains
  the future-only terminal History retention-failure feedback design. Do not
  interpret an archival move as completion of those excluded boundaries.
- **Ask and Context:** [UX114](.codex/ux114-start-fresh-refusal-clarity.md) separates
  broader recovery admission/foreground and automatic invalidated-Context recovery.
  The archive retains saved-Context Delete focus and whole-operation stale-success/
  busy serialization proposals; later Ask scopes must be reconciled with those
  exact lifetime boundaries rather than assuming the earlier proposals shipped.
- **Native controls:** [UX76](.codex/ux76-plan-preview-consent-readability.md) retains
  capability dismissal and strength-rail cancellation focus findings;
  [UX198](.codex/ux198-held-effect-slider-undo.md) excludes window loss, open-gesture
  Redo, other teardown and failure recovery. Layers range-anchor ownership remains
  a deeper-design NO-GO in the archived discovery records; native tab/inert focus
  timing and filtered-eye focus findings retain their recorded uncertainty.
- **Persistence and resource limits:** saved-selection native dirtiness, Save,
  per-tab History and global retained-byte/key work, plus older FX/Type storage
  outcomes, were substantive UX253 follow-ups. Reconcile them with
  [UX254's actual accepted scope and qualification limits](.codex/ux254-owned-workflows.md),
  rather than carrying the superseded pre-closeout deferral as current evidence.
  Selective Library-version deletion remains held in
  [UX267](.codex/ux267-complete-workflows.md) because existing transactions do not
  protect pending cross-window restore intents.
- **Separate acceptance:** the UX254 receipt leaves historical manual checklists,
  OS VoiceOver/IME, live paid-provider calls, hosted backend execution and deployment
  unclaimed. Its opaque-paint/hard-selection native archive canary adds no
  fractional-alpha archive claim. Preserve these limits independently of the new
  UX255–UX269 final gate.

Other archived discoveries, including future-only designs later indexed into
accepted rounds, keep their original requirements and evidence. The root's final
receipt must distinguish superseded proposals, accepted implementations, remaining
reader/manual debt and actual measured qualification.

---

## Rounds moved to the archive on 2026-12-24

Each line opens the full entry. "Left open" repeats what the round itself said was open on its date;
check it against the current code before scheduling it.

### UX255–UX269 and their closeout

- [UX255 — Workflow refinement after qualification (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux255--workflow-refinement-after-qualification-2026-10-03)
- [UX256 — Workflow depth across the editor (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux256--workflow-depth-across-the-editor-2026-10-03)
- [UX257 — Broader editor workflows (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux257--broader-editor-workflows-2026-10-03)
- [UX258 — Everyday workflow continuity (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux258--everyday-workflow-continuity-2026-10-03)
- [UX259 — Broader editing and recovery workflows (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux259--broader-editing-and-recovery-workflows-2026-10-03)
- [UX260 — Workflow reach across the editor (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux260--workflow-reach-across-the-editor-2026-10-03)
- [UX261 — Editing flow across the app (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux261--editing-flow-across-the-app-2026-10-03)
- [UX262 — Everyday workflow continuity (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux262--everyday-workflow-continuity-2026-10-03)
- [UX263 — Workflow clarity and reach (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux263--workflow-clarity-and-reach-2026-10-03)
- [UX264 — Everyday editing reach (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux264--everyday-editing-reach-2026-10-03)
- [UX265 — Workflow reach and control (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux265--workflow-reach-and-control-2026-10-03)
- [UX266 — Workflow depth across the editor (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux266--workflow-depth-across-the-editor-2026-10-03)
- [UX267 — Complete everyday workflows (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux267--complete-everyday-workflows-2026-10-03)
- [UX268 — Everyday workflow continuity (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux268--everyday-workflow-continuity-2026-10-03)
- [UX269 — Workflow reach (2026-10-03)](docs/plan/26-ux255-ux269-october-03.md#ux269--workflow-reach-2026-10-03)
- [UX255–UX269 Final Closeout (2026-10-04)](docs/plan/26-ux255-ux269-october-03.md#ux255ux269-final-closeout-2026-10-04)
- [UX255–UX269 closeout status (2026-10-04)](docs/plan/26-ux255-ux269-october-03.md#ux255ux269-closeout-status-2026-10-04)

### General Image and local selection

- [Steerable image assignments (2026-10-25)](docs/plan/27-general-image-october-25-november-02.md#steerable-image-assignments-2026-10-25)
- [Requirement continuation and refined task workspace (2026-10-25)](docs/plan/27-general-image-october-25-november-02.md#requirement-continuation-and-refined-task-workspace-2026-10-25)
- [Repair continuity and focused review (2026-10-26)](docs/plan/27-general-image-october-25-november-02.md#repair-continuity-and-focused-review-2026-10-26)
- [Adaptive feedback and clear decisions (2026-10-26)](docs/plan/27-general-image-october-25-november-02.md#adaptive-feedback-and-clear-decisions-2026-10-26)
- [Fluid image workspace (2026-10-26)](docs/plan/27-general-image-october-25-november-02.md#fluid-image-workspace-2026-10-26)
- [Stage caption (2026-10-26)](docs/plan/27-general-image-october-25-november-02.md#stage-caption-2026-10-26)
- [Direction clarity (2026-10-26)](docs/plan/27-general-image-october-25-november-02.md#direction-clarity-2026-10-26)
- [SAM 2.1 Local Selection — 2026-10-31](docs/plan/27-general-image-october-25-november-02.md#sam-21-local-selection--2026-10-31)
- [Autonomous SAM Regions and Layered Editing — 2026-10-31](docs/plan/27-general-image-october-25-november-02.md#autonomous-sam-regions-and-layered-editing--2026-10-31)
- [SAM-Aware Autonomous Repair — 2026-10-31](docs/plan/27-general-image-october-25-november-02.md#sam-aware-autonomous-repair--2026-10-31)
- [General Image stage routing — 2026-10-31](docs/plan/27-general-image-october-25-november-02.md#general-image-stage-routing--2026-10-31)
- [✅ Model-Created Image Skills — 2026-10-31](docs/plan/27-general-image-october-25-november-02.md#-model-created-image-skills--2026-10-31)
- [Efficient Image Repair — 2026-11-01](docs/plan/27-general-image-october-25-november-02.md#efficient-image-repair--2026-11-01).
  Left open: improved live visual quality, the historical coverage-floor failure, heterogeneous scaling and
  500-image production readiness.
- [Gemini Real-Image Continuation — 2026-11-01](docs/plan/27-general-image-october-25-november-02.md#gemini-real-image-continuation--2026-11-01).
  Left open: mask coverage, critic consistency and a live repaired-candidate Keep/Undo/Redo proof.
- [Implementation-First Harness Expansion — 2026-11-01](docs/plan/27-general-image-october-25-november-02.md#implementation-first-harness-expansion--2026-11-01)
- [Autonomous Harness and Manufacturer Redo — 2026-11-02](docs/plan/27-general-image-october-25-november-02.md#autonomous-harness-and-manufacturer-redo--2026-11-02)

### General Image source follow-ups

- [General Image Task reliability wave (source-only implementation)](docs/plan/28-general-image-follow-ups-november.md#general-image-task-reliability-wave-source-only-implementation)
- [Private intermediates and full-frame research follow-up](docs/plan/28-general-image-follow-ups-november.md#private-intermediates-and-full-frame-research-follow-up)
- [Intent-aware review and truthful progress follow-up](docs/plan/28-general-image-follow-ups-november.md#intent-aware-review-and-truthful-progress-follow-up)
- [PSD fidelity and bounded research follow-up](docs/plan/28-general-image-follow-ups-november.md#psd-fidelity-and-bounded-research-follow-up)
- [Ordinary private-intermediate source integration](docs/plan/28-general-image-follow-ups-november.md#ordinary-private-intermediate-source-integration)
- [Image-derived correction and resource follow-up](docs/plan/28-general-image-follow-ups-november.md#image-derived-correction-and-resource-follow-up)
- [Selected-reference research factory](docs/plan/28-general-image-follow-ups-november.md#selected-reference-research-factory)
- [Diagnostic findings and retained delivery source batch](docs/plan/28-general-image-follow-ups-november.md#diagnostic-findings-and-retained-delivery-source-batch)
- [Registered-output observation source followup](docs/plan/28-general-image-follow-ups-november.md#registered-output-observation-source-followup)
- [ORIGINAL-reference source followup](docs/plan/28-general-image-follow-ups-november.md#original-reference-source-followup)
- [Method feedback and recovery source followup](docs/plan/28-general-image-follow-ups-november.md#method-feedback-and-recovery-source-followup)
- [Mask coverage and inspection source followup](docs/plan/28-general-image-follow-ups-november.md#mask-coverage-and-inspection-source-followup)
- [Retired-task recovery and collection revision scope](docs/plan/28-general-image-follow-ups-november.md#retired-task-recovery-and-collection-revision-scope)
- [Initial-plan helper overview source followup](docs/plan/28-general-image-follow-ups-november.md#initial-plan-helper-overview-source-followup)
- [Exact collection revisions and complete edition source integration](docs/plan/28-general-image-follow-ups-november.md#exact-collection-revisions-and-complete-edition-source-integration)
- [Planner capacity and retained inspection evidence source followup](docs/plan/28-general-image-follow-ups-november.md#planner-capacity-and-retained-inspection-evidence-source-followup)
- [Native composition schema alignment source followup](docs/plan/28-general-image-follow-ups-november.md#native-composition-schema-alignment-source-followup)
- [Critic inspection reminder progress source followup](docs/plan/28-general-image-follow-ups-november.md#critic-inspection-reminder-progress-source-followup)
- [Four concurrent remote image requests source followup](docs/plan/28-general-image-follow-ups-november.md#four-concurrent-remote-image-requests-source-followup)
- [Localized quality finding grammar source followup](docs/plan/28-general-image-follow-ups-november.md#localized-quality-finding-grammar-source-followup)
- [Bounded OpenAI preflight transport source followup](docs/plan/28-general-image-follow-ups-november.md#bounded-openai-preflight-transport-source-followup)

### Product graphics and native editing

- [Retail shelf tickets (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#retail-shelf-tickets-2026-11-06).
  Left open: physical printer, scanner and point-of-sale testing.
- [Protected photo crops (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#protected-photo-crops-2026-11-06)
- [Reviewing a revised campaign (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#reviewing-a-revised-campaign-2026-11-06)
- [Campaign editions and client revisions (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#campaign-editions-and-client-revisions-2026-11-06)
- [Studio batch production (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#studio-batch-production-2026-11-06)
- [Local camera intake (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#local-camera-intake-2026-11-06)
- [Bulk product catalogs (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#bulk-product-catalogs-2026-11-06)
- [Bulk campaign production (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#bulk-campaign-production-2026-11-06).
  Left open: Browser/Ask dispatch, subject-aware cropping and transparent delivery canvases.
- [Product feature graphics (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#product-feature-graphics-2026-11-06)
- [Reuse approved artwork in campaign revisions (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#reuse-approved-artwork-in-campaign-revisions-2026-11-06)
- [Mark product details directly on source photos (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#mark-product-details-directly-on-source-photos-2026-11-06)
- [Native-size web delivery (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#native-size-web-delivery-2026-11-06)
- [Protect packaging and adjust the hero frame during marking (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#protect-packaging-and-adjust-the-hero-frame-during-marking-2026-11-06)
- [Reuse protected framing for new crop sizes (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#reuse-protected-framing-for-new-crop-sizes-2026-11-06)
- [Editable native feature-card working sets (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#editable-native-feature-card-working-sets-2026-11-06)
- [Browser image-size production and combined qualification (2026-11-06)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#browser-image-size-production-and-combined-qualification-2026-11-06)
- [Image variant review reservations (2026-11-07)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#image-variant-review-reservations-2026-11-07)
- [Layered PSD import and native persistence (2026-11-07)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#layered-psd-import-and-native-persistence-2026-11-07).
  Left open: model-directed editing, smart-object replacement and a default-model promotion.
- [Native editing release candidate (2026-11-08)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#native-editing-release-candidate-2026-11-08)
- [Layered native editing integration (2026-11-08)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#layered-native-editing-integration-2026-11-08)
- [Native original-source retention integration (2026-11-08)](docs/plan/29-product-graphics-and-native-editing-november-06-08.md#native-original-source-retention-integration-2026-11-08)

### Image harness, Ask sets and project delivery

- [General-image harness cleanup (2026-11-11)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#general-image-harness-cleanup-2026-11-11)
- [General-image harness code review (2026-11-11)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#general-image-harness-code-review-2026-11-11)
- [General-image harness capability round (2026-11-11)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#general-image-harness-capability-round-2026-11-11)
- [General-image harness round 3 (2026-11-11)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#general-image-harness-round-3-2026-11-11)
- [General-image harness round 4: live runs through the Codex CLI (2026-11-12)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#general-image-harness-round-4-live-runs-through-the-codex-cli-2026-11-12)
- [General-image harness round 5: real composite, recolour and framing (2026-11-12)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#general-image-harness-round-5-real-composite-recolour-and-framing-2026-11-12).
  Left open: whether the detail and edge changes make the critic accept a recolour on the first attempt.
- [Image engine sets and project look review (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#image-engine-sets-and-project-look-review-2026-11-21)
- [Editable Ask sets and local image repairs (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#editable-ask-sets-and-local-image-repairs-2026-11-21)
- [Local logo removal, editor tools and folder workflows (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#local-logo-removal-editor-tools-and-folder-workflows-2026-11-21)
- [Ordered Ask drafts and broader engine benchmarks (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#ordered-ask-drafts-and-broader-engine-benchmarks-2026-11-21)
- [Full-project Apply, Review and catalogue delivery (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#full-project-apply-review-and-catalogue-delivery-2026-11-21)
- [Land9 reconciliation with main (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#land9-reconciliation-with-main-2026-11-21)
- [Save to Projects, keyboard navigation and earlier drafts (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#save-to-projects-keyboard-navigation-and-earlier-drafts-2026-11-21).
  Left open: hosted and agentic builds and integrated cold-start timings.
- [Ask drafts, project looks and faster batch Keep (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#ask-drafts-project-looks-and-faster-batch-keep-2026-11-21).
  Left open: 154 linked photos took 49.19 s to keep, above the 25 s target.
- [Engine live delivery and editable catalogue drafts (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#engine-live-delivery-and-editable-catalogue-drafts-2026-11-21).
  Left open: the shoe cutout halo and bright fringes around protected lettering.
- [Browser suite retirement, catalogue delivery and export quality (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#browser-suite-retirement-catalogue-delivery-and-export-quality-2026-11-21).
  Left open: Tagged-import alpha, cross-browser export quality and release-wide verification.
- [Teach a Step review and parallel engine evaluation (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#teach-a-step-review-and-parallel-engine-evaluation-2026-11-21)
- [Engine photo checks and gentle Ask adjustments (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#engine-photo-checks-and-gentle-ask-adjustments-2026-11-21).
  Left open: glass, mailbox text and recolor still failed the visual rubric.
- [Large linked catalogues and Culling (2026-11-21)](docs/plan/30-image-harness-and-project-sets-november-11-21.md#large-linked-catalogues-and-culling-2026-11-21)

### Ask, editor and project screens

- [Simpler UI programme, ASK1–ASK5 (2026-11-12)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#simpler-ui-programme-ask1ask5-2026-11-12).
  Left open: the task panel with a live task; whether some browser checks and the manual wording from these
  rounds still apply.
- [ASK6 — uncluttered Ask (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#ask6--uncluttered-ask-2026-11-13).
  Left open: the Agent Run exit and the collection and methods routes stay inside **More Options**; "task"
  wording remains inside **Details**; `docs/manual/general-image-editing.md` describes the earlier setup.
- [UX10 — calm by default (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#ux10--calm-by-default-2026-11-13).
  Left open: `pythonPreludes.test.ts` leaves 4,998 of a required 5,000 characters under Node 24.20.0; the
  **Next** strip overlaps Jobs by 4×10 px at 1024×768 with a fine pointer; install-precache headroom is 0.21
  kB; `library-offline…shipped…:371` fails before and after the round.
- [UX11 — say it once (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#ux11--say-it-once-2026-11-13).
  Left open: about a dozen canonical documentation screenshots show the earlier chrome;
  `pythonPreludes.test.ts` still fails under Node 24.20.0.
- [UX12 — dialogs that fit (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#ux12--dialogs-that-fit-2026-11-13).
  Left open: `library-offline…shipped…:371` fails before and after.
- [UX13 — a Pro workspace that fits (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#ux13--a-pro-workspace-that-fits-2026-11-13).
  Left open: install-precache headroom; the Layers panel's 270 px of fixed chrome in Pro.
- [UX14 — room to work (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#ux14--room-to-work-2026-11-13).
  Left open: two storage collectors that were deleted had never been wired, so memory exemplars and spatial
  masks are never pruned; the PSD capability report ships 1.39 kB that only a contract test reads.
- [MAGIC1 — the photo answers (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#magic1--the-photo-answers-2026-11-13).
  Left open: the unmet-work card and refusal sentence stay beside the reply line (CP1 §13.4, R27, R70/R102 pin
  them); region batching needs a protocol change; warming before the first send is forbidden by ADR 0097.
  Lanes proved their own surfaces; the full suites, census and bundle budget on the combined tree are the
  checkpoint that follows this entry.
- [MAGIC2 — asking, wherever you are (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#magic2--asking-wherever-you-are-2026-11-13).
  Left open: menu preview first-hover cost is shader linking inside the engine (no asynchronous program
  preparation exists); other lazy surfaces in `AppShell.tsx` still cache a failed load.
- [RETIRE1 — one AI surface (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#retire1--one-ai-surface-2026-11-13)
- [Scoped landing gate before browser suite retirement (2026-11-13)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#scoped-landing-gate-before-browser-suite-retirement-2026-11-13)
- [MAGIC3 — Ask drafts far more on the device (2026-11-14)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#magic3--ask-drafts-far-more-on-the-device-2026-11-14).
  Left open: background blur has only synthetic-image evidence (no portrait fixture in the repo); follow-up
  "more"/"less" replies drop the Background/Subject name; the two tight budgets need either a recorded raise
  or real eviction (a lane found no dead code worth 40 kB); finishing and regional drafts are qualified to 3
  MP on opaque sources.
- [MAGIC4 — the engine answers on the photo (2026-11-14)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#magic4--the-engine-answers-on-the-photo-2026-11-14).
  Left open: background blur has no real-portrait evidence; the engine's one-sentence description still says
  "candidate".
- [MAGIC5 — large photos and the command-line catalogue path (2026-11-14)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#magic5--large-photos-and-the-command-line-catalogue-path-2026-11-14).
  Left open: no real photographs in the repo, so every look is judged on procedural images; the Pro Layers
  panel shows one row at 1280×720 while a blend-mode note is open; 48 MP recovery is unqualified; Keep on
  arrival is checked only against the fake worker; gate after two or three lanes that share a contract, not
  eight.
- [MAGIC6 — Graphite theme and Ask on the stage (2026-11-15)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#magic6--graphite-theme-and-ask-on-the-stage-2026-11-15).
  Left open: the engine refuses whole-photo requests above 4.2 MP; no real paid engine request has exercised
  the new features; the engine result bar covers the photo; drafts take 2.6 s at 12–24 MP and 6.3 s above; 351
  drafts still add clipping; set apply stops at the 1 GiB session limit; light theme not started.
- [MAGIC7 — photo-first start and fast drafts (2026-11-15)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#magic7--photo-first-start-and-fast-drafts-2026-11-15).
  Left open: no real paid engine request has exercised any of this; engine Keep blocks the main thread 0.5–1.2
  s on large photos; background blur takes 2.2 s at 24 MP (subject cutout on the CPU); added clipping is still
  19 % of drafts; the Agent on-demand bundle is at 374.7 of 375 kB; quick-fix tiles look alike; one
  narrow-viewport engine spec failed once; no guard against module-level constants read across chunks; light
  theme not started.
- [MAGIC8 — load-order guard and fast cutouts (2026-11-15)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#magic8--load-order-guard-and-fast-cutouts-2026-11-15).
  Left open: Cinematic and Moody read weak on high-range photos; local Keep above 24 MP takes 1.0–1.35 s;
  enclosed background is not treated as background; no real paid engine request has exercised any of this.
- [MAGIC9 — limits, waits and dialogs (2026-11-15 to 2026-11-16)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#magic9--limits-waits-and-dialogs-2026-11-15-to-2026-11-16).
  Left open: flip and rotate take about 26 s at 24 MP; a 50 MP 2× enlargement is refused; the brush-speed lane
  is still being reconciled with the Undo rule; no paid engine check.
- [PM2 — project screens, second wave (2026-12-05)](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#pm2--project-screens-second-wave-2026-12-05).
  Left open: pmhub-2 export receipts, pmmethod-3 sample Inspect, pmkeys-4b export Escape back to Review,
  pmerrors-4 worker watchdog (needs a real crash measurement first), pmerrors-1 Free action and the 4 GiB
  limit re-base (owner decisions), the "Stopped · Resume" strip label, an Edit Look Save-gate test, per-file
  Grant Access prompts, and detaching agent-run (~495 kB) from the project-method closure.
- [Harness Phase 1 rejected for qualification](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#harness-phase-1-rejected-for-qualification)
- [Node 24 bundle qualification](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#node-24-bundle-qualification)
- [Agent selection-mask resources](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#agent-selection-mask-resources)
- [Series-intent browser intermittency](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#series-intent-browser-intermittency)
- [Agent Run focus handoff `kept-typing`](docs/plan/31-ask-and-editor-programme-november-12-december-05.md#agent-run-focus-handoff-kept-typing)

---

# Recent rounds (oldest first)

### Optional runtime tools and Astra recovery (ongoing)

The [runtime tools guide](docs/agents/general-image-runtime-tools.md) connects the
existing SAM, Python, native editor, image-service and method paths. Baseline
`2ea2618fc22d90c2bb03d9a1ed7ab04fed62b639` contains optional bounded matting,
exact-image Node discovery and the explicit experimental ORIGINAL-detail adapter.
The subsequent Astra slices add bounded composition, planar perspective and
sampled color helpers; structured tool descriptions; source-aware critic guidance;
an experimental boundary-diagnostic export with no production caller; and bounded
editable PSD point-text interchange.
Default image activation, browser authority and broad quality claims are unchanged.

**Recovery boundary.** A reboot removed the temporary worktrees and experiment
directories used by the continuation. Committed implementation branches survived.
The uncommitted central documentation draft did not; it was recreated in the
persistent `Photo Editor-worktrees/astra-docs-recovery` worktree. Root integration
continues in `Photo Editor-worktrees/gia-recovery-20261103`. These are local
recovery locations, not proof of publication. Historical `/private/tmp/` references
in earlier entries and committed specs are original evidence locations, not a
claim that their files remain accessible.

Prior reviewed findings remain recorded with that limitation: the Office
alpha/foreground diagnostic showed plausible foreground-color decontamination,
not a repaired scene; the ORIGINAL-detail image-service attempt failed native
visual review despite exact protection checks. The previously recorded numerical
receipt hash is `74a4934fe31269969d3519a0ed247927236285a650dbbaada4450a6794ac5a5f`,
its independent review hash is
`35d0f0d3ba06b4bc65521e7b343ab15111787debee82efb6f16ae9b331145f95`, and the
failed ORIGINAL-detail review hash is
`9ca2178f98b5c34ca57b29c3c50565261d988a299de9b93cedb26beafb2f072b`.
These identifiers were verified before the reboot; missing artifacts cannot be
re-audited from hashes alone. No new Office selection or visual acceptance follows.

Committed toolkit notes at `0f99e8aba` record one photographed planar-label
experiment on a predecessor image and two controlled helper runs on final image
`sha256:840975610e5ef29a32bd768720bf15a7dffc1679c454a6b55811b7c39d3d20bc`.
The recorded hair run used matting and composition; the chair/fabric run measured
color transfer. These are prior controlled-execution reports, not fresh autonomous
planner proof or currently re-opened output reviews. Committed PSD notes at
`8abd01545` record a real poster save/reopen/revise/save cycle preserving the photo
and title while changing the subtitle. That report concerns native rendering and
codec artifact authoring, not autonomous editor execution, History, Photoshop
desktop compatibility or broader typography. Those original temporary PSDs and
receipts remain lost; the fresh artifact audit below uses separately retained files.

The surviving chains are frozen at
`2c1d89c9afae4532a15949623f372314ae013248`; root reports combined source review
CLEAR, with historical artifact wording corrected by this documentation slice.
This is source review, not automated qualification. Remaining work is to recover
durable evidence and finish authorized practical experiments where fresh evidence
is needed. The narrow runtime and PSD recovery runs below are complete; broader
autonomous image experiments remain separate work. Record
new artifacts under `~/Projects/Photo Editor Research/20261102-recovery/`
with hashes and source/runtime identities; link any separate persistent API-owner
accounting directory. Temporary paths must never be the sole retained copy. Do not
reconstruct lost receipts or claim an installed image survives because its source
commit does. The older 72-image edition located in Downloads is separate from the missing latest
temporary 66-selection state and raw receipts; it cannot silently substitute for
that newer selection or establish final delivery.

The owner uses Astra — latest for this delegated continuation and has prohibited
automated code checks. No unit/browser suite, typecheck, lint, docs check or build
ran during this recovery. Earlier focused qualification and the last measured
136-byte Agent bundle headroom remain revision-bound historical reports. Work is
ongoing; only explicitly frozen, completed scope is eligible for publication.

Fresh persistent evidence at source `2c1d89c9afae4532a15949623f372314ae013248`
now confirms that the exact toolkit image survived. The controlled chair recolor
(1.300 seconds) and planar-label artwork (0.780 seconds) reproduced prior reported
output hashes through the real Docker runner. [Runtime recovery](<~/Projects/Photo Editor Research/20261102-recovery/runtime/RECOVERY.json>)
and its [raw receipt](<~/Projects/Photo Editor Research/20261102-recovery/runtime/runs/recovery-2026-11-03T02-10-09.033Z/receipt.json>)
retain exact identities and confinement; there were no paid calls or code tests.
This is helper execution, not autonomous planner choice or complete scene quality.

The fresh PSD run saved/reopened/revised/saved actual files and independently
passed [artifact review](<~/Projects/Photo Editor Research/20261102-recovery/psd-review/FRESH-ARTIFACT-REVIEW.md>)
for the observed single-line Arial poster. Only the subtitle wording and position
changed; photograph/title pixels and title metadata remained exact between saves.
The recovered photo differs from the historical input, so this is new evidence,
not restoration of the old PSDs. [Receipt and artifacts](<~/Projects/Photo Editor Research/20261102-recovery/psd/editable-receipt.json>)
remain persistent. No autonomous editor, History, Photoshop desktop or broad
typography claim follows. Automated qualification remains deferred.

### 🔵 PSD text history and qualification recovery (2026-11-07)

The isolated quality coordinator combines the reviewed exact-source text history
repair with worker cleanup and browser diagnostic refactors. Existing text edits
retain native before pixels and the first rendered after pixels through Undo and
Redo. The seven ordinary edit paths share checked resource lifecycle, memory
admission and history retirement. Independent review found a replay-cursor defect
after subscriber errors and confirmed its repair using actual native publication
witnesses and direct-substitution negative controls.

Frozen text source d80f67538 passes 363 focused tests and a native GPU trial with
an imported synthetic PSD, low-alpha pixels, native float values and a live mask.
The trial takes 1.895 seconds and closes its owned browser/server. Downloaded PSD
text, font rendering and cropped-source growth require separate qualification.

The coordinator's first verify:quick passes both typechecks and lint. Its
changed-file test selection discovers zero tests because the uncommitted changes
are documentation. Worker cleanup regressions pass on baseline and candidate,
and diagnostic digest parity includes independent fixed hashes and a maximum-size
raster. The UI contract, comments and import checks pass. Eight missing existing
documentation index entries are restored, and docs:check passes. Complete combined
unit, browser, build and fixed-budget gates remain pending. Main stays at c1a01978f.

PSD Normal compositing remains a separate local candidate. Blinded review prefers
its social-post detail and finds ties on the Branding and Wedding controls. The
new import mode also narrows existing automation eligibility, so global adoption
is held for compatibility work. Four actual PSD export/native reopen trials retain
identical full-image pixels but expose silent Smart Object preview-marker loss in
PSD exports. A bounded export-warning repair is underway. Detailed sources,
licenses, images and receipts stay private under psd-track-20261107.

**Qualification update.** The complete combined unit run on bed7f5bb0 passes
25,422 tests with 100 failures and 105 skips across 2,082 files. An exact matched
46-file cohort on clean c1 reproduces 96 failure headers. Four candidate-only
failures identify the refreshed source closure, the intentional model-facing
dimension format, and two text-UI fixtures. Reviewed fixture repairs now use
checked source resources and a real intervening formatting change. The request
snapshot changes exactly four dimension strings and passes its nine tests.

The reviewed export fix adds one lossy warning per Smart Object preview without
changing PSD image construction. Its 167 codec tests, both typechecks and
changed-file lint pass. The integrated source-closure proposal contains 2,938
files and 70,425,990 bytes, with 15 changed and three added source files. Root
adopts that independently checked proposal for the pending native working-file
replay. The candidate cohort, ordinary real-PSD export reports, native working
files and remaining landing gates remain pending. These local results leave
the published main revision at c1a01978f.
