# General Image Task Reliability Repairs

Read `AGENTS.md`, `PLAN.md`, and the existing task/method/collection contracts first.
This record covers the concrete parallel implementation wave from documentation
baseline `33bc74b1436f0870fbf5c4a23c8aeae67c4b7993` (preceding executable source
`2c1d89c9afae4532a15949623f372314ae013248`). It is an implementation and source-review
record, not runtime qualification or a new authority grant. The frozen executable
head is `204592149bab671fc1cd38cf08599852c2e235eb`: 21 implementation commits
across 28 source files.

## Scope and source findings

The goal is to correct specific lifecycle and identity gaps while improving the
information already available to planners and critics. Separate persistent
worktrees own the implementations; the publication owner alone integrates them.
Documentation is owned in `Photo Editor-worktrees/astra-wave-docs`. Exact commits,
changed files and review state are recorded in the persistent
[wave manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration/manifest.json>).

| Area | Concrete change and source seam |
| --- | --- |
| Working-image lifecycle | `GeneralImageWorkingInputs` revokes pending retention as well as settled records on reset/fence/forget, binds actual source/mask objects, and refuses late review adoption or activation of replaced records. `workingImagePreservation` rejects retained footprints extending beyond task permission. |
| Finite task ancestry | `finiteChildContext` retains parent validity checks across asynchronous worker work. A current child identifier cannot replace live parent authority. |
| Region admission | `taskRegionRegistry` rejects multiple protection masks, validates derivation grammar before morphology, bounds native byte decoding and avoids overwriting existing region IDs. These checks do not prove semantic segmentation accuracy. |
| Repair routing | `generalImageTaskController` tracks localization-specific no-progress separately. A later successful region clears that cause without clearing unrelated execution, method or candidate repair escalation. |
| Critic evidence | `workingInputReview` supplies boundary measurements only from exact verified worker pixels and permission; `modelContract` forwards them only to a sharing-enabled, negotiated quality critic. The private request binding survives only the existing allowed projections. Contacts are inspection cues, not object contours or verdicts. |
| Planning guidance | Source-grounded visual guidance reaches ordinary planners and critics. `pythonToolCatalog` describes optional helper combinations, color/coverage handoffs and experiment-result assembly; descriptions add no packages, grants or execution budget. Planner output guidance discloses the existing limit of 32 finite numeric measurements, absolute value at most 1e12, excluding booleans. |
| Durable journals | Cohort/collection journals verify descriptor, path, parent and lease identity around acknowledgments and durable appends. Uncertain recovered collection attempts cannot invent conclusive completion or release their required holds. Missing storage poisons the open instance rather than silently resetting it. |
| Method retrieval and learning | Retrieval handles negated clauses and known incompatible inputs while keeping readiness live. A visually satisfying but unqualified trial remains unreviewed, rather than being recorded as failed execution or qualified reuse. |
| Method storage | Caller fences are captured before asynchronous work; deletion rotates the project epoch. Learning-sidecar removal compares bounded structured data without treating unrelated malformed snapshots as equal. The UI relists after deletion and propagates the new fence. |
| Collection output | `collectionDelivery` binds intents to the complete source/method/review result digest and verifies retained PNG bytes during reconciliation. This does not turn partial delivery counts into full-batch completion. |
| Contact sheets | `contactSheet` uses area-weighted premultiplied linear-light downsampling and captures immutable layout geometry before source loading. New thumbnail bytes intentionally differ; readability and runtime cost are unmeasured. |
| Failure and timing reports | Local JPEG infrastructure failures retain known provider dispatch without becoming image-quality rejection. Activity and duration summaries use recorded task outcomes rather than implying acceptance or extending finished timings. |
| Recovery controls | Guidance distinguishes held/requested hold, settling transitions, continuation refusals and controller-admitted continuation. Retained-result inspection remains available after Stop while the aborted request settles; active editing and transitions still fence selection. |

