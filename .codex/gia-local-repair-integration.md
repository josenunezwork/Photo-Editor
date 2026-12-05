# Reviewed Local Repair Integration

READ FIRST: AGENTS.md, PLAN.md, docs/adr/0093-general-image-task-loop.md,
gia-reviewed-repair-image-input.md and gia-continuation-review.md.

## Goal and measured gap

The manufacturer Warm contact repair required generated proposal pixels and their
actual starting image together in isolated Python. Current `referenceCandidate`
chooses an accepted incumbent before the last result, and `experimentAssets`
supplies only that one generated reference. The normal harness therefore cannot
reliably execute the successful synthesis-to-local-integration sequence.

Add one ordinary experiment input variant that supplies a canonically reviewed
REVISE proposal and its exact actual input parent. A revised proposal need not
pass visual quality before enhancement. Its composed result still needs fresh
independent expert review. This is not a new generic multi-tool executor, saved
compound method, region-expansion mechanism or provisional pre-critic chain.
Office's failed local tone blend remains evidence that integration is not always
the right strategy: scene structure can require a different permitted repair.

Base: qualified `21b6acc69`, production `b896e900d`. Root owns integration/docs.
Each implementation lane uses its own worktree and preserves unrelated changes.

## Closed scope

- Optional negotiated `localRepairInput` capability, version
  `general-image-local-repair-input-v1`, with `ready` boolean. Old peers keep their
  old status/request shapes. Advertise only when the complete path is available.
- Existing experiment proposal gains optional `input: 'repair-integration'`.
  The model supplies no pixel, candidate, parent, activation or footprint IDs.
  Normal experiments retain their exact behavior.
- Ordinary task only: no pending method or method proof, external references,
  target-region override, cohort, collection or native composition in this v1.
- Only a current host-selected canonical REVISE image-service proposal, or a
  token-issued integration descendant, is eligible. Generic Python references,
  unreviewed outputs, invalid critiques and serialized history are ineligible.
- ORIGINAL remains the worker's immutable task source. Scope, intent, source,
  protection, sharing, deadline, local/model limits, Stop and Keep remain binding.
- Local eligibility does not require another image call to be affordable or the
  image recipient to be ready. Original service context stays provenance. A
  fenced or uncertain private record remains refused; no new paid call occurs.

## Host-resolved pair and one-use execution

Reuse the private repair activation checks with closed purpose
`reviewed-local-integration` at `/v1/repair-input/local-activate`. The activation
binds latest canonical REVISE review, host selection revision, immutable scope,
proposal bytes, actual input-parent identity and inherited effective footprint.
Do not create a second eligibility registry or accept model-asserted ancestry.

The experiment's host-filled `localRepairInput` contains activationId,
selectionRevision, scopeDigest, proposal pixels, retained footprint, and parent:
`{ kind: 'original' }` or
`{ kind: 'registered-parent', outputId, pixels }`.
The private output lineage decides which form is valid. Original requires no
consumed parent ID and an input digest equal to exact task source. Registered
parent must equal the recorded consumed parent ID/digest and still have its live
host buffer. No current-document recapture, arbitrary older choice, history
reconstruction or digest-only resurrection is admitted.

Consumption issues one private token binding both baseline parent and distinct
reviewed proposal. The service prepares ordinary immutable arrays: ORIGINAL at
the existing sourceAssetId, proposal at reserved `REPAIR`, and registered parent
at reserved `REPAIR_PARENT` when applicable. For an original parent the program
uses `images[context['sourceAssetId']]`; do not allocate duplicate source bytes.
No Docker bootstrap, shell authority or filesystem access changes. Activation
metadata is removed before the ordinary bounded request reaches Docker.

Borrow inputs from the existing six-candidate set; preflight room for the final
result before dispatch. Account for every additional image and mask under the
unchanged 8,388,608 input-pixel and 48 MiB wire limits. No hidden seventh full
buffer, new Node image store or duplicate source alias is permitted.

New disposition, stale selection, changed intent/source/protection, retired input,
Stop/expiry and uncertainty invalidate activation. Check currentness after awaits.
Dispose tokens on every settlement/failure path. A consumed token, not selection
at settlement, establishes the actual output ancestry.

## Output and independent review

