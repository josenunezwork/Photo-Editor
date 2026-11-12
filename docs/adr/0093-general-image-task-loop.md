# 0093 — General Image Investigation and Repair Loop

## Status

Accepted for implementation under the owner’s 2026-10-25 instruction. GIA-D is assigned 0093 by the [General Image Agent program schedule](../../.codex/north-star-general-image-agent.md). Implementation and qualification status are recorded in PLAN.md; this record does not certify runtime availability.

## Decision and invariants

The general-task coordinator accepts an outcome, source and reference assets, optional mask, sharing choices and fixed limits. A planner proposes experiments or an explicit clarification; an independent critic evaluates candidates against the outcome and measured preservation checks. The planner receives failed checks and can revise its method. This mechanism supports diverse tasks without a logo-specific command grammar.

The closed proposal grammar is experiment (bounded Python program), image-edit (bounded prompt and admitted asset IDs), question (one question and bounded options), finish (complete/partial/unsupported plus unmet criteria), and critique (accept/revise/reject plus issues). Planner and critic roles have disjoint admissible responses. No action publishes, opens files, downloads packages, installs tools or grants authority.

A memory-only controller owns all counters, cancellation, source binding, selected candidate and the journal. Counters are reserved before asynchronous work; limits and an overall deadline survive clarification and correction. Stop revokes the run, aborts transports, requests worker cancellation and rejects every late continuation. Concurrent starts, answers, corrections and Keep calls cannot duplicate execution. An accepted critic result is advisory: measured mask containment and native currentness still gate Keep. A finish claim cannot turn an unreviewed candidate into a verified result.

Follow-up corrections retain explicitly submitted assets and task context within the original budget. New assets or sharing scope require a new Start. Journals and candidates are bounded. A candidate may be displayed with failed checks but cannot masquerade as successful. Exhaustion yields partial/unsupported/failed with factual unmet criteria. Publication uncertainty prohibits retry; a fresh source capture is required.

The surface is loaded on demand from the existing Ask workspace. Opening it neither captures pixels nor connects to a worker. Setup, task activity, candidate comparison, correction, Stop and Keep are available without navigating to another application. Tests cover successful experiments, failed-critic repair, questions, Stop at each await, counter exhaustion, malformed outputs, preservation failures and double publication.

## Investigation amendment — 2026-10-25

The owner authorized the review-follow-up implementation. V2 adds read-only inspect for planner or critic: at most two native-resolution crops per request,512 pixels per edge, wholly inside admitted source/reference/current-candidate buffers, four requests/task. Original visual-sharing opt-in is mandatory; no selection/mutation authority is granted. Planner receives permitted untrusted program reports and fixed diagnostics; critic receives direct user requirements and independent browser/image evidence. No images means skip critic and retain unreviewed for explicit human review. One corrective turn may repair incomplete/malformed proposals, spending the same call budget/deadline. Transport uncertainty, Stop/expiry and image-service calls never enter that retry path.

Implementation and qualification follow [the feedback milestone](../../.codex/gia-feedback-investigation.md).

The V2 planner receives its previous generated program in a separate bounded field,
to the same paired model provider whether or not visual evidence sharing is enabled;
the critic must receive null. The owner explicitly authorized this code-only resend on
2026-10-25. Only the admitted planner program is retained; a new task clears it.
Model transport rejects redirects, and re-pairing creates a fresh controller. Images,
crops and local program findings retain their separate evidence-sharing requirement. Expired tasks retain viewable
evidence but offer no correction or Keep action.


## Compound assignments amendment — 2026-10-25

The owner authorized the Fable-planned [assignment milestone](../../.codex/gia-multitask-assignments.md).
A memory-only assignment contains the original goal, at most six bounded requirements,
user directions, the prior admitted program and historical kept-step receipts. A task is
one existing bounded execution cycle. Explicit Continue after published, stopped or expired
starts a new task from a checked current-photo capture, up to eight tasks per assignment.
Existing per-task counters/deadline stay fixed; answer/correct never resets them. Continue
reserves its own cancellable capture lifetime before awaiting and cannot overlap publication.

V3 adds one bounded plan proposal per task and optional requirement attribution on candidate
proposals/verdicts. Controller-assigned ids cannot be added by attribution. Every critic
receives all requirement texts plus the original goal/direct directions, but no statuses,
prior verdicts, journal, reports or program. Current satisfaction belongs to the current
evidence and is invalidated by contradictory review or foreign native changes. Historical
Keep attribution is never retroactively described as current proof. Without visual sharing,
only explicit human review can attribute and keep hard-valid output.

A new assignment clears context and code. Explicit continuation preserves the program only
for the same paired provider, fixed sharing choices and admitted references. Original scope,
mask checks, Stop/epoch revocation, publication uncertainty and assignment-wide image spend
remain authoritative. Collections and ADR 0094 remain outside this milestone.


## Steering and hold amendment — 2026-10-25

