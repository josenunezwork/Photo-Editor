# Eight-Hour Image Harness Implementation

## Owner cadence and baseline

Implementation phase: 2026-11-01 16:57 UTC to approximately 2026-11-02 00:57 UTC.
The owner explicitly requests less testing now, many parallel Sol — latest lanes,
and broad testing around eight hours later. Write regression coverage but defer
suite execution and verify:quick. WIP commits stay in isolated worktrees and this
integration branch; qualified main retains the previous executable source.

Baseline production is 6bf3cdd66; continuation notes are on main48a26791a. Original
cumulative caps remain $100 OpenAI and $50 Gemini. Retained reservations at phase
start are $97.06 / $16.50, leaving $2.94 / $33.50; no resets or refunds. Paid API
calls were initially paused during implementation. On 2026-11-01 the owner clarified
that only long code/browser test suites should wait; real-image API experiments
may continue in parallel. A sole experiment owner now reconciles the original
ledgers and uses qualified existing source/cache within remaining caps. New API
work does not qualify the untested implementation. Model/catalog/documentation
reads may be performed without exposing credentials. Source/recipient/Stop/Undo/protection
boundaries remain mandatory despite the test deferral.

## Accepted independent packages

1. Mask coverage/completeness guidance and truthful service availability: governed
   by gia-mask-coverage-availability.md; WIP commits already integrated, untested.
2. Failed invocation equivalence: composition and image-service named parameters
   and reference identities compare in canonical name order only for repeat-failure
   suppression. Keep wire/proof digests and Python ordering semantics unchanged.
3. Automatic method selection: filter known unavailable structural inputs before
   the top-eight truncation, leaving unknown capability and manual selection alone.
   One reference may satisfy multiple named slots; semantic excludes remain hints.
4. Fresh subset set creation: read explicitly selected retained originals through
   currentness-checked issued inputs, retain original parameters/goal as drafts,
   choose a method and obtain a fresh project ticket/grant/disclosure/canary. Never
   resume an old execution grant, carry acceptance or charges into fresh authority,
   mutate old outcomes, or silently delete sets to bypass quota.
5. Batch review: state counts/filters and selected-item full-size source/result
   inspection. Use checked retained-result readers and release object URLs. Failed
   candidates are not stored; show failed original/reason without inventing output.
6. Recovery UI: show current task blockers separately from candidate critique,
   expose a retained incumbent using existing selection, and provide explicit
   original-goal draft filling for clarification. Submission/continuation remain
   existing user actions; no automatic answers, retries or capability changes.
7. Optional Gemini planner/critic: prepare a single fixed planner recipient per
   worker, selected before pairing, with OpenAI default unchanged and independent
   image-provider selection. First bind provider+adapter revision into routing
   policy identity. Extract a shared admitted proposal contract, add a separate
   documented/priced Gemini adapter, then launcher integration. No cross-recipient
   fallback or mixed-provider stages. Amend ADR0093 to reflect the bounded option;
   ADR0092 task sharing/recipient and budget constraints continue to apply. Unknown
   model, price or usage semantics must disable readiness. Paid trials await a
   separately reviewed cumulative Gemini model ledger within the original $50.

## Ownership and integration

Each package gets an isolated worktree and explicit sole ownership. Cohort store
and UI lanes agree one checked subset interface; only the UI lane edits CohortTask.
Only the recovery lane edits GeneralImageTaskPanel. Provider contract extraction
follows the completed guidance commit; policy identity owns type/parser surfaces;
Gemini adapter owns new Node modules; launcher integration follows their public
interfaces. Root owns specs, ADR amendment, CHANGELOG, integration and final
qualification. No broad staging, unrelated cleanup or tests masquerading as proof.

## Qualification boundary

All implementation remains WIP until the deferred combined pass. Capture changes,
write meaningful regression cases, and perform read-only reviews while building.
At the deferred checkpoint freeze the combined source, run the unchanged landing
gate and relevant new browser/provider checks, inspect real outputs only within
remaining caps, boot actual main after qualification, and report unresolved limits.
The prior external harness lineage branch is implemented but lacks a fresh live
repaired-candidate Keep/Undo/Redo proof; do not silently call that gap closed.


## Accepted compatibility follow-up

Mandatory planner identity would otherwise reject old persisted cohort policies.
Add a storage-only discriminated legacy reader, preserve original manifest/digest
bytes and labels, and prohibit old policy use in any live admission. Historical
originals/results and fresh subset intake stay readable. Bump peer protocol V11 to
V12 so old peers use the existing update-required path; storage version and digest
domain remain unchanged. No retrospective adapter revision or Gemini recipient is
invented. This follow-up is part of the provider package, not optional cleanup.


