# General Image Task Reliability Repairs

Read `AGENTS.md`, `PLAN.md`, and the existing task/method/collection contracts first.
This record covers the concrete parallel implementation wave from documentation
baseline `33bc74b1436f0870fbf5c4a23c8aeae67c4b7993` (preceding executable source
`2c1d89c9afae4532a15949623f372314ae013248`). It is an implementation and source-review
record, not runtime qualification or a new authority grant. The frozen executable
head is `204592149bab671fc1cd38cf08599852c2e235eb`: 21 implementation commits
across 28 source files.

2026-11-12: the private-intermediate path (auxiliary synthesis, composite-output adoption and their specifications) was withdrawn; see [`gia-harness-reduction.md`](gia-harness-reduction.md).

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
was deferred at this head; the import correction below addresses supported decoder-visible cases. No Photoshop desktop redraw, arbitrary-font, autonomous History
or broad typography claim follows. No automated code checks ran.


## Follow-up: private intermediates and full-frame research transport

Eight commits from `35b7cbf19` are integrated at executable
`aa3362ab19b83b3d41706d09497ee5bdbce7168a`. The
[intermediate integration manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-intermediate/manifest.json>)
records exact originals, integrated identities and review state. Both mandatory
follow-ups are included: one-use private host admission and fresh review-response
challenges. The [combined source review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-review/frozen-aa3362ab1.md>)
cleared that exact head; this does not establish automated qualification.

The private intermediate specification
and amendments to ADRs 0092/0093/0096 define an explicit auxiliary synthesis grant
separate from immutable final edit permission. The concrete module inventory is:

| Module | Implemented responsibility |
| --- | --- |
| `src/lib/automation/generalImage/intermediateArtifactTypes.ts` and `intermediateArtifactProtocol.ts` | Closed grant, artifact, use, review, consumption and final-lineage records; parsing establishes shape, never live authority. |
| `scripts/generalImageWorker/intermediateArtifactRegistry.ts` | Exact opaque host admission, one private artifact and consumption, bounded reviews, source/intent/recipient/deadline fences, retirement and native final-support/alpha checks. |
| `scripts/generalImageWorker/intermediateArtifactExecution.ts` | Injected protected image/review ports, existing scheduler and isolated Docker execution; retains dispatched allocations and requires independent final review. |
| `scripts/generalImageWorker/intermediateArtifactReviewContract.ts` | Separate use/final image evidence with exact use/pixel/reviewer binding and a fresh response challenge; author program and previous verdicts are excluded. |
| `scripts/generalImageWorker/geminiFrameMapping.ts` and `geminiImageService.ts` | Research-only full-frame factory with fixed source-derived mapping, premultiplied linear-light resampling, native restoration and distinct execution identity. No output-derived fitting or ordinary factory change. |

At `aa3362ab1`, these are Node/research consumers; ordinary planner grammar, task
intake, service, controller and browser publication were not wired. The later
ordinary source integration below extends those callers under explicit initial consent. Host
admission is not inferred from parsed records or archived pixels. CURRENT, external
references, methods and collection children remain outside this slice. Existing
limits remain binding; task capacity is not a replacement for exact financial
reservations or unknown-charge holds. The actual sequence below exercises one
research host, not all cancellation, replay, failure or cleanup paths. Its sequential
consumer awaits stage completion before retiring resources. At `aa3362ab1`,
`retire()` alone did not acknowledge that pending image/review promises had drained;
the source correction below addresses that limitation. Full-frame
bilinear aliasing and nearest-sampled thin support remain unqualified.

The [box-label owner receipt](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runs/intermediate-box-label-v1/owner-receipt.json>)
and [lifecycle receipt](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runs/intermediate-box-label-v1/lifecycle/receipt.json>)
record one Gemini generation, two Sol reviews and one native local composition.
Intermediate use review was `usable`; final review was `revise`. The independent
[blind native review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/astra-asset-lineage/box-label-review/final-v1/REVIEW.md>)
agrees that lettering was removed but a gray inset seam remains. All 592,043
outside-support pixels and document alpha stayed exact. This proves the observed
research sequence and separate review gates, not accepted final quality, ordinary
UI operation, Keep, publication or reusable-method qualification.

The [full-frame fabric review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/fabric-source-review/FULL-FRAME-ACTUAL-REVIEW.md>)
records four correctly located backrest buttons, a coherent seat and visible woven
appearance, improving on the failed padded result. Stronger folds, changed seat
shading and residual boundary edges keep strict preservation partial despite zero
outside-permission and alpha mismatches. Both mapping and prompt changed, so no
isolated mapping benefit or general success rate follows. Final QA adjudication
remains pending at this documentation snapshot.

