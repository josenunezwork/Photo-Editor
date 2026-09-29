# Build Plan & Milestones

This file tracks current work and recent outcomes since 2026-09-11. Earlier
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

# Recent rounds (since 2026-09-11, oldest first)

## PERF1 — the performance dimension: heavy kernels off the main thread (2026-09-11) ✅

The GR1/GR2 grades both held Performance at B+, naming synchronous CPU kernels as the blocker and
adding two PLAUSIBLE, explicitly unmeasured concerns. Three Opus lanes; all three merged cleanly.

**Worker output routing (the unblocker).** A prior round stopped here rather than ship a guardrail
violation. Vite bundles workers through a separate `config.worker.rollupOptions.output` that this
repo never configured, and — the detail that made it dangerous — the repo config is *spread over*
Vite's defaults, so configuring fewer than all three filename kinds silently leaves the omitted one
on `assets/`. The lane reproduced the violation rather than asserting it: a throwaway worker
importing the 22 kernels shipped **14.30 kB into install-precache with the gate reporting OK**, on
2.99 kB of headroom. It also established that **worker bundles duplicate rather than relocate**, and
that a dead worker reference still emits and precaches. Reuse of `whole-layer-filters-lazy/` was
assessed first and declined (the worker pass has one filename policy for every worker in the repo,
so reuse would route a future decode or segmentation worker into the filters' directory). New
`worker-lazy/` root, registered in all four places, two independent gate arms — configured patterns
and real emitted `new Worker(...)` references — with zero budget movement.

**The migration.** `deferHeavyWork` painted a spinner across two animation frames and then ran the
kernel synchronously, so 22 filters each froze the tab for the ~2e8-iteration budget the registry
admits by design. Measured, dev build, M-series:

| Filter | Before (longest block) | After (longest gap) | Frames during |
|---|---|---|---|
| Non-local means denoise 2048² | 1747.3 ms, 1 frame | 17.9 ms | 219 |
| Anisotropic Kuwahara 4096×3072 | 857.6 ms, 1 frame | 68.0 ms | 107 |
| Total-variation denoise 2048² | 661.8 ms, 1 frame | 23.6 ms | 82 |

Cancel during a running NLM kernel settles at 213.7 ms against an 1834 ms full run, exactly once.
Cancellation is `terminate()` and a generation bump, never a message — a cancel message cannot be
read by a worker whose event loop is occupied by a synchronous kernel. The publication fence
compares the exact document **object**, captured revision, layer, compositor and bridge identity, GL
health, worker generation and `hasActiveRasterEditSession`, because the store's resource-only commit
cannot apply its exact-predecessor check after GPU mutation — the fence must prevent the upload, not
rely on rejection afterwards. A source-level test asserts no `await` exists between the fence and the
checked transaction.

**No budget was retuned.** The naive migration measured 351.79 / 351.00 kB — red by 0.79. The lane
removed duplications it had introduced (a worker-local defaults table, then 22 label/toast strings to
a main-thread catalogue, then parameters resolved at the boundary) to reach **350.47 / 351.00**, with
`whole-layer-filters-lazy` gone from the main graph and `worker-lazy` at 13.20 kB.

**The two PLAUSIBLE items, split by measurement.** The image probe was *rejected*: an `<img>` load is
3.7–49 ms against a 240–727 ms decode, ten loaded 8000×6000 images added 20 MiB RSS (the encoded
size, not rasters), and `img.decode()` never settles while hidden — Chromium parses the header and
rasterises at paint, so no pre-admission decode happens. The proposed header-parser fix was also
found to be a correctness hazard: EXIF orientations 5–8 swap dimensions, which would produce wrong
admission decisions. `open.ts` untouched. The FBO pool was *confirmed*: driving the real compositor,
10 idle document-sized framebuffers hold 240 MiB at 2048×1536 and 960 MiB at 4096×3072, and one
measured session sat at 966 MiB idle. Now bounded by 256 MiB LRU byte eviction with a 128-acquisition
reuse window, because re-creating one 4096×3072 target costs 0.63 ms and a frame needs ten — a naive
byte cap would have cost ~6 ms/frame. Steady state: 200 acquisitions over 20 composites touched 7
framebuffers and created none.

**Found by running the real app.** React 18 StrictMode's dev mount/unmount/mount left a teardown flag
set, so every filter refused with "the active document changed". No unit test would have surfaced it.

**Verification.** `npm run verify` exit 0 · full serial Vitest **17,418 passed / 0 failed** ·
Playwright default **148** · agent-run **235** · agentic **24**. 24 lane mutations (23 red, one
equivalent mutant disclosed with its both-arms neutralisation shown red) plus orchestrator audits of
the cancel-terminates guard and the FBO byte eviction; all restores byte-identical. One regression —
a stroke changing GPU pixels without advancing the revision — is proven **structurally only**;
`strokeRef` could not be driven from the automation bridge and synthetic pointer-drag is a known
blind spot. Landed by fast-forward.

**Follow-ups recorded at the PERF1 handoff.** `MANUAL_CHUNK_SOURCE_PINS` still pins `whole-layer-filters` to the registry and
its 21 kernels, but the main build no longer emits that chunk — the pins are inert and an owner may
retire them. `wholeLayerFilterActions.ts` carries a stale comment claiming the chunk is
install-precached. Parameterised photo actions still return `invoked` rather than `completed` through
`runEditorCommand`, which is why only `editor.image.equalize` could be measured end-to-end headlessly.

*Status note (2026-09-12):* `wholeLayerFilterActions.ts` now describes Worker
execution correctly. The exact chunk pins remain in `vite.config.ts`; this
editorial cleanup does not remove them or claim a measured bundle improvement.

## PERF2 — the performance re-grade's findings, verified then implemented (2026-09-11) ✅

A single-dimension Performance re-grade of `e3eca540` held the grade at **B+** and returned ten findings.
All ten were independently verified and adversarially reviewed before any code was written (45 agents:
one reader per finding, then three refuting lenses each — is the defect real, would the fix break
correctness, is it worth doing at all). Nine survived; implementation ran as four waves of Opus lanes in
isolated worktrees under verified file-ownership lists.

**Why the verification pass mattered.** It killed one finding on merit and corrected two others. Autosave
(F3) is real but was measured at ~40 ms on a typical document and ~0.3–0.6 s only on the largest document
the recovery budget admits, fired at most once per 2.5 s after editing stops — and the fix is impossible as
specified, because **no sound "these pixels are unchanged" predicate exists in the document model**:
`bumpRevision` replaces only the wrapper, so a brush stroke leaves every `Layer` object identical while a
rename does the reverse. The authors already elide the readback everywhere they can prove it sound, and a
test pins their refusal to trust `revision`. The pass also found the grade had *overstated* the wand's
computation rate (omitting the rAF/dedupe/in-flight bounding that exists) while *undercounting* its bytes
(156 MiB claimed, ~252 MiB real).

**Measured outcomes.**

| Finding | Before | After |
|---|---|---|
| Content-aware scale enlargement (`1000²→4096×1000`) | 2.89e9 pixel visits, **40.4 s** | 4.26e7 visits, **0.53 s** |
| Idle overlay, editor untouched | 40 full-canvas clears / 40 frames | **1**, settling to 0 |
| Obsolete idle FBO set after size churn | **2,198 MiB retained indefinitely** | 255 MiB, trimmed 15 s after last use |
| Whole-layer filter Cancel clicked pre-admission | silently ignored, full cost paid | honoured; 1 readback, ~96 MB, 12 M pixel visits avoided |
| Match Color scratch at 4096×3072 | 480 MiB (ceiling 4 GiB) | **0 MiB**, at +32 % wall time |

The content-aware-scale item was a correctness-adjacent bug, not a tuning miss: the working cap derived
from source dimensions only, so an enlargement past the source's long edge reached carving at full target.
Shrinks and in-cap cases are byte-identical (13,424,000 bytes compared, 0 diffs). Match Color is recorded
honestly as a **memory fix that costs time**, chosen because an unbounded main-thread 4 GiB transient is a
crash hazard; its budget constant is isolated if the owner prefers the old trade.

**Also shipped.** Clone bounded to the stroke's cumulative dirty rect with a preview-only wand readback
cache; both one-pixel inspections bounded (the eyedropper now follows the bounded-rectangle pattern that
already existed in the sibling merged branch of the same function); scan-resistant effect-cache admission;
stroke staging released and the mask backup billed at its real format; the duplicated image-dimension probe
removed; a startup-residency inventory added to the bundle gate.

**Deliberately not built, each with a stated reason.** PNG/archive encode offload (the win is ~20 % of a
minority of a `zlibSync`-dominated save, against a byte-exact encoder the project format depends on);
sparse brush coverage (changes the paint model's data structure, and constant-opacity accumulation and undo
semantics could not be preserved); autosave incrementality (above).

**Verification.** `npm run verify` exit 0 · full serial Vitest **17,494 passed / 0 failed** · Playwright
default **148**, agent-run **235**, agentic **24**. The corpus first went 1 red: the idle-FBO retirement
deadline gave the render callback a `nowMs` parameter, breaking a source-text delimiter in a test no lane
owned that searched for the literal `const render = () => {`. Re-pinned by declaration rather than by
signature, and proved still non-vacuous. One lane disclosed three of its own mutants as **equivalent and
therefore vacuous** rather than hiding them, and documented in the source which single arm is load-bearing;
another disclosed a surviving mutant (nothing pins that `CanvasView` uses `planCarveWorking`) and named the
contract test that would close it. The overlay lane established that a naive probe measures 0.002 ms and
would have said "do nothing" — Skia discard-coalesces consecutive full clears, and only a per-iteration
flush reveals the real 0.3042 ms/frame.

**Follow-ups recorded at the PERF2 handoff.** A `.contract` pin for the `CanvasView`↔`planCarveWorking` wiring; a `CHANGELOG` entry
for the user-visible content-aware-scale trade; `pngWriter.ts`'s header claims archives store entries
uncompressed while three callers pass `{ level: 6 }`, so archives re-deflate already-deflated PNG bytes;
`wholeLayerFilterRegistry.ts:70` cites `CARVE_CAP`, now renamed `CARVE_WORKING_CAP`. Non-Agent on-demand
sits at **350.51 / 351.00 kB** — 0.49 kB of headroom for whatever lands next in that root.

*Status note (2026-09-12):* HUNT1 corrected archive recompression; HUNT2 records
the existing `CanvasView.deferredPixelWork.contract.test.ts` wiring check; the
Unreleased changelog now describes the scale corrections. The cleanup round
updates the remaining `CARVE_CAP` comment to `CARVE_WORKING_CAP`. These later
changes supersede the corresponding historical follow-ups above.

## HUNT1 — a defect-class sweep, and the thirteen defects it found (2026-09-11) ✅

Rather than grade the codebase again, this round hunted the *shapes* that had actually proved real in the
GR1/GR2/PERF rounds. Ten independent lenses swept the tree blind to each other — wrong-dimension bounds,
swallowed user intent, retention without retirement, pixel math, toothless tests, doc-vs-code, error
swallowing, ordering/identity, declared-not-implemented, hot-path waste — calibrated with real examples
(the 40 s content-aware-scale cap, the Cancel that bumped a generation and ran anyway, the 131,072×
ICC retention, `typeof null === 'object'`). 21 unique candidates, adversarially reviewed by three lenses
each (is it real / can a user reach it / does it matter, defaulting to refuted when uncertain), then fixed
in thirteen mutually disjoint lanes that merged with **zero conflicts**.

**The best finding came from asking what the sweep could not see.** A critic was tasked with naming a
defect *shape* the ten lenses structurally miss, and it did: **inverse-pair asymmetry across a persistence
seam** — "the writer learned the new field, the reader never did." Every lens is single-site; here neither
site is wrong, and the defect exists only in the difference between their field sets, introduced by the
shape of a commit rather than a function. Its instance: crash recovery restored a `Document` with
`annotations === undefined`. The writer persists it (`sessionRecovery.ts` `cloneDocumentMetadata`), the
migration defaulted only `layers` and `layoutFrames`, `isStoredTiledSession` contains zero references to
`annotations` so a stale record is **admitted** rather than rejected, and `restoreTiledSession` never calls
`createDocument`, so none of its defaults apply. Eight consumers then call `.some`/`.find`/`.map`/`.filter`
on it unguarded — one optional-chaining the *document* rather than the field. Git shows the asymmetry
exactly: tiled-v2 shipped 2026-07-12; `Document.annotations` landed 2026-08-11 and that commit's entire
change to `sessionRecovery.ts` is the one writer line. **Restoring a pre-August checkpoint threw.**

The fix is the class, not the field: every omittable field is defaulted, and the new guard derives its
field list from `createDocument` **at runtime**, so a future `Document` field joins the sweep automatically
with no list to maintain. That lane also corrected this round's brief twice with evidence rather than
argument — `lutAssets` is already normalised on every load path (proved by it *passing* the totality sweep
against unfixed source while 12 siblings went red, which is what shows the sweep is not vacuously failing),
and `guides` is undefined-capable by type but unreachable because it shipped in the original writer. It
declined to default `colorSettings`, requiring it at admission instead, because inventing sRGB for a
document that had another profile is a colour-fidelity change — and wrote the resulting rule into both
files: *a field may be required only if it predates the format; anything added after must be defaulted*,
since rejecting an older checkpoint destroys it, a worse bug than the crash. Its root-cause note: the old
type asserted `annotations: Annotation[]` on data predating the field, "which is precisely why typecheck
was green over a crash."

**Also fixed.** Save Version wrote stale document metadata over freshly-captured pixels (data loss on an
explicit save, duplicated in the fallback dialog); Surface Blur bled hidden RGB from `alpha === 0`
neighbours — the fourth straight-alpha instance, narrowed by reviewers from the reporter's claim since for
0<alpha<255 the stored RGB *is* the genuine colour; selection fill read pixels before the busy yield; the
Agent Run publication map pinned every closed document; `closeBundle` fired on vite-node shutdown (the root
cause an earlier round only contained); the agent GPU budget charged effect-cache units by canvas rather
than layer pixels; region-mask refinement repainted the whole mask per pointermove; the inspector histogram
re-read the GPU every frame during effect drags; archives deflated already-deflated PNG bytes, contradicting
`pngWriter`'s own header; Quick Mask was announced as a lone radio option; and a disposed layer leaked its
`maskGenerations` entry.

**A whole GPU parity suite was proved to be doing nothing.** `lut3d.parity.test.ts` sat behind
`describe.skipIf(gl === null)` where `gl` was always null in the runner — it read as coverage and asserted
nothing, the same shape as the `fakeDecode` seam found in GR2. It now runs, which is why skips fell 33 → 32.

**Verification.** `npm run verify` exit 0 · full serial Vitest **17,574 passed / 0 failed** (+80) ·
Playwright default **148**, agentic **24**, agent-run **235**.

**Open — a genuinely intermittent spec, recorded rather than dismissed.**
`canvas-reply-project-rollout.agent-run.browser.spec.ts:340` timed out at 120 s waiting for
`Change Series Intent`. It passes alone in 11.1 s. Attribution was run rather than assumed: it also failed
once during the PERF round on a tree with none of these changes; the full suite passes on pre-fix `main`
(235) and on the fix tree when rerun (235). So one red on each of two unrelated trees, green on every
rerun — **intermittent, not caused by this round**. It is not filed as a known flake: a 120 s timeout that
only appears under suite load is either a real race in the app or a spec waiting on the wrong signal, and
it deserves its own investigation.

**Other follow-ups reported by lanes, not owned.** `resampleBilinear` (`src/lib/seamCarving.ts`)
interpolates all four channels straight with no premultiply, so oversized layers are contaminated before
Surface Blur runs — a fifth straight-alpha site. All eleven `clearRecoverySession` call sites discard its
new failure return, and `discardRecoverySessions` clears the UI list optimistically before the deletes
resolve, so a hard failure tells the user a record is gone and re-offers it next launch. A new
`DiagnosticCode` would be needed to report a failed discard.

## HUNT2 — confirmed defects with mutation-proven regressions (2026-09-12) ✅

The fresh hunt started from clean `main` at `c960b8a9`, with HUNT1 already included.
Independent read-only discovery and review covered the owner's ten defect shapes; each accepted
fix has a reachable production path, a counterexample, and a deliberately broken implementation
that makes its new guard fail. Full findings, historical writer/reader evidence, source restoration
hashes, rejected suspicions and command receipts live in
[`hunt2-confirmed-defects.md`](.codex/hunt2-confirmed-defects.md).

**Corrected behavior.** Bilinear resampling and seam insertion now interpolate linear-premultiplied
color while preserving exact source texels and hidden RGB. Recovery Discard waits for deletion and
retains failures for retry; its pending dialog exposes no ineffective Close control. Older Library
snapshots migrate missing annotations before either reader publishes them. Clear Recent Files
honors both IndexedDB and localStorage outcomes. Annotation gesture origins follow the lifetime of
their actual History commands through a WeakMap, preserving Undo after an intervening edit.
Cull uses a shared 96 MiB cache accounted by backing-buffer bytes, deduplicates loads, retires stale
requests, and handles StrictMode setup/cleanup correctly. Content-Aware Scale rechecks its exact
source after the busy yield and disposes a layer when History refuses publication.

These close HUNT1's explicit resampling and recovery-Discard follow-ups. The other automatic
`clearRecoverySession` callers were not changed without an identified false success promise.

**An additional artifact defect was reproduced at baseline.** The normal build and its existing
55 config/privacy tests were green while the separate privacy inspector rejected the worker map's
27 embedded application source bodies. The worker Rollup output now excludes sources just as the
main output does. Removing only that worker flag makes the new production-config guard fail.
Both rebuilt artifacts have 29 worker source paths and zero embedded bodies; privacy inspection
passes under their respective policies.

**Tests were tested too.** Restoring straight-channel interpolation, optimistic deletion, missing
migration, the strong annotation Map, missing cache fences or the worker omission makes the relevant
regression red. Review rejected a console-warning-only unmount oracle and a compile-breaking scale
mutation; the accepted replacements detect missing real cache disposal and a compiling identity
comparison defect. All fixed sources were restored byte-identically after mutation. No existing
test was weakened, no `eslint-disable` was deleted, and no gate budget or timeout was raised.

**Measured limits.** Ten 4096×3072 previews previously retained 480 MiB. The new settled-cache cap
is 96 MiB; the visible preview and already-started IO remain separate owners. Correct resampling
costs more: isolated 1000×1000 → 2048×2048 took about 40 ms with the old incorrect math and
290–301 ms in the warmed exact lookup implementation (409.67 ms in its first measured run).
The lookup matches all 2,852 bytes of the direct corrected comparison fixture. This is a pixel
correctness change, with no whole-operation speedup claim.

**Settled-source verification at `e195e91b`.** `npm run verify` exit 0; full serial Vitest
**17,614 passed / 0 failed, 32 skipped across 1,401 files**, 497.47 s; Playwright default
**148** (3.7 min), Agent Run **235** (7.5 min), shipped standalone **21** (1.9 min), agentic
**24** (1.6 min). Both artifact privacy checks pass. Bundle gates pass unchanged: boot
535.83/700 kB, install 1115.25/1126 kB, Agent on demand 637.14/642 kB, non-Agent on demand
350.91/351 kB gzip. The latter has only 0.09 kB headroom. Recovery also passed a real Chromium
smoke with injected IndexedDB deletion failures and a successful retry.

A worker-config edit landed on main during the first serial run despite isolated-checkout routing.
That provisional green run was discarded; the entire serial corpus was repeated on frozen source,
and all four browser suites then ran sequentially without edits. No final executed check remains
red. Existing skips and the explicitly empty/ungated provider cassette corpus remain distinct from
the completed checks; coverage instrumentation and billed live-provider evaluation were not run.
HUNT1's intermittent series-intent cases passed this full run, but their earlier mechanism remains
undiagnosed. All changes are local; no push or deployment was performed.

## PERF3 — application performance and cancellable exact scaling (2026-09-12) ✅

Implementation and final qualification are complete. See
[the measured performance record](.codex/perf3-application-performance.md) and
[accepted receipts](.codex/perf3-evidence/manifest.json).

Exact energy reuse makes complete Node seam helper calls approximately 2.3–3.4× faster;
cooperative Content-Aware Scale turns multi-second frame stalls into bounded CPU
slices while retaining exact pixels and History. The matched 1 MP action improves
from 3.90 s to 2.38 s through stable visible completion; longest frame gap falls
from 3.34 s to 75 ms. Corrected browser resampling improves 201 → 110 ms warmed,
without using HUNT2's incorrect old pixels as a target. PNG filter work is reduced
exactly, but full save/export gains are workload-dependent and smaller.

Cancellation, document/resource/epoch fences, byte accounting and exact History
publication are tested with mutations. The old CAS +1-revision confirmation bug is
fixed; retained witness receipts cannot pin retired command pixels. Real browser
cases cover odd/small/large/enlarged/shrunk inputs and inputs near the 16,384-pixel
dimension limit (not a newly qualified 512 MiB retained-byte ceiling), masked layers,
Undo/Redo, cancellation, Escape ownership, narrow layout and reduced motion.

No test-runner optimization, resolution/quality reduction, unsafe pixel cache,
budget increase, new WASM, provider transport or upload authority is introduced.
A shared CAS worker was rejected at the unchanged bundle gate. Atomic readback,
DP, recovery transfers and compression remain explicit bottlenecks.

Final executable source `c462b17d` remained byte-identical across all required gates:
`npm run verify` passed; coverage **17,658 passed, 32 existing skips / 1,404 files**,
with every unchanged floor satisfied; hosted functions **76/76**; browser suites
default **148**, Agent Run **235**, shipped standalone **21**, agentic **24**.
Both artifact privacy checks and all bundle/shape/WASM/install-precache guards pass.
Final gzip budgets: entry **209.54/340**, boot **537.46/700**, install
**1116.92/1126**, Agent **637.11/642**, non-Agent **350.94/351 kB**. The last
mechanical cleanup removes redundant worker-reachable wrappers, resolving the
prior 4-byte overrun without changing routing, pixels or a budget.

Cassette commands explicitly replayed no provider corpus; no live-provider or
deployment proof is claimed. Dedicated CAS VoiceOver, 200% zoom, coarsened-clock
latency and the 512 MiB retained-byte ceiling were not newly qualified. Earlier
failed attempts, corrected mutation-test gaps and surviving exploratory mutants
are retained in the performance record. No final executed gate remains red.
All delivery is local on `main`; no push or deployment was requested or performed.

## Code and documentation cleanup (2026-09-12) ✅

Revised maintained guides, all 28 manual files, and all 14 existing plan archives
for clearer wording and source-backed status. Historical headings, detailed manual
workflows, algorithm formulas, decisions, and evidence remain intact. Archive 15
now holds the completed September 8–10 rounds, leaving recent work and explicit
follow-ups in this live plan. Provider sharing and opt-in Cloud backup are described
separately; stale counts, status contradictions, and broken heading links are corrected.

The documentation checker now includes maintained root guides and every configured
index, and requires this plan to index all archives. Its 34 focused tests include
regressions that fail when root-guide coverage or archive-index coverage is removed.
Source cleanup also corrects a stale Content-Aware Scale cap comment; executable
editor behavior, algorithms, dependencies, and bundle limits are unchanged.

Integrated validation passed `npm run verify`, the complete serial unit suite
(**17,663 passed, 32 skipped, 1,404 files**), default Playwright (**148 passed**),
Agent Run Playwright (**235 passed**), and standalone privacy inspection. The
development servers booted for both browser suites. Final documentation checks pass.

The additional bundle check remains red under the tested Node 24 runtime and
reproduces on the starting revision; the matched-runtime results are recorded in
the open follow-up above. This is completion of the cleanup scope, not a passing
`verify:full` or release qualification. Coverage floors, live providers, hosted
services, and manual accessibility were not newly qualified. Work is committed
locally on `main`; no push or deployment was requested or performed.

Full decisions and validation evidence:
[cleanup record](.codex/cleanup-docs-20260912.md).

## UI and UX improvements (2026-09-12) ✅

Five independent implementation lanes improved Home, narrow editor navigation,
Layers, shared inputs/dialogs and phone controls, with separate review and
verification agents. Changes were integrated serially from isolated worktrees.
Open File now leads the Start screen; secondary actions stay compact on desktop
and readable on phones. Continue editing keeps all open documents in one row.
Tool Options exposes overflow navigation and resets its position on tool changes.
The compact Layers controls leave three complete rows visible at 1280 × 720,
compared with one before this round, while keeping active filters and recovery
focus understandable. Name dialogs open ready to type; numeric drafts preserve
external updates; narrow text-alignment choices and close actions remain reachable.

The full serial unit suite at `ebd1300c` passed **17,684 tests, 32 skipped across
1,407 files**, in 582.34 seconds. A later CSS layout fix in `faf62fea` passed all
**16 affected tests**; `npm run verify` was repeated and passed on that revision.
Default Playwright passed **149 cases** in 5.0 minutes, followed by Agent Run
Playwright with **235 cases** in 11.5 minutes. Both ran against the same executable
source and exited 0 without reruns. Final documentation checks passed.

Real browser checks cover the Home hierarchy, Tool Options scrolling, Layers
filter focus and visible-row count. A separate fixture using actual dialog
components verifies narrow action labels, initial focus and every alignment
choice at 320/375px, plus the compact 1280px layout.

The additional Node 24 bundle gate remains red at **351.53/351.00 kB**, compared
with **351.50 kB** on this round's unchanged source baseline. Budgets were not
raised. Native VoiceOver, Safari, physical touch, OS-level 200% zoom, coverage
floors, shipped-artifact browser suites and live services were not newly qualified.
All delivery is local on `main`; no push or deployment was requested or performed.

Full scope, decisions and evidence:
[UI improvement record](.codex/ux-20260912-editor-experience.md).

## UI and UX workflow clarity, round 2 (2026-09-12) ✅

Five isolated implementation lanes improved Library discovery, command explanations,
document-tab navigation, panel focus and save/export behavior, with separate audits,
integration review and browser verification. Library search now includes recent
files, stale project filters recover, and import progress is announced accurately.
Unavailable command shortcuts explain their prerequisites to keyboard users.
Document tabs retain coherent focus after asynchronous switches and closes, and
expose overflow and busy state on narrow screens. Explicit Focus Panel commands
reach Pro headers or Essentials tabs, including closed narrow drawers. Save Project
As retains the filename after failure and manages pending/retry focus; export
dimensions preserve drafts until Enter or blur and revert on Escape.

Browser review also corrected palette dismissal overriding panel focus and a
pending Save As outside-click focus loss. The latter uses a local opt-in callback;
the rejected shared recapture approach and its nested-dialog regression are
recorded in the full report. Automation keeps its distinct workspace route and
existing availability. The document-tab cap remains 24.

Final executable source `bb65e6b9` passed Node 24 `npm run verify` and the complete
serial unit corpus: **17,731 passed, 32 skipped across 1,413 files**, in 520.49
seconds. `89ea728f` changes only the browser test for export-draft commitment;
scoped lint and scripts typecheck passed. Final default Playwright **150 passed in 4.1 minutes** and
Agent Run Playwright **235 passed in 9.6 minutes** ran sequentially with two workers,
both exiting 0. The initial
unit menu-pin drift and default-browser stale draft assertion were corrected and
their failed-run evidence retained. Standalone privacy inspection passed.

Real browser observations cover both workspaces, narrow drawer focus, command
search return behavior and recent-only search. The actual Save As component and
Radix Dialog also passed pointer, keyboard, pending and retry checks at 320, 375
and 1280px, with a matched negative control reproducing the prior focus loss.
Final documentation and whitespace checks passed.

The additional Node 24 bundle gate remains red at **351.52/351.00 kB**, matching
this round's baseline at the reported precision; budgets and routing are unchanged.
Native VoiceOver, Safari, physical touch, OS-level 200% zoom, coverage floors,
shipped-artifact and opt-out Agent Run browser suites, and live services were not
newly qualified. Work is committed locally on `main`; no push or deployment was
requested or performed. All five turn-owned worktrees were removed cleanly, with
pre-existing performance worktrees preserved.

Full scope, corrections and evidence:
[workflow clarity record](.codex/ux2-20260912-workflow-clarity.md).

## Autopilot — one prompt to an editable output (2026-09-12) ✅

The owner requested a hands-off AI mode that accepts a direct or ambiguous task
and returns an output without intermediate questions. Autopilot uses the existing
Agent Run tools and configured model, with a separate initial task grant and a
new unsaved editable output tab. The original document remains intact. Creative
parameter choices and automatic continuation are bounded by the native executor,
operation policy, fixed attempt and preview limits, and a task-wide Stop control.

Parallel implementation and independent reviews are integrated. The compact
surface carries one initial prompt through model choices, native edits and fresh
visual checks without Prepare, per-step approval, review continuation or Keep.
Missing-model setup is explicit before starting; View Output reveals retained
work, and eligible retries preserve the unsuccessful prompt. Stop includes output
preparation and late publication without reviving a stopped task.

At final executable snapshot `99a2d3a0`, Node 24 `npm run verify`, all 150 default
browser cases, all 253 Agent cases, 21 standalone artifact cases and 24 agentic
artifact cases pass. The integrated full unit corpus at `f295d402` passed 17,839
tests with 32 skips; subsequent changes have affected-suite evidence recorded in
the implementation record. Both production modes pass privacy, shape, precache,
WASM and unchanged byte budgets. Production minification also resolves the older
Node 24 non-Agent budget failure: standalone is now **346.03/351.00 kB**.

Desktop/narrow visual and keyboard checks are complete. Live model quality,
native VoiceOver/OS IME, a fresh full coverage-floor run and deployed hosted
service qualification remain separately unrun. The scheduling deviation and
native GPU proof limits are recorded with the evidence. No push or deployment
was performed for this round.

Scope and acceptance requirements:
[Autopilot implementation record](.codex/autopilot1-one-prompt-mode.md).

## UI round 3 — menus, floating chrome, and editor legibility (2026-09-13) ✅

The owner asked for a UI/UX upgrade through Opus workflows. Nine read-only reviewers
surveyed the app by dimension (menus, panels, floating chrome, editor bars, responsive
layouts, dialogs, design-system consistency, keyboard and accessibility, first-run
guidance); a designer-judge deduped, screened and bucketed the 60 proposals into eight
lanes with strict file ownership; eight Opus lanes implemented them in isolated
worktrees and merged with zero conflicts. Full scope, ground truth, 37 lane deviation
records and the integration record:
[UI round 3 record](.codex/ux3-20260913-editor-chrome.md).

**What changed for a user.** The Image, Filter and Edit menus are grouped into named
submenus (19, 6 and 18 top-level rows instead of 60, 36 and 42) and every dropdown now
sizes itself to the space below its trigger and scrolls instead of clipping; the menu
bar pages its own overflow on narrow windows. The floating Jobs launcher sits inside the
canvas's bottom-right control stack instead of over the Layers rows, the Inspector, the
Ask composer or the status bar, and takes the plain corner on the Hub. The strip left
after closing Ask says what is actually missing. Every tool has its own icon and the Pro
tool rail cues its vertical overflow. Dialogs open on their first real field, Escape
reverts a numeric draft instead of closing the dialog, size fields clamp on commit, and
dialog actions reach 44 px on phones. Colour entry moved above the palettes, layer rows
spend their line on what distinguishes a layer, panel headers stay visible and describe
the gesture they perform, and the dock cues its overflow. The status bar's hint finishes
its sentence at 1280 px, Tool Options gives phones its controls, tool shortcuts announce
the tool, the command palette announces its result state, and the cheat sheet gained a
Canvas and Pointer section. The control-border token gets one spelling that emits CSS,
enforced by a new contract rule, and nine controls adopt the shared focus rings.

**Found only by the merged-tree hunt.** Lane B's launcher seat never resolved in the
browser (its CSS variables were declared on a grid the fixed launcher renders outside
of), its desktop manual-strip inset fed a pre-existing effect that rescaled the photo on
every resize, and lane H's re-anchor was correct arithmetic against the wrong first box:
the initial fit is taken against the hub's full-bleed box before the lazy chrome mounts.
Root replaced the rule with one a user can predict — a view the user has not taken hold
of keeps fitting the box it is given; a hand-held view keeps its zoom and only translates,
against the last measured box — so the sample now opens fitted inside the editor box
instead of overflowing it, follows the Ask column and the dock, and fits a phone.

**Verification.** Final executable source `451814ee` on Node 24.20.0: `npm run verify` exit 0; full serial Vitest **18025 passed, 32 skipped across 1437 files** in 541.10s; Agent Run Playwright **253 passed** in 10.6m and default Playwright **162 passed** in 5.9m, two workers, run sequentially and never concurrently; bundle gate on the Node 24 build: `Bundle-size budget OK: entry index-DRq_bj4Q.js 203.43 kB, boot 524.48 kB, install-precached 1096.60 kB, on-demand Agent Run 628.79 kB [agent-lazy 566.64 kB, agent-brief-lazy 5.05 kB, agent-review-lazy 5.14 kB, agent-project-lazy 32.81 kB, agent-learn-lazy 10.49 kB, agent-look-lazy 8.65 kB], non-Agent on-demand 346.05 kB gzip (budgets: entry <= 340.00 kB, boot <= 700.00 kB, install-precached <= 1126.00 kB, on-demand Agent Run <= 642.00 kB, non-Agent on-demand <= 351.00 kB gzip); shape guard clean.`. Logs: `/private/tmp/photo-ux3-evidence-20260913/`.

Two red cases during the gate were diagnosed rather than retried. The radial-symmetry
canary was a real product race — Radix restores a Select's focus to its trigger when the
content unmounts, after the pop-out animation, so a field focused in that window lost it
and the next Enter reopened the list; it reproduced 1 in 6 at this round's HEAD and 0 in
6 at `c77d5f7e`, and the guard now restores focus only when focus is still inside the
closing list or on the body. The tool-rail paging case was spec timing: each press starts
a smooth scroll and the spec pressed again mid-animation, so it now waits for the scroll
position to advance. Two touch-consent source-text assertions were red before this round
(reproduced at `c77d5f7e`) and are repaired: the shell's Autopilot callback prop is
declared, and the 44 px floor counts either spelling, mutation-proven.

**Not newly qualified.** Native VoiceOver, Safari, physical touch, OS-level 200% zoom,
coverage floors, the shipped-artifact and agentic browser suites, and live provider or
hosted services. Delivery is local on `main`; no push or deployment was requested or
performed.

## UI round 6 — check the thing itself, and never spend the user's work in silence (2026-09-14) ✅

The final UI round of the programme. Ten read-only Opus reviewers surveyed nine dimensions
plus a re-screen of everything rounds 4 and 5 carried forward, returning 70 proposals; a
designer-judge screened them against the shipping tree, dropped seven, and bucketed 63 into
nine lanes with strict file ownership. Full scope, ground truth, 77 dated deviation records,
the browser contradiction hunt and the integration record: [UI round 6
record](.codex/ux6-20260914-check-the-thing-itself.md).

**The round's rule.** Two families. First, the repo is unusually good at writing a rule down
and then asserting something adjacent to it: a contrast table that measures token pairs and
never asks a component which pair it renders, a 44 px floor guarded by "at least one file
imports this constant", an eviction that computes a warning flag whose name appears nowhere
else in the tree, twenty-six refusal sentences handed to a tooltip a disabled button can never
open. Second, and sharper, the product quietly risked the user's work: a permanent danger strip
whose only control reloaded the page, a Close dialog offering no save route to every Firefox
and Safari user, the word "durable" printed over storage the app never asked the browser to
persist, undo steps evicted with no announcement.

**Measured before anyone looked.** The orchestrator's runtime tour killed four candidate
defects before a reviewer saw the tree — the tool rail is not clipped, thumbnails are correctly
decorative, nothing is explained only by a hover title, and 28 of 33 small targets already pass
WCAG's spacing exception — and they are recorded as negative ground truth so no lane could
re-propose them. Eight anchor claims were then re-verified in source and in Chromium, and all
eight held.

**Found by the hunt, not by a lane.** Two live defects, both inside the work of the lane that
had just fixed the same class. The new three-link skip row kept its hit box at the top-left
corner while showing nothing — 331 × 30 px over the home button and the File menu, so the way
back to the Project Hub could not be clicked. And the new focus restore never fired: Radix
keeps a closing dialog focused for its whole exit animation, so the guard that yields to a
deliberate hand-off could not tell that apart from a real claim. Every unit test for both had
passed.

**Verification.** Final executable source `fcf04738` on Node 24.20.0: `npm run verify`
exit 0; full serial Vitest **18,626 passed, 32 skipped across 1,474 files**; default and Agent
Run Playwright run sequentially and never concurrently; every byte, shape, WASM and precache
gate green.

**Not newly qualified.** Native VoiceOver, Safari, physical touch, OS-level 200% zoom, coverage
floors, the shipped-artifact and agentic browser suites, and live provider or hosted services.
Two dialogs still open on their header close button, and two lazily mounted dialogs restore
focus to the canvas workspace rather than to their opener. The carried-forward list in the round
record is a handover rather than a queue, since this is the last round.

**Programme note.** This closes the UI programme that ran 2026-09-13 to 2026-09-14: four rounds,
thirty-five lanes, 166 items. Round 3 stopped the chrome lying about itself, round 4 made it name
the thing it acts on, round 5 made every accepted gesture finishable, and round 6 made the repo's
own rules meet the thing they govern and stopped the product spending the user's work in silence.


## UI round 5 — finish what you start, or say why you cannot (2026-09-14) ✅

Ten read-only Opus reviewers surveyed the product for gestures it accepts but will not
let the user complete, stop, or understand. A designer-judge screened and bucketed their
proposals; nine Opus lanes implemented 32 items in isolated worktrees and merged with
zero conflicts. Full scope, ground truth, 46 dated deviation records, the browser
contradiction hunt and the integration record: [UI round 5
record](.codex/ux5-20260914-finish-what-you-start.md).

**The round's rule.** Every accepted gesture has an ending the user can reach; a refusal
is an answer rather than an absence; and a control must be reachable by the hand the
device has. A multi-file export closed every exit for the length of the batch and
reported no count. Autopilot replaced the reviewed workspace and rendered no way back.
“Close Ask” was a second copy of the button beside it and closed nothing. The Clone
Stamp could never do anything on a tablet, and each of its refusals named a key the
hardware does not emit. Twenty-one selection and mask commands greyed out saying only
“unavailable” while their reasons sat computed one file away. Shift+[ had been published
in three documents and had never once fired.

**Also shipped.** Geometry commands name themselves instead of sharing one sentence. The
canvas reports itself busy and announces the job by name. A Smart Object is called one
everywhere the product names a layer. Add Layer opens the collapsed group it drops into,
and a layer inside a hidden group is marked Group off rather than showing an open eye. A
second pointer landing mid-stroke no longer orphans the first stroke's pixels. The
brush-tip picker carries the chosen tip in its accessible name. Command chords survive
clicking a layer row. The palette hears the word “and”. Channels names the six tools its
restriction governs and the six it does not, read from the tool registry rather than a
list someone must remember to update.

**Found by the browser hunt, not by a lane.** Five of the spec's six contradiction-hunt
points confirmed the lanes' work. The sixth found eight dialog actions still below the
44 px floor on a coarse pointer — six carrying the width-only rule that R5-H's own item
was about, two with no floor at all — including the Stop button for the stoppable export
this round shipped. A lane's report is a sample of a defect class, not its population:
the same held for the Smart Object ladders and for the sentences naming only the Alt key.

**Found by the gate, not by a lane.** Forwarding a refusal reporter into the menu broke
one unit assertion that had pinned the call's single argument. The repair strengthened it
to pin the reporter too — which is what would have caught the original defect, since a
function of fewer parameters is assignable and the omission type-checked while the whole
refusal chain was dead.

**Verification.** Final executable source `1787251d` on Node 24.20.0: `npm run verify`
exit 0; full serial Vitest **18,411 passed, 32 skipped across 1,464 files** in 488.74 s;
default Playwright **166** and Agent Run Playwright **253**, run sequentially and never
concurrently; every byte, shape, WASM and precache gate green (entry 206.15/340, boot
535.56/700, install-precached 1102.24/1126, non-Agent on demand 346.08/351 kB gzip).
Nine lanes of user-facing work cost 1.10 kB on the entry chunk.

**Not newly qualified.** Native VoiceOver, Safari, physical touch, OS-level 200% zoom,
coverage floors, the shipped-artifact and agentic browser suites, and live provider or
hosted services. The Channels restriction sentence could not be reached in the browser —
the panel is neither a tab nor a Window-menu entry in this layout — and stands on its
jsdom guards. The Move / Transform guide pill still calls a Smart Object a raster layer,
and selector controls below the dialog-action family remain at 24–28 px on a coarse
pointer; both are recorded as carried forward with their reasons. Delivery is local on
`main`; no push or deployment was requested or performed.

## UI round 4 — say what you are acting on, and open on what matters (2026-09-14) ✅

Ten read-only Opus reviewers surveyed the surfaces round 3 never touched — the
Inspector, the precision panels, the Project Hub in depth, saving and interchange,
canvas feedback, text and vector authoring, painting, empty and error states, the
scheduled accessibility sweep, and a re-screen of round 3's fifteen carry-forward
candidates. They returned 69 proposals; a designer-judge screened and bucketed them;
nine Opus lanes implemented 42 items in isolated worktrees and merged with zero
conflicts. Full scope, ground truth, 41 dated deviation records and the integration
record: [UI round 4 record](.codex/ux4-20260914-name-the-thing.md).

**The round's rule.** Round 3 stopped the chrome lying about itself; this round stopped
it mis-stating the object it acts on. A live text layer's row tooltip said “Raster
layer”. Five effect rows offered five identical Delete node buttons. The Healing Brush
advertised Aligned, Flow and Spacing — three options the tool does not have and the code
never reads. Delete Project promised that the original files stay on your device for a
project whose snapshot tiles are the only copy. Cull opened the whole project in storage
order after the user had narrowed the grid. In nearly every case the truthful helper
already shipped one function away.

**Also shipped.** Dragging a layer-style slider is one undoable gesture instead of one
History entry per step, so Undo reaches the pre-drag look again. Inspector parameter
fields hold a draft until commit. Export for Web states the size it is exporting instead
of clipping it to `160(`, opens on the output rather than an empty preset picker, and
fills all eight queue slots. The four effect brushes draw the on-canvas ring their tool
family declares. A browser without WebGL2 is told the two things that fix it, and a lost
context reads as a wait rather than a verdict. The Channels eyeball keeps the channel
you are painting into. Forty-eight curated sentences moved onto hosts that can carry
them, with a contract rule that ends the class — they had ridden on roleless elements
where ARIA prohibits a name, so Chromium discarded them while jsdom and Playwright both
reported them present.

**Found by the gate, not by a lane.** The tool-registry contract caught a second per-
tool set and prescribed its own fix; declaring a `quick-mask-paused` family also removed
a duplicate that predates this round, which the scanner had always walked past because
it was typed through the editor state rather than the tool id. Separately, `npm run
verify` runs plain `eslint .`, and this project's own session hygiene puts lane
worktrees inside the repo — a forgotten lane made the gate lint over a million problems
outside the checkout and fail on untouched code, as it had in round 3. Both are fixed.

**Verification.** Final executable source `6597505f` on Node 24.20.0: `npm run verify`
exit 0; full serial Vitest **18,234 passed, 32 skipped across 1,454 files**; Agent Run
Playwright **253**; default Playwright **165**; every byte, shape, WASM and precache
gate green (install-precached 1099.55/1126 kB, non-Agent on demand 346.02/351 kB gzip).
Root verified in a real browser the four things no harness here can settle, reading
Chromium's own accessibility tree over CDP for the naming question.

**Not newly qualified.** Native VoiceOver, Safari, physical touch, OS-level 200% zoom,
coverage floors, the shipped-artifact and agentic browser suites, and live provider or
hosted services. One theme canary reported an unsettled WebGL frame under two-worker
load, passed alone and on rerun, and is recorded rather than filed as a flake. The
export screenshot needs regenerating. Delivery is local on `main`; no push or deployment
was requested or performed.


## UX9 — close what the census left open (2026-09-16) ✅

Spec `.codex/ux9-20260916-close-the-census.md` (root planned and measured; eight Opus lanes in
worktrees implemented; root integrated, lowered the census baseline and ran the one gate). The nine
items SHAPE1 recorded as still open, each with what the measurement actually said: the Ask
`hOverflow` at 1024 was the status bar's hint field (a 380 px floor and an `sr-only` sentence escaping
its clipper — lane A, both fixed, counter 1→0 on both Ask surfaces); the four `click-failed` phone
panels were the census not opening the Inspector drawer, which is the phone layout (lane G; the tour
now opens it, and the tablist loops are scoped to the dock, which also exposed that the "panel"
called `layered-sample-project` was the document tab strip); the `unspaced` count was six real
element classes plus two dock splitters (lane B closed all six — layer-row names to 24 px, group
chevron, the Slider thumb's hit box, the rail's fold buttons, the swatch swap/reset, the hue strip —
and the splitters stay counted on purpose); the Linux baseline needs one green CI run, which no run
since 2026-08-24 had been — the audit step and the pgTAP suite were red on causes unrelated to any
UI round, fixed directly (`c0334a86`, `4c262612`), and `ui-census.mjs --from-report` (lane G) turns
the CI artifact into the baseline offline; the Jobs launcher now imports whole class strings from the
seats module (lane H; boot −0.88 kB); rule 16 gained an AST arm that sees the noun after adjectives
(lane H; 29 sites fixed, 4 backlogged with reasons); the fine-pointer strip/bar kiss is closed at
`sm:bottom-14` (lane A, 2 px overlap → 6 px air); and round 7's remaining limits — Export's toggles
(lane C: `ToggleGroup coarse="floor"`, ten dialog sites at 44 px on touch), the geometry pill (lane C:
a middle-ellipsis on the name, the full sentence in the tooltip), Preferences' focus return (lane E:
the opener is recorded at open intent, plus a StrictMode mount-open fix and a never-`<body>` guard),
the Ask composer's name and the Agent Look `title` (lane D), the Pro selection HUD (lane A: one row,
its own seat in both tiers), and the palette ranker (lane F: a scattered hit must be contiguous or on
a word boundary; noise rows are gone, top results unchanged).