## Accepted method-learning package

Add bounded observations bound to an exact method content digest. They remain
advisory and can never issue qualification, satisfy tested/reused proof, widen
capabilities or block materially different invocations by themselves. Assignment
observations capture host-derived outcome/reason/conditions and bounded local
critic summary. Populate the existing latest-trial summary UI.

Persist at most four observations only through an explicit action on an existing
qualified saved method, with the same project incarnation/currentness fences.
Keep original method/qualification/evidence/provenance bytes unchanged. An optional
sidecar on the existing row avoids a new row kind or store migration; malformed
sidecars must not destroy readable legacy definitions. Removing observations is
explicit and does not remove qualification.

For this first cut, external planner projection contains only bounded host-derived
structural facts and outcome codes for explicitly selected method versions. Never
send stored free-text summaries, requirement text, raw directions, source/reference
pixel digests, receipts or opaque scope fingerprints through this new field.
Critics receive no learning observations. Free-text remains local, inert and
inspectable. Do not introduce another sharing assumption while this implementation
is unqualified. Shared contract instructions identify the structured projection
as advisory data, not executable rules or capability evidence.

Partition: core observation/types/parser/projection; assignment runtime capture
and planner context; Library optional-sidecar transactions; existing Methods UI
inspection/explicit retain/remove. Core owns methodTypes and request/parser fields;
runtime owns generalImageMethods/controller; Library owns methodLibrary; UI owns
GeneralImageMethods components. Root reconciles integration and docs. Deferred
regressions cover exact-version/privacy/proof separation, project deletion races,
unsaved-method refusal and unchanged qualification bytes.

## Accepted reusable SAM preparation package

The next implementation slice makes target localization part of an immutable
reusable method, so fresh images do not require carried or manually recreated
region handles. Method schema V3 adds one closed SAM text preparation recipe to
source-only Python or image-service artifacts. Native compositions and reference
slots remain outside this slice. Existing V1/V2 bytes, digests and saved evidence
retain their meaning; no prior example certifies a newly added preparation.

The recipe binds an advertised ready model, checkpoint digest and execution
revision; bounded literal/scalar query parts render at most 120 characters.
An exactly-one or all-complete match policy consumes a complete SAM instance
census of at most four masks. Zero, ambiguous, truncated, inconsistent or empty
results refuse before paid generation. One text segmentation, at most one union
and at most one inversion spend existing region operations; inversion remains
intersected with the task's original allowed area. There is no inferred box
fallback, general region action list, download or host-code authority.

Ordinary single-image trials and closed image-set execution use the same checked
preparation. Qualification must bind actual preparation and execution on the
reviewed source, rather than accepting an unused recipe. The frozen original
invocation carries parameters but no task handle; a worker-issued preparation
receipt binds its digest to the resolved invocation, current source/task/model,
method, effective mask and allowed-area context. Only that exact resolved
invocation may execute. Region handles and masks are never reused across items.

Image sets gain a distinct closed prepare-item operation, not the ordinary
region endpoint or general planner. An item moves through admitted, preparing,
prepared, executing, reviewing and terminal states under its original deadline,
Stop and aggregate allowances. Browser and worker independently enforce mask
protection and alpha preservation; critics receive current evidence only. The
first-photo review includes target support before explicit continuation. Retain
compact preparation provenance and an optional quota-counted overlay thumbnail,
not every full mask. Existing set membership, pixel, byte and concurrency limits
stay fixed; this does not qualify 500-image unattended execution.

The wire advances past V12 for this new closed operation. Old peers require an
update. Storage readers preserve old methods and cohorts; handling V3 records on
rollback must fail closed without destroying historical data. Root amends ADRs
0093 and 0096 before implementation. Contracts own method/region/cohort types,
parsers and clients; worker owns service and broker state; runtime owns ordinary
trial preparation and finite item runners; data owns provenance/quota storage;
UI owns canary and per-item inspection. No overlapping writers share a checkout.

Regression source is written now; execution waits for the deferred checkpoint.
Cover model/source/handle substitution, incomplete census, duplicate preparation,
Stop at every await, no paid call on localization failure, immutable old digests,
fresh qualification, protected pixels, canary gating and source-only compatibility.

## Accepted representative-selection follow-up

After the reusable SAM contract stabilizes, implement
[contact-sheet representative selection](gia-representative-selection.md). One
closed routine-model call after explicit submission chooses among frozen set
members under the same parent allowance. It precedes child admission, changes
no membership or method and carries no general planner authority. Advisory groups
and outliers never waive individual review. Keep the first-photo policy and
legacy manifest bytes. The intended benefit is a more informative canary; cost
and visual-selection improvements remain unproven until deferred evaluation.