Office background-anchor V3 separately received two independent native accepts for
only the fixed 6,596-pixel head repair: [first native verdict](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/office-whole-object-plate/anchors-v3/actual-native-review.json>)
and [blind native verdict](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/office-review/final-background-v3-independent-native-review.json>).
The source blur, glass decals and clothing joins remain intact; the prior local
step is resolved. Existing lamp and other recovered-base defects remain outside
scope. The separate Sol final critic was pending at this snapshot; its later canonical
rejection is recorded below. This does not
accept the whole image, recover the lost canonical edition or select a delivery.

No code tests, typecheck, lint, syntax checks, build or browser suite ran. These
actual research artifacts remain distinct from implementation source review and
from any future ordinary-path qualification. Earlier failed outputs and lost
historical receipts retain their existing status.


## Follow-up: intent-aware review and truthful progress

The [follow-up manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-followups/manifest.json>)
records six commits from `ec46859d1`, integrated at executable
`0b2292275843014779dc104d21d24c67a7ef7789`. Combined source review cleared this
exact head, including the progress deadline and post-encoding admission corrections.

- `5bef2c087`: planner and critic guidance interpret inferred preservation against
  the full user goal. Requested material changes may alter texture, reflectance
  and local shading; changed lighting alone does not establish changed geometry.
  Folds/drape change only when the requested transformation calls for it. Explicit
  preservation, contours, identity, lettering and edge obligations remain binding;
  an unresolved requirement/goal conflict cannot silently become completion.
- `fd7f6aaf8` with mandatory `36376e53b`: a matching recorded ready/partial/
  unsupported outcome hides stale request activity. The original deadline remains
  live and is labeled as time to review or continue. Keep, correction and expiry
  authority are unchanged; ending activity does not create unlimited review time.
- `c142d79b5`: retained delivery preserves the complete requested census, performs
  bounded eligibility traversal and reports complete/partial/cancelled/interrupted
  with written, uncertain, skipped, unvisited and remaining counts. Already-delivered
  or otherwise ineligible members remain distinct from files written in this
  request. Per-item retained-result admission and uncertain-write reconciliation
  remain binding; a truncated traversal cannot claim complete delivery.
- `f82b1a723` with mandatory `238d665e9` post-encoding correction: executor retirement
  blocks new work, revokes authority and waits for native cancellation plus all
  registered stage gates, including queued work and scheduler lease release.
  Cleanup failures remain sticky; abort-ignoring callbacks keep retirement pending.
  Callers await retirement outside a stage, never from that stage’s own callback.
  Review admission is rechecked after evidence encoding and before dispatch, so
  expired work is refused while its unsent allocation can still be released. Paid
  reservations and dispatched holds keep their existing semantics. This resolves
  the earlier retire-alone limitation in source; the sequential box experiment
  does not establish concurrent Stop/drain behavior for the new implementation.

These changes have source-only evidence. No UI observation, delivery execution,
model-quality comparison, automated code checks or build was performed for this
follow-up. They do not revise the earlier fabric, box-label or Office verdicts.


## Follow-up: PSD fidelity, lock recovery and citation precision

Four source-reviewed commits from `34c6c850b` are integrated at executable
`7b404e93ffdf08b5d0065ea6760f744afc016edd`; combined source review cleared this
exact head. The [small-fixes manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-small-fixes/manifest.json>)
retains the original/integrated mapping.

- `379f0cad6`: both journal lock paths can claim a real empty ownerless directory
  using exclusive owner-file creation and device/inode/token/PID checks. Malformed
  owners, unexpected entries and live leases stay blocked; recovery deletes no
  directory or competing owner. Replay and charge authority are unchanged. This is
  source-only evidence, with no crash simulation or live journal manipulation.
- `6c378ffd3`: `photoshopTextImportFidelity` examines original decoded text before
  native reduction. Unsupported active styling/geometry with pixels becomes raster
  with a warning; absent pixels reject import. Supported character runs remain
  editable. [Actual saved-file peer review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/psd-review/FOREIGN-STYLE-PAIR-REVIEW.md>)
  found no blocker: visible and hidden underlined layers remained raster-only,
  the plain control stayed editable, and all three layer pixel hashes, bounds and
  visibility states matched. Missing-preview rejection was observed. This used
  the product renderer with native Node Canvas and actual PSD save/reopen, not
  browser layout, full-composite fidelity or Photoshop redraw. Semantics discarded
  by the upstream decoder remain unobservable.
- `a14390d44`: existing helper descriptions and matting guidance distinguish
  photometric mismatch, registration and semantic anchors. Bounded NumPy caller
  code can use inspected clean samples; no illumination-fit helper, runtime image,
  helper revision or authority is added. Planner-selection improvement is unmeasured.
