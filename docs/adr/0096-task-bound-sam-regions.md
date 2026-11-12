# 0096 — Task-Bound SAM Regions and Native Compositions

## Status

Accepted for implementation under the owner's 2026-10-31 instruction to implement
the reviewed SAM use-case and integration plan fully. GIA-G is assigned 0096 by
the [General Image Agent program schedule](../../.codex/north-star-general-image-agent.md).
The root extended that schedule and checked sibling claims before minting this
record. Implementation and qualification are recorded in
[the bounded spec](../../.codex/gia-autonomous-regions.md) and PLAN.md.

## Decision

The optional agentic task engine may request local segmentation of its admitted
source, inspect candidate regions, refine geometric prompts, and derive bounded
mask combinations. It may apply those regions to existing isolated experiments,
disclosed image edits, and closed native composition proposals. This extends
0091/0093's task grammar and 0095's fixed native inference scope. It does not grant
filesystem, package installation, generic host execution, collection or video
authority. Standalone and hosted artifacts retain their existing boundaries.

## Closed grammar

Segmentation refers to an admitted source ID and a truthful, ready model
capability. Prompts are bounded normalized foreground/background points and boxes,
or bounded text/exemplar input only when the exact adapter is qualified for it.
Refinement references a current region handle and creates a new version. Region
algebra has explicit union, intersection, subtraction, inversion and bounded
edge-adjustment variants; it contains no code or arbitrary operation name.

The worker returns task/source/model-bound alpha8 resources, explicit score kinds,
bounded geometry summaries and admitted overlay previews. Language-model messages
contain handles and permitted previews, never raw mask arrays. The controller and
worker validate every boundary independently. Unknown fields, stale identities,
cross-task handles, invalid dimensions and unavailable capabilities refuse.

Native compositions are finite typed layer recipes: source cutouts, masked
adjustments, bounded transforms and text placement, including text behind a source
cutout. They reference admitted pixels and regions, never arbitrary editor
commands. The browser stages resources and a visual candidate before Keep. Keep
publishes the exact reviewed composition in one reversible native transaction,
with source witnesses, resource cleanup and publication uncertainty rules.

## Invariants

The original task manifest and allowed-area mask remain immutable. Derived
regions occupy a separate bounded registry. Effective edit support is the chosen
region intersected with the original allowed area; without an original mask, an
object-scoped operation still enforces the selected region. Inversion or dilation
cannot enlarge original authority. Local and provider results retain immutable
effective-mask provenance and independent preservation checks. Fixed-coordinate
pixel preservation is not misapplied to geometry-changing results; those require
explicit transform/resource invariants and cannot bypass an original protection.

Counters are reserved before work. Segmentation, refinement, algebra, previews,
native resources and embeddings have explicit finite memory and operation limits
inside the original deadline. Source changes, new intent, Stop, expiry and worker
uncertainty retire affected results. Cleanup uncertainty closes admission. No
automatic retry creates a fresh grant, resets spend, or publishes a result.

Segmentation creates task artifacts, not editor selection/history mutations.
Capturing the current selection at intake is atomic with the source witness and
happens before task admission. Existing task sharing and provider allowance govern
all visual evidence and external images. Region-derived previews and observations
are included only under their original evidence-sharing permission. Critics remain
independent of planner narrative and previous verdicts.

SAM 2.1 remains an available qualified backend. *(Superseded in part by
[0098](0098-sam-3-1-only-segmenter.md), 2026-11-12: SAM 2.1 was removed and SAM 3.1 serves every prompt kind.)* A fixed pinned SAM 3.1 adapter may
be enabled after trained checkpoint inference, declared capability, MPS memory,
cancel/exit and source-coordinate qualification. Access or dummy initialization
alone does not establish readiness. No browser-requested model downloads or paths
are permitted; configuration is operator-owned at startup. Generated Python stays
inside OCI; the native SAM program accepts data only and receives no provider keys.

## Receipt and verification

Each operation records task, source/model identity, region lineage, reserved
allowance, result or refusal and relevant local measurements without pixel arrays,
credentials or filesystem paths in persistent user records. Score labels identify
predicted mask IoU separately from detector confidence and never imply semantic
correctness. Source selection, effective mask, recipe and native publication must
agree at Keep. Test actual images, model masks, layered results and Undo/Redo along
with malformed inputs, cross-task/stale handles, Stop at awaits, preservation and
model unavailability. The combined frozen tree must pass the repository landing
gate; model and live-provider evidence remain separately attributed.