## Expanded parallel implementation lanes

The owner explicitly requested more concurrent Sol implementation. Independent
packages may proceed beside representative selection, each in its own worktree:

- Task performance presentation derives factual stage counts, recorded elapsed
  intervals and reserved/observed costs from existing local journals and receipts.
  Missing timing stays unknown; reservations are not invoices. No extra provider
  requests or persistent analytics are introduced.
- Method compatibility inspection explains existing structural eligibility using
  the same checks as retrieval. It cannot promote qualification, weaken missing
  input gates or silently change a manual selection.
- Local candidate comparison gains an accessible enlarged preview and source/
  result comparison. It uses already retained images, labels preview resolution
  honestly, releases object URLs and carries no mutation or sharing authority.
- Recovery presentation maps existing closed host failure reasons to actionable
  next steps, without automatic retry, new grants, provider switching, budget
  resets or forwarding raw provider errors.
- The Node launcher may explicitly use the already installed local login-session
  credential cache for the Photo Editor profile. Environment credentials remain
  the default. Only required aliases are requested; no Keychain lookup, shared-key
  fallback, secret logging, credential persistence or browser credential path is
  added. Missing cache setup refuses with a sanitized explanation.

Separate read-only design lanes examine bounded native-SAM caching, scheduler
efficiency, autonomous exception repair and the reserved collection milestone.
They must identify concrete implementation seams and authority changes before any
code is admitted; no broad execution or collection grant follows from a design.
All existing testing deferral, cumulative budgets and isolated-main rules apply.

## Accepted core efficiency and collection work

Implement [streaming collections](gia-collections.md) under the newly accepted
scheduled ADR0094; it is prospective source work with release quality gates still
open. Independent core work separates one sandbox CPU slot from one shared native
SAM slot while preserving per-task sequencing and cleanup fences. Replace task
promise chains with physically removable bounded abortable FIFO waiters. Native
readiness becomes a snapshot of worker-owned initialization, so an HTTP status
cancellation cannot kill unrelated inference. Keep model/image caps unchanged
until measured evidence justifies tuning; do not enlarge 48 MiB request admission
blindly. The sole service writer integrates these separately owned helpers.

A separate native optimization may transfer SAM detection scores to CPU once
before Python sorting, eliminating repeated scalar synchronization while retaining
the exact census, order, thresholds and mask algorithm. Native output parity and
measured speed remain deferred. Task-local support memoization is admitted by gia-sam-support-reuse.md with fresh
execution proof and unchanged logical charges. Collection-only numeric parameter repair is admitted by
gia-collection-parameter-repair.md inside one live attempt and its initial hold.

## Implementation checkpoints and deferred external setup

The representative-selection pipeline and expanded comparison/compatibility/
performance/recovery surfaces are integrated as WIP. Source review closed the V3
support-inspection, legacy-alpha and failed-provenance findings. A later selection
accounting finding now retains known overage in full. These are source-review
closures only; no execution qualification has occurred during the deferral.

The optional ready-only credential flag requires a protocol absent from the
currently running installed helper. Its staged implementation is in
`/private/tmp/photo-editor-session-cache-ready-only-20261101`; installed files and
daemon remain untouched. Qualify both sides before installation. The new client
against the old daemon refuses safely. Restart loses in-memory entries and any
warmup remains a separate existing operator workflow; no key dump or file
migration is authorized or implemented. Existing live-test credential reuse is
unchanged.

The staged external Gemini planner harness remains uninstalled at
`/private/tmp/photo-editor-gemini-planner-harness-20261101`. It now scopes the
representative model call through the same typed context and original cumulative
ledgers. No model ledger was bootstrapped and no paid request was made in this
implementation phase. Shared-ledger admission and output-shape fixes were
reviewed in source; live provider and migration proof remain deferred.

## Expanded implementation integration

The collection runtime, closed worker/broker, durable journal, source intake,
checked browser delivery and lazy user surface are integrated on the isolated
branch. The additive v8 compatibility precursor is committed separately from
feature writes. Collection persistence transactions are split among a sole
facade owner and isolated record, read-proof and delivery-proof specialists.
No database upgrade or collection run has executed.

SAM support reuse now has distinct live accounting, private origin verification,
fresh one-use receipts and a checked logical-operation callback. Saved model
identity remains unchanged. Historical method proof is read structurally through
the existing checked Library record; it never becomes current preparation
authority. Source review found and fixed compatibility and asynchronous-lineage
issues, plus collection delivery contention and partial-resume status. Execution
proof remains deferred.

