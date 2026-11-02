# Canonically Reviewed REVISE Output as Bounded REPAIR Image Input

## READ FIRST and status

Read AGENTS.md, PLAN.md, docs/agents/automation-contracts.md,
docs/agents/spec-authoring.md, ADR 0093 and gia-current-candidate-image-input.md.
This new contract is based on integration `8bc50ba97` in the fresh isolated
`codex/gia-reviewed-repair-docs-20261102` worktree. It must commit before product
implementation. Implementation, local qualification and live proof are pending.
Root owns indexing/integration; this lane changes only this spec and ADR 0093.

The owner authorizes broader engine improvement under cumulative $150 OpenAI /
$120 Gemini ceilings including previous spending and unknown holds. This contract
neither executes nor creates a new budget. Existing task/call/deadline limits hold.

## Gap and authority distinction

The accepted CURRENT branch requires actual canonical acceptance and host incumbent
selection. It deliberately cannot use a candidate that received a revise verdict.
A visible worker-produced candidate may nevertheless be useful for a bounded
repair, retaining its exact editing footprint while addressing actual critic issues.
Do not weaken CURRENT acceptance to achieve that continuation.

Add a separately discriminated REPAIR image input for one-off ordinary task output
with hard checks passed and the latest actual canonical CriticV2 disposition
REVISE. It is not acceptance, incumbent promotion, method qualification, native
base authority or permission to use arbitrary uploaded pixels. ORIGINAL and
accepted CURRENT keep their existing meanings; never infer one branch from another.

## Frozen interface map

New `repairInputTypes.ts`, `repairInputProtocol.ts` and `repairInputClient.ts` own
closed types/parsers/transport. Freeze
`GENERAL_IMAGE_REPAIR_INPUT_SCHEMA = 'general-image-repair-input-v1'`,
`GENERAL_IMAGE_REPAIR_ASSET_ID = 'REPAIR'` and purpose `reviewed-repair`.

- `GeneralImageRepairReviewReceipt`: version, purpose, verdict `revise`, taskId,
  intentEpoch, outputId, reviseReviewId, reviewSequence, scopeDigest,
  candidatePixelDigest, candidatePngDigest, effectiveMaskSha256 (string or null),
  reviewInputDigest, routingPolicyId, route (`critic` or `expert-critic`), model,
  summary, issues, metRequirementIds and unmetRequirementIds.
- `GeneralImageRepairActivationRequest` extends the existing working scope with
  version `GENERAL_IMAGE_PROTOCOL`, purpose, outputId, reviseReviewId,
  reviewSequence, selectionRevision, scopeDigest, serviceContextDigest (string)
  and effectiveMaskSha256. `GeneralImageRepairActivation` adds activationId,
  candidatePixelDigest, candidatePngDigest and expiresAt. Use
  `POST /v1/repair-input/activate` and `worker.activateRepairInput`.
- `GeneralImageRepairServiceInput`: purpose, activationId, selectionRevision,
  scopeDigest, pixels and REQUIRED footprint. Footprint is exactly
  `{kind:'task-permission'}` or `{kind:'retained-mask',pixels}`. Task-permission
  requires ACTUAL registered effectiveMaskSha256 equal to original
  protectionMaskSha256, including explicit null/null. Otherwise verify the exact
  retained parent mask, canonical intersection/subset and existing input caps.
- `GeneralImageServiceRequest.repairInput` excludes workingInput. It retains
  original source/mask authority; the existing image-edit endpoint and result
  `workingOutput` remain unchanged. Forbid targetRegionId, method, reference,
  cohort and collection forms in this branch.
- `WorkerStatus.repairInput = {version,ready}` is explicit capability.
  Planner `ModelRequest.repairInput` is only version, sourceAssetId `REPAIR`,
  verdict `revise`, summary and issues. Critic-only
  `ModelRequest.repairReviewVersion` is the exact repair schema and requires
  workingReview plus shareEvidence; it negotiates local provenance only and is
  omitted from provider metadata. `ModelTurnResult.workingRepairReview` carries
  the receipt only when requested. Reject simultaneous accepted/repair receipts.
  Summary/issues/coverage match the ACTUAL proposal exactly, without normalization.

Node `settleReviewOutcome(token,actualTurn,signal)` returns
`{workingAcceptedReview: Accepted|null, workingRepairReview: Repair|null}`.
Preserve `settleReview` as a compatibility wrapper, consume its token once and
make service call ONLY Outcome. Review prepare/pending, abandonment and later
disposition invalidate REPAIR and unused repair activations; accepted records stay
untouched. The monotonic review sequence records provenance, never an extra review
allowance. Existing actual model counters remain authoritative.