Service and browser independently require exact baseline-parent RGBA outside the
inherited effective footprint, exact ORIGINAL outside task permission and exact
ORIGINAL alpha. Preserve the inherited footprint; a diagnostic box is never a
mask, and no fallback widens support. The service must not restore ORIGINAL over
valid parent context outside the footprint.

Register Python integration only with its private issued token. Record actual
input parent as the continuation baseline and the REVISE proposal as a separate
integration input. Extend canonical parent evidence only to this issued lineage;
generic Python references remain ineligible. Reuse existing ORIGINAL–parent–final
review and matched inspection handling, including original-parent resolution.
No output schema change or prior-verdict disclosure to critic is needed.

The existing continuation binding's `parentOutputId` normally identifies a
registered input parent. For privately issued original-baseline local integration
only, reserved review marker `source` denotes the immutable admitted source.
Actual output ancestry remains `parentOutputId: null`; the marker creates no
registered output, acceptance or edit authority. Generic Python and ordinary
image output cannot obtain this private association by supplying the marker.
Docker receives no duplicate source asset. Critic review still serializes parent
pixels and adds a bounded reference preview; conservative admission charges both
parent and candidate against existing limits, including for this source case.

Image-service-derived results retain direct expert `generative-review` policy
even when the final operation is Python. Required review availability and cost
must preflight before local dispatch. Failed parent association leaves the result
unreviewed/partial; no original-only automatic fallback. Native Keep, Undo and
incumbent selection remain unchanged until actual acceptance/currentness.

## Ownership and integration order

1. Shared: localRepairInput types/parsers; types.ts, protocol.ts, feature/status
   negotiation and client transport. Reuse footprint/scope parsers. Publish the
   agreed exported signatures to dependent owners before substantial wiring.
2. Node: workingInputRegistry, workingInputReview, service and focused tests;
   single owner of service.ts. Activation, pair verification, issued token,
   input injection, preservation, registration and canonical parent evidence.
3. Host: generalImageWorkingInput, generalImageContinuationReview,
   generalImageTaskController and focused tests. Live pair retention, bounded
   request construction, local availability and expert-review provenance. No UI.
4. Model: modelContract and focused tests. Gated selector, truthful input roles
   and a short operation explanation. No larger planning grammar or rigid recipe.

Integrate shared → Node → host → model. Owners may prepare independent work in
parallel but do not advertise readiness against a partial implementation.

## Verification and release limits

Focused tests must prove both valid parent forms reach the actual local path;
no duplicate ORIGINAL; incorrect parent/bytes/footprint/new disposition refuses;
Stop at awaits cannot publish; original alpha and parent outside footprint remain
exact; image-derived local results retain expert review; candidate/pixel/wire/
review-capacity exhaustion refuses before dispatch; and canonical parent evidence
does not authorize arbitrary Python ancestry. Include actual controller/registry
integration rather than only mutually agreeing mocks.

Use targeted tests, app/scripts typechecks and scoped lint under the owner's
instruction to avoid repeated broad/browser suites. Before publication, perform
independent review and one matched agentic build/privacy/bundle check on a frozen
tree. Existing artifact is 998,976 / 1,000,000 Agent gzip bytes. Prefer shared
helpers and Node-side verification; lazy splitting does not lower aggregate
Agent cost. Report exact delta. No implementer may change budget constants or
claim this fits without measurement; any justified reprice is a separate root
decision documented before release. No live efficacy or saved-method proof is
established by unit checks. Root separately schedules a real composed experiment.

## Status

Initial implementation is locally qualified at production `c102ba261`, with
checker policy `2fa020110`; subsequent recovery qualification is recorded below.
Host eligibility keeps inert saved-method catalogs and learning context available;
active incompatible method/proof/invocation paths remain excluded. Initial
presence-only restrictions found by independent review were corrected.

Measured host closure cost is nine residual ports for `localRepairParent` and
34 for the local dispatch branch. The latter remains beside its existing task
accounting, currentness and candidate-retirement lifecycle; extracting it would
export those coupled capabilities. Helpers share activation and parent capture
rather than create parallel registries. This controller is not one of ADR0068's
seven designated files; this note records the seam cost without adding a new
exception to that ADR.

Planner guidance separately clarifies that requirements express user-requested
outcomes/protections; model-chosen examples belong in the plan or generation
prompt unless requested or adopted by the user. The external manufacturer experiment
had promoted creative materials into its critic goal; that is distinct from
proof of product plan drift. This guidance changes no schema or admitted criteria
and reinterprets no historical verdict.