The draft [workflow guide](../docs/manual/general-image-editing.md) describes the
implemented paths while explicitly identifying pending qualification. Neither
source review nor this documentation establishes 500-photo quality or speed.

## Numeric-repair integration and external guard staging

The optional one-adjustment collection path is integrated as WIP across contracts,
provider, worker, runtime, compact metadata persistence and UI. A private variant
stays inside one original attempt and deadline; the initial shared hold funds the
whole possible sequence. Independent source review found no reopened-attempt or
parent allowance bypass. Eligibility now excludes fixed numeric controls, and live
admission refuses per-item holds above the existing request envelope without
clamping allowances or changing historical manifest parsing. Known token overages now retain accounting evidence without accepting
invalid model decisions. No source review establishes execution or visual quality.

The derivative external guard is staged, uninstalled, at
`/private/tmp/photo-editor-gemini-numeric-repair-harness-20261101`. It scopes numeric
proposals through the same original cumulative Gemini/OpenAI ledgers and requires
the ready-only credential protocol. The installed old helper lacks that protocol,
and the staged worker still requires separate collection-journal integration. No
actual ledger bootstrap, credential migration, helper restart or paid call has run.
Qualification must resolve those explicit prerequisites without resetting holds.


## Sampled collection trial implementation wave

The [sampled trial scope](gia-collection-sample-trial.md) is admitted at 882b377fc.
Eight parallel Sol owners now cover contracts, provider primitives, source sample
preparation, durable broker/journal accounting, service integration, persistence,
runtime and UI. Each writes a separate checkout. The existing data owner may
partition record, read-proof and accounting work into separate leaf checkouts.

First-eligible remains the default. The optional initial choice compares two to
twelve unique sources within twelve summed megapixels, then issues one immutable
trial selection under the original collection allowance. Pending selection carries
no executable provisional trial; uncertainty retains its hold and blocks further
work. Every processed image still receives fresh independent review. This wave is
source implementation only and carries no demonstrated selection-quality claim.


## Additional independent implementation

The native Color Balance contract and canvas mapping are integrated with a narrow
source review reporting no confirmed findings. The engine math is unchanged;
visual quality, protected pixels and runtime behavior still require qualification.

The [fixed shared PNG reference scope](gia-collection-shared-reference.md) is
integrated across contracts, browser preparation, worker registry/broker/service,
Library storage, runtime and UI. This supplies an exact PNG to every declared
reference slot of a compatible saved V1 Python method. It does not establish
automatic localization or expand image-service or SAM V3 method authority.


## Sample integration checkpoint and learning bridge

Sample selection is integrated through UI and persistence. Independent source
review found and corrected accounted-uncertainty dispatch shape, selected-canary
numeric-repair context, selection-plus-trial budget headroom, saved-history copy
and the browser's prior blocked-cost floor. These are source corrections, not
executed results. No contact-sheet quality or collection performance claim follows.

The shared-reference path is integrated, including atomic quota reservation before
copying reference bytes, private reads, exact epoch registration before children,
and mandatory reference-aware critique. A delivered trial photo retains its
review pixels until durable Continue; delivery alone does not consume the review.

The checked learning bridge is also integrated through its collection consumer:
method-independent census, explicit source choice, lazy exact-owner publication,
ordinary explicit Start and proof-checked Save Method, then Back to Collection
with the draft retained. Returning refreshes saved methods without starting work.
The bridge transfers neither task grants nor method qualification.

The [compact original Python transport](gia-collection-compact-execution.md) is
integrated across contracts, broker, service and runtime. It derives the original
request from admitted worker inputs and enters the same execution dispatcher.
Route choice freezes before dispatch; uncertainty never falls back or repeats.
Source review is separate from the still-deferred execution and traffic evidence.

At the 20:38 UTC checkpoint, the integration tree is clean at 485c28c20 and main
remains at 48a26791a. The unchanged qualified source is still 6bf3cdd66. Combined
reference data/UI and compact execution source reviews are in progress; all
execution checks remain deferred. The external provider harness is being prepared
in another uninstalled derivative for collection journal and selection support.
No installed credential helper or actual campaign ledger is changed.


## Collection operator workflow follow-up

Admit the bounded individual-edit and retained-review-sheet scopes above. Separate
owners cover checked source, canvas, host/panel, collection UI, preview persistence
and paged rendering. An independent progress slice uses existing snapshot facts
only: event-driven refresh after reservation, visible pinned recipients, accounted
total including current holds, and no invented ETA or currently-running model.
The same controller owner fixes Resume for a retained uncontinued trial when no
unattempted members remain. The UI must not require source reattachment merely to
return to that trial review. No fresh work, budget or automatic Continue follows.
All execution and qualification remain deferred.