- `575f773c9`: diagnostic crop containment permits six-decimal rounding with at
  most 500 normalized-grid units for starts and 1,000 for summed endpoints, capped
  at 0.01 native pixel, with strictly positive overlap. Paired-view identity,
  digests and edit permission remain unchanged. The strict 1e-9 spill fixture has
  an unrun expectation mismatch; no test failure or fresh successful review is claimed.

The Office V3 call returned raw `accept`, but canonical validation rejected tiny
rounded diagnostic boxes as `invalid-proposal` at frozen `fc37d4c63`. The retained
[diagnosis](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/api-owner/office-final-critic-preparation/background-v3/canonical-rejection-diagnosis.json>)
records 0.0004/0.000757-native-pixel endpoint deviations. The new source tolerance
does not replay that response, mint acceptance, release its retained hold or retry
its denied task. The two independent native head-repair accepts remain separate;
whole-image defects and canonical final acceptance remain unresolved.

A new [local box repair](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/box-boundary-light-repair/RESULT.md>)
used one qualified native composition in 1.257 seconds and zero provider calls.
Independent blind review passed this new research candidate: the inset seam was
removed while lettering stayed absent and paper texture remained coherent. The
separate byte audit found zero outside-support or alpha mismatches. The original
lifecycle candidate remains `revise`; selecting retained pixels as a fresh research
reference does not revive its expired private capability. This supports one bounded
local repair, not automatic helper exposure, ordinary UI, Keep or general quality.

No code tests, typecheck, lint, build or browser suite ran. At this small-fix
snapshot, six ordinary-integration lanes were ongoing. The
completed source integration below supersedes that pending status; execution
qualification remains separate.


## Ordinary private-intermediate integration

The [ordinary integration manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-ordinary/manifest.json>)
records 12 architecture and implementation commits from `eec1545e3`, frozen at
`0d1a97320accf03ae31374e59ad53e182921d2a3`. The [combined source review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-review/frozen-0d1a97320.md>)
cleared this exact head, including mandatory accounting, original-asset and
controller/guidance followups. Ordinary reachability is implemented in source;
this is not runtime or browser qualification.
The indexed architecture defines
the intended source-only slice; the final implemented scope belongs here.

| Area | Concrete implementation |
| --- | --- |
| Wire and client | `intermediateTaskTypes`, `intermediateTaskProtocol` and `intermediateTaskClient` add three closed stages and identity-bound results, separate initial admission, private summaries and held/dispatched accounting. Parsed records never mint worker authority. |
| Independent use review | `intermediateOrdinaryReviewAdapter` uses the configured expert recipient, immutable source/artifact/use evidence and fresh challenge. Actual model receipts stay distinct from usability results; rejected responses with unresolved tool charges retain the full hold. |
| Worker host | `intermediateArtifactTaskHost` and `service` bind initial TaskGrant consent, source and final support; retain a one-lifecycle tombstone; share existing budgets/scheduler; drain on cancellation and quarantine uncertain cleanup. The short admission lease ends before executor acquisition. Held use/final review capacity converts once at dispatch. |
| Controller and planner | `generalImageIntermediate`, `generalImageTaskController` and `intermediateTaskModelContract` retain stage/program identity, offer only legal next actions and dispatch the closed client routes. Original-source assets are used throughout this mode; method/reference/CURRENT continuations are refused. Final composition undergoes browser protection checks and expert generative review; Keep requires the exact current intent’s expert receipt. |
| Intake and activity | `GeneralImageIntermediateSetup` and `GeneralImageIntermediateActivity` disclose initial-only default-off auxiliary computation across the source extent, distinct immutable final permission, exact reviewer/ceiling and factual stage/hold state. Intermediate previews have no Keep/export action. |

At the `0d1a97320` freeze, the effective source cap remains 932,067 pixels. This first ordinary slice excludes
CURRENT, external references, methods and collection continuations. Generation,
use review and composition are each single-use; a usable intermediate is not final
acceptance. Final output keeps image-derived lineage and requires ordinary expert
generative review. No WorkingInputProof is minted. No runtime image, helper revision,
provider recipient fallback or budget enlargement is introduced. Async initialization
and stage results recheck task/revision currentness; Stop retires state and invokes
worker cancellation. The original-asset `/v1/experiment` guard closes a possible
generative-ancestry downgrade. Existing boundary-review metadata, fixed inspection
notice and material-preservation guidance survive the combined integration.

Verification is source-only. The research box sequence and subsequent local repair
remain separate evidence and do not demonstrate this ordinary intake/controller/
service/browser path. No tests, typecheck, lint, build, browser flow or paid calls
were performed for this integration. Ordinary quality, cancellation/drain execution
and emitted bundle cost remain unmeasured.


## Image-derived correction, logical resources and zero-tool receipts