## SHAPE1 — two owned seams in the canvas chrome, and one copy sweep (2026-09-15) ✅

Spec `.codex/shape1-20260915-owned-seams-and-copy-sweep.md` (planned by root under ADR 0068 §4; Opus
lanes implemented). **S-A** moved the bottom-right view bar into `src/ui/canvas/overlay/CanvasViewBar.tsx`
and the corner's four seat insets into `canvasCornerSeats.ts` (one declaration, a strictly-increasing
test on both pointer tiers; the contextual strip gained a coarse tier, closing the census's standing
`bar×viewBar` overlap at 1024 × 768 touch) — empirical reader set 52 files, three class-B/C scanners
rewritten first, hook-call sequence diffed, the bar's rendered subtree byte-identical to its baseline.
**S-B** moved the contextual strip's mount, collapsed state and persistence into
`ContextualActionBarMount.tsx` (reader set 30, zero rewrites needed). **S-C** replaced five private
dimension helpers and six private plural helpers with `src/lib/shell/copyFormat.ts` (`dimensionText`,
`gridText`, `arrowText`, `countNoun`), swept every `×`/`x`, `->` and naive-plural site to zero, and fenced
them with UI-contract rules 14–16. The win is stated as ownership: a lane can now take the view bar, the
corner seats or the strip without owning `CanvasView.tsx` or `MenuBar.tsx`, and one copy idea has one spelling.