`consumeRepair(request,signal)` returns pixels, effectiveMask and a private
`WorkingInputExecutionToken`, or null. Register the child from that actual token
with repair purpose/revise lineage and acceptedReviewId null. Retain no RGBA history.
Keep `reviewSequence` a separate positive safe-integer provenance scalar. Preserve
the existing successful-canonical `#reviewCount` timing and 24-call bound; issuing
or invalidating sequence metadata cannot charge a fabricated call or reset counters.

Host `beginRepairReview` invalidates pending repair eligibility before observation;
extended `observeReview` accepts only the final actual canonical REVISE receipt.
`selectRepair` maintains its independent revision, `repairAvailable` checks live
eligibility and `activateRepair` resolves the exact selected preview/context. A
separate controller repairCandidateId and REPAIR inspection/preview alias are
retained independently of incumbent selection. Never revive a discarded/stale
preview. The activated selection holds its exact footprint resource, output/review
and currentness witness; the child inherits that same held footprint.

Host repair selection has an independent monotonic revision; never put revise IDs
in accepted HostSelection. Repair activation clears unused CURRENT image activations
and native attestations; CURRENT/native selection clears unused repair activations.
Accepted records and the incumbent remain unchanged. Consumed tokens retain the
exact parent chosen at dispatch despite subsequent selection changes.

## Eligibility and canonical review

Only a private live Node registration of actual worker-produced Python/image output
can qualify. It binds exact source/candidate pixels and canonical image identity,
native dimensions, original source/protection, actual effective footprint and
service/task/epoch/scope. No native composition, browser raster, serialized history,
PNG path, model-supplied candidate ID or asserted verdict can issue eligibility.

Node reconstructs canonical source/candidate review previews and admitted crops
from the registered output under existing visual sharing and wire limits. A valid
output token with substituted preview evidence refuses. Actual CriticV2 validation
and bound provider receipt must produce REVISE for that exact canonical review;
text describing a defect, rejection, uncertain/unsupported review, parse failure,
provider error, request cancellation and prior acceptance do not substitute for it.
Record bounded actual review issues/requirements and review identity, separately
from accepted-review records. Critics remain independent; prior review metadata
must not be smuggled into the independent final result review as proof.

Track latest disposition for EACH output under its exact live scope, not a single
latest-output pointer across candidates. Preparing a new review, pending/abandoned review and a newer disposition invalidate
older REPAIR review/activation for that output. A newer candidate's review does not
turn the selected output into another candidate. Stop, expiry, source/permission/
intent/scope/recipient/service changes and retirement revoke eligibility. A later
ACCEPT may qualify under CURRENT's own policy but cannot remain REPAIR-eligible.
No stale REVISE can survive a newer REJECT, uncertain disposition or superseding
review. Transport/accounting uncertainty fences admission rather than shopping for
another favorable review or restoring an older disposition.

## Host selection and one-use dispatch

The model chooses the closed REPAIR meaning only; the host resolves the actual
currently selected repair preview and its Node-issued revision record. No arbitrary
candidate selector/handle, pixel source, URL, file path or raw mask enters model
arguments. Selection is not incumbent promotion: keep the existing accepted best
result and strict coverage/progress policy intact. A repaired preview is not met
requirements, acceptance or Keep authority.

Activate one exact host-selected output/review/disposition revision with monotonically
increasing selection generation and a fresh random one-use activation. Bind task,
epoch, canonical scope, source/protection, exact candidate/footprint identity and
pinned image-service context. Node verifies live private eligibility/latest
REVISE disposition; host verifies actual selected preview, no pending direction,
source currentness and cancellation before and after every await. A stale activation
cannot dispatch after selection or review changes. Recheck inside final admission.

Consume activation once after local validity checks and before image reservation/
dispatch. Retain a private consumed-input token binding the ACTUAL REPAIR parent,
review/disposition and exact input/footprint/service lineage. Output registration
requires that same token, never whatever preview or incumbent is selected when a
response settles. Pin active/in-flight metadata; dispose tokens on failure/finally.
No journal/reload copy restores live capability. Bounded metadata retains no full
candidate RGBA or per-candidate mask copy beyond existing checked live resources.

## Exact inherited footprint and preservation