The [continuation integration manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-continuation/manifest.json>)
records 14 commits from `333db9380` at executable
`74c58782576d351de3cf81e24f9657ed72187e87`. The [combined source review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-review/frozen-74c587825.md>)
cleared this exact head, including fallback retirement ownership and the trusted CLI.
The continuation design was indexed
separately; the implementation below extends the initial source-only restrictions
without relabeling a generated image as source-only Python output.

| Area | Implemented source behavior |
| --- | --- |
| Origin contracts | `compositeOutputTypes` and `compositeOutputProtocol` negotiate the distinct image-derived-composition kind and immutable root identity through existing client/proof contracts. Parsed origin fields never grant adoption authority. |
| Final adoption | `compositeOutputOrigin`, task host and working-input registry adopt only the actual in-memory final through a one-use Node-issued token, with exact task/source/support/pixel/PNG and generation/use-review bindings. Failed optional adoption leaves a reviewable final without continuation. |
| Local correction | Controller, working-input and generative-review paths activate only a genuine revise receipt over the registered final. ORIGINAL is the parent and exact final is REPAIR; each Python descendant retains the immutable image-derived root and needs fresh expert/generative review, including exact current-intent Keep admission. No method, reference, image-service continuation or native/CURRENT successor is added. |
| Resource ownership | `intermediateResourceBudget` separates retained registry, active/queued stage scratch and outer-final reservations. Admission precedes host decoding; queued HTTP/body/parser allocations still precede these pools. Cleanup uncertainty retains charges and quarantines; successful private cleanup does not release independently retained final ownership. |
| Tool-use receipts | `openAIResponseToolUsage` is shared by use-review validation and accounting. It admits absent tool usage or the exact recognized all-zero image-generation/web-search counter structure; unknown fields, malformed descriptors, negative zero and nonzero values refuse no-tool status. Other response, usage and receipt checks remain binding. |

A zero-image-call local correction still reserves an experiment and a separate
expert-review call/ceiling before dispatch. Only the matching result’s review
consumes that hold. Unsent holds may release after confirmed failure/cancellation;
dispatched or uncertain charges retain their existing accounting. No auxiliary
regeneration or expired artifact import is granted.

Resource defaults are 64 MiB registry capacity per lifecycle, 256 MiB aggregate
registry, 256 MiB stage scratch, 64 MiB retained final and eight queued stages.
The source cap stays 932,067 pixels. Trusted service construction may explicitly
set `intermediateStageBytes: 512 * 1024 * 1024`; omitted/undefined retains 256 MiB,
and invalid supplied values fail closed. The allowed scratch maximum is 1 GiB.
The launcher exposes `--intermediate-stage-bytes` as a positive safe integer in
bytes, at most 1,073,741,824. For an explicitly configured 512 MiB campaign, append
`--intermediate-stage-bytes 536870912` to the existing
`npm run automation:image-worker --` invocation with its normal Docker, qualification
and provider arguments. Omission keeps 256 MiB. No HTTP/model setting or automatic
RAM heuristic is added.
Two maximum-sized image stages charge about 369.78 MiB and fit the optional 512 MiB
pool by arithmetic. These are logical owned-buffer limits, not measured RSS,
complete ingress/codec/transport accounting, throughput or concurrency proof.
The initial combined review found direct research fallback reservations remained
charged after executor retirement. The mandatory correction distinguishes executor-
owned fallback tickets from host-owned reservations: executor retirement releases
the former after drain, while the host retains release ownership through scratch
cleanup. This is source-cleared; no new runtime reclamation claim follows.

### Actual ordinary box execution, separately bound

The first ordinary run stopped before composition after four Sol calls, one Gemini
call and one SAM inference: raw use review was usable, but the exact all-zero
provider tool-usage object failed the original absent-field-only gate. Its rejection
and retained holds are not relabeled by the source fix.

The fresh [ordinary-v2 owner receipt](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runs/ordinary-intermediate-box-v2/owner-receipt.json>)
is frozen to `e2da4428626fabc0f2767ee00d1a7c0b22fbdbf4`, not this combined
continuation/resource head. Its explicit planned sequence used seven Sol calls
(including one use review), one Gemini generation, one SAM inference, one local
composition and one inspection. The controller reached `ready` with an accepted
final candidate. Cleanup completed and native/financial leases released. The
[candidate audit](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runs/ordinary-intermediate-box-v2/run/candidate-audits.json>)
records zero outside-permission and alpha mismatches. The first independent
[blind native review](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/astra-asset-lineage/ordinary-box-v2-review/blind-native-verdict.json>)
passed this exact research candidate; a second review remains pending at this
snapshot. There was no Keep or publication.

This is actual ordinary controller/service execution for the deliberately prescribed
sequence, not natural planner tool choice, browser UI/Keep verification or evidence
for the newer revise-to-local-correction and resource/concurrency paths. No code
tests, typecheck, lint, build or browser suite ran. The eight-folder Salsbury redo
and full delivery remain unfinished; individual accepted research candidates do
not establish completion of that edition.