**Verification.** Final executable source `264a8d71` on Node 24.20.0 on the frozen merged tree:
`npm run verify` exit 0; serial Vitest 18,819 passed, 32 skipped, 1,488 files; default Playwright 175 passed (2.9 min; pass 1 at c6a8f84b was 2 failed / 173 — see the integration record); Agent Run
Playwright 253 passed (6.7 min); `npm run ui:census` PASS against the darwin baseline lowered at c6a8f84b (overlaps −6; no standing debt printed); bundle entry 206.66/340, boot 540.30/700,
install-precached 1109.54/1126, Agent Run 629.71/642, non-Agent 346.27/351 kB gzip. Evidence
`/private/tmp/photo-ux7-evidence-20260915/shape1/`.

## UX8 — the tour becomes a gate, and the browser suites stop being probabilistic (2026-09-15) ✅

Spec `.codex/ux8-20260915-census-gate-and-suite-hardening.md`. Three Opus lanes: **U8-A** the
five-viewport UI census (`npm run ui:census`, `scripts/ui-census.mjs`, a committed darwin baseline,
a CI step that prints the diff against the baseline and fails on any counter that rose, any new
overlap pair, any page error or any dialog whose initial focus regressed; `docs/agents/ui-census.md`);
**U8-B** `openLayeredSample` gates on the resolved editor chrome, every settle loop compares only the
region its assertions read, and `E2E_PORT_BASE` moves both browser suites' ports as one band so a
lane runs one spec on a private pair (`docs/agents/e2e-discipline.md` §1c); **U8-C** a real
`EditorChromeSkeleton` behind the five editor-chrome Suspense sites, so the canvas has its final area
on the first paint (52 × 38 was a grid auto-placement slide, not a missing track).