REPAIR inherits the exact parent effective edit footprint from actual output
registration, intersected with immutable original permission. A footprint explicitly
recorded as original-permission uses that original permission; missing metadata
cannot infer it. Bind/verify the retained exact mask resource and digest. The retained mask must ALREADY equal its intersection with original permission.
If taking the minimum alpha would change it, REFUSE instead of silently normalizing
the mask. Parent registration, actual execution and child footprint SHA must remain
identical. No mask
reconstruction from changed pixels, rectangle, stale SAM, model-proposed region or
prior review text. Missing resources refuse; no silent regeneration or whole-image
fallback. Reject a new region override or caller-supplied footprint widening.

The provider sees the selected REPAIR pixels as its working source. The request's
original source/protection remain original task authority. Worker AND browser
independently require native dimensions, original alpha, exact REPAIR-parent bytes
outside inherited footprint, and exact ORIGINAL bytes outside original permission.
Never restore ORIGINAL outside the inherited footprint: that could erase parent
changes. Do not patch only the displayed preview while admitting different output.
Measure no-op/change relative to the REPAIR parent, not ORIGINAL, so earlier edits
cannot count as new progress. All original requirements and preservation obligations
receive fresh independent review before any Keep; no inherited met statuses prove
them. Successful repair does not retroactively accept the parent.

## Spend, uncertainty and compatibility

Use existing fixed recipients, consent, review routing, task image/model allowances,
call slots and deadline. Before paid generation perform the same pure capability/
slot/affordability preflight required by the actual operation's final-review route.
Authoritative reservations and source/selection/Stop checks still occur at dispatch;
advisory preflight is not a refund or capacity guarantee. No extra routine/expert
vote, automatic retry, fallback provider or new task allowance follows REPAIR.

An attempted/uncertain paid dispatch retains its conservative reservation and
consumed lineage; Stop or a failed review cannot relabel it never-sent. Follow
existing conclusive never-dispatched release rules only. A new activation cannot
repeat a fenced unknown parent request or reset call/repair limits. Budget/call
exhaustion keeps factual partial outcomes and refuses further work. Unknown charges
remain in the cumulative campaign accounting; no diagnostic or feature starts a
fresh ledger.

Status negotiation is opt-in: the new client requests exactly
`GET /v1/status?features=general-image-repair-input-v1`. Service emits repairInput
ONLY when there is exactly one features value equal to that exact schema. Duplicate,
unknown or mixed queries return the legacy status shape. Plain `/v1/status` MUST
strip repairInput even if `backend.status` contains it. Baseline `8bc50ba97` routes
by URL pathname, so an old worker ignores the query and returns valid legacy
status; the new client marks REPAIR update-required while ordinary features remain
usable. Add no header, CORS change, parser weakening or global version bump.
Critic responses separately require the existing repairReviewVersion negotiation
flag; status opt-in does not grant that receipt projection.

Use explicit V13 feature negotiation and strict new discriminants/readers before
advertisement. Version alone does not enable REPAIR and capability absence refuses
before paid work. Preserve old ORIGINAL/CURRENT request bytes and old digest domains
when new fields are absent. Compatible inert history may describe a REVISE attempt
without providing activation; rollback disables live admission/advertisement and
preserves readable lineage. This feature grants no native, method, cohort,
collection, export or file authority and no general image upload capability.

## Ownership, acceptance and report

Contracts owner defines closed DTO/parser/digest/capability variants. Node owner
implements canonical REVISE settlement, latest-disposition state, one-use activation,
actual consumed-parent token and output registration. Runtime owner resolves the
actual selected repair preview without changing incumbent policy, retains exact
footprint and verifies fresh responses/currentness. Existing service/controller
owners alone integrate shared files. Root owns integration/index/PLAN; no new editor
command or native text grammar belongs here. Contract and ADR precede source edits.

Cover actual REVISE versus ACCEPT/REJECT/uncertain/errors; newer disposition
invalidation and same-output rereview; another-output review isolation; private
record/preview substitution; selected preview versus incumbent; exact inherited
mask/no widening; stale/missing resources; dual original/repair preservation and
alpha; consumed-parent response race; no-op baseline; Stop at awaits; duplicate
activation; preflight failures; not-sent versus unknown spend; replay/reload;
wire/pixel/resource limits; V13 capability absence and unchanged CURRENT behavior.

During qualification run focused contract/registry/runtime/service/browser checks,
both typechecks, build, automation/docs and the unchanged frozen landing gate,
with applicable privacy/worker gates. Inspect an actual REVISE-to-repair result
and Keep/Undo separately; no live call is implied by this contract. Report exact
revision/files, tests actually run, refusals, actual paid accounting, deviations and
remaining quality limits. Source completion alone is not live repair proof.
