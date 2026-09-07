# CP2 — Assignment runtime, photographic capability and resource plan

**READ FIRST:** `AGENTS.md`, `PLAN.md`, [CP program](north-star-creative-partner.md), [CP0](cp0-contracts-and-decisions.md), `GIMP_ALGORITHMS.md`, [automation contracts](../docs/agents/automation-contracts.md), [GPU operation recipe](../docs/agents/gpu-op-recipe.md), [baseline verification](../docs/agents/verify-baseline.md).

This is proposed implementation design at `29f2682e`. CP00 tests its assumptions. CP01 owns shared schemas, CP02 native proof/publication, CP03 lifecycle, CP05 regions, CP06 capability compilation, CP07 provider, CP08 evaluation, CP09 visual decisions, CP10 resource/scale, CP11 edited-source admission and CP16 demonstration. CP19 alone changes existing shared hosts. Full packet contracts are in [CP4](cp4-execution-and-verification.md).

## 1. Capability is a chain, not a tool count

An executable photographic capability requires language/typed intent → supported target → canonical graph → native render → required proof → exact publication → recovery/history. Record every link. Native editor availability and legacy Agent Run provider reachability remain separate fields; the generic command bridge does not fill missing links.

| Request family | Final CP behavior | Evidence/limit |
|---|---|---|
| Brighter, warmer, less contrast, less vivid, restrained detail | Typed owned treatment, global and admitted regional forms | Registry-bound values, real render, composition order and source-tier matrix |
| Natural editorial portrait; preserve window atmosphere | Clause-based supported composition and explicit target/semantic judgment | No implicit face identity or objectively verified taste claim |
| Less warmth overall after local Keep | Update owned global slot, retain compatible local treatment | Exact multi-Keep history and independent regional/global proof |
| Soften background | Reviewed boundary, bounded Gaussian operation | Halo/edge/alpha/preservation evidence; no generic segmentation claim |
| A's warmth and B's exposure | Fresh compatible parameter composition | Common source/graph lineage, explicit input attribution |
| Continue edited 24 MP photo | Qualified pointwise source tier and admitted edited graph | Full-resolution checked result, measured resources, no hidden flattening |
| Do the rest like this | Exact reviewed target set and actual per-target plans | Series contract, complete outcomes and final set publication |
| Remove tourist/heal/crop | Guided existing editor route, then explicit source reconciliation | Clause remains incomplete until actual local work settles |
| Exact caption/export request | Existing typed contract or guided route, separately named final action | No new export authority from photographic Keep |
| Replace sky with invented clouds; recover irreversibly clipped detail | Unsupported/qualified explanation and useful partial work if desired | Never approximate with tint/exposure and declare success |

CP06 maintains a versioned capability-release registry consumed by interpretation, UI suggestions and tests. It names availability by operation, scope, source graph, artifact, proof class and recovery route. A feature flag cannot advertise a missing final link.

## 2. Intent and composition grammar

The local interpreter handles documented capability synonyms, scope words and relative corrections against current owned values. It is deterministic and honest. A model interpreter receives only an admitted schema/evidence bundle and returns inert clause interpretations and graph proposals. Unsupported or ambiguous text stays unresolved; no automatic provider fallback.

Clause merge rules preserve identity: refinement updates the target clause; a new restriction adds a constraint; explicit withdrawal removes only the named restriction. Deictic language binds to current inspected candidate/region and last unambiguous property. It cannot mint a target from a noun or treat “yes” as a privileged action.

Initial graph wire format is a strict discriminated union, with integer units, fixed ancillary parameters, stable semantic roles, no arbitrary parameters/identifiers and at most eight instances. One active target and up to three retained region bindings are governed by CP0. Models select only supplied operation/scope handles. The harness allocates native node IDs and resolves permitted resources.

### Proposed operation limits to qualify

These deliberately conservative CP limits sit inside editor capability; they are not current provider authority or validated photographic thresholds. Verify exact registry field names and ranges during CP00/06. Fail out-of-range input; do not silently clamp model requests. UI sliders may constrain input before submission.

