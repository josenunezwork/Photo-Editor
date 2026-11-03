# GIA ordinary private-intermediate integration design

READ FIRST: `AGENTS.md`, `PLAN.md`, ADRs 0092/0093/0096 and
`gia-private-intermediate-artifacts.md`. This is architecture only, prepared in
`astra-intermediate-integration-design` from published `35b7cbf19`. Prerequisites
are the cleared contract, registry, executor and independent-review implementation
from the recovery integration checkout, including fresh response-challenge binding.
No ordinary code or shared index is changed by this design.

## Decision and current evidence

Implement the ordinary source-only vertical slice using three finite planner
actions and a private task satellite. Do not route intermediate generation through
ordinary `imageEdit`, which creates candidates, or imitate a normal critic response
for use review. The actual box workflow generated and used a usable intermediate,
then received **revise** at final review. That proves a real stage sequence, not
final visual acceptance or an ordinary browser flow.

First exposure is optional at initial Start, source-only, one artifact/generation,
one use review and one composition (the substrate permits two; this first ordinary
admission deliberately grants one). Current/reference/method/collection
continuation stays excluded. Final output can receive ordinary review and explicit
Keep, but **does not receive a WorkingInputProof in this slice**. Supporting that
continuation is a separate origin-provenance extension, not necessary to finish a
correct source-only ordinary task.

## Exact extension seams and decisions

### 1. Bind consent to the real ordinary TaskGrant

`service.ts` creates `TaskGrant` on the first admitted `/v1/turn` (~760), using
immutable goal/assets, sharing, model policy, image service and ceilings. Source
bytes are pinned later by `taskRegions` (~118). Extend this existing creation
point with an optional, broker-only `intermediateAdmission` record from initial
Start: version, source digest, exact auxiliary-envelope digest and final-support
digest. Store its exact identity in TaskGrant and require equality on all later
turns; absence cannot become presence mid-task. Strip it before model projection.
Use a separate member, not additional authority hidden in `shareEvidence`.

Minimal intake choice: optional auxiliary work across the selected source extent,
while the captured selection/final mask still bounds editor changes. This is an
explicit disclosure, not a default grant or a request to paint the whole source.
Host computes a canonical all-allowed auxiliary mask and canonical final mask
(full source extent when the task has no selection) before Start. Both masks are
source-sized; the model cannot choose or transmit their pixels. Source changes or
new selection require fresh Start. No cross-document assets or new recipient.

Add only `/v1/intermediate/generate`, `/review`, `/compose` routes. Generate carries
the existing original source/mask bytes from checked capture, **one existing
ORIGINAL raw-region handle** for synthesis, prompt and goal requirement IDs.
Existing `region.derive` already combines masks; a new expression language is
unnecessary. The worker verifies declared source/final digests against TaskGrant,
resolves raw region via `getRawMask`, intersects the auxiliary envelope and issues
`IntermediateHostAdmission` itself. It closes over exact TaskGrant and original region-registry object identity,
source, epoch and fixed recipient. It never accepts a client-serialized
`GeneralImageIntermediateGrant` as authority. `getEffectiveMask` stays unchanged.
One attempted lifecycle per TaskGrant is retained as a tombstone; retiring on
intent change cannot reset generation limits.

The fixed final support is the original task mask in this first ordinary slice.
Choosing a different final subregion is a later contract extension. This keeps
capture, use-review, code mask and Keep on one exact support identity.

### 2. Reuse execution without nested scheduler acquisition

`service.ts` currently acquires `scheduler.acquireTask` before ordinary route
handling (~618); `IntermediateArtifactExecution.stage` acquires it again. New
routes must branch **before** that existing acquisition and let the executor own
its task/resource leases. They still use operation tracking, live-grant lookup,
request deadline, request-disconnect listener, source/intent/policy checks and
normal HTTP settlement. No noop lock adapter or nested same-task lease.