## Selected-reference full-frame research factory

Source-cleared executable `d9cb96d1adb186fde86578b008c0d039340a5936` integrates
context `13a5d8d16` and adapter `14bbd065b` from published `282334c2d`; the
[selected-reference manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-selected-reference/manifest.json>)
records the exact mapping. `geminiSelectedReferenceContext` privately registers
one immutable, explicitly shared reference, bounded to 2,048-pixel edges and two
million pixels, with exact task/epoch/target dimensions/source/mask binding.
The explicit selected-reference full-frame factory appends that advisory image
after target and optional guide, uses distinct 1K/2K execution revisions and refuses
selected-reference bodies above 48 MiB before generation dispatch. Ordinary
serialization, public request grammar, launcher/default transport, final native
restoration and charge handling stay unchanged. Reference pixels grant no target,
permission, geometric alignment or source-restoration authority. Trusted host
sharing/currentness and exact paid admission remain required. This source-only
change has no runtime or visual qualification; the fresh lamp comparison is queued,
not executed at this snapshot. Diagnostic maps and delivery decoupling are separate
pending implementation batches. No tests, builds or provider calls ran here.

Separately, [five Office final native reviews](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/office-review/five-office-final-blind-native-review.json>)
cleared the exact 6,596-pixel head repairs for styles 03/05/06/07/08. That does not
accept inherited lamp, foreground-outline, monitor or whole-edition defects.
The [G79 lamp verdict](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/office-lamp-gemini-edge-packet/matting-actual-review/blind-verdict.json>)
rejects its native candidate for bright fringe, hard lip and altered supports;
raw-carrier inventions are recorded separately from native incorporation. It is
not an accepted delivery candidate. A new eight-folder edition is being prepared
in Downloads; staging and these bounded head passes are not complete delivery.


## Computed diagnostic findings and retained delivery

Thirteen commits from `ff516bed5` are integrated at executable
`d8ae89dcd30e5b4bc7110fd7972f2b9324852ccd`; combined source review cleared this
exact head. The
[diagnostic/delivery manifest](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/parallel-wave/integration-diagnostic-collection/manifest.json>)
records the ten diagnostic and three collection commits, including mandatory
retirement-scope and writer-failure corrections.

The [diagnostic design](diagnostic-raster-observation-design.md) is implemented by
`diagnosticRasterTypes/Protocol`, the client, Node `diagnosticRaster`, planner
`diagnosticRasterModelContract`, controller `generalImageDiagnosticRaster` and
read-only `GeneralImageDiagnosticObservation` UI. A dedicated route constructs an
ORIGINAL-only sandbox request and intercepts the legacy pixel carrier before
candidate admission. It retains at most two opaque crops, each at most 512 × 512,
with exact source/permission/task/epoch and raster identities. Computation uses
an existing experiment slot; paired original/map sharing and inspections consume
existing image/model/inspection limits. Maps, labels and numeric estimates remain
untrusted findings, never candidates, edit inputs, masks, critic evidence or method
proof. No bootstrap/image rebuild or helper exposure is added.

Scoped design clarification: immutable original-only intermediate admission may
coexist with diagnostics; it does not permit private B, CURRENT, REPAIR, reference,
method or collection inputs. Existing retained map evidence remains inspectable
when generation slots are full. Retirement tombstones before abort/drain and
fences late raster/model results; explicit diagnostic retirement affects only its
own operations, preserving unrelated intermediate/output/review-hold lifetimes.
The UI displays exact source/map pairs and plain tool text without Keep/export,
contrast reinterpretation or missing-source substitution. Browser behavior is
source-reviewed only.

`generalImageCollectionDeliveryQueue` decouples ready non-canary delivery after
conclusive settlement, exact worker retirement and source cleanup. Two pending
member IDs are bounded; bytes stay in the existing quota-bound retained store and
the serial writer resolves fresh row/result identity. Source pauses stop new
compute without revoking valid ready writes; delivery failures block later writes,
and Stop/batch exit drain the queue. Provider concurrency, budgets and output-byte
semantics are unchanged. No measured production throughput improvement follows.

No diagnostic runtime, browser flow, collection filesystem execution, tests,
typecheck, lint or build qualified this batch. The separate [origin-correction run](</Users/josenunez/Projects/Photo Editor Research/20261102-recovery/runs/ordinary-origin-continuation-box-v1/owner-receipt.json>)
is frozen on `74c587825` with explicit 512 MiB startup scratch. It completed eight
Sol calls, one Gemini generation, one SAM inference and one composition. Three
inspection proposals were recorded; the third exceeded the two-inspection cap.
No final verdict, revise, local correction or acceptance followed. The retained
candidate had zero outside-permission/alpha mismatches and cleanup completed, but
blind native review is pending. This does not qualify continuation or diagnostics.
Existing accepted bounded head repairs do not complete the eight-folder edition.