## Reusable native method amendment — 2026-10-31

The owner-authorized [method lifecycle](../../.codex/gia-model-skills.md) permits
a reusable artifact containing one of this ADR's existing closed native
composition plans. The stored region is a fixed placeholder; execution requires
a freshly admitted current-task region and preserves its source/intent/mask
checks. Only explicitly enumerated scalar fields of each existing plan kind can
bind declared bounded parameters. Arbitrary property paths, command strings and
operation lists remain inadmissible. Resolve parameters, then validate the final
plan through the same composition parser and checked staging path.

A template has no stored native capability or publish authority. Every use
produces fresh staged pixels, current independent review and native Keep gates.
Trial success on a prior source cannot satisfy a new task. Existing text
visibility refusal, source protection, Stop, history, editable publication and
revision checks remain mandatory. No new composition kind is introduced.

Text prompts currently target the fixed SAM 3.1 capability and admit its
120-character limit before dispatch. A test pins the browser-safe region limit
to the Node-only native protocol without importing that runtime into the
browser. This narrows the earlier generic 300-character ceiling; it does not
change the fixed native implementation, checkpoint, mask or source authority.


## Independent native editability evidence — 2026-10-31

The real editable-text trial showed that a flattened preview cannot prove
editability. A sharing-enabled critic may additionally receive a bounded
browserCompositionEvidence record containing only the existing native
composition kind, source/candidate digests and editable:true. The browser
issues it only for a retained result returned by checked native staging, after
matching stage kind/region and rechecking current task/intent and stage identity
after hashing. It never includes a stage capability, plan, names, code, method
history or host process requirement. Python and image-service candidates do not
receive this witness. The critic still judges visible quality, occlusion and
legibility from pixels. Native Keep and current-source fences remain mandatory.

## Bounded planning shortcuts

The owner-authorized [V9 specification](../../.codex/gia-generative-methods.md)
permits one region action after a typed plan is admitted and one explicitly
proposed geometric fallback after a valid empty text segmentation. The fallback
inherits the exact source, requires an advertised geometric capability and spends
another existing operation slot. No coordinates are inferred, and errors,
partial results, stale intent, Stop or exhausted limits cannot trigger it.
Image-service method templates may require a fresh region or inherit the task's
allowed area; they never widen original protection or native publication rights.

## Individual repair source boundary — 2026-11-01

The owner-authorized [efficient repair continuation](../../.codex/gia-efficient-repair.md)
allows the explicit failed-set handoff in ADR 0093 to create a new source document.
Its capture must retain the exact host-issued document identity from publication,
never infer the target from matching pixels or whichever tab later becomes active.
Capture readiness does not create task, region or publication authority. A fresh
individual Start and current-task SAM handles are required for subsequent work;
Keep remains bound to that new document and its existing revision/history fences.
Opening followed by capture failure leaves the opened document visible and starts
no task. Original source documents, cohort records and successful results remain
untouched. No file-path, cross-document mutation or automatic retry is admitted.

## Reusable localization amendment — implementation pending

The owner-authorized [implementation scope](../../.codex/gia-implementation-8h.md)
admits a method V3 artifact containing one bounded SAM text preparation recipe.
The recipe binds the ready model/checkpoint/execution identity and literal or
declared scalar query parts. It permits one complete segmentation with an
exactly-one or all-complete match policy, at most one union and one inversion.
The existing four-instance ceiling and 120-character query bound apply. Partial,
ambiguous, empty or incompatible results refuse; no generated fallback expands
the recipe. Original allowed-area protection always intersects derived support.

Every ordinary task and image-set item computes preparation on its own admitted
source; the bounded same-task reuse amendment below covers appearance-only tuning. A checked receipt binds the immutable method and original
invocation to the current model, source, effective mask and resolved invocation.
Only the exact issued resolution may execute; an unused preparation cannot issue
method qualification. Stored methods contain no reusable region capability.
Existing V1/V2 definitions and evidence are unchanged. This amendment introduces
no new native model implementation, composition kind or publication authority.
Qualification remains pending under the owner's deferred testing cadence.

## Same-task support reuse — implementation pending

