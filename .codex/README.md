# `.codex/` — milestone specs

Every milestone is specified here before it is implemented (see `CLAUDE.md`). This index groups
specifications and implementation records by series. `npm run docs:check` fails
if a spec is missing, so add a row when you add a spec. Deviations from a spec are recorded inside the spec file itself
(spec-authoring playbook, removed 2026-12-06). Outcomes live in
[PLAN.md](../PLAN.md) and its [dated archives](../docs/plan/). This index describes
subjects, not whether an assignment is currently active or complete.

## Reading a historical specification

A spec records an assignment, suggested design, constraints, and acceptance
criteria. Later deviation and completion notes explain what implementation found.
Read those notes and the owning plan outcome before treating an original proposal
as current work. Draft status is not an authority grant, and a completed bounded
round can still retain unscheduled follow-ups.

The `I1`–`I489`, PT, and UXP items are recorded in plan archives; they are different
series from the later `imp*`, `ax*`, and other specification files below. Prefixes
organize related records and do not determine implementation status.

## How the prefixes relate

| Prefix | Series | Where the outcome is recorded |
|---|---|---|
| `m<N>` | Foundation milestones M0–M7 | `docs/plan/01-…` |
| *(none)* | Improvement items `I1`–`I489`, PT, UXP — **no specs were written**; the PLAN entry is the spec | `docs/plan/02-…06-…` |
| `imp<N>` | IMP rounds (IMP13 onward have specs) | `docs/plan/07-…`, `09-…`, and `PLAN.md` for IMP62 |
| `ax<N>` | Agent-experience lanes | `docs/plan/10-…` |
| `dt<N>`, `cs<N>` | Designer Team, Creative Studio | `docs/plan/08-…` |
| `fa<N>` | Frontier agency | `docs/plan/09-…` |
| `qr<N>`, one-offs | Quality rounds and single repairs | `docs/plan/12-…`, `15-…`, and `PLAN.md` |
| `cr<N>` | Canvas Reply program (the asking experience) | `docs/plan/13-…` |
| `cc<N>` | Creative Continuity (selective correction, instruments, references and series) | `docs/plan/14-…` |
| `cp<N>` | Creative Partner (Ask, involvement, context and draft-first series; CP00–CP19 execution packets) | `docs/plan/14-…` and `15-…` |
| *(north star only)* | One Agent Surface (OAS M1–M5): the consent ladder becomes a declared proof rule on one Agent Run intake — no per-milestone specs; the north star's § Integration record is the spec | [`north-star-one-agent-surface.md`](north-star-one-agent-surface.md) and `PLAN.md` |

## North-star program plans

`north-star-<program>.md` — the standing description of a multi-milestone program (agent experience, agent perception, Creative Studio, Designer Team, frontier agency, outcome editor, UX/agent sweep). Read one before any lane in its program.

| Spec | Title |
|---|---|
| [`north-star-agent-experience.md`](north-star-agent-experience.md) | North star — the Agent Experience program (AX) |
| [`north-star-agent-perception.md`](north-star-agent-perception.md) | North star: the Sighted Agent (IMP43–47) |
| [`north-star-canvas-reply.md`](north-star-canvas-reply.md) | North star — the Canvas Reply program (CR1–CR9) |
| [`north-star-creative-continuity.md`](north-star-creative-continuity.md) | North star — Creative Continuity (CC0–CC9), implementation waves |
| [`north-star-creative-partner.md`](north-star-creative-partner.md) | North star — Creative Partner, detailed experience and seven delivery waves |
| [`north-star-creative-studio.md`](north-star-creative-studio.md) | North star: Creative Studio (written retroactively 2026-08-17) |
| [`north-star-cycle2-daily-driver.md`](north-star-cycle2-daily-driver.md) | North star, cycle 2: the Daily Driver (IMP48–53) |
| [`north-star-designer-team.md`](north-star-designer-team.md) | North star: the Designer Team (DT0–DT8) — DRAFT for owner review, 2026-08-17 |
| [`north-star-frontier-agency-plan.md`](north-star-frontier-agency-plan.md) | Frontier agency — implementation plan, milestones 1–7 |
| [`north-star-frontier-agency.md`](north-star-frontier-agency.md) | North star — Frontier agency |
| [`north-star-general-image-agent.md`](north-star-general-image-agent.md) | General image agent — owner-selected hybrid runtime, method invention, experiments, evidence and proposed implementation program |
| [`gia-feedback-investigation.md`](gia-feedback-investigation.md) | General image feedback, detailed inspection, honest review and full-chain qualification |
| [`gia-multitask-assignments.md`](gia-multitask-assignments.md) | Fable-planned compound assignments, continued tasks, requirement evidence and reversible step layers |
| [`gia-steerable-assignment.md`](gia-steerable-assignment.md) | Fable-planned safe holds, queued directions, visible progress and preview-first task workspace |
| [`gia-requirement-continuation.md`](gia-requirement-continuation.md) | Fable-planned requirement continuation, retained accepted results and refined image-task workspace |
| [`gia-repair-continuity.md`](gia-repair-continuity.md) | Fable-planned repair continuity, truthful working references and focused task review |
| [`gia-adaptive-guidance.md`](gia-adaptive-guidance.md) | Fable-planned adaptive attempt feedback and accessible question decisions |
| [`gia-fluid-workspace.md`](gia-fluid-workspace.md) | Fable-planned photo-led intake, truthful live status and fluid review workspace |
| [`gia-stage-caption.md`](gia-stage-caption.md) | Fable-planned contextual image caption, review evidence and quieter task surface |
| [`gia-direction-clarity.md`](gia-direction-clarity.md) | Fable-design-informed direction feedback and concise current review evidence |
| [`gia-timely-steering.md`](gia-timely-steering.md) | General Image — truthful deadline/budget steering admission ahead of variants revocation, retained drafts and consolidated direction controls (2026-11-03) |
| [`gia-sam21-selection.md`](gia-sam21-selection.md) | Fixed SAM 2.1 inference on this Mac and reviewed ordinary selections |
| [`gia-autonomous-regions.md`](gia-autonomous-regions.md) | Task-bound SAM regions, masked native compositions and qualified model capabilities |
| [`gia-region-mask-experiments.md`](gia-region-mask-experiments.md) | Region masks for local experiments, and deterministic framing and swatch-recolour helpers (2026-11-11) |
| [`gia-sam-cross-check.md`](gia-sam-cross-check.md) | SAM cross-check: label on a box, unreliable flag, twelve text masks (2026-11-12) |
| [`gia-ask-image-services.md`](gia-ask-image-services.md) | Scenes and removals from Ask's box through the image service, and what a task reserved (2026-11-12) |
| [`gia-rough-edges.md`](gia-rough-edges.md) | Two lanes after the first live app runs: a refusal cause the person can act on, a lower default allowance, helpers offered by `npm run engine`; mask cleanup, edge refinement and a visible contact shadow (2026-11-12) |
| [`gia-harness-reduction.md`](gia-harness-reduction.md) | Three serial removal lanes: private intermediate images, Sets, and SAM 2 replaced by SAM 3.1 (2026-11-12) |
| [`ask6-uncluttered-ask.md`](ask6-uncluttered-ask.md) | Four parallel lanes: the box as the panel, no setup page, options on the box, consent once, one name, the result on the photo only (2026-11-12) |
| [`ask4-engine-experience.md`](ask4-engine-experience.md) | Seven bounded changes: work shown on the photo, Start drop area, Layer Tools, after-Keep repeat, sample, tab-kept connection, Agent Run in Advanced Details (2026-11-12) |
| [`ask3-result-on-canvas.md`](ask3-result-on-canvas.md) | The engine's result as a before/after layer over the photo with Keep, Try Again and Discard (2026-11-12) |
| [`ask2-one-box.md`](ask2-one-box.md) | Ask's text box sends to the image engine once one task has been set up by hand in the page session (2026-11-12) |
| [`ask1-first-screen.md`](ask1-first-screen.md) | Ask's first screen reduced to a photo target, starters and the composer; other controls behind one disclosure (2026-11-12) |
| [`gia-sam-quality.md`](gia-sam-quality.md) | SAM-aware bounded repair, planning phases and independent composition evidence |
| [`gia-model-routing.md`](gia-model-routing.md) | Stage-specific model routing, disclosed model allowance and independent request concurrency |
| [`gia-model-skills.md`](gia-model-skills.md) | Model-created image methods, tested reuse, project library and expert routing |
| [`gia-method-proof.md`](gia-method-proof.md) | Separate visual acceptance from host-observed method testing and reuse |
| [`gia-generative-methods.md`](gia-generative-methods.md) | Reusable generative recipes, checked first actions and explicit localization fallback |
| [`gia-image-concurrency.md`](gia-image-concurrency.md) | Independent bounded remote-image work without blocking local SAM and Python |
| [`gia-method-qualification.md`](gia-method-qualification.md) | Expert first-example qualification, cheap compatible reuse and stronger set canaries |
| [`gia-efficient-repair.md`](gia-efficient-repair.md) | Appearance invariants, progress-aware strategy, review affordability and checked individual repair |
| [`gia-gemini-continuation.md`](gia-gemini-continuation.md) | Correct-key Gemini trials, cumulative accounting and evidence-driven planner fixes |
| [`gia-mask-coverage-availability.md`](gia-mask-coverage-availability.md) | Coverage-aware mask guidance and truthful image-service availability |
| [`gia-implementation-8h.md`](gia-implementation-8h.md) | Parallel implementation packages and deferred combined qualification |
| [`gia-parallel-task-repairs.md`](gia-parallel-task-repairs.md) | Source-reviewed task lifecycle, method storage, collection identity and bounded critic evidence repairs |
| [`diagnostic-raster-observation-design.md`](diagnostic-raster-observation-design.md) | Source-bound computed-map design outside candidate authority; original and registered-output implementations, scoped deviations and execution limits in the reliability-wave record |
| [`gia-collection-revisions.md`](gia-collection-revisions.md) | Source-implemented, runtime qualification deferred: exact selected-artifact repair through fresh individual/subset admissions, complete immutable frozen editions and separately granted verified export; old outcomes and charges remain historical |
| [`gia-original-image-reference.md`](gia-original-image-reference.md) | Historical ORIGINAL-reference design with current source implementation in the wave record; explicit recipient sharing and per-call binding, no runtime qualification |
| [`gia-representative-selection.md`](gia-representative-selection.md) | The closed contact-sheet and decision contract a collection's sample trial uses; its image-set authority was withdrawn 2026-11-12 |
| [`gia-collections.md`](gia-collections.md) | Streaming collection membership, durable shared allowance, bounded staging and explicit browser delivery |
| [`gia-sam-support-reuse.md`](gia-sam-support-reuse.md) | Bounded same-task SAM support reuse with fresh execution receipts and unchanged logical allowances |
| [`gia-collection-parameter-repair.md`](gia-collection-parameter-repair.md) | One optional numeric variant within a live collection attempt and its original aggregate allowance |
| [`gia-collection-sample-trial.md`](gia-collection-sample-trial.md) | One bounded sampled trial choice before child admission under the same collection allowance |
| [`gia-native-color-balance.md`](gia-native-color-balance.md) | Closed editable masked Color Balance using the existing native adjustment |
| [`gia-collection-shared-reference.md`](gia-collection-shared-reference.md) | One fixed quota-counted PNG reference for saved Python collection methods |
| [`gia-collection-method-learning.md`](gia-collection-method-learning.md) | Explicit checked learning-source handoff while retaining an unsubmitted collection draft |
| [`gia-collection-compact-execution.md`](gia-collection-compact-execution.md) | Binding-only original Python execution derived from worker-owned collection inputs |
| [`gia-collection-individual-edit.md`](gia-collection-individual-edit.md) | Checked original-source handoff from a failed collection item into a fresh ordinary edit |
| [`gia-collection-review-sheet.md`](gia-collection-review-sheet.md) | Bounded retained before/after previews for paged collection review |
| [`gia-prepared-reference-methods.md`](gia-prepared-reference-methods.md) | Closed V4 Python methods combining fresh source SAM support with one exact reference |
| [`gia-current-candidate-image-input.md`](gia-current-candidate-image-input.md) | One-off image-service CURRENT input with private output, accepted review and current-selection proof |
| [`gia-native-adjustment-continuation.md`](gia-native-adjustment-continuation.md) | Closed one-to-four editable adjustments over ORIGINAL or an attested accepted CURRENT base |
| [`gia-existing-text-update.md`](gia-existing-text-update.md) | Checked content-only update of the active observed native editable text layer with exact Undo resources |
| [`gia-multi-object-support-methods.md`](gia-multi-object-support-methods.md) | Immutable V5 source-only support sets with complete named censuses and fixed operation/resource accounting |
| [`gia-source-comparison-review.md`](gia-source-comparison-review.md) | Provider-private source and candidate comparisons before canonical critique admission |
| [`gia-localized-quality-evidence.md`](gia-localized-quality-evidence.md) | Negotiated source-relative findings and nonissues bound to the actual offered review views |
| [`gia-continuation-review.md`](gia-continuation-review.md) | Verified actual parent evidence for goal-relative continuation criticism within existing bounds |
| [`gia-qualified-python-tools.md`](gia-qualified-python-tools.md) | Node-only discovery of explicitly qualified immutable Python helper images |
| [`gia-bounded-image-toolkit.md`](gia-bounded-image-toolkit.md) | Exact-image experimental composition, planar warp and patch recolor helpers |
| [`gia-local-repair-integration.md`](gia-local-repair-integration.md) | Local integration of a reviewed unsuccessful proposal with its exact retained input parent |
| [`gia-current-region-input.md`](gia-current-region-input.md) | SAM regions and checked local Python over an accepted working image within original protection |
| [`gia-image-response-diagnostics.md`](gia-image-response-diagnostics.md) | Closed request-local failure diagnostics with unchanged paid accounting and admission |
| [`gia-reviewed-repair-image-input.md`](gia-reviewed-repair-image-input.md) | One-use image repair from an independently reviewed unsuccessful candidate without widening its retained footprint |
| [`gia-private-native-stage.md`](gia-private-native-stage.md) | Private raster staging and exact History recovery; existing-raster replacement remains internal |
| [`gia-planner-semantic-inventory.md`](gia-planner-semantic-inventory.md) | Goal-relative source inventory and reusable mask-failure guidance without extra calls |
| [`gia-gemini-2k-image-option.md`](gia-gemini-2k-image-option.md) | Trusted opt-in 2K image carrier with unchanged task limits and 1K default |
| [`gia-experimental-original-detail-image.md`](gia-experimental-original-detail-image.md) | Explicit Node-only Gemini native ORIGINAL detail reference experiment with unchanged default transport |
| [`gia-jpeg-runner-qualification.md`](gia-jpeg-runner-qualification.md) | Exact-lock worker execution qualification with a retained baseline coverage refusal |
| [`gia-worker-static-gates.md`](gia-worker-static-gates.md) | Worker cleanup semantics and inherited static-check recovery |
| [`north-star-outcome-editor.md`](north-star-outcome-editor.md) | North star — the Outcome Editor |
| [`north-star-one-agent-surface.md`](north-star-one-agent-surface.md) | North star — One Agent Surface (OAS): the ladder moves into the grant; one intake, four consent rungs, pauses inside the run (2026-09-16) |
| [`north-star-ux-agent-improvements.md`](north-star-ux-agent-improvements.md) | North star — the UX and agent improvement sweep (2026-08-24) |