The freeze includes boundary integration before its dependent critic consumer,
storage deletion plus the UI fence-refresh follow-up, and recovery guidance plus
the post-Stop inspection correction. Boundary diagnostics are limited to verified
ordinary working-input quality critics; finite and native candidates without this
retained worker context do not acquire the advisory. The manifest is the exact
implementation inventory; report-only lanes add no behavior.

## Unchanged contracts

1. Source, task, epoch, parent and selected-result identities remain binding after
   asynchronous work. Stop revokes authority; stale evidence cannot recreate it.
2. Permission-mask alpha remains eligibility, not internal matte alpha. Regions
   narrow existing permission; numerical boundary contact cannot enlarge it.
3. Generated Python remains isolated. Provider recipients, budgets, exact image
   qualification, native publication and Keep/Undo keep their existing contracts.
4. Method recommendations and visual acceptance do not grant method qualification.
   Collection settlement, delivery and full-batch completion remain distinct.
5. No editor command is added, removed or re-keyed by this wave.

## Verification and remaining evidence

The [combined source review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-review/frozen-85953ada2.md>)
cleared the first 20 commits at `85953ada2`; the reviewer separately cleared the
measurement-guidance follow-up `73a23249a`, integrated as final `204592149`.
The storage UI fence and post-Stop inspection blockers were corrected before
publication scope froze. No unresolved source hold remains in that reviewed set.

The explicit owner instruction prohibits tests, typecheck, lint, builds, syntax
checks and browser suites. Implementation reports and independent reviews are
source-only; no executed acceptance, performance, browser or general image-quality
claim follows. Commits disable local hooks to honor that instruction. No test result
is fabricated from reading test source. Browser bundle size, boundary-diagnostic
latency, thumbnail rendering/performance and the changed lifecycle paths remain
unmeasured or unexecuted; historical bundle headroom does not qualify this wave. Existing fixtures and deferred coverage
remain subject to later authorized verification. Source inspection identified
an over-wide repair fixture that now refuses earlier, a delivery fixture without
canonical complete-result identity, and a recovery fixture expecting no held-state
guidance. These are deferred fixture-alignment notes, not observed failing runs.

The separate actual hair API experiment runs frozen executable source
`2c1d89c9afae4532a15949623f372314ae013248`. Whatever its recorded outcome, it cannot
qualify this later implementation wave. Its independent native reviewer recorded
a partial result: background exchange succeeded, but fine hair remained attenuated.
The [visual verdict](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/matting-result-review/independent-visual-verdict.json>)
is evidence for that exact 96 × 80 output only. Prior controlled toolkit execution and PSD
artifact evidence likewise remain bound to their own code, inputs and receipts.

All reports and fresh experiment data use the persistent evidence root
`/Users/josenunez/Projects/Photo Editor Research/20261102-recovery/`. Worker reports
under `parallel-wave/<lane>/` identify source findings, files, commits, dependencies
and unexecuted paths. Preserve failures and exact receipts separately from summaries;
never promote a prepared packet, a source review or a missing historical artifact
into execution evidence.

## Follow-up: candidate admission and inspection efficiency

Five follow-up commits from published `c1dfb7de7` are integrated at executable
`fc37d4c63fc6ae3d4427fa102a71d805a1bf46a2`, touching ten source files. Post-merge
source review cleared that exact head. The
[next integration manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-next/manifest.json>)
records original and integrated identities.

- `6867e4b58` and `4d2839404`: cohort candidate admission rechecks live parent
  validity; service candidate paths refuse failed broker admission instead of
  returning success. CURRENT/REPAIR results require the original registry's
  continuity proof after awaits. Successful critic settlement and noncandidate
  diagnostics retain their distinct handling.
- `4e6fb92ef` and `8c4d7771a`: planner remaining-call guidance is bounded by the
  selected route ceiling, count limits and task/assignment money. Actual reservation
  admission remains independent. Critic inspection uses identity-bound native
  coverage, preserves one focus-only request and genuinely new detail, and refuses
  duplicate capture. One fixed correction remains inside existing model allowance;
  repeated redundancy ends partial with an unreviewed candidate. Downsampled
  previews never establish native coverage, and unknown parent/region coverage
  remains conservative. The provider recognizes only the exact fixed inspection
  sentinel; arbitrary critic feedback stays excluded. Integration retains both
  verified `maskBoundaryReview` and fixed `inspectionNotice` metadata.