The manufacturer external-runner success motivates the slice but does not prove execution
through the editor or reusable-method qualification.

## Qualification

Independent source review reproduced and closed three integration findings:
retiring a historical parent now releases only borrowed local ancestry while
preserving independent CURRENT acceptance; conclusive image-recipient refusal
does not block still-valid local work; and local-ready status independently
negotiates canonical REVISE receipts so issued descendants remain usable without
another image recipient. Uncertainty, revoked private lineage and Stop still
refuse. Actual controller/registry reproduction completed two local descendants
with expert review after one image call and a same-task recipient-unavailable
status refresh. This was provider-free execution, not live model choice.

The retained source stages satisfy 286 selected cases; this is not a new combined
run. Current app/scripts types, scoped lint and docs passed. One agentic build
passed privacy; its unchanged 1,000,000-byte Agent cap failed by 1,971 bytes.
Root's measured finite policy prices the reachable integration at 1,005,000 bytes.
All 80 exact-boundary policy cases pass. The complete checker passes against the
same retained 350-file artifact, without rebuilding, at 1,001,971 Agent gzip bytes.
All thirteen changed browser modules reside in the first-use image-task chunk;
startup remains 45 chunks with identical source inventory. Other limits and all
shape/privacy/routing/WASM gates are unchanged. The original failed gate is kept.

Evidence: `/private/tmp/gia-local-integration-qualification-20261102/receipt.md`
and `verification-manifest.json`. Independent reviewer clearances are identified
as conversation evidence, not fabricated execution logs; the storage reviewer's
separate loopback reproduction was sandbox-blocked, while owner/qualification
HTTP tests did run. No broad suite, browser test or live provider probe was run
for this qualification. The subsequent headless probe is recorded below.

## Live probe and recovery corrections

The real controller, paired service, configured providers and isolated runner
executed one source-bound task at published `ca56247d0`. A zero-paid initializer
failure is retained separately. The actual task used eleven model calls, one
Gemini image call and two local observations. Expert review returned REVISE for
dark angular contact patches. The planner then selected local integration three
times. The first ran an observation against the genuine proposal and parent;
the later two rendering programs never reached the runner. No locally repaired
candidate, accepted final or publication resulted.

The observation consumed a one-use activation, but the host reused its previous
selection revision on the next attempt. The correction renews the same eligible
selection immediately before local activation, mirroring the image-repair path.
It retains the exact proposal, review, parent, footprint and currentness checks,
and each operation consumes a fresh token. Independent actual-controller and
registry reproduction completes observation then rendering with increasing
revisions and refuses replay of the earlier token. The unexecuted live programs
have no runtime or visual verdict.

Separate routing corrections start ordinary tasks on the routine route, expose
the effective next-route call remainder and raise only the default repair
subquota to the existing shared 24-call ceiling. Explicit tighter policies,
financial admission and Stop remain unchanged. Independent source review and an
actual controller/registry reproduction verify the recovery without reclassifying
the historical failed trace as live success.

Frozen recovery `975d5190a` (production `59325b276`, documentation-only difference)
passes 85 selected cases across seven files, both typechecks, scoped lint and
docs. The service filter excludes 94 unrelated cases; prior owner runs remain
separate evidence. Exactly one new agentic build passes privacy and the complete
unchanged bundle checker. Agent gzip is 1,002,040 bytes, 69 above the prior build,
with 2,960 bytes below the existing cap. Startup remains 45 chunks with identical
source inventory; the controller stays in the first-use Agent chunk. All 350
artifact hashes are retained under
`/private/tmp/gia-live-recovery-qualification-20261102/`. No broad/browser suite
or provider call ran during qualification. A fresh live attempt remains pending.

Retained live evidence:
`/private/tmp/gia-live-local-integration-probe-20261102/run-7c8b6dca-ccbc-4c63-b8ee-d0f80a6f0ecb/trace-review/`.
The trace did not capture exact activation HTTP responses or subsequent planner
feedback. The refusal mechanism is supported by source and independent executable
reproduction; the specific live response code is not claimed.

## Review evidence continuity amendment