## External collection harness checkpoint

A further uninstalled derivative now exists at
`/private/tmp/photo-editor-gemini-collection-harness-20261101`, against the frozen
product source 485c28c20. It adds explicit collection mode, the separate fixed
CollectionJournal and producer-first shutdown, plus a distinct typed collection
sample-selection scope through the original shared provider budget authority.
Source review reported no confirmed findings; no runtime, ledger, credential or
provider execution has occurred. The flag exposes existing closed worker APIs;
it does not submit a collection or mint browser consent/canary/delivery grants.

The incremental patch SHA256 is
`7d8ecdff9078c224e46f2528ae8624f87ef68adaecd9ba5e4b0cdd1ec2d36b49`;
the source manifest SHA256 is
`8ee669ce78602fc6ef8d51257893a96bb4b48e745fb99b7a7801243326ccfc35`.
The staged cache-only helper, admitted original Gemini shared ledger, exact remaining
caps and matching product qualification remain prerequisites. Later product changes
require an exact reviewed pin update. Existing installed helpers and campaign
ledgers remain untouched. Prior user authorization for the overall work and caps
persists; artifact wording does not create a new approval requirement.

Compact execution source review found no material mismatch in client/runtime or
broker/service dispatch. Shared-reference UI/runtime and storage review found no
reference-boundary mismatch. The latter identified the uncontinued sole-canary
Resume gap recorded above; it remains assigned for implementation, not declared
closed by review. No source review establishes execution or visual quality.


## Prepared reference contract wave

The V4 prepared-reference scope is admitted with a contract-freeze checkpoint
before dependent implementation. It addresses the concrete gap between a fresh
source SAM mask and a supplied reference in one reusable Python method. Existing
V1–V3 behavior stays fixed; a read-only compatibility precursor must precede live
saving. This package remains unqualified and does not extend provider budgets.


## Owner clarification: live experiments continue

The owner's clarification supersedes the API/native-experiment deferral clauses in
this phase's scopes. Long code/browser suites, typecheck, lint and the combined
landing gate still wait until approximately 00:57 UTC. Real-image API experiments
and their necessary native task execution are permitted now. Only the designated
experiment owner dispatches paid calls and writes original campaign ledgers; code
lanes remain API-free. The first resumed wave has an additional conservative ceiling
of $1 OpenAI and $4.50 Gemini, inside original remaining headroom, with mandatory
review capacity reserved first. This is not a new independent allowance.

Use the existing qualified source/harness and already-warmed exact project cache;
do not install unqualified helpers or silently route through another credential
profile. The strict atomic ready-only requirement belongs to the new staged flag;
it does not retroactively prohibit the previously qualified legacy cache launcher.
Cold or pending status is a real blocker; a hypothetical concurrent cache-clear
race is not absent user authorization. Never expose keys or reset unknown holds.

Preview data commits are ready for integration. Individual-edit source/canvas and
its new-assignment reset have source-review closure. Retained-trial recovery and
the coherent progress reader have source-review closure too. These are independent
of the still-deferred executable qualification and inspected API output evidence.


## Review data and raster integration checkpoint

The bounded before/after preview path is integrated through trusted generation,
optional metadata, bounded private display readers, paged UI and retained delivery
cleanup. Existing full-size/canary/delivery proofs stay separate. New preview bytes
remain charged and only strictly shaped thumbnail-only rows leave the active staging
window. Independent combined source review remains pending; no run is claimed.

Exact duplicate WebP admission and center-sampled PNG thumbnail functions now share
one UI-neutral helper. Existing wrappers retain their limits/currentness/error
behavior, and the controller's different origin sampler is untouched. No measured
bundle saving is claimed. The Agent aggregate still counts all on-demand roots;
chunking cannot hide new features from that budget. No threshold was changed.


## V4 integration and resumed experiment evidence

V4 contracts, witness, ordinary/finite runtime, worker preparation/service/broker,
Library and collection persistence, provider grammar and UI are integrated. The
separate inert rollback branch is `codex/gia-v4-readonly-precursor-20261101` at
`e84e17ffa92371c63cbed725ea59b4863b13530a`; it includes the corrected slot grammar
and V4 collection history readers but excludes live capability/save admission.
It is unqualified, not a released rollback target. The combined source review is
frozen at 7b936abeb. Ordinary wire retains its original protection mask solely for
existing grant/registry verification; Python still receives the issued effective
mask after the common dispatcher strips the original. No extra pixel pin or quota
increase was introduced.

