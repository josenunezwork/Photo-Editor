# GIA-G — Autonomous Object Regions and Layered Editing

## Read first

Read AGENTS.md, PLAN.md, ADR 0096, the General Image program, and
docs/agents/automation-contracts.md before implementation. For browser proof read
docs/agents/e2e-discipline.md. Root integrates writers serially and runs one frozen
landing gate. No lane edits another lane's checkout or ownership.

## Baseline and objective

Baseline main is `7d1c3b3693ca2e7d87479d13886d54cd110982fb`, tracked clean with retained
untracked evidence. Root integration is `/Users/josenunez/Projects/Photo Editor-sam-autonomy`
on `codex/sam-autonomy-20261031`. Existing manual SAM 2.1 publishes ordinary selections;
General Image admits one original mask but has no segment action and publishes one
raster layer. Its source+mask+candidate allowance is about 2.8 MP versus manual SAM's
4.2 MP. These measured contract differences motivate the round.

Implement the complete recommended still-image sequence: selection intake, autonomous
segment/inspect/refine/derive, region-bound local/provider edits and independent
checks, closed native layered results, and actual SAM 3.1 qualification with honest
capability routing. Keep all existing sharing, budgets, Keep/Stop, source witnesses,
history, static-build and optional-worker boundaries. Video remains the catalog's
explicit future scope. Broad use cases reuse these primitives and generated local
experiments; do not create twenty unrelated privileged commands.

## Ownership and suggested integration order

1. Root owns ADR/spec/program indexes, changelog, PLAN, final routing/bundle integration.
2. Contract owner owns `src/lib/automation/generalImage` contracts, wire, validation,
   client and pure region/recipe helpers. Publish interfaces before consumers merge.
3. Worker owner owns `scripts/generalImageWorker` service/provider task adapters and
   region resource enforcement, excluding the separately assigned SAM runner files.
4. Controller owner owns `src/automationRuntime/generalImage` dispatch, lifecycle,
   derived region state, checks and candidate/recipe continuity.
5. Canvas owner owns `src/ui/canvas/agent/generalImage` capture and staged native
   publication; shared type changes go through the contract owner.
6. UI owner owns `src/ui/automation/agentRun/generalImage` intake, factual region
   previews, progress and layered candidate review. Do not expose internal schema.
7. SAM runtime owner owns fixed SAM runner/Python configuration and segmentation
   protocols. Independent verifier owns trained checkpoint artifacts outside repo.

Use separate worktrees and APFS-cloned node_modules. Writers preserve others' work
and report exact commits/files/tests/remaining risks. Avoid large-file growth by
satellite modules. Deviations must be recorded here before landing.

## Acceptance

- Current selection/source capture is coherent and produces the existing input mask.
- Planner can segment and refine a requested object, inspect overlays, combine or
  subtract regions and use the chosen region for local and disclosed provider edits.
- Original manifest is immutable; derived masks cannot widen input protection.
- Pixel masks and embeddings have explicit combined accounting; rejected resources
  are released; stale/cross-task/malformed/empty results refuse truthfully.
- Stop/deadline/intent/source changes reject late work; uncertain cleanup closes admission.
- Native masked adjustments, cutouts and text-behind-subject retain editable layers,
  one checked history transaction and working Undo/Redo. Geometry protection and
  candidate previews agree with publication; no unreviewed arbitrary command path.
- Actual trained SAM 3.1 masks and capability-specific MPS tests establish what is
  enabled; preserve SAM 2.1 and truthful unavailable/fallback behavior.
- At least five small image workflows demonstrate actual choices/outputs: object
  recolor, subject/background lighting or blur, protected material/background editing,
  text behind subject and multi-object selection/framing. Live provider calls require
  the existing admitted provider allowance; record local/mock versus live separately.
- Focused protocol, controller, worker, canvas and UI tests plus browser source/Stop/
  Keep/Undo proof. `npm run verify:quick` before coherent commits; `npm install` and
  `npm run gate` once on the frozen combined tree, plus agentic artifact privacy and
  bundle checks as appropriate. No tests or fences weakened to make the change pass.

## Progress and deviations

2026-10-31: authorized implementation started. SAM 3.1 local authenticated download
access was confirmed previously; checkpoint inference qualification is now running.
No implementation or quality result is implied by this initial entry.

> **DEVIATION (implementation, 2026-10-31):** Derived resources retain raw
> source-bound alpha so protected subjects remain available for inversion and text
> occlusion. Effective mutation support is computed only at dispatch and independent
> candidate checks. Prematurely intersecting the stored mask would lose the occluder.