The next real task at qualified `975d5190a` used three routine Terra requests,
one Gemini edit and four Sol expert requests. The critic requested two matched
detail pairs and then one candidate-only crop. Its final uncertain proposal was
not admitted: a cited native candidate view lacked its required source peer.
The journal records invalid-proposal correction followed by expert-limit refusal.
This is distinct from rejecting a valid uncertain verdict. No local activation
ran, and this attempt does not exercise the renewal fix.

The host discarded earlier detail pairs whenever a later inspection returned.
The bounded correction retains and deduplicates actual evidence only within the
same task, intent, source and candidate binding, under the existing eight detail
views plus two base previews. A single ORIGINAL/candidate crop request can use
its unused second slot for the exact opposite-role counterpart. Two-view requests,
references and overlays do not receive extra views. Existing capture, sharing,
wire, inspection, currentness and Stop limits remain authoritative.

The model schema limits localized citation IDs to offered views with an actual
same-rectangle opposite-role peer; unpaired previews remain visible for ordinary
observations. Both pair members must be cited, and every cited view must cover
the whole finding. Filtering individual IDs does not prove complete citation
sets; the existing validator still refuses incomplete pairs. Historical refused
responses are not rewritten or accepted retrospectively.

The ordinary task's expert ceiling becomes eight under the unchanged 24-call
total, money allowance and Stop. Separate collection/cohort/finite-review limits
remain unchanged. Critic inspection availability must leave actual route and
financial capacity for a final response and the available corrective attempt;
it may not promise evidence turns the worker cannot finish. This changes no wire
grammar or execution authority. Older clients retain their local four-call limit.

Host evidence/capacity, Node model-schema and shared expert-limit changes have
separate owners. Focused checks must exercise retained pairs, bounded auto-pairing,
deduplication, binding changes, explicit budget exhaustion and the unchanged
matched-citation validator. Independent review and one frozen combined artifact
check precede publication. The fresh live outcome remains pending.

Retained evidence:
`/private/tmp/gia-live-local-integration-probe-20261102/run-5dea1ad8-bf6a-4a18-9184-d22e6b092be4/trace-review/`.
Native advisory inspection separately finds partial contact improvement and a
remaining angular boot shadow. That is visual diagnostic evidence, not canonical
task acceptance, reusable-method proof or manufacturer edition selection.

## Ordinary review capacity after a real local repair

The next task at qualified `3b9878757` made three routine Terra calls, one Sol
repair call, five Sol expert calls, one Gemini edit and one actual isolated local
render. The first candidate received canonical REVISE; the model chose local
integration, the real activation succeeded and Docker produced a protected
candidate. This establishes that path's live execution, not its visual success.

The planner used one inspection and the first critic used three. The local final
therefore received matched full previews but no remaining detail inspections.
Sol correctly returned uncertain/insufficient-evidence; the host's generic
summary inaccurately said individual evidence was missing. Native advisory
review separately finds that the local tone adjustment did not remove angular
contact patches. No acceptance or Keep occurred, and the original trace remains
unchanged under `run-23fae0ef-76dc-4620-b6a3-8d2292bb048a` in the probe directory.

New ordinary tasks capture eight read-only inspection requests. Existing active
limits, counters and holds are never reset. The shared four-request constant
continues to bound legacy wire hints and finite review consumers; planner and
critic hints stay in 0–4 and remain conservative usable capacity. Two views per
request, 512-pixel crop edges, eight retained details per candidate and canonical
parent preview/string/wire limits remain unchanged. The host snapshot exposes
the actual captured allowance; missing legacy values display four.

Ordinary expert reviews share the existing 24 total model calls and full route
price, deadline and financial admission. Remove the redundant ordinary expert
subquota instead of raising it repeatedly. A greater share of expert calls can
spend more of the existing allowance; no total or monetary ceiling increases.
Per-method-version qualification, finite review, cohort and collection limits
remain separately bounded at two where already enforced.

An already uncertain insufficient-evidence verdict retains its validated useful
summary. Host-forced uncertainty uses a cause-neutral evidence explanation.
Verdict, reason, requirement projection and validation remain unchanged.

Focused proof covers later-candidate inspection after four earlier requests,
refusal of a ninth task inspection, wire hints no greater than four, unchanged
retained evidence bounds and old active counters. With 23 total calls and eight
expert calls used, a ninth expert may occupy the 24th total call; a 25th call must
refuse before reservation/dispatch. Existing finite and per-version two-call
rules must retain their independent behavior. No live success is implied.
