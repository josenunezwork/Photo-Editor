# Build Plan & Milestones

This file tracks current work and recent outcomes since 2026-10-03. Earlier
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

## Open work

**November 21 integration follow-ups.** Land10 through land16 and the engine merge are in `876700b78`.
Land11 closed the stale Ask Set message after Keep. Land16 verified Apply, Keep and Undo on 500 linked photos.
The recent rounds below record each landing and the scope of its checks.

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
- ⚪ **Harness Phase 1 rejected for qualification.** The isolated rerun hit its $3.50 admission cap with
  131 of 177 photo receipts and 11 terminal planner refusals (6.21%). It exited 2 without a valid score.
  The ledger update in `80c834ec0` retains the diagnostic totals. The benchmark stopped before the blind
  judge could measure improvement between rounds.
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

**PM2 — project screens, second wave (2026-12-05).** Eight lanes built 17 of the 21 design cards queued after the
2026-12-03 pivot (cards in `cx/pmqa`, `cx/pmmethod`, `cx/pmhub`, `cx/pmkeys`, `cx/pmerrors`, `cx/pmonboard`; now archived
under `refs/archive/2026-12-05/branches/`). Planned by Fable; built by Fable (held, hub list, resume, storage, Review
keys) and Sonnet (export copy, logo default, Edit Look); integrated by Opus. A held photo is reported as held, not ready
to keep, on the strip, the Review tab and the section heading ([ADR 0193](docs/adr/0193-a-held-photo-is-reported-as-held.md)).
The hub hides its empty state during a first import, keeps sort, colours and place for the session
([ADR 0194](docs/adr/0194-session-only-continuity-for-the-projects-list.md)), and offers Archive Project on the card.
Export says what a Look export remembers, carries the audit CSV choice, and names photos a kept-only export leaves out.
The logo scope line counts checked photos past 256, and a detected recurring logo is removed by default on a new Look
([ADR 0195](docs/adr/0195-detected-recurring-logo-removed-by-default.md)). A run stopped by a closed tab offers Resume,
one missing original no longer blocks the rest, and focus moves between Pause and Resume. The 4 GiB prepared-results
limit is reported as "no room left" instead of an unreadable original. Review has one tab stop per section, focus to the
next card after Keep, H to Hold, Home/End, and inspector J/K/F/B keys that keep Fit across photos. Saved Looks gain
**Edit Look…** and the sample picker a **Find a sample** field. Saved-Look output is unchanged (equivalence entries for
five job files). The landing also repaired a red gate on main: two unclassified tooling tests, a stale folder-scan
contract, four lint errors, a dialog-title test, two byte-identity pins left stale by intended 12-03 changes, and the
first-use closure ceiling (three chunk re-pins: largest closure 1502 → 1461 kB; local-upscale 1505 → ~246 kB).
Proof: lane unit tests, typecheck, pins, and the landing gate. Not proven: no browser walk of the new screens.
Open from this wave: pmhub-2 export receipts, pmmethod-3 sample Inspect, pmkeys-4b export Escape back to Review,
pmerrors-4 worker watchdog (needs a real crash measurement first), pmerrors-1 Free action and the 4 GiB limit re-base
(owner decisions), the "Stopped · Resume" strip label, an Edit Look Save-gate test, per-file Grant Access prompts, and
detaching agent-run (~495 kB) from the project-method closure.

**Simpler UI programme (2026-11-12, owner direction).** Four directions were approved: Ask becomes photo, box and
button; one primary action per screen; plain words for machinery terms; and results shown as the image with
**Keep** / **Try Again**. ASK1 (the empty Ask panel, [spec](.codex/ask1-first-screen.md)) has landed with unit
coverage and a browser check; its browser specs were updated but the full e2e suites have not been run. Round 2 the same day
renamed the task panel's and Ask's machinery words, added a plain result headline over the existing before/after
compare, folded the running task's record into one remembered **Details** disclosure, and matched the Start
screen's workflow buttons. ASK2 ([spec](.codex/ask2-one-box.md)) then made Ask's own box start an engine task once one has been
set up by hand in the page session; it is covered by unit tests only and has not been run against a live worker.
ASK3 ([spec](.codex/ask3-result-on-canvas.md)) then put a ready result over the photo with a before/after
slider, **Keep**, **Try Again** reasons and **Discard**; its placement was checked against the live canvas but no
real task has been run through it. ASK4 ([spec](.codex/ask4-engine-experience.md)) then added work shown on the
photo, the after-Keep repeat, a sample entry, the tab-kept connection with the worker's link (ADR 0097), the
**Layer Tools** disclosure and the quieter **Jobs** launcher. ASK5 then rebuilt the engine's first-time setup as three parts, put a
picture of the photo in Ask, and stated the time and spending limits before a request. The standalone build still
carries no engine connection (ADR 0046, ADR 0090): changing that is an artifact decision with its own
qualification, not a layout change. `npm run engine` now starts the worker from saved
settings after a startup check (`engine:doctor`). A review of removal candidates found none safe to delete as first
scoped: the older segmenter is the editor's own Select Subject and the marketplace batch, collections are built on
the Set (cohort) store and its saved data, and intermediate tasks reach the protocol, controller and service. The harness reduction ([spec](.codex/gia-harness-reduction.md)) then removed the private intermediate images (Lane C), keeping the worker protocol at `general-image-v13` because saved collection records carry it. Lane B then removed **Edit a Set**: collections keep the contact-sheet sample trial, the persisted digest literals and the `imageCohorts` store (now only the shared quota row), and saved Set records are purged on the first collection open. Lane A then made SAM 3.1 the only segmenter (ADR 0098): editor selection speaks the neutral `sam-selection-v1` protocol, SAM 2.1 and its flags are deleted, and the marketplace box fallback, not yet re-measured on SAM 3.1, runs as `sam31-box`. A first-request review then found the bundled sample refused every
on-device request (the edits serve one layer; the sample has seven): Ask now explains, offers **Flatten Image**,
opens the sample flattened, and shows starting points that match what is connected. Five real engine tasks were then run with an API planner, two
from the command line and three through the app (first attempt on the photo at 47 s; results at 142 s, 151 s and
48 s; Keep and the one-box start both exercised). The run found and fixed an app-only schema keyword the provider
refuses, a development-remount abort of the automatic connect, a result card that covered the photo, and a late
token removal. The rough-edges round ([spec](.codex/gia-rough-edges.md)) Lane 1 then named why a model turn was refused with a closed cause and a next step in the panel, lowered the default model allowance to $1.50, and made `npm run engine` offer the named helpers with `qualified-python-tools installed`; it has unit coverage only. Lane 2 then cleaned SAM 3.1 masks at the source (specks and pinholes under 0.2 % of the subject; a mask that would change by more than 5 % is left alone, so the three scattered box masks stay scattered), added `refine_mask_edges` and made `recolor_to_target` use it by default, and set the contact-shadow default to 0.5 by measurement on product photos; it has unit tests and offline measurement only, no live task. Two more live tasks with the named helpers offered then confirmed the rough-edges round: the tote recolour was
accepted in one attempt in 78 s with a clean lower edge (151 s and "nearly there" before), and the contact shadow
helper produced a visible soft shadow in 41 s. Lane 3 then gave `recolor_to_target` a `protect_mask=` that unmixes the edge between a kept
detail and the recoloured surface (the tote's label fringe 430 → 0 pixels offline) and told the planner to use it; unit tests and offline measurement only, the live tote run is next. Open from that round: wrong SAM 3.1 box masks that cleanup rightly leaves alone, and uncleaned delivery-gate masks. The full gate was then run for the first time since these rounds: static, build, both browser suites (496
tests), census and bundle are green after four spec repairs and a Start-screen fix; the unit corpus is 25,600 of
25,602 with the two remaining failures needing Node v24.20.0 on a machine running v26. Live with `protect_mask`: the first run failed because a step named four region masks against a limit of three
(raised to five); the tote then measured 5 leftover red-orange pixels against 547 but took 320 s and was delivered
"minor", and the armchair was accepted in 245 s on its fourth attempt. Reviewer strictness varies run to run and most
first attempts are sent back as a preservation regression: that loop, not the helpers, is now the main cost. Lane 4 then unmixed the recolour's outer contour and kept light borders whole (`recolor-to-target-v7`: the tote's outer source-colour pixels 853 → 3 offline), gave the planner edge counts, and kept the reviewer's own revise summary; unit tests and offline measurement only, the live tote and armchair runs are next. With edge unmixing (`recolor-to-target-v7`) the tote was accepted on its first attempt twice, in 53 s and 59 s
(320–330 s and never accepted before). The armchair still takes three attempts (217–258 s): its reviewer objection is
no longer edges but fine upholstery texture softened by a pale-to-dark recolour, which is the next thing to fix.
Lane 5 then carried a recoloured surface's fine texture across at its own lightness amplitude (`recolor-to-target-v8`, `texture=1`: the armchair's texture ratio 0.71 → 0.86 offline, 0.56 with `keep_details=False` because its deepest seams cannot be repeated in navy) and reports it as `textureRatio`; unit tests and offline measurement only, the live armchair runs are next.
SAM 3.1 has a single size, already installed; the worker runs it at half precision, unmeasured. With the texture term (`recolor-to-target-v8`) the armchair was accepted in 69 s on its first attempt and in 135 s on
its second (217–258 s and three attempts before); the tote is still accepted first try (55 s). SAM 3.1 settings were
measured: full precision and larger working sizes do not help; asking by name as well as by box identified and
repaired all three wrong box masks on eleven photos, provided text answers are not capped at four masks (not yet
built). Three image-service tasks (scene, label removal, completing a cut-off product) were all accepted; the one-box
path cannot reach image services yet and the live-task tool records no spend. Both then landed: the SAM cross-check (label on a box, unreliable flag, twelve text masks; 3 of 11 wrong box masks
repaired with no false alarm) and image services from Ask's box with a reserved-spend line. Live after the merge: the pressure cooker (56 s) and fire-pit table (48 s) — the photos whose box masks were wrong —
were each accepted on the first attempt, and a scene request sent from Ask's own box in the app delivered in 81 s
with the reserved-spend line showing. With the image service allowed the planner used it for a simple contact
shadow (three attempts, most of the model limit); the planner is now told to call an exact-fit helper first. Still an owner decision: whether to retire Agent Run
and Ask's on-device route. Next: a live run of the whole path with a signed-in planner. Open: the browser suites
have not run on any round; the task panel was not viewed with a live task; the manual still says "candidate" in prose; controller summaries still say "critic"; and the
floating **Jobs** button was left where it is because the census records no collision for it.

**ASK6 — uncluttered Ask (2026-11-13, [spec](.codex/ask6-uncluttered-ask.md)).** Four parallel lanes. Before a first request Ask shows its
title, five starting points, the box and **Show Me**, with one **More Options** below; the many-layers notice and the
engine line answer a request instead of preceding it. The engine's setup is one status line, an attach row, and closed
**Limits** and **What Is Shared** rows (392 words to 148); capture and Start stay explicit (ADR 0091, ADR 0097). A
running request shows one line and one **Details**, and a ready result is compared on the photo only. The loading
sheet names Ask. Proof: static checks and build, 25,579 unit tests (the working-set entry test under Node 24.20.0),
214 and 282 browser tests, the census unchanged, and the bundle budget. Not proven: no live engine request has been
run through the new running and result views. Open: the Agent Run exit and the collection and methods routes stay
inside **More Options**; "task" wording remains inside **Details**; `docs/manual/general-image-editing.md` describes
the earlier setup.