> **DEVIATION (implementation, 2026-10-31):** Native layer-transform is isolated
> object framing on transparency with original roots hidden and preserved for Undo.
> A flattened source has no clean plate, so claiming in-scene relocation would leave
> a duplicate or require invented background. Source-cutout may produce a useful
> structural edit without changed composite pixels; only a validated staged native
> structural candidate bypasses ordinary raster no-op rejection.

> **DEVIATION (implementation, 2026-10-31):** Real SAM 3.1 text and geometric
> inference passed on MPS. Visual-exemplar execution ran but produced a fragmented
> mask during image review, so production capabilities exclude it. This is separate
> from the unchanged deferred video scope and does not justify a Mac speed claim.


> **DEVIATION (owner steering, 2026-10-31):** The owner requests a newer
> planner/critic model at similar cost to the prior default. Current official model
> documentation resolves Luna — latest to `gpt-6-luna`, with standard short-context
> text rates of $0.10 input and $0.50 output per million tokens, versus $0.25/$2.00
> for the previous default. Image input and Structured Outputs are supported.
> The explicit model override remains available; no automatic escalation or paid
> qualification call is added. Sunburst — latest remains the image-service default.
> Sources: [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna),
> [previous model](https://developers.openai.com/api/docs/models/gpt-5-mini), and
> [Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst).

> **DEVIATION (browser qualification, 2026-10-31):** Real native publication exposed
> three integration defects that isolated tests did not cover: the lazy canvas
> facade omitted composition methods and capture options; captured selections were
> not admitted into task assets; and semantic top-left masks needed the established
> native bottom-up upload adapter. The facade now preserves capture currentness,
> selection/imported-mask intersections are admitted source-first, and row conversion
> occurs only at native mask upload. Raw masks and protection calculations retain
> source-grid coordinates.

> **DEVIATION (native rendering, 2026-10-31):** Task masked adjustments carry the
> persistent `adjustmentSelection: 'ignore'` appearance setting so their captured
> effective mask is not clipped again by the live editor selection. Existing
> adjustments keep their behavior. Native archives use version 6 only when this
> setting is present; older-version output is unchanged for other documents.
> Exact-size, regional and point readback uses integer texels rather than inheriting
> viewport filtering; scaled samples retain filtering. The retained pre-fix
> stage/publication discrepancy is not waived by a one-byte tolerance. Real browser
> equality and protection checks remain mandatory after these repairs.

> **DEVIATION (review presentation, 2026-10-31):** Ready results are revealed inside
> the task scroller without moving typing focus, and intermediate region previews
> collapse behind an inspectable disclosure. Region sequence numbers are no longer
> described as refinement counts.

## Owner-requested pause handoff — 2026-10-31

This historical checkpoint is superseded by the resumed qualification below.
The owner asked to reach a pausing point and report what remained. All runtime work
is committed through `06b65f1bdb952cc69d2517bb753e246cb6211d64` in
`/Users/josenunez/Projects/Photo Editor-sam-autonomy`, branch
`codex/sam-autonomy-20261031`. Local main remains at `7d1c3b369`; do not claim this
round is landed. No push or deployment occurred.

Verified at the runtime commit:

- Six actual MPS/browser workflows: SAM 2.1 masked lighting, inverted background
  with protected selection, SAM 3.1 editable text behind the subject, structural
  cutout, isolated half-size framing on transparency, and synthetic recoloring.
- Every staged/published document pixel comparison is exact, with exact Undo/Redo
  composite and graph witnesses. Lighting changes no pixels outside the semantic
  mask. The protected case preserves all 110,000 selected pixels. Text leaves the
  subject unchanged; structural cutout preserves the composite while adding an
  editable masked layer and keeping the original visible.
- Real in-flight Stop and stale captured-selection publication refusal preserve
  source, document and history. All browser, worker and native children exited;
  the owned `gimpshop-image-agent` Colima profile was stopped afterward.
- The native correctness commit passed 28 real WebGL tests, 162 focused tests and
  a quick check with 13,293 passed / 32 skipped. The final cutout UI correction
  passed its quick check with 188 tests. One prior quick run had a browser teardown
  timeout; its cause and baseline status remain unproven. The final rerun passed
  with bounded awaited teardown, without skipped assertions.
- Artifact privacy, shape, precache and budgets passed at `7e7c02173`, before the
  last button change: Agent family 796,139 / 797,000 bytes. An earlier artifact
  failure came from an incorrect output-directory invocation; the proper build
  uses `GIMPSHOP_BUILD_OUT_DIR=dist-agentic`, as the agentic Playwright config does.
- Planner/critic default is Luna — latest; optional image service remains Sunburst
  — latest. The once-per-family-per-session model-resolution policy is recorded in
  the global Codex guidance and its separate routing note.

Evidence stays local:

- `/Users/josenunez/Projects/sam-mac-evaluation-20261031/engine-demos-20261031/engine-demos-receipt.json`
  binds all six receipts to the runtime commit and links output PNGs and screenshots.
- `.artifacts/retained/sam-autonomy-implementation/` retains verification logs and
  the pause receipt. The matched bundle comparison is retained in the sibling
  `Photo Editor-sam-autonomy-baseline` worktree's `.artifacts/retained/` directory.
- `/Users/josenunez/Projects/sam-mac-evaluation-20261031/sam31-qualified-20261031/`
  retains trained-checkpoint qualification and the excluded exemplar evidence.

Remaining work, in order after the owner resumes:

1. Keep the tree frozen and run Node 24.20 `npm install && npm run gate`; preserve
   all failures and investigate them without weakening boundaries.
2. Run `test:e2e:agent-run:agentic` serially after the ordinary suites. Inspect
   standalone privacy before replacing generated `dist` for final agentic budget
   checks; use the correct output-directory environment for agentic builds.
3. Refresh latest-source artifact privacy/budget/shape receipts and the measured
   allowance record if needed. Finalize qualification documentation, then inspect
   main for drift and land locally only after the required gates pass.

No further native inference is needed merely to repeat the six passing workflows;
rerun affected cases if runtime code changes. Live Luna planning/criticism and
Sunburst image-edit quality remain untested: the integration run used scripted
responses and made zero provider API calls. The synthetic recolor has jagged mask
edges, so mask quality/refinement on diverse real images remains a separate product
evaluation. Exemplar-only mode and video are excluded, not pending acceptance for
this still-image integration.

## Final local qualification — 2026-10-31

The owner resumed the task. The combined frozen runtime passed `npm install` and
the full `npm run gate` under Node 24.20.0 at `d0c97450f222b665ec73da1668eaa10138042971`.
The gate ran for 18m26s: static verification/build 1m08s, complete unit corpus 3m42s
(1,637 files, 20,963 passed, 32 existing skips), editor browser suite 3m55s (212
passed), Agent Run browser suite 7m55s (282 passed), five-layout census 1m44s, and
standalone bundle check 2s. Standalone artifact privacy also passed. A sampled
browser process tree used 12.73 GiB, within the existing 16 GiB ceiling.

The first gate stopped on an introduced segmentation-count copy violation; the
shared count formatter corrected it before the green run. The separate built-agentic
suite found an outdated exact CSP expectation that omitted the fixed paired worker.
The same failure reproduced on unchanged baseline `7d1c3b369` using the same Node,
config and exact test title (25.115s in the retained reproduction). The test now
pins both cloud origins and literal `http://127.0.0.1:48732` independently of the
production policy. Exact equality, wildcard refusal and all other CSP assertions
remain. No production network policy changed.

At `790a473335948dfc2ddd57e82f23c90d2bd0dadd`, all 40 built-agentic browser tests
passed in 2.4m, as did agentic privacy and the official bundle/shape/precache/WASM
checks. That revision differs from the full-gate revision only in the corrected
agentic test. Final gzip bytes are entry 271,179; boot 633,527; install precache
1,438,379; Agent family 796,169 / 797,000 (831 headroom); non-Agent on-demand 496,608.
The 110 precache URLs and WASM allowlist pass. Across 166 source maps, native SAM 3.1
code is absent and 639 Agent-family source paths contain no duplicates.

The six trained-SAM workflow receipts remain bound to `06b65f1bd`. Subsequent runtime
changes only format the segmentation status count; the final test correction and
documentation do not alter executable runtime behavior. The native workflow
package's independent audit verified all 18 full-size PNG file/decoded-pixel hashes,
24 workflow screenshots, exact publication/history, and both lifecycle refusals.
No paid/provider calls were made. Live model judgment, image-generation quality,
diverse-image mask accuracy, excluded exemplar mode and video are not claimed.

Retained evidence is under `.artifacts/retained/sam-autonomy-implementation/`:
`final-node24-gate-2.log`, `agentic-e2e-qualified.log`, both privacy logs,
`agentic-budget-qualified.log`, and `final-verification-790a47333.json`. The original
red logs and the baseline reproduction receipt/log are retained rather than replaced.
The final documentation commit preserves the qualified source trees. Root checks
main for drift and lands locally by fast-forward after documentation verification;
push and deployment remain unperformed. All owned verification servers and native
SAM children are stopped; the owned Colima profile remains stopped.