## M — foundation milestones

`m<N>-<slug>.md` — the original build, M0 scaffold through M7 robustness. Archived plan: `docs/plan/01-foundation-m0-m7.md`.

| Spec | Title |
|---|---|
| [`m0-scaffold.md`](m0-scaffold.md) | M0 — Scaffold & design system |
| [`m1-engine.md`](m1-engine.md) | M1 — WebGL2 engine core & document model |
| [`m2-layers.md`](m2-layers.md) | M2 — Layers, masks & blend modes |
| [`m3-adjustments.md`](m3-adjustments.md) | M3 — Adjustments & filters (GEGL-style node graph) |
| [`m4-paint-select.md`](m4-paint-select.md) | M4 — Paint & selection tools |
| [`m5-io-history.md`](m5-io-history.md) | M5 — Import/export & history |
| [`m6-polish.md`](m6-polish.md) | M6 — Polish, keymap, menu wiring, performance, QA. (Final pass — make it cohesive & demo-ready.) |
| [`m6a-fixes.md`](m6a-fixes.md) | M6a — Correctness fixes & functional completeness |
| [`m6b-polish.md`](m6b-polish.md) | M6b — Polish & QA |
| [`m7-robustness.md`](m7-robustness.md) | M7 — Robustness fixes (final bug-hunt) |

## IMP — improvement rounds

`imp<N>[letter]-<slug>.md` — the numbered improvement rounds from IMP13 onward, one file per round or per lane (`imp61a`…`imp61f`). **Not the same series as the `I1`–`I489` improvement items** in `docs/plan/02`–`05`, which never had specs. `imp31r`/`imp31rc` are the re-land of IMP31.