The owner authorized the Fable-planned [steerable assignment](../../.codex/gia-steerable-assignment.md).
The browser may hold between operations before a planner request, before candidate model
review, or before image-service reservation. Hold never revokes or extends the worker grant,
deadline, counters or allowance. Pause at Each Candidate holds before model review. Resume
continues the same task; Stop, expiry, disposal, new Start and proven Keep release every hold.
Explicit human Keep remains subject to every native, mask, deadline and uncertainty gate.

One queued direction can be replaced or withdrawn. It reaches the next model request under
the same sharing choices; directions unseen by the planner also reach its next feedback once.
Browser-only intent revisions prevent an older verdict or selected candidate from claiming
current acceptance. Changed intent reopens current satisfaction but preserves historical
receipts. A pending direction blocks Keep, and an obsolete unexecuted proposal cannot dispatch
an experiment or reserve image-service spend. Hold, resume, direction delivery and refusals
produce bounded local timestamped receipts; late responses update only their own task summary.


## Requirement continuation amendment — 2026-10-25

The owner authorized another autonomy and workspace refinement round, specified in the
[continuation contract](../../.codex/gia-requirement-continuation.md). An optional All
requirements pace continues after partial acceptance within the same task, counters,
deadline and worker grant. Keep Going explicitly requests the same bounded continuation.
Neither operation captures a new source or publishes. The browser retains an accepted
current-intent candidate within its existing six-candidate limit and uses it consistently
as the working reference. Replacement requires strictly broader explicit requirement
coverage; equal or incomparable claims do not prove improvement. No-op and exact repeats
of revised/rejected results at the same intent can bypass critic review.

Every displayed candidate carries its own current evidence. Requirements omitted by its
critic remain open, even if a prior Keep satisfied them. Historical kept-step receipts are
immutable and separate. New intent clears incumbent authority. Successful Keep binds the
retained generated method to that candidate; unrelated failed methods are not continuation
context. Generic failed-task Continue admission is unchanged.

A bounded browser attempt ledger makes local progress inspectable. Its planner projection
requires the existing visual-evidence opt-in; without it, no-op output ends locally without
sending the finding back to the model. The critic remains independent and sees no ledger,
prior verdicts, reports or program. All native, cancellation, uncertainty and spend gates
remain authoritative. No automatic Keep or new task is introduced.


## Repair continuity clarification — 2026-10-26

The owner requested two further autonomy and UX rounds. The first follows the
[repair continuity spec](../../.codex/gia-repair-continuity.md). Bounded current-intent
repair context survives read-only inspection and measurement, but new intent or a new
candidate outcome replaces it. Newly retained result-derived context requires visual
evidence sharing; user instructions and previously admitted code-only resend and fixed
operational diagnostics keep their existing rules. Working-reference descriptions must
match the actual current candidate and recorded method. No new wire action, authority,
publication, deadline, allowance or critic input is introduced.


## Adaptive feedback clarification — 2026-10-26

The [second round](../../.codex/gia-adaptive-guidance.md) presents recorded attempts since
the latest model acceptance as historical context only. Attempted requirement IDs and
verdicts may appear in the existing bounded, visual-sharing-gated planner feedback; they
do not establish current requirement satisfaction or change any continuation, publication
or budget gate. Question focus and description bindings are presentation-only.


## Stage routing amendment — 2026-10-31

The owner-authorized [routing implementation](../../.codex/gia-model-routing.md)
uses general-image-v6 with an inert proposal plus a local model-call receipt.
Typed current-intent execution failures, no-change/repeat findings and actual
critic revisions may start a bounded repair episode. Inspection, region operations
and observation-only work retain that episode; the model cannot select its route
by writing model names or feedback prose. Criticism retains its independent
evidence envelope and routine model. Stop, intent, deadline and exact candidate
checks precede every subsequent operation, including after token preflight.

Parallelism is limited to independent model requests. No candidate may be
reviewed before it exists, no task may run concurrent turns, and cancellation
retires the exact task without cancelling a different task's independent call.
Model reservations and receipts remain distinct from image-service accounting.


## Model-created methods amendment — 2026-10-31

The owner explicitly authorized models creating, testing and reusing their own
skills in the editor across varied tasks. The [implementation contract](../../.codex/gia-model-skills.md)
extends the existing bounded experiment grammar under general-image-v7. A method
is immutable inert data: applicability, scalar parameters, named admitted
reference slots and one bounded OCI Python artifact or ADR 0096 closed native
composition template. Method create/use/load/retire
proposals do not grant filesystem, shell, tool installation or publication access.
Every invocation resolves fresh admitted source/mask/references and runs through
the existing sandbox, candidate invariants and independent review. Browser-owned
digest-bound trial records establish tested status; model-authored claims cannot.