| Operation | Proposed CP fields and limits | Qualification order |
|---|---|---|
| Exposure | `exposureMilliEv` −2000…2000; black level fixed zero | Whole photo, then region/complement |
| Color temperature | `temperaturePermille` −600…600; `tintPermille` −250…250 | Temperature first; tint only after separate mapping/proof |
| Vibrance/saturation | Each −400…400 permille | Whole photo, then region/complement |
| Brightness/contrast | Each −300…300 permille | Whole photo, then region/complement; clipping observations |
| Clarity | `amountPermille` −300…300; radius 1…64 document pixels | Spatial contract; never described as pointwise |
| Gaussian blur | Isotropic standard deviation 0…24 document pixels | Reviewed region/complement first; documented sampling halo/edges |
| Sharpen | Standard deviation 240…2000 milli-pixels; scale 0…1500 permille; threshold 0…100 permille | Detail contract; opposing blur/sharpen on same scope initially rejected |

One scalar mapping module converts to registry units. Fixed operation ordering must be frozen against GEGL/render evidence: proposed tonal exposure → brightness/contrast → temperature/tint → vibrance → local detail, with spatial stages and scoped graph composition explicitly placed by CP06. Do not assume these commute. CP00 may change the order with recorded numerical and visual rationale before contract freeze.

Rollout: existing exposure/temperature/Light Balance first; contrast and vibrance next; clarity/sharpen and reviewed background softening after spatial proof. All seven belong to the final supported small-photo operation program; size and graph qualification remain per-operation. A useful whole-photo op can ship while its unproved regional form remains unavailable.

No shadows/highlights-recovery operation is assumed to exist. Exposure is not reconstruction of clipped data. Preserving an input scalar is not preserving all perceived color. General curves/parameter bags, generative pixels and arbitrary retouching remain outside this grammar.

## 3. Graph compiler and exact publication

CP01 establishes canonical graph/source/anchor representation; CP06 owns operation-to-native derivation. CP06-A is the W1 exposure/temperature compiler against frozen CP01 contracts, developed alongside CP02's resource/publication ports. CP06-B expands the vocabulary in W2 after native qualification. CP02 consumes that compiler rather than creating another one. Existing user-owned nodes are referenced as immutable baseline inputs. Assignment-owned slots can be replaced or removed only with matching ownership. Full branch metadata is immutable; a correction creates a new branch.

Keep advances the commit anchor while preserving a derivable canonical graph. Do not bake each intermediate candidate into a new opaque source merely to make continuation appear to work. Source capture/graph ownership must retain every resource required for native Undo/Redo and current proof. Admission includes history/session cost, not just one preview.

CP02 adapts checked Canvas preparation, exclusive execution, resource installation and synchronous commit. It reports refused-before-write, committed or uncertain exactly. No history splicing, temporary live mutation for previews, synthetic success from missing exceptions or rollback over foreign work.

Required graph fixtures: repeated absolute global replacement; global/local/global; two successive regions with retained earlier treatment; overlap under explicit order; protected-reference conflict; two Keeps and two Undo/Redo; cancellation between allocation/display/proof; native source changes; partially allocated resources; alias mutation. Use asymmetric images and independent expected math, not screenshots of uniform color only.

## 4. Assignment scheduling and interruptions

CP03 owns proposed reducer/coordinator/interruption modules under `src/automationRuntime/creativePartner/`. A stage dispatcher receives typed observation, proposal, render, evaluation and accounting ports. It never gets an unrestricted editor mutation function. Publication remains a separately composed host action.

Cycle: observe current admitted source and intent → propose → validate → render → evaluate → ask/revise/present. Involvement determines when a typed meaningful choice is presented. Budget/protection/currentness decide whether further work is allowed. User correction can supersede the cycle; it cannot bypass scope validation.