**Verification.** Final executable source `7ea69117` on Node 24.20.0 on the frozen merged tree:
`npm run verify` exit 0; serial Vitest 18,763 passed, 32 skipped, 1,484 files; default Playwright 175 passed (2.9 min); Agent Run
Playwright 253 passed (6.5 min); `npm run ui:census` PASS against the committed darwin baseline (no counter moved; the standing pair bar×viewBar printed as debt); bundle entry 206.29/340, boot 539.87/700,
install-precached 1108.77/1126, Agent Run 629.62/642, non-Agent 346.21/351 kB gzip. Evidence
`/private/tmp/photo-ux7-evidence-20260915/ux8/`.

## UI round 7 — feel finished: the first five minutes and the first hour (2026-09-15) ✅

A polish round after the four correctness rounds. The orchestrator toured the product headlessly
in Chromium at five viewports — 1440×900, 1280×720, 1024×768 touch, 375×812 phone and 1280×560 —
on a fresh profile, opening the layered sample, every panel, every menu, nine dialogs, the command
palette, Ask and the Pro workspace: 210 screenshots and a per-surface census of target sizes,
truncation, clipping, tight inputs, contrast, live regions and the accessibility tree. Twelve
read-only Opus reviewers then surveyed one dimension each against that ground truth, returning 188
proposals; a designer-judge screened them against the shipping tree, dropped 85, merged 34 into the
items that carry them, and bucketed 69 into ten lanes with strict file ownership. Full scope, the
28 numbered ground-truth results, the anchors re-verified in source, 22 dated deviation records,
the cross-lane hunt and the integration record: [UI round 7
record](.codex/ux7-20260915-feel-finished.md).