The first actual diagnostic run ended unsupported after one Sol call and zero native executions because plan-required metadata reported the otherwise ready capability unavailable; source-cleared `65b0070a1754b60ff10f2a5e04a84b711fe282ce` separates capability/resource availability (`available-after-plan`) from dispatch-now eligibility while preserving the plan-first schema, and the old failed run remains unchanged pending a fresh run with new identities and exact source/runtime pins.

Source-cleared `00e0158e3411f859376ae4241250e4ce0d83257e` always sends the immutable task permission mask on image-service requests, preserving unmasked null and CURRENT/REPAIR selection while the worker keeps exact permission pins and region intersection; the natural fabric run’s five Sol calls, two SAM inferences and two inspections produced no Gemini dispatch, local edit or candidate, and the missing-task-mask explanation remains source-based inference without captured HTTP proof, so neither a quality failure nor a successful runtime fix is established pending a fresh run with new pins.

Source-cleared `4d35317f6d744c2cc9208f540e1f4604c2fd0168` adds one host-bound reconciliation of existing visual criterion text after an explicit correction, tied to exact intent epoch, base criteria and direction digests. Unaffected obligations, criterion IDs, method-proof links, original goal, assets, permissions and budgets remain fixed; initial planning and fresh current-intent review remain required. This is source review only, with no execution qualification; the separate collection-admission and journal changes are excluded from this freeze.

Source-cleared `d38d3f64eee533dd18ef3087fa078a1870564990` gates collection first execution on current delivery capacity and permits journal-first unresolved/never-dispatched settlement only for an exactly verified untouched admitted child, retaining zero charge. Collection/cohort journal directory preparation syncs the naming-parent ancestor chain and checks identities before admission. Both mandatory followups are included; this is source review only, with no shared paid-ledger refund, runtime throughput or crash-recovery proof.

Source-cleared `a26434099e2f2a6c9c01158f346b7470b16ac142` bounds quality-finding coordinate rounding to at most one quarter of a native pixel and requires positive overlap with the common cited-crop intersection; raw boxes and edit authority remain unchanged, diagnostic-v2 call nine stays invalid under its frozen parser without replay or reinterpretation, and this source-only change has no fresh runtime qualification.

### Registered-output diagnostic observations

Source-cleared `bf525295821395039bf181f26295c6bac88f9343` integrates sixteen commits across contracts, Node admission, controller, planner and read-only UI. This extends the initial ORIGINAL-only design with passive observation of an exact registered output through a private read witness; it does not admit private intermediate pixels or convert observation into CURRENT/REPAIR input authority. Original and output diagnostics share two retained-map slots and existing pixel/transport limits. Planner evidence and UI require matched original/output/map crops with exact output revision and pixel/PNG identities; stale targets and pending alternate execution are fenced. Maps remain outside candidate admission, critic evidence, method proof and Keep. Exact diagnostic retirement can acknowledge already-drained task cancellation without retaining task pixels.

This batch has source review only: no runtime, browser, tests or build qualification. The separate diagnostic-v2 run on `060d30d43` produced one map and one local edit over nine Sol calls, but its final canonical response was invalid and retirement failed. A reviewed zero-call terminal handoff later released quarantine; the candidate's blind visual pass does not grant canonical acceptance or qualify this new observation path.

### Optional ORIGINAL reference and budget guidance

Source-cleared `efd5f8f0364e48a554951e45bdbe1d3c9f17c90c` integrates ten commits, including the indexed ORIGINAL-reference design, ordinary CURRENT/REPAIR selector, intake sharing, private per-call binding and adapter. Operators may add `--image-original-reference enabled` to a worker configured with an admitted Gemini image service and cost; omission stays disabled. The negotiated revision preserves ordinary carrier geometry, binds the immutable original to the exact recipient/task/epoch/target/mask and rechecks current sharing before send and after service settlement. Reference limits remain 2048 pixels per edge, 2,000,000 pixels, 12 MiB PNG and 48 MiB outbound body; no arbitrary attachment, private intermediate, mask expansion or reference-derived restoration is admitted.

A separate correction preserves CURRENT planning alongside passive observations. The included budget-guidance change clarifies that `remainingModelCalls` includes the current request and that planning, localization/inspection decisions and independent review share that allowance; separate tool counts add no model turns. Retained actual-run evidence motivated the wording, but this batch has source review only: no savings, successful reference execution, improved quality, browser or test qualification is claimed.