The [bounded support reuse scope](../../.codex/gia-sam-support-reuse.md) permits
worker-private metadata to reference successful complete support within the same
task, source, intent, protection and exact method/query/model identity. A different
appearance invocation may avoid duplicate native computation, but receives fresh
one-use execution proof and spends the original logical operation allowance.
Receipts distinguish computed work from reuse and retain origin lineage. New
sources and tasks compute their own support. No pixels, mask capabilities or
qualification are persisted or shared across tasks. Existing protection, registry
resource limits, Stop, independent critique and publication boundaries remain.
This amendment establishes no native speed or visual-quality qualification.


## Editable Color Balance amendment — implementation pending

The [bounded native color scope](../../.codex/gia-native-color-balance.md) extends
the existing masked-adjustment allowlist with Color Balance. It reuses the
existing native engine operation, with three finite bounded values per color
axis and luminosity preservation fixed on. No generated math, arbitrary effect
name or new endpoint is admitted. Source/region protection, staged review,
editable publication and Undo remain unchanged. Reusable native methods may
store the fixed plan with name binding only; general property paths remain
excluded. This adds a local recoloring option and makes no visual-quality claim.


## Checked collection learning source — implementation pending

The [collection learning handoff](../../.codex/gia-collection-method-learning.md)
may open one explicitly chosen draft source as a new editable document and issue
a capture only from its exact publication owner/revision and verified source
pixels. This is a typed user-gesture handoff, not model-requested file authority.
Opening and capturing do not start a task or issue qualification. Failure after
publication leaves the new document available and reports that no usable capture
was issued. Source/protection/history and ordinary Start/Keep boundaries remain.


## Prepared reference proof amendment

The [bounded V4 scope](../../.codex/gia-prepared-reference-methods.md) governs this
implementation. A distinct V4 preparation branch binds one exact reference witness alongside existing source, task, invocation, model and effective-mask identities. SAM still receives source pixels only. V4 performs fresh preparation without extending the V3 memo. Execution verifies the reference against issued proof before consuming it; protection and alpha invariants remain unchanged.


## Bounded source support-set recipes — implementation pending

The owner-authorized [V5 support-set contract](../../.codex/gia-multi-object-support-methods.md)
adds a distinct immutable source-only method/preparation form, preserving V3/V4
bytes and proof meaning. One pinned model and inside/outside target govern one to
three named query groups. Each requires a complete nonempty census with the
existing four-instance detector cap; cumulative native instances cannot exceed
six. Per-group unions, one final union and optional inversion produce source-bound
support intersected with original permission. No blanket hole filling, generated
mask program or fallback broadens that support.

The worst legal 2+2+2 outside recipe consumes eight operations and eleven region
records: 46,137,344 alpha bytes at the existing maximum source size. Existing
8-operation/12-region/50-MiB limits do not rise. Service and registry reserve
remaining operation/record/alpha capacity before work; previous task work can make
a legal recipe unavailable. A distinct live capability and one-use issued proof
bind exact ordered groups, full census, model, source/protection, invocation and
final support. Stored summaries remain inert; compatible readers precede new saves.
The first live scope is ordinary source-only Python or region-required image-service
methods, with no reference, native-composition, cohort or collection expansion.
Current protection, Stop, independent review, checked Keep and Undo remain unchanged;
implementation, accounting and visual qualification remain separate pending gates.


V5 alone may reuse exact same-task source support through the bounded private memo.
Lookup precedes fresh-capacity preflight. A hit issues a fresh one-use receipt and
attempt, retains origin logical-operation provenance, records zero newly completed
and charged region operations, and allocates no new mask handle. Consumed native
counters remain unchanged; no reset/refund occurs. This is an explicit V5 accounting
change, not a reinterpretation of V3/V4 logical reuse charges. Original source,
protection, ordered groups/query/matches, model/checkpoint, method, registry and
recipe target must match; raw/effective masks are rechecked. Normal attempt,
execution, model/image budgets, deadline and Stop still bound every reuse. New
sources/tasks compute fresh support and persisted records remain capability-inert.


## Bounded native adjustment continuation — implementation pending