**The round's rule.** "A control must be able to show the thing it exists to show — its own value,
its own sentence, its own reason — once, whole, and clear of whatever floats over it." Three defect
classes ran through all twelve surveys. The value is squeezed out of the control that exists to
state it: a native spin button and a fixed label column take 46 of an 82 px cell before a digit is
drawn, so the Move tool's Position fields rendered blank and the Color panel printed "242" as "2".
The chrome says one thing twice in two vocabularies and nothing where it matters: a text layer is a
text layer in the status bar and "raster" in the options bar, the Inspector is "Properties" in three
sentences, four adjacent Layer commands refuse in four wordings, and Ask offers a live Stop with
nothing running. And four widgets float over one corner from four private constants with no shared
reserve, so a narrowed viewport lands them on each other and a 556 px toast slab sits across the
first image a user opens.

**Primitives, where one rule paid for four lanes.** Suppressing the WebKit inner spin button is one
CSS rule and the single root cause behind both blank-field findings; `NumberInput`'s label column
now sizes to its own text, and its disabled stand-in draws the live field's box instead of
collapsing to bare text. `SearchInput`'s frame is a label the whole field fills, so clicking
anywhere in it focuses the input and it meets the coarse-pointer floor, and `Slider` gets a 40 px
hit band and a 24 px thumb on touch. Four lanes were designed against the widths this hands back,
which is why it merged first.

