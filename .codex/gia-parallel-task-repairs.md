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