Job methods remain bounded assignment context. Explicit Save to Project after a
successful reviewed trial creates a separate device-local, project-scoped record, guarded at storage time by project liveness and lifecycle
fences with atomic Delete/Forget cleanup;
this does not widen reviewed V3 procedure skills, retain pixels or task handles,
upload memory, or promote globally. Explicit project selection and disclosed new-task Start freeze a bounded
collection of up to eight latest saved versions, one per method, by exact
digests. The default lets the agent choose among their catalog descriptions;
a restrictive checklist remains available. Executable content is disclosed
only on a model-requested method-load. Later library changes cannot widen
that task collection. New source
and intent always require fresh candidate checks and review.

The bounded assignment catalog separates eight selected versions from eight
cumulatively created versions. A validated, unretired artifact may be tried
again with changed inputs after a failed trial; an exact failed invocation is
not repeated. This does not establish tested status, permit saving or carry
acceptance across images. Latest project versions are ranked locally against
the task before the selected-version cutoff; these are retrieval hints only.
Task-wide region reservations count every dispatch and survive intent changes.
Optional planner-only remaining-capacity metadata narrows offered actions;
the worker's independent quotas remain authoritative.

The worker resolves Terra — latest for bounded familiar planning, Sol — latest
for novel method development and repair, Luna — latest for independent routine
criticism, and Sol — latest for one explicitly uncertain second review. Typed
routes and immutable receipts bind concrete models and conservative pricing.
A negative critic verdict never triggers reviewer shopping. Independent model
requests may run in parallel; dependent task turns and shared compute remain
ordered. Existing sharing, exact source/protection, Stop, spend, deadline, native
Keep and history authority remain mandatory.

The optional image recipient may be a fixed, explicitly selected Gemini backend
while OpenAI remains the planner and critic. Each paired worker retains one
immutable image provider, resolved model and per-call ceiling; a failed call
never silently changes providers. Task grants and image requests bind that
descriptor. Credentials stay in Node memory. Gemini requests are stateless,
ungrounded and contain only the admitted source and optional effective mask.
The initial geometry scope uses known canonical canvases that contain the
unscaled source, validates exact returned JPEG dimensions, crops recorded padding
and restores protected bytes and alpha. Unsupported dimensions fail before
provider dispatch; arbitrary resampling and implicit attachment sharing are not
admitted. Generated output remains a candidate requiring independent review and
browser-owned Keep. Generative pixels do not become a reusable method artifact.

## Fixed planner recipient amendment — implementation pending

The owner-authorized implementation-first phase in
[the eight-hour scope](../../.codex/gia-implementation-8h.md) adds an explicit
worker-start choice of OpenAI or Gemini for every planner and critic stage.
OpenAI remains the default. Image-provider selection remains independent; an
unsupported combination is refused explicitly. Each paired worker has exactly
one planner recipient, included with its reviewed adapter revision in immutable
routing-policy identity. A changed recipient requires a fresh pairing and task
admission; no fallback or cross-recipient stage routing is authorized.

The shared admitted proposal contract and critic privacy projection apply to both
adapters. Existing source/preview sharing, schema validation, bounded request and
response sizes, Stop, task budgets, measured protection and browser-owned Keep
remain unchanged. Gemini model readiness requires a catalog-resolved model with
reviewed pricing and usage semantics; unknown or expired pricing refuses readiness.
Provider-wide trial ledgers share the existing total budget across Gemini images
and model calls, retain uncertain reservations, and never create a second allowance.

The new required policy identity is a breaking peer change and advances the wire
protocol to V12. Persisted legacy OpenAI cohort history remains inspectable through
an explicit storage-only reader, preserving original manifest bytes, digests,
charges and result identities. That history cannot authorize new execution. A
fresh set may read checked historical originals but uses the current worker policy,
new disclosure and a new canary. No generic execution or recipient authority is
added beyond ADR 0092's explicitly disclosed task grant. Qualification is deferred
under the owner's cadence; this amendment does not claim a live Gemini planner
or migration pass before that checkpoint.

## Reusable recipes and planning efficiency amendment

The owner-authorized eight-hour implementation follows the bounded
[V9 specification](../../.codex/gia-generative-methods.md). It adds a method V2
artifact of literal text and declared scalar parameters, lowered to the admitted
image-service path. Existing V1 artifacts and digests remain valid. Exact prompts
and service execution context are checked before dispatch; host trials and
explicit saved evidence bind provider, model and reviewed adapter revision.
A changed context requires fresh qualification. No reference sharing is implied.

A plan may carry one checked region or method-load first action after ledger
admission. An explicit geometric fallback may follow valid empty text
segmentation. Existing source, protection, quota and Stop fences remain binding;
there is no arbitrary action language or publication authority. General Image V9
is a strict peer boundary with the specification's qualification obligations.

## Compute-only image sets amendment

**Withdrawn 2026-11-12.** The "Edit a Set" feature this amendment authorized was removed and its specification
deleted; saved Set records are purged from the Library on first use; see
[the harness reduction spec](../../.codex/gia-harness-reduction.md). Collections (ADR 0094) are unaffected. The text
below is kept as the record of what was authorized.