Source-cleared `e5148a986574a2321bec590859cb863b6aca03e4` retains trial learning from admitted, non-retired newly created methods without requiring prior library selection; metadata exclusion lists no longer make later comma-separated objects positive relevance matches. Recovery separately presents call-limit/allowance exhaustion, missing or outdated review, revision/rejection/hard-check status and unmet method obligations. These three commits are source-reviewed only; the earlier actual method attempt remains partial and unqualified, and no browser/runtime improvement is established. Mask-coverage and cohort-tombstone changes are excluded.

### Advisory mask coverage and inspection accounting

Source-cleared `025c74d6ac46eaeefeb2279091a8e59fc43ac49a` integrates nine commits. Host measurements report native nonzero-alpha occupancy and four-connected zero-support components, privately bound to live region masks or the exact registered output/effective mask and reconstructed critic views. At most six components per kind are offered as inspection cues. Partial alpha is counted separately; permission remains a ceiling, omitted regions are not empty, and measurements establish neither semantic completeness nor severity. Planner/critic guidance preserves permission-limited unmet outcomes without mislabeling inherited protected content as introduced damage. No masks are expanded or repaired by these measurements; unknown composite coverage stays unknown, and scratch accounting is not a total-RSS guarantee.

Original-map inspection now shares one admission shape between planner and controller: one retained map alone, or with its matching original rectangle; unrelated views require a separate request. Cohort journal reservations retain unavailable task identities across restart without restoring grants. Progress counts admitted inspection requests rather than delivered views, and model requests rather than completed reviews or invoices. Historical diagnostic refusals remain unchanged. These are source-reviewed changes only; no runtime/browser, synchronous Stop-latency, savings, quality or automated-test qualification is claimed. The earlier partial method trial remains unqualified.

### Retired-task recovery and collection revision scope

Source-cleared `ba13f2369ab1f3c0c9f4d0d0c0722a59ce8a9fa1` fences same-task recovery once worker retirement begins and aligns recovery controls with fresh intake. Retired tasks cannot receive another answer, correction or Keep Going action; uncertain retirement requires pairing again. Opening New Task reviews the current photo, sharing and allowance without starting work. This is source review only, with no browser/runtime or Stop-latency qualification.

The same publication separately records policy-reviewed [collection revision scope](gia-collection-revisions.md), not its feature implementation: exact selected artifact bytes become a fresh task source; reviewed subsets require new normal aggregate admission, immutable complete editions preserve prior editions, and export needs separate verified authority. Old attempts, outcomes, charges and grants are not rewritten or transferred. Individual/subset repair, edition assembly and connected export implementation remain pending.


## Planner capacity and retained inspection evidence

Frozen source inputs `08c8ab44584ead01d752a70cf033301b926bf48d`,
`e722ecb571d5e396977259e78d2cededb097509a` and
`366d24cf198d2352c104e98721b879ce0227b696` receive independent source
clearance for the following bounded changes.

`generalImageModelCallCapacity` separates current planner-route capacity from
critic and expert-critic capacity after deducting that planner ceiling. All counts
share the existing global/financial allowance; review alternatives are not
additive and the snapshot reserves nothing. Worker status negotiation admits the
new field before pairing; incompatible workers require an update rather than
receiving an unrecognized request shape.

`GeneralImagePlannerEvidence` retains bounded inspection crops and geometry
records across unchanged task inputs, while `generalImageTaskController` checks
actual asset identity/currentness around capture and request assembly. Only
attached records have images in the present request. Native coverage and
deduplication rely on attached previews or actual retained images, not advisory
geometry records. Exact evicted, unattached views remain recapturable within
existing admission/per-turn caps. The one focused native-covered view rule applies
to actual attached coverage, not evicted views. Diagnostic crops stay transient. Intent/source/mask/region or
relevant asset changes invalidate stale evidence; critic evidence remains separate.
The ordinary inspection limit becomes 16 for new tasks, retains recorded 8-request
snapshots and defaults missing legacy snapshots to 4. This is no extra model or
financial allowance.

These are source-level changes only. No tests, build, lint, typecheck/compiler,
browser, provider execution, measured call reduction or image-quality improvement
is established. The earlier method18 run remains partial, its first trial remains
unqualified and parameter correction/repeat remains unproven; this source receipt
does not retroactively change those outcomes.


## Native composition proposal schema alignment

`82a8d1d977079ac83cbcc744ed2c84b09a135465`, integrated in source-cleared
`10abc1a262c31e4aeff7d43f3810d2f280d3cc29`, changes only model-facing
`modelContract.ts` (blob `7c14220e75976a8ecd73ceffd896ab388932ed0b`). Its
composition schema describes the existing `compositionProtocol` bounds: admitted
region handles, nonblank bounded layer names/text, opaque `#RRGGBB` text color,
source-pixel positions/font size and bounded scale/rotation. The four masked
adjustments, source cutout, text-behind-subject and layer-transform variants are
all retained. No new action, region authority, execution bypass or Keep grant is
added. Compiler/runtime/browser and image-quality qualification remain deferred.
Known status-fixture URL/readiness-flag test updates are deferred; no automated
green result is asserted for this combined source snapshot.