- `e78e395ff`: `psdCharacterStyleFields` converts horizontal scale factors to
  percentages before the existing clamp. Actual saved metadata examples and
  [independent decoding](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/psd-review/SCALE-PAIR-REVIEW.md>)
  support explicit factor 1 → 100% and 1.25 → 125%, with omitted scale still 100%.
  Their existing raster previews are unchanged; this does not qualify stretched
  rendering, browser point layout or Photoshop interoperability. Source-clipped
  text is addressed by the follow-up below; foreign-text provenance remains deferred.

The motivating frozen-baseline hair trace records four inspection proposals with
70.257 seconds of combined provider wall time despite native 96 × 80 initial
views; the fourth crop added no samples beyond prior requested crops. That is an
observed baseline cost, not a counterfactual saving. The
[implementation analysis](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/ordinary-inspection-analysis/IMPLEMENTATION.md>)
records the geometry and provenance boundaries. The corrected run below now
provides a bounded observation. Because routing, inspection and measurement
guidance changed together, it cannot isolate the effect of any one change or
establish general latency, cost or quality improvement.

These changes have source review, with the PSD factor correction additionally
supported by narrow actual-file metadata observations. No code tests, typecheck,
lint, build, syntax checks or browser suites ran. Emitted bundle size remains
unmeasured; the corrected run below exercises one bounded ordinary task only.

## Corrected hair run and PSD clipping follow-up

The corrected ordinary hair run is bound to executable
`fc37d4c63fc6ae3d4427fa102a71d805a1bf46a2`, not the later PSD correction. Both runs
use the experimental all-Sol backend through the ordinary controller/service path.
The [corrected owner receipt](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runs/hair-ordinary-corrected-v1/owner-receipt.json>)
and persistent snapshot record:

| Observed run | Model calls | Local calls | Inspections | Controller outcome |
| --- | ---: | ---: | ---: | --- |
| Baseline `2c1d89c9a` | 8 | 2 | 4 | partial |
| Corrected `fc37d4c63` | 7 | 3 | 1 | ready |

Neither run used image-service calls or native SAM inference. The independent
[blind native review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/matting-result-review/corrected/independent-visual-verdict.json>)
accepted the corrected 96 × 80 crop with a minor limitation: the previously lost
flyaway and wispy structure are visible again, while faint upper-left background
mottling remains uncertain. The separate byte audit reports zero outside-permission,
document-alpha, foreground-core and background-anchor mismatches. This is bounded
observed improvement for the exact crop; it establishes neither true matte accuracy,
whole-portrait quality nor generalization. Controller ready and native acceptance
are not a Keep action or publication. The combined changes and stochastic runs
do not support isolated causal attribution.

PSD clipping fix `20297b3449eea7896775655481a66eb325c7f172`, integrated as
`d341f7e6166650abfb765b23834489a06ced5618`, admits editable point-text metadata only
when outward-rounded measured ink plus a one-pixel fringe fits the layer's source
texture bounds. Clipped or uncertain near-edge text uses the existing raster-only
fallback and warning; contained supported text remains editable.

Actual native rendering, WebGL composition, saved PSDs and independent decoding
reproduced the clipped-hidden-string defect before the patch. Afterward the clipped
layer is raster-only, the contained control remains editable, all layer pixel
hashes match and the composite preview is byte-identical. The
[independent pair review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/psd-review/CLIPPING-PAIR-REVIEW.md>)
found no blocker. This conservative margin may reject otherwise visible edge text;
it is not universal glyph-coverage proof. Foreign unsupported-style provenance
remains deferred. No Photoshop desktop redraw, arbitrary-font, autonomous History
or broad typography claim follows. No automated code checks ran.