The owner-approved [native continuation contract](../../.codex/gia-native-adjustment-continuation.md)
adds one closed step: ORIGINAL or accepted CURRENT base plus one to four ordered
existing masked brightness-contrast, blur, hue-saturation or Color Balance
adjustments. ORIGINAL uses real source-bound regions. CURRENT forbids region IDs;
all adjustments share the exact actual parent edit footprint intersected with
original permission. This is an explicit native-base provenance extension, not
universal editor command, PSD, method, cohort, collection or file authority.

A separately advertised V13 native-continuation capability and purpose-bound local
attestation verify Node's actual output/accepted-review eligibility, exact current
pixels and registered footprint digest, source/protection/scope and host selection.
The host checks its actual current incumbent and retains the exact immutable live
footprint under existing 12-region/50-MiB accounting. No diff-derived support,
rectangle, stale SAM handle, fabricated region or copied mask history supplies it.
This attestation is independent of image-service activation: accepted Python output
can continue natively with image services disabled and null service context.

A new private direct-footprint canvas seam stages actual editable layers. ORIGINAL
appends adjustments to the native document; CURRENT imports the exact parent raster
as a new base, hides/retains original roots and adds the ordered masked adjustments.
Existing two-stage/192-MiB and document/history limits remain unchanged. The actual
staged document must preserve ORIGINAL outside the union of ORIGINAL operation
footprints, CURRENT outside its shared footprint, ORIGINAL outside original
permission and original alpha; a separately patched preview cannot prove
an editable result. CURRENT no-op checks compare against CURRENT. Each adjustment
consumes one existing local-work slot, preflighted and conservatively charged at
dispatch, with no additional image/SAM call or enlarged step allowance.

One candidate receives independent review of all current requirements and prior
obligations, without inheriting prior verdicts. One checked Keep publishes one
reversible resource command; Undo/Redo retains/restores original roots and their
visibility. Stop/currentness and resource cleanup remain mandatory. A native final
is not eligible for CURRENT image-service input in this first slice. This limited
primitive supports the owner's composable-tool direction; wider chains, runtime
qualification and actual visual/editability evidence remain separate future work.

## Accepted working-image region provenance — implementation pending

The owner-authorized [CURRENT region contract](../../.codex/gia-current-region-input.md)
extends existing fixed SAM operations to an exact privately verified accepted
working raster. Region metadata identifies that actual segmentation source;
the original admitted permission remains immutable and intersects every region.
One existing registry owns shared operation, record and alpha capacity. Source
switching does not create a second allowance, and cross-source/candidate algebra
refuses. Changes to current selection, intent, scope, liveness or Stop retire
affected handles; unchanged input reuse does not require a new SAM computation.

The first consumer is the checked ordinary Python path in ADR0093. Existing
methods, native compositions, image-service targets, cohorts and collections
retain ORIGINAL-only region admission. Explicit capability negotiation and full
host/worker currentness checks precede dispatch. No new model, native command,
filesystem, recipient, publication or mask-widening authority is granted.

## Private auxiliary synthesis support amendment — research implementation

**Withdrawn 2026-11-12.** The private-intermediate feature this amendment authorized was removed; see [the harness reduction spec](../../.codex/gia-harness-reduction.md). The text below is kept as the record of what was authorized; its specifications were deleted with the feature.

The owner-authorized private intermediate scope
permits an explicitly admitted auxiliary-purpose consumer to resolve source-bound
raw SAM regions inside a separately disclosed synthesis envelope. Existing region
operations and counters remain unchanged. Normal edit dispatch still intersects
regions with original final permission; `getEffectiveMask` is not widened or
reinterpreted. Auxiliary support uses the retained raw region identity only under
the separate host-held grant and cannot substitute for final mutation support.

Complete-object synthesis support may differ from the area where final pixels
are consumed. Segmentation confidence, matched digests or outside-mask equality
do not prove semantic completeness, hidden-scene truth or appropriate composition.
The actual intermediate needs independent review for its bound downstream use.
Final composition and review retain all original obligations, including relevant
objects crossing final-support boundaries, optical joins and source alpha.

This source-only first slice adds no native SAM implementation, model download,
reference segmentation, CURRENT region consumer, arbitrary model mask, editor
command or publication authority. The existing isolated Python and image adapter
execute under their current isolation and recipient constraints. Only the final
composed output can seek candidate admission and Keep; raw intermediate artifacts
remain private and retire on source, intent, Stop or deadline changes. Ordinary
planner readiness and live quality remain unestablished until separately wired
and observed.