There is one active candidate computation and one newest replacement input. Stage completion checks exact relevant identities before installing anything. New input cancels obsolete work; cleanup releases only that attempt's resources. Provider/capture/evaluation results after Stop/source change are discarded and still counted if dispatched.

Pause is cooperative; no next stage starts after the current bounded one settles. Stop aborts cancellable stages, revokes future handles and waits for truthful atomic settlement. Dismiss Preview only restores the live view and leaves assignment context. A Keep successor waits for actual commit outcome; uncertain commit cancels execution of it and requires recovery. CP0 owns exact distinctions and budgets.

Manual changes invalidate source-dependent work; retain words and actual editor state. Continue From This Photo performs fresh admission. View-only pan/zoom does not reset a region or grant. Native history changes do. Recreated source digests or Redo alone do not reactivate old frame/resource grants.

## 5. Provider transport and covered work

CP07 builds a new CP adapter around existing admitted transports. It does not expand the legacy one-turn planner's grant. CP-B must be accepted before covered automatic refinement. Keys remain in their existing private scope and never enter records, logs, recipes, references, source files or exports.

The exploration agreement names exact provider/model, source/target set, allowed original/reference/derived-candidate image classes, text fields, operation subset, resolution/bytes, finite requests/attempts/time and expiry. The user can inspect the material that defines that scope. Every actual request still receives exact local shape/content/currentness/allowance admission. An added reference, recipient, target or unsupported operation requires revised coverage.

Reserve a request before dispatch; count when it crosses the transport boundary; correlate the response once. No cancellation or invalid-response refund, retry counter loophole, proxy request through a different provider, or hidden fallback. Technical retry and creative revision are different reasons consuming the same applicable allowances.

Model results are strict inert proposals. Fail unknown operations/fields/IDs, stale scope, nonfinite values, excessive lists and invalid references. Generator prose cannot serve as preservation proof. Critique receives brief and actual admitted before/after images, without the generator's promotional rationale. Cross-provider critique is optional and separately covered, never assumed authorized.

All scopes/limits follow CP0's allowance ledger, including explicit local corrections outside the model-attempt count. No dollar promise; no provider work during this planning round. Real-model qualification later uses the exact admitted evaluation workflow and authorized image sources, separate from mock transport tests.

## 6. Regions and spatial proof

CP05 extends the existing reviewed-region registry; it does not create a general selection mutation channel. `requestReviewedRegion` receives displayed/source/reference binding, optional admitted seed, intended polarity and abort signal. It returns accepted detached-mask resource reference or a specific cancellation/stale/unavailable/capacity result.

Ordinary Circle Region retains its normal selection adapter. CP reuses candidate algorithms/UI through a detached acceptance adapter, because current creative admission expects no active ordinary selection. Pointer-up and model inference never accept a mask. One Use This Area action accepts the reviewed proposed boundary.

Refinement reuses pure brush/quick-mask math with local provisional history, not live selection commit. Bound mask generations/digests, reject external alias mutation, and preserve provenance. Model labels remain actual classes; no invented face/object semantics.

For protected alpha8 coverage `p`, edit coverage is `255 − p`, defined once. Exact protection holds where edit coverage is zero. Feather support uses the specified weighted blend oracle and renderer-derived precision tolerance. Reference appearance is explicit. The current edit's complement reference and an ongoing protected-area constraint are distinct.

Spatial filters require native footprint/halo/edge/alpha semantics. Applying blur then masking can sample protected-region pixels into the edited area; CP-C must state permitted sampling and output preservation separately. Do not imply protected content is neither read nor used merely because its output pixels remain unchanged. Existing linear-light/straight-alpha rules remain binding.

Selecting another area preserves earlier bound treatments and protection. Graph capacity is explicit; unsupported additional regions produce options without deleting existing work. Geometry-altering source changes invalidate masks. A validated geometric mapping may seed a new review, never transfer old authority.

## 7. Evidence, completion and bounded revision

CP08 returns three separate channels:

- Mechanical: exact frame/resource/currentness, protected support, alpha and declared numerical/technical checks, each with missing-evidence reasons.
- Semantic: supports/tradeoff/uncertain against individual clauses, exact inspected image parts and concise observations.
- Human: selected/rejected/neither/too-similar/correction/veto, with explicit local or saved project scope.

Do not average them into a confidence/beauty percentage. Uncalibrated existing critic voices stay bench-only until separately qualified. Model optimism cannot override a failed mechanical check; user dislike is not a mechanical defect. A missing review is unevaluated, never pass.

Initial automatic loop permits one evidence-driven revision within CP0's allowance. It names the unresolved clause and the supported change expected to help, retains the best checked candidate and stops on repeated unhelpful criticism, duplicate rendering, protected-constraint conflict, missing essential evidence, exhaustion, cancellation or source drift. Latest does not automatically mean best.

No-change is a valid supported recommendation. Partial Draft remains partial after Keep Supported Changes and in Activity if any required clause is unserved. Finish is a mode, not a successful completion label. Every clause has a disclosed disposition.

## 8. Local visual experiments and attribute borrowing

CP09 uses a separate local taste-experiment contract. Existing provider candidate diversity requires different template IDs; a diagnostic pair intentionally changing one value within a template must not weaken that gate.

First probes: temperature ±120 permille or exposure ±250 milli-EV around the current admitted coordinate, keeping the other fixed. These are calibration starts, not perceptual claims. Clamp locally generated probes within the current CP catalog, remove duplicates and check actual renders. Prefer chooses an endpoint; refine halves the interval; Too Similar may double once; neither changes no preference. After three answered questions, return the favorite and offer another explicit activity if desired.

One in-flight pair, favorite plus two probes within the three retained slots, serial/bounded captures and explicit byte admission. Drop native comparison arrays after screening; retain bounded thumbnails/recipes. Recipe/slot count alone does not bound memory. Source or reference change withdraws actionable stale comparisons.

Borrow only attributes explicitly represented in compatible current recipes. Exposure and temperature first; richer bundles follow CP06 proof. Bind common source, candidate recipes and order. A new graph combines them; no arbitrary graph merge or blend of finished pixels. Regional borrowing waits for scope compatibility.

Vetoes initially refer to in-assignment candidates and supported axes. One confirmed counterexample can establish a local bound. Neither alone cannot. Contradicting bounds produce a revisitable decision; uploaded negative references and semantic vetoes use explicit supported interpretation/sharing rather than invented local analysis.

## 9. Resource and latency track

CP10 starts alongside W0. Current proof captures and clones full reference/parent/revised/candidate carriers and repeatedly validates/scans them. Optimizing readback alone cannot establish a bounded-memory 24 MP path. Initial spikes:

1. Attribute acknowledgement, preview render, readback, clone, numeric check, digest and exact display on current HEAD with matched conditions.
2. Prototype reduced-scale detached WebGL draft using the same recipe/mask geometry semantics. Prove that it cannot be used as exact publication evidence.
3. Prototype exhaustive streamed proof over deterministic tiles with independent equations, complete coverage, immutable private carriers and final binding validation.

Progressive rendering has distinct acknowledged/preparing/draft-displayed/settling/checking/ready states. Coalesce direct input to animation frames, keep one newest replacement, and start exact settle on gesture completion or bounded idle. A reduced draft remains labelled and cannot enable Keep, final export or any provider capture requiring a checked result. Exact settlement displays and proves the original-resolution candidate before enabling Keep.

Proposed initial 512×512 proof tiles include partial edges and coordinate/orientation checks. Tile rendering for spatial ops needs halo contracts and seam tests; global operations cannot be called tile-local. A mere readback loop over full retained copies is not a memory fix. Restore GL bindings/state on every exit.

Streaming must examine every required pixel/channel, enforce exact zero-support preservation, preserve feather/HDR bounds and bind full expected coverage. Missing, repeated, reordered/incorrectly placed tiles, mutable aliases, abort or source drift prevent final proof creation. Cache immutable reference tiles first; cache is byte-accounted acceleration, never authority. Do not accumulate full-size alternatives.