**Menus, the palette and the dialogs that teach the app.** A menu row's unavailable reason prints
on its own line instead of a 200 px chip cut mid-word; five Layer commands collapse to one short
reason, six move into a Selected Layers submenu so Groups, Labels and Masks fit on screen, and a
palette row that is unavailable stops dimming the sentence explaining why. The wordmark names the
Project Hub as the page you are on rather than offering to open it. Preferences no longer opens
with a card restating the settings beneath it; Preferences, Open Recent and Keyboard Shortcuts open
on their first useful control; the shortcut sheet is wide enough to print its own sentences and
publishes the pinch and two-finger gestures the canvas has always honoured; a dialog opened from a
menu returns focus to that menu's trigger; and the controls below the action family — Canvas Size's
anchor cells, Preferences' swatches and toggles, Export for Web's chips — reach the touch floor
together, which is the half-landing this round's hunt existed to prevent. Export for Web keeps its
preview in view while the settings column scrolls, announces the file it is encoding through a live
region with a progress bar, and spells a dimension the way the rest of the product does.

**The Layers panel and the precision panels.** The footer went from nine icon buttons to seven,
with the two boundary moves living only on the Layer menu, and is pinned to the bottom of its
stack group; the rename pencil is drawn over the row rather than in it, returning 24 px to every
name; `layerRowMetaText` stops printing the colour-label word the row's stripe already shows, and
the status bar stops printing a layer's default opacity and blend while still speaking both. In
the Color panel the HEX actions, the Saved header and the Contrast readout stop drawing over their
own content, and the hue rail is taller on touch. The History panel gives its memory figure a row
of its own, names a marked state a snapshot in every sentence through `historyPanelCopy`, and draws
its refused recipe action as a button rather than a sliver.

**The tool rail, the options bar and the status line.** The Move and Free Transform readout reads
`layerTypeLabel`, the one type ladder the Layers panel and status bar already share, so a text,
shape, path or Smart Object layer is never called a raster one; three sentences that said
"Properties" now say Inspector; the Crop bar drops the fragmentary echo of the sentence the Hint
says whole; Gradient labels its Shape, Color and Space controls and deletes the chip that read them
back; the Move tool's toggle carries a visible Auto-select label; the Essentials More-tools trigger
is pinned to the bottom of its scroller so the route to the hidden tools survives a short window;
and the rail's swap, reset and colour swatches are reachable by finger and visible to a keyboard.

**The canvas's floating chrome, as one measured corner.** The view bar publishes its own height and
no longer wraps, and the notification bell, the Jobs launcher and the suggestion strip stack on
that measurement instead of on four private constants — no overlap at phone width, no bell over the
strip at tablet width, and the strip's inset taken from the editor stage's own gutter so it clears
the Ask column as well as the dock. A toast is as wide as its sentence, and
`viewportActualSizeButtonLabel` names the Actual size control with the percentage it prints at
all three of its sites. The lane's on-canvas Apply and Cancel for Free Transform did not ship:
the e2e pass proved every transform mode already commits on pointer release, so the strip
existed only while the finger was down and could never be reached by it (see the round record's
integration section).

**The hub and the first-hour column.** The hub's first sentences move off a token measuring 4.27
against their card; Review answers an empty inbox with the card its siblings use and announces
waiting work as it arrives rather than re-reading its own empty state; the rail draws Review with
an icon of its own; Projects shows a card skeleton while the library loads; and the Start actions
share one capitalisation, reading their labels from the constants the empty-canvas surface uses.
In Ask, Stop appears only once there is an assignment to stop, the no-document sentence appears
once rather than twice, Compare Two Treatments says why it is unavailable, the Conversation opens
with what Ask can change and one example, an Autopilot run that finishes uncertain with no output
offers Edit Request, and the Autopilot exit moved out of the header into Advanced Details beside
the Agent Run exit.

**Found by the hunt.** Two regressions the round itself introduced, both fixed by root before the
gate: the canvas view bar, now one row that scrolls, right-aligned itself with `justify-end`, which
spills a flex row's overflow off its unscrollable start edge — at phone width the Zoom out button
and the zoom field sat off-screen — and the menus' unconditional second line for an unavailable
command's reason grew Edit from 557 to 719 px, putting Preferences below the fold at 1280 × 720.
The e2e pass then proved one lane's premise false: every Free Transform mode already commits on
pointer release, so the new on-canvas Apply and Cancel existed only while the finger was down and
could never be reached by it; the strip was removed. It also isolated a pre-existing Export for Web
flake (one run in five at the base commit as well), a chrome-less first paint while the editor's
lazy chunk resolves, and the mechanism behind canvas-parity failures on this machine — thirteen
live lane worktrees under the repository widen the mount window — which is why the spec's rule to
retire every worktree before the gate is load-bearing. The gate itself then found two more: the
round's new browser spec ran its tablet cases at phone width, and a pre-existing probabilistic
settle in the theme canvas spec — two identical whole-canvas frames inside ten seconds, on a region
where the floating view bar's fractionally placed icons re-rasterise almost every frame at the
base commit as much as after the round — timed out three runs in five under a full suite's load;
that spec now settles on the quadrant it samples. It also caught eighteen Autopilot cases reaching
the "End Ask & Open Autopilot" switch where the round had moved it from, because the lane grepped
the sentence and the spec imports the constant; the spec's opener now goes through Advanced Details.