The owner clarified that long code/browser suites should wait. At this combined
checkpoint root permits one brief TypeScript compile observation to expose
integration mistakes while API experiments continue. This does not run unit or
browser suites or establish qualification. Any subsequent correction and brief
recheck must remain bounded; the unchanged full landing gate remains deferred.

Resumed experiment artifacts live at
`/private/tmp/photo-editor-image-experiment-20261101-wave1`, `wave2` and `wave3`.
Wave1 used one Gemini image call and one expert critique; wave2 used one independent
neutral critique with detail crops. Both critics accepted the navy truck edit;
strict inspection still questioned handle/trim preservation. Wave3 used candidate-
bound SAM and isolated reference-pixel restoration: exactly one complete 533-pixel
mask, zero outside-mask and alpha changes, but visible pale boundary contamination.
The repair was refused and its paid critique skipped. Equal dimensions and exact
pixel/source identity did not establish semantic boundary correspondence.
Planner/critic guidance now explains this limitation; no improvement claim follows.

After these three waves, original-ledger replay shows $97.57 OpenAI retained with
$2.43 remaining, and $18.00 Gemini retained with $32.00 remaining. New holds were
$0.51/$1.50; these are not invoices. Wave4 may add at most two independent $1.50
Gemini edits and two full $0.41 expert reservations after native support inspection,
inside those original remaining balances. The sole experiment owner coordinates
all reservations and records actual overlap, outcomes and uncertainty.


## Integration repair and real campaign checkpoint

The combined application compile initially reported 116 diagnostics and the script
compile 18. Scoped parallel repairs corrected real parser shadowing, precise
IndexedDB key typing, method capability forwarding/readiness, case-insensitive
module resolution, typed fixtures and journal narrowing without weakening stored
or live authority. Application compile at cc6b4f365 passed; script compile at
a394aa44d passed. Later focused source corrections are not covered by those exact
receipts. Unit/browser suites and complete qualification remain deferred.

Provider-private source comparison is implemented in a394aa44d, corrected by
2a69f9cb3 and 0dcb8aa61. It preserves the browser/storage critique contract and
existing partial-progress acceptance, while refusing contradictory or unclear
structured evidence. No live quality improvement is established.

Wave4 produced plausible green velvet but the expert requested revision for
changed seat channels and backrest buttons. Wave5 used the original source and
fresh source-bound masks with explicit structure guidance; the independent critic
accepted all four unchanged requirements. The qualified image adapter has no
explicit reference input, so wave5 is a fresh original-source fallback, not a
reference-guided repair. Both retained exact protected pixels/alpha. Artifacts
live under /private/tmp/photo-editor-image-experiment-20261101-wave4 and wave5.
Original ledgers now retain $98.39 OpenAI and $21.00 Gemini, leaving $1.61/$29.00.
These holds are conservative reservations, not invoices.

The owner supplied the Salsbury project and requested eight folders, each containing
a different environment treatment of the entire image set, then Astra review.
The campaign has nine sources (six raster files plus three saved-page banners),
with five same-scene official higher-resolution counterparts. Original inputs
remain unchanged. Staging is /private/tmp/salsbury-harness-20261101; working and
creative manifests bind current sources, brand reference and eight directions.
Product details, logos/text/screens and existing people remain protected. The
initial plan uses two grouped image calls per style within existing original
budgets, a first-style canary, native foreground restoration and independent final
Astra review. Grouped generation/layout obedience, native seams and final quality
remain unproven until inspected. A higher-resolution opt-in adapter is only under
source/pricing investigation; no ceiling or live qualified default is changed.


The optional 2K adapter is now integrated as 8924aa9ac from minimal qualified-main
branch 5fabe32be. It has a distinct execution revision and exact private carrier
profile, while source/output pixel ceilings, task wire and default 1K behavior
remain unchanged. Two focused Node24 files passed 14 tests in 4.02s; independent
source review reported no blocking finding. Actual 2K provider output and the
external campaign guard still require the first image canary. The campaign uses
2400 x 1600 logical sheets, within existing 4,194,304 pixels, before the private
2528 x 1696 carrier pads/crops. Final native product bytes come from the frozen
working originals, not from the generated carrier.


## Salsbury native review and evidence-scope correction

The first nine-image contemporary canary completed two overlapping Gemini image
requests using the optional 2K adapter. All 2,836,235 protected pixels and original
alpha passed exact comparisons, while Astra independently found four visual passes
and five revisions. The misses included old-background fringes, omitted equipment
and counter details, and invented background signage. Both grouped routine critics
had accepted their sheets; those judgments were triage, not individual acceptance.
The full report is retained under the external campaign reviews/astra-canary/.