The recapture correction is frozen in `2b222baa79688793507a5a4d26e76abd14b069ea`,
integrated at `0423e9877da5bb0db03aa6272c51d04a75e8e349`. Its helper SHA256 is
`b8890b1077ab72a7b1678c097a7ed65537cecc2ece4bd109e70ca39360915a62`.
Source review does not establish executed recapture, call savings or quality.


## Critic reminder renewal after actual evidence progress

Source freeze `57be96346197ef259446f27ec532740aa87f53be` changes only
`GeneralImageCriticEvidence.retain`: after validation and retained-crop limits
succeed, actual growth in unique retained crops resets the duplicate reminder
state. Invalid/duplicate/no-progress capture preserves prior state; focus, schema,
financial/global/inspection guards are unchanged. The helper SHA256 is
`815bf62e9d544382674f5b9169525e42429bea96a1ba35bbbf0e4348cf5485d4`.

This is source clearance only; no executable verification, measured review
improvement or image acceptance follows. Construction CURRENT-repair v3 remains
partial/unreviewed with no canonical reviews or accepted result. Its separate
bounded paving visual assessment does not qualify inherited whole-image defects
or retroactively create a worker verdict.


## Four concurrent remote image requests source followup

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


## Localized quality finding grammar

Source-cleared production `fbaedacb1ef98731b604762a44417d57feae4341` and
existing-fixture maintenance `91e824e36f8e3d0e56fcda5eafa9de30704446d9`, based
on published `8f454b5bb`, encode existing validator relationships in the provider
JSON schema. The exact `modelContract.ts` blob is
`2976ea3d2496bf5586e4873ce022a62d23d3354a`. A nonissue has severity none
and intervention none; intentional-or-valid origin requires nonissue; any sheet
citation remains uncertain with request-evidence. Guidance retains visible
inherited/out-of-scope observations without labeling a nonissue minor.

No response normalization, finding removal, validator relaxation or acceptance
grant occurs. Dynamic matched-view pairing, view-set digest and box coverage
checks remain decisive. There are no new tools, calls, inspections or authority.
The existing localized-pairs fixture now accounts for the schema's branch enum
union/empty-items shape and includes focused examples, but was not run.

The triggering raw nonissue/minor opinions remain invalid, with historical
canonical coverage 0/3 unchanged. Independent selectors on the earlier source
are separate evidence. No tests, imports, compiler, lint, build, API or browser
execution ran for this slice; provider schema acceptance, live QA and visual
quality improvement remain unqualified.


## Bounded OpenAI preflight transport

Independent source review clears `914fa72a7258a31b927add77a7463ee4ab1a5060`
and `2bfb7be2a304aca9bde2f09409cfc9a744349842`. The final
`providerPreflight.ts` Git blob is `7eef51575bfbe7c57c48cf8d2cd95dee2dfa76ee`.
Only fixed OpenAI catalog GET and input-token-count POST operations may retry
recognized transient failures, at most three attempts including the first. Each
operation's attempts and backoff share one 60-second budget, clipped by applicable
absolute caller deadline and abort. A valid server Retry-After minimum is honored
in full; insufficient remaining time fails before retry rather than shortening
the server delay. Reads stay bounded and redirects are refused.

Planner, cohort-selection, collection-repair and intermediate-use-review count
paths use the helper, while cached routing and waiter behavior retain their
contracts. Optional sanitized attempt observations add no execution authority.
Paid model/image generation remains single-dispatch, with existing accounting,
allowances and uncertainty rules. Gemini is unchanged. Product integration does
not silently change older research wrappers or prove their execution.

The existing provider-routing fixture was source-maintained for a first-503
retry-success lookup without changing cache expectations, but was not run. No
tests, product imports, compiler, lint, build, browser or API calls ran for this
source/docs receipt. Runtime/provider reliability remains unqualified; the
separate same-task variant implementation is not certified by this change.

## Current worker capacity test alignment

At `c1a01978f0425206bcff18258cedf8d41da55516`, ordinary HTTP operations have
32 pending slots, the image pool has four active slots, and each resource pool
retains its eight-waiter bound. These current limits supersede the historical
pending-cap value in the earlier four-image source followup above. The earlier
receipts remain evidence for their recorded source revisions.

The test-only followup exercises cancellation and shutdown with four occupied
image slots and a fifth queued request. It also exercises the ordinary pending
cap with 32 controlled operations, the explicit 429 response for the next
request, the separate cancellation control, and a replacement after a slot is
released. The controller, worker and provider implementations retain their
current behavior. Qualification of this test-only followup is recorded with its
commit and focused test output.