Resource gates are CPU carriers, GPU textures/FBOs, existing document/tab/session/history limits and optional worker/copy cost separately. Existing 512 MiB proof ceiling is not permission to allocate another independent 512 MiB cache. Proposed additional streaming working budget is ≤128 MiB within total admission, subject to measured CP00 feasibility. No new WASM.

Proposed S0 qualified-desktop targets: acknowledgement p95 ≤50 ms; first changed draft p95 ≤150 ms; exact settle p95 ≤1 second after input ends. Record Stop acknowledgement separately from eventual cleanup. CPU cancellation boundaries target ≤50 ms; a blocking GPU readback cannot be assumed interruptible. For larger sources publish measured tier-specific timing instead of inheriting the S0 promise.

## 10. Source and graph qualification tiers

| Tier | Required program target | Not implied |
|---|---|---|
| S0 | Existing ≤3 MP source and CP-owned graph; all seven operations as individually qualified | Every regional operation or backend is ready merely because one passes |
| S1 | 12 MP then 24 MP opaque identity raster with CP pointwise recipes on declared desktop configuration | All phones, maximum-dimension cases or spatial filters at 24 MP |
| S2 | Already-edited single raster with an enumerated pointwise stack; preserve unowned effects/values/order | Arbitrary graphs, flattened publication or silent native-node replacement |
| S3 | A documented small normal-composited raster/mask stack, beginning with two raster layers; whole-photo treatment through an editable admitted graph | Arbitrary groups/blend modes/transforms/smart objects or unrestricted HDR/transparency |

S1 and S2 are final program qualification targets; S3 requires its specific CP11 proof and may not be silently claimed from a flattened preview. If an intended tier is infeasible within unchanged resources, root records the blocker and an explicit scope decision before closeout. No “24 MP support” claim without maximum dimension, current session/history, op family and backend.

Test pristine and existing-node stacks, disabled effects, opacity, masks, source replacement, maximum texture dimension, alpha/HDR eligibility and retained tabs. A candidate accepting a 24 MP source is insufficient: full-resolution proof, editable publication, history and recovery must fit together. Any opacity/transparency extension must remove opaque assumptions through explicit equations and fixtures.

## 11. Explicit manual demonstration

CP16 adds Follow This Edit only for an explicit user action after a settled manual history span. Initial supported demonstrations are admitted effect-value changes on supported graph roles. Capture bounded before/after description, source/history identities and user's explanation; propose a typed interpretation and preview it. It remains an inert teaching proposal until selected and executed through the regular draft path.

Ordinary manual edits are never training. Paint/heal/clone or incompatible graph demonstrations remain inspected references/guided work; do not claim a reusable typed operation was learned. User source changes survive failure, cancellation and refusal. Persistence requires separate explicit project save and CP-D; a local demonstration does not automatically reach a provider.

## 12. Engineering evidence and reporting

CP18 collects small asymmetric numerical fixtures; licensed/authorized portraits, mixed light, fine texture and gradients; 3 MP boundary/above-boundary; 12/24 MP; elongated dimensions; admitted and refused graphs; actual RGBA16F/RGBA8; cold/warm/rapid input/context loss/partial allocation. Development attribution and shipped artifact behavior are separate runs.

Use frozen commits and quiet measurements, at least thirty warm actions across three sessions per declared representative qualification cell. Report all samples, median/p95/max and missing hardware. Track live buffers/object counts and calculated bytes separately from process memory/estimated VRAM. Twenty accept/cancel/stale cycles must return to measured retained baseline after drain.

Each packet reports symbols, exact dependency commits, files changed, commands, numerical/native evidence, stale/authority/resource results, accepted deviations and remaining unsupported rows. CP06 updates command parity only when a real command surface changes; generator scripts own generated artifacts. Never expose generic `run-editor-command` to avoid missing typed capability. Full final gates are in CP4.