| Spec | Title |
|---|---|
| [`imp13-a-automation-unpin.md`](imp13-a-automation-unpin.md) | IMP13 Lane A — Unpin `src/lib/automation` from the entry chunk |
| [`imp13-b-editor-behind-hub.md`](imp13-b-editor-behind-hub.md) | IMP13 Lane B — Move the editor surface behind the hub's lazy boundary |
| [`imp13-c-retinex-surround.md`](imp13-c-retinex-surround.md) | IMP13 Lane C — Alpha-aware Retinex Gaussian surround |
| [`imp13-d-budget-reconciliation.md`](imp13-d-budget-reconciliation.md) | IMP13 Lane D — Bundle-budget reconciliation and closeout |
| [`imp14-a-export-formats.md`](imp14-a-export-formats.md) | IMP14 Lane A — Export: BMP, PDF, and copyright metadata |
| [`imp14-b-tools.md`](imp14-b-tools.md) | IMP14 Lane B — Tools: wand tolerance preview and radial-N symmetry |
| [`imp14-c-color-erase.md`](imp14-c-color-erase.md) | IMP14 Lane C — Color erase blend mode |
| [`imp14-d-layer-multiselect.md`](imp14-d-layer-multiselect.md) | IMP14 Lane D — Layers-panel multi-select, plus clipboard copy scale |
| [`imp14-e-raw-ingest.md`](imp14-e-raw-ingest.md) | IMP14 Lane E — RAW ingest (the WASM guardrail amendment) |
| [`imp15-a-run-rollback.md`](imp15-a-run-rollback.md) | IMP15 Lane A — Run Rollback: "Undo this entire run" |
| [`imp15-b-run-replay.md`](imp15-b-run-replay.md) | IMP15 Lane B — Run Replay: step-through scrubber |
| [`imp15-c-run-compare.md`](imp15-c-run-compare.md) | IMP15 Lane C — Run Compare: A/B two runs |
| [`imp15-common.md`](imp15-common.md) | IMP15 — Agent Harness Round: shared contract (read before any lane) |
| [`imp15-d-budget-hud.md`](imp15-d-budget-hud.md) | IMP15 Lane D — Live Budget HUD (burndown) |
| [`imp15-e-local-planner.md`](imp15-e-local-planner.md) | IMP15 Lane E — Local Planner: provider-free Agent Run |
| [`imp15-f-procedure-recorder.md`](imp15-f-procedure-recorder.md) | IMP15 Lane F — Run → Procedure recorder |
| [`imp15-g-goal-composer.md`](imp15-g-goal-composer.md) | IMP15 Lane G — Goal Composer & Preflight |
| [`imp15-h-keyboard-a11y.md`](imp15-h-keyboard-a11y.md) | IMP15 Lane H — Keyboard map & screen-reader narration |
| [`imp15-i-step-explanation.md`](imp15-i-step-explanation.md) | IMP15 Lane I — "Why this step?" explanation card |
| [`imp15-j-agent-insights.md`](imp15-j-agent-insights.md) | IMP15 Lane J — Agent Insights: the history ledger as a picture |
| [`imp16-a-tonal-brushes.md`](imp16-a-tonal-brushes.md) | IMP16 Lane A — Tonal & effect brushes: Dodge/Burn, Sponge, Blur/Sharpen, Smudge |
| [`imp16-b-brush-engine.md`](imp16-b-brush-engine.md) | IMP16 Lane B — Custom image brush tips |
| [`imp16-c-smart-selection.md`](imp16-c-smart-selection.md) | IMP16 Lane C — Magnetic Lasso (Intelligent Scissors) + Select by Color Range |
| [`imp16-d-perspective-transform.md`](imp16-d-perspective-transform.md) | IMP16 Lane D — Perspective / skew / distort transform (non-destructive layer quad) |
| [`imp16-e-vector-paths.md`](imp16-e-vector-paths.md) | IMP16 Lane E — Pen tool, paths, and shape layers (vector sidecar) |
| [`imp16-f-photo-merge-lens.md`](imp16-f-photo-merge-lens.md) | IMP16 Lane F — Photography algorithms: Lens Correction op, Exposure Fusion, Focus Stacking |
| [`imp17-a-green-loop.md`](imp17-a-green-loop.md) | IMP17 Lane A — verify-loop trust & gates (sweep DO-NOW 1, 2, 8a–f) |
| [`imp17-b-hot-path.md`](imp17-b-hot-path.md) | IMP17 Lane B — interaction hot-path waste (sweep DO-NOW 5, 6, 7, 9 + B2) |
| [`imp17-c-undo-bytes.md`](imp17-c-undo-bytes.md) | IMP17 Lane C — byte-bounded undo & GPU caches (sweep B1 + checkpoint riders; flagship) |
| [`imp17-common.md`](imp17-common.md) | IMP17 — common contract for every lane agent (read this + AGENTS.md before your lane spec) |
| [`imp17-d-filter-bounds.md`](imp17-d-filter-bounds.md) | IMP17 Lane D — bound the CPU filters (sweep B3) |
| [`imp17-e-print-metadata.md`](imp17-e-print-metadata.md) | IMP17 Lane E — print/metadata exit (sweep B4) |
| [`imp17-f-saved-selections.md`](imp17-f-saved-selections.md) | IMP17 Lane F — saved selections (sweep B5) |
| [`imp17-g-protection.md`](imp17-g-protection.md) | IMP17 Lane G — protection & feedback surfacing (sweep DO-NOW 3, 4 + B7 core) |
| [`imp17-h-test-truth.md`](imp17-h-test-truth.md) | IMP17 Lane H — test truth (sweep B6; floors deferred to owner's measured run) |
| [`imp17-i-exif.md`](imp17-i-exif.md) | IMP17 Lane I — EXIF capture metadata (sweep second tier; owner-approved for this round) |
| [`imp17-sweep-brief.md`](imp17-sweep-brief.md) | IMP17 sweep brief (source artifact) |
| [`imp18-a-parity-gate.md`](imp18-a-parity-gate.md) | IMP18 Lane A — Agent-parity gate (track T1, size S, **merges first**) |
| [`imp18-b-cassette-corpus.md`](imp18-b-cassette-corpus.md) | IMP18 Lane B — recorded-response cassette corpus, CI evidence ladder, model-literal consolidation |
| [`imp18-c-plan-mode.md`](imp18-c-plan-mode.md) | IMP18 Lane C — Agent Run Plan Mode (track T3, round flagship) |
| [`imp18-common.md`](imp18-common.md) | IMP18 — common contract for every lane agent (read this + AGENTS.md before your lane spec) |
| [`imp18-d-checkpoint-rewind.md`](imp18-d-checkpoint-rewind.md) | IMP18 Lane D — checkpoint rewind (track T4, size M) |
| [`imp18-e-structured-params.md`](imp18-e-structured-params.md) | IMP18 Lane E — structured parameters for dialog commands + selection agent ops (track T5, size M) |
| [`imp18-f-agent-policy.md`](imp18-f-agent-policy.md) | IMP18 Lane F — tighten-only persistent agent policy |
| [`imp18-g-mcp-companion.md`](imp18-g-mcp-companion.md) | IMP18 Lane G — MCP server on the local dev companion (Track T6, size L, merges LAST) |
| [`imp19-a-incremental-compositing.md`](imp19-a-incremental-compositing.md) | IMP19 Lane A — Incremental compositing (round flagship, engine core) |
| [`imp19-b-color-managed-tiff.md`](imp19-b-color-managed-tiff.md) | IMP19 Lane B — color-managed output policy (ADR 0017) + 16-bit TIFF export |
| [`imp19-c-human-byte-admission.md`](imp19-c-human-byte-admission.md) | IMP19 Lane C — human-path GPU byte admission (size M) |
| [`imp19-common.md`](imp19-common.md) | IMP19 — common contract for every lane agent (read this + AGENTS.md before your lane spec) |
| [`imp19-d-quick-mask.md`](imp19-d-quick-mask.md) | IMP19 Lane D — GIMP-style Quick Mask (size M) |
| [`imp19-e-structure-hygiene.md`](imp19-e-structure-hygiene.md) | IMP19 Lane E — structure/hygiene: parallel-safe moves & deletions (E1) + serial editorStore leaf-slice tail (E2) (size M) |
| [`imp19-f-boot-set-tuning.md`](imp19-f-boot-set-tuning.md) | IMP19 Lane F — boot-set tuning (size S, **merges before the additive lanes are measured**) |
| [`imp19-g-cassette-tier.md`](imp19-g-cassette-tier.md) | IMP19 Lane G — cassette evidence tier in the eval ladder |
| [`imp20-a-layer-mask-authoring.md`](imp20-a-layer-mask-authoring.md) | IMP20 Lane A — Agent layer-mask authoring (`gimpshop.manage_layer_mask`) |
| [`imp20-b-export-request.md`](imp20-b-export-request.md) | IMP20 Lane B — Agent-proposed export (`gimpshop.request_export`) |
| [`imp20-c-color-range-selection.md`](imp20-c-color-range-selection.md) | IMP20 Lane C — Browser-local `color-range` selection for agents |
| [`imp20-common.md`](imp20-common.md) | IMP20 — common brief (read before your lane spec) |
| [`imp20-cp-closed-set-assertions.md`](imp20-cp-closed-set-assertions.md) | IMP20 checkpoint — update the pinned closed-set assertions |
| [`imp20-d-run-continuation.md`](imp20-d-run-continuation.md) | IMP20 Lane D — Run continuation after a terminal outcome |
| [`imp20-e-run-workspace-split.md`](imp20-e-run-workspace-split.md) | IMP20 Lane E — Split `AgentRunWorkspace.tsx` (serial tail) |
| [`imp20-f-carried-debt.md`](imp20-f-carried-debt.md) | IMP20 Lane F — Carried-debt closeout from IMP18/IMP19 |
| [`imp21-a-layer-authoring.md`](imp21-a-layer-authoring.md) | IMP21 Lane A — Agent layer authoring (`add-layer`, adjustment layers) |
| [`imp21-b-core-photo-ops.md`](imp21-b-core-photo-ops.md) | IMP21 Lane B — The four core photo ops (array-valued and map-valued params) |
| [`imp21-c-look-preset-breadth.md`](imp21-c-look-preset-breadth.md) | IMP21 Lane C — Look-preset breadth |
| [`imp21-common.md`](imp21-common.md) | IMP21 — common brief (read before your lane spec) |
| [`imp21-cp-closed-set-assertions.md`](imp21-cp-closed-set-assertions.md) | IMP21 checkpoint — closed-set assertions + restore a lost safety proof |
| [`imp21-d-mutation-economics.md`](imp21-d-mutation-economics.md) | IMP21 Lane D — Mutation-budget economics (ADR 0020) |
| [`imp21-e-tool-surface-integrity.md`](imp21-e-tool-surface-integrity.md) | IMP21 Lane E — Tool-surface integrity (one table, compile-locked) |
| [`imp21-f-keyless-agent-coverage.md`](imp21-f-keyless-agent-coverage.md) | IMP21 Lane F — Keyless agent coverage via the local planner |
| [`imp22-a-anchor-vocabulary.md`](imp22-a-anchor-vocabulary.md) | IMP22 Lane A — Anchor-snap vocabulary for transform_layer |
| [`imp22-b-document-geometry.md`](imp22-b-document-geometry.md) | IMP22 Lane B — Document geometry (flips, quarter rotations, image size) |
| [`imp22-c-selection-from-geometry.md`](imp22-c-selection-from-geometry.md) | IMP22 Lane C — Selection from layer and text geometry |
| [`imp22-common.md`](imp22-common.md) | IMP22 — common brief (read this before your lane spec) |
| [`imp22-d-continuation-carry.md`](imp22-d-continuation-carry.md) | IMP22 Lane D — Continuation context carry (ADR 0020's admitted path) |
| [`imp22-e-schema-binding.md`](imp22-e-schema-binding.md) | IMP22 Lane E — Provider-schema binding, compile-locked (finish IMP21-E) |
| [`imp22-f-browser-truth.md`](imp22-f-browser-truth.md) | IMP22 Lane F — Browser truth: make the agent-run e2e suite runnable, current, and run |
| [`imp23-a-plan-step-vocabulary.md`](imp23-a-plan-step-vocabulary.md) | IMP23 Lane A — plan step vocabulary v2 |
| [`imp23-b-plan-scoped-proof.md`](imp23-b-plan-scoped-proof.md) | IMP23 Lane B — deferrable widening + plan-scoped proof |
| [`imp23-c-plan-budgets.md`](imp23-c-plan-budgets.md) | IMP23 Lane C — plan-scoped budgets |
| [`imp23-common.md`](imp23-common.md) | IMP23 — common brief (read this before your lane spec) |
| [`imp23-d-standing-consent.md`](imp23-d-standing-consent.md) | IMP23 Lane D — standing preview consent (plan-scoped) |
| [`imp23-e-local-planner-plans.md`](imp23-e-local-planner-plans.md) | IMP23 Lane E — local planner emits plans |
| [`imp23-f-browser-truth.md`](imp23-f-browser-truth.md) | IMP23 Lane F — browser truth: one rich goal |
| [`imp24-a-flag-split.md`](imp24-a-flag-split.md) | IMP24 Lane A — the flag split |
| [`imp24-b-on-demand-segment.md`](imp24-b-on-demand-segment.md) | IMP24 Lane B — on-demand segment, precache exclusion, budget split |
| [`imp24-c-workspace-shrink.md`](imp24-c-workspace-shrink.md) | IMP24 Lane C — shrink the workspace |
| [`imp24-common.md`](imp24-common.md) | IMP24 — common brief (read this before your lane spec) |
| [`imp24-d-keyless-first-ux.md`](imp24-d-keyless-first-ux.md) | IMP24 Lane D — keyless-first UX |
| [`imp24-e-lexicon-breadth.md`](imp24-e-lexicon-breadth.md) | IMP24 Lane E — the keyless lexicon is now the product |
| [`imp24-f-shipped-artifact-truth.md`](imp24-f-shipped-artifact-truth.md) | IMP24 Lane F — shipped-artifact truth |
| [`imp25-agent-cost-budget.md`](imp25-agent-cost-budget.md) | IMP25 — Cost budgets are not authority budgets |
| [`imp26-visual-history-scrubber.md`](imp26-visual-history-scrubber.md) | IMP26 — Visual history scrubber |
| [`imp27-canvas-annotations.md`](imp27-canvas-annotations.md) | IMP27 — Canvas-anchored annotations |
| [`imp28-pixel-provenance-inspector.md`](imp28-pixel-provenance-inspector.md) | IMP28 — Pixel provenance inspector |
| [`imp29-outcome-repair-loop.md`](imp29-outcome-repair-loop.md) | IMP29 — Outcome-driven repair loop |
| [`imp30-agent-ux-foundation.md`](imp30-agent-ux-foundation.md) | IMP30 — Agent UX overhaul: the shared foundation |
| [`imp31-detail-refinement.md`](imp31-detail-refinement.md) | IMP31 — The detail pass |
| [`imp31r-merge-plan.md`](imp31r-merge-plan.md) | IMP31R merge plan — how `imp31r-reland` lands on main without losing anything |
| [`imp31r-reland-manual-and-evidence.md`](imp31r-reland-manual-and-evidence.md) | IMP31R — re-land the lost IMP31 lane: manual truth pass, screenshot atlas, live-Gemini hardening |
| [`imp31rc-live-path-admission-wiring.md`](imp31rc-live-path-admission-wiring.md) | IMP31RC — wire the admission descriptor into the billed live-eval path |
| [`imp32-photo-action-parameters.md`](imp32-photo-action-parameters.md) | IMP32 — Parameterised, previewable photo actions |
| [`imp33-editable-pen-anchors.md`](imp33-editable-pen-anchors.md) | IMP33 — Editable Pen anchors |
| [`imp36-repair-picked-value.md`](imp36-repair-picked-value.md) | IMP36 — Operator-picked values for repair re-attempts (needs ADR 0028) |
| [`imp48-blend-if.md`](imp48-blend-if.md) | IMP48 — Blend If |
| [`imp49-psd-layer-effects-import.md`](imp49-psd-layer-effects-import.md) | IMP49 — PSD layer-effects import |
| [`imp51-channels-panel.md`](imp51-channels-panel.md) | IMP51 — Channels panel |
| [`imp53-tool-registry.md`](imp53-tool-registry.md) | IMP53 — Single-source tool registry |
| [`imp54-god-component-decomposition.md`](imp54-god-component-decomposition.md) | IMP54 — God-component decomposition, and what the render-cost claim actually is |
| [`imp55-audit-remainder.md`](imp55-audit-remainder.md) | IMP55 — The audit remainder: budget truth, GPU truth, lossless project pixels, and two structure claims |
| [`imp56-convention-becomes-enforcement.md`](imp56-convention-becomes-enforcement.md) | IMP56 — Convention becomes enforcement |
| [`imp57-on-device-cognition-and-autonomy.md`](imp57-on-device-cognition-and-autonomy.md) | IMP57 — On-device cognition, and an autonomy budget that matches it |
| [`imp58-report-card-remediation.md`](imp58-report-card-remediation.md) | IMP58 — The five findings the module report card ranked worth doing |
| [`imp59-the-remainder.md`](imp59-the-remainder.md) | IMP59 — The remainder: ui/canvas, the copy violations, and the god files that are left |
| [`imp60b-budget.md`](imp60b-budget.md) | IMP60B — Turn-budget exhaustion, said out loud |
| [`imp60c-cassette.md`](imp60c-cassette.md) | IMP60C — The vacuous cassette green, made legible |
| [`imp60d-blur.md`](imp60d-blur.md) | IMP60D — Regional Blur admits the photograph people actually have |
| [`imp61a-fa7-benchmark-landing.md`](imp61a-fa7-benchmark-landing.md) | IMP61A — Land the stranded FA7 task-success benchmark, and make `PLAN.md` true again |
| [`imp61b-plan-observation-budget.md`](imp61b-plan-observation-budget.md) | IMP61B — Plan Mode cannot afford the repair loop it is supposed to enable |
| [`imp61c-undo-net-scale.md`](imp61c-undo-net-scale.md) | IMP61C — Scale the undo net (Frontier M3) |
| [`imp61d-workspace-decomposition-scanner-first.md`](imp61d-workspace-decomposition-scanner-first.md) | IMP61D — AgentRunWorkspace decomposition, scanners first |
| [`imp61e-provider-cliffs.md`](imp61e-provider-cliffs.md) | IMP61E — Three silent cliffs in the provider path |
| [`imp61f-proposal-identity-and-grammar.md`](imp61f-proposal-identity-and-grammar.md) | IMP61F — Proposal identity, and a policy grammar that refuses ordinary English |
| [`imp62-improvement-round.md`](imp62-improvement-round.md) | IMP62 — the improvement round, drawn from the re-screened sweep |

## AX — agent-experience program

`ax<N>-<slug>.md` — the 33 lanes of the 2026-08-27..30 program. Plan archive: `docs/plan/10-agent-experience-ax.md`.

| Spec | Title |
|---|---|
| [`ax1-policy-dispatch-seam.md`](ax1-policy-dispatch-seam.md) | AX1 — The execution-policy dispatch seam |
| [`ax2-region-seam.md`](ax2-region-seam.md) | AX2 — The region seam: one run core, three regions, five membership files |
| [`ax3-bundle-runway.md`](ax3-bundle-runway.md) | AX3 — Bundle runway: reserve the roots before the program emits a byte |
| [`ax4-authority-round.md`](ax4-authority-round.md) | AX4 — The authority round: eight ADRs, written once, coherently |
| [`ax5-brief-object-and-queue.md`](ax5-brief-object-and-queue.md) | AX5 — The brief object, and an inbox that queues instead of bouncing |
| [`ax6-assignment-record.md`](ax6-assignment-record.md) | AX6 — The Assignment: a durable unit above the run |
| [`ax7-trust-track-record.md`](ax7-trust-track-record.md) | AX7 — Delegation profiles, and a track record that has to be earned |
| [`ax8-cost-disclosure.md`](ax8-cost-disclosure.md) | AX8 — Run cost disclosure, and the authority to say a number at all |
| [`ax9-park-and-resume.md`](ax9-park-and-resume.md) | AX9 — Park and resume: making it safe to look away |
| [`ax10-goal-composition.md`](ax10-goal-composition.md) | AX10 — Goal composition: the brief interview, and legibility that already exists |
| [`ax11-decision-surfaces.md`](ax11-decision-surfaces.md) | AX11 — Decision surfaces: partial acceptance, batch triage, and post-run refine |
| [`ax12-narrative-and-waiting.md`](ax12-narrative-and-waiting.md) | AX12 — Narrative: the away digest, the waiting affordance, and failure storytelling |
| [`ax13-reference-attachments.md`](ax13-reference-attachments.md) | AX13 — Reference attachments: brief by example |
| [`ax14-region-briefs.md`](ax14-region-briefs.md) | AX14 — Region briefs: spatial delegation without coordinates |
| [`ax15-standing-project-brief.md`](ax15-standing-project-brief.md) | AX15 — The standing project brief, and a decision memory that outlives the run |
| [`ax16-scope-pill.md`](ax16-scope-pill.md) | AX16 — The scope pill: pilot-then-fleet as the stated shape of a run |
| [`ax17-project-fanout.md`](ax17-project-fanout.md) | AX17 — Project fan-out: one goal walks the project |
| [`ax18-review-inbox.md`](ax18-review-inbox.md) | AX18 — The Review Inbox: one place for everything waiting on a human |
| [`ax19-segment-train.md`](ax19-segment-train.md) | AX19 — The segment train: budget cliffs become a relay |
| [`ax20-overnight-shift.md`](ax20-overnight-shift.md) | AX20 — The overnight shift: sequential unattended execution, honestly scoped |
| [`ax21-library-restore-point.md`](ax21-library-restore-point.md) | AX21 — The Library restore point: a durable road back |
| [`ax22-numeric-verification.md`](ax22-numeric-verification.md) | AX22 — Numeric verification: discharge the verify fence with a measurement, and grade every step |
| [`ax23-segment-consent.md`](ax23-segment-consent.md) | AX23 — Segment-scoped preview consent: one grant, counted, revocable |
| [`ax24-earned-autonomy.md`](ax24-earned-autonomy.md) | AX24 — Earned autonomy: a trust dial that actually graduates |
| [`ax25-informed-repair.md`](ax25-informed-repair.md) | AX25 — Informed repair: show the fix before asking, and pre-authorize the retry |
| [`ax26-plan-board.md`](ax26-plan-board.md) | AX26 — The plan board: a tighten-only editable plan and a prediction scorecard |
| [`ax27-taste-ledger.md`](ax27-taste-ledger.md) | AX27 — The taste ledger: the verdicts you already give, kept as numbers |
| [`ax28-demonstration-compiler.md`](ax28-demonstration-compiler.md) | AX28 — The demonstration compiler: teach by doing |
| [`ax29-ghost-run.md`](ax29-ghost-run.md) | AX29 — Ghost run: speculate the whole task before the first click |
| [`ax30-critic-bench.md`](ax30-critic-bench.md) | AX30 — The critic bench: judge every edit, and finally feed the benchmark |
| [`ax31-centaur-turn.md`](ax31-centaur-turn.md) | AX31 — The centaur turn: the human as one tool call |
| [`ax32-procedure-provenance.md`](ax32-procedure-provenance.md) | AX32 — Procedure provenance: portable, signed, reviewable |
| [`ax33-touch-review.md`](ax33-touch-review.md) | AX33 — Touch review: the triage half of the lifecycle, on a phone |

## CR — Canvas Reply program

`cr<N>-<slug>.md` — the asking-experience program opened 2026-09-03 (`north-star-canvas-reply.md`): one spec per change, written by nine parallel Codex planning lanes and reviewed by the orchestrator. Status lives in `PLAN.md`.

| Spec | Title |
|---|---|
| [`cr1-canvas-reply.md`](cr1-canvas-reply.md) | CR1 — The canvas is the reply: show the exact proposal where the work lives |
| [`cr2-numbers-are-our-job.md`](cr2-numbers-are-our-job.md) | CR2 — Numbers are our job: direction words become visible shipped values |
| [`cr3-the-handle.md`](cr3-the-handle.md) | CR3 — The handle: finish the edit on the canvas |
| [`cr4-undo-is-the-consent.md`](cr4-undo-is-the-consent.md) | CR4 — Undo is the consent: the restore-backed keyless Instant posture |
| [`cr5-the-fan.md`](cr5-the-fan.md) | CR5 — The fan: refusal becomes a live choice |
| [`cr6-marks-on-the-photo.md`](cr6-marks-on-the-photo.md) | CR6 — Marks on the photo: the photo points back |
| [`cr7-circle-it.md`](cr7-circle-it.md) | CR7 — Circle it: reviewed regions become masked local adjustments |
| [`cr8-the-critics-speak.md`](cr8-the-critics-speak.md) | CR8 — The critics speak: measured dissent on frames, Guard, and Jobs |
| [`cr9-do-this-to-the-rest.md`](cr9-do-this-to-the-rest.md) | CR9 — Do this to the rest: one kept look, safely across the set |

## CC — Creative Continuity

`cc<N>-<slug>.md` — implementation plans opened 2026-09-06 after the owner's creative direction and parallel-planning request. Read [`north-star-creative-continuity.md`](north-star-creative-continuity.md) for the shared contract, ownership and wave schedule. These are plans; implementation and authority acceptance are recorded separately in `PLAN.md` and the assigned decisions.

| Spec | Title |
|---|---|
| [`cc0-contracts-and-authority.md`](cc0-contracts-and-authority.md) | CC0 — Contracts and authority decisions |
| [`cc1-session-and-correction-model.md`](cc1-session-and-correction-model.md) | CC1 — Session and correction model |
| [`cc2-regions-and-preservation.md`](cc2-regions-and-preservation.md) | CC2 — Reviewed regions and exact regional preservation |
| [`cc3-continuous-canvas-experience.md`](cc3-continuous-canvas-experience.md) | CC3 — Continuous canvas experience |
| [`cc4-instruments-and-directions.md`](cc4-instruments-and-directions.md) | CC4 — Instruments and retained directions |
| [`cc5-visual-planning-and-critique.md`](cc5-visual-planning-and-critique.md) | CC5 — Visual planning and comparative critique |
| [`cc6-references-and-series-memory.md`](cc6-references-and-series-memory.md) | CC6 — References and series memory |
| [`cc7-project-rehearsal-and-adaptation.md`](cc7-project-rehearsal-and-adaptation.md) | CC7 — Project rehearsal, exception review and bounded adaptation |
| [`cc8-experience-and-release-evidence.md`](cc8-experience-and-release-evidence.md) | CC8 — Experience and release evidence |
| [`cc9-integration-and-wave-execution.md`](cc9-integration-and-wave-execution.md) | CC9 — Integration and wave execution |
| [`cc-resource-evidence.md`](cc-resource-evidence.md) | CC8 — Native resource, fallback and mutation evidence |

## CP — Creative Partner

`cp<N>-<slug>.md` — numbered specifications supporting the [CP program](north-star-creative-partner.md). CP0–CP4 are documents; CP00–CP19 are the twenty owned execution packets in CP4.

| Spec | Title |
|---|---|
| [`cp0-contracts-and-decisions.md`](cp0-contracts-and-decisions.md) | CP0 — Canonical contracts, involvement and authority decisions |
| [`cp1-ask-experience.md`](cp1-ask-experience.md) | CP1 — Ask journeys, screen states, modes and accessibility |
| [`cp2-runtime-and-capabilities.md`](cp2-runtime-and-capabilities.md) | CP2 — Runtime, photographic capabilities, spatial proof and resources |
| [`cp3-context-series-and-migration.md`](cp3-context-series-and-migration.md) | CP3 — Project context, draft-first series, Activity and migration |
| [`cp4-execution-and-verification.md`](cp4-execution-and-verification.md) | CP4 — Twenty parallel work packets, wave gates and release evidence |
| [`cp-execution-ledger.md`](cp-execution-ledger.md) | CP implementation — active ownership, decisions and exact evidence |
| [`cp-metal-float-gaussian-refusal.md`](cp-metal-float-gaussian-refusal.md) | CP-METAL — Creative Partner refuses gaussian-blur proofs on RGBA16F under ANGLE Metal |
| [`cp-claude-handoff.md`](cp-claude-handoff.md) | CP stopping checkpoint — Claude continuation, isolated WIP, exact evidence and next work |

## DT — Designer Team

`dt<N>-<slug>.md` — DT0 foundation through DT8 quality lab. Plan archive: `docs/plan/08-creative-studio-and-designer-team.md`.

| Spec | Title |
|---|---|
| [`dt0-foundation.md`](dt0-foundation.md) | DT0 — Designer Team foundation |
| [`dt1-design-grammar.md`](dt1-design-grammar.md) | DT1 — Design Spec Grammar v2 compiler and renderer |
| [`dt2-real-council.md`](dt2-real-council.md) | DT2 — The real council |
| [`dt3-design-evaluators.md`](dt3-design-evaluators.md) | DT3 — Design evaluators (measure design, don't perceive it) |
| [`dt4-brand-memory.md`](dt4-brand-memory.md) | DT4 — Brand kit, reference board and taste memory |
| [`dt5-providers.md`](dt5-providers.md) | DT5 — Provider layer for a council, including Anthropic |
| [`dt6a-typography.md`](dt6a-typography.md) | DT6a — Typography substrate |
| [`dt6b-vector.md`](dt6b-vector.md) | DT6b — Vector substrate (branch `dt6b-vector`) |
| [`dt7-delivery-matrix.md`](dt7-delivery-matrix.md) | DT7 — Delivery matrix: from a pick to a client package |
| [`dt8-quality-lab.md`](dt8-quality-lab.md) | DT8 — The quality lab: earning the right to claim designer quality |

## CS — Creative Studio

`cs<N>-<slug>.md` — Creative Studio milestones; `creative-studio-finish-plan.md` is the plan for the unbuilt remainder.

| Spec | Title |
|---|---|
| [`cs3a-rich-text-runs.md`](cs3a-rich-text-runs.md) | CS3a — Rich text runs |
| [`cs4-real-council.md`](cs4-real-council.md) | CS4 — Real council (spec, 2026-08-17) |
| [`creative-studio-finish-plan.md`](creative-studio-finish-plan.md) | Creative Studio — finishing plan (DRAFT, 2026-08-17) |

## FA — frontier agency

`fa<N>-<slug>.md` — the frontier-agency milestones (BYO-key transport, task-success benchmark).

| Spec | Title |
|---|---|
| [`fa1-browser-provider-transport.md`](fa1-browser-provider-transport.md) | FA1 — Browser provider transport (OpenAI + Gemini), BYO key, `agentic` build |
| [`fa1a-deadline.md`](fa1a-deadline.md) | FA1A — A dispatch deadline for the BYO-key browser provider turn |
| [`fa7-task-success-benchmark.md`](fa7-task-success-benchmark.md) | FA7 — Task-success benchmark (measurement without gating) |
| [`fa7a-benchmark.md`](fa7a-benchmark.md) | FA7A — Task-success benchmark, stage A (the pure suite) |

## QR — quality rounds

`qr<N>-<slug>.md` — lint, greppability and decomposition rounds.

| Spec | Title |
|---|---|
| [`qr1-quality-round.md`](qr1-quality-round.md) | QR1 — the bounded quality round |
| [`qr2-properties-panel-sections.md`](qr2-properties-panel-sections.md) | QR2 — PropertiesPanel sibling sections, VectorSection first |

## One-off specs

Single investigations and repairs that did not belong to a numbered series.

| Spec | Title |
|---|---|
| [`psd-replacement-memory.md`](psd-replacement-memory.md) | Bound replacement native verification and working memory |
| [`psd-preview-replacement.md`](psd-preview-replacement.md) | Preserve layered scenes and checked native resource history |
| [`ci2-browser-proof-reuse.md`](ci2-browser-proof-reuse.md) | CI2 — Reuse recent explicit browser proof for narrow prose pushes |
| [`ac1-turn-two-consent-fence.md`](ac1-turn-two-consent-fence.md) | AC1 — Authoring stops before turn-two consent: the fence cannot tell its own commit from an external edit |
| [`rh1-repo-root-hygiene.md`](rh1-repo-root-hygiene.md) | RH1 — Repo root hygiene: one home for generated artifacts |
| [`ns1-namespaced-process-globals.md`](ns1-namespaced-process-globals.md) | NS1 — Process-global coordination resources get a namespaced identity |
| [`flake1-prototype-poison-ipc.md`](flake1-prototype-poison-ipc.md) | FLAKE1 — defuse the prototype-poison / vitest-IPC collision across 19 test files |
| [`j1-response-plan.md`](j1-response-plan.md) | GIMPshop Web — J1 response plan |
| [`live1-blur-scenario-repair.md`](live1-blur-scenario-repair.md) | LIVE1 — repair the Gaussian Blur live scenario (it asserts a removed capability) |
| [`agent-ux-slate.md`](agent-ux-slate.md) | Agent Run improvement slate — four expert lenses, collided |
| [`branch-capability-ledger.md`](branch-capability-ledger.md) | Branch capability ledger — every unmerged ref, where its capability lives, how to retire cleanly |
| [`nav3-navigation-round-3.md`](nav3-navigation-round-3.md) | NAV3 — Navigation round 3: names, pins, section maps, the last two flat piles |
| [`nav4-navigation-round-4.md`](nav4-navigation-round-4.md) | NAV4 — Navigation round 4: read order, gates, the typecheck blind spot, section maps, the last flat piles |
| [`wsp-proxy-receipt.md`](wsp-proxy-receipt.md) | WSP — Hosted provider proxy wiring + receipt carriage of the partition remainder |
| [`aps1-agent-plan-staging.md`](aps1-agent-plan-staging.md) | APS1 — Extract pure Agent Run plan staging with authority and source guards preserved |
| [`tsp1-test-suite-performance.md`](tsp1-test-suite-performance.md) | TSP1 — Measured test-suite performance with equivalent evidence |
| [`tsp2-test-system-big-reductions.md`](tsp2-test-system-big-reductions.md) | TSP2 — Largest justified browser-compute and isolated-runner reductions |
| [`tsp3-seven-performance-rounds.md`](tsp3-seven-performance-rounds.md) | TSP3 — Seven further measured performance rounds |
| [`tsp4-minute-scale-test-runtime.md`](tsp4-minute-scale-test-runtime.md) | TSP4 — Minutes off complete verification commands |
| [`tsp5-source-worker-scaling-and-browser-hardware.md`](tsp5-source-worker-scaling-and-browser-hardware.md) | TSP5 — Minutes off the unit corpus: qualified worker scaling and hardware-rendered module browsers |
| [`tsp5c-ci-order-and-helper-guard.md`](tsp5c-ci-order-and-helper-guard.md) | TSP5c — CI browser provisioning order, the module-browser helper guard, and failure-path cache cleanup |
| [`par1-parity-runtime-floor.md`](par1-parity-runtime-floor.md) | PAR1 — The Creative Partner parity floor: where 54 seconds actually goes |
| [`br1-agent-suite-sharding.md`](br1-agent-suite-sharding.md) | BR1 — Shard the Agent Run browser suite across independent workers |
| [`br2-default-suite-sharding.md`](br2-default-suite-sharding.md) | BR2 — Shard the default browser suite, reusing BR1's isolation machinery |
| [`askset1-controller-split.md`](askset1-controller-split.md) | ASKSET1 — Split the Ask set controller so the set's scope rule has one owner |

## RF — reviewed refactor implementation

| Spec | Title |
|---|---|
| [`rf1-audit-implementation.md`](rf1-audit-implementation.md) | RF1 — Reviewed refactor implementation and qualification record |
| [`rf2-followup-geometry-text-library.md`](rf2-followup-geometry-text-library.md) | RF2 — Whole-document geometry, styled text and custom Library transactions |
| [`rf3-hub-agent-run-colocation.md`](rf3-hub-agent-run-colocation.md) | RF3 — The empty hub pulls the agent-run chunk: undo the two boot-reachable colocation pins |

## GR — grade remediation

| Spec | Title |
|---|---|
| [`gr1-grade-to-a.md`](gr1-grade-to-a.md) | GR1 — Close every dimension gap from the 2026-09-10 codebase grade |

## HUNT — confirmed defect hunts

| Spec | Title |
|---|---|
| [`hunt2-confirmed-defects.md`](hunt2-confirmed-defects.md) | HUNT2 — Confirmed defects and mutation-proven regressions |

## PERF — application performance

| Spec | Title |
|---|---|
| [`perf3-application-performance.md`](perf3-application-performance.md) | PERF3 — Measured application performance |

## CLEANUP — code and documentation

| Spec | Title |
|---|---|
| [`cleanup-docs-20260912.md`](cleanup-docs-20260912.md) | Code and documentation cleanup (2026-09-12) |

## UX — interface and interaction improvements

| Spec | Title |
|---|---|
| [`ux-20260912-editor-experience.md`](ux-20260912-editor-experience.md) | Home, editor navigation, panels, and shared controls (2026-09-12) |
| [`ux2-20260912-workflow-clarity.md`](ux2-20260912-workflow-clarity.md) | UI round 2 — workflow clarity (2026-09-12) |
| [`ux3-20260913-editor-chrome.md`](ux3-20260913-editor-chrome.md) | UI round 3 — menus, floating chrome, and editor legibility (2026-09-13) |
| [`ux4-20260914-name-the-thing.md`](ux4-20260914-name-the-thing.md) | UI round 4 — say what you are acting on, and open on what matters (2026-09-14) |
| [`ux5-20260914-finish-what-you-start.md`](ux5-20260914-finish-what-you-start.md) | UI round 5 — finish what you start, or say why you cannot (2026-09-14) |
| [`ux6-20260914-check-the-thing-itself.md`](ux6-20260914-check-the-thing-itself.md) | UI round 6 — check the thing itself, and never spend the user's work in silence (2026-09-14) |
| [`ux7-20260915-feel-finished.md`](ux7-20260915-feel-finished.md) | UI round 7 — feel finished: the first five minutes and the first hour (2026-09-15) |
| [`ux8-20260915-census-gate-and-suite-hardening.md`](ux8-20260915-census-gate-and-suite-hardening.md) | UX8 — the tour becomes a gate, and the browser suites stop being probabilistic (2026-09-15) |
| [`shape1-20260915-owned-seams-and-copy-sweep.md`](shape1-20260915-owned-seams-and-copy-sweep.md) | SHAPE1 — two owned seams in the canvas chrome (view bar + corner seats, contextual-strip mount) and one copy sweep (×, →, plurals) (2026-09-15) |
| [`ux9-20260916-close-the-census.md`](ux9-20260916-close-the-census.md) | UX9 — close what the census left open: the nine items SHAPE1 recorded as still open (2026-09-16) |
| [`ux10-20261113-calm-by-default.md`](ux10-20261113-calm-by-default.md) | UX10 — calm by default: six lanes that show what the current content needs in Ask after a request, the engine panel, Layers, History, Color, and two shell seats (2026-11-13) |
| [`ux11-20261113-say-it-once.md`](ux11-20261113-say-it-once.md) | UX11 — say it once: four lanes removing repetition from the Start screen, the top, options and status bars, the Inspector text section, and the Next strip seat (2026-11-13) |
| [`ux12-20261113-dialogs-that-fit.md`](ux12-20261113-dialogs-that-fit.md) | UX12 — dialogs that fit: five lanes for Export for Web, the recovery review, small dialogs, oversized dialogs, and the Pro tool rail, command palette and dialog focus (2026-11-13) |
| [`ux13-20261113-pro-that-fits.md`](ux13-20261113-pro-that-fits.md) | UX13 — a Pro workspace that fits: three lanes for dock proportions, options-bar overflow and dialog leftovers; lanes prove their own surface so integration stays small (2026-11-13) |
| [`ux14-20261113-room-to-work.md`](ux14-20261113-room-to-work.md) | UX14 — room to work: five lanes for Ask's on-device warmth request, Pro Layers chrome, the phone and tablet editor, the Project Hub, and a bundle diet (2026-11-13) |
| [`magic1-20261113-the-photo-answers.md`](magic1-20261113-the-photo-answers.md) | MAGIC1 — the photo answers: instant on-device drafts, relative follow-ups and a strength input, a one-card engine send with a live wait, then an Ask surface where a starting point acts and the photo marks the draft (2026-11-13) |
| [`magic2-20261113-ask-everywhere.md`](magic2-20261113-ask-everywhere.md) | MAGIC2 — asking, wherever you are: a Next strip that reacts, previews and offers Ask; instant operations that answer back with More, Less and Undo; Search Commands that understands requests; Ask beside the panels (2026-11-13) |
| [`retire1-20261113-one-ai-surface.md`](retire1-20261113-one-ai-surface.md) | RETIRE1 — one AI surface, and no dead tools: retire the legacy Agent Run and Autopilot surface with its tests, and the unused offline pipelines under `scripts/`, each proved unused before deletion (2026-11-13) |
| [`ux10-agent-experience.md`](ux10-agent-experience.md) | UX10 — clearer Agent Run intake, navigation, decisions and results (2026-09-19) |
| [`ux11-agent-follow-through.md`](ux11-agent-follow-through.md) | UX11 — actionable prerequisites and continuity through review (2026-09-19) |
| [`ux12-parallel-app-experience.md`](ux12-parallel-app-experience.md) | UX12 — coordinated Library, canvas, Inspector, navigation, import and agent experience improvements (2026-09-19) |
| [`ux13-app-wide-follow-through.md`](ux13-app-wide-follow-through.md) | UX13 — qualified app-wide draft preservation, truthful outcomes, discovery and workspace improvements; Cloud exclusions remain pending (2026-09-19) |
| [`ux14-active-target-and-drafts.md`](ux14-active-target-and-drafts.md) | UX14 — active editing target visibility and unfinished input protection (2026-09-22) |
| [`ux15-continuous-experience.md`](ux15-continuous-experience.md) | UX15 — seventeen UX passes and completed Node 24 qualification (2026-09-26–27) |
| [`ux16-agent-engine-and-intake.md`](ux16-agent-engine-and-intake.md) | UX16 — Agent Stop, actionable prerequisites, and quiet first-use help (2026-09-28) |
| [`ux17-agent-turn-accounting.md`](ux17-agent-turn-accounting.md) | UX17 — Agent turn accounting at the planner-attempt boundary (2026-09-28) |
| [`ux18-selection-observation-and-decisions.md`](ux18-selection-observation-and-decisions.md) | UX18 — Truthful small-selection observations and relevant decision surfaces (2026-09-28) |
| [`ux19-queued-stop-and-review-status.md`](ux19-queued-stop-and-review-status.md) | UX19 — Prompt cancellation of queued layer creation and truthful review status (2026-09-28) |
| [`ux20-agent-review-guidance.md`](ux20-agent-review-guidance.md) | UX20 — Review guidance and truthful image-inspection outcomes (2026-09-28) |
| [`ux21-agent-stop-and-start-over.md`](ux21-agent-stop-and-start-over.md) | UX21 — Immediate Stop grant revocation and Start Over focus (2026-09-28) |
| [`ux22-local-layer-visibility.md`](ux22-local-layer-visibility.md) | UX22 — Ordinary active-layer visibility requests within existing review (2026-09-28) |
| [`ux23-strength-control-eligibility.md`](ux23-strength-control-eligibility.md) | UX23 — Relevant strength controls for numeric agent edits (2026-09-28) |
| [`ux24-exact-layer-review-guidance.md`](ux24-exact-layer-review-guidance.md) | UX24 — Precise visibility review guidance with unchanged confidence (2026-09-28) |
| [`ux25-failed-plan-step-recovery.md`](ux25-failed-plan-step-recovery.md) | UX25 — Exact recovery after an uncommitted plan step (2026-09-28) |
| [`ux26-clear-run-continuation.md`](ux26-clear-run-continuation.md) | UX26 — One clear continuation action after an eligible finished run (2026-09-28) |
| [`ux27-supported-compound-goals.md`](ux27-supported-compound-goals.md) | UX27 — Preserve distinct supported clauses in local goals (2026-09-29) |
| [`ux28-readable-adjustment-review.md`](ux28-readable-adjustment-review.md) | UX28 — Use the familiar Radius label in adjustment review (2026-09-29) |
| [`ux29-distinct-adjustment-reviews.md`](ux29-distinct-adjustment-reviews.md) | UX29 — Distinguish added adjustments in review card titles (2026-09-29) |
| [`ux30-repeated-adjustment-goals.md`](ux30-repeated-adjustment-goals.md) | UX30 — Refuse incomplete plans for repeated exact adjustments (2026-09-29) |
| [`ux31-explicit-repeated-effects.md`](ux31-explicit-repeated-effects.md) | UX31 — Explicit repeated effects and aligned plan consent (2026-09-29) |
| [`ux32-conflicting-parameter-bindings.md`](ux32-conflicting-parameter-bindings.md) | UX32 — Prevent incomplete plans for conflicting parameter bindings (2026-09-29) |
| [`ux34-local-refusal-explanations.md`](ux34-local-refusal-explanations.md) | UX34 — Readable local refusals in live status and stored Agent Run history (2026-09-29) |
| [`ux35-responsive-run-history-header.md`](ux35-responsive-run-history-header.md) | UX35 — Readable History header and controls in narrow Agent Run panels (2026-09-29) |
| [`ux36-contained-history-compare-rows.md`](ux36-contained-history-compare-rows.md) | UX36 — Native long-goal History Compare containment (2026-09-29) |
| [`ux37-unsegmented-mixed-goals.md`](ux37-unsegmented-mixed-goals.md) | UX37 — Prevent incomplete single-intent plans for mixed goals (2026-09-29) |
| [`ux38-fresh-goal-recovery.md`](ux38-fresh-goal-recovery.md) | UX38 — Retire old local refusal presentation when editing a fresh goal (2026-09-29) |
| [`ux39-continuation-and-plan-clarity.md`](ux39-continuation-and-plan-clarity.md) | UX39 — Retire mismatched continuation context and clarify plan steps (2026-09-29) |
| [`ux40-continuation-focus.md`](ux40-continuation-focus.md) | UX40 — Return keyboard focus to the retained continuation goal (2026-09-29) |
| [`ux41-preview-cancellation-recovery.md`](ux41-preview-cancellation-recovery.md) | UX41 — Preserve current recovery state when old preview preparation is revoked (2026-09-29) |
| [`ux42-agent-closeout.md`](ux42-agent-closeout.md) | UX42 — Qualify the accumulated Agent Run improvements and close out for main publication (2026-09-29) |
| [`ux43-preparation-focus.md`](ux43-preparation-focus.md) | UX43 — Preserve newer focus when preview preparation is cancelled (2026-09-29) |
| [`ux44-result-saving.md`](ux44-result-saving.md) | UX44 — Make optional local result saving clear and inert while pending (2026-09-29) |
| [`ux45-reversal-focus.md`](ux45-reversal-focus.md) | UX45 — Keep keyboard focus local through Undo and Rewind confirmation (2026-09-29) |
| [`ux46-reversal-verdict-focus.md`](ux46-reversal-verdict-focus.md) | UX46 — Preserve newer focus when delayed Undo or Rewind settles (2026-09-29) |
| [`ux47-candidate-apply-selection.md`](ux47-candidate-apply-selection.md) | UX47 — Retain the exact opacity choice while its candidate is applying (2026-09-29) |
| [`ux48-output-review-containment.md`](ux48-output-review-containment.md) | UX48 — Fit exact output review to the available Agent pane width (2026-09-29) |
| [`ux49-live-receipt-feedback.md`](ux49-live-receipt-feedback.md) | UX49 — Keep live receipt feedback with the latest exact action (2026-09-29) |
| [`ux50-stored-receipt-copy-identity.md`](ux50-stored-receipt-copy-identity.md) | UX50 — Identify the stored receipt whose Copy is pending (2026-09-30) |
| [`ux51-unserved-clause-containment.md`](ux51-unserved-clause-containment.md) | UX51 — Keep full unserved goal text readable in narrow receipts (2026-09-30) |
| [`ux52-stored-replay-retirement.md`](ux52-stored-replay-retirement.md) | UX52 — Retire a pending stored Replay when its detail is left or reloaded (2026-09-30) |
| [`ux53-history-compare-selection.md`](ux53-history-compare-selection.md) | UX53 — Keep Compare selections and counts aligned with stored runs (2026-09-30) |
| [`ux54-stored-review-handoff.md`](ux54-stored-review-handoff.md) | UX54 — Retire changed or superseded stored-run viewer requests (2026-09-30) |
| [`ux55-history-goal-handoff.md`](ux55-history-goal-handoff.md) | UX55 — Identify and lock a pending stored-goal handoff (2026-09-30) |
| [`ux56-history-handoff-owner.md`](ux56-history-handoff-owner.md) | UX56 — Retain pending goal admission across History collapse and reopen (2026-09-30) |
| [`ux57-history-accessible-hint.md`](ux57-history-accessible-hint.md) | UX57 — Include the visible local-storage hint in History's accessible name (2026-09-30) |
| [`ux58-provider-action-names.md`](ux58-provider-action-names.md) | UX58 — Identify each provider in shared key-action names (2026-09-30) |
| [`ux59-local-copy-source-choice.md`](ux59-local-copy-source-choice.md) | UX59 — Keep local copy source choice distinct from its current target (2026-09-30) |
| [`ux60-encoding-verdict-focus.md`](ux60-encoding-verdict-focus.md) | UX60 — Preserve newer focus when a delayed encoding verdict settles (2026-09-30) |
| [`ux61-export-declaration-guidance.md`](ux61-export-declaration-guidance.md) | UX61 — Explain export filename rules and report preparation refusal accurately (2026-09-30) |
| [`ux62-milestone-confirmation-focus.md`](ux62-milestone-confirmation-focus.md) | UX62 — Keep keyboard focus within milestone Undo review and cancellation (2026-09-30) |
| [`ux63-milestone-action-context.md`](ux63-milestone-action-context.md) | UX63 — Associate milestone Keep and Undo actions with their edit headings (2026-09-30) |
| [`ux64-capability-action-context.md`](ux64-capability-action-context.md) | UX64 — Identify capability examples and local handoffs in their action names (2026-09-30) |
| [`ux65-plan-pace-label.md`](ux65-plan-pace-label.md) | UX65 — Match the plan pace's accessible name to its visible words (2026-09-30) |
| [`ux66-recent-goal-handoff.md`](ux66-recent-goal-handoff.md) | UX66 — Return recent-goal selection to the editable draft (2026-09-30) |
| [`ux67-procedure-reuse-feedback.md`](ux67-procedure-reuse-feedback.md) | UX67 — Keep procedure reuse feedback with the latest admitted action (2026-09-30) |
| [`ux68-working-status-announcements.md`](ux68-working-status-announcements.md) | UX68 — Match live announcements to current Agent Run work (2026-09-30) |
| [`ux69-canvas-preview-action-name.md`](ux69-canvas-preview-action-name.md) | UX69 — Include the visible canvas-preview action in its accessible name (2026-09-30) |
| [`ux70-run-source-summary-name.md`](ux70-run-source-summary-name.md) | UX70 — Include the visible effective source in the Run source summary name (2026-09-30) |
| [`ux71-export-terminal-feedback.md`](ux71-export-terminal-feedback.md) | UX71 — Preserve uncertain export handoffs and truthful rejection feedback (2026-09-30) |
| [`ux72-decision-detail-readability.md`](ux72-decision-detail-readability.md) | UX72 — Keep step attribution legible and exact plan remainder text contained (2026-09-30) |
| [`ux73-shortcuts-opener-residency.md`](ux73-shortcuts-opener-residency.md) | UX73 — Keep Keyboard Shortcuts discoverable while its help sheet is closed (2026-09-30) |
| [`ux74-catch-up-run-ownership.md`](ux74-catch-up-run-ownership.md) | UX74 — Keep catch-up read state with the retained journal's run (2026-09-30) |
| [`ux75-shortcuts-focus-return.md`](ux75-shortcuts-focus-return.md) | UX75 — Preserve newer focus when the shortcuts sheet closes (2026-09-30) |
| [`ux76-plan-preview-consent-readability.md`](ux76-plan-preview-consent-readability.md) | UX76 — Keep the plan's preview-consent explanation legible on hover (2026-09-30) |
| [`ux77-capability-dismissal-focus.md`](ux77-capability-dismissal-focus.md) | UX77 — Preserve newer focus after unselected capability-browser dismissal (2026-09-30) |
| [`ux78-strength-escape-focus.md`](ux78-strength-escape-focus.md) | UX78 — Return owned strength-rail Escape to its original usable review (2026-09-30) |
| [`ux79-rollback-confirmation-description.md`](ux79-rollback-confirmation-description.md) | UX79 — Describe both rollback confirmation actions with their existing consequences (2026-09-30) |
| [`ux80-checkpoint-cancel-context.md`](ux80-checkpoint-cancel-context.md) | UX80 — Identify the checkpoint in each pending rewind cancellation name (2026-09-30) |
| [`ux81-repair-gap-copy.md`](ux81-repair-gap-copy.md) | UX81 — Explain the total repair gap across measurements in percentage points (2026-09-30) |
| [`ux82-shortfall-precision.md`](ux82-shortfall-precision.md) | UX82 — Preserve small signed measurement gaps and name their percentage-point units (2026-09-30) |
| [`ux83-checkpoint-confirmation-description.md`](ux83-checkpoint-confirmation-description.md) | UX83 — Describe each checkpoint confirmation action with its existing consequences (2026-09-30) |
| [`ux84-continuation-remainder-wrapping.md`](ux84-continuation-remainder-wrapping.md) | UX84 — Wrap admitted remainder text and reasons in both continuation displays (2026-09-30) |
| [`ux85-saved-selection-name-wrapping.md`](ux85-saved-selection-name-wrapping.md) | UX85 — Wrap complete current saved-selection names in the slot readout (2026-09-30) |
| [`ux86-project-handoff-target-lock.md`](ux86-project-handoff-target-lock.md) | UX86 — Keep the native project picker on the admitted target while opening automation (2026-09-30) |
| [`ux87-opacity-comparison-recovery.md`](ux87-opacity-comparison-recovery.md) | UX87 — Explain local opacity comparison outcomes and the explicit recovery path (2026-09-30) |
| [`ux88-repair-action-descriptions.md`](ux88-repair-action-descriptions.md) | UX88 — Connect both repair choices to the existing Undo and review explanation (2026-09-30) |
| [`ux89-opacity-application-settlement.md`](ux89-opacity-application-settlement.md) | UX89 — Settle rejected opacity applications with truthful recovery and retire their spent token (2026-09-30) |
| [`ux90-unreadable-policy-name.md`](ux90-unreadable-policy-name.md) | UX90 — Include the existing unreadable-policy warning in the opener's accessible name (2026-09-30) |
| [`ux91-automatic-source-clarity.md`](ux91-automatic-source-clarity.md) | UX91 — Keep the automatic-choice note aligned with the displayed run source (2026-09-30) |
| [`ux92-retained-provider-source-label.md`](ux92-retained-provider-source-label.md) | UX92 — Retain the admitted provider label in the locked source chooser (2026-09-30) |
| [`ux93-wipe-slider-axis.md`](ux93-wipe-slider-axis.md) | UX93 — Match the Wipe slider's accessible orientation to its horizontal movement (2026-09-30) |
| [`ux94-feedback-recipient-clarity.md`](ux94-feedback-recipient-clarity.md) | UX94 — Name the admitted feedback recipient and describe preparation truthfully (2026-09-30) |
| [`ux95-feedback-field-description.md`](ux95-feedback-field-description.md) | UX95 — Associate the existing sharing explanation with the feedback field (2026-09-30) |
| [`ux96-onion-skin-slider-name.md`](ux96-onion-skin-slider-name.md) | UX96 — Match the Onion-skin slider's accessible name to its visible label (2026-09-30) |
| [`ux97-terminal-provider-clarity.md`](ux97-terminal-provider-clarity.md) | UX97 — Name the retained browser provider in three reviewed finish messages (2026-09-30) |
| [`ux98-review-instructions.md`](ux98-review-instructions.md) | UX98 — Scope comparison explanations to each edit and distinguish pending-plan strength releases (2026-09-30) |
| [`ux99-approval-and-catch-up-context.md`](ux99-approval-and-catch-up-context.md) | UX99 — Describe plan approval with its existing authority and name successful document changes accurately (2026-09-30) |
| [`ux100-disclosure-and-preview-context.md`](ux100-disclosure-and-preview-context.md) | UX100 — Include visible provider key status in the disclosure name and describe disposable preview actions (2026-09-30) |
| [`ux101-run-tracking-and-cancellation.md`](ux101-run-tracking-and-cancellation.md) | UX101 — Correct OpenAI receipt provenance and retain cancellation access and late-request context (2026-09-30) |
| [`ux102-instant-admission-ownership.md`](ux102-instant-admission-ownership.md) | UX102 — Retire stale Instant admission and preparation without disturbing newer setup (2026-10-01) |
| [`ux103-ask-decision-and-direction-context.md`](ux103-ask-decision-and-direction-context.md) | UX103 — Clarify initial Ask decisions and associate saved-direction actions with their context (2026-10-01) |
| [`ux104-series-stop-request-ownership.md`](ux104-series-stop-request-ownership.md) | UX104 — Preserve working Stop controls for fresh review/publication of retained series drafts (2026-10-01) |
| [`ux105-review-controls-and-action-context.md`](ux105-review-controls-and-action-context.md) | UX105 — Match live series target controls to busy refusal and name Activity actions with their visible card context (2026-10-01) |
| [`ux106-provider-forget-acknowledgement-ownership.md`](ux106-provider-forget-acknowledgement-ownership.md) | UX106 — Keep delayed provider-key deletion from clearing a newer acknowledgement (2026-10-01) |
| [`ux107-provider-key-status.md`](ux107-provider-key-status.md) | UX107 — Show truthful provider-key read status independently of source eligibility (2026-10-01) |
| [`ux108-saved-review-destination.md`](ux108-saved-review-destination.md) | UX108 — Keep an unavailable saved review at its selected destination with explicit Activity navigation (2026-10-01) |
| [`ux109-acknowledged-start-fresh.md`](ux109-acknowledged-start-fresh.md) | UX109 — Acknowledge explicit context clearing while preserving reset and refresh ownership (2026-10-01) |
| [`ux110-saved-direction-currentness.md`](ux110-saved-direction-currentness.md) | UX110 — Show when the exact retained direction capture can still be saved (2026-10-01) |
| [`ux111-cancellation-notice-ownership.md`](ux111-cancellation-notice-ownership.md) | UX111 — Keep transient cancellation feedback owned by its exact confirmed attempt (2026-10-01) |
| [`ux112-retained-series-review-availability.md`](ux112-retained-series-review-availability.md) | UX112 — Explain temporarily unavailable earlier live-series review while current work is busy (2026-10-01) |
| [`ux113-recovery-gesture-ownership.md`](ux113-recovery-gesture-ownership.md) | UX113 — Retire older recovery work at the latest explicit gesture and report current read failure (2026-10-01) |
| [`ux114-start-fresh-refusal-clarity.md`](ux114-start-fresh-refusal-clarity.md) | UX114 — Explain refused Start Fresh using the actual private acknowledgement reason (2026-10-01) |
| [`ux115-run-admission-recovery-ownership.md`](ux115-run-admission-recovery-ownership.md) | UX115 — Keep recovery owned across newer accepted shared-run preparation and settlement (2026-10-01) |
| [`ux116-cancellation-feedback-visibility.md`](ux116-cancellation-feedback-visibility.md) | UX116 — Keep cancellation acknowledgement visible beside unrelated job feedback (2026-10-01) |
| [`ux117-browser-grant-admission-cleanup.md`](ux117-browser-grant-admission-cleanup.md) | UX117 — Release locally minted browser grants when admission does not retain valid ownership (2026-10-01) |
| [`ux118-retired-context-reset.md`](ux118-retired-context-reset.md) | UX118 — Keep an acknowledged Start Fresh route after the mounted owner withdraws saved context (2026-10-01) |
| [`ux119-region-preparation-retirement.md`](ux119-region-preparation-retirement.md) | UX119 — Retire obsolete common-run region presentation after held Library preparation (2026-10-01) |
| [`ux120-exact-job-verification-ownership.md`](ux120-exact-job-verification-ownership.md) | UX120 — Bind exact job verification to its request and current refresh attempt (2026-10-01) |
| [`ux121-jobs-refresh-admission.md`](ux121-jobs-refresh-admission.md) | UX121 — Preserve current-list admission through Jobs refresh (2026-10-01) |
| [`ux122-execution-region-retirement.md`](ux122-execution-region-retirement.md) | UX122 — Retire obsolete execution-stage region presentation with the existing run owner (2026-10-01) |
| [`ux123-exact-job-refresh-recovery.md`](ux123-exact-job-refresh-recovery.md) | UX123 — Keep one explicit Refresh control for an unverified exact job request (2026-10-01) |
| [`ux124-pre-run-region-retirement.md`](ux124-pre-run-region-retirement.md) | UX124 — Retire delayed pre-run Mark presentation at Clear, document and workspace boundaries (2026-10-01) |
| [`ux125-jobs-recovery-focus-ownership.md`](ux125-jobs-recovery-focus-ownership.md) | UX125 — Keep ordinary Jobs recovery focus with its exact attempt and visit (2026-10-01) |
| [`ux126-jobs-explicit-acknowledgements.md`](ux126-jobs-explicit-acknowledgements.md) | UX126 — Keep explicit Jobs acknowledgement events distinct and Resume copy historical (2026-10-01) |
| [`ux127-reviewed-preparation-retirement.md`](ux127-reviewed-preparation-retirement.md) | UX127 — Retire held Mark at accepted originating reviewed preparation (2026-10-01) |
| [`ux128-session-context-recovery.md`](ux128-session-context-recovery.md) | UX128 — Keep Context recovery across project changes with exact shared admission and completion (2026-10-01) |
| [`ux129-jobs-resume-evidence.md`](ux129-jobs-resume-evidence.md) | UX129 — Align retained Jobs Resume with confirmed durable resume evidence (2026-10-01) |
| [`ux130-activity-review-focus.md`](ux130-activity-review-focus.md) | UX130 — Preserve exact Open Review focus across factual Activity regrouping (2026-10-01) |
| [`ux131-repair-settlement-ownership.md`](ux131-repair-settlement-ownership.md) | UX131 — Retire an older repair settlement after Clear or newer preparation (2026-10-01) |
| [`ux132-stopped-draft-activity.md`](ux132-stopped-draft-activity.md) | UX132 — Describe a retained stopped Ask draft as stopped in Activity (2026-10-01) |
| [`ux133-ask-refusal-events.md`](ux133-ask-refusal-events.md) | UX133 — Give repeated explicit local Ask refusals distinct feedback events (2026-10-01) |
| [`ux134-jobs-active-target-status.md`](ux134-jobs-active-target-status.md) | UX134 — Keep Jobs active-target feedback with Running status (2026-10-01) |
| [`ux135-pending-instant-auditions.md`](ux135-pending-instant-auditions.md) | UX135 — Retire pending Instant History previews when comparison ownership changes (2026-10-01) |
| [`ux136-unclaimed-job-recovery-copy.md`](ux136-unclaimed-job-recovery-copy.md) | UX136 — Keep saved-job recovery guidance neutral about unclaimed work (2026-10-01) |
| [`ux137-pause-during-explicit-review.md`](ux137-pause-during-explicit-review.md) | UX137 — Keep Pause from replacing feedback while an exact review awaits a decision (2026-10-01) |
| [`ux138-context-consumption-during-inspection.md`](ux138-context-consumption-during-inspection.md) | UX138 — Preserve exact consumed-context feedback during local reference inspection (2026-10-01) |
| [`ux139-first-sharing-limits.md`](ux139-first-sharing-limits.md) | UX139 — Disclose initial Ask sharing limits before an agreement exists (2026-10-01) |
| [`ux140-current-park-save.md`](ux140-current-park-save.md) | UX140 — Current Park Save (2026-10-01) |
| [`ux141-checkpointed-target-progress.md`](ux141-checkpointed-target-progress.md) | UX141 — Checkpointed Target Progress (2026-10-01) |
| [`ux142-duplicate-instruction-guidance.md`](ux142-duplicate-instruction-guidance.md) | UX142 — Duplicate Instruction Guidance (2026-10-01) |
| [`ux143-proposal-preview-approval-guidance.md`](ux143-proposal-preview-approval-guidance.md) | UX143 — Proposal Preview Approval Guidance (2026-10-01) |
| [`ux144-sharing-review-refusal-guidance.md`](ux144-sharing-review-refusal-guidance.md) | UX144 — Sharing Review Refusal Guidance (2026-10-01) |
| [`ux145-checkpoint-write-admission.md`](ux145-checkpoint-write-admission.md) | UX145 — Checkpoint Write Admission (2026-10-01) |
| [`ux146-acknowledged-brief-close.md`](ux146-acknowledged-brief-close.md) | UX146 — Acknowledged Brief Close (2026-10-01) |
| [`ux147-paused-series-project-review.md`](ux147-paused-series-project-review.md) | UX147 — Paused Series Project Review (2026-10-01) |
| [`ux148-explicit-correction-rebind.md`](ux148-explicit-correction-rebind.md) | UX148 — Explicit Correction Rebind (2026-10-01) |
| [`ux149-provider-final-review-scope.md`](ux149-provider-final-review-scope.md) | UX149 — Provider Final-Review Scope (2026-10-01) |
| [`ux150-checkpointed-cancellation-reports.md`](ux150-checkpointed-cancellation-reports.md) | UX150 — Checkpointed Cancellation Reports (2026-10-01) |
| [`ux151-activity-pending-decisions.md`](ux151-activity-pending-decisions.md) | UX151 — Activity Pending Decisions (2026-10-01) |
| [`ux152-context-pending-feedback.md`](ux152-context-pending-feedback.md) | UX152 — Context Pending Feedback (2026-10-01) |
| [`ux153-completed-series-report-notice.md`](ux153-completed-series-report-notice.md) | UX153 — Completed Series and Look Report Notice (2026-10-01) |
| [`ux154-instruction-append-and-acknowledgement.md`](ux154-instruction-append-and-acknowledgement.md) | UX154 — Instruction Append and Acknowledgement (2026-10-01) |
| [`ux155-interrupted-look-project-review.md`](ux155-interrupted-look-project-review.md) | UX155 — Interrupted Look Project Review (2026-10-01) |
| [`ux156-comparison-focus-ownership.md`](ux156-comparison-focus-ownership.md) | UX156 — Comparison Focus Ownership (2026-10-01) |
| [`ux157-instruction-save-confirmation-copy.md`](ux157-instruction-save-confirmation-copy.md) | UX157 — Instruction Save Confirmation Copy (2026-10-01) |
| [`ux158-exhausted-job-queue-admission.md`](ux158-exhausted-job-queue-admission.md) | UX158 — Exhausted Job Queue Admission (2026-10-01) |
| [`ux159-saved-activity-failure-status.md`](ux159-saved-activity-failure-status.md) | UX159 — Saved Activity Failure Status (2026-10-01) |
| [`ux160-context-inspection-preview-ownership.md`](ux160-context-inspection-preview-ownership.md) | UX160 — Context Inspection Preview Ownership (2026-10-01) |
| [`ux161-recovery-draft-goal-ownership.md`](ux161-recovery-draft-goal-ownership.md) | UX161 — Recovery Draft Goal Ownership (2026-10-01) |
| [`ux162-resolved-context-choice-status.md`](ux162-resolved-context-choice-status.md) | UX162 — Resolved Context Choice Status (2026-10-01) |
| [`ux163-saved-activity-restore-time.md`](ux163-saved-activity-restore-time.md) | UX163 — Saved Activity Restore Time (2026-10-01) |
| [`ux164-delayed-resume-presentation-ownership.md`](ux164-delayed-resume-presentation-ownership.md) | UX164 — Delayed Resume Presentation Ownership (2026-10-01) |
| [`ux165-exhausted-ordinary-resume-guidance.md`](ux165-exhausted-ordinary-resume-guidance.md) | UX165 — Exhausted Ordinary Resume Guidance (2026-10-01) |
| [`ux166-delayed-review-presentation-ownership.md`](ux166-delayed-review-presentation-ownership.md) | UX166 — Delayed Review Presentation Ownership (2026-10-01) |
| [`ux167-closed-series-comparison-feedback.md`](ux167-closed-series-comparison-feedback.md) | UX167 — Closed Series Comparison Feedback (2026-10-01) |
| [`ux168-confirmed-context-draft-consumption.md`](ux168-confirmed-context-draft-consumption.md) | UX168 — Confirmed Context Draft Consumption (2026-10-01) |
| [`ux169-jobs-row-gesture-retirement.md`](ux169-jobs-row-gesture-retirement.md) | UX169 — Jobs Row Gesture Retirement (2026-10-01) |
| [`ux170-canonical-ordinary-resume-capacity.md`](ux170-canonical-ordinary-resume-capacity.md) | UX170 — Canonical Ordinary Resume Capacity (2026-10-01) |
| [`ux171-ended-ask-draft-binding.md`](ux171-ended-ask-draft-binding.md) | UX171 — Ended Ask Draft Binding (2026-10-01) |
| [`ux172-confirmed-context-rename-consumption.md`](ux172-confirmed-context-rename-consumption.md) | UX172 — Confirmed Context Rename Consumption (2026-10-01) |
| [`ux173-live-series-put-back-refusal-status.md`](ux173-live-series-put-back-refusal-status.md) | UX173 — Live Series Put Back Refusal Status (2026-10-01) |
| [`ux174-current-region-mark-presentation.md`](ux174-current-region-mark-presentation.md) | UX174 — Current Region Mark Presentation (2026-10-01) |
| [`ux175-cleared-run-preparation-presentation.md`](ux175-cleared-run-preparation-presentation.md) | UX175 — Cleared Run Preparation Presentation (2026-10-01) |
| [`ux176-fresh-put-back-stop-controls.md`](ux176-fresh-put-back-stop-controls.md) | UX176 — Fresh Put Back Stop Controls (2026-10-01) |
| [`ux177-provider-scoped-key-save-feedback.md`](ux177-provider-scoped-key-save-feedback.md) | UX177 — Provider Scoped Key Save Feedback (2026-10-01) |
| [`ux178-verdict-neutral-tally-failure-copy.md`](ux178-verdict-neutral-tally-failure-copy.md) | UX178 — Verdict Neutral Tally Failure Copy (2026-10-01) |
| [`ux179-retired-instant-tally-feedback.md`](ux179-retired-instant-tally-feedback.md) | UX179 — Retired Instant Tally Feedback (2026-10-01) |
| [`ux180-saved-job-retention-guidance.md`](ux180-saved-job-retention-guidance.md) | UX180 — Saved Job Retention Guidance (2026-10-01) |
| [`ux181-saved-review-filter-identity.md`](ux181-saved-review-filter-identity.md) | UX181 — Saved Review Filter Identity (2026-10-01) |
| [`ux182-circle-it-apply-revocation.md`](ux182-circle-it-apply-revocation.md) | UX182 — Circle It Apply Revocation (2026-10-01) |
| [`ux183-saved-intention-inspection-feedback.md`](ux183-saved-intention-inspection-feedback.md) | UX183 — Saved Intention Inspection Feedback (2026-10-01) |
| [`ux184-continued-ask-cancellation-feedback.md`](ux184-continued-ask-cancellation-feedback.md) | UX184 — Continued Ask Cancellation Feedback (2026-10-01) |
| [`ux185-retired-budget-review-completion.md`](ux185-retired-budget-review-completion.md) | UX185 — Retired Budget Review Completion (2026-10-01) |
| [`ux186-context-delete-focus.md`](ux186-context-delete-focus.md) | UX186 — Context Delete Focus (2026-10-01) |
| [`ux187-planning-receipt-presentation.md`](ux187-planning-receipt-presentation.md) | UX187 — Planning Receipt Presentation (2026-10-01) |
| [`ux188-ask-sharing-continuation.md`](ux188-ask-sharing-continuation.md) | UX188 — Ask Sharing Continuation (2026-10-01) |
| [`ux189-pending-repair-decline.md`](ux189-pending-repair-decline.md) | UX189 — Pending Repair Decline (2026-10-01) |
| [`ux190-model-activity-copy-presentation.md`](ux190-model-activity-copy-presentation.md) | UX190 — Model Activity Copy Presentation (2026-10-01) |
| [`ux191-demonstration-stop-feedback.md`](ux191-demonstration-stop-feedback.md) | UX191 — Demonstration Stop Feedback (2026-10-01) |
| [`ux192-matching-job-command-feedback.md`](ux192-matching-job-command-feedback.md) | UX192 — Matching Job Command Feedback (2026-10-01) |
| [`ux193-refused-keep-activity-status.md`](ux193-refused-keep-activity-status.md) | UX193 — Refused Keep Activity Status (2026-10-01) |
| [`ux194-cull-modifier-shortcuts.md`](ux194-cull-modifier-shortcuts.md) | UX194 — Cull Modifier Shortcuts (2026-10-01) |
| [`ux195-admitted-export-footer.md`](ux195-admitted-export-footer.md) | UX195 — Admitted Export Footer (2026-10-01) |
| [`ux196-close-document-exit-description.md`](ux196-close-document-exit-description.md) | UX196 — Close Document Exit Description (2026-10-02) |
| [`ux197-layer-rename-keyboard-focus.md`](ux197-layer-rename-keyboard-focus.md) | UX197 — Layer Rename Keyboard Focus (2026-10-02) |
| [`ux198-held-effect-slider-undo.md`](ux198-held-effect-slider-undo.md) | UX198 — Held Effect Slider Undo (2026-10-02) |
| [`ux199-color-native-picker-focus.md`](ux199-color-native-picker-focus.md) | UX199 — Color Native Picker Focus (2026-10-02) |
| [`ux200-project-import-detail-controls.md`](ux200-project-import-detail-controls.md) | UX200 — Project Import Detail Controls (2026-10-02) |
| [`ux201-brush-tip-delete-retry.md`](ux201-brush-tip-delete-retry.md) | UX201 — Brush Tip Delete Retry (2026-10-02) |
| [`ux202-available-effect-stack-toggle.md`](ux202-available-effect-stack-toggle.md) | UX202 — Available Effect Stack Toggle (2026-10-02) |
| [`ux203-snapshot-open-feedback.md`](ux203-snapshot-open-feedback.md) | UX203 — Snapshot Open Feedback (2026-10-02) |
| [`ux204-command-result-visibility.md`](ux204-command-result-visibility.md) | UX204 — Command Result Visibility (2026-10-02) |
| [`ux205-avif-preset-readiness.md`](ux205-avif-preset-readiness.md) | UX205 — AVIF Preset Readiness (2026-10-02) |
| [`ux206-history-filter-keyboard-focus.md`](ux206-history-filter-keyboard-focus.md) | UX206 — History Filter Keyboard Focus (2026-10-02) |
| [`ux207-project-title-composition.md`](ux207-project-title-composition.md) | UX207 — Project Title Composition (2026-10-02) |
| [`ux208-report-copy-presentation.md`](ux208-report-copy-presentation.md) | UX208 — Report Copy Presentation (2026-10-02) |
| [`ux209-save-cleanup-feedback.md`](ux209-save-cleanup-feedback.md) | UX209 — Save Cleanup Feedback (2026-10-02) |
| [`ux210-gradient-stop-action-names.md`](ux210-gradient-stop-action-names.md) | UX210 — Gradient Stop Action Names (2026-10-02) |
| [`ux211-toolbar-menu-keyboard-ownership.md`](ux211-toolbar-menu-keyboard-ownership.md) | UX211 — Toolbar Menu Keyboard Ownership (2026-10-02) |
| [`ux212-filtered-project-return-focus.md`](ux212-filtered-project-return-focus.md) | UX212 — Filtered Project Return Focus (2026-10-02) |
| [`ux213-pinned-readout-rename-cancellation.md`](ux213-pinned-readout-rename-cancellation.md) | UX213 — Pinned Readout Rename Cancellation (2026-10-02) |
| [`ux214-export-preset-composition.md`](ux214-export-preset-composition.md) | UX214 — Export Preset Composition (2026-10-02) |
| [`ux215-recovery-limit-presentation.md`](ux215-recovery-limit-presentation.md) | UX215 — Recovery Limit Presentation (2026-10-02) |
| [`ux216-pristine-project-title.md`](ux216-pristine-project-title.md) | UX216 — Pristine Project Title (2026-10-02) |
| [`ux217-active-color-save-feedback.md`](ux217-active-color-save-feedback.md) | UX217 — Active Color Save Feedback (2026-10-02) |
| [`ux218-unavailable-lut-solo.md`](ux218-unavailable-lut-solo.md) | UX218 — Unavailable LUT Solo (2026-10-02) |
| [`ux219-linked-batch-export-names.md`](ux219-linked-batch-export-names.md) | UX219 — Linked Batch Export Names (2026-10-02) |
| [`ux220-closed-recipe-handoff.md`](ux220-closed-recipe-handoff.md) | UX220 — Closed Recipe Handoff (2026-10-02) |
| [`ux221-inspector-search-composition.md`](ux221-inspector-search-composition.md) | UX221 — Inspector Search Composition (2026-10-02) |
| [`ux222-history-bookmark-write-admission.md`](ux222-history-bookmark-write-admission.md) | UX222 — History Bookmark Write Admission (2026-10-02) |
| [`ux223-last-picked-color-save-feedback.md`](ux223-last-picked-color-save-feedback.md) | UX223 — Last Picked Color Save Feedback (2026-10-02) |
| [`ux224-pro-panel-show-navigation.md`](ux224-pro-panel-show-navigation.md) | UX224 — Pro Panel Show Navigation (2026-10-02) |
| [`ux225-empty-project-detail-drop.md`](ux225-empty-project-detail-drop.md) | UX225 — Empty Project Detail Drop (2026-10-02) |
| [`ux226-automation-panel-show-delivery.md`](ux226-automation-panel-show-delivery.md) | UX226 — Automation Panel Show Delivery (2026-10-02) |
| [`ux227-mixed-selection-lock-state.md`](ux227-mixed-selection-lock-state.md) | UX227 — Mixed Selection Lock State (2026-10-02) |
| [`ux228-effect-name-reveal.md`](ux228-effect-name-reveal.md) | UX228 — Effect Name Reveal (2026-10-02) |
| [`ux229-library-export-failure-detail.md`](ux229-library-export-failure-detail.md) | UX229 — Library Export Failure Detail (2026-10-02) |
| [`ux230-inspected-effect-current-state.md`](ux230-inspected-effect-current-state.md) | UX230 — Inspected Effect Current State (2026-10-02) |
| [`ux231-snapshot-create-focus-continuity.md`](ux231-snapshot-create-focus-continuity.md) | UX231 — Snapshot Create Focus Continuity (2026-10-02) |
| [`ux232-layered-export-unavailable-feedback.md`](ux232-layered-export-unavailable-feedback.md) | UX232 — Layered Export Unavailable Feedback (2026-10-02) |
| [`ux233-manual-checkpoint-admission.md`](ux233-manual-checkpoint-admission.md) | UX233 — Manual Checkpoint Admission (2026-10-02) |
| [`ux234-version-history-dialog-name.md`](ux234-version-history-dialog-name.md) | UX234 — Version History Dialog Name (2026-10-02) |
| [`ux236-layer-handoff-source-feedback.md`](ux236-layer-handoff-source-feedback.md) | UX236 — Layer Handoff Source Feedback (2026-10-02) |
| [`ux237-lut-empty-option-label.md`](ux237-lut-empty-option-label.md) | UX237 — LUT Empty Option Label (2026-10-02) |
| [`ux238-project-add-current-reservation.md`](ux238-project-add-current-reservation.md) | UX238 — Project Add Current Reservation (2026-10-02) |
| [`ux239-export-stop-pending-feedback.md`](ux239-export-stop-pending-feedback.md) | UX239 — Export Stop Pending Feedback (2026-10-02) |
| [`ux240-hub-recent-access-feedback.md`](ux240-hub-recent-access-feedback.md) | UX240 — Hub Recent Access Feedback (2026-10-02) |
| [`ux241-history-baseline-label.md`](ux241-history-baseline-label.md) | UX241 — History Baseline Label (2026-10-02) |
| [`ux242-curves-endpoint-delete-feedback.md`](ux242-curves-endpoint-delete-feedback.md) | UX242 — Curves Endpoint Delete Feedback (2026-10-02) |
| [`ux243-context-reference-refusal-state.md`](ux243-context-reference-refusal-state.md) | UX243 — Ask Context Reference Refusal State (2026-10-02) |
| [`ux244-jobs-resume-guidance.md`](ux244-jobs-resume-guidance.md) | UX244 — Jobs Resume Guidance (2026-10-02) |
| [`ux245-save-preparation-stage.md`](ux245-save-preparation-stage.md) | UX245 — Save Preparation Failure Stage (2026-10-02) |
| [`ux246-library-restore-outcome.md`](ux246-library-restore-outcome.md) | UX246 — Library Restore Outcome (2026-10-02) |
| [`ux247-ask-reference-lifecycle.md`](ux247-ask-reference-lifecycle.md) | UX247 — Ask Reference Lifecycle (2026-10-02) |
| [`ux248-layers-row-action-focus.md`](ux248-layers-row-action-focus.md) | UX248 — Layers Row Action Focus (2026-10-02) |
| [`ux249-inspector-effect-workspace.md`](ux249-inspector-effect-workspace.md) | UX249 — Inspector Effect Workspace (2026-10-02) |
| [`ux250-export-workspace.md`](ux250-export-workspace.md) | UX250 — Export Workspace (2026-10-02) |
| [`ux251-parallel-workflows.md`](ux251-parallel-workflows.md) | UX251 — Parallel Editor Workflow Improvements (2026-10-03) |
| [`ux252-workflow-continuity.md`](ux252-workflow-continuity.md) | UX252 — Workflow Continuity Across the Editor (2026-10-03) |
| [`ux253-workflow-recovery.md`](ux253-workflow-recovery.md) | UX253 — Workflow Recovery and Reuse (2026-10-03) |
| [`ux254-owned-workflows.md`](ux254-owned-workflows.md) | UX254 — Owned Workflows Across the Editor (2026-10-03) |
| [`ux255-workflow-refinement.md`](ux255-workflow-refinement.md) | UX255 — Workflow Refinement After Qualification (2026-10-03) |
| [`ux256-workflow-depth.md`](ux256-workflow-depth.md) | UX256 — Workflow Depth Across the Editor (2026-10-03) |
| [`ux257-editor-workflows.md`](ux257-editor-workflows.md) | UX257 — Broader Editor Workflows (2026-10-03) |
| [`ux258-workflow-continuity.md`](ux258-workflow-continuity.md) | UX258 — Everyday Workflow Continuity (2026-10-03) |
| [`ux259-broader-workflows.md`](ux259-broader-workflows.md) | UX259 — Broader Editing and Recovery Workflows (2026-10-03) |
| [`ux260-workflow-reach.md`](ux260-workflow-reach.md) | UX260 — Workflow Reach (2026-10-03) |
| [`ux261-editing-flow.md`](ux261-editing-flow.md) | UX261 — Editing Flow (2026-10-03) |
| [`ux262-everyday-workflows.md`](ux262-everyday-workflows.md) | UX262 — Everyday Workflow Continuity (2026-10-03) |
| [`ux263-workflow-reach.md`](ux263-workflow-reach.md) | UX263 — Workflow Clarity and Reach (2026-10-03) |
| [`ux264-everyday-reach.md`](ux264-everyday-reach.md) | UX264 — Everyday Editing Reach (2026-10-03) |
| [`ux265-workflow-control.md`](ux265-workflow-control.md) | UX265 — Workflow Reach and Control (2026-10-03) |
| [`ux266-workflow-depth.md`](ux266-workflow-depth.md) | UX266 — Workflow Depth Across the Editor (2026-10-03) |
| [`ux267-complete-workflows.md`](ux267-complete-workflows.md) | UX267 — Complete Everyday Workflows (2026-10-03) |
| [`ux268-workflow-continuity.md`](ux268-workflow-continuity.md) | UX268 — Everyday Workflow Continuity (2026-10-03) |
| [`ux269-workflow-reach.md`](ux269-workflow-reach.md) | UX269 — Workflow Reach (2026-10-03) |
| [`ux269-closeout.md`](ux269-closeout.md) | UX255–UX269 — Final qualification, repairs and publication |
| [`agent-ux-plan-archive.md`](agent-ux-plan-archive.md) | Keep the current plan compact while preserving closed UX16–UX42 history (2026-09-29–30) |
| [`fix1-20260916-ci-fences-tooling.md`](fix1-20260916-ci-fences-tooling.md) | FIX1 — CI back to green (typecheck heap, pgTAP storage teardown), fence headroom bought with bytes, negative source regexes match code not comments, the reader inventory and a closure-ports script, the exhaustive-deps backlog, one colour-tag list, the TSP2 mask repair, the series-intent flake, vendored-bundle provenance (2026-09-16) |
| [`fix2-history-census-integrity.md`](fix2-history-census-integrity.md) | FIX2 — safe stored journal summaries and mandatory UI census coverage (2026-09-27) |
| [`trim1-20260916-comment-conventions.md`](trim1-20260916-comment-conventions.md) | TRIM1 — comments that are wrong, duplicated or chronicled leave; a seven-rule standard, eleven glossary rows and six gates stop them coming back (2026-09-16) |
| [`shape2-20260916-four-owned-seams.md`](shape2-20260916-four-owned-seams.md) | SHAPE2 — owned seams in the four largest files under ADR 0068 §4: export and merges out of CanvasView, pure helpers and input sub-hooks out of useCanvasInteraction, two slices out of editorStore, and the priced audit of AgentRunWorkspace (2026-09-16) |

## AUTOPILOT — one-prompt AI workflows

| Spec | Title |
|---|---|
| [`autopilot1-one-prompt-mode.md`](autopilot1-one-prompt-mode.md) | AUTOPILOT1 — one prompt to an editable result |

## Browser static-gate recovery

| Spec | Title |
|---|---|
| [browser-static-gate-recovery.md](browser-static-gate-recovery.md) | Diagnostic digest parity and presentation static gates |

## GIA container matting

| Spec | Title |
|---|---|
| [gia-container-matting.md](gia-container-matting.md) | Experimental bounded foreground matting inside isolated Python |

## GIA editable PSD text

| Spec | Title |
|---|---|
| [gia-plain-psd-text.md](gia-plain-psd-text.md) | Bounded editable point text in PSD interchange |
| [psd1-editable-levels-import.md](psd1-editable-levels-import.md) | Non-clipped RGB8 composite Levels imports and explicit Fill-opacity loss records |
| [psd4-import-warning-details.md](psd4-import-warning-details.md) | Retained layer-bound import warnings in session notification history |
| [compositor-sampling-lifetime.md](compositor-sampling-lifetime.md) | Restore composite sampling after display and downscaled readback |
| [clipping-aware-insertion.md](clipping-aware-insertion.md) | Preserve clipping runs during independent sibling insertion |
| [native-point-text-growth.md](native-point-text-growth.md) | Native point-text source growth and prospective resource/visual qualification |
| [native-point-text-fit.md](native-point-text-fit.md) | Measured point-text fit containment and canvas font warnings |
| [psd-text-source-history.md](psd-text-source-history.md) | Exact native text source Undo and retained edited-source Redo |

## MKT — marketplace-ready batch

| Spec | Title |
|---|---|
| [mkt1-marketplace-ready-batch.md](mkt1-marketplace-ready-batch.md) | Deterministic white-background cutouts, spec profiles, checker and batch CLI |
| [mkt1b-marketplace-quality-fixes.md](mkt1b-marketplace-quality-fixes.md) | Baked shadow/reflection separation, junk and logo rejection, holes on non-white backdrops |
| [mkt2-marketplace-editor-ui.md](mkt2-marketplace-editor-ui.md) | In-editor "Make marketplace-ready" flow over the MKT1 pipeline |
| [cx1-codex-cli-roles.md](cx1-codex-cli-roles.md) | Codex CLI (gpt-6-astra, standard tier) as general-image planner/critic provider and runner role |

## DG — delivery-first hard checks

| Spec | Title |
|---|---|
| [dg2-browser-hard-checks.md](dg2-browser-hard-checks.md) | Worker identity-gate capability so product best-effort delivery is hard-checked in the browser |

## Bulk production

| Spec | Scope |
|---|---|
| [catalog-product-cards.md](catalog-product-cards.md) | Exact SKU/photo composition into audited CSV masters, frozen proof and reconstruction qualification. |
| [campaign-editions.md](campaign-editions.md) | Native channel layouts, buyer line sheets, approved publication and changes-only delivery. |
| [camera-intake.md](camera-intake.md) | Bounded local JPEG admission, orientation and reviewed appearance capture. |
| [studio-bulk.md](studio-bulk.md) | Transparent asset preparation, photographic watermarking and offline client selections. |
| [bulk-data-merge.md](bulk-data-merge.md) | Frozen CSV production design and local qualification. |
| [bulk-delivery-pack.md](bulk-delivery-pack.md) | Exact-size rendering, source admission and on-disk verification. |
| [bulk-intake.md](bulk-intake.md) | Folder and CSV-batch intake, partial delivery and output safety. |

## Image Size Pack

| Spec | Title |
|---|---|
| [`isp1-browser-image-size-pack.md`](isp1-browser-image-size-pack.md) | ISP1 — local browser Image Size Pack, prospective scope and qualification |

## Type gate recovery

| Spec | Scope |
|---|---|
| [type-gate-recovery.md](type-gate-recovery.md) | Explicit service attachment ownership, image witness guards and accurate byte and preview types. |

## GIA variant review reservations

| Spec | Scope |
|---|---|
| [gia-variant-review-holds.md](gia-variant-review-holds.md) | Host-bound review reservations for distinct accepted image variants and repair-support regression coverage. |

## PSD mask hydration

| Spec | Scope |
|---|---|
| [psd2-canonical-mask-hydration.md](psd2-canonical-mask-hydration.md) | Canonical persisted-mask upload, source orientation and native save/reopen preservation. |
| [psd3-explicit-sampler-bindings.md](psd3-explicit-sampler-bindings.md) | Deterministic optional sampler bindings for nested compositor and layer-style draws. |

## Project methods

| Spec | Scope |
|---|---|
| [meth1-project-methods.md](meth1-project-methods.md) | Engine authors a reusable method from confirmed samples; the device runs it on every photo; failures need a check. |