Inject a TaskGrant satellite owning registry/executor and a lifetime abort
controller. Link per-request abort/disconnect/90-second timeout to retirement of
that lifecycle; registry.signal alone currently misses HTTP request cancellation.
`retireGrant`, `advanceIntent`, cancel, expiry sweep and service close must retire
it. Await owned runner cleanup on cancellation; uncertainty enters existing
service quarantine. Stage success releases its permit before the next planner
turn, with no long HTTP pause or deadline extension.

The actual registry reserves nine simultaneous raster equivalents: source size
must satisfy `width * height * 9 <= GENERAL_IMAGE_LIMITS.maxTotalPixels`, currently
932,067 pixels maximum. Capability must expose this effective limit and controller
must reject larger sources before dispatch; do not silently use the nominal
4,194,304 single-raster bound or enlarge memory budgets.

### 3. Adapt real task accounting and actual independent review

Executor `IntermediateTaskAllowances.reserve` must bind existing grant counters
and browser assignment balances. It is not a new dollar allowance. Generation
spends one existing image slot/ceiling; consumption spends one experiment slot;
use review spends existing model count/cost. Preserve reported-vs-upper-bound
settlement and notSent-vs-uncertain behavior. `releaseUnsent` may release only an
allocation whose callback never ran; it cannot refund the consumed lifecycle.

Before generation, reserve capacity for the first use review and final expert
review, plus the image call. Current executor only holds the use-review allocation;
add a bounded final-review hold in the ordinary accounting adapter. Both host and
worker track held model money/call slots separately from completed receipts.
Subsequent planner affordability subtracts those holds. Use/final dispatch
atomically converts its exact hold into the existing dispatched reservation,
without charging twice; release only provably uninvoked holds at retirement.
No second use review is admitted in this ordinary slice. Do not synthesize a
`GeneralImageModelReceipt` for an unexecuted held request.

The cleared `intermediateArtifactReviewContract.ts` supports exact Sol/OpenAI
research transport and returns research-evidence receipts. Add a purpose-specific
optional `reviewIntermediate` backend port and forward it through `mixedBackend`.
Reuse its actual image construction, binding challenge and semantic validation,
but explicitly adapt the configured, disclosed expert identity and ordinary
transport receipt. Initially expose capability only when that exact adapter and
recipient are available; other provider combinations remain unavailable, never
silently reroute. Keep use-review output distinct from ordinary critique. Final
review uses the existing `criticCandidate(..., generative=true)` path with all
original requirements, not the research final-quality receipt.

### 4. Three planner actions and safe public state

Add a small imported `GeneralImageIntermediateProposal` sub-union and dedicated
schema/parser satellite. Only these actions join `GeneralImageProposal`:

- `intermediate-generate`: source ID, synthesis region ID, prompt, explanation,
  current visual requirement IDs. No raw masks or artifact selector.
- `intermediate-review`: retained artifact ID, intended use, bounded requirements
  and bounded composition program. Host hashes and retains the exact program
  before independent use review; it is not sent to that critic.
- `intermediate-compose`: retained artifact ID and host-issued use ID only.
  Host resolves the exact program and live usable consumption token. The model
  cannot supply a review verdict, receipt, useDigest or replacement code here.

Keep registry's public identity records distinct from a model-visible summary:
`artifactId`, state, dimensions, source ID, generation remaining, review remaining,
usable-for-use ID or null, and bounded real feedback. No private tokens, raw pixel
payloads, immutable grant object or candidate IDs. Generate response carries an
explicitly noncandidate bounded preview. Worker reconstructs planner summaries
from its own live registry, rather than trusting browser copies. Critic sees only
matched source/artifact/support views under existing visual sharing. An unusable or uncertain use review ends this lifecycle; the planner can choose
other already admitted tools or finish. It cannot change the reviewed program or
restart generation under this grant.

`modelContract` advertises only the next legal actions from this state, with no
intermediate options when capability, initial grant, image/model capacity or source
eligibility is missing. No new method authoring, saved recipe or giant generic
pipeline grammar. An unavailable stage can yield factual partial/unsupported.

### 5. Controller and UI publication boundary