**Verification.** Final executable source `ead97249` on Node 24.20.0, on the frozen merged tree with
every lane worktree retired: `npm run verify` exit 0; full serial Vitest **18,740 passed, 32 skipped across
1,483 files** (at `7ebc6367`, whose `src/` is byte-identical to the final source); default Playwright
**175 passed** (at `bc20d1c5`, likewise identical `src/`); Agent Run Playwright **253 passed**; the two
browser suites never ran concurrently; bundle gate exit 0 — entry 206.13/340, boot 539.70/700,
install-precached 1108.59/1126, Agent Run on demand 629.62/642, non-Agent on demand 346.21/351 kB gzip,
against the base at `1791a235` (209.09 / 539.58 / 1107.41 / 629.03 / 346.14) entry −2.96, boot +0.12, install-precached +1.18,
Agent Run +0.59 and non-Agent +0.07 kB — all inside budget; the lanes' lower per-lane readings came from Node 26's
compressor, and the Node 24 gate is the one that counts. Evidence `/private/tmp/photo-ux7-evidence-20260915/`.

**Not newly qualified.** Native VoiceOver, Safari, physical touch on real hardware, OS-level 200%
zoom, the shipped-artifact and agentic browser suites, and live provider or hosted services — a
round about what a control can show is exactly the round a real screen reader and a real finger
would test hardest, and neither is in this gate. Recorded rather than done: the Move bar's Position
boxes are still too narrow for four digits, six Agent Run numeric inputs keep their spinner, the
hub's own search and one Project Mission field are still hand-rolled, two menu reasons and one
Window reason still truncate, the export progress bar has no accessible name, the ASCII-arrow and
×/x spellings outside Export for Web are unreconciled, rule 13 has four measured gaps, the Pro
selection HUD still wraps, and four items in Ask's naming and live-region discipline remain open.
The round record's *Limits* carries the full list.

## SHAPE2 — owned seams in the four largest files, priced under ADR 0068 §4 (2026-09-16) ✅

Spec `.codex/shape2-20260916-four-owned-seams.md` (planned by root under ADR 0068 §4 from direct
reconnaissance; four Opus lanes in manual worktrees, one wave, zero merge conflicts). Owner instruction:
"would you break apart largest non-test files … draft plans and get opus agents to do this in lanes."
The round did not revisit ADR 0068's verdict that the files work better big; it ran under the ADR's own
§4 with one added rule — a seam moves only if the extracted code reads at most twelve identifiers from
its enclosing closure after the refs it exclusively owns move with it, and anything over that is priced
and recorded instead.

**What landed.** CanvasView's export/clipboard family (nine callbacks, 5 ports) and merge family (5
ports) are `hooks/useCompositeExport.ts` and `hooks/useLayerMergeActions.ts`; inline text (10 ports, but
only two of its seven refs exclusive), the whole-image family (19) and recovery (51) were priced and
left. useCanvasInteraction's §5 pure helpers are `pixelOps/strokeSamples.ts` and `hooks/gestureGeometry.ts`
and its three input sub-hooks have their own files, all at 0–1 closure reads, with 25 direct tests on
helpers the ADR said jsdom could not cover; `circleItRingGestureFinishedV1` stayed because a spec
records its mutation guard at that path. editorStore's layer-style (7 actions) and layer-placement (9)
groups are slices at 2 ports each, with the store's 294-key public surface pinned by a fixture committed
before anything moved. AgentRunWorkspace's four component seams measured 39–52 residual ports and none
was extracted; its §1 module scope (eleven types, five `run/` modules) moved out with nine re-exports,
and ADR 0068 §2 now carries every price. Reader sets were found empirically — 53, 38, 38 and 493 files
against the inventory's 33, 14, 13 and 1 — and the round recorded the probe's blind spot (a reader that
also imports the file fails at import, so its text assertion never runs) in `moving-files.md` §1 and ADR
0068 §4.2. Hook-call sequences: CanvasView lost exactly the fourteen moved `useCallback`s, the other
three files are identical before and after.

**Verification.** Gated source `26e76785` on Node 24.20.0, worktrees retired: `npm run verify` exit 0;
serial Vitest 18,940 passed / 32 skipped / 1,497 files; default Playwright 175; Agent Run 253; census
PASS; bundle entry 207.28 / boot 541.30 / install-precached 1110.73 / Agent Run 629.72 / non-Agent
346.27 kB gzip — boot +1.42 kB against UX9's base, the seams' own indirection, inside budget. Evidence
`/private/tmp/photo-shape2-evidence-20260916/`. No CHANGELOG line: every string, label, history label and
public surface is byte-identical.