The owner-authorized image-set specification
admits a bounded explicitly selected raster set and one immutable saved method.
A canary precedes reuse, with fresh review and pixel checks per item. Distinct
compute bindings and closed cohort/method-task grants carry no active-document
authority, generic planning, file path or publication access. Aggregate broker
and browser reservations, durable uncertainty, local storage quotas and lifecycle
fences remain mandatory. V10 is the strict peer boundary for these grants.

Explicit Open Result creates a new raster document from an exact accepted row
after current lifecycle and digest checks; it never targets the active source.
Native compositions, region-required recipes, reference-rich sets, automatic
resending/export and Cloud backup are outside the initial pilot. Classified
provider failures preserve charges and recipient identity while disabling futile
image calls. The specification owns implementation and qualification obligations.


## Visual and method proof amendment — 2026-10-31

The owner-authorized method feature's real-image trial exposed a mixed-evidence
requirement: a blind visual critic cannot verify method creation or execution.
The [proof contract](../../.codex/gia-method-proof.md) uses general-image-v8 to
separate visible outcome requirements from the closed host obligations
method-tested and method-reused, each referencing visual criteria. Every method
requires an admitted typed plan. Project-method mode plans before candidates;
ordinary one-off work retains its fast path without method proof.

The critic receives visual criteria and the full goal under visual-evaluation
scope, never code, trial history or host proof claims. Host obligations derive
only from digest-bound current successful trials after claimed visual coverage.
Saving a tested method is independent of completing unrelated requirements.
Whole-task completion requires all current visual and host conditions.

Explicit local project retention may additionally store a tested source digest
in the host evidence summary. It carries no source pixels, handles, paths or
credentials and is never forwarded to the model. Different-source reuse requires
the same artifact plus fresh accepted evidence; same-source replay and
self-authored claims cannot establish it. Existing sharing, budgets, source and
protection checks, Stop, native Keep, history, project deletion and Forget fences
remain unchanged. Earlier peer versions require update and re-pairing.

## Expert method qualification amendment

The owner-authorized [qualification specification](../../.codex/gia-method-qualification.md)
requires decisive expert review of an unqualified method example and every new
set canary before automatic promotion. Qualification binds the exact artifact,
service context, visible requirement scope and reviewed source/candidate. Legacy
evidence remains readable; explicit human acceptance remains distinct. Routine
compatible reuse retains independent inexpensive review. Strict peerV11 carries
truthful review reasons; model text cannot waive the host minimum. Existing
budgets, Stop, lifecycle, checked publication and source fences remain unchanged.

## Efficient repair and failed-set handoff amendment — 2026-11-01

The owner-authorized [efficient repair continuation](../../.codex/gia-efficient-repair.md)
adds planner-only progress guidance and a pure action-specific affordability check
for mandatory method qualification before computation. Neither adds calls, reserves
funds, changes review evidence, nor widens any grant. Appearance-only guidance
distinguishes editable support from permission to change internal object identity.

An explicit Repair Individually gesture may read the checked original source of a
settled needs-repair or unresolved set item and open it as a new raster document.
The closed request binds the project lifecycle, set/item revision, source digests
and dimensions. It cannot open arbitrary paths or accept a current-tab substitute.
The browser returns the exact newly opened document witness and, when ready, its
genuine source capture. A successful open followed by failed or cancelled capture
retains an honest opened-document outcome; it does not undo or close user work.

The resulting ephemeral setup carries the unchanged goal and visual criteria,
plus bounded advisory method/failure context. Ordinary explicit Start supplies a
new individual task, current sharing choices and allowances. Opening starts no
provider call and grants no Keep authority. The old set row, compute grant and
charges remain unchanged. Stale lifecycle, revision, bytes or capture refuse.
Ready-result opening keeps its existing independent contract. Local receipts and
tests distinguish not-opened, opened-without-capture and ready-with-capture.

## Closed image-set localization amendment — implementation pending

The owner-authorized [implementation scope](../../.codex/gia-implementation-8h.md)
extends the finite image-set runner with the reusable localization form in ADR
0096. It supersedes the initial pilot's exclusion of region-required recipes only
for source-only method V3 with a frozen closed SAM preparation. References,
native compositions, general region endpoints and arbitrary planning remain
outside the set grant. The manifest retains the original invocation; a separate
worker-issued preparation binds a fresh effective mask and resolved invocation
before exact execution. Source/model/method substitutions and incomplete target
discovery refuse before paid image work.

The canary exposes current target support before explicit continuation. Every
item still needs independent review and browser/worker preservation checks.
Stop, original deadlines, aggregate reservations, durable uncertainty, quotas,
project lifecycle and new-document result opening retain their existing fences.
The closed operation advances the peer protocol beyond V12; prior peers require
update rather than receiving inferred compatibility. Old history remains readable
without rewriting its identities. This is prospective implementation scope, not
runtime or large-batch qualification.

## Representative selection amendment — implementation pending

**Withdrawn 2026-11-12** with the image sets above. Its contact-sheet and decision contract survives only inside a
collection's optional sample trial, which ADR 0094's sampled-trial amendment governs.