Provider-private source-comparison-v2 is integrated in ea427eef8 and 375795f75.
It adds individual/sheet/unclear scope and applicable edge-evidence declarations,
source-first goal-relative inventory, and matte/contact checks without new calls
or canonical wire changes. Limited evidence takes precedence over a reported
regression, so sheet triage cannot silently trigger automatic repair. Independent
source review closed the precedence finding; authored focused cases remain unrun
until the deferred qualification window. Actual model visual reliability is unproven.

Five semantic mask refinements restore missing fixtures and remove conservative
background guards. Retained-plate repair refused insufficient support. Two explicit
reserved repair image calls regenerated the canary with those masks; the native
composer is being recovered from retained paid sheets with exact foreground/alpha
checks and bounded generated-background support. No extra image requests are needed
for that local recovery. Current conservative original-ledger reservations are
$98.45 OpenAI and $27.00 Gemini; routine repaired-canary reviews are not yet included.
Original sources, first canary, failed receipts and mask lineage remain retained.
The eight folders and full Astra review are still in progress, not delivered.


## Final preparation checkpoint

The integrated source is frozen for the deferred combined qualification after the
planner inventory guidance and index commits. Source-comparison guidance now asks
for goal-relative preserve/change/remove inventory before mask choice, distinguishes
true subject from old-background fringes and islands, and captures reusable failure
mechanisms without an extra model request. This is prompt guidance, not live proof
of autonomous semantic completeness.

All 72 Salsbury base images have been produced. Native source preservation and
individual visual acceptance are tracked separately. The selected set currently
contains 64 Astra-approved images; eight explicitly selected revisions are in one
final Gemini request, followed by one routine sheet critique and individual Astra
review. The two locker revisions use the failed generated scene as provider input
and the original working image as the native protected-content source. A reviewed
six-pixel normal-width bank exterior band permits edge blending while the person,
product interior, labels and hardware remain protected. This avoids restoring an
old-background fringe merely because it appeared inside the previous SAM mask.

Review also identified 2,333 omitted original college-sign pixels; these are now
protected in the final revision or restored exactly in the accepted local outputs.
A whole-set source comparison identified omitted foreground office equipment in
some styles; source-bound local restoration is being prepared. Final selection,
whole-set review, portable packaging and delivery remain incomplete. No source
mask or exact-pixel count alone establishes complete semantic preservation.

Before the final revision, the original cumulative ledgers retain $98.93 OpenAI
and $48.00 Gemini. Its admitted maximum is one $1.50 image reservation plus one
$0.03 routine review, for cumulative ceilings of $49.50 Gemini and $98.96 OpenAI.
These are conservative reservations, not invoice totals. The unexecuted earlier
six-case proposal is retained as history and is not a second authorized call.

The delivery collector validates exact selected bytes, original/core identities,
ordered native repair receipts and explicit per-image Astra decisions. A separate
review-only gallery permits whole-set review before the final delivery gate; it
does not turn incomplete selections into a delivered set. The campaign remains an
assisted harness experiment with substantial operator and specialist intervention,
not evidence of unattended 500-image quality, browser Keep/Undo, or automatic
method qualification/reuse.


## Owner-authorized publication before combined requalification

On 2026-11-02 the owner explicitly requested that Astra commit, merge and push the
current improvements to main now, without waiting for another full unit/browser
gate. This supersedes the earlier hold on main publication in this spec; it does
not qualify the snapshot or authorize a manual deployment. The extended 24-hour
improvement task and remaining qualification work continue after publication.

The latest completed combined gate ran on 0a063386c: verify passed in 1m48s, then
test-parallel failed with 236 failed, 22,352 passed and 32 skipped tests across
26 failed and 1,782 passed files. GATE_RESULT was RED:test-parallel; subsequent
browser, census and bundle steps did not establish a complete landing result.
The retained log is .artifacts/retained/
gia-implementation-8h-qualification-0a063386c-20261102/gate.log.

The subsequent integrated repair commits are 152ca7169, abec78cf9, a20b438f1,
a1942740b and 8730ca0ad. They repair aliased multi-image data, exact reference and
Resume projections, cohort budget initialization and accessible file-input labels,
and align fixtures with admitted contracts and the checked UI. The coordinator
reports focused lane passes of 94, 97, 121 and 223 tests; these are separate lane
results, not a combined rerun or current browser qualification.