**Not newly qualified.** Native VoiceOver, Safari, physical touch, OS-level zoom, the shipped-artifact
and agentic suites, live providers. Carried forward (in the spec's Outcome): inline text once its refs
have one owner; `useDocumentIO`'s ~28 ports; the session-machine dedup; the instant window's twelve
owned refs; a narrow `executeCommand` port for the two priced store actions (an ADR).

## TRIM1 — comments that are wrong, duplicated or chronicled leave; a standard and six gates (2026-09-16) ✅

Spec `.codex/trim1-20260916-comment-conventions.md`; audit record `docs/plan/17-comment-audit-2026-09-16.md`.
Owner: "have some opus agents looking for code blocks with too many comments — I'd think our codebase is
oversized by the amount of overly verbose or poorly worded comments" → "make best decision for me on
comments and push the lanes work." Six read-only Opus readers and a judge found the tree is not
oversized by comments (63,875 comment lines, 13.7 % of the tree; six lines in 1,546 files restate the
code) and that the real defects were wrong comments, contracts restated at up to eight sites, round
chronicle, eleven undefined house terms and 1,821 ungated `file:line` citations. Root decided: fix for
correctness and regeneration, not size.

**What landed.** Six Opus comment lanes in two waves removed 1,383 comment lines (611 of them relocated
to `docs/plan/18-bundle-fence-history.md` and an e2e spec) and zero code lines, every reader and trap
test unedited, five wrong comments fixed and three found; the seven-rule standard in `AGENTS.md`
§ Comment conventions; eleven `docs/GLOSSARY.md` § Mechanical vocabulary rows; `npm run comments:check`
(`scripts/check-comment-conventions.ts`, six rules over comment text only, per-file two-way backlogs:
23 line citations, 19 stacked JSDoc, 2 bare tags, 2 narrations) appended to `verify` and CI; and a
`docs:check` arm that resolves the 2,326 source citations in `.codex`, `docs/adr` and `docs/plan` to
existing paths (250 dangling occurrences in 71 documents backlogged). The section-map reader-line
check was measured unsound and not shipped (the spec records why).

**Verification.** Landed with FIX1 under one gate — see that entry.

## FIX1 — CI back to green, fence headroom, the source-text idiom, the dependency backlog and four standing defects (2026-09-16) ✅

Spec `.codex/fix1-20260916-ci-fences-tooling.md`. Owner: "what else should we tackle that looks
problematic" → "tackle all in lanes with opus workflows; use as many opus agents as needed", then a
30-minute easy-fix hunt ("propose to you and then they fix if you agree"), then "up size budget".

**What landed.** Eight Opus lanes through one Workflow, each audited by a second Opus agent, then a
flake-fix lane, ten read-only finders whose 92 proposals root judged to 63 approved (59 shipped by four
fixer lanes), and a last wave for the gates, the dependency backlog in the four largest files, and two
CI follow-ups. CI's type-check step has its own 4 GB heap (it was dying at 2 GB on the runner); the
pgTAP suite uses the storage schema's own delete bypass (179 tests pass on the runner again); the
capacity step's `eval` never exported its variables (`set -a` now; the harness accepts the CLI's new
key names). The agent's add-mask-from-selection allocates real mask pixels with exact undo and redo
(TSP2's open repair). The series-intent intermittency was attributed to the product — a mount-time
route probe overwriting a kept run status — and fixed with a regression test red on the base and 72 of
72 browser repetitions under load. Ten whole-source negative bans read code only; the source-pin
inventory resolves the reader forms tests use (CanvasView 33 → 48, editorStore 1 → 15);
`scripts/measure-closure-ports.ts` and ADR 0068 §4.6 (the satellite rule); one colour-tag list for six
copies; the vendored hosted bundle's provenance and digest; 74 `exhaustive-deps` disables → every
retained one states its mechanism (CanvasView 17 → 5, useDocumentIO 23 → 1). Two shipped defects from
the hunt: custom brush tips could not be re-selected and Library thumbnails were never downsized in any
built artifact, both because the shipped CSP refuses `fetch(data:)`. The non-Agent on-demand fence is
356 kB (owner decision; the argument is on the constant).

**Verification.** Gated source `29dbc68f` on Node 24.20.0, worktrees retired: `npm run verify` exit 0
(now ending in `comments:check`); serial Vitest 19,021 passed / 32 skipped / 1,503 files; default
Playwright 175; Agent Run 253; census PASS; bundle entry 207.49 / boot 542.98 / install-precached
1112.46 / Agent Run 630.22 / non-Agent 346.36 kB gzip, all inside budget (boot +1.68 kB against SHAPE2:
the dependency lane's ref facades and the mask repair's resource path). CI on `fix1/CI` (run
35139293215) proved the heap and pgTAP fixes on Linux and surfaced five Linux-only unit failures (a
census test assuming a platform baseline, four heavy tests timing out under coverage on two cores)
that lane CI3 addresses; the first green CI on `main` is the round's remaining proof.

**Not newly qualified.** Native VoiceOver, Safari, physical touch, OS-level zoom, live providers. Carried
forward: the Linux census baseline (produced from the first green CI report); the four low notes on the
flake fix (no test reads the witness for a revoking code; the guard also holds the recapture warning
after a Keep; a manual recheck after a Keep no longer shows `checking-companion`); the section-map
reader-line check; `LOCAL_HOSTNAMES` never matched `[::1]` in the capacity harness; the 29 hunt
proposals deferred as owned or design-level (`fix1/hunt-decisions.md` in the evidence directory).


## OAS — One Agent Surface: the consent ladder moves into the grant (2026-09-16)

Owner: "rung 1–3 aren't as good as 4 and 4 can replace them but inherit some qualities; they can be
more cohesive and work with each other better, not needing their own workspace." Decision
[ADR 0088](docs/adr/0088-one-agent-surface.md); program
[north star](.codex/north-star-one-agent-surface.md), whose § Integration record carries each
milestone's landing sha, audits and receipts.

**What landed.** One Agent Run intake. The goal field is the one prompt; **Pace** beside it
(**Don't stop** / **Review each edit**), **Mark a region** and **Steps** declare the run's proof
rule — `task`, `each-mutation`, `marked-region`, `checked-local` — at the single minting site
(M1: the grant declares it; the ceilings are one frozen table importing every bound by reference;
the model's exact-call proof is refused under every rung but `task`). A run pauses in place for a
region (M2: the Local Region Treatment lane re-hosted as `autopilot/regions/`, eight ports) or a
step list (M3: the import and admission shell hosted as `autopilot/steps/`, nine ports; the pause
settles only on the V3 runner's terminal proof); a pause spends no turn, request, observation or
mutation attempt and mints its own one-use capability beside the grant. M4 removed the posture, the
header toggle, the Procedure tab and profile radio, the "End Ask & Open Autopilot" door and the
"Continue in Local Region Review" affordance; one door (`editor.window.agent-run`), one primary
seat (**Make It**, or **Prepare Exact Preview** under the reviewed pace), a pre-run Mark, and
reversal (checkpoints, rollback, newest-first Keep / Undo) on every run. M5 moved the steps rung's
files home under the one surface, gave the rectangle bound its lib home, taught the bundle report to
name the satellites, and rewrote the three manuals, the capability matrix, the automation reference,
the glossary and the indexes into one vocabulary: Make It, Pace, Mark, Steps, Keep / Undo, pause,
grant, proof rule. ADR 0089 was declined: no receipt writer changed.

M4c re-homed the reviewed run's spatial path onto the same pause (the "Continue in Local Region
Review" handoff is gone), removed the Procedure tab, the profile radio's Procedure M choice and the
tab's mount, and made exactly one control the primary action at every stage. M6 folded the
apply-edits choice and the Plan Mode checkbox into the one pace (**Don't stop** / **Review the
plan, then run** / **Review each edit**; Instant is what Don't stop means on the keyless local seat,
restore point first), put the prompt first with Mark and Steps beside it and the blocker and
disclosure under the seat, and made the words follow the pace. ADR 0070 and ADR 0013 are amended
accordingly.

**Verification.** M1–M3 landed under the full local gate; from M4 the owner's direction was to test
less and push sooner, so each later milestone landed under its audit, the fast tier, its scoped
suites and CI. Receipts are named in the north star's integration record.

**Not newly qualified.** Live providers, native VoiceOver, physical touch. Carried forward: a
desktop first-screen pin at 1440 × 900; `AgentInstantPostureV1`'s removal from lib; the Linux
browser canaries (CI7).

## UX10 — Agent request and review clarity (2026-09-19)

Owner asked to improve the agentic UI/UX with root design judgment and bounded Terra, Sol and
Luna assistance. [The specification](.codex/ux10-agent-experience.md) records the recovered
baseline, isolated ownership and verification evidence.

Ask exposes the guarded Agent Run handoff in its conversation. Agent Run has equal Pace targets,
a visible admitted-step state, an intake return that preserves the procedure and prompt, accurate
empty-document copy, and one factual outcome card. Protected plan/proposal arrivals announce a
waiting review and provide focus-only navigation. The existing task grants, Stop, recipient
sharing, checked execution and history semantics remain the authority boundaries.

**Complete.** The Node 24.20.0 landing gate passed on `6d1264f9`: 1518 unit files
(19148 passed, 32 skipped), 175 editor browser cases, 259 Agent Run browser cases, the
five-viewport UI census with no baseline differences, and every unchanged bundle limit.
The gate also exposed and verified a region-review lifetime fix: unrelated canvas status
updates preserve the phone review, while exact document replacement revokes it. Focused
regressions and a failing guard-removal mutation prove the publication boundary. The
specification records the manual-review scope and full receipt.

## UX11 — Agent request follow-through (2026-09-19)

Continuation after UX10. [The specification](.codex/ux11-agent-follow-through.md)
records isolated ownership and verification. Missing-document and untracked-document Instant
blockers now link to Start or Projects while preserving the request and Pace. Preparing an
exact preview hands focus to its review heading; typing keeps focus and gains the existing
Review waiting route. Preview-only disposal and mechanical failure recovery use one accurate
action row, with compact disclosure when no references are included. Circle Region revokes
pending semantic acceptance on redraw, cancellation, replacement and unmount.

**Complete.** The combined Node 24.20.0 gate passes on frozen `97b3860c`:
1,527 unit files (19,242 passed, 32 skipped), 184 editor browser cases, 262 Agent Run
browser cases, five census viewports without baseline differences, and every unchanged
bundle limit. The specification retains the earlier gate failures and their corrections.
No push is requested.


## UX12 — Parallel app experience improvements (2026-09-19)

The owner requested independent app lanes with bounded subagents. Six UX leads examined
Library, editor navigation, panels, canvas interaction, document I/O and agent workflows;
eight exclusive implementation packets converge in the [specification](.codex/ux12-parallel-app-experience.md).
The accepted changes cover Hub keyboard search, Quick Mask state, Inspector Add pickers,
canvas HUD recovery and input isolation, durable Cull saving, exact Jobs navigation, provider
locality disclosure, and truthful Open/Import outcomes.

**Complete.** All eight packets pass lane review, focused regressions and the unchanged
combined UX11/UX12 Node 24.20.0 gate on `97b3860c` (18 minutes 31 seconds):
19,242 unit tests passed, 32 skipped; 184 editor and 262 Agent Run browser cases passed;
the five-viewport census has no baseline differences and every bundle limit passes.
The specification records the intermediate failures, test synchronization corrections,
and remaining native-device and live-provider qualification limits. No push is requested.

## UX13 — App-wide follow-through (2026-09-19)

**Complete for the approved scope.** The owner approved the accepted packets from the
twenty-lane audit after UX11/UX12 was pushed at `24e84017`. Nineteen exclusive implementation checkouts cover editing
and planning drafts, recovery, command/Library search, output review, color, project identity,
agent Steps, Cull, direct tools, History/Inspector, Ask, Studio, Cloud and workspace layout.
[The specification](.codex/ux13-app-wide-follow-through.md) records scope, ownership, authority
limits, deviations and final qualification. The unchanged Node 24.20.0 gate on `5476efc1` passed
in 18 minutes 58 seconds: 19,394 unit tests passed with 32 existing skips, all 195 editor and
264 Agent Run browser cases passed, the five-viewport census has no baseline differences,
and every bundle limit passes. Three affected packaged-artifact journeys also passed with
mocked provider replies. This round is local; no new publication is claimed. Persistent Cloud
snapshot exclusions remain unapproved and outside the integrated scope.

## UX14 — Active editing targets and unfinished input (2026-09-22)

**Complete.** Four isolated GPT-6 Sol and Luna lanes improve active tool and
layer visibility, unfinished Agent Run goal retention, IME-safe submission,
and complete Hub search reachability with touch-friendly controls.
[The specification](.codex/ux14-active-target-and-drafts.md) records ownership,
review corrections and qualification. The unchanged Node 24.20.0 gate on
`ea73d608` passes in 18 minutes: 19,415 unit tests with 32 existing skips,
199 editor and 266 Agent Run browser cases, five census viewports with no
baseline differences, and every bundle limit. The record retains the repaired
retry regression, modal Escape fixture correction and unexplained native
Clone timeout that did not recur. A final live browser check confirms tool
reveal and canvas focus. This round is local; no push is requested.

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

**Next bounded finding:** read-only audit confirms that other closed local
refusal codes still become machine phrases in the live status and stored Agent
Run history. The ordinary unmatched-goal fixture is an example. Keep the existing
detailed live notice; consider a compact closed-code status summary and the
existing reason explanation in opened history, preserving stored codes and the
new exact no-safe-action wording. Avoid claims that nothing changed when a prior
step may have committed. No implementation or new browser proof for that broader
follow-up is included here; refusal-focus behavior remains a separate evidence gap.


## UX34 — Local Refusal Explanations (2026-09-29) 🔵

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
cases are collected; the shared frozen gate and visual review are pending.
Main remains qualified at 26bf2837. No new authority or publication is included.