The owner-authorized [selection scope](../../.codex/gia-representative-selection.md)
permits one closed parent-level model call after explicit image-set submission
and before any child execution. The manifest freezes a first-photo or
representative policy, exact membership/method/invocations, deterministic preview
sheet identity, sharing, routing and aggregate allowances. Representative
selection receives only disclosed previews and declarative task/method context;
it cannot produce executable proposals or create a general task grant.

Journaled conservative reservation consumes the same parent model and combined
allowances. The issued selection receipt binds the exact chosen member, preview
input and policy. All canary, expert-review and continuation checks use that
member. Advisory grouping cannot remove members, modify methods or skip review.
Conclusive unsupported selection may record the specified first-item fallback;
transport/accounting uncertainty or Stop blocks child execution and retains its
reservation. Reload cannot restore selection or execution authority. Existing
set limits remain fixed; collection orchestration remains outside this amendment.
Implementation and visual/cost qualification remain pending.


## Prepared reference method amendment

The [bounded V4 scope](../../.codex/gia-prepared-reference-methods.md) governs this
implementation. The closed V4 method may use one explicitly admitted reference with fresh source SAM support in isolated Python. Definition/evidence compatibility precedes live enabling; actual reference-bound review is required for qualification, and changed reference content requires fresh validation. Existing explicit sharing, save, limits and publication checks remain.


## Accepted CURRENT image-service input — implementation pending

The owner-authorized [working-input contract](../../.codex/gia-current-candidate-image-input.md)
extends ordinary one-off image-service input to a host-selected current accepted
worker-produced candidate. This is an explicit provenance extension, not arbitrary
asset admission. Original task source/protection and sharing/recipient/allowance
remain authoritative. Node-issued protected-output and actual canonical CriticV2
acceptance records establish private output eligibility. The trusted host selects
its actual current incumbent under existing strict-coverage and method-proof rules;
Node retains the exact active host selection through one-use activation with a
strictly increasing selection revision and random activation ID. Latest acceptance
is audit-only: a newer tie or nonsuperset acceptance does not invalidate an older
eligible host incumbent or count as progress. After-await host generation/currentness
checks remain mandatory. Activation binds exact pixels, intent/scope and service
context. Model candidate IDs, asserted acceptance, arbitrary preview
pairings and serialized history cannot mint this authority.

Output preserves CURRENT outside the permitted edit and ORIGINAL outside original
task permission, with original alpha and protected content exact. The first slice
uses the original task-wide/user mask and rejects region handles against changed
working pixels. No new methods, cohorts, collections, recipients, budgets, native
publication or file authority are granted. Stop/currentness revocation, independent
review, browser-owned Keep and Undo remain mandatory. Qualification is pending.

Accepted eligibility retains complete bounded output/review metadata under the
existing 24-model-call task ceiling, separately from six transient candidates.
No candidate RGBA is retained. Active activation and consumed-input lineage pin
required metadata; transient eviction cannot erase the retained incumbent's proof.
Consumption issues a private one-use execution token; output registration requires
that exact consumed-parent token rather than the selection current at settlement.
Failure/finally disposes the token without inventing a replacement input lineage.
Stop, epoch/scope/source/protection/service changes and retirement revoke authority;
stored history cannot restore it.


## Direct ordinary generative review — implementation pending