Add `generalImageIntermediate.ts` satellite for stage state, local exact-program
retention, bounded summaries, accounting holds and worker dispatch. Give it narrow
ports for source/task identity, currentness, allocation, activity and final return.
Controller integration points are Start capture, `plannerRequest`, proposal dispatch,
`stop`/`dispose`/intent transition and final candidate admission. Do not extract the
whole controller or let the satellite mutate editor state.

A final response has typed `intermediate-final` pixels, lineage and required-final-
review flag. Browser independently checks source dimensions, exact final support
and original alpha, then uses existing addCandidate/repeat/no-change handling.
Carry a private explicit `requiresGenerativeReview` marker into final critique;
never label the whole operation `experiment` and accidentally choose routine
review. Successful registry consumption terminates its private signal and clears its
resources. Final review and Keep use the independently retained outer task/source
lifetime, never that now-aborted private signal; final-review holds likewise belong
to the outer task. Await the executor owner's retire/drain follow-up on terminal
cleanup so retirement observes every active stage. No `workingInputs.retain`, `registerOutput(kind:'python')` or invented
image-service proof. Result remains a raster candidate with actual lineage; native
Keep/Undo behavior is unchanged. Use-review verdict never marks task requirements
met, and intermediate imagery cannot be selected or kept.

Setup copy explains optional private auxiliary computation and distinct final
permission. Activity distinguishes generating, checking intermediate usability,
composing, checking final result and cleanup. Show image/model reservations,
uncertain spend and actual outcomes. A usable intermediate is not a finished edit;
a final revise remains revise. Use existing lazy panels/copy modules and Stop,
with no automatic Save/export/Keep and no undisclosed artifacts persisted to Library.

## Ownership and dependency order

| Lane | Sole ownership | Depends on |
|---|---|---|
| A — Wire contracts/client | New `intermediateTaskTypes.ts`, `intermediateTaskProtocol.ts`, `intermediateTaskClient.ts`; bounded imports/members in `types.ts`, `protocol.ts`, `client.ts`, `featureCapabilities.ts` | Cleared private lifecycle contracts |
| B — Review backend | `intermediateArtifactReviewContract.ts`, new ordinary review adapter; provider/backend interfaces and `provider.ts`, `mixedBackend.ts` forwarding | A's review request/receipt shape; exact disclosed policy |
| C — Worker integration | New `intermediateArtifactTaskHost.ts`; sole `service.ts` writer; minimal executor lifetime/accounting adapter changes | A+B; registry/executor unchanged unless precise integration seam requires it |
| D — Controller/planner | New `generalImageIntermediate.ts`, planner schema/guidance satellite; sole controller and `modelContract.ts` writes | A+C exact stage responses and accounting holds |
| E — Intake/activity | `GeneralImageTaskPanel.tsx`, setup/activity satellites and copy; host intake bindings | A+D view/input shape |
| F — Independent source review | Read-only integrated contracts, routes, budget/cancel paths, summary authority and final review | Frozen A–E |

A publishes interfaces first. B and C can prepare against those interfaces; C
cannot advertise ready until B exists. D and E can work in separate files after
A/C interface freeze. One owner per shared file; controller/modelContract owner
must reconcile any concurrent skill-learning changes before edits. Avoid global
indexes here; docs owner receives the spec row and precise readiness statement.

## Acceptance and evidence limits

Current owner prohibition remains: no tests, typecheck, lint, builds, browser suites
or paid calls for this architecture task. Required later source review checks:
no double task/resource locks, initial-only grant identity, task/epoch/policy
revocation, immutable raw-vs-effective support, finite tombstones, consistent
held/dispatched accounting, truthful receipts, one-use review and consume, source
size cap, no intermediate candidate path, mandatory final expert review and exact
Keep protection. Actual ordinary browser flow and independent final visual results
remain separate evidence; the earlier box result cannot substitute for them.

Source coordination: registry owner's `ORDINARY-HOST-ADAPTER-NOTE.md` confirms
the opaque admission and source/region identity seams. Executor owner retains its
API while adding retire/drain; require that follow-up before worker integration.
Ordinary-driver confirms no active controller ownership; root reports modelContract
coordination belongs to the skill-learning lane.
