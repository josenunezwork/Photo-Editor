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