**UX10 — calm by default (2026-11-13, [spec](.codex/ux10-20261113-calm-by-default.md)).** First round of the owner's whole-app
programme: six parallel lanes, each showing what the current content needs. Ask after a request keeps the conversation
and at most one decision above the box; the view switcher, involvement and secondary actions live in **More Options**,
which closes when an action starts and can no longer cover a decision. A request the quick edits cannot make offers
**Open in the Engine** with the words carried. The engine panel states a failure's cause and offers **Try Again**;
**New Request** keeps the words. Layers hides search, filters and match buttons under eight layers behind **Find
Layers**; History hides search and chips under twelve entries behind **Find in History** and folds counters into one
line; Color shows field, hex and swatches in Essentials with the rest in **More**. Ask's canvas card shows only when
Ask needs the person and takes the **Next** strip's place; the engine's link opens Ask. A live request then exposed a
shipped defect, fixed here: with previews not shared (the default) the app rejected its own planner request before
sending it. Proof: `verify`; 25,652 unit tests; 214 and 282 browser tests; census (baseline: one more truncated label
at 1280×560, phone Color clipped 11 to 7); bundle budget after deleting dormant copy and one unmounted component, with
the Agent Run on-demand line repriced 735 to 736 kB (it was 735.13 before the round). Not proven: a complete live
engine result (the planner's usage limit was reached). Open: `pythonPreludes.test.ts` leaves 4,998 of a required
5,000 characters under Node 24.20.0; the **Next** strip overlaps Jobs by 4×10 px at 1024×768 with a fine pointer;
install-precache headroom is 0.21 kB; `library-offline…shipped…:371` fails before and after the round.

**UX11 — say it once (2026-11-13, [spec](.codex/ux11-20261113-say-it-once.md)).** Second round of the whole-app programme: four
lanes removing repetition from the chrome. The Start screen is the drop area with **Open File**, a row of New Canvas,
Paste Image and Open Sample Document, and one remembered **More starting options** (eleven entry points to six; this
supersedes ASK4's "no button moved" boundary for that screen). The status bar keeps save state and the hint; the zoom,
document name and tool name each appear once elsewhere; the top-bar name-and-zoom chip is gone; the options bar ends
in the layer size; dock and panel-header badges show only when they carry information. The Inspector's text section
loses its instruction paragraphs (four placement actions are one icon row). The **Next** strip is one row that drops
whole suggestions and no longer meets the Jobs button at 1024×768. The browser pass found and fixed a stranding
defect from this round: concurrent lock probes hid a waiting recovery checkpoint, so **Review Recovery Checkpoints**
never showed after a reload; probes now run one at a time and the Start screen re-reads when the inventory changes.
Proof: 214 and 282 browser tests; census baseline lowered (truncated labels fall in every context; one Inspector row
straddles the scroll edge at 1280×560); bundle budget (install-precached 1459.07 of 1460 kB). Open: about a dozen
canonical documentation screenshots show the earlier chrome; `pythonPreludes.test.ts` still fails under Node 24.20.0.

**UX12 — dialogs that fit (2026-11-13, [spec](.codex/ux12-20261113-dialogs-that-fit.md)).** Five lanes, planned from a measured
survey of 46 dialogs. Export for Web opens in Essentials as a simple form that fits without scrolling (860×634; it was
860×876 scrolling 2.7 screens), with one remembered **More export options** for the full form; both forms send the
same request. The recovery review is two sentences, **About recovery**, and **Not Now · Delete… · Restore**. Twelve
small dialogs lose summaries that restate their fields and end in one primary action; Layered Export shows one step
per phase. Prepare Image Sizes, Automation Jobs and Marketplace-Ready Images size to their content. In Pro the tool
rail takes two columns above the phone breakpoint so all 26 tools show; the command palette says its count and Esc
once; a dialog's close tooltip no longer opens from automatic focus (it was swallowing the first Esc). Checkpoint
after this round: default suite 213 of 215 and Agent Run 280 of 282 before four spec repairs, each then passing alone;
agentic and shipped builds run for the first time in three rounds; census baseline moved for the rail; bundle within
budget (install-precached 1459.77 of 1460 kB); all 13 canonical screenshots regenerated. Not re-run in full after the
repairs. Open: `library-offline…shipped…:371` fails before and after.

**UX13 — a Pro workspace that fits (2026-11-13, [spec](.codex/ux13-20261113-pro-that-fits.md)).** Three lanes, each proving its own
surface in a browser so integration stays small (owner direction: checks must not slow the rounds). The Pro dock's
divider works again (a floor larger than any split had pinned the Inspector at 240 px); the default is 63/37, four
whole layer rows and a 36 % Inspector at 1440×900. The options bar shows every Brush and Text control at 1440×900 and
moves whole groups into one **More** popover below that, replacing paging. SAM's footer no longer covers its address
field and names what is missing; each shortcut is listed once; Pixel Provenance opens on its answer (76 words; it was
796). Checked: typecheck, lint, the unit folders touched, the lanes' own spec files, and one look in the browser. Not
run this round: the full suites, the census, the build-backed suites, the bundle budget. Open for the next
checkpoint: install-precache headroom; the Layers panel's 270 px of fixed chrome in Pro.

**UX14 — room to work (2026-11-13, [spec](.codex/ux14-20261113-room-to-work.md)).** Four desktop lanes (a phone and tablet lane
was stopped on owner direction: desktop first). Pro Layers loses 65 px of fixed chrome — the dock's group-label rows
and the row repeating the selected layer's name; lock and **Clip** sit on the Layer Tools row — so Pro shows five
rows at 1440×900 and three at 1280×720 (four and one before). The Project Hub's one-icon row is gone, the open action
is **Open File** everywhere, twin documents are told apart by tab number, and a project's page puts its secondary
actions in **Project options** so the first document starts at y 272 (544 before). "Make it warmer" was never
refused by the router: Ask's quick edits accept only an opaque photo and said so with the wrong sentence; a photo
with transparent areas now gets its own, and "more vivid" and "more saturated" resolve. A bundle diet traced the
real module graph and deleted unreached members and exports: install-precached 1461.79 → 1459.36 kB. Checked:
typecheck, lint, 4,307 unit tests in the folders touched, the lanes' own spec files, one look in the browser. Not run:
the full suites, the census, the build-backed suites. Open: two storage collectors that were deleted had never been
wired, so memory exemplars and spatial masks are never pruned; the PSD capability report ships 1.39 kB that only a
contract test reads.

**MAGIC1 — the photo answers (2026-11-13, [spec](.codex/magic1-20261113-the-photo-answers.md)).** Owner direction: make the
AI side feel magical, on desktop. Landed: the photo is admitted in the background and the Keep check runs under
120 ms; a starting point drafts on one click and auditions on hover; a bar over the photo carries strength (− / slider
/ +), **Hold to See Before**, **Discard** and **Keep**, then "Kept." with **Undo**; Ask writes a reply line and offers
**A bit more / A bit less / Undo that**; relative follow-ups resolve; on-device requests use the editor's native ranges
and black and white ([ADR 0099](docs/adr/0099-on-device-ask-uses-native-ranges.md)); Ask works with a selection and can
keep a draft to the selected area; on-device whole-photo requests are admitted on layered documents as one adjustment
layer above the stack ([ADR 0100](docs/adr/0100-on-device-ask-layered-backdrop.md), decided by the planning session,
not individually reviewed by the owner). Engine: one send card, regions shown on the photo during the wait, Kept + Undo,
low reasoning effort for routine planning and review (recolour 43.5 s → 28.6 s; background change did not improve),
local pre-warm of later photos after a kept sharing choice. Open: the unmet-work card and refusal sentence stay beside
the reply line (CP1 §13.4, R27, R70/R102 pin them); region batching needs a protocol change; warming before the first
send is forbidden by ADR 0097. Lanes proved their own surfaces; the full suites, census and bundle budget on the
combined tree are the checkpoint that follows this entry.

**MAGIC2 — asking, wherever you are (2026-11-13, [spec](.codex/magic2-20261113-ask-everywhere.md)).** Landed: the Next
strip reads the newest change, previews on hover, offers **Ask…**, and suggests what follows; instant operations and
multi-effect looks get a **Less / More / Undo** pill (not for Inspector-origin additions); menu items that add an
effect audition on hover and apply exactly what was shown; Search Commands serves on-device requests and gained
aliases; File > Make Marketplace-Ready Images starts from the open photo, offers an on-device cutout (portrait model:
other subjects may return an empty mask) and **Open Result**; from 1440 px Ask sits beside the panel dock. Also the
same day, as bounded fixes: offline no longer requests on-demand chunks it cannot have; Ask's load failure offers
**Try Again** (an in-place retry cannot recover once the browser's own script request has failed — pinned in the
shipped spec); Pro Layers shows whole rows; expired Ask exemplars and orphaned region masks are reclaimed. Open: menu
preview first-hover cost is shader linking inside the engine (no asynchronous program preparation exists); other lazy
surfaces in `AppShell.tsx` still cache a failed load.

**RETIRE1 — one AI surface (2026-11-13, [spec](.codex/retire1-20261113-one-ai-surface.md), [ADR 0101](docs/adr/0101-ask-only-ai-surface.md)).**
Owner decision: "ask is the only AI surface going foward". The legacy Agent Run and Autopilot surface is removed with
its tests: 238 source modules, 213 unit-test files and 30 browser specs (about 181,000 lines); shared modules that Ask
or the engine import stay under their old names, including the `editor.window.agent-run` command, which opens Ask. No
stored record is deleted or migrated. Ask's **More Options** no longer offers the older model-backed workspace. The
on-demand Agent family fell from 758 kB to 334 kB gzip; budgets are unchanged and due a recorded reprice. The offline
pipelines under `scripts/` were audited and kept: every one had feature work through 2026-11-06. The pre-retirement
commit is tagged `before-retire1` locally.

**MAGIC3 — Ask drafts far more on the device (2026-11-14).** Twenty Codex lanes in four waves. On the device Ask now
drafts everyday words and complaint forms, eight more moods, vignette, grain, sepia, glow, invert and
shadows/highlights (ADR 0102), a photo-aware Enhance from the photo's own statistics (ADR 0103), combined requests, and
subject/background requests such as "blur the background" through the shared on-device cutout (ADR 0104); a model is
still held to the seven CP2 operations. Requests Ask cannot draft offer the editor's tool (crop presets, rotate, flip,
export), from the alias table Search Commands uses. Ask's first screen leads with Enhance and chips for fixes, moods and
finishing touches; Enter sends; the draft bar no longer covers the photo; Ask and the dock share the row from 1280 px;
Discard drops the whole unkept draft. Also: a native Shadows-Highlights effect (GEGL), crop preset commands, retryable
lazy surfaces with a checkpoint-confirmed reload, a plain-background cutout for marketplace images, idle and menu-open
shader preparation, and the Agent-family bundle budget repriced to 375 kB. Full gate GREEN on the merged tree: unit
corpus 24,299 tests, default browser 237, Ask and engine 61, census, bundle (entry 279.5, boot 651.7, install-precache
1458.3 of 1466, Agent 348.4 of 375, non-Agent 537.5 of 543 kB gzip). Open: background blur has only synthetic-image
evidence (no portrait fixture in the repo); follow-up "more"/"less" replies drop the Background/Subject name; the two
tight budgets need either a recorded raise or real eviction (a lane found no dead code worth 40 kB); finishing and
regional drafts are qualified to 3 MP on opaque sources.

**MAGIC4 — the engine answers on the photo, and a faster gate (2026-11-14).** Ask: colours by name and split toning
(`color-range`, `split-tone`; ADR 0102 amendment), refined subject masks with Subject/Background kept in follow-up
replies, a compact transcript, Enter to send with the send button in the composer row, Enhance hover and area chip, one
message with one Connect action when a request needs the engine. Engine: a finished result shows in full with
hold-to-see Before and optional Compare; the panel is one line while working and one sentence when done, the rest under
Details; Keep and Discard return to Ask. Verified live with a paid request on a procedural portrait. Budgets: install
precache 1510 kB and non-Agent on-demand 560 kB, recorded. Gate (FASTGATE2): every failure is reported in one run
(`--fail-fast` restores the old behaviour); the scoped gate runs change-related unit tests plus 21 named guards and falls
back to the whole corpus on infrastructure changes; `npm run pins` refreshes the mechanical pins and the gate checks them
first; the released-source assertion runs in `gate:full` only; Ask journeys overlap the census (about 96 s saved). A
gate after an infrastructure change still takes about 18 minutes; a gate for an ordinary change has not been timed yet.
Open: background blur has no real-portrait evidence; the engine's one-sentence description still says "candidate".

**MAGIC9 — limits, waits and dialogs met on real photographs (2026-11-15 to 2026-11-16).** Thirty-five lanes landed on
local main: Ask follow-ups, more everyday phrasings and white-background protection; fast wand, export, sampling and
subject cutouts; opening large photos and a second photo without the memory refusal; tiled Image Size, Flip and Rotate
on 24–50 MP documents; recovery that keeps up with layered work; exact Undo across raster tools; Curves, layer mask and
Free Transform controls; quieter dialogs and notifications; a Layers panel that shows rows; start-up weight cut to
670 kB boot against a 680 kB limit. Decisions are in ADR 0143. Checked on the merged tree: typecheck, lint, docs,
comments, pins, production build, bundle and chunk load. Not yet run on the merged tree: the landing gate and the
browser suites. `gate-green` not moved; nothing pushed. Open: flip and rotate take about 26 s at 24 MP; a 50 MP 2×
enlargement is refused; the brush-speed lane is still being reconciled with the Undo rule; no paid engine check.

**MAGIC8 — load-order guard, per-photo starting tiles, non-blocking engine Keep, mood roll-off and fast cutouts
(2026-11-15).** The gate's bundle step loads every built chunk and fails on a load-order crash; Ask shows three starting
tiles chosen for the photo, with colour-removing looks limited to one (ADR 0126); engine Keep on a large photo no longer
blocks the main thread (0127; lane-measured 0.7–0.85 s at 24 MP, longest task about 40 ms); Cinematic, Moody and Noir roll
off instead of clipping and the photo audit counts visible tonal loss (0128); subject cutouts are cached per document
version and refined on the GPU (0129; background draft about 0.55 s cold at 24 MP). One gate on the combined tree, run
while the next lanes were starting: static checks, 2,052 unit files, Ask/engine browser suite and census green; default
browser suite red on twelve cases of one stale test that clicked a tile no longer always shown (now types the request, 12
of 12 pass); bundle red by 1.3 kB on the 375 kB Ask limit, which is being raised to 450 kB. `gate-green` not moved.
Process changes the same day: lanes run typecheck and their own tests only, the next batch never waits for the gate, and
lanes write no ADR, changelog or pins. Open: Cinematic and Moody read weak on high-range photos; local Keep above 24 MP
takes 1.0–1.35 s; enclosed background is not treated as background; no real paid engine request has exercised any of this.

**MAGIC7 — photo-first start, comparing tiles, a clear engine result, large photos and fast drafts (2026-11-15).** The
Project Hub starts with a photo and two local samples (ADR 0120); Ask's starting points show the change as a split tile
with a hover preview on the photo (0121); the engine result row is 42 px with one steering box and a masked partial
preview (0122); whole-photo engine requests scale the outbound copy and composite back at full size, removing the 4.2 MP
refusal (0123); on-device drafts render at screen size with a GPU identity check for Keep (0124; lane-measured first
draft about 80 ms and Keep 180–270 ms at 12–48 MP); on-device Ask answers "already bright enough" instead of staging an
unchanged draft and no longer tints white product backgrounds (0125; nearly-identical drafts 10 of 637 to 1 of 1,312,
unrequested casts 94 to 3). One gate on the combined tree: default and Ask/engine browser suites green and 25,048 unit
tests green; red on the copy contract (cache keys spelled `WxH`), the bundle (the GPU proof chunk now sits behind Ask's
first-use boundary) and the census (the hub's last link scrolls at 1280 × 560, accepted); each fixed and its step re-run
green, the whole gate not re-run. Open: no real paid engine request has exercised any of this; engine Keep blocks the
main thread 0.5–1.2 s on large photos; background blur takes 2.2 s at 24 MP (subject cutout on the CPU); added clipping
is still 19 % of drafts; the Agent on-demand bundle is at 374.7 of 375 kB; quick-fix tiles look alike; one narrow-viewport
engine spec failed once; no guard against module-level constants read across chunks; light theme not started.

**MAGIC6 — Graphite theme, Ask on the stage, a real-photo library and six engine features (2026-11-15).** The chrome
is neutral Graphite with a coral signature reserved for Ask (ADR 0112); Ask gives the photo the stage (ADR 0111) and its
suggestions carry live thumbnails; the Pro dock keeps layer room (ADR 0110). A git-ignored library of 279 real
photographs (`tests/fixtures/photos/`) and `npm run photos:judge` (ADR 0113) audit Ask's drafts; a first round of
planner fixes cut added clipping from 612 to 351 on the 1,674 requests both runs completed. A kept Ask look applies to
a set of open photos (ADR 0114). The image engine gained pairing and send estimates (0115), follow-ups that continue
(0116), three candidates (0117), wait and reveal on the photo (0118) and area edits that preserve the rest (0119). One
gate on the combined tree: 2,037 unit files, default and Ask/engine browser suites and bundle green; census red on one
truncated composer hint, shortened and re-run green. Open: the engine refuses whole-photo requests above 4.2 MP; no real
paid engine request has exercised the new features; the engine result bar covers the photo; drafts take 2.6 s at 12–24
MP and 6.3 s above; 351 drafts still add clipping; set apply stops at the 1 GiB session limit; light theme not started.

**MAGIC5 — large photos, engine Keep on arrival and the command-line catalogue path (2026-11-14).** Ask drafts preview
at screen size and Keep applies at full size, lifting the 3 MP limit (ADR 0106; drafts measured at 12, 24 and 48 MP); an
engine result can be kept when it arrives (ADR 0107); parameterised commands report exact outcomes; `catalogue:prepare`,
`catalogue:tone` (`correctPhotoTone`, ADR 0108) and the cutout stage run a product catalogue unattended behind one
conductor (ADR 0109); `automation:agent-preflight` and `automation-agent-kit/AGENT_RULES.md` let Codex or the
Antigravity CLI drive the batch path; AGENTS.md rewritten to 14 kB. Eight lanes were merged before one gate and it came
back red in every group; an integration lane repaired it: Keep with saved project context (a commit tail had become
asynchronous), Ask code loading at cold start, radial symmetry controls evicted into More, the Pro layer list collapsing
at 1280×720, and the conductor rejecting held cutouts. Gate GREEN on the repaired tree: 24,793 unit tests, default
browser 259, Ask and engine 73, census, bundle (entry 280.5, boot 655.5, install-precache 1467.0 of 1510, Agent 358.9 of
375, non-Agent 539.0 of 560 kB gzip). Open: no real photographs in the repo, so every look is judged on procedural
images; the Pro Layers panel shows one row at 1280×720 while a blend-mode note is open; 48 MP recovery is unqualified;
Keep on arrival is checked only against the fake worker; gate after two or three lanes that share a contract, not eight.

**Scoped landing gate before browser suite retirement (2026-11-13).** At this checkpoint, the gate selected
static checks, editor unit tests, the default browser suite, the Ask and engine journeys, the census and the
bundle budget. It added engine-worker and offline-pipeline tests when their source paths changed. An unknown base
or changed test infrastructure ran everything. The full gate on the merged tree took about 17.5 minutes on a quiet
machine. Verify took 78 s, the unit corpus took 512 s (23,546 tests), the default browser suite took 241 s (225),
Ask and engine took 113 s (52), the census took 103 s and the bundle check took 1 s.
The [current working agreement](#working-agreement-current) describes the checks after retirement.

**Retail shelf tickets (2026-11-06).** The [retail ticket workflow](docs/RETAIL_TICKETS.md)
produces US Letter sheets with 15 cut cards per page. It preserves each product,
price and internal SKU literally and encodes the SKU as ordinary Code 128.
A 69-row price list yielded 60 tickets and nine explicit holds. A separate
16-ticket list exercised a partly filled last page. An independent digital
reader decoded all 76 tickets at both 300 and 600 dpi after rasterizing the
published PDFs. Physical printer, scanner and point-of-sale testing remains open.

The [replacement ticket workflow](docs/RETAIL_REPRINTS.md) compared 60 previously
approved cards with a revised 61-card assortment. Four cards fit on one sheet,
compared with five sheets for the full revised assortment. Two old cards went on
the separate withdrawal list. A conflicting SKU required manual review. A pure
reorder produced zero cards or withdrawals. An internal SKU rename also produced
zero cards or withdrawals and explicitly requested a manager’s review.

**Protected photo crops.** The local crop workflow uses marked areas, an optional focal point and an explicit margin to produce requested image sizes. Native-coordinate corrections apply together. Each finished crop receives a separate visual decision. [Operator guide](docs/PHOTO_CROPS.md).

**Reviewing a revised campaign.** The offline comparison shows new or changed images, price changes, holds and buyer-sheet moves before the operator approves the new edition. [Campaign Review Changes](docs/CAMPAIGN_REVIEW_CHANGES.md).

**Campaign editions and client revisions (2026-11-06).** The [campaign edition workflow](docs/CAMPAIGN_EDITIONS.md)
produced 180 square, story and banner graphics and a ten-page buyer line sheet from
60 eligible promotions in a 64-row catalog. A revision produced 183 graphics and
eleven pages from 61 eligible rows. Each edition took about 178 seconds of local
command time before operator review time. Independently checked images matched the
approved photos and their reviewed output bytes across both deliveries. The
[revision delivery](docs/CAMPAIGN_CHANGES.md) included 13 artifacts and listed three
withdrawals. It omitted 171 identical images and reduced a 59.22 MB ZIP to 4.88 MB.
In the isolated 180-image render, verified photo reuse reduced wall time from
77.0 to 42.7 seconds with identical PNG bytes.

The [store packet workflow](docs/CAMPAIGN_LOCATIONS.md) routed 180 approved PNG assignments
to six sample outlets in about 37 seconds across prepare, review, publish and verify,
excluding operator time. The six ZIPs contained 165 distinct images across stores.
Nine held channel assignments stayed in the private review. A second routing exercise
kept ready graphics available for offers with a held story. An independent check
compared every delivered PNG, price and proof link across both exercises.

**Studio batch production (2026-11-06).** [Studio Assets](docs/STUDIO_ASSETS.md)
trimmed and padded 15 transparent originals while preserving faint alpha and hidden
RGB inside retained crops. A second job applied supplied artwork to 24 photos.
With the [regional visibility option](docs/STUDIO_MARK_VISIBILITY.md), the operator
supplied both logo variants and identified the symbol and lettering once. The
engine kept the dark mark on 23 photos and chose the light mark on the dark
product. On that photo, the lower regional contrast score rose from 1.68 to
10.99 at the same size, position and opacity. All 24 saved images matched an
independent pixel calculation. In separate controls a disappearing wordmark
changed the choice, and weak or effectively tied options were held for review. The
[client selects workflow](docs/CLIENT_SELECTS.md) let a reviewer return six
approvals, six revisions, six rejections and six undecided photos from a 24-photo
offline proof. The collector copied the six approved originals byte-for-byte and
preserved the notes. Its standalone share file is 12.49 MB, down from 21.85 MB
of shareable files with the same lossless photo previews.

The optional [retouch proof](docs/CLIENT_RETOUCH.md) returned eight photos for
revision from a 24-photo trial. The client marked 12 specific regions and wrote
eight whole-photo notes. The private worklist ties each instruction to its source
photo and maps the marked regions to original pixels. The collector also returned
the six approved originals byte-for-byte. The trial used offline Chromium on
desktop and at a phone viewport with touch emulation.

**Local camera intake (2026-11-06).** The [camera workflow](docs/CAMERA_INTAKE.md)
normalizes supported JPEGs and offers selective native-resolution appearance
review. Of 132 catalog and studio sources, 54 passed, including two previously
held originals. Seven of nine additional photographs also passed. Across these
61 candidates an independent Pillow and LittleCMS reference matched 60 exactly
and one within a single RGB level. Simulated QA decisions exercised the full
corpus. Separate local operator review published the nine newly eligible photos.
On the 11-candidate review the initial page requested zero full-size PNGs, down
from 22 files totaling 53.95 MB. Opening a photo fetched its two native views.

**Bulk product catalogs (2026-11-06).** The [catalog workflow](docs/CATALOG_CARDS.md)
places an approved SKU photo into each promotion’s audited master. Operators see a
contact sheet of all eligible cards and the reasons for any holds before approval.
The 35-promotion qualification produced 28 cards using 24 licensed photos, two
image controls and two repeat-SKU offers. All seven planned exceptions were held.
Verified size intake and export delivered all 56 square and mobile variants. The
five commands took 88.0 seconds from existing audited text masters, excluding
operator review and independent QA. The scope is one full-frame photo on an opaque
white rectangle and exact SKU binding to operator-approved originals.

**Bulk campaign production (2026-11-06).** The [local operator workflow](docs/BULK_GRAPHICS.md)
turns approved designs and CSV rows into named deliveries. The combined run produced 92
retail cards from 100 rows, withheld the eight planned exceptions and exported all 276
size variants. Independent OCR read all 552 prices and offer codes exactly at delivery
resolution. The five local commands took 80.2 seconds in total on the qualification
Mac, excluding operator review and independent QA. A separate 24-photo run delivered all
72 requested sizes. Current scope is single-line supported Latin text on a checked backing
with a pinned static font, and full-frame, opaque white PNG size packs. Browser/Ask
dispatch, subject-aware cropping and transparent delivery canvases remain open.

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

**Current closeout status (2026-10-04):** UX255–UX269 is qualified together at
`ff13e0f54730652f8ac01c52f06336196aa401ef`. The [final receipt](.codex/ux269-closeout.md#passing-frozen-tree-receipt-2026-10-04)
records the green shared gate, 20,552 passing unit tests, 539 passing browser cases,
five-context UI census, both artifact privacy inspections and approved bundle limits.
All accepted packages are integrated and all writers have returned ownership. The
improvement automation is deleted; no new workflow packages are admitted. The owner
authorizes main publication after this documentation-only receipt. Exact remote SHA
verification follows the push and is separate from executable qualification.
Earlier deferral and local-only statements below are dated implementation checkpoints,
superseded by this shared receipt. OS VoiceOver/IME, physical devices, paid live providers,
hosted backend execution and deployment remain unclaimed.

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
milestone's receipts. Delivery evidence and qualification limits are recorded in the rounds below.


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

# Recent rounds (since 2026-10-03, oldest first)
## UX255 — Workflow refinement after qualification (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX255](.codex/ux255-workflow-refinement.md) combines eight local workflow packages above
qualified published `94eb32eaf2e58707d911c5d3901d878ed872cf7e`: keyboard document finding,
owned layer dragging, continuous Curves edits, retained New Project outcomes, per-file export
recovery, exact Clear History review, isolated optional job notifications and renewed Ask context.
Sol/Astra discovery, isolated implementation and independent source review used explicitly default
processing. All eight writers returned ownership; serial integration ends at `e7fc8ea2c` before
consolidated documentation. Independent combined source review of frozen `e592ccbca` found one
remaining P2: Zen hid the document-finder loading-error notice. Root confirmed the hidden ancestor
and portaled that notice outside it; the review reported no other source blockers. Manuals, native
boundaries, source costs, package commits and existing-reader migrations are recorded together in
the spec. Implementation is local and source-reviewed; this is not runtime qualification.

Testing, checks, builds, browsers, new test material and publication remain owner-deferred. Native
focus/IME/speech, failure/reentry/persistence/resource behavior, typing/contracts and emitted sizes
are unrun; approved budgets are unchanged. Main remains the qualified baseline, and the continuing
loop must preserve this local work rather than repeat it or assume it is ready to publish.

## UX256 — Workflow depth across the editor (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX256](.codex/ux256-workflow-depth.md) builds on local `4b8d7b5d9`, preserving all UX255
packages. Eight normal/default Sol/Astra lanes implemented Navigator view memory, exact mask
finishing review, selected-effect enablement, recoverable project renaming, layered-export
revision, named History discovery, retained Resume outcomes and exact live Series review from
Ask Activity. Independent package source review produced corrections for asynchronous focus,
draft intent, IME, concurrent acknowledgement, hidden subscriptions and filtered navigation.
All writers returned ownership; serial product integration ends at `f853f29cc`. Independent combined
review of frozen `65ce7234a` found two focus issues; root corrected Search Commands mask-cancel
fallback and the pending stored-name recovery control in `8aa3e9451`. A bounded independent source
readback reported both resolved. Manuals, capture/resource costs and existing-reader migrations
are consolidated in the spec. Tests, checks, builds, browsers, test material, native acceptance
and publication remain deferred; qualified main stays at `94eb32eaf`. Preserve both UX255 and UX256
in the next authorized acceptance scope; neither local batch is runtime-qualified.

## UX257 — Broader editor workflows (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX257](.codex/ux257-editor-workflows.md) starts from local `437c32bbd`, preserving UX255/256.
Eight normal/default Sol/Astra lanes implemented retained Open Recent recovery, exact layer-match
selection, selected-word text formatting, compound Library filters, ordinary Save details,
captured-color comparison, reviewed plan tailoring and explicit Ask comparison properties.
All writers returned ownership. Independent source review produced corrections for native text
replay/reentry and grapheme admission, save focus/unlink disclosure, destructive-scope guidance,
step labels and chooser dismissal. Text corrections received bounded independent source readback.
The combined reviews of frozen `be2eca46c` found missing native opened-file ancestry and two stale
manual review promises. Sol corrected the native publication/replay and active-layer wrappers;
root corrected the manual. Bounded Astra readback reported both resolved, with no remaining source
blockers. Final product integration is `799e09806`; all writers and reviewers returned ownership.
First-use routing preserves approved budgets, with actual costs unmeasured. All executable
qualification, test material and publication remain owner-deferred; qualified main remains
`94eb32eaf`. Preserve UX255–UX257 for one authorized combined closeout before landing.

## UX258 — Everyday workflow continuity (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX258](.codex/ux258-workflow-continuity.md) begins at local `6230c16ab`, preserving UX255–257.
Eight normal/default Sol/Astra discovery lanes produced seven isolated implementation packages;
Library selection inspection and export share one writer because their coordinator overlaps.
All eight workflows are committed locally: tab recovery, exact named duplication, owned effect drag,
selected Library inspection and stoppable export, ordinary History outcomes, foreground checkpoint
recovery and Ask demonstration recheck. Package reviews produced bounded corrections for stale
ownership, Stop/departure, focus, activation semantics, warning identity and factual copy.
All writers returned ownership. Independent Astra/Sol combined source review of frozen `9698dc99a`
reported no remaining findings in its correctness and UX/documentation scopes, including readback
of all six duplication corrections. The spec records exact local commits, costs and reader debts.
All tests, checks, builds, browsers, test material, formal measurements and publication remain
owner-deferred. Qualified main stays `94eb32eaf`; this batch is not runtime-qualified. Preserve
UX255–UX258 for one authorized combined closeout. The normal/default Sol/Astra loop remains active.

## UX259 — Broader editing and recovery workflows (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX259](.codex/ux259-broader-workflows.md) starts from local `e056edc28`, preserving UX255–258.
Eight normal/default Sol/Astra discovery lanes produced seven isolated workflow packages and one
routing package. The eight workflows are continuous selection refinement, chosen vector appearance,
shortlist project creation, retained Save Version outcomes, selective recovery deletion, retained
proposal feedback, continuous Series comparison/selection and panel navigation that preserves layout.
All writers returned ownership; serial product integration ends at `8e796798e`. Independent source
reviews and bounded readbacks addressed preview admission, numeric focus/announcements, IME feedback,
loading copy, long names, dock remount exclusion, confirmation focus and notification-safe lease cleanup.
Independent Astra correctness/integration/routing and Sol UX/documentation source reviews of frozen
`1a59210cb` reported no remaining blockers in their assigned scopes, including actual first-use
consumers and shared MenuBar/Canvas integration. Package commits, costs, deviations and existing
reader debts are recorded in the spec. First-use routing keeps approved byte budgets unchanged.
All tests, checks, builds, browsers, scanners, test material, formal measurements and publication remain
owner-deferred. Qualified main stays `94eb32eaf`; this batch is not runtime-qualified. Preserve
UX255–UX259 for the next authorized combined closeout. The normal/default Sol/Astra loop remains active.

## UX260 — Workflow reach across the editor (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX260](.codex/ux260-workflow-reach.md) begins at local `ec6d955df`, preserving UX255–259.
Eight normal/default Sol/Astra lanes implemented centered viewport zoom, reviewed mask reuse,
a detached Gradient Map ramp editor, Cloud source recovery, encoded export comparison, exact
History treatment review, captured batch-result filtering and recoverable Ask boundary replacement.
All writers returned ownership; serial product integration ends at `c0a733e79`. Independent source
reviews and bounded readbacks addressed initial modal focus, native publication/Undo, actual export
format, comparison geometry, delayed-control focus and numeric-boundary restoration. Root
finished the combined source, optional routing and consolidated records at frozen `95617d150`.
Independent Astra integration/routing and Sol UX/manual source reviews found no remaining blockers
in their assigned scopes; all reviewers returned ownership. Approved byte budgets remain unchanged.
Tests, checks, builds, browser work, test material, formal
measurements and publication remain deferred. Qualified main stays `94eb32eaf`; these packages
are not runtime-qualified. Preserve UX255–UX260 for one authorized combined closeout. The
normal/default Sol/Astra improvement loop remains active.


## UX261 — Editing flow across the app (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX261](.codex/ux261-editing-flow.md) starts from local `55edc0abb`, preserving UX255–UX260.
Eight normal/default Sol/Astra discovery lanes identified precise guide editing, clipping relationship
review, Blend If range drafts, selected local snapshot opening, export width sets, truthful recovery
inventory, recorded batch history and return to accepted Ask areas. All eight isolated writers have
returned complete packages, now independently source-reviewed and serially integrated. Guide loading,
Jobs geometry/focus and Ask page-departure/refusal corrections received independent readback. Root
registered six optional non-Agent families and one reviewed-area body within the existing Agent root,
with unchanged approved caps. Shared frozen review at `9f1e1fc3b` cleared native/resource/routing
integration and found two remaining loading-exit focus paths. Their isolated corrections received
independent Sol readback and were integrated as `dce936887` and `018571ed7`; no source blockers remain.
Final product snapshot is `018571ed71301f49db062c6f7954c445499e73b2`. Manuals, ADR accounting and
package receipts accompany this locally complete batch; source review provides no runtime qualification.
All tests, checks, builds, browsers, scanners, new test material, measurements and publication remain
owner-deferred. Qualified main stays `94eb32eaf`; this work is local and not runtime-qualified.

## UX262 — Everyday workflow continuity (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX262](.codex/ux262-everyday-workflows.md) starts at clean local `83721a10a`.
Eight independent normal/default Sol/Astra discoveries have returned, with isolated writers now
having completed tool-rail exploration, exact layer-opacity gestures, numeric color intent,
rating/flag continuity, export-preset recovery, repeated saved-selection use, retained job
acknowledgement and cancellable first-request Ask preparation. All eight packages received
independent source review; bounded corrections cover modified keys/reveal, opacity recovery/Mixed
endpoints, foreign Reset/IME, combined job speech and selection request/outcome/native identity.
All writers returned ownership; serial product integration ends at `a9ced88f9`. Root records actual
costs, updates manuals and registers one optional selection family with unchanged approved caps.
Independent Astra integration/routing and Sol UX/documentation source review of frozen `02c9b24a0`
found no actionable findings in their assigned scopes. All reviewers returned the unchanged clean
checkout. Source costs, package commits, correction evidence and remaining readers are in the spec.
All tests, checks, builds, browsers, scanners, test material and qualification remain owner-deferred.
Published main remains `94eb32eaf`; no runtime or emitted-size claims apply to this round.
Preserve UX255–UX262 for the next authorized combined closeout. The normal/default Sol/Astra loop
remains active, with this eight-package batch complete locally and unqualified at runtime.

## UX263 — Workflow clarity and reach (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX263](.codex/ux263-workflow-reach.md) starts at clean local `279565c80`.
Eight normal/default Sol/Astra leaf discoveries admitted precise Crop entry, named grouping,
five-channel Levels review, saved-version comparison, per-file export size limits, stored-selection
management, ordered local request composition and staged Ask context. Independent isolated owners
preserve native operations and return frozen source for review; shared native/menu wiring belongs
to root. All eight packages are independently source-reviewed and serially integrated through
`cb4eee86b`. Composer numeric representation and silent admission refusal findings were corrected
and received independent readback. The exact Workspace goal bridge and saved-selection native/menu
mapping are integrated with their full source cost recorded. Root has completed four optional
non-Agent routes, Agent composer routing, manuals and architecture. Combined frozen source review
at `9e5d637629c03b320b21c9f99e012bc7cfd53e07` found no actionable issues in Astra's integration/routing
or Sol's UX/manual scopes; both returned the unchanged clean tree. All testing and new test material
remain owner-deferred; published main stays `94eb32eaf`. Costs, source limitations, reader obligations
and the combined source receipt live in the package spec. No runtime or emitted-size qualification
is claimed. Preserve UX255–UX263 for the next authorized combined closeout; this batch is complete
locally and the normal/default Sol/Astra loop remains active.

## UX264 — Everyday editing reach (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX264](.codex/ux264-everyday-reach.md) starts at clean local `ff421b4b`, preserving UX255–UX263.
Eight independent normal/default Sol/Astra discoveries admitted area zoom, batch layer naming,
color-range controls, linked Library-session continuation, selected export sizes, naming retained
History states, newer-safe-checkpoint scheduling and saved-context Ask drafts. Eight isolated
writers own complete bounded packages; root registers one optional naming family without raising
caps. All testing and new test material remain owner-deferred; qualified main stays `94eb32eaf`.
Source review provides no runtime qualification. Costs and material deviations are recorded before
serial integration in the spec. All eight packages are now integrated through `eb551cd02` after
independent package review and focused corrections for tree order, touch ownership, composition,
chooser dismissal, recovery wording and checkpoint wake-ups. Astra's focused checkpoint readback
found no remaining actionable issue. Root has recorded actual costs, updated manuals/architecture
and preserved reader debt. Combined source review at `1561ab4ad507432ba433baab6880bfbf23bfc59a`
found no actionable native/routing issue; Sol's one export-manual terminology finding was corrected
and read back. All writers/reviewers returned ownership, eight isolated writer trees are clean and
no owned process remains. Product source stayed frozen through the shared review. Runtime,
emitted/offline and all other qualification remain deferred; main stays clean at `94eb32eaf`.
This batch is complete locally after source review, with the normal/default Sol/Astra loop active.
Preserve UX255–UX264 and the recorded reader/acceptance debt for the next authorized closeout.

## UX265 — Workflow reach and control (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX265](.codex/ux265-workflow-control.md) starts at clean local `f65a809b` and preserves UX255–UX264.
Eight isolated normal/default Sol/Astra packages are integrated through `82a9f240c`: connected native
paint, complete layer criteria, retained effect colors, existing-project collections, export format
sets, stoppable recovery batches, exact checkpoint lifecycle and saved Ask questions. Independent
package review and focused corrections are complete. The corrections cover transformed stroke
endpoints, departure/Space ownership, stale Library cache recovery, transactional no-op checkpoint
saves, newer progress during explicit replacement and failed Context-read retention.

Current-record Cloud eligibility replaces an unsupported lifetime provenance premise. No Cloud
authority is added. Root records actual resource/lifecycle/capture costs and updates manuals,
accessibility scope and architecture before freezing the combined tree for independent source review.
Known deferred reader debt includes required Ungroup filter-key fixtures and changed recovery,
Export, Library hydration, checkpoint and Context contracts. Every test, check, build, browser run,
new test material and emitted/offline measurement remains owner-deferred. Qualified published main
stays `94eb32eaf`; no publication or runtime qualification is claimed. The improvement loop remains active.

Combined frozen source review at `4ed633ed14caccdb227d0f3d008ef181bcb7a622` is complete. Astra found
no actionable native/data/authority/routing issue; Sol found no actionable product issue and one
Layers empty-state manual overstatement, corrected against its actual source branch. Product source
remained frozen through review and the documentation correction. All isolated writers/reviewers
returned ownership, and their exact package commits are recorded in the spec. UX265 is complete
locally after source review; all UX255–UX265 qualification and known reader debt remain pending for
the owner's explicit closeout. Normal/default Sol/Astra improvement work continues on later heartbeats.

## UX266 — Workflow depth across the editor (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX266](.codex/ux266-workflow-depth.md) is complete locally after source review, from baseline `33b1f30b`:
precise vector anchor/handle edits, complete layer alignment, whole Channel Mixer recipes, retained
import results, layered-export report references, exact bulk recovery deletion, queued-job earliest
start and reviewed Ask draft replacement/recovery. Normal/default Sol and Astra leaf specialists
owned distinct discovery, implementation and review work. Root priced actual costs before serial
integration and completed native forwarding and all four optional-routing consumers.

Independent package review and focused fixes cover import eviction focus, Projects-visit wording,
Stop retirement in Ask, current-method lifetimes, cold-load vector gesture/focus departure and
uncertain native settlement guidance. Combined source review at `da1f66c7ea5913141cdf574a2f31f2a975b2060e`
cleared the native/state/data/authority/routing seams and identified one Ask discard-focus defect.
Root corrected it at `cdb20f209565366245c78ff041f58a01d937c26f`; independent focused Sol readback
found no blocking source issue. All writers and reviewers returned ownership.

Preserve UX255–UX266 and all pending reader acceptance. Every test, check, build, browser run,
new test and emitted/offline measurement stays owner-deferred. Qualified main stays `94eb32eaf`;
this round remains local and runtime-unqualified. Normal/default Sol/Astra work continues on later
heartbeats; the next authorized closeout must qualify the combined tree before publication.

## UX267 — Complete everyday workflows (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX267](.codex/ux267-complete-workflows.md) is complete locally after source review, from `7a561c80`:
positioned geometric selections, selected layer styles, curated image palettes, retained project
archive receipts, complete delivery presets, named crash-recovery selections, recoverable Agent Run
recipe handoff and saved Ask wording. Normal/default Sol/Astra leaf specialists own isolated
discovery, implementation and source review. Root prices actual lifetimes and completes shared
native, foreground and optional-routing forwards before serial integration.

Selective Library-version deletion remains held: existing transactions do not protect pending
cross-window restore intents. Archive receipts replace that proposal without widening reservations.
Source corrections cover speech naming, History classification, copy residency, Ask foreground/Stop,
Agent departure/Undo/focus and archive re-entry. Focused readbacks cleared those corrections.
Combined native and UX source reviews at `9adfbb068ea7dc770fb3dba412530571141e88eb` found no functional
integration blocker; root corrected four documentation findings without changing product source.
All eight packages are committed, serially integrated and ownership returned. UX255–UX267 readers
remain open; no test material was changed. All testing, builds,
browser execution and emitted/heap qualification remain owner-deferred. Main stays `94eb32eaf`;
new work remains local and runtime-unqualified. The improvement loop stays active.

## UX268 — Everyday workflow continuity (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX268](.codex/ux268-workflow-continuity.md) implementation and source review complete locally;
executable qualification remains deferred. Eight normal/default Sol/Astra lanes delivered:

- Settled Move/Transform coordinate drafts and complete selected-layer blend previews.
- Thirteen Inspector text metric drafts with normalized no-op and native stepping behavior.
- Cull saved-composite previews and explicit snapshot retry with focus continuity.
- Revised unfinished export quality/limits while retaining earlier delivery receipts.
- Coherent tiled recovery capture and exact-offer automatic cleanup.
- Retained Jobs cancellation outcomes and separate Ask A/B native viewing.

Independent native and UX reviews at `6118dce30` cleared integrated source. Subsequent text speech
corrections at `ddbb3a0f4` received focused Sol readback. Findings corrected composition lifetime,
nullable admission, normalized point-text no-ops, numeric stepping, Cull focus, selected-checkpoint
availability, bounded metadata and spoken-value synchronization. All writers returned ownership;
all eight isolated checkouts are clean. Source costs and open reader mismatches are recorded.
Preserve all UX255–UX268 qualification debt: tests, builds, browser runs, new test material and
emitted/heap measurement remain owner-deferred. Main stays `94eb32eaf`; nothing was published.
The improvement loop remains active on the local integration branch.

## UX269 — Workflow reach (2026-10-03)

**Status note (2026-10-04):** closed by the [shared UX255–UX269 qualification](.codex/ux269-closeout.md); the following account preserves its implementation checkpoint.

✅ [UX269](.codex/ux269-workflow-reach.md) starts clean at local `3753d712e`. Eight normal/default
Sol/Astra discovery reports support isolated implementation: reviewed tab cleanup, photographic
merge review, effect settings reuse, saved-source discovery, retained raster delivery reports,
named History return review, saved procedure tailoring and staged Ask demonstrations. Root records
admission, reserves optional routing and retains shared wiring/documentation ownership. Independent
source review and serial integration follow ownership return. Preserve all earlier qualification
debt. Tests, builds, browser runs, new test material and emitted measurements remain owner-deferred;
main stays `94eb32eaf` and new work remains local.


### UX255–UX269 Final Closeout (2026-10-04)

✅ The owner ended the improvement loop and authorized final testing, fixes, commits
and a main push. The shared gate passes at `ff13e0f54`: verify; 1,600 unit files with
20,552 passing tests and 32 existing skips; 212 editor browser cases; 282 Agent Run
browser cases; all five UI-census contexts; and bundle/shape/precache/WASM limits.
Standalone production adds 21 passing cases and Agentic adds 24. Both artifacts pass
privacy inspection and their approved budgets. The [receipt](.codex/ux269-closeout.md)
records fixes, prior failures, source review, final measurements and distinct manual limits.
All fifteen rounds are accepted together. The automation is deleted; no loop resumes.
Main publication uses the qualified tree plus documentation-only receipt changes and
requires exact remote equality after push.

The closed UX43–UX254 chronology remains in
[archive 23](docs/plan/23-agent-engine-ux-september-30-october-03.md), with its original
evidence and limits. Unscheduled proposals and selective Library-version deletion
remain outside this accepted closeout.


## Steerable image assignments (2026-10-25)

✅ The owner requested clearer autonomy, steering and visibility with polished UI/UX.
Fable 5.1 planned the [milestone](.codex/gia-steerable-assignment.md); source and UX review
added intent-bound reviews, terminal-safe hold settlement and a complete Ask takeover.
Implementation uses one contract lane followed by nine isolated runtime, UI, host and proof
lanes. The original task deadline, worker grant, sharing and spend remain fixed. Implementation
and qualification are complete: the final 17m42s combined gate at `a991540e6`, 503 browser
cases across separate suites, both privacy checks, OCI mock and development boot pass.
Application source is unchanged from `de1498e5e`. The
[checkpoint](.codex/gia-steerable-assignment.md#implementation-and-qualification-checkpoint--2026-10-25)
records the approved agentic bundle decision and passing artifact check: 782.32 kB under
the 785 kB cap. The round is qualified for local landing. The live canary remains deferred,
and no remote publication is included.


## Requirement continuation and refined task workspace (2026-10-25)

✅ This round adds opt-in **All requirements** continuation inside the same bounded task,
retains an accepted working result, skips redundant review of unchanged/rejected identical
pixels, and keeps local attempt feedback behind visual-evidence sharing. Current requirement
claims belong to one candidate. The refined workspace leads with the goal and image, uses a
shared Swipe frame, and keeps steering controls accessible across desktop, phone and short windows.

Fable 5.1 supplied the read-only plan; Codex implemented it in isolated lanes and incorporated
independent runtime, privacy and UX review. The [qualification record](.codex/gia-requirement-continuation.md#qualified-requirement-continuation-milestone--2026-10-25)
records the GREEN 17m25s frozen gate at `0bae4149d`: 20,787 passing unit tests, 506 browser
cases across separate suites, five viewport census contexts, both artifact privacy inspections,
real OCI mock fixtures/compound task, targeted mutations, and development boot. The final
agentic bundle is 784,674 bytes under the unchanged 785,000-byte cap. Native Keep remains
explicit. The round is qualified for local landing; the live canary remains deferred and no
remote publication is included.


### Repair continuity and focused review (2026-10-26)

✅ First of two additional owner-requested rounds is qualified on source `384ccc14d`.
[Implementation and evidence](.codex/gia-repair-continuity.md) records bounded repair
continuity, truthful working-image/code identity, private result handling, stale-review
recovery, compact progress and stable candidate labels. Node 24 full gate passed in 17m24s:
20,806 unit passes, 212 editor and 282 Agent Run browser cases; 13 separate built-agentic
cases, seven killed mutations, both privacy checks, real OCI mock and development boot.
Agentic Agent bytes 784,989 remain below the unchanged 785,000 cap. Native Keep stays
explicit; live canary remains deferred. The second requested round starts from this
qualified local baseline; no remote publication is included.


### Adaptive feedback and clear decisions (2026-10-26)

✅ Second of the two additional rounds is qualified on source `bda0aa456`.
[Implementation and evidence](.codex/gia-adaptive-guidance.md) records historical attempt
semantics, bounded verdict/attempted-requirement feedback and a focused question surface.
A stable direction/Answer form preserves drafts, caret and IME; queued focus checks the
current task, intent and question. Fable planned; isolated lanes implemented and reviewed.
Node 24 full gate passed in 17m21s: 1,625 unit files, 20,816 tests, 32 existing skips;
212 editor and 282 Agent Run browser cases, plus five UI census layouts. Dedicated built
agentic 14/14, nine killed mutants, both privacy checks, dev boot and real OCI mock passed.
Agentic Agent bytes 784,987 stay below the unchanged 785,000 cap. Native Keep and the
existing authority boundaries remain intact. Both requested rounds are ready locally;
the live canary remains deferred and no remote publication is included.


### Fluid image workspace (2026-10-26)

✅ Qualified on `d1db997bb`; [implementation and evidence](.codex/gia-fluid-workspace.md)
record photo-led intake, persistent source imagery, aligned comparison controls, visible
phone phase and a stable direction/decision footer. Terminal tasks stop their request/clock
strip; explicit Keep, Stop, sharing, cost and native history remain intact. The full Node 24
gate is GREEN in 17m31s: 20,824 tests (32 existing skips), 212 editor and 282 Agent Run browser
cases, plus five UI census contexts. Dedicated Agentic 15/15, six killed mutants, both privacy
checks and development boot pass. Agentic Agent bytes are exactly 785,000 at the unchanged cap.
The retained packet binds source, corrected first failures and desktop/phone/short visual proof.
The ongoing hourly Fable-plan/Codex-implementation loop remains active; next UI refinements
must recover bundle space and receive their own qualification. No live canary or remote
publication is included. Local landing is recorded in the retained qualification receipt.


### Stage caption (2026-10-26)

✅ Qualified on `5e777da67`; [implementation and evidence](.codex/gia-stage-caption.md)
place Outcome below the image and review evidence before candidate selection, reduce duplicate
framing and give the cost field a short accessible name with its full description. The frozen
Node 24 gate is GREEN in 17m50s: 20,828 unit passes (32 existing skips), 212 editor and 282
Agent Run browser cases, five census contexts. Dedicated Agentic 16/16, five killed mutations,
both privacy checks, 12 intake/sharing/cost captures and development boot pass. Agentic Agent
bytes are 784,970 under the unchanged 785,000 cap; native Keep/Stop/history and all worker/
sharing limits remain intact. First test failures and their corrections are retained. Local
landing is recorded separately in the retained receipt; no live canary or remote publication.
The loop remains active, with repeated review-summary prose as one optional next refinement.


### Direction clarity (2026-10-26)

✅ Qualified on `9d721e6d0`; [implementation and evidence](.codex/gia-direction-clarity.md)
give immediate directions truthful feedback, label active queued replacements, and keep the
selected review verdict and summary together below comparison. Review basis retains native
checks and inspection; historical and pending verdicts remain explicit. The frozen Node 24
gate is GREEN in 17m59s: 20,837 unit passes (32 existing skips), 212 editor and 282 Agent Run
browser cases, and five census contexts. Dedicated Agentic 16/16, five killed mutations,
independent source/UX review, both privacy checks and development boot pass. The frozen
Agentic artifact is exactly 785,000 bytes at the unchanged cap; the final documentation
identity receives a separate fresh measurement before local landing. Fable supplied design-only
planning; local specialists grounded it in source. No live canary or remote publication.

The loop remains active. A future bounded runtime round should reproduce the existing
sharing-off/no-change transition that retains an older queued direction before an immediate
correction, then define explicit replacement semantics without widening authority or budgets.
Local landing and final artifact measurements are recorded in the retained qualification receipt.

### SAM 2.1 Local Selection — 2026-10-31

✅ Implemented and locally qualified the owner's choice of SAM 2.1 on this Mac. The bounded
[implementation spec](.codex/gia-sam21-selection.md) and ADR 0095 permit fixed native
MPS inference behind the paired broker, with reviewed ordinary selections and Undo.
Real browser requests returned four source-bound masks, and candidate choice,
acceptance, Undo/Redo, stale-source rejection, Cancel and backdrop pixel protection
passed. The full landing gate passed on `c23a373a8`: 20,865 unit tests, 212 editor
browser tests, 282 Agent Run browser tests, layout census and bundle checks.
The [local setup guide](docs/SAM_LOCAL_SETUP.md) covers the installed runtime.
Autonomous planner access is a separate follow-up; the offline LiteRT path remains
available. No provider calls, push or deployment were performed.

### Autonomous SAM Regions and Layered Editing — 2026-10-31

✅ Implemented and locally qualified under [GIA-G](.codex/gia-autonomous-regions.md)
and ADR 0096. Image tasks capture the current selection, request/refine/combine
source-bound SAM regions, constrain local or optional image-service edits, and keep
editable adjustments, cutouts, text behind a subject and isolated-object framing.
Both trained SAM 2.1 and SAM 3.1 run on MPS. Six real native/browser workflows passed
exact preview/publication and Undo/Redo checks, protected-selection preservation,
and real Stop/stale-source refusals at `06b65f1bd`.

After the owner resumed, the full Node 24.20 landing gate passed at `d0c97450f`:
20,963 unit tests (32 existing skips), 212 editor browser tests, 282 Agent Run tests,
five viewport census layouts and standalone bundle checks. The later test-only CSP
correction at `790a47333` passed all 40 built-agentic browser tests; both artifact
privacy policies and final agentic budgets passed. The Agent family is 796,169 of
797,000 bytes gzip. The qualified runtime is unchanged by the final documentation
commit. Detailed source/receipt bindings are in GIA-G's final qualification record.

Planner/critic default is Luna — latest; optional image editing remains Sunburst —
latest. Native workflow planning/criticism was scripted and made no provider calls;
live-provider judgment and image-service quality remain unmeasured. The synthetic
recolor mask has imperfect edges. Video and exemplar-only segmentation remain
excluded. No push or deployment occurred; owned test and SAM services are stopped.

### SAM-Aware Autonomous Repair — 2026-10-31

✅ Implemented and qualified [the GIA-G quality follow-up](.codex/gia-sam-quality.md):
bounded native repair and best-candidate retention, phase-aware plan grammar,
independent region measurements, invisible-text refusal, truthful resource cleanup,
exact experiment-mask guidance and inspection of retained SAM regions. Keep/Stop,
sharing, protection, history and application task limits remain binding.

Final frozen source `392ace4e9` passed the full Node 24 gate: 21,009 unit tests,
32 existing skips, 212 editor and 282 Agent Run browser tests, five layouts and
bundle checks (18m32s). The built-agentic suite passed 40 tests; both privacy
policies passed. Agentic Agent JavaScript measures 797,620 / 799,000 bytes gzip.
Three scripted-decision SAM/browser examples passed exact source preservation and
Keep/Undo/Redo. Real Luna calls proved mask execution and independent criticism;
the halo-free result remained unaccepted when the cheap test cap stopped further
planning. Estimated generation charges across 29 calls, including prior trials,
are $0.01449–$0.02367; all $0.50 of conservative reservations remain accounted for.
No further paid trial calls, push or deployment are part of this round. Owned
model/worker services and the test compute profile are stopped.


### General Image stage routing — 2026-10-31

✅ Implemented and qualified [disclosed stage routing](.codex/gia-model-routing.md): Luna —
latest for routine work and independent review, Terra — latest for checked repair
episodes, a separate editable $5 assignment model allowance, exact local receipts
and configurable independent-task concurrency (four by default). Repair calls
default to eight within the existing 24-call task ceiling. Intent changes and
Continue preserve spend; unavailable models and receipt failures never silently
substitute another model or renew authority. Source/selection protection, Stop,
Keep and history remain binding.

Frozen runtime `34c76fd7a` passed the full Node 24 gate in 18m02s: 21,076 unit
tests with 32 existing skips, 212 editor browser tests, 282 Agent Run browser
tests, five layout captures and bundle checks. All 40 built-agentic tests and
both privacy inspections passed. Independent source review found no remaining
P1/P2 issue; the bounded UX review found none in the new controls. Two fresh API
generations confirmed Luna and Terra route identities and valid receipts, with
an estimated conservative token cost of $0.00891. A recorded routine response
seeded the grant after a fixture restart; this is transport evidence, not a
fresh image-quality or live-concurrency result. Real-HTTP deterministic tests
separately prove four concurrent independent backend calls and task isolation.

The final Agentic Agent payload is 800,218 / 802,000 bytes gzip. The measured
first-use growth and finite fence decision are in the bundle history; startup,
install, other-artifact, privacy and WASM fences are unchanged. Qualification
receipts are retained under `.artifacts/retained/gia-model-routing-20261031/`.
No push or deployment occurred. Test services are stopped; existing older image
workers require update/restart and pairing for the strict v6 protocol.


### ✅ Model-Created Image Skills — 2026-10-31

Owner-authorized [implementation](.codex/gia-model-skills.md) adds tested, versioned
methods, explicit local project Save, fresh reviewed reuse and bounded image-service
recipes. Sol — latest reviews new or unqualified method examples and every set canary;
Terra — latest applies familiar admitted methods, and compatible fresh reuse receives Luna
— latest review. Qualification binds the method, goal, visual requirements, directions and
service context; explicit human acceptance is recorded separately. V10's **Edit a Set**
pilot admits up to twelve selected photos, tests the first before explicit continuation
and opens accepted results as new editable raster documents. It does not carry references,
native compositions or region handles into the set.

Actual quality remains mixed. Historical tone and watercolor each produced two
independently usable examples; the watercolor workflow has a separate retrospective audit
and its original harness flags remain unchanged. Metallic and local recolor results were
partial. In a four-photo set two results were ready and independently usable, one needed
repair and one was unresolved after Stop. A fifth image case was independently judged
unusable: a pickup became an SUV despite HTTP 200, zero RGB delta across 380,751
outside-area pixels and no alpha changes, and a Luna revise verdict; nothing was kept.
Exact protection is not visual success. No 500-image run is claimed.

The PSD sibling-order fix makes the external 22-layer fixture visibly render in the
post-fix audit; small masked-history quantization differences and advanced feature
warnings remain. The exact dependency lock has independently reviewed execution
qualification on Node 24 and 26. Coverage acceptance remains red at 76.85–76.87% against
the unchanged 80% UI branch floor. The 58cf combined gate passed in 18m13s: 21,475 unit
tests passed with 32 skips, 212 default browser cases and 282 Agent Run cases passed, and
the five-viewport census and bundle budget passed. The 42-case built-agentic suite ran at
865 with production-source equivalence; standalone privacy passed at 58cf. The shipped
standalone build also passed all 21 browser cases. Both artifact privacy inspections and
the fixed OCI runtime qualification passed. Final documentation changes do not alter the
qualified application sources.

The cumulative evaluation ledger, including earlier retained trials, records 263 model
calls, an $8.605950 known-usage estimate and five image calls under $89.19 OpenAI policy
holds. Three Gemini errors include the HTTP 402 block with $4.50 held; ordinal 231 remains
unknown and its reservation remains held. Estimates and reservations are not invoices. No
push or deployment occurred. Next work is unimplemented: first choose operations according
to inside-region invariants, preferring structure-preserving local operations for
appearance-only requests; a mask does not authorize redesign. Then add progress-aware
strategy change and review headroom, asking only for genuinely new input or authority,
followed by checked failed-item handoff, reuse audits, bounded scaling after a
heterogeneous pilot, and the coverage gap.

### Efficient Image Repair — 2026-11-01

The [authorized continuation](.codex/gia-efficient-repair.md) implements the first
four next steps above: appearance-preservation guidance, planner-only strategy
feedback, pure mandatory-review affordability checks, and explicit individual
repair from a checked failed set source. New repair documents retain their exact
capture identity, original goal and visual requirements. Worker address is
prefilled; Check Worker and Start remain explicit, with fresh sharing choices.
The set row and successful siblings are unchanged. Source generation changes,
stale captures, cancellation and publication without capture remain distinct.

Local qualification passed at `859ad2696`: the unchanged landing gate passed
21,503 unit tests (32 skips), 212 default browser cases, 282 Agent Run cases,
UI census and bundle checks. The built standalone suite passed 21/21 and its
privacy inspection passed. The built agentic suite passed 42/42; a separate
extended Start, review and Keep repair assertion passed against the same
production bytes with a mocked provider. Agentic privacy passed; the Agent
aggregate is 839.32 / 841 kB gzip. The actual main checkout opened the canvas
and image-task surface with no browser errors or external requests.

The local login-session credential helper is installed and both Photo Editor
keys are loaded. Four independent concurrent launches reused them in 0.103 seconds
without another Keychain prompt. The existing shared launcher and project test
launchers use the cache; project credentials never fall back to shared keys.
Keys stay in memory until logout, restart or explicit clearing. See the local
`~/.config/ai-keys/session/README.md` for status, clearing and command usage.

This continuation made no new paid provider requests. Cumulative policy holds
remain $89.19 OpenAI and $4.50 Gemini; these are not invoices. Improved live visual
quality, the historical coverage-floor failure, heterogeneous scaling and
500-image production readiness remain open; prior campaign results above are
unchanged. Changes are integrated locally; no push or deployment occurred.


### Gemini Real-Image Continuation — 2026-11-01

The [continuation receipt](.codex/gia-gemini-continuation.md#qualified-local-continuation--2026-11-01)
records correct-key Gemini image generation and locally integrated planner/context
and Gemini request-format fixes at `6bf3cdd66`. The unchanged full gate passed:
21,503 unit tests, 32 skips, 212 default browser cases, 282 Agent Run cases,
five-viewport UI census and bundle checks. Actual main boot passed without browser
errors or external requests. No push or deployment occurred.

The installed external evaluation harness supports two independent task sessions
through one shared worker and cumulative ledgers, serializes worker readiness,
stops new dispatches on uncertain accounting, and checks exact regional protection
before Keep. A one-experiment repair path adds exact input lineage without claiming
that input inclusion proves arbitrary code used it meaningfully. Required V2 method
proof remains unchanged. Fifty-two focused offline harness tests passed. Real
cross-task API overlap was observed; simultaneous Gemini image calls were not.

Visual results remain mixed: a Gemini-derived sky repair independently passed,
wall and chair coverage were partial, and the portrait and final-sky critics held
visible defects. The historical good sky was blocked by the older direct-only
harness; its receipt remains unchanged. The fresh final check used a direct image
candidate and did not exercise the new repair-lineage branch. Mask coverage,
critic consistency and a live repaired-candidate Keep/Undo/Redo proof remain open;
these trials do not qualify unattended large batches.

Cumulative caps stay $100 OpenAI / $50 Gemini. Retained reservations are $97.06 /
$16.50, leaving $2.94 / $33.50. They are budget holds, not invoices; historical
unknown and failed outcomes retain their holds. The curated continuation evidence
is in `.artifacts/retained/gia-gemini-continuation-20261101/`; prior coverage-floor
and scaling limitations remain unchanged.

### Implementation-First Harness Expansion — 2026-11-01

The owner requested parallel implementation with testing deferred for about eight
hours from 16:57 UTC. The [active scope](.codex/gia-implementation-8h.md) records
independent packages and unchanged cumulative API caps. Work remains isolated on
`codex/gia-implementation-8h-20261101`; qualified main retains the previous source.
No WIP suite, typecheck, lint, browser run or paid call has been used to claim
qualification during this phase.

Integrated WIP covers mask-completeness guidance, truthful service availability,
failed-invocation normalization, structural method selection, fresh selected-item
set drafts, richer review/recovery, recipient-bound peer V13, historical method/set
compatibility and an optional fixed Gemini planner/critic adapter. Method learning,
reusable SAM preparation, exact same-task support reuse and contact-sheet trial
selection are implemented with source-reviewed authority/accounting boundaries.

The [collection scope](.codex/gia-collections.md) adds a 500-member census, bounded
staging, one durable parent allowance, exact source reattachment, independent item
review, additive Library v8 persistence and explicit browser output delivery.
Processing and delivered-file evidence stay separate. Parallel source reviews
identified and corrected lifecycle, unknown-hold accounting, duplicate-reattachment,
write-recovery, historical-proof and asynchronous-cancellation gaps. None of these
source closures establishes execution or visual quality.

The [one bounded numeric repair](.codex/gia-collection-parameter-repair.md) is now
integrated inside a live collection attempt and its initial allowance. [sampled collection trial selection](.codex/gia-collection-sample-trial.md) is
integrated across contracts, provider, broker, storage, runtime and UI. Source
review corrections cover selection-plus-trial affordability, selected-canary
repair context, blocked receipt accounting and truthful history copy. Fixed shared
PNG references, a retained-draft method-learning bridge and compact original Python
transport are now integrated across their consumers. Delivered trial photos retain
their review bytes until explicit Continue. None is qualified by source completion.
Regression source is written alongside code; the frozen combined qualification
starts after the deferral. No
migration, browser delivery, native throughput or 500-image quality result is claimed.
Existing live-image and scaling limitations remain open until evidence establishes
otherwise.



Prepared-reference V4 methods are integrated as unqualified implementation: one
required reference, fresh source-only SAM preparation per attempt, Python editing,
independent reference/support-aware review, and exact-reference evidence before
saving or reuse. Collections preserve fixed original PNG intake and original
allowances, deadlines, quotas and separate delivery checks. Existing V1–V3 meaning
is preserved; changing the reference requires a fresh reviewed example.

Storage-only compatibility readers preserve inspectable V4 definitions, evidence
and collection history without issuing live authority. A rollback after these
records exist must retain compatible readers and cleanup; reverting to a parser
that cannot read them is not a safe rollback. History does not restore reference
registration, current support or permission to execute. The user guide now covers
these distinctions alongside bounded before/after sheets and explicit individual
editing that leaves the old collection outcome and charges intact.

All additions since the qualified main baseline remain unqualified. Deferred
combined suites and inspected live V4 results are still required. The actual API
experiment waves using the earlier qualified harness are separate evidence and do
not prove V4 execution, reference use or 500-photo quality. No new execution or
spending is claimed by this documentation update.

### Autonomous Harness and Manufacturer Redo — 2026-11-02

Status note: implementation through `35bac0a0f`, including the qualified
parent-evidence and response-diagnostic slice below, was published to main. The
72-image refined edition remains a separate active delivery.

The preceding eight-hour implementation phase was subsequently qualified and
published to main at `bcf5fbdc95178f9afbce4833f2f0ee39a9905ed2`. Its dated
unqualified checkpoints above describe those earlier snapshots. New work remains
isolated on `codex/gia-evolution-24h-20261102`; it has not been published or
qualified by the earlier gate. The owner authorized a 24-hour continuation through
2026-11-03 01:46 UTC and cumulative provider ceilings of $150 OpenAI and $120
Gemini. Historical holds remain counted; these ceilings are not spending targets.

The current implementation adds [reviewed unsuccessful-candidate repair](.codex/gia-reviewed-repair-image-input.md),
[private native resource recovery](.codex/gia-private-native-stage.md), and
[localized quality evidence](.codex/gia-localized-quality-evidence.md). Source-relative
findings distinguish introduced defects, inherited details, context conflicts,
valid features and uncertainty. Actual offered image views bound review coverage;
neither a finding box nor a suggested repair expands edit permission. Collection
summaries separately report processing, visual qualification and confirmed writes.
Gemini measurements expose actual carrier geometry without asserting a cause of
visual defects or automatically changing the carrier.

Focused source and execution checks closed the canonical regional-review mismatch,
wrong-dimension resource collision, and ordinary History recovery findings. Five
actual WebGL cases at `5eeacab6565b8eaff648b4ceb0bc942740798753` cover retained
native compatibility and untouched foreign resources on refusal. Existing-raster
replacement remains private: its initial Keep/publication transaction is not
qualified by the History checks. The frozen combined source passed 530 focused
cases, both typechecks, changed-file lint and documentation checks. One agentic
build/privacy inspection passed, and the documented finite bundle policy passes
against that same artifact. This is focused qualification, not a repeated full
gate; live image outcomes remain separate evidence.

The owner requested a fresh edition of all 72 manufacturer outputs. Individual audits
identify 25 retain candidates, 45 targeted repairs, one regeneration and one
uncertain case; these are initial dispositions, not completed delivery. Existing
sources and earlier delivered folders remain intact. The redo separates exact
identity preservation from matte/context quality, compares repairs with retained
parents, and requires an individual final disposition for every output. Native
local corrections and paid image experiments are separate evidence from product
integration, autonomous completion and publication. The campaign's new immutable
decision census records all 72 members rather than treating a drained work queue
as visual success.

The [parent-aware review](.codex/gia-continuation-review.md) and
[bounded response diagnostics](.codex/gia-image-response-diagnostics.md) slice
uses the actual consumed CURRENT/REPAIR parent, keeps earlier verdicts private,
retains one quota-counted parent, and refuses silent review downgrade when its
required association fails. Diagnostic provider metadata changes neither admission
nor paid holds. Production revision `dd97cb2a` passed both typechecks, changed-file
lint, independent source review and the matched agentic build/privacy check. The
365 selected cases pass across the initial combined run and the narrow stale-
fixture correction at `19d7a4b11`; six existing generative-review guard cases also
passed. No broad suite or browser run was repeated. The Agent artifact is 999,034
gzip bytes under the unchanged 1,000,000 allowance. These checks do not establish
general live critic accuracy or completed image delivery.

The subsequent diagnostic crop-coordinate amendment at `b896e900d` defines a
1e-9 normalized endpoint comparison while preserving strict source bounds,
unchanged reported boxes and every-cited-view containment. Both shared consumers
receive the same update; older peers may still refuse numerical edge cases.
Historical refused responses remain unchanged. All 67 focused cases, typechecks,
scoped lint and docs checks passed. One matched agentic build passed privacy and
bundle checks with Agent gzip 998,976 bytes; independent source review found no
material issue. Evidence is retained at
`/private/tmp/gia-quality-grid-qualification-20261102/`. This is focused
qualification under the owner's instruction; no broad/browser suite or live
critic-accuracy improvement is claimed.

The [reviewed local integration](.codex/gia-local-repair-integration.md) slice
connects an ordinary isolated experiment to an actual canonical REVISE proposal
and its exact live parent. It preserves inherited edit support, original alpha,
independent CURRENT eligibility and expert review, including continued local work
when a fresh image recipient is unavailable. Active incompatible method paths
remain excluded; inert catalog context stays available. Planner guidance keeps
agent-chosen examples out of unrequested completion criteria.

Production `c102ba261` is locally qualified: 286 selected cases satisfied across
retained stages, current types/lint/docs, independent source review and one
agentic build/privacy inspection. The measured Agent increase is 2,995 gzip bytes.
Root's finite 1,005,000-byte Agentic allowance passes the complete checker on the
same 1,001,971-byte artifact; the original cap failure remains retained and all
80 policy boundary cases pass. No startup sources or other ceilings change. The
qualification evidence is in
`/private/tmp/gia-local-integration-qualification-20261102/`. No broad/browser
suite was repeated. The subsequent real controller probe at published
`ca56247d0` used eleven model calls, one Gemini call and two local observations.
The model chose local integration after genuine expert REVISE, but a consumed
activation revision prevented its later rendering attempts and the former
eight-call repair subquota ended the task. No locally repaired final was made.

The [live recovery corrections](.codex/gia-local-repair-integration.md#live-probe-and-recovery-corrections)
renew each local activation, start ordinary tasks on the routine route, disclose
effective next-route capacity and let the default repair subquota share the
existing 24-call total. Explicit tighter policies and financial/Stop fences
remain. Frozen recovery `975d5190a` (production `59325b276`) passes 85 selected
cases across seven files, current types/lint/docs, and independent actual
controller/registry review. One new agentic build passes privacy and the complete
unchanged checker at 1,002,040 Agent gzip bytes, a 69-byte increase with 2,960 bytes
headroom. Startup source inventory remains unchanged. Evidence is retained at
`/private/tmp/gia-live-recovery-qualification-20261102/`. Owner runs remain
separate evidence; no broad/browser suite was repeated. The subsequent live
outcome is recorded below.

The next real recovery task used the intended routine route, then lost earlier
matched inspection crops during expert review. A candidate-only citation was
correctly refused and the expert ceiling stopped its malformed-response
correction. No local repair or canonical visual verdict resulted. The subsequent
[evidence continuity amendment](.codex/gia-local-repair-integration.md#review-evidence-continuity-amendment)
retains bounded same-candidate views, fills an unused inspection slot with its
matching counterpart, limits citable IDs to supported pairs, and preserves valid
empty findings when no pair exists. Ordinary expert capacity becomes eight under
the existing total and financial limits. Independent review reproduced and
closed an empty-enum schema defect and canonical parent-view overhead; no validator
or resource ceiling was relaxed. Frozen `3b9878757` passes 117 selected cases
across ten files, both typechecks, scoped lint and docs checks. Fifty unrelated
cases were intentionally unselected; owner runs remain separate evidence. One
agentic build passes privacy and the complete unchanged checker at 1,002,822
Agent gzip bytes, a 782-byte increase with 2,178 bytes headroom. Startup remains
45 chunks with identical source inventory; changed browser modules remain
first-use. Evidence is retained at
`/private/tmp/gia-critic-evidence-qualification-20261102/`. No broad/browser suite
or live-provider success is claimed by these checks.

The [accepted working-image region slice](.codex/gia-current-region-input.md)
composes existing SAM operations with ordinary regional Python over an actual
accepted CURRENT raster. Original protection, one region capacity owner, exact
parent provenance, independent criticism and checked Keep remain binding. Source
review and focused actual-controller/registry fixtures cover generated objects
absent from ORIGINAL, stable region reuse, cross-source refusal and dual
preservation. Private provenance cannot be reconstructed from serialized history.

The subsequent real local-repair probe executed generation, canonical REVISE and
an actual Docker integration candidate, but did not achieve visual acceptance.
Its accurate uncertainty was obscured by generic summary copy, and four earlier
inspections left no detail request for the local final. The
[ordinary capacity follow-up](.codex/gia-local-repair-integration.md#ordinary-review-capacity-after-a-real-local-repair)
captures eight requests for new tasks and lets ordinary expert reviews share
the existing 24 total calls with full financial admission. Wire hints and retained
evidence bounds remain unchanged, as do separate finite and per-version limits.
Frozen `d31252831` (production `a73a72876`) passes 236 selected cases across
22 files, both typechecks, scoped lint and docs. Forty-nine unrelated cases were
intentionally unselected; owner checks and independent reproductions remain
separate evidence. One agentic build passes privacy and the full unchanged
checker at 1,004,864 Agent gzip bytes, leaving 136 bytes. Root accepts the measured
2,042-byte increase after the lane's escalation; no cap, root or guard changes.
Startup remains 45 chunks with identical source inventory. Evidence is retained
at `/private/tmp/gia-current-region-qualification-20261102/`. No broad/browser
suite, actual SAM inference or provider call ran in that qualification; fresh
practical chaining evidence remains pending.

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
new artifacts under `/Users/josenunez/Projects/Photo Editor Research/20261102-recovery/`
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
output hashes through the real Docker runner. [Runtime recovery](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runtime/RECOVERY.json>)
and its [raw receipt](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runtime/runs/recovery-2026-11-03T02-10-09.033Z/receipt.json>)
retain exact identities and confinement; there were no paid calls or code tests.
This is helper execution, not autonomous planner choice or complete scene quality.

The fresh PSD run saved/reopened/revised/saved actual files and independently
passed [artifact review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/psd-review/FRESH-ARTIFACT-REVIEW.md>)
for the observed single-line Arial poster. Only the subtitle wording and position
changed; photograph/title pixels and title metadata remained exact between saves.
The recovered photo differs from the historical input, so this is new evidence,
not restoration of the old PSDs. [Receipt and artifacts](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/psd/editable-receipt.json>)
remain persistent. No autonomous editor, History, Photoshop desktop or broad
typography claim follows. Automated qualification remains deferred.

### General Image Task reliability wave (source-only implementation)

Frozen executable `204592149bab671fc1cd38cf08599852c2e235eb` integrates 21
source-reviewed commits across 28 source files. The combined review at `85953ada2`
and separately cleared measurement-limit guidance cover this final scope.

The [indexed implementation record](.codex/gia-parallel-task-repairs.md) covers
concrete repairs from `33bc74b14`: stale working-image and parent lifetimes; region
identity and permission bounds; independent repair escalation; durable journals;
method retrieval, learning and deletion; collection result identity; contact-sheet
sampling; and truthful recovery/failure/timing reports. Storage deletion includes
its UI fence refresh, and recovery includes retained-result inspection after Stop.
Verified worker-retained critic requests can now receive bounded permission-boundary inspection cues. The cues
remain advisory and do not establish object contours, defects or wider permission.

The [persistent wave manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration/manifest.json>)
and per-lane reports record exact source ownership, commits and review state. This
wave has source-only verification under the owner's no-tests instruction: no
typecheck, lint, build, unit/browser suite or runtime-quality qualification. The
separate actual hair API run remains frozen on executable `2c1d89c9a`; its results
cannot validate these later changes. Its independent native visual review reports
partial background-exchange success with attenuated fine hair, not full acceptance.
Keep fresh execution, visual review and publication receipts separate from
implementation completion. Source-inspected stale fixture assumptions remain
listed in the spec; no failing test run was observed. Browser bundle size and
new diagnostic/thumbnail runtime costs remain unmeasured.

The follow-up freeze `fc37d4c63fc6ae3d4427fa102a71d805a1bf46a2` adds five commits
across ten files: live-parent/broker candidate admission, required continuity
proof, route-affordable planner call guidance, native-coverage-aware critic
inspection, and PSD scale-factor conversion. Post-merge source review cleared
this exact head. The existing
[wave record](.codex/gia-parallel-task-repairs.md#follow-up-candidate-admission-and-inspection-efficiency)
contains exact source and evidence boundaries. Both boundary-review metadata and
the fixed redundant-inspection notice survive integration.

The baseline hair trace's four inspections consumed 70.257 seconds of provider
wall time; its final crop added no new samples over prior crops. That motivates
the inspection change but does not prove savings. The corrected ordinary run is
now complete as recorded below. PSD saved-file observations support factor 1 → 100% and 1.25 → 125%
metadata conversion only, with unchanged stored raster previews. No automated
code checks or browser/build qualification ran; neither the baseline hair result
nor the metadata-only PSD observations qualify the new autonomous loop.

The corrected hair run on `fc37d4c63` recorded 7 Sol calls, 3 local calls and one
inspection, reaching controller `ready`; baseline `2c1d89c9a` recorded 8/2/4 and
ended `partial`. Independent blind native review accepted the exact 96 × 80 crop
with minor uncertain background mottling and restored fine hair. Persistent
[execution receipts](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runs/hair-ordinary-corrected-v1/owner-receipt.json>)
and [native review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/matting-result-review/corrected/independent-visual-verdict.json>)
remain separate. This observation does not isolate a single change's effect,
qualify general hair editing or represent Keep/publication.

PSD clipping fix `20297b3449` is integrated at `d341f7e61`. Source-clipped or
uncertain near-edge ink now keeps raster-only PSD output instead of exposing hidden
glyphs through editable metadata; contained supported text remains editable.
Actual native-authored before/after PSDs and independent pair review show unchanged
layer pixels and byte-identical preview. Foreign-style provenance was deferred at this head; the import follow-up below
addresses decoder-visible unsupported semantics;
no Photoshop redraw or broad typography claim follows. No automated checks ran.


### Private intermediates and full-frame research follow-up

Executable `aa3362ab19b83b3d41706d09497ee5bdbce7168a` integrates eight commits
from `35b7cbf19`: closed private-artifact contracts, auxiliary-purpose ADR/spec
amendments, a host-only registry, injected stage execution, independent review
bindings, and experimental full-frame Gemini transport. The one-use host-admission
and fresh-response-challenge corrections are included. Combined source review
cleared this exact head. The
[wave record](.codex/gia-parallel-task-repairs.md#follow-up-private-intermediates-and-full-frame-research-transport)
indexes modules, exact manifest and persistent evidence. Ordinary planner/browser
integration remains absent; source review and actual research execution are separate.

One actual box-label sequence used one Gemini generation, two Sol reviews and one
native composition: intermediate `usable`, final `revise`. Blind native review
agreed on the gray inset seam despite exact protected pixels. Full-frame fabric
kept four buttons and a coherent seat, but regenerated folds/shading leave strict
preservation partial; final QA adjudication remains pending. Office V3 has two
independent native accepts for the bounded head repair only; its Sol final critic
was pending at this snapshot (later canonical rejection is recorded below). No whole-image/edition acceptance, ordinary UI readiness, Keep or
publication follows. Retain failed outputs and narrow scope in later decisions.

Remaining work is to finish those independent final reviews, then determine any
bounded repair or ordinary-path integration from actual evidence. No automated
code checks or builds ran; bundle cost and broader lifecycle qualification remain
unmeasured. Other research and implementation owners remain active.


### Intent-aware review and truthful progress follow-up

Six commits are integrated at source-cleared executable
`0b2292275843014779dc104d21d24c67a7ef7789`. This [source follow-up](.codex/gia-parallel-task-repairs.md#follow-up-intent-aware-review-and-truthful-progress)
aligns material-change guidance with the full user goal while retaining explicit
preservation requirements. Recorded ready/partial/unsupported activity now hides
stale request indicators but preserves the true review/continuation deadline.
Retained collection delivery reports the full requested census and incomplete,
cancelled or interrupted work without promoting partial writes to completion.
These are source-reviewed behavior changes, with no new UI, delivery, model-quality
or automated verification. Existing visual verdicts remain bound to their actual
artifacts; no broad quality or ordinary private-intermediate readiness follows.

Private executor retirement now drains registered stages and native cancellation
before acknowledging cleanup; post-encoding review admission is checked before
dispatch. This corrects the earlier source limitation without claiming fresh
concurrent-Stop execution evidence. Await retirement outside stage callbacks;
unsettled callbacks keep cleanup pending. No tests or builds ran.


### PSD fidelity and bounded research follow-up

Executable `7b404e93ffdf08b5d0065ea6760f744afc016edd` combines four source-cleared
fixes: empty ownerless journal-lock recovery, unsupported foreign PSD text raster
fallback, local composition guidance and bounded diagnostic crop-rounding tolerance.
The [wave record](.codex/gia-parallel-task-repairs.md#follow-up-psd-fidelity-lock-recovery-and-citation-precision)
links exact commits and evidence. Native-authored PSD save/reopen and independent
review preserve visible/hidden underlined pixels, bounds and visibility while the
plain control stays editable; missing-preview text is rejected. Manuals now match
that behavior. Browser/Photoshop redraw and upstream-discarded semantics remain
outside this evidence.

The new local box repair passed blind native review after one 1.257-second local
composition with zero provider calls; the earlier lifecycle final remains `revise`.
Office V3 raw Sol `accept` was canonically rejected for tiny crop-citation rounding.
The source precision correction does not turn the old response into acceptance,
refund its hold or retry its task. Whole-image Office defects remain unresolved.
No automated checks/builds ran. Six ordinary private-intermediate lanes remain
ongoing with separate source clearances; combined runtime readiness is not claimed.


### Ordinary private-intermediate source integration

Twelve architecture and implementation commits are frozen at
`0d1a97320accf03ae31374e59ad53e182921d2a3` from published `eec1545e3`. Combined
source review cleared the completed wire, backend, worker, controller/planner and
intake/activity scope, including mandatory accounting and original-asset guards.
The [implementation record](.codex/gia-parallel-task-repairs.md#ordinary-private-intermediate-integration)
indexes modules, exact manifest and review boundaries.

Initial-only default-off consent separates auxiliary computation from final edit
permission, with a 932,067-pixel source cap and held use/final review capacity.
Private intermediate previews cannot become candidates. Final image-derived
composition is checked against original pixels and mask, receives expert generative
review, and requires the current intent’s expert receipt before explicit Keep.
CURRENT/reference/method/collection continuations remain excluded; original-only
experiment admission prevents a generative-ancestry downgrade. Stop, stale-init
checks and existing drain semantics retain their source contracts.

This supersedes the earlier pending six-lane status at source level. No ordinary
execution, browser flow, concurrent Stop proof, new visual acceptance or emitted
bundle measurement was performed. The external box sequence and local repair do
not qualify this new ordinary path. No automated code checks or builds ran; those
verification boundaries remain explicit after implementation integration.


### Image-derived correction and resource follow-up

Fourteen continuation/resource/receipt/CLI commits are frozen at
`74c58782576d351de3cf81e24f9657ed72187e87` from published `333db9380`; combined
source review cleared the exact head, including fallback retirement ownership. The
[implementation record](.codex/gia-parallel-task-repairs.md#image-derived-correction-logical-resources-and-zero-tool-receipts)
indexes the immutable image-derived origin, genuine revise-to-local-correction
path and required fresh expert review. Private intermediates stay retired;
methods, references and native/CURRENT successors remain excluded. Logical
registry/scratch/final pools and an explicit trusted startup scratch option do
not change source or financial limits and do not prove RSS or concurrency. The
optional `--intermediate-stage-bytes 536870912` launcher flag selects 512 MiB;
omitting it retains the 256 MiB default.

The separately frozen ordinary box v2 run at `e2da44286` reached `ready` and final
critic acceptance with seven Sol calls, one Gemini call, one SAM inference, one
local composition and one inspection. The deliberate sequence and cleanup are
actual controller/service evidence; the first blind native review passed the exact
candidate, with a second review pending. No browser
flow, Keep, natural tool-choice or new continuation/resource qualification follows.
The first run’s canonical use-review rejection remains intact. No code checks or
builds ran. The eight-folder redo and complete delivery remain unfinished.


### Selected-reference research factory

Two commits are source-cleared at `d9cb96d1adb186fde86578b008c0d039340a5936`.
The [wave record](.codex/gia-parallel-task-repairs.md#selected-reference-full-frame-research-factory)
documents the explicit immutable-reference full-frame factory, 48 MiB pre-dispatch
body limit and unchanged public grammar/default transport. The fresh lamp comparison
remains queued at this snapshot; diagnostic maps and delivery-decoupling work are
separate pending batches. No tests, builds or calls ran for this docs/source slice.

Five exact Office final head repairs passed blind native review, while inherited
whole-image defects remain unresolved. G79 lamp output is rejected, not eligible
for accepted delivery. The new eight-folder Downloads edition is being prepared;
complete staging, whole-image review and delivery remain separate outstanding work.


### Diagnostic findings and retained delivery source batch

Thirteen commits are integrated at `d8ae89dcd30e5b4bc7110fd7972f2b9324852ccd`;
combined source review cleared this exact head. The [wave record](.codex/gia-parallel-task-repairs.md#computed-diagnostic-findings-and-retained-delivery)
indexes the optional ORIGINAL-only computed-map adapter, exact paired read-only
findings, dedicated retirement and bounded serial retained-delivery queue. No map
becomes a candidate, edit mask or critic proof. Immutable intermediate admission
may coexist without admitting private B or changed input pixels.

At that source freeze, diagnostic execution and browser observation were outstanding. Collection
throughput and filesystem behavior are unmeasured; budgets and provider concurrency
are unchanged. The separate `74c587825` origin run completed initial generation/use/composition
but exhausted inspection allowance before any final verdict or local correction;
no continuation acceptance is claimed. No automated checks
or builds ran; that snapshot preceded completion of the eight-folder delivery.

### Registered-output observation source followup

`bf525295821395039bf181f26295c6bac88f9343` adds passive registered-output diagnostics with matched original/output/map evidence, shared map capacity and exact retirement acknowledgment; see the [wave record](.codex/gia-parallel-task-repairs.md#registered-output-diagnostic-observations). Runtime/browser qualification remains open. The separate `060d30d43` diagnostic-v2 run has actual map/edit evidence but no canonical acceptance; its failed retirement was resolved through a later reviewed terminal handoff. V3 now contains all 72 selected files across eight folders; full native review aggregation and whole-edition acceptance remain open.


### ORIGINAL-reference source followup

`efd5f8f0364e48a554951e45bdbe1d3c9f17c90c` adds explicitly enabled, recipient-bound immutable-original evidence for CURRENT/REPAIR image edits, preserves CURRENT planning with passive observations, and clarifies the inclusive model/review allowance. The [wave record](.codex/gia-parallel-task-repairs.md#optional-original-reference-and-budget-guidance) records limits and startup selection. Runtime reference execution, quality, savings and browser qualification remain open; no mask coverage is added.


### Method feedback and recovery source followup

`e5148a986574a2321bec590859cb863b6aca03e4` preserves newly created method trial feedback, narrows metadata relevance matching and separates recovery limits from review/method completion. Source review does not qualify the earlier partial method attempt or demonstrate browser/runtime improvement. Mask coverage and cohort retirement remain separate work.


### Mask coverage and inspection source followup

`025c74d6ac46eaeefeb2279091a8e59fc43ac49a` binds advisory mask occupancy/topology to live regions and exact output review, aligns original-map inspection admission, retains cohort task tombstones after restart and clarifies progress counts. See the [wave record](.codex/gia-parallel-task-repairs.md#advisory-mask-coverage-and-inspection-accounting). No support expansion or measured runtime, quality, Stop-latency or savings improvement is established; the earlier method attempt remains partial and unqualified.


### Retired-task recovery and collection revision scope

`ba13f2369ab1f3c0c9f4d0d0c0722a59ce8a9fa1` source-reviews the retired-task recovery fence and fresh-intake UI, without runtime/browser qualification. Separately, [collection revisions](.codex/gia-collection-revisions.md) now record accepted policy for exact-artifact fresh admissions, complete immutable editions and separately granted export. That collection feature is not implemented by this batch; connected repair, assembly and export remain open.


### Initial-plan helper overview source followup

`0e866e758229ba4c39e2dfdf7626e7f86679c0ae` is source-cleared for a compact
qualified-helper overview only when the request is a planner turn, requires an
initial plan and has no criteria revision. It keeps every qualified helper family,
inputs, bounds and composition constraints while deferring return/handoff detail
to later execution-capable turns. Other requests retain the full catalog; existing
plan-only validation and service admission still prevent program execution on the
overview turn. The formatter neither qualifies a runtime nor changes permission.

This is a source-reviewed metadata change. No tests, builds, lint, typecheck, browser
flow or provider calls ran for this slice, and no request-size, token, cost, timing
or quality improvement is established. Collection revision integration remains
separate pending work under its accepted scope.


### Exact collection revisions and complete edition source integration

The complete collection revision chain is source-cleared at
`9cecb416c73f7825ee353ca730c888880a09c267`, based on published `e5d5d3aa3`.
This supersedes the earlier implementation-pending status at source level. The
[implementation receipt](.codex/gia-collection-revisions.md#source-implementation-receipt)
records exact selected-version repair with fresh ordinary Start/Keep, reviewed
subset admission through the existing collection method/canary/aggregate allowance,
checked replacements, complete new drafts and separately granted frozen-edition
export. Individual repair may use a draft; repair subsets and complete export
require a frozen edition. Frozen editions and historical outcomes/charges persist.

Selected ready child results are acquired all-or-none, including checked delivered
files after spool release. A fresh current-child lifecycle fence permits checked
merge after Stop/resume without rewriting historical admission. Same-transaction
checks preserve complete untouched membership and exact result/write identity.
Explicit sequential per-version delivery frees retained pixels after readback;
shared quotas and bounded draft compaction remain in force. The ordinary host
loads collection ownership through an explicit dynamic handoff with currentness
checks, preserving the lazy source boundary.

Whole-chain and data/API source review found no remaining source blocker. No code
tests, builds, lint, typecheck/compiler, browser, provider/native execution, actual
export or full 500-image workflow ran for this receipt. Source limits are not
execution/performance proof, and Keep, delivery and image quality remain separate.
The research 72-file edition and paid image experiments do not qualify this native
feature. Publication remains separate from deferred executable qualification.


### Planner capacity and retained inspection evidence source followup

Source-cleared inputs `08c8ab44584ead01d752a70cf033301b926bf48d` and
`e722ecb571d5e396977259e78d2cededb097509a` distinguish current planner-route
capacity from critic and expert-critic alternatives after the current planner
ceiling. These are advisory snapshots of one shared financial/global allowance,
not additive call grants or reserved review slots. Pairing negotiates the capacity
feature before requests; an incompatible worker requires an update.

Source-cleared `366d24cf198d2352c104e98721b879ce0227b696` retains bounded
planner crop evidence for unchanged task/intent/source/mask/region and asset
identities, with currentness checks around capture. Geometry records distinguish
actually attached images from prior captures. Native coverage/deduplication uses
actual attached previews or retained images, never geometry-only history. Exact
evicted, unattached views can be recaptured within existing admission/per-turn
caps; the one focused native-covered view rule applies to actual attached
coverage, not evicted views. Diagnostic crops stay transient and critic evidence
is separate.
New ordinary tasks admit 16 inspection requests; saved 8-request snapshots remain
8 and missing legacy snapshots remain 4. Inspection allowance adds neither model
turns nor money.

These source changes do not qualify the earlier partial method18 experiment or
prove a successful parameter repeat. No tests, builds, lint, compiler, browser or
provider calls ran for this docs/source receipt; runtime, savings, quality and
Stop behavior remain unmeasured. Collection source integration is recorded
separately above.


### Native composition schema alignment source followup

Source-cleared `82a8d1d977079ac83cbcc744ed2c84b09a135465`, integrated at
`10abc1a262c31e4aeff7d43f3810d2f280d3cc29`, aligns model-facing native
composition argument descriptions and bounds with `compositionProtocol`. All
seven existing variants remain: four masked adjustments, source cutout, text behind
subject and isolated-layer transform. Region/name bounds, nonblank text, opaque
hex color, source-pixel positions, font size, scale and rotation are described
without new actions or broader execution, region or Keep authority.

The exact `modelContract.ts` blob is
`7c14220e75976a8ecd73ceffd896ab388932ed0b`. Source review is complete; no
compiler/runtime/browser/provider execution or visual improvement is established.
Known status-fixture URL and readiness-flag test updates remain deferred; no
automated-green result is claimed for this combined source snapshot.


The source followup `2b222baa79688793507a5a4d26e76abd14b069ea`, integrated
at `0423e9877da5bb0db03aa6272c51d04a75e8e349`, keeps evicted planner detail
recapturable and excludes geometry-only capture records from native coverage.
The existing 16-request ordinary allowance and per-turn caps remain unchanged;
no tests or runtime qualification accompany this source/docs receipt.


### Critic inspection reminder progress source followup

Source-cleared `57be96346197ef259446f27ec532740aa87f53be` resets the critic's
duplicate-inspection reminder only when `GeneralImageCriticEvidence.retain`
accepts at least one new unique crop. Invalid, duplicate or otherwise nonprogressing
captures preserve the previous reminder state. Focus state, response schemas and
financial/global/inspection limits remain unchanged.

No tests, build, lint, compiler, browser, provider execution or review-quality
improvement is established by this source receipt. The earlier construction
CURRENT-repair v3 remains canonically partial/unreviewed with no accepted review;
a separate bounded visual assessment does not replace that missing worker verdict.


### Four concurrent remote image requests source followup

Source-cleared `8fbf3876dc296424870cb09de05b651a2989cb63`, based on published
`3bdfd050c`, increases the worker image pool from two to four. This permits more
independent task image calls; it does not parallelize dependent calls within one
task. Same-task FIFO, shared pending-request limit eight, local native/sandbox
capacity one, model routing/concurrency policy, financial reservation, Stop and
deadline checks remain unchanged. Existing per-request bounds remain in force.

A full image pool can hold twice as many active adapter buffers as before; actual
RSS and provider rate capacity are unmeasured. Provider rate-limit failures remain
possible without automatic retries. Four active image requests leave at most four
positions under the shared ordinary pending cap; status/cancel controls are
separate. The existing scheduling fixture now holds four image slots and aborts a
fifth waiter, but was updated by source inspection only and was not run. No tests,
compiler, lint, builds, browser, provider calls, throughput or runtime proof
accompany this source/docs slice. Already-running workers retain their loaded
code; the separate three-Gemini wave is not evidence for the four-slot change.


### Localized quality finding grammar source followup

Source-cleared `fbaedacb1ef98731b604762a44417d57feae4341` and fixture
maintenance `91e824e36f8e3d0e56fcda5eafa9de30704446d9` align the provider
response schema with existing localized-finding cross-field validation. Nonissues
require severity/intervention none; intentional-or-valid findings are nonissues;
sheet citations remain uncertain/request-evidence. Dynamic matched-view identity,
digest and box coverage remain decisive. No normalization, dropped findings,
validator relaxation or acceptance authority is added. The
[receipt](.codex/gia-parallel-task-repairs.md#localized-quality-finding-grammar)
records the exact model-contract blob and qualification boundary.

The existing fixture was adjusted and extended by source inspection only, without
running it. No tests, compiler, lint, build, browser or provider execution ran.
Earlier invalid raw opinions stay invalid and historical canonical coverage
remains 0/3; separate selectors on the earlier source are unaffected. No live
provider compatibility, quality improvement or retrospective acceptance is claimed.


### Bounded OpenAI preflight transport source followup

Source-cleared `914fa72a7258a31b927add77a7463ee4ab1a5060` and
`2bfb7be2a304aca9bde2f09409cfc9a744349842` add a fixed catalog GET /
input-token-count POST helper. At most three total attempts, including the first,
share one 60-second budget per preflight operation, clipped by applicable caller
deadline/abort. A valid Retry-After minimum is honored in full or retry is refused
when it cannot fit. Bounded reads, redirect refusal and cancellation remain;
paid generation is still single-dispatch. Gemini, budgets and authority are
unchanged. The [source receipt](.codex/gia-parallel-task-repairs.md#bounded-openai-preflight-transport)
records exact helper identity and limits.

The existing routing fixture was maintained by source inspection and was not run.
No tests, imports, compiler, lint, build, browser or provider execution ran for this
source/docs slice; no runtime reliability improvement is established. Product
changes do not update previously frozen research wrappers automatically. Variants
implementation status remains separate from its published ADR-first authority.


### Product feature graphics (2026-11-06)

[Product Feature Graphics](docs/PRODUCT_FEATURES.md) turns eight real catalog photos and sixteen designer-marked details into sixteen secondary listing cards. The designer can approve an exact-white margin crop and protect original packaging text from callouts. In the bottle trial, both layouts preserved every one of the 82,228 sampled pixels in the two protected regions. The fourteen other card files matched the previous framed edition byte for byte. Each delivery includes only the selected full-size PNGs.


### Reuse approved artwork in campaign revisions (2026-11-06)

A 64-row catalog revision took 117.3 seconds to prepare with a full render and 89.4 seconds with the approved previous edition on the qualified local installation. The engine reused 171 PNGs and rendered 12. Independent comparison found identical bytes for all 183 PNGs and identical text and rendered pixels on all eleven buyer-sheet pages. Nine channel outputs remained held. These timings cover preparation on this machine. Review and publication take additional time. [Workflow and runtime requirements](docs/CAMPAIGN_EDITIONS.md#optional-exact-png-reuse).


### Mark product details directly on source photos (2026-11-06)

[Feature Annotation](docs/FEATURE_ANNOTATION.md) lets a designer mark two visible details on each photo, save a partial draft and collect the finished job. An eight-photo trial used mouse, touch and keyboard input, with all 96 native coordinate values matching independent calculations from the recorded inputs. The finished job produced sixteen listing cards. On desktop and phone the entire source photo and shoe reflection were visible on entry.


### Native-size web delivery (2026-11-06)

[Local Web Delivery](docs/WEB_DELIVERY.md) prepares bounded JPEG trials for designated photos and retains eligible PNG artwork exactly. It checks actual file size, full-image and local detail measures, protected regions and native dimensions before individual visual decisions. A 24-photo marked batch produced sixteen ready choices and eight explicit holds. The owner accepted the designated shoe, sandal and toaster comparisons. Their selected files total 955,204 bytes against 2,102,579 source bytes. Local QA inspection records retain their original examiner.

Stopping after the highest passing quality avoided 29 lower-ranked encodes and 7,508,355 diagnostic bytes. Reusing input admission within a single preparation operation reduced one matched local run from 90.74 to 71.80 seconds. Independent comparison found all 155 generated files byte-identical, including every selected output and quality measurement. Standalone verification performs fresh admission. These timings cover one fixed-order pair on the qualified local runtime. The experiment records memory separately. Human labor savings remain unmeasured.


### Protect packaging and adjust the hero frame during marking (2026-11-06)

[Feature Annotation](docs/FEATURE_ANNOTATION.md) now includes an optional hero frame and protected packaging areas in the same offline marking workflow. Saved partial drafts retain pending corrections. The source-bound return carries reviewed native geometry into Product Feature Graphics.

The eight-photo trial produced sixteen cards. Independent checks found all sixteen PNGs and thirty-two detail assets equal to the canonical outputs, with zero changes across 82,228 protected packaging pixels. A delayed disclosure event exposed a keyboard targeting defect during qualification. The corrected handler passed sixteen independent trusted-input repetitions across desktop and phone, including seven occurrences of the original event ordering. Closing the disclosure also cancelled an active pointer gesture safely. The integrated focused suites passed 201 tests.


### Reuse protected framing for new crop sizes (2026-11-06)

[Protected Photo Crops](docs/PHOTO_CROPS.md) can seed a new job from validated historical framing when source hashes, native dimensions and orientation match uniquely. Imported marks begin as drafts. Fresh source grants and output decisions bind the new sizes. Reordered photos retain their matching marks, while new, changed or ambiguous photos stay unseeded. Historical version-1 jobs are the supported starting point.

The independent camera trial held all twelve outputs before fresh grants. It then delivered nine selected crops and retained three impossible banner holds. Every finished crop matched an independent full-pixel reference exactly. The comparison images had one channel differing by one code value within the fixed tolerance. Missing or changed history, changed sources and stale selections were refused. The integrated focused suites passed 48 tests. Reuse removed eleven drawing or field-edit actions and five tool-mode clicks in the recorded cold-versus-reuse sequence, retaining three fresh source grants and each finished output review. These are automation action counts.


### Editable native feature-card working sets (2026-11-06)

[Editable Feature Projects](docs/FEATURE_PROJECTS.md) prepares one to four exact selected feature cards as native working files through `npm run studio:working-files`. A single supervised command verifies the upstream job once and owns its renderer, browser and isolated per-file contexts. The qualified pair contains15layers in C01 landscape and14 in C08 square, including separately editable text, photo plates and vector markers. Each output carries `native-review-required` for the designer's final inspection.

Independent ordinary-editor tests covered text and detail edits, selected vector movement, coalesced keyboard input, Undo/Redo, Save As and normal reopen. All29 native floating-point and sRGB layer resource records returned exactly. Complete exported images had zero changed pixels after Undo/reopen. The corrected working-set package preserves every archive image member and logical model from that independent pair, apart from saved timestamps. Native text and marker rendering retain the explicitly measured differences from the approved flat cards.

An early-cancellation trial exposed a Vite optimizer write racing removal of the private source/cache directory. The corrected lifecycle drains scan, request and dependency-processing work before closing and removing its owned resources. Three independent repetitions of the original acquisition-triggered SIGTERM each exited130 with HOLD. All101 post-exit observations across three five-second windows were clean. The original failure and residual remain preserved. All40 genuine-input working-set tests passed, and25 focused unit tests passed on the integrated tree. The final integrated ordinary npm verification succeeded in43.810seconds and preserved the prepared package.

The earlier same-runtime comparison prepared the pair in39.162seconds versus70.037seconds for two separate invocations. That experiment reduced upstream reconstructions, browser launches and owned servers from two to one while retaining both constructions. The current corrected implementation has separate timing receipts. Qualification is local to the pinned Node24, dependencies, Chromium/Metal and font environment. Concurrent native output still needs qualification after an existing fixed WebSocket-port collision. The independent cleanup correction and output-reuse proof cover the current renderer. Future browser-source changes require fresh source-closure qualification. The app and script TypeScript diagnostics recorded at this native-workflow milestone are resolved in the combined qualification below.


### Browser image-size production and combined qualification (2026-11-06)

[Prepare Image Sizes](docs/IMAGE_SIZE_PACK.md) brings local named-size production into File and the Project Hub. Supported baseline JPEG and opaque RGB/RGBA PNG files become white-padded PNGs with full source framing. Full HD landscape and portrait are supported. The operator can select all current ready results, remove individual files, inspect Fit or Native views when needed and download the exact selection.

The final frozen combined source is `31228344f085541867d3b98a49b4905bb4e3e969`. The retained 43-photo cohort yielded 129 exact small-size matches to the ordinary CLI. Independent full-size qualification compared six real photographs at five sizes and found all 30 PNGs byte-identical, totaling 14,580,015 bytes. All six above-cap controls were held. Its nine-file selected ZIP reopened exactly. These checks use local image processing with no model request.

Independent ordinary UI runs at 1440 × 900 and 390 × 844 produced 15 ready and 12 held outcomes from nine mixed inputs. Each delivered the exact selected 14 PNGs, totaling 3,555,285 image bytes, before any inspection visit. Eight fixed Fit cases and ten dynamic-resize observations kept the whole image visible. Keyboard selection, validation recovery, processing Stop, completion focus and source/target revocation passed. A separate phone observation confirmed reachable Stop during actual ZIP computation and enabled controls after settlement. Earlier OPFS delivery uses a substituted picker. Real user-chosen external-folder persistence remains open.

The combined browser-source closure contains 2,934 files and 70,406,642 bytes. Fresh native prepare and pristine verify passed in 45.955 and 45.962 seconds. Both editable feature-card archives passed 23 ordinary editor gates. All 29 native F16/RGBA layer records, saved baseline members and semantic sidecars returned exactly, with zero changed exported pixels after Undo and reopen. The original-trigger cancellation smoke exited 130 with HOLD and stayed clean for 33 post-exit observations. All 25 focused lifecycle units passed. Historical native text/marker differences from flat cards remain measured separately, and the package carries `native-review-required`.

Both application and scripts type checks now pass, as does the import-boundary check. The final focused integration suites passed 187 tests. All three ordinary builds pass. Standalone and hosted bundle checks pass with the measured lazy non-Agent allocation. Agentic's non-Agent family also fits, while its inherited Agent-family aggregate remains 105,160 gzip bytes above its separate limit. Seven inherited lint errors, the service section-map check, six inherited UI-contract findings and the prior collision-list test failure remain open. Focused image production and delivery qualification is recorded separately from these repository-wide gates.

Fresh read-only reviews, failed harness attempts, source-preservation records, output comparisons and root visual inspection are retained under `image-size-pack-20261106/qualification/integrated-release` and `editable-bulk-20261106/independent/combined-final` in Photo Editor Research. Publication follows the qualified source through a documentation and test-comment-only release commit.


### Image variant review reservations (2026-11-07)

The host retains the validated working-review binding for reservation accounting
while the provider receives sanitized evidence. An authenticated fake-provider
trial now accepts two distinct candidates and reaches the exact selected output
within its prefunded review and selector holds. All 51 independent service and
registry tests pass, along with both TypeScript gates. The repair fixture also
checks illegal support registration and escape against a valid activation.

The frozen runtime0a2447993af1c64063a9e66277b76087256866b5 passed fresh paired
native preparation, pristine verification and ordinary Save As/reopen/export.
All29 native resource witnesses and saved layer members match prior controls.
Four full exported PNGs have zero changed pixels. Browser source, dependencies
and lifecycle identity support retaining the earlier full edit/history/cancel
proof. Current Chrome bytes are pinned, while historical binary hashes were
unavailable. Fresh read-only Claude source review approved the implementation.
These tests establish reservation, execution and native persistence behavior.
Actual finished-image quality and model routing remain separate qualification
tracks. Private receipts are under variant-review-holds-20261106.


### Layered PSD import and native persistence (2026-11-07)

The bounded source at `1887d2297fdac2f12df0a8dc4cd0829db706541e` adds editable
non-clipped RGB8 composite Levels, complete layer-specific import warnings in
Recent notifications, canonical persisted-mask hydration and deterministic
optional compositor sampler bindings. Composite-only import retains its merged
pixels and identifies omitted adjustments. Supported native projects keep their
layer structure and ordinary editing/history controls.

The pouch baseline changed 536,901 composite pixels after reopening because its
mask reversed vertically. The corrected six-case mask trial completes twelve
exact native cycles, including a legacy archive. Library and recovery checks also
pass. The Branding PSD's black-canvas feedback failure is reproduced on the old
source and corrected. Branding, pouch and an additional bottle design now render
at full size and complete six exact native cycles. All 162 saved raster-member
instances and eight supported mask instances pass independent byte inspection.
Their appearance fidelity remains partial, including background, disc texture,
label and reflection differences from creator-saved references.

The corrected Levels trial covers six analytical positives, one real eligible
design and three explicit negatives. Ordinary Gamma editing, Undo/Redo and ten
save-close-open cycles pass. The hoodie still has major appearance loss, and the
retro design retains material text-effect and shape differences. Their complete
warning lists are inspectable. These are prescribed editor trials. The separate
three-case Terra CLI understanding study supports inspection only. Model-directed
editing, smart-object replacement and a default-model promotion remain open.

Root's final combined focused suites pass 166 tests and both TypeScript gates.
The combined GPU run passes 50 cases. Fresh native working-set preparation and
verification take 42.707 and 41.542 seconds. The two feature cards pass 23 ordinary
UI gates each and retain all 29 native layer resources, saved members and full
exported pixels exactly. Root inspected the full-size pristine and edited cards.
The original-trigger cancellation smoke exits 130 with HOLD and retains 34 clean
post-exit observations. The refreshed source closure contains 2,935 files and
70,417,645 bytes.

All three builds and their mode inspectors pass. Standalone and hosted bundle
checks pass. Agentic's Agent Run aggregate exceeds its budget by 105.15 kB gzip.
Seven lint errors, one documentation section-map failure, six UI-contract findings
and four comment findings match the e94 baseline exactly, with zero new findings.
Changed-file lint, import boundaries, agent parity and automation checks pass.
The native replay records existing Canvas font-stretch percentage and Apple
metadata warnings separately from its zero page/console errors.

Failed fixture, UI-layout and runner attempts remain preserved. The ten-case
Levels runner failed final relative-path bookkeeping after its completed case
checks. Separate verifier/root identity audits pass. The first integrated native
runner accidentally classified warnings as errors. Its failure remains retained,
and an independently reviewed severity-only correction precedes the wholly fresh
passing pair. Source files, source PSDs, licenses and detailed artifacts remain
private under psd-track-20261107 in Photo Editor Research.

Whole-job folder candidate 6b9c45b86 remains private. Its 72-output OPFS and disk
adapter trials match the CLI, with corrected phone controls. A real external-folder
trial is held at the Chrome extension file-upload permission, before source
selection. This source slice excludes that candidate. The next authorized round
targets marketplace image quality, bounded task admission, ordinary correction
and return to the same batch, and exact selected export. Image generation may use
OpenAI as a fallback for Gemini limits under existing authority and capacity.
Planning, reasoning and harness control continue through Codex CLI.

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

### Native editing release candidate (2026-11-08)

The first release candidate combines exact native text history, completed-publication
recovery, per-layer Smart Object preview export warnings and worker cleanup. It
keeps the later marketplace correction and broader PSD compatibility work separate.

Task Stop claims its generation before notifying subscribers, so reentrant or
throwing observers cannot restart teardown. Startup preserves a queued direction
through reference preparation. Critic inspection checks the allowance on the actual
request, including a repaired request, before collecting more evidence; exhausted
review retains the prior useful candidate and an accurate limitation. Fringe
diagnostics distinguish permission from a real object edge. The menu dependency
and Python wrapper repairs preserve existing behavior and program-space limits.

The consolidated focused run passes all 769 tests across 44 complete files,
including every file that failed the first full release gate. Fixtures now exercise
the existing reconciliation, deadline, capability and crop contracts. Exact call
accounting, preservation and cancellation checks remain; native Base64 behavior is
tested in Chromium and fallback decoding in Node. This evidence does not establish
downloaded-PSD font compatibility or growth beyond cropped text sources.

Wide Start screens place the two batch launchers side by side, preserving their
44 px targets and narrow-screen stack. This keeps Create a Project fully visible
at 1280 × 560. The five-context census passes without changing its baseline;
both phone Start captures remain byte-identical to the preceding run. Related
verification passes 157 tests, and the fresh build stays within every existing
bundle budget.

Fresh native preparation and verification on 727809a72 take 50.225 and 50.066
seconds. The landscape and square cards complete all 46 ordinary UI checks,
including separate text, detail and marker edits, Undo/Redo, and saved-project
reopen. Their combined UI trial takes 91.481 seconds and closes its owned server,
browser profiles and temporary source copy naturally. Original inputs and all
tracked source files remain unchanged. The preceding full gate passed 25,556
unit tests and 496 browser tests before exposing the now-corrected Start clipping.

### Layered native editing integration (2026-11-08)

The published release combines scene-preserving Replace Contents with clipping-aware
layer insertion, stable compositor sampling, and eligible point-text growth and
Fit. These changes aim to keep surrounding layers, native history, text anchors,
and visible compositions intact during ordinary revisions. Embedded-original
retention and native-v7 archive work are outside this candidate. The combined candidate passed quick verification (10,591 tests, 19 existing
skips), 27 supplemental browser tests and 14 real-input process checks. The
working-set trial completed 46 ordinary UI checks, 29 resource checks and 16
exact attributed PNG comparisons. Point-text review covered 44 images,
including 20 glyph oracles and a native second edit with Undo. Replacement
preserved the
scene and native reopen; its first run stopped during a second revision with the
Inspector open, and a separate continuation completed that revision with exact
Undo/Redo. Independent visual review accepted both prescribed raster replacements
and the restored prior artwork, including the surrounding scene and texture. The
published 37062 release passed its full gate: 25,640 unit tests, 105 skips,
214 default and 282 Agent browser tests, five viewport checks, bundle budgets
and a dev boot. GitHub Actions budget limits block remote CI and deployment;
this is not a code-test failure. The continuation does not change the earlier
run’s failure or establish embedded-child or Photoshop fidelity.


### Native original-source retention integration (2026-11-08)

The candidate retains supported embedded Photoshop originals as inert provenance
in native version 7 archives and bounds replacement verification memory. Editing
a preview does not edit the embedded child; older builds may not open version 7.
Quick verification passed 14,407 tests across 1,009 files with 51 skips; the
source-pin check passed 15 real-input tests without skips. A default build took
23.179 seconds and passed unchanged bundle budgets (boot 645.82 kB, install
1458.28 kB). An earlier caller run with explicit false environment flags failed
and remains a diagnostic; it did not require a product fix.

A bag trial retained a 359,568-byte original with one binding through two edits,
Undo/Redo and two version 7 reopens; 13 attributed PNG comparisons were exact.
The previously refused 1,238 × 2,124 pouch replacement completed two edits,
Undo/Redo and initial/final reopens in a 218.835-second verification workflow.
Its 877,049-byte original had two bindings. The recorded document estimate was
386,752,289 bytes and retained history grew from zero to 105,180,480 and then
210,360,960 bytes; the 1 GiB limit was unchanged. These figures are neither a
peak-memory measurement nor isolated operation latency. Saved archive and
mechanics and prescribed reflection visual review passed. The flat-color
reflections remove mirrored print and are not finished client artwork.

A wedding composition passed two preservation cycles in 36.381 seconds, with a
708,353-byte original, one binding and 16 independently exact archive RGBA
resources. The first harness run failed on fresh style IDs; the retained second
run normalized only those IDs and included negative controls. Its gray block was
an opaque fixture under an existing overlay, not a useful client revision. These
trials do not establish embedded-child editing, independent Photoshop fidelity,
model-directed task success or broad memory capacity.

The owner paused the improvement goal and explicitly approved this release using
the completed focused verification. The full gate was interrupted during unit
testing; its partial results are retained and are not a full-gate pass. The
actual `npm run dev` boot returned HTTP 200, then closed its owned process and
port cleanly. The release closeout changes documentation only after the tested
source; further improvement work remains paused.

### General-image harness cleanup (2026-11-11)

Three research options that saved-wave evidence had already rejected were removed
from the general-image harness: the controller's open-tell ledger and the planner's
tell inventory, the selective and protect paste modes with their replay script, and
the image service's drift-correction apply switch (drift is still measured). The
collateral gate keeps its box helpers in `targetBoxes.ts`. The six mask-composition
golden hashes are unchanged.

When the worker's identity check is ready, the Ask panel now also enables relaxed
accept: a revise verdict with no critical or major finding ends the task. The
identity check still vetoes an accept. This rests on the 2026-11-06 live run that
delivered 11 of 12 tasks without a hard-check failure; no new live wave was run.

The `--planner-provider gemini` launcher option stays. The working-set source pin
was refreshed for the nine affected files and one added file. The native-originals
visual review was not repeated; none of its code paths changed. Focused evidence:
controller and worker suites 2,278 passing, `verify:quick`, `docs:check`, and the
working-set suites. The full gate was not run.

### General-image harness code review (2026-11-11)

Four read-only reviews (controller end paths, prompt contract, provider adapters,
worker service) produced about thirty findings. Each was checked against the code
before any change; the ones below were confirmed and fixed with a covering test.

- **Delivery on failure.** A planner request or worker status check that fails
  while a checked candidate exists now ends the task as partial and hands that
  candidate over (`provider-unavailable` joins the delivery reasons). A best-of
  batch with no accepted rendering delivers its best checked result instead of
  nothing. An identity check still pending at the hard deadline now refines the
  delivery when it settles; the epoch moved after the follow-up captured it.
- **Latency.** The identity check starts beside the critic review instead of after it.
- **Worker lifetime.** Retired task ids were kept forever and counted against the
  128-task cap, so a worker refused every task after its 128th. The remembered ids
  are now bounded by eviction.
- **Crash reporting.** A program that kills the interpreter (exit above 128 other
  than 137) is reported as a program error, not an unavailable runtime.
- **Identity-check readiness.** The status no longer reports ready after the
  segmentation child was stopped. The child is still not respawned; that remains
  the documented rule in the local setup guide.
- **CLI planners.** An executable that differs from the pin is refused with its
  size, path and how to approve it; `--planner-executable-profile` approves a
  build for one worker run.

Reviewed and left: respawning segmentation after a cancel (documented choice), a
superset response schema for cache stability (needs a live comparison), retries
for transient provider errors, per-attempt usage limits for the Claude CLI, the
legacy helper-first prompt switch, and the duplicated CLI adapter code. No live
wave was run; the full gate was not run.

### General-image harness capability round (2026-11-11)

Two further read-only reviews mapped what the planner can do and how candidates are judged. Confirmed findings were
fixed with tests; the contract addition is specified in [`.codex/gia-region-mask-experiments.md`](.codex/gia-region-mask-experiments.md).

- **Region masks for programs.** An experiment could receive one region mask and was clamped to it, so
  `add_contact_shadow` could not be given a subject and a floor. An experiment may now name up to three task regions,
  each delivered as `images["<regionId>"]`. In the toolkit container the helper then shadowed 4,692 floor pixels and
  no subject or wall pixel.
- **Target-job helpers.** `measure_product_frame`, `fit_product_to_frame` and `recolor_to_target` ship as source
  preludes. In the container at 1600 px, fit reached 0.849 fill, centred on pure white; recolour moved a CIEDE2000
  distance of 40.3 to 0.57.
- **Relaxed accept on repairs** compared the wrong area: finding boxes are fractions of the frame and the change test
  read them as pixels, so it looked at one corner pixel. They are now converted.
- **Provider handling.** One resend after an OpenAI 429 (nothing was billed); every other failure stays single-shot.
  Claude CLI usage is bounded per attempt instead of summed across retries. A check that could not run is no longer
  described to the planner as an identity change.
- **Prompt.** The planner was told not to import packages while the catalogue's own example needed SciPy; the
  guidance now says NumPy, SciPy and Pillow are available.

Reviewed and left: a per-call timeout for API planners (a test pins the task-deadline bound on purpose), reordering
the delivery rank (persisted and pinned), skipping the critic after a failed identity check, exposing the marketplace
checker and exact-size export to the agent, and the legacy helper-first switch (the runner's critic bench still uses
it). No model was asked to use the new branch or helpers, and no live wave was run. The full gate was not run.

### General-image harness round 3 (2026-11-11)

- **CLI planners, exercised live.** One frozen placement task ran end to end through the Codex CLI twice at no metered
  cost: one run was pixel-exact against the oracle, the other was accepted by the critic with a pixel off. The Claude
  CLI could not be exercised: the standalone CLI on this Mac reports an expired sign-in. The adapter now labels that
  case and the worker prints what to do, instead of a bare provider refusal.
- **Wasted call.** A best-of batch with no accepted rendering no longer dispatches the variant selector.
- **Gemini planner.** Starting a worker with the Gemini planner now warns in the last three weeks before its reviewed
  prices expire (2026-12-01), after which its turns are refused.
- **Qualifier receipt.** The live single-task receipt now carries the stop reason, summary and each candidate's review.

Read and left as deliberate: no refund for a model turn refused with no receipt (it may have run), the quarantine after
a failed container create, and the planner's program diagnostics (the planner already receives class and line).

### General-image harness round 4: live runs through the Codex CLI (2026-11-12)

The first round measured against a real planner. Each task ran through the production controller, worker service,
toolkit sandbox and, where stated, SAM 3.1, with the Codex CLI as planner and critic at no metered cost.

- **A shipped defect, found only by running it.** The multi-mask experiment from the previous round failed at the worker
  every time: the runner parses its request again, and the mask handles were still on it beside the mask assets. A
  planner used the feature as intended on one of the owner's composites and spent 15 experiments on refusals. Fixed; the
  service test now parses what the runner receives, and fails on the old code.
- **Swatch recolour.** The planner called `recolor_to_target` on its first step. The first version clipped 39% of
  pixels and the critic rejected a result that measured 0.34 from the swatch. The helper now treats shading as a
  luminance ratio: same task, CIEDE2000 38.6 to 0.02, no clipping, accepted in 3 calls and 47 s (before: 6 calls, 109 s,
  ended partial).
- **Marketplace framing.** `fit_product_to_frame` was used on the first step and accepted: 0.85 fill, centred, pure
  white, 3 calls, 50 s.
- **Contact shadows on a real composite.** With segmentation the planner passed three mailbox regions to
  `add_contact_shadow`. It kept choosing a softness of 4 px, which three runs in a row judged imperceptible, then rewrote
  the shadow by hand (5 to 8 calls, 154 to 283 s). One sentence of tuning advice in the catalogue, to leave softness at
  its default, gave two runs accepted on the first attempt in 3 calls and 71 to 80 s.
- **`automation:image-worker:live-task`.** The script used for these runs is now a tool: a PNG and a goal in, the
  delivered PNG and a receipt of every step and refusal out.
- **Worker log.** `GENERAL_IMAGE_WORKER_DEBUG=1` makes the worker name the cause of a generic failure on stderr.

These are single tasks on one synthetic scene and one composite, not a wave: they show the paths work and what a planner
does with them, not an acceptance rate. The helper's default strength was left alone; its tests cap it on purpose.

### General-image harness round 5: real composite, recolour and framing (2026-11-12)

Run on one of the owner's composites with SAM 3.1 and the Codex CLI until that CLI reached its usage limit; the last
two changes were then measured offline on the same photo with real SAM masks and in the toolkit container.

- **Recolour keeps details.** On the real photo `recolor_to_target` hit the swatch on its first step (CIEDE2000 0.06)
  but tinted the white number plates and locks, and the critic called that a preservation regression three times (19
  calls, 532 s, delivered as minor). The helper now recolours a pixel in proportion to how much of the surface's own
  saturation it carries, so neutral details stay. A first threshold on chromaticity distance kept 30% of the object;
  the saturation-relative one keeps 2%, the plates and locks.
- **Recolour reaches the edge.** A segmentation mask stops a pixel or two short and leaves a rim of the old colour. The
  helper now grows up to 2 px, and fills holes, into pixels that are plainly the surface's colour and nowhere else
  (5,992 pixels on the photo), and feathers after growing.
- **Framing drops the contaminated rim.** `fit_product_to_frame` pulls the mask in one pixel by default; a real run
  had needed a third attempt to clear an edge fringe (14 calls, 387 s, accepted).
- **Clear refusals.** A Codex CLI at its usage limit now says so once, as the Claude CLI does for an expired sign-in.
- **Live-task receipts** now save every candidate image and record what a refused step asked for.

Not measured: whether the detail and edge changes make the critic accept the recolour on the first attempt. The Codex
CLI ran out before that rerun; the visual check is the before/after render of the same photo.

### Image engine sets and project look review (2026-11-21)

Landed at `2c01a0ecb`. The engine relights locker contents locally before a scoped paid fallback, checks that overlay
removal preserves the underlying structure, and can deliver early when a streamed local draft passes review. Both
bench judges receive native preservation crops. Collection starts with one photo and can run up to four after
**Continue**. Ask Set prepares separate drafts under one confirmed allowance with task-bound whole-photo approval.
Project looks carry sample and size choices into Proof and Apply, retain earlier checks by batch, renew Teach
sharing consent when samples or recipient change, and export the confirmed saved scope. Idle grid preparation is local.

Integration recorded 14,120 unit passes across the broad run and the isolated mailbox rerun, 22 guard probes,
169 Python tests and 83 browser tests. Static, production bundle and chunk checks passed. Spend was $0.

### Editable Ask sets and local image repairs (2026-11-21)

Landed at `5a4f3c4db`. Ask Set uses the single-photo Keep path for native adjustments, editable compositions and
region-locked raster edits. A configured Gemini-to-OpenAI fallback requires a new request, fresh consent and a
sufficient allowance. Local branches can use read-only scene and protection masks within a bounded edit. The engine
improves pane separation and shelf contact, mailbox shadow cleanup, composite seams and silver handle rims. The
landing gate runs the five real-catalogue cases serially when their inputs change, in full and fallback runs,
and in explicit `--only editor-unit` reruns. Changes to Git-ignored catalogue photos require an explicit
editor-unit or full run. ADRs 0165–0178 record the decisions and their integration status.

Integration recorded 7,033 scoped unit passes, all five serial catalogue cases, 11 guard probes, 184 Python tests
and 60 Chromium spec cases. Static, production bundle and chunk checks passed. Ask Set preview wrote zero History
entries and Undo restored all 12 photo composites byte-for-byte, including four above 12 MP. Two closed project
photos also restored their prior editable versions. Spend was $0.

### Local logo removal, editor tools and folder workflows (2026-11-21)

Land7 landed at `ced2df810`. Ask drafts small logo and watermark repairs on-device and keeps an editable
repair layer. Explicit image-engine requests and glass reconstruction open sharing review before sending.
The editor adds selected-pixel copy, reference color matching, background replacement, contact shadow, local
edge refinement and new adjustment-layer shortcuts. Projects can link a folder on import, resume grid Cull
at the last photo, and export the visible scope with a format and a receipt.

Static, build and bundle checks and 472 fresh-page import orders passed. The broad unit run and isolated
rechecks established 28,091 distinct passes, including 1,041 image-runtime and 2,393 worker tests. The Python
helpers passed 193 tests and all 74 requested browser cases passed. A 16 MP marked shop photo kept in one
History step and Undo restored the exact composite. The native crop retained faint lettering. Reference color
matching and background replacement passed exact Undo on real photos, with small floor patches by the soles in
the replacement result. The folder walkthrough exported all 200 linked photos successfully. Spend was $0.

### Ordered Ask drafts and broader engine benchmarks (2026-11-21)

Land8 landed at `06114bb67`. Ask shows supported steps in order, takes follow-ups on a named step and keeps
the local draft available while unsupported steps get a separate sharing review. Standalone logo repair keeps
its own on-device proof. The benchmark adds managed worker readiness, everyday edits, a difficulty ladder and
follow-ups, with dispatch stopping on billing or quota refusals while started calls settle. The 13 hard task
definitions remained byte-identical to land7.

Static, build and bundle checks and 472 fresh-page import orders passed. The merged unit run passed 9,058 tests
and the worker's 2,393 cases passed across two runs and focused retries. Ask passed all 92 follow-up checks and
all 38 browser cases across a run and resume. The 20-request real-photo walkthrough included a 12 MP photo kept
with one History entry and byte-exact Undo at both desktop sizes. Spend was $0.

### Full-project Apply, Review and catalogue delivery (2026-11-21)

Land9 merged in `80eb31368`, with final main pins at `8872a87ea`. One Apply processes the full selected scope
in ordered windows and opens one Review. The `run-project-look` automation command has its own 256-photo
request limit. Review has sticky navigation, a smaller-results filter and a focused Undo All receipt. Saved Looks
can open Teach a Step or re-teach a saved step. Storage refusals preserve completed work, including successful
folder exports if the CSV cannot be written. Catalogue export adds presets, a filename plan and resume.
The [saved-look CLI](docs/manual/saved-look-cli.md) adds dry runs, JSON summaries, exit statuses and verified resume.

The Chromium rehearsal at both desktop sizes used 300 linked copies of three 320 × 320 shop photos. Apply
took 59.7 s and prepared 300 drafts without changing the saved photos. Keep All took 144.6 s and saved 300
versions. Undo All took 87.5 s and restored all original handles, version lists and file hashes. Catalogue
ZIP delivery took 4.2 s for 300 JPEGs and 300 CSV rows. The run saw zero page errors or cross-origin requests.
The CLI planned 142 photos, delivered 47 output pairs, flagged 95 for review and verified resume with zero
provider requests or spend.

Static, build and bundle checks and 466 fresh-page import orders passed on the landing branch. The report
records 3,293 scoped unit cases across runs and focused retries, 18 browser cases and passing storage and
publication guards. Both engine policy folders passed with 1,041 runtime and 2,389 worker tests.

### Land9 reconciliation with main (2026-11-21)

Land9b merged the land7 revision into the land9 branch in `35b11df3e`, retained the stricter folder picker and
grouped Cull assertions, and refreshed pins in `d2a149c01`. Both commits are in main through `80eb31368`.
The reconciliation passed static, build and bundle checks, all 472 fresh-page import orders, 1,041 runtime
tests and 2,393 worker tests. All 3,295 scoped Vitest cases passed across runs. Each full invocation left a
different CLI timeout that passed in a focused retry. A single all-green scoped invocation was outstanding at
that revision. Browser proof covered production chunk imports.

### Save to Projects, keyboard navigation and earlier drafts (2026-11-21)

Land10 integrated its six branches at `ccdcfa8be`. Land10b reconciled them with main at `c800c52e8`. **Save to Projects** saves
an editable standalone photo locally and updates the same photo on later saves. **Save Project File** remains
the archive action. **Export Image** names the configurable export. Project photo grids and Cull support
keyboard navigation, Ask returns focus to its composer after Keep and Undo, and on-device background drafts
preview before the full mask is refined at Keep. Editor chrome and the image task load on demand. Resize refits
the canvas, notices follow their History entries, and file and project refusals say what to try next.

The branch passed 14,517 editor tests, 1,041 runtime tests and 2,389 worker tests, plus static and standalone
production checks and 476 fresh-page import orders. At both desktop sizes a 2830 × 4245 photo reopened after
Save to Projects and reload. Independent white-background, recolor and exposure requests previewed with zero
History writes, kept in one step and undid exactly. The chained run after Undo either missed the next draft or
changed its composite hash. The reviewed cap recolor tinted the contents and label, and it took 50 forward Tab
presses to reach Ask from the reopened editor. The walkthrough recorded zero outgoing requests and $0 spend.

Export decisions passed five legacy browser cases and paint/warp passed ten. The documentation screenshot
journey reloaded before the Pro dock check, RF2 geometry was interrupted, and the scheduler declined the
remaining suites after retirement. Hosted and agentic builds and integrated cold-start timings remain unverified.

### Ask drafts, project looks and faster batch Keep (2026-11-21)

Land11 merged in `ecc445d01`. The optional engine shows progress, elapsed time and Stop. Reconnect keeps
the request and opens Send review with fresh sharing choices. Ask adds local square framing, editable contact
shadows and typed draft adjustments. Ask Set clears stale guidance after Keep, restores exact editor and
Library state on Undo, and can save compatible kept framing as a Project Look after the person accepts three
passing samples. **Need a check** adds J/K navigation, CSV and a targeted point cutout retry. Saved Looks can
match exposure and white balance to a reference and add a contact shadow. The CLI adds opt-in smaller frames,
grouped exceptions and verified selective resume. **Keep All Ready** prepares several photos before ordered
publication and recovers an interrupted publication from its durable record.

The integrated proof recorded 18,759 scoped unit passes and 484 fresh-page chunk import orders. At both desktop
sizes, local Ask drafts took 170–642 ms on five photos, including a 14.82 MP original. Draft and follow-up left
History empty, Keep added one entry, and Undo restored the original pixels. The browser used a mocked worker
with $0 spend. Crash probes preserved one published photo and five originals. The lane measured 49.19 s to keep
154 linked photos, above its 25 s target.

### Engine live delivery and editable catalogue drafts (2026-11-21)

The engine merge `12f52fb9a` followed a passing live check on `60aa4b2a6` after the earlier crop-schema and
preview-limit failures. Eight qualified workers returned eight selected drafts with zero request refusals,
transport losses or stranded holds. One paid edit settled at $0.054298. Both badge repeats passed all rubric
checks. Glass and recolor remained partial, and the check produced no qualified paid glass edit.

Land12 merged in `7d40b4173`. Ask adds exact square crops with editable masks, reuse across open photos and
local mark removal that protects lettering. Project Review adds **Keep Again**, clearer size holds and a
section-wide **Logo Detail** view. Teach a Step puts suggested samples first and supports replacing a sample
by keyboard. Saved and linked versions use the same linear-light resize, and matte compositing in the 8-bit
and 16-bit writers also runs in linear light.

Land12 recorded 22,107 unit passes and 484 fresh-page import orders. Four browser-checked Keeps each wrote one
History entry and undid exactly. Project Undo restored all 40 photo records after Keep Again. The export
comparison found lower median RGB error on ten downscales and exact white for every clear test pixel.
The shoe cutout halo and bright fringes around protected lettering remain open.

### Browser suite retirement, catalogue delivery and export quality (2026-11-21)

Land13 ended at `7b621baf8`. The Playwright suites and UI census were removed. The saved-look CLI can author
looks, package verified outputs under SKU names, and open the results and holds as an editable Local review
project. Export adds full-chroma JPEG at high quality, lossless WebP, fixed square batches and bounded
downscaling, and preserves eligible PNG bytes when no conversion is needed. The evaluator checks the selected
routes and records matched reports with refusal and ready timing.

The original scoped gate was red. The corrected framebuffer assertion and focused retries produced assembled
proof of 30,692 passes across all 2,499 selected files, with 490 fresh-page chunk import orders checked.
At both desktop sizes, Chromium exported a 12.96 MP source in JPEG, PNG and WebP. The CLI reproduced a
40-file catalogue ZIP byte for byte and opened a 142-document review with 102 holds. Tagged-import alpha,
cross-browser export quality and release-wide verification remain open.

### Teach a Step review and parallel engine evaluation (2026-11-21)

Land14's tip `0786cbb18` is in the integrated history. Teach a Step improves its mask overlays and
colour-matched legend, uses the held step's output to choose the default step type, and names the connected
recipient in the sharing choice. The evaluator can run a configurable worker pool behind its loopback router, shares
reservations across processes, and accepts the controller's synchronous Stop. The commits add tests for
budget races, worker recovery and stable report ordering. The land14 integration receipt was unavailable.

### Engine photo checks and gentle Ask adjustments (2026-11-21)

Land15 ended at `bac73efca`. Required photo checks determine when the preview can be kept. Model review can
still be pending. Measured defects can send the affected crop back for repair and appear in the draft verdict.
Coordinated Ask edits preserve gentle exposure and warmth amounts as editable adjustments. The evaluator stops
filtered as well as full runs if a reported edit charge exceeds its reservation.

The combined suite passed 14,644 tests, and all 490 fresh-page chunk import orders passed after isolating the
pixel worker's math imports. In Chromium, K was blocked during the required check, Keep wrote one History
entry while model review was pending, and Undo restored the original. A 15.05 MP photo kept +0.12 EV and
+16% warmth as editable effects. The live check delivered ten drafts with verdicts and settled $0.163244 across
three edits. Both badge trials passed. Glass, mailbox text and recolor still failed the visual rubric.

### Large linked catalogues and Culling (2026-11-21)

Land16 ended at `876700b78`. Apply, Keep and Undo reuse revision-checked project reads. Library v11 moves
eligible linked file handles out of the main project row on the next write, and Apply bounds its worker pool
by renderer memory. Culling mounts the visible part of the filmstrip and loads it when Culling opens.

In Chromium on Apple Metal, 500 linked photos reached Review in 125.35 s. **Keep All Ready** saved 155 results
in 14.97 s and left 345 for review. **Undo All Kept** restored all 155 in 12.31 s. All 500 file links and
thumbnail digests matched the originals, with zero saved versions left. A renderer kill during the second
publication preserved the first Keep and left the interrupted photo unchanged and marked uncertain. The
browser run used photos up to 2.682 MP. The lane passed 2,917 catalogue tests and 492 chunk import orders.