The root-approved [qualification routing amendment](../../.codex/gia-method-qualification.md#ordinary-generative-review-amendment--implementation-pending)
routes ordinary one-off actual imageEdit candidates with preview sharing and no
pending method directly to the existing expert critic, reason `generative-review`.
It does not add a routine-first/expert-second vote or cheap fallback. Qualified
method reuse and other review routes remain unchanged. A pure capability/slot/
affordability preflight must succeed before paid generation, with authoritative
reservations and currentness rechecked at dispatch. Same budgets, finite review
limits, recipient, Stop, review privacy and publication boundaries apply.

The feature negotiates an explicit V13 capability; peer version alone never enables
it. A three-pair CriticV2 diagnostic, including an expert-corrected chair miss,
motivates this bounded route. It proves no general reviewer accuracy, speed or cost
advantage. Broad composable tools and economical routing remain the owner's design
direction, not a claim that the wider architecture is implemented or qualified.


## Canonically reviewed REVISE image repair — implementation pending

The owner-authorized [reviewed REPAIR contract](../../.codex/gia-reviewed-repair-image-input.md)
adds a separate one-off image-service input for an actual worker-produced output
whose latest private canonical CriticV2 disposition is REVISE. This explicitly
extends input provenance beyond accepted CURRENT without weakening its acceptance
policy. Host selection of a repair preview does not promote it to incumbent,
qualify a method or issue native authority. Model candidate IDs, arbitrary PNGs,
asserted verdicts and serialized history cannot establish REPAIR eligibility.

A private Node record binds exact output/review/scope and latest per-output
disposition. One-use host activation binds the actual selected repair preview,
monotonic selection and exact inherited parent footprint, original permission
and service context. New disposition, stale selection, intent/source/protection/
recipient changes, Stop/expiry or accounting uncertainty revoke/fence authority.
Actual consumed-input lineage, not selection at settlement, gates output
registration. CURRENT remains its separate accepted-output/host-incumbent branch.

Both browser and worker preserve the REPAIR parent outside its actual registered
footprint and ORIGINAL outside original permission, with original alpha exact.
No diff-derived mask, new region override, whole-image fallback or copied mask
history widens support. Change/no-op is measured against the repair parent;
requirements receive fresh independent final review before existing Keep/Undo.

The new form requires explicit V13 feature capability/readers; version alone is
insufficient. Existing original/CURRENT bytes, task recipients/consent, deadline,
call/review limits, reservations and conservative uncertain-spend fences remain.
No new budget, automatic retry, provider fallback, method/cohort/collection/native
or file/export authority is admitted. Root indexes and integrates the contract
before source implementation. Runtime qualification and live result proof remain
pending and are not established by this amendment.


REPAIR status advertisement is exact query opt-in:
`GET /v1/status?features=general-image-repair-input-v1`. Only one exact features
value enables repairInput; duplicate, unknown or mixed values use legacy shape.
Plain status strips repairInput even when backend status contains it. Older
pathname-routed workers ignore the query and return valid legacy status, allowing
ordinary features while the new client marks REPAIR update-required. No header,
CORS relaxation, parser weakening or global version bump is introduced. Critic
receipt negotiation still separately requires repairReviewVersion.

## Parent-aware continuation evidence — locally qualified

The owner-authorized [continuation review contract](../../.codex/gia-continuation-review.md)
adds an actual lineage-verified input parent to ordinary CURRENT/REPAIR child
criticism. Original identity and goal-relative parent context remain independent
obligations; unsuccessful parent defects and intended changes are not frozen.
Existing output grammar, sharing, pixel/candidate bounds, Stop and native authority
remain unchanged. This is additional evidence, not automatic mask refinement.

The separate [image-response diagnostic contract](../../.codex/gia-image-response-diagnostics.md)
provides bounded reasons for local provider-response refusal through request-local
opt-in. It preserves legacy failures, exact admission and all paid reservation and
CURRENT/REPAIR fencing rules. Focused integrated qualification and the matched
agentic artifact passed at production revision `dd97cb2a`, with a test/docs-only
closure at `19d7a4b11`. Actual image efficacy remains separate evidence.

## Reviewed local repair integration — locally qualified

The owner-authorized [local integration contract](../../.codex/gia-local-repair-integration.md)
extends ordinary isolated Python input with a canonically reviewed REVISE
proposal and its actual retained input parent. It reuses private repair
eligibility and adds a distinct one-use local consumer. The host and registry,
not model text or stored history, bind the exact pair and inherited footprint.
An ORIGINAL parent is the immutable admitted source, never a recapture. A
registered parent must remain live and match the proposal's actual ancestry.

No new image call is required. Local capacity and mandatory expert-review
capacity gate execution independently from image-service affordability. Existing
task sharing, source/protection, input-pixel/wire/candidate limits, deadline,
Stop, uncertainty and native Keep/Undo fences remain mandatory. Output preserves
the parent outside its inherited footprint, ORIGINAL outside original task
permission and ORIGINAL alpha. Canonical continuation review and image-derived
expert review apply to the composed final; a Python last step cannot downgrade
review. Generic Python ancestry and unreviewed intermediate use remain excluded.

This is a negotiated provenance extension of existing task-selected local
compute. It grants no new native/SAM, method, cohort, collection, filesystem,
publication, recipient or budget authority. Focused source qualification,
independent source review and a matched agentic artifact passed at production
`c102ba261` with checker policy `2fa020110`. Real model choice, live editor
execution and reusable-method proof remain separate; external-runner image
success does not establish them.

## Accepted working-image regional Python — implementation pending

The owner-authorized [CURRENT region contract](../../.codex/gia-current-region-input.md)
admits ordinary isolated Python over an actual accepted working raster and a
region freshly bound to that raster. A negotiated purpose-bound host input,
private canonical acceptance and current selection establish eligibility; model
text and serialized history do not. The service supplies the verified CURRENT
as the existing runner source and its region intersected with original permission
as the mask. Original task source and protection remain independently authoritative.

The result retains CURRENT outside effective support, ORIGINAL outside original
permission and original alpha. A private one-use execution record binds the
actual parent, region and output registration. Independent canonical parent
criticism and image-derived expert review apply before ordinary Keep/Undo.
Missing lineage cannot fall back to original-only review. Existing task budgets,
sharing, wire/pixel/candidate limits, Stop and uncertainty fences remain unchanged.
Saved methods, REPAIR segmentation, native compositions, image-service regional
continuation, cohorts and collections are excluded from this initial extension.

## Ordinary inspection and review capacity — implementation pending

The owner-authorized [live repair follow-up](../../.codex/gia-local-repair-integration.md#ordinary-review-capacity-after-a-real-local-repair)
captures eight read-only inspection requests for new ordinary tasks while keeping
all per-request, retained-view, wire and canonical-parent evidence bounds. Existing
tasks retain their admitted limits and consumed counters. Conservative hints of
at most four preserve old worker compatibility; finite/cohort/collection review
policies retain their independent inspection rules.

Ordinary expert calls use the shared 24-model-call and full financial admission
instead of an additional ordinary expert subquota. Separate per-version and
finite-child qualification limits remain unchanged. More expensive routes can
consume more of the existing allowance; no total budget, recipient, sharing,
publication or mask authority increases. Accurate uncertainty copy preserves
independent review rather than converting insufficient evidence into acceptance.

## Private intermediate lifecycle amendment — research implementation

**Withdrawn 2026-11-12.** The private-intermediate feature this amendment authorized was removed; see [the harness reduction spec](../../.codex/gia-harness-reduction.md). The text below is kept as the record of what was authorized; its specifications were deleted with the feature.

The owner-authorized private intermediate scope
adds a host-only source-bound lifecycle for separately admitted auxiliary image
computation. The initial slice exposes inert contracts to the Node research
consumer, not new ordinary proposal-union members. Planned closed preparation,
use-review and consumption actions remain unavailable until their runtime and
intake wiring is complete.

A live private registry alone issues artifact and review identities. It retains
one artifact within existing resource limits and binds task, intent, original
source, dimensions, auxiliary envelope, final support, recipient and expiry.
Review binds exact artifact pixels, downstream requirements, final support and
composition-program digest. Usable means usable for that one downstream purpose,
not accepted as a final image. Rejected or uncertain review cannot authorize
consumption. Changed use requires fresh independent review within the same two
review limit; it does not refresh generation or spending allowances.

Consumption claims its exact live usable token before asynchronous work and
injects the retained bytes into the existing isolated Python runtime. The artifact
cannot become a candidate, previous-candidate, accepted CURRENT, saved method or
publication resource. Only a hard-valid final result may enter the existing
candidate path, with image-derived ancestry, original charge and fresh independent
expert review. Explicit Keep remains the sole publication gesture. Final review
must examine every source-visible object intersecting the final support and its
joins, rather than assuming the named target exhausts the preserved content.

Each stage has a separate bounded request and scheduler permit. Stop, changed
source/intent, expiry, disposal or cleanup uncertainty revoke handles and reject
late outcomes; consumed or uncertain tokens cannot be replayed. Retained pixel
resources are released at retirement while bounded nonpixel accounting facts
survive as appropriate to the caller's existing journal. Restart cannot restore
execution authority from serialized contracts or research receipts.


## Optional same-task image variants amendment — 2026-11-03

Accepted for implementation under the owner's instruction to add bounded parallel
image work. This amendment authorizes the closed same-task variant operation
before implementation; it does not certify implementation, provider execution,
visual improvement or best-of-N economics. The earlier ordered-turn rule retains
one controller turn and one task lease; only the admitted remote image sends
inside this operation may overlap. [ADR 0090](0090-general-image-compute-worker.md)
retains the worker boundary and [ADR 0092](0092-general-image-services.md) retains
recipient, sharing and financial authority.

A separately negotiated optional capability permits one planner proposal for two
or three differentiated image-edit prompts over the same immutable task ORIGINAL
and original permission mask, within the existing ordinary task grant. Single
image-edit remains available and unchanged; tasks are not automatically forked.
Missing capability or insufficient admission refuses the variant operation without
silently issuing serial edits or creating child tasks. CURRENT, REPAIR, references,
methods, cohorts, collections, intermediate artifacts and per-arm regions are
outside this initial operation. Model text cannot select a different source,
recipient, mask, allowance, task identity or concurrency policy.

The browser and worker independently require all proposed image-call slots and
full ceilings, each variant's initial canonical expert-review capacity, one
restricted selector call/ceiling, candidate slots, aggregate pixel/retained-byte
and exact projected wire bounds before the
first send. Reservations are aggregate and atomic against existing task/assignment
allowances; transfer into actual per-arm calls cannot double count or refund an
uncertain send. Admission discloses variant count and full image/review/selector bound,
without promising improvement. Remaining call, financial, deadline, queue, wire,
pixel and candidate limits are not raised. Review inspections or malformed-response
handling still consume remaining existing capacity and may leave a result
unreviewed. A larger source that cannot fit continues through ordinary single edit.

One task FIFO lease freezes source, mask, intent, policy, recipient and deadline.
Each admitted arm acquires the existing image resource pool independently; the
outer operation never holds an image slot while waiting for its own arms. Unrelated
tasks remain schedulable. Per-arm host identities, dispatch state, ceilings,
outcomes and output proofs stay distinct. No first-arrival or first-failure winner
is chosen. Failures preserve usable siblings but add neither automatic retries nor
replacement arms. Only proven not-sent work can release its reservation; sent or
unknown work retains conservative accounting. Output validation and registration
are serialized after remote settlement against the exact original binding.

All hard-valid changed variants receive the existing independent canonical expert
review before a choice barrier. Critics see the full task goal/current requirements
and their own admitted evidence, without author prompts, programs, sibling
verdicts or selection rankings. Recording one verdict cannot select, promote
CURRENT, finish the task or publish while siblings remain unsettled. A failed,
uncertain, stale or unreviewed result cannot become eligible by comparison.

When at least two variants are hard-valid, current-intent and canonically accepted,
one restricted planner selector call may choose an issued batch alias or none.
It receives shuffled individual candidate views, the full task goal/current
requirements and actual review coverage, without author prompts, submitted order,
model attribution or costs. Aliases bind exact retained current proofs; neither
provider text nor ranking can make a failed/unreviewed result eligible. Selection
is a preference among accepted results, grants no acceptance and makes no
automatic best-of quality claim. The one selector spends its pre-held call and
ceiling under the same disclosed model recipient/policy and sharing choices.
Zero or one eligible result uses no paid selector and releases its unused future
selector hold; one eligible result can enter the existing guarded selection path.
No eligible result yields an honest partial/all-failed outcome. Invalid, unknown
or none choice retains an honest partial outcome, reviewable artifacts and any
prior valid incumbent, without a hidden paid retry or ordinal fallback. Sent or
unknown selector charges remain conservatively held.

Existing strict incumbent coverage/progress and accepted-CURRENT promotion rules
remain mandatory; a same-coverage preference is not proof of progress. Selection
commits only after final task/source/intent/pixel/proof currentness checks. Explicit
Keep and native currentness/history checks remain the only publication path.

Stop, expiry, changed source/intent, steering, disposal or service shutdown revoke
the entire batch, stop queued arms and drain every dispatched arm before releasing
the task lease/resources. Late results cannot register actionable output, change
selection or revive review authority. Partial failures and unknown charges remain
factual outcomes; reload cannot restore the operation from metadata or receipts.
Generated code remains isolated, credentials stay outside compute containers, and
there is no new source, sharing, recipient, spending, file/export, native or
publication authority. Implementation status and deferred source/runtime/browser,
Stop/drain and inspected-image qualification belong in PLAN.md and its bounded
implementation spec. Earlier custom parallel-image experiments do not qualify
this ordinary-task path.


## Delivery identity gate (DG2)

The paired product host probes `GET /v1/delivery-gate/status` independently of the
ordered worker-status feature negotiation. Its `general-image-delivery-gate-v1`
response carries `ready`, `segmentation` (`sam3.1-multiplex` or `null`), and
`gateVersion`. Readiness means the native segment method is installed, not that
warmup has finished. An authenticated older worker answers an exact
`404 {code: "not-found"}` refusal; that response and a strictly valid `ready:false`
status preserve the existing ungated behavior. Malformed status, server errors,
disconnects and timeouts refuse pairing before a controller is created, with a
retryable identity-check reason. Retrying pairing performs a fresh capability
check. Caller aborts propagate instead of selecting compatibility behavior.

`POST /v1/delivery-gate/prepare` sends only the source and additive product prompts.
The worker always includes the frozen product prompts and `person`, admits masks
with fixed score/area/deduplication rules, and retains source bytes and masks in a
bounded least-recently-used cache. `POST /v1/delivery-gate/evaluate` sends only the
candidate, opaque source/prompt digests and at most one alpha8 target. At least
half of an instance must overlap the target to exempt its hue/identity check.
The wire carries no thresholds or rule switches. These host-only operations use
the native scheduler and never spend planner region operations or register model
region handles. They may run without a live task grant; task cancellation still
aborts in-flight work and revokes the grant. An unintentional gate-fetch
disconnect or client timeout cancels only that request, preserving the live task
grant and its intermediate resources while releasing the native scheduler slot.
Other routes retain their existing disconnect behavior.

Transport, timeout, abort, invalid result and unavailable preparation fail closed.
An unsettled result also fails a delivery decision. A successful segmentation
with no admitted masks is different: the checks are unmeasured and pass. Product
lettering remains measurement-only, and collateral regions are not evaluated.

The product host sets `deliveryPolicy.gateVetoesAccept` when the capability is
ready. It awaits the gate before settling reviews, downgrades failing accepts to
ordinary revise outcomes, filters minor delivery, and records the actual gate in
delivery receipts. Best effort and relaxed accept use the same result. Pending
reviews recheck intent after the await; disposal aborts the browser gate lifetime.
The controller retains each raster's result for its lifetime, so a transient
worker failure fails that raster for the remainder of the task. Human Keep of an
explicitly selected candidate remains a separate action.

The flag defaults off and the research runner does not set it. Its delivery and
offline replay semantics and the shared deterministic gate modules are unchanged.
Products outside the frozen prompt domain that no supplied prompt detects remain
unmeasured. An unmarked whole-frame product recolor can be vetoed deliberately;
this gate favors preserving detected identity over delivering such a result.