The publication preparation also gives the structural-learning protocol fixture a
valid nonempty appliesWhen and explicitly inventories 71 additional source-pin
collisions. All 71 belong to generalImage UI: the agent-image-task prefix precedes
the broad agent-run prefix. The literal collision oracle, exact entry/copy
exceptions, unexpected-source negative probe and production resolver are retained.
No parser guard, budget, production routing or qualification threshold is relaxed.

Publication preparation on Node 24 passed both focused files (63 tests),
hosted:check (19 artifacts), git diff --check, and a provider-key-shaped scan of
617 changed tracked files relative to fetched origin/main (zero matching files).
verify:quick also passed both TypeScript checks, cached lint and its 63 changed-file
tests. The final source identity is recorded in the operator handoff. Full combined
requalification and fresh browser evidence remain open;
this snapshot must not be described as gate-green or fully qualified.

## Post-publication qualification and extended work

The owner extended autonomous improvement to the next 24 hours, recorded at
2026-11-02 01:46:28 UTC with a deadline of 2026-11-03 01:46:28 UTC. Updated
cumulative provider ceilings are $150 OpenAI and $120 Gemini. Historical holds
remain charged; the extension does not reset or refund either ledger. The
external program record is /private/tmp/photo-editor-autonomous-24h-20261102/PROGRAM.json.

Astra published 01033c7e0 and then the test-only follow-up bb8101d4a through normal
fast-forward merges and pushes. The latter corrected two browser assertions for
Library schema 8 and its four collection stores; lifecycle and erase assertions
remained intact. Independent remote readback confirmed main at bb8101d4a.

The combined 01033c7e0 pass completed verify and all 1,808 unit files: 22,589 tests
passed, 32 skipped. Default browser results were 210 passed and the two obsolete
schema assertions failed. At bb8101d4a both corrected specs passed all three cases,
the complete Agent browser suite passed 282 cases, and all five UI census contexts
passed. These are source-attributed continuation receipts, not a new single
GATE_RESULT=GREEN run. Evidence is retained under .artifacts/retained/
gia-implementation-8h-qualification-01033c7e0-20261102 and
gia-qualification-continuation-bb8101d4a-20261102.

Standalone bundle evaluation exposed an unused collection dependency path. Three
canvas source-opening callbacks now refuse outside the agentic build before their
dynamic imports. Their agentic bodies and ordinary Library opening are unchanged.
The matched Node 24.20.0 build reduces standalone Agent gzip from 739.79 to
722.06 kB; 90 focused tests and source-map presence/absence checks passed. This
correction is integrated as 7007cbedf.

The same-runtime agentic build measures 957,184 Agent bytes versus 839,291 at
qualified 6bf3cdd66. Of the 117,893-byte increase, 117,841 bytes belong to the
reachable collection, method and cohort image-task graph. Independent inspection
found no equivalent dormant dependency path; the standalone correction was made
before considering a policy adjustment. The finite 960,000-byte agentic Agent
allowance, exact-limit tests and all-five-budget comparison are recorded in
docs/plan/18-bundle-fence-history.md section 15 and integrated as c488c4d8e. All
other limits, charged roots, source-shape, privacy and WASM rules remain unchanged.
The focused policy suite passed 80 tests; the original checker passes against the
retained current artifact with this measured allowance. Shipped/privacy/agentic
browser supplements, isolated-worker qualification and actual main boot remain
open at this checkpoint. No complete qualification claim follows yet.

All 72 Salsbury selected images now have individual exact-hash Astra PASS records.
Final selection digest is
3eb0f9685fd0312f54aea11007606682b66dbd241cff1013f856628e7a74968e.
The final whole-set review passes at that digest. Eight style folders, each with
nine native PNGs, are delivered under
/Users/josenunez/Downloads/salsbury image redesign project. All 199 copied files
match staging; a separate root readback verifies all 72 native PNG hashes. The
portable gallery has 286 resolving relative links. Actual copy and review receipts
remain under the external campaign delivery/ and reviews/astra-whole-set/ folders.
The final Heritage realism pass used one image call and one routine critique,
bringing retained holds to $98.99 OpenAI and $51.00 Gemini before the separately
authorized, at-most-$1 current-CriticV2 diagnostic. These are reservations, not
invoices. Minor source-edge and contact-softness limits are recorded in the
individual reviews; the assisted campaign does not establish unattended operation.

Astra removed 95 obsolete dependency installations and retired nine clean obsolete
worktrees after archive/restore verification. All 47 dirty worktrees remain
preserved with patches and source inventories; none was established as merge-ready.
Measured free-space changes and exact preservation evidence are recorded under
/private/tmp/photo-editor-space-audit-20261102. Directory allocation totals are not
claims of unique physical storage reclaimed on APFS.
